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
  }>(sql`
    select id, origin, counterparty_kind, client_id, client_contact_id, lead_id, supplier_id, recipient, subject, body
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
  return { ok: true };
}
