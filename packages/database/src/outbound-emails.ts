import { type ProposalMailInput, type ProposalMailUnit, proposalContentHash, proposalValidityExpired, romeDate } from '@iconweave/core';
import { type SQL, sql } from 'drizzle-orm';
import type { Database } from './index.js';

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
  // email di una versione dell'offerta (migrazione 0030)
  proposalNotPending: 'PROPOSAL_NOT_PENDING',
  proposalChanged: 'PROPOSAL_CONTENT_CHANGED',
  proposalExpired: 'PROPOSAL_VALIDITY_EXPIRED',
  opportunityClosed: 'OPPORTUNITY_CLOSED',
  recipientOutside: 'RECIPIENT_NOT_IN_OPPORTUNITY',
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
    currency: string;
    valid_until: string | null;
    approval_request_id: string | null;
    payload_hash: string | null;
    title: string;
    stage: string;
    client_id: string;
    lead_id: string | null;
  }>(sql`
    select p.id, p.opportunity_id, p.version, p.status, p.subject, p.body, p.amount::text as amount, p.currency,
      p.valid_until::text as valid_until, p.approval_request_id, p.payload_hash, o.title, o.stage, o.client_id, o.lead_id
    from proposals p
    join opportunities o on o.organization_id = p.organization_id and o.id = p.opportunity_id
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
  }>(sql`
    select position, code, description, quantity::text as quantity, unit, unit_amount::text as unit_amount,
      line_amount::text as line_amount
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
    content: {
      opportunityTitle: row.title,
      version: row.version,
      subject: row.subject,
      body: row.body,
      currency: row.currency.trim(),
      amount: row.amount,
      validUntil: row.valid_until,
      items: items.map((item) => ({
        position: item.position,
        code: item.code,
        description: item.description,
        quantity: item.quantity,
        unit: item.unit,
        unitAmount: item.unit_amount,
        lineAmount: item.line_amount,
      })),
    },
  };
}

/** Le trattative aperte ricevono email d'offerta; vinte o perse no. */
export const OPEN_OPPORTUNITY_STAGE_CODES: readonly string[] = ['open', 'proposal'];

/**
 * Condizione d'invio di un'email in uscita: l'email registrata per l'azione logica esiste, il payload è il suo
 * contenuto e il destinatario è ancora l'indirizzo del record in anagrafica. Per un sollecito, anche le rate elencate
 * devono essere ancora da pagare (nessuna pagata, stornata o rimossa nel frattempo).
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
  }>(sql`
    select id, origin, counterparty_kind, client_id, client_contact_id, lead_id, supplier_id, recipient, subject, body,
      approval_id, proposal_id, proposal_content_hash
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
    const changed = await executor.execute<{ n: number }>(sql`
      select count(*)::int as n from outbound_email_items x
      join invoice_payments p on p.organization_id = x.organization_id and p.id = x.invoice_payment_id
      where x.organization_id = ${organizationId} and x.outbound_email_id = ${email.id}
        and (p.status <> 'not_paid' or p.removed_at is not null)`);
    if ((changed[0]?.n ?? 0) > 0) {
      return {
        ok: false,
        code: OUTBOUND_SEND_BLOCK_CODES.installments,
        reason: 'Una o più rate del sollecito risultano ora pagate, stornate o non più presenti: il sollecito non parte. Preparane uno nuovo.',
      };
    }
  }
  if (email.origin === 'proposal' && email.proposal_id) {
    return checkProposalEmail(executor, organizationId, {
      approvalId: email.approval_id,
      proposalId: email.proposal_id,
      contentHash: email.proposal_content_hash,
      counterpartyKind: email.counterparty_kind,
      clientId: email.client_id,
      leadId: email.lead_id,
    });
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
