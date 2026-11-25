import { FIC_PAYMENT_OPERATIONS, FIC_PAYMENT_PRECONDITION_CODES, type FicPaymentActionValue, ficPaymentPayload } from '@iconweave/contracts';
import { canonicalJson } from '@iconweave/core';
import { sql } from 'drizzle-orm';
import type { Database } from './index.js';

// Incassi, pagamenti e storni registrati su Fatture in Cloud con il consenso (migrazione 0056). Qui le letture che
// servono a creare la richiesta (la rata con quanto è abbinato, l'abbinamento con i conti dei suoi movimenti, la
// richiesta attiva sulla rata), la scrittura della richiesta, i conti di pagamento letti da Fatture in Cloud e la
// condizione del Tool Gateway alla prenotazione e al reclamo. Le regole sono quelle pure di core
// (`fic-payment-rules.ts`); il guardiano del database ripete i controlli. Gli IBAN dei conti non vanno nei log.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
/** La connessione o una transazione aperta. */
export type FicPaymentExecutor = Pick<Transaction, 'execute'>;

/** Documento stornato: una sua rata non rimossa è `reversed` (come la 0053). Alias `p` della rata. */
const DOCUMENT_REVERSED = `exists (
    select 1 from invoice_payments q
    where q.organization_id = p.organization_id and q.invoice_id = p.invoice_id
      and q.status = 'reversed' and q.removed_at is null)`;
/** Assegnato alla rata negli abbinamenti confermati. Alias `p` della rata. */
const ALLOCATED = `coalesce((
    select sum(x.amount) from payment_match_allocations x
    join payment_matches m on m.organization_id = x.organization_id and m.id = x.match_id
    where x.organization_id = p.organization_id and x.invoice_payment_id = p.id and m.status = 'confirmed'), 0)::text`;

/**
 * Richiesta attiva in SQL (alias `u` della richiesta, `ap` del consenso, `l` della riga del registro): consenso in
 * attesa; dato e non scaduto; oppure usato con la scrittura non ancora chiusa. La stessa regola del guardiano della 0056.
 */
export const FIC_PAYMENT_UPDATE_ACTIVE_SQL = `(ap.status = 'PENDING'
  or (ap.status = 'APPROVED' and (ap.expires_at is null or ap.expires_at > now()))
  or (ap.status = 'CONSUMED' and (l.id is null or l.status in ('PENDING', 'EXECUTING', 'UNKNOWN', 'RECONCILING'))))`;

// ---------------------------------------------------------------------------------------------------------------
// Conti di pagamento di Fatture in Cloud
// ---------------------------------------------------------------------------------------------------------------

export interface FicPaymentAccountInput {
  /** Identificativo remoto (cifre). */
  ficAccountId: string;
  name: string;
  type: string | null;
  /** IBAN già normalizzato, o null. */
  iban: string | null;
}

/**
 * Salva i conti letti da Fatture in Cloud: nuovi inseriti, esistenti aggiornati (nome, tipo, IBAN, visti ora), quelli
 * che non tornano più segnati `missing_since` (mai cancellati, così i collegamenti e le richieste di prima restano
 * leggibili). Va chiamata solo con l'elenco intero. Restituisce i conteggi.
 */
export async function saveFicPaymentAccounts(
  executor: FicPaymentExecutor,
  organizationId: string,
  accounts: readonly FicPaymentAccountInput[],
  seenAt: Date,
): Promise<{ created: number; updated: number; missing: number }> {
  let created = 0;
  let updated = 0;
  for (const account of accounts) {
    const rows = await executor.execute<{ inserted: boolean }>(sql`
      insert into fic_payment_accounts (organization_id, fic_account_id, name, type, iban, seen_at, missing_since)
      values (${organizationId}, ${account.ficAccountId}, ${account.name}, ${account.type}, ${account.iban}, ${seenAt.toISOString()}, null)
      on conflict (organization_id, fic_account_id) do update set
        name = excluded.name, type = excluded.type, iban = excluded.iban, seen_at = excluded.seen_at,
        missing_since = null, updated_at = now()
      returning (xmax = 0) as inserted`);
    if (rows[0]?.inserted) created += 1;
    else updated += 1;
  }
  const ids = accounts.map((account) => account.ficAccountId);
  const missing = await executor.execute<{ id: string }>(sql`
    update fic_payment_accounts set missing_since = ${seenAt.toISOString()}, updated_at = now()
    where organization_id = ${organizationId} and missing_since is null
      and fic_account_id not in (select jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))
    returning id`);
  return { created, updated, missing: missing.length };
}

export interface FicPaymentAccountRow {
  id: string;
  ficAccountId: string;
  name: string;
  type: string | null;
  iban: string | null;
  seenAt: string;
  missingSince: string | null;
}

export async function readFicPaymentAccounts(executor: FicPaymentExecutor, organizationId: string): Promise<FicPaymentAccountRow[]> {
  const rows = await executor.execute<{
    id: string;
    fic_account_id: string;
    name: string;
    type: string | null;
    iban: string | null;
    seen_at: string;
    missing_since: string | null;
  }>(sql`
    select id, fic_account_id, name, type, iban, seen_at::text, missing_since::text
    from fic_payment_accounts where organization_id = ${organizationId}
    order by (missing_since is not null), lower(name), fic_account_id`);
  return rows.map((row) => ({
    id: row.id,
    ficAccountId: row.fic_account_id,
    name: row.name,
    type: row.type,
    iban: row.iban,
    seenAt: row.seen_at,
    missingSince: row.missing_since,
  }));
}

// ---------------------------------------------------------------------------------------------------------------
// Rata, abbinamento e richiesta attiva
// ---------------------------------------------------------------------------------------------------------------

export interface FicPaymentInstallmentRow {
  id: string;
  invoiceId: string;
  invoiceNumber: string;
  direction: 'issued' | 'received';
  documentType: 'invoice' | 'credit_note';
  ficDocumentId: string | null;
  ficPaymentId: string | null;
  amount: string;
  currency: string;
  dueDate: string | null;
  status: 'paid' | 'not_paid' | 'reversed';
  paidOn: string | null;
  removed: boolean;
  documentMissing: boolean;
  documentReversed: boolean;
  allocated: string;
  issueDate: string;
}

/** La rata con il documento e quanto è abbinato; `forUpdate` la blocca (creazione della richiesta). */
export async function readFicPaymentInstallment(
  executor: FicPaymentExecutor,
  organizationId: string,
  invoicePaymentId: string,
  options: { forUpdate?: boolean } = {},
): Promise<FicPaymentInstallmentRow | null> {
  const rows = await executor.execute<{
    id: string;
    invoice_id: string;
    number: string;
    direction: 'issued' | 'received';
    document_type: 'invoice' | 'credit_note';
    fic_document_id: string | null;
    fic_payment_id: string | null;
    amount: string;
    currency: string;
    due_date: string | null;
    status: 'paid' | 'not_paid' | 'reversed';
    paid_on: string | null;
    removed: boolean;
    document_missing: boolean;
    document_reversed: boolean;
    allocated: string;
    issue_date: string;
  }>(sql`
    select p.id, p.invoice_id, i.number, i.direction, i.document_type, i.fic_document_id, p.fic_payment_id,
      p.amount::text as amount, p.currency, p.due_date::text as due_date, p.status, p.paid_on::text as paid_on,
      (p.removed_at is not null) as removed, (i.missing_since is not null) as document_missing,
      ${sql.raw(DOCUMENT_REVERSED)} as document_reversed, ${sql.raw(ALLOCATED)} as allocated, i.issue_date::text as issue_date
    from invoice_payments p
    join invoices i on i.organization_id = p.organization_id and i.id = p.invoice_id
    where p.organization_id = ${organizationId} and p.id = ${invoicePaymentId}
    ${options.forUpdate ? sql.raw('for update of p') : sql.raw('')}`);
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    invoiceId: row.invoice_id,
    invoiceNumber: row.number,
    direction: row.direction,
    documentType: row.document_type,
    ficDocumentId: row.fic_document_id,
    ficPaymentId: row.fic_payment_id,
    amount: row.amount,
    currency: row.currency.trim(),
    dueDate: row.due_date,
    status: row.status,
    paidOn: row.paid_on,
    removed: row.removed,
    documentMissing: row.document_missing,
    documentReversed: row.document_reversed,
    allocated: row.allocated,
    issueDate: row.issue_date,
  };
}

export interface FicPaymentMatchRow {
  id: string;
  status: 'confirmed' | 'cancelled';
  /** Quanto dell'abbinamento copre la rata indicata (0 se non la riguarda). */
  allocated: string;
  /** Data del pagamento: la data contabile più recente dei movimenti assegnati alla rata. */
  bookingDate: string | null;
  /** Conti di Fatture in Cloud collegati ai conti dei movimenti assegnati alla rata (null = conto non collegato). */
  ficPaymentAccountIds: Array<string | null>;
}

/** L'abbinamento per la registrazione di una rata: stato, quota sulla rata, data e conti dei movimenti. */
export async function readFicPaymentMatch(
  executor: FicPaymentExecutor,
  organizationId: string,
  paymentMatchId: string,
  invoicePaymentId: string,
): Promise<FicPaymentMatchRow | null> {
  const heads = await executor.execute<{ id: string; status: 'confirmed' | 'cancelled' }>(sql`
    select id, status from payment_matches where organization_id = ${organizationId} and id = ${paymentMatchId}`);
  const head = heads[0];
  if (!head) return null;
  const rows = await executor.execute<{ amount: string; booking_date: string; fic_payment_account_id: string | null }>(sql`
    select x.amount::text as amount, t.booking_date::text as booking_date, a.fic_payment_account_id
    from payment_match_allocations x
    join bank_transactions t on t.organization_id = x.organization_id and t.id = x.bank_transaction_id
    join bank_accounts a on a.organization_id = t.organization_id and a.id = t.account_id
    where x.organization_id = ${organizationId} and x.match_id = ${paymentMatchId} and x.invoice_payment_id = ${invoicePaymentId}`);
  let cents = 0n;
  for (const row of rows) {
    const [units, decimals = ''] = row.amount.split('.');
    cents += BigInt(units ?? '0') * 100n + BigInt((decimals + '00').slice(0, 2));
  }
  const allocated = `${cents / 100n}.${(cents % 100n).toString().padStart(2, '0')}`;
  const dates = rows.map((row) => row.booking_date).sort();
  return {
    id: head.id,
    status: head.status,
    allocated,
    bookingDate: dates.at(-1) ?? null,
    ficPaymentAccountIds: [...new Set(rows.map((row) => row.fic_payment_account_id))],
  };
}

/** La richiesta attiva sulla rata, se c'è (una sola: la impone il guardiano). */
export async function readActiveFicPaymentUpdate(
  executor: FicPaymentExecutor,
  organizationId: string,
  invoicePaymentId: string,
): Promise<{ id: string; approvalId: string } | null> {
  const rows = await executor.execute<{ id: string; approval_id: string }>(sql`
    select u.id, u.approval_id from invoice_payment_updates u
    join approvals ap on ap.organization_id = u.organization_id and ap.id = u.approval_id
    left join external_action_ledger l on l.organization_id = u.organization_id and l.approval_id = u.approval_id
    where u.organization_id = ${organizationId} and u.invoice_payment_id = ${invoicePaymentId}
      and ${sql.raw(FIC_PAYMENT_UPDATE_ACTIVE_SQL)}
    order by u.created_at desc limit 1`);
  const row = rows[0];
  return row ? { id: row.id, approvalId: row.approval_id } : null;
}

export interface InvoicePaymentUpdateInsert {
  id: string;
  organizationId: string;
  invoiceId: string;
  invoicePaymentId: string;
  direction: 'issued' | 'received';
  action: FicPaymentActionValue;
  paidOn: string | null;
  ficPaymentAccountId: string | null;
  ficAccountRef: string | null;
  origin: 'manual' | 'match';
  paymentMatchId: string | null;
  note: string | null;
  ficDocumentId: string;
  ficPaymentId: string;
  amount: string;
  currency: string;
  dueDate: string | null;
  approvalId: string;
  payloadHash: string;
  createdBy: string;
}

/** Scrive la richiesta nella transazione che ha appena creato il consenso `PENDING` (il guardiano lo pretende). */
export async function insertInvoicePaymentUpdate(executor: FicPaymentExecutor, row: InvoicePaymentUpdateInsert): Promise<void> {
  await executor.execute(sql`
    insert into invoice_payment_updates (id, organization_id, invoice_id, invoice_payment_id, direction, operation_type, action,
      paid_on, fic_payment_account_id, fic_account_ref, origin, payment_match_id, note, fic_document_id, fic_payment_id,
      amount, currency, due_date, logical_action_id, approval_id, payload_hash, created_by)
    values (${row.id}, ${row.organizationId}, ${row.invoiceId}, ${row.invoicePaymentId}, ${row.direction},
      ${FIC_PAYMENT_OPERATIONS[row.direction]}, ${row.action}, ${row.paidOn}, ${row.ficPaymentAccountId}, ${row.ficAccountRef},
      ${row.origin}, ${row.paymentMatchId}, ${row.note}, ${row.ficDocumentId}, ${row.ficPaymentId}, ${row.amount}, ${row.currency},
      ${row.dueDate}, ${`fic:payment:${row.id}`}, ${row.approvalId}, ${row.payloadHash}, ${row.createdBy})`);
}

// ---------------------------------------------------------------------------------------------------------------
// Condizione del Tool Gateway
// ---------------------------------------------------------------------------------------------------------------

export type FicPaymentCheck = { ok: true } | { ok: false; code: string; reason: string };

/**
 * Condizione della scrittura, alla prenotazione e al reclamo: la richiesta registrata per l'azione logica esiste ed è
 * esattamente il payload approvato; la rata è ancora aperta in Iconweave OS (`not_paid`, non rimossa, documento non
 * stornato); il documento è ancora presente; per un incasso o un pagamento il conto di Fatture in Cloud c'è ancora e,
 * se la richiesta viene da un abbinamento, i movimenti sono ancora sui conti collegati a quel conto. Se non vale, il
 * Gateway non prenota (consenso non consumato) o annulla senza chiamare Fatture in Cloud.
 */
export async function checkFicPaymentUpdate(
  executor: FicPaymentExecutor,
  organizationId: string,
  logicalActionId: string,
  operationType: string,
  payload: Record<string, unknown>,
): Promise<FicPaymentCheck> {
  const rows = await executor.execute<{
    id: string;
    invoice_payment_id: string;
    operation_type: string;
    action: FicPaymentActionValue;
    paid_on: string | null;
    fic_payment_account_id: string | null;
    fic_account_ref: string | null;
    payment_match_id: string | null;
    fic_document_id: string;
    fic_payment_id: string;
    amount: string;
    due_date: string | null;
  }>(sql`
    select id, invoice_payment_id, operation_type, action, paid_on::text as paid_on, fic_payment_account_id, fic_account_ref,
      payment_match_id, fic_document_id, fic_payment_id, amount::text as amount, due_date::text as due_date
    from invoice_payment_updates where organization_id = ${organizationId} and logical_action_id = ${logicalActionId}`);
  const update = rows[0];
  if (!update) {
    return { ok: false, code: FIC_PAYMENT_PRECONDITION_CODES.notFound, reason: "Nessuna richiesta di registrazione per quest'azione." };
  }
  const expected = ficPaymentPayload({
    documentId: update.fic_document_id,
    paymentId: update.fic_payment_id,
    action: update.action,
    amount: update.amount,
    dueDate: update.due_date,
    paidDate: update.paid_on,
    paymentAccountId: update.fic_account_ref,
  });
  if (update.operation_type !== operationType || canonicalJson(expected) !== canonicalJson(payload)) {
    return { ok: false, code: FIC_PAYMENT_PRECONDITION_CODES.mismatch, reason: 'Il contenuto dell’azione non è quello della richiesta registrata.' };
  }
  const installment = await readFicPaymentInstallment(executor, organizationId, update.invoice_payment_id);
  if (!installment || installment.documentMissing) {
    return { ok: false, code: FIC_PAYMENT_PRECONDITION_CODES.documentMissing, reason: 'Il documento non è più presente in Fatture in Cloud.' };
  }
  if (installment.status !== 'not_paid' || installment.removed || installment.documentReversed) {
    return {
      ok: false,
      code: FIC_PAYMENT_PRECONDITION_CODES.notOpen,
      reason: 'La rata non è più aperta in Iconweave OS (pagata, stornata o rimossa nel frattempo).',
    };
  }
  if (update.action === 'paid') {
    const accounts = await executor.execute<{ fic_account_id: string; missing_since: string | null }>(sql`
      select fic_account_id, missing_since::text from fic_payment_accounts
      where organization_id = ${organizationId} and id = ${update.fic_payment_account_id}`);
    const account = accounts[0];
    if (!account || account.missing_since !== null || account.fic_account_id !== update.fic_account_ref) {
      return {
        ok: false,
        code: FIC_PAYMENT_PRECONDITION_CODES.accountNotLinked,
        reason: 'Il conto di Fatture in Cloud scelto non è più presente.',
      };
    }
    if (update.payment_match_id) {
      const match = await readFicPaymentMatch(executor, organizationId, update.payment_match_id, update.invoice_payment_id);
      if (
        !match ||
        match.status !== 'confirmed' ||
        match.ficPaymentAccountIds.length !== 1 ||
        match.ficPaymentAccountIds[0] !== update.fic_payment_account_id
      ) {
        return {
          ok: false,
          code: FIC_PAYMENT_PRECONDITION_CODES.accountNotLinked,
          reason: 'L’abbinamento è stato annullato o il conto del movimento non è più collegato a quel conto di Fatture in Cloud.',
        };
      }
    }
  }
  return { ok: true };
}
