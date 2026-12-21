import { createHash } from 'node:crypto';
import { type ProposalMailInput, type ProposalMailUnit, proposalContentHash, proposalValidityExpired, romeDate } from '@iconweave/core';
import { type SQL, sql } from 'drizzle-orm';
import type { Database } from './index.js';
import { installmentMatchedAtBankSql } from './payment-matches.js';

// Email in uscita: indirizzi dell'anagrafica e controllo del destinatario prima dell'invio. Il controllo lo usa il
// Tool Gateway (condizione dell'operazione `mail.message.send`) nella transazione della prenotazione, prima del
// consumo del consenso, e di nuovo subito prima della chiamata: se il destinatario non è più l'indirizzo del record in
// anagrafica, l'email non parte e il consenso resta com'era. Il confronto è in minuscolo e senza spazi.

/** Transazione (o connessione) su cui leggere: basta `execute`. */
export type OutboundEmailExecutor = Pick<Database, 'execute'>;

export type OutboundCounterpartyKind = 'client' | 'client_contact' | 'lead' | 'supplier';

export interface OutboundCounterpartyRef {
  kind: OutboundCounterpartyKind;
  clientId: string | null;
  clientContactId: string | null;
  leadId: string | null;
  supplierId: string | null;
}

/** Codici del controllo all'invio. */
export const OUTBOUND_SEND_BLOCK_CODES = {
  notFound: 'OUTBOUND_EMAIL_NOT_FOUND',
  mismatch: 'OUTBOUND_EMAIL_MISMATCH',
  recipient: 'RECIPIENT_NOT_IN_REGISTRY',
  installments: 'REMINDER_INSTALLMENTS_CHANGED',
  // la rata è ancora aperta in Fatture in Cloud ma abbinata a un movimento: il rimedio è diverso, quindi un codice suo
  installmentsMatched: 'REMINDER_INSTALLMENTS_MATCHED_AT_BANK',
  // email di una versione dell'offerta (migrazione 0030)
  proposalNotPending: 'PROPOSAL_NOT_PENDING',
  proposalChanged: 'PROPOSAL_CONTENT_CHANGED',
  proposalExpired: 'PROPOSAL_VALIDITY_EXPIRED',
  opportunityClosed: 'OPPORTUNITY_CLOSED',
  recipientOutside: 'RECIPIENT_NOT_IN_OPPORTUNITY',
  // PDF allegato all'email dell'offerta (migrazione 0034)
  proposalAttachmentChanged: 'PROPOSAL_ATTACHMENT_CHANGED',
  // email proposta dall'agente di un compito (migrazione 0070)
  agentTaskNotActive: 'AGENT_TASK_NOT_ACTIVE',
  agentTaskPermissionOff: 'AGENT_TASK_PERMISSION_OFF',
  recipientNotInTask: 'RECIPIENT_NOT_IN_TASK',
} as const;

export type OutboundSendCheck = { ok: true } | { ok: false; code: string; reason: string };

const normalize = (value: string | null | undefined) => (typeof value === 'string' ? value.trim().toLowerCase() : null);

/**
 * Indirizzo attuale (in minuscolo, senza spazi) del record dell'anagrafica, oppure null se il record non c'è o non ha
 * un indirizzo email. `lock`: blocca la riga in condivisione fino alla fine della transazione (una modifica
 * dell'indirizzo aspetta che la prenotazione sia conclusa).
 */
export async function counterpartyAddress(
  executor: OutboundEmailExecutor,
  organizationId: string,
  ref: OutboundCounterpartyRef,
  options: { lock?: boolean } = {},
): Promise<string | null> {
  const lock = options.lock ? sql` for share` : sql``;
  let query: SQL;
  if (ref.kind === 'client') {
    query = sql`select email from clients where organization_id = ${organizationId} and id = ${ref.clientId}${lock}`;
  } else if (ref.kind === 'client_contact') {
    query = sql`select email from client_contacts
      where organization_id = ${organizationId} and client_id = ${ref.clientId} and id = ${ref.clientContactId}${lock}`;
  } else if (ref.kind === 'lead') {
    query = sql`select email from leads where organization_id = ${organizationId} and id = ${ref.leadId}${lock}`;
  } else {
    query = sql`select email from suppliers where organization_id = ${organizationId} and id = ${ref.supplierId}${lock}`;
  }
  const rows = await executor.execute<{ email: string | null }>(query);
  return normalize(rows[0]?.email ?? null) || null;
}

// ---------------------------------------------------------------------------------------------------------------
// Versione dell'offerta da inviare (migrazione 0030)
// ---------------------------------------------------------------------------------------------------------------

/** Una versione dell'offerta con ciò che serve alla sua email: contenuto, righe, trattativa e consenso in corso. */
export interface ProposalForEmail {
  id: string;
  opportunityId: string;
  status: string;
  approvalRequestId: string | null;
  payloadHash: string | null;
  opportunityStage: string;
  clientId: string;
  leadId: string | null;
  /** Nome attuale del cliente della trattativa e dell'azienda (servono al PDF). */
  clientName: string;
  organizationName: string;
  /** Istante di creazione della versione (ISO): data del PDF e date dei suoi metadati. */
  createdAt: string;
  /** Contenuto da comporre con `composeProposalEmail` (titolo attuale della trattativa). */
  content: ProposalMailInput;
}

/**
 * Legge la versione (della stessa azienda) con le sue righe in ordine di posizione e la sua trattativa. `lock`: blocca
 * la versione `for update` fino alla fine della transazione (chi prepara l'invio e chi cambia lo stato vanno in fila).
 */
export async function readProposalForEmail(
  executor: OutboundEmailExecutor,
  organizationId: string,
  proposalId: string,
  options: { lock?: boolean } = {},
): Promise<ProposalForEmail | null> {
  const lock = options.lock ? sql` for update of p` : sql``;
  const [row] = await executor.execute<{
    id: string;
    opportunity_id: string;
    version: number;
    status: string;
    subject: string | null;
    body: string | null;
    amount: string;
    vat_amount: string | null;
    gross_amount: string | null;
    currency: string;
    valid_until: string | null;
    approval_request_id: string | null;
    payload_hash: string | null;
    title: string;
    stage: string;
    client_id: string;
    lead_id: string | null;
    client_name: string;
    organization_name: string;
    created_at: string | Date;
  }>(sql`
    select p.id, p.opportunity_id, p.version, p.status, p.subject, p.body, p.amount::text as amount,
      p.vat_amount::text as vat_amount, p.gross_amount::text as gross_amount, p.currency,
      p.valid_until::text as valid_until, p.approval_request_id, p.payload_hash, o.title, o.stage, o.client_id, o.lead_id,
      c.name as client_name, org.name as organization_name, p.created_at
    from proposals p
    join opportunities o on o.organization_id = p.organization_id and o.id = p.opportunity_id
    join clients c on c.organization_id = o.organization_id and c.id = o.client_id
    join organizations org on org.id = p.organization_id
    where p.organization_id = ${organizationId} and p.id = ${proposalId}${lock}`);
  if (!row) return null;
  const items = await executor.execute<{
    position: number;
    code: string | null;
    description: string;
    quantity: string;
    unit: ProposalMailUnit;
    unit_amount: string;
    line_amount: string;
    discount_percent: string;
    line_net_amount: string;
    vat_rate: string | null;
    vat_nature: string | null;
  }>(sql`
    select position, code, description, quantity::text as quantity, unit, unit_amount::text as unit_amount,
      line_amount::text as line_amount, discount_percent::text as discount_percent,
      line_net_amount::text as line_net_amount, vat_rate::text as vat_rate, vat_nature
    from proposal_items where organization_id = ${organizationId} and proposal_id = ${proposalId} order by position`);
  return {
    id: row.id,
    opportunityId: row.opportunity_id,
    status: row.status,
    approvalRequestId: row.approval_request_id,
    payloadHash: row.payload_hash,
    opportunityStage: row.stage,
    clientId: row.client_id,
    leadId: row.lead_id,
    clientName: row.client_name,
    organizationName: row.organization_name,
    createdAt: new Date(row.created_at).toISOString(),
    content: {
      opportunityTitle: row.title,
      version: row.version,
      subject: row.subject,
      body: row.body,
      currency: row.currency.trim(),
      amount: row.amount,
      vatAmount: row.vat_amount,
      grossAmount: row.gross_amount,
      validUntil: row.valid_until,
      items: items.map((item) => ({
        position: item.position,
        code: item.code,
        description: item.description,
        quantity: item.quantity,
        unit: item.unit,
        unitAmount: item.unit_amount,
        lineAmount: item.line_amount,
        discountPercent: item.discount_percent,
        lineNetAmount: item.line_net_amount,
        vatRate: item.vat_rate,
        vatNature: item.vat_nature,
      })),
    },
  };
}

/** Le trattative aperte ricevono email d'offerta; vinte o perse no. */
export const OPEN_OPPORTUNITY_STAGE_CODES: readonly string[] = ['open', 'proposal'];

/**
 * Condizione d'invio di un'email in uscita: l'email registrata per l'azione logica esiste, il payload è il suo
 * contenuto e il destinatario è ancora l'indirizzo del record in anagrafica. Per un sollecito, anche le rate elencate
 * devono essere ancora da pagare: nessuna pagata, stornata o rimossa nel frattempo, nessuna abbinata a un movimento della
 * banca.
 */
export async function checkOutboundEmailSend(
  executor: OutboundEmailExecutor,
  organizationId: string,
  logicalActionId: string,
  payload: Record<string, unknown>,
): Promise<OutboundSendCheck> {
  const rows = await executor.execute<{
    id: string;
    origin: string;
    counterparty_kind: OutboundCounterpartyKind;
    client_id: string | null;
    client_contact_id: string | null;
    lead_id: string | null;
    supplier_id: string | null;
    recipient: string;
    subject: string;
    body: string;
    approval_id: string;
    proposal_id: string | null;
    proposal_content_hash: string | null;
    agent_task_id: string | null;
  }>(sql`
    select id, origin, counterparty_kind, client_id, client_contact_id, lead_id, supplier_id, recipient, subject, body,
      approval_id, proposal_id, proposal_content_hash, agent_task_id
    from outbound_emails where organization_id = ${organizationId} and logical_action_id = ${logicalActionId}`);
  const email = rows[0];
  if (!email) {
    return { ok: false, code: OUTBOUND_SEND_BLOCK_CODES.notFound, reason: "Nessuna email in uscita registrata per quest'azione." };
  }
  const to = Array.isArray(payload.to) ? payload.to : [];
  if (to.length !== 1 || to[0] !== email.recipient || payload.subject !== email.subject || payload.body !== email.body) {
    return { ok: false, code: OUTBOUND_SEND_BLOCK_CODES.mismatch, reason: "Il contenuto dell'azione non è quello dell'email registrata." };
  }
  const address = await counterpartyAddress(
    executor,
    organizationId,
    {
      kind: email.counterparty_kind,
      clientId: email.client_id,
      clientContactId: email.client_contact_id,
      leadId: email.lead_id,
      supplierId: email.supplier_id,
    },
    { lock: true },
  );
  if (address !== email.recipient) {
    return {
      ok: false,
      code: OUTBOUND_SEND_BLOCK_CODES.recipient,
      reason:
        address === null
          ? "Il record in anagrafica non ha più un indirizzo email: l'email non parte. Serve una nuova email."
          : "L'indirizzo in anagrafica è cambiato dopo la preparazione: l'email non parte. Serve una nuova email al nuovo indirizzo.",
    };
  }
  if (email.origin === 'payment_reminder') {
    const [now] = await executor.execute<{ changed: number; matched: number }>(sql`
      select count(*) filter (where p.status <> 'not_paid' or p.removed_at is not null)::int as changed,
        count(*) filter (where ${installmentMatchedAtBankSql('p')})::int as matched
      from outbound_email_items x
      join invoice_payments p on p.organization_id = x.organization_id and p.id = x.invoice_payment_id
      where x.organization_id = ${organizationId} and x.outbound_email_id = ${email.id}`);
    if ((now?.changed ?? 0) > 0) {
      return {
        ok: false,
        code: OUTBOUND_SEND_BLOCK_CODES.installments,
        reason: 'Una o più rate del sollecito risultano ora pagate, stornate o non più presenti: il sollecito non parte. Preparane uno nuovo.',
      };
    }
    if ((now?.matched ?? 0) > 0) {
      return {
        ok: false,
        code: OUTBOUND_SEND_BLOCK_CODES.installmentsMatched,
        reason: 'Una o più rate del sollecito risultano ora abbinate a un movimento della banca: il sollecito non parte.',
      };
    }
  }
  if (email.origin === 'proposal' && email.proposal_id) {
    const attached = await checkProposalAttachment(executor, organizationId, email.id, payload);
    if (!attached.ok) return attached;
    return checkProposalEmail(executor, organizationId, {
      approvalId: email.approval_id,
      proposalId: email.proposal_id,
      contentHash: email.proposal_content_hash,
      counterpartyKind: email.counterparty_kind,
      clientId: email.client_id,
      leadId: email.lead_id,
    });
  }
  if (email.origin === 'agent_task' && email.agent_task_id) {
    return checkAgentTaskEmail(executor, organizationId, email.agent_task_id, email);
  }
  return { ok: true };
}

/**
 * Condizione d'invio dell'email proposta dall'agente di un compito (puntata 85): il compito è ancora aperto o in corso,
 * il permesso di proporre email è ancora acceso e il destinatario appartiene ancora al collegamento del compito (la stessa
 * regola del database, `agent_task_recipient_allowed`). Il compito resta bloccato in condivisione fino alla fine della
 * transazione. Altrimenti l'invio si annulla senza effetto.
 */
async function checkAgentTaskEmail(
  executor: OutboundEmailExecutor,
  organizationId: string,
  agentTaskId: string,
  email: { counterparty_kind: OutboundCounterpartyKind; client_id: string | null; client_contact_id: string | null; lead_id: string | null },
): Promise<OutboundSendCheck> {
  const rows = await executor.execute<{ status: string; may_propose_email: boolean }>(sql`
    select status, may_propose_email from agent_tasks where organization_id = ${organizationId} and id = ${agentTaskId} for share`);
  const task = rows[0];
  if (!task || !['open', 'in_progress'].includes(task.status)) {
    return {
      ok: false,
      code: OUTBOUND_SEND_BLOCK_CODES.agentTaskNotActive,
      reason: "Il compito dell'agente non è più aperto né in corso: l'email proposta non parte.",
    };
  }
  if (!task.may_propose_email) {
    return {
      ok: false,
      code: OUTBOUND_SEND_BLOCK_CODES.agentTaskPermissionOff,
      reason: "Il compito non permette più all'agente di proporre email: l'email proposta non parte.",
    };
  }
  const allowed = await executor.execute<{ ok: boolean }>(sql`
    select agent_task_recipient_allowed(${organizationId}, ${agentTaskId}, ${email.counterparty_kind}, ${email.client_id},
      ${email.client_contact_id}, ${email.lead_id}) as ok`);
  if (allowed[0]?.ok !== true) {
    return {
      ok: false,
      code: OUTBOUND_SEND_BLOCK_CODES.recipientNotInTask,
      reason: "Il destinatario non appartiene più al collegamento del compito: l'email proposta non parte.",
    };
  }
  return { ok: true };
}

/**
 * Condizione d'invio della email di una versione dell'offerta: la versione aspetta ancora proprio questo consenso, il
 * suo contenuto ha la stessa impronta di quando è nata la email, la validità non è passata (a Roma), la trattativa è
 * aperta e il destinatario le appartiene ancora. La versione resta bloccata fino alla fine della transazione.
 */
async function checkProposalEmail(
  executor: OutboundEmailExecutor,
  organizationId: string,
  email: {
    approvalId: string;
    proposalId: string;
    contentHash: string | null;
    counterpartyKind: OutboundCounterpartyKind;
    clientId: string | null;
    leadId: string | null;
  },
): Promise<OutboundSendCheck> {
  const proposal = await readProposalForEmail(executor, organizationId, email.proposalId, { lock: true });
  if (!proposal || proposal.status !== 'pending_approval' || proposal.approvalRequestId !== email.approvalId) {
    return {
      ok: false,
      code: OUTBOUND_SEND_BLOCK_CODES.proposalNotPending,
      reason: "La versione dell'offerta non aspetta più questa email (è cambiata di stato): l'offerta non parte.",
    };
  }
  if (proposalContentHash(proposal.content) !== email.contentHash) {
    return {
      ok: false,
      code: OUTBOUND_SEND_BLOCK_CODES.proposalChanged,
      reason: "Il contenuto della versione non è più quello approvato: l'offerta non parte. Serve una nuova versione.",
    };
  }
  const [today] = await executor.execute<{ day: string }>(sql`select (now() at time zone 'Europe/Rome')::date::text as day`);
  if (proposalValidityExpired(proposal.content.validUntil, today?.day ?? romeDate(new Date()))) {
    return {
      ok: false,
      code: OUTBOUND_SEND_BLOCK_CODES.proposalExpired,
      reason: "La validità dell'offerta è passata: l'offerta non parte. Crea una nuova versione con una validità nuova.",
    };
  }
  if (!OPEN_OPPORTUNITY_STAGE_CODES.includes(proposal.opportunityStage)) {
    return { ok: false, code: OUTBOUND_SEND_BLOCK_CODES.opportunityClosed, reason: "La trattativa è chiusa: l'offerta non parte." };
  }
  const inside =
    email.counterpartyKind === 'lead'
      ? proposal.leadId !== null && email.leadId === proposal.leadId
      : email.clientId === proposal.clientId;
  if (!inside) {
    return {
      ok: false,
      code: OUTBOUND_SEND_BLOCK_CODES.recipientOutside,
      reason: "Il destinatario non appartiene più alla trattativa: l'offerta non parte.",
    };
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------------------------------------------
// PDF allegato all'email dell'offerta (migrazione 0034)
// ---------------------------------------------------------------------------------------------------------------

/** Allegato dichiarato nel payload, letto con cautela: null se manca o non ha la forma attesa. */
function declaredAttachment(payload: Record<string, unknown>): { filename: string; contentType: string; sizeBytes: number; sha256: string } | null {
  const list = payload.attachments;
  if (!Array.isArray(list) || list.length !== 1) return null;
  const item = list[0] as Record<string, unknown> | null;
  if (typeof item !== 'object' || item === null) return null;
  const { filename, contentType, sizeBytes, sha256 } = item;
  if (typeof filename !== 'string' || typeof contentType !== 'string' || typeof sizeBytes !== 'number' || typeof sha256 !== 'string') {
    return null;
  }
  return { filename, contentType, sizeBytes, sha256 };
}

/** Allegato salvato di un'email (metadati e byte). */
export interface OutboundEmailAttachmentRow {
  outboundEmailId: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
  content: Uint8Array;
}

type AttachmentDbRow = { outbound_email_id: string; filename: string; content_type: string; size_bytes: number; sha256: string; content: Uint8Array };

const toAttachment = (row: AttachmentDbRow): OutboundEmailAttachmentRow => ({
  outboundEmailId: row.outbound_email_id,
  filename: row.filename,
  contentType: row.content_type,
  sizeBytes: row.size_bytes,
  sha256: row.sha256,
  content: new Uint8Array(row.content),
});

/** Allegato di un'email della stessa azienda, con i byte; null se l'email non ne ha. */
export async function readOutboundEmailAttachment(
  executor: OutboundEmailExecutor,
  organizationId: string,
  outboundEmailId: string,
): Promise<OutboundEmailAttachmentRow | null> {
  const [row] = await executor.execute<AttachmentDbRow>(sql`
    select outbound_email_id, filename, content_type, size_bytes, sha256, content from outbound_email_attachments
    where organization_id = ${organizationId} and outbound_email_id = ${outboundEmailId}`);
  return row ? toAttachment(row) : null;
}

/**
 * Allegati da mandare con l'azione d'invio registrata nella riga del registro indicata (stessa azienda): quelli
 * dell'email della stessa azione logica. Lettura breve, fuori da ogni transazione del Gateway: la chiama il fornitore
 * subito prima della richiesta di rete. Il fornitore ne ricontrolla impronta e dimensione contro il payload.
 */
export async function loadOutboundSendAttachments(
  executor: OutboundEmailExecutor,
  organizationId: string,
  ledgerId: string,
): Promise<OutboundEmailAttachmentRow[]> {
  const rows = await executor.execute<AttachmentDbRow>(sql`
    select x.outbound_email_id, x.filename, x.content_type, x.size_bytes, x.sha256, x.content
    from external_action_ledger l
    join outbound_emails e on e.organization_id = l.organization_id and e.logical_action_id = l.logical_action_id
    join outbound_email_attachments x on x.organization_id = e.organization_id and x.outbound_email_id = e.id
    where l.organization_id = ${organizationId} and l.id = ${ledgerId}`);
  return rows.map(toAttachment);
}

/** Salva l'allegato di un'email d'offerta nella transazione che la crea (il database ricontrolla tutto). */
export async function insertOutboundEmailAttachment(
  executor: OutboundEmailExecutor,
  input: { organizationId: string; outboundEmailId: string; filename: string; contentType: string; sizeBytes: number; sha256: string; content: Uint8Array },
): Promise<void> {
  await executor.execute(sql`
    insert into outbound_email_attachments (organization_id, outbound_email_id, filename, content_type, size_bytes, sha256, content)
    values (${input.organizationId}, ${input.outboundEmailId}, ${input.filename}, ${input.contentType}, ${input.sizeBytes},
      ${input.sha256}, ${Buffer.from(input.content)})`);
}

/**
 * Condizione d'invio dell'allegato di un'email d'offerta: il payload dichiara un allegato e il file salvato c'è, con lo
 * stesso nome e tipo, e la dimensione e l'impronta ricalcolate qui sui byte sono quelle del consenso. Altrimenti
 * `PROPOSAL_ATTACHMENT_CHANGED` (la versione torna in bozza con la sincronizzazione della 0030). Un'email d'offerta
 * preparata prima della 0034 (nessun allegato dichiarato né salvato) passa com'era.
 */
async function checkProposalAttachment(
  executor: OutboundEmailExecutor,
  organizationId: string,
  emailId: string,
  payload: Record<string, unknown>,
): Promise<OutboundSendCheck> {
  const declared = declaredAttachment(payload);
  const stored = await readOutboundEmailAttachment(executor, organizationId, emailId);
  if (!declared && payload.attachments === undefined && !stored) return { ok: true };
  const changed: OutboundSendCheck = {
    ok: false,
    code: OUTBOUND_SEND_BLOCK_CODES.proposalAttachmentChanged,
    reason: "Il PDF allegato non è più quello approvato (mancante o con un'impronta diversa): l'offerta non parte. Prepara di nuovo l'invio.",
  };
  if (!declared || !stored) return changed;
  const sha256 = createHash('sha256').update(stored.content).digest('hex');
  if (
    stored.filename !== declared.filename ||
    stored.contentType !== declared.contentType ||
    stored.content.length !== declared.sizeBytes ||
    sha256 !== declared.sha256
  ) {
    return changed;
  }
  return { ok: true };
}
