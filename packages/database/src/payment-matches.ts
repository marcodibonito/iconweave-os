import { type SQL, sql } from 'drizzle-orm';
import { movementIsExpenseSql } from './expenses.js';
import type { Database } from './index.js';

// Riconciliazione delle rate delle fatture con i movimenti di banca e PayPal (migrazione 0052). Qui le letture che
// servono alle regole pure di `payment-match-rules.ts` di core (movimenti e rate con quanto è già assegnato negli
// abbinamenti confermati), la scrittura di un abbinamento e del suo annullamento, lo scarto di una proposta. Le
// scritture passano una alla volta per azienda (lock consultivo `iconweave:payment-matches:<azienda>`, lo stesso del
// guardiano del database), così due conferme in corsa sullo stesso movimento o sulla stessa rata non superano i limiti.
// Proposte e situazioni si calcolano alla lettura e non si salvano. Controparti e causali sono dati: non vanno nei log.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
/** La connessione o una transazione aperta. */
export type PaymentMatchExecutor = Pick<Transaction, 'execute'>;

export const paymentMatchLockKey = (organizationId: string) => `iconweave:payment-matches:${organizationId}`;

/** Prende il lock consultivo della riconciliazione dell'azienda, fino alla fine della transazione. */
export async function lockPaymentMatches(tx: PaymentMatchExecutor, organizationId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${paymentMatchLockKey(organizationId)}, 0))`);
}

/** Movimento letto per la riconciliazione: i campi di `MatchMovement` di core più il conto. */
export interface PaymentMatchMovementRow {
  id: string;
  accountId: string;
  accountName: string;
  accountKind: 'bank' | 'paypal';
  bookingDate: string;
  amount: string;
  currency: string;
  entryKind: 'transaction' | 'fee';
  originalAmount: string | null;
  originalCurrency: string | null;
  counterpartyName: string | null;
  remittance: string | null;
  /** Riferimento dell'operazione e riferimento del creditore, uniti (per cercare il numero della fattura). */
  transactionId: string | null;
  /** Dettagli dell'operazione (testo lungo dell'estratto, anche con nomi e IBAN: mai nei log). */
  details: string | null;
  inInternalTransfer: boolean;
  allocated: string;
  allocatedCurrency: string | null;
}

/** Rata letta per la riconciliazione: i campi di `MatchInstallment` di core. */
export interface PaymentMatchInstallmentRow {
  id: string;
  invoiceId: string;
  invoiceNumber: string;
  direction: 'issued' | 'received';
  documentType: 'invoice' | 'credit_note';
  counterpartyId: string | null;
  counterpartyName: string | null;
  amount: string;
  currency: string;
  status: 'paid' | 'not_paid' | 'reversed';
  paidOn: string | null;
  dueDate: string | null;
  removed: boolean;
  documentMissing: boolean;
  documentReversed: boolean;
  allocated: string;
  /** Data di emissione della fattura (un movimento precedente non la paga, salvo che la citi). */
  issueDate: string | null;
}

/** Somma assegnata a ogni movimento negli abbinamenti confermati, con la sua valuta (una sola per movimento). */
const movementAllocatedJoin = sql.raw(`
  left join lateral (
    select coalesce(sum(al.amount), 0)::text as allocated, min(al.currency) as allocated_currency
    from payment_match_allocations al
    join payment_matches m on m.organization_id = al.organization_id and m.id = al.match_id and m.status = 'confirmed'
    where al.organization_id = t.organization_id and al.bank_transaction_id = t.id
  ) alloc on true`);

const MOVEMENT_IN_TRANSFER = `exists (
    select 1 from internal_transfers it
    where it.organization_id = t.organization_id and it.status = 'confirmed'
      and (it.outgoing_transaction_id = t.id or it.incoming_transaction_id = t.id))`;
const movementInTransfer = sql.raw(MOVEMENT_IN_TRANSFER);

const movementSelect = sql.raw(`
  t.id, t.account_id, a.name as account_name, a.kind as account_kind, t.booking_date::text as booking_date,
  t.amount::text as amount, t.currency, t.entry_kind, t.original_amount::text as original_amount, t.original_currency,
  t.counterparty_name, t.remittance, nullif(concat_ws(' ', t.transaction_id, t.creditor_reference), '') as reference,
  t.details, ${MOVEMENT_IN_TRANSFER} as in_transfer,
  alloc.allocated, alloc.allocated_currency`);

type MovementSqlRow = {
  id: string;
  account_id: string;
  account_name: string;
  account_kind: 'bank' | 'paypal';
  booking_date: string;
  amount: string;
  currency: string;
  entry_kind: 'transaction' | 'fee';
  original_amount: string | null;
  original_currency: string | null;
  counterparty_name: string | null;
  remittance: string | null;
  reference: string | null;
  details: string | null;
  in_transfer: boolean;
  allocated: string;
  allocated_currency: string | null;
};

const toMovementRow = (row: MovementSqlRow): PaymentMatchMovementRow => ({
  id: row.id,
  accountId: row.account_id,
  accountName: row.account_name,
  accountKind: row.account_kind,
  bookingDate: row.booking_date,
  amount: row.amount,
  currency: row.currency.trim(),
  entryKind: row.entry_kind,
  originalAmount: row.original_amount,
  originalCurrency: row.original_currency?.trim() ?? null,
  counterpartyName: row.counterparty_name,
  remittance: row.remittance,
  transactionId: row.reference,
  details: row.details,
  inInternalTransfer: row.in_transfer,
  allocated: row.allocated,
  allocatedCurrency: row.allocated_currency?.trim() ?? null,
});

export interface PaymentMatchMovementFilter {
  ids?: readonly string[];
  accountId?: string;
  from?: string;
  to?: string;
  direction?: 'incoming' | 'outgoing';
  /** Solo i lordi fuori dai giroconti confermati e con qualcosa ancora da assegnare (per le proposte). */
  onlyOpen?: boolean;
  limit?: number;
  /** `for share` sulle righe dei movimenti (dentro una transazione). */
  lock?: boolean;
}

/** Movimenti con quanto è già assegnato, dal più recente. */
export async function readPaymentMatchMovements(
  executor: PaymentMatchExecutor,
  organizationId: string,
  filter: PaymentMatchMovementFilter = {},
): Promise<PaymentMatchMovementRow[]> {
  if (filter.ids && filter.ids.length === 0) return [];
  const conditions: SQL[] = [sql`t.organization_id = ${organizationId}`];
  if (filter.ids) conditions.push(sql`t.id in (${sql.join(filter.ids.map((id) => sql`${id}`), sql`, `)})`);
  if (filter.accountId) conditions.push(sql`t.account_id = ${filter.accountId}`);
  if (filter.from) conditions.push(sql`t.booking_date >= ${filter.from}`);
  if (filter.to) conditions.push(sql`t.booking_date <= ${filter.to}`);
  if (filter.direction === 'incoming') conditions.push(sql`t.amount > 0`);
  if (filter.direction === 'outgoing') conditions.push(sql`t.amount < 0`);
  if (filter.onlyOpen) {
    conditions.push(sql`t.entry_kind = 'transaction' and not ${movementInTransfer}`);
    // già una spesa (classificata o pagamento di una spesa a mano): la spesa è quella, non si abbina (guardiano della 0058)
    conditions.push(sql`not ${movementIsExpenseSql('t')}`);
    // ancora da assegnare: nulla assegnato, oppure meno dell'importo confrontabile nella valuta delle assegnazioni
    conditions.push(sql`(alloc.allocated::numeric = 0 or alloc.allocated::numeric < abs(
      case when alloc.allocated_currency = 'EUR' then t.amount
           when alloc.allocated_currency = t.original_currency then t.original_amount
           else 0 end))`);
  }
  const rows = await executor.execute<MovementSqlRow>(sql`
    select ${movementSelect}
    from bank_transactions t
    join bank_accounts a on a.organization_id = t.organization_id and a.id = t.account_id
    ${movementAllocatedJoin}
    where ${sql.join(conditions, sql` and `)}
    order by t.booking_date desc, t.created_at desc, t.id desc
    ${filter.limit !== undefined ? sql`limit ${filter.limit}` : sql``}
    ${filter.lock ? sql`for share of t` : sql``}`);
  return rows.map(toMovementRow);
}

/**
 * Rata (alias) con almeno un abbinamento bancario confermato e non annullato, anche parziale: in banca risulta pagata,
 * tutta o in parte, quindi non si sollecita (puntata 104). Unico predicato per elenco, anteprima, preparazione e invio.
 */
export const installmentMatchedAtBankSql = (alias: string): SQL =>
  sql.raw(`exists (
    select 1 from payment_match_allocations al
    join payment_matches m on m.organization_id = al.organization_id and m.id = al.match_id and m.status = 'confirmed'
    where al.organization_id = ${alias}.organization_id and al.invoice_payment_id = ${alias}.id)`);

/** Somma assegnata a ogni rata negli abbinamenti confermati. */
const installmentAllocatedJoin = sql.raw(`
  left join lateral (
    select coalesce(sum(al.amount), 0)::text as allocated
    from payment_match_allocations al
    join payment_matches m on m.organization_id = al.organization_id and m.id = al.match_id and m.status = 'confirmed'
    where al.organization_id = p.organization_id and al.invoice_payment_id = p.id
  ) alloc on true`);

/**
 * Documento stornato: almeno una sua rata non rimossa è `reversed` (lo dice Fatture in Cloud; mai ricavato da note di
 * credito simili). Le rate rimosse non contano: Fatture in Cloud non le dà più. Alias `p` della rata.
 */
const DOCUMENT_REVERSED = `exists (
    select 1 from invoice_payments q
    where q.organization_id = p.organization_id and q.invoice_id = p.invoice_id
      and q.status = 'reversed' and q.removed_at is null)`;
/** Documento non più presente in Fatture in Cloud (alias `i` della fattura). */
const DOCUMENT_MISSING = `(i.missing_since is not null)`;

/**
 * Rata aperta in SQL, la stessa di `isInstallmentOpen` di core (alias `p`, `i` e `alloc`): `not_paid`, non rimossa,
 * documento presente e non stornato, importo e residuo maggiori di zero.
 */
export const INSTALLMENT_OPEN_SQL = sql.raw(`(p.status = 'not_paid' and p.removed_at is null and not ${DOCUMENT_MISSING}
  and not ${DOCUMENT_REVERSED} and p.amount > 0 and alloc.allocated::numeric < p.amount)`);

const installmentSelect = sql.raw(`
  p.id, p.invoice_id, i.number as invoice_number, i.direction, i.document_type,
  coalesce(i.client_id, i.supplier_id) as counterparty_id, coalesce(c.name, s.name) as counterparty_name,
  p.amount::text as amount, p.currency, p.status, p.paid_on::text as paid_on, p.due_date::text as due_date,
  (p.removed_at is not null) as removed, ${DOCUMENT_MISSING} as document_missing, ${DOCUMENT_REVERSED} as document_reversed,
  alloc.allocated, i.issue_date::text as issue_date`);

const installmentJoins = sql.raw(`
  join invoices i on i.organization_id = p.organization_id and i.id = p.invoice_id
  left join clients c on c.organization_id = i.organization_id and c.id = i.client_id
  left join suppliers s on s.organization_id = i.organization_id and s.id = i.supplier_id`);

type InstallmentSqlRow = {
  id: string;
  invoice_id: string;
  invoice_number: string;
  direction: 'issued' | 'received';
  document_type: 'invoice' | 'credit_note';
  counterparty_id: string | null;
  counterparty_name: string | null;
  amount: string;
  currency: string;
  status: 'paid' | 'not_paid' | 'reversed';
  paid_on: string | null;
  due_date: string | null;
  removed: boolean;
  document_missing: boolean;
  document_reversed: boolean;
  allocated: string;
  issue_date: string | null;
};

const toInstallmentRow = (row: InstallmentSqlRow): PaymentMatchInstallmentRow => ({
  id: row.id,
  invoiceId: row.invoice_id,
  invoiceNumber: row.invoice_number,
  direction: row.direction,
  documentType: row.document_type,
  counterpartyId: row.counterparty_id,
  counterpartyName: row.counterparty_name,
  amount: row.amount,
  currency: row.currency.trim(),
  status: row.status,
  paidOn: row.paid_on,
  dueDate: row.due_date,
  removed: row.removed,
  documentMissing: row.document_missing,
  documentReversed: row.document_reversed,
  allocated: row.allocated,
  issueDate: row.issue_date,
});

/**
 * Perché una rata si conta a parte nel riepilogo, in SQL, lo stesso di `installmentClosedReason` di core (una prova li
 * confronta; alias `p`, `i` e `alloc`): documento stornato, altrimenti non più presente, altrimenti pagata in Fatture in
 * Cloud senza nulla assegnato; null per le altre e per le rimosse o a importo zero.
 */
export const INSTALLMENT_CLOSED_REASON_SQL = sql.raw(`(case
  when p.removed_at is not null or p.amount <= 0 then null
  when p.status = 'reversed' or ${DOCUMENT_REVERSED} then 'DOCUMENT_REVERSED'
  when ${DOCUMENT_MISSING} then 'DOCUMENT_MISSING'
  when p.status = 'paid' and alloc.allocated::numeric <= 0 then 'INSTALLMENT_PAID_IN_FIC'
  else null end)`);

/**
 * Situazione di una rata in SQL, la stessa di `installmentSituation` di core (una prova le confronta; alias `p`, `i` e
 * `alloc`): null per una rata rimossa, a importo zero, di un documento stornato o non più presente.
 */
export const INSTALLMENT_SITUATION_SQL = sql.raw(`(case
  when p.removed_at is not null or p.status = 'reversed' or p.amount <= 0 or ${DOCUMENT_MISSING} or ${DOCUMENT_REVERSED} then null
  when p.status = 'not_paid' and alloc.allocated::numeric > 0 then 'paid_at_bank_not_in_fic'
  when alloc.allocated::numeric >= p.amount then 'matched'
  when alloc.allocated::numeric > 0 then 'partially_matched'
  when p.status = 'paid' then 'paid_in_fic_without_movement'
  else 'open' end)`);

export interface PaymentMatchInstallmentFilter {
  ids?: readonly string[];
  direction?: 'issued' | 'received';
  invoiceId?: string;
  /** Situazione calcolata (vedi `INSTALLMENT_SITUATION_SQL`). */
  situation?: string;
  /** Solo le rate aperte (`INSTALLMENT_OPEN_SQL`, come `isInstallmentOpen` di core): per proposte e abbinamento a mano. */
  onlyOpen?: boolean;
  /** Solo nella valuta indicata. */
  currency?: string;
  /** Cerca per numero della fattura o nome della controparte. */
  q?: string;
  /** Data di riferimento (pagamento, altrimenti scadenza) entro questo intervallo, estremi compresi. */
  referenceFrom?: string;
  referenceTo?: string;
  limit?: number;
  offset?: number;
  lock?: boolean;
}

function installmentConditions(organizationId: string, filter: PaymentMatchInstallmentFilter): SQL[] {
  const conditions: SQL[] = [sql`p.organization_id = ${organizationId}`];
  if (filter.ids) conditions.push(sql`p.id in (${sql.join(filter.ids.map((id) => sql`${id}`), sql`, `)})`);
  if (filter.direction) conditions.push(sql`i.direction = ${filter.direction}`);
  if (filter.invoiceId) conditions.push(sql`p.invoice_id = ${filter.invoiceId}`);
  if (filter.currency) conditions.push(sql`p.currency = ${filter.currency}`);
  if (filter.situation) conditions.push(sql`${INSTALLMENT_SITUATION_SQL} = ${filter.situation}`);
  if (filter.onlyOpen) conditions.push(INSTALLMENT_OPEN_SQL);
  if (filter.q) {
    const pattern = `%${filter.q.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
    conditions.push(sql`(i.number ilike ${pattern} or coalesce(c.name, s.name) ilike ${pattern})`);
  }
  if (filter.referenceFrom) conditions.push(sql`coalesce(p.paid_on, p.due_date) >= ${filter.referenceFrom}`);
  if (filter.referenceTo) conditions.push(sql`coalesce(p.paid_on, p.due_date) <= ${filter.referenceTo}`);
  return conditions;
}

/** Rate con quanto è già assegnato, dalla data di riferimento più recente. */
export async function readPaymentMatchInstallments(
  executor: PaymentMatchExecutor,
  organizationId: string,
  filter: PaymentMatchInstallmentFilter = {},
): Promise<PaymentMatchInstallmentRow[]> {
  if (filter.ids && filter.ids.length === 0) return [];
  const rows = await executor.execute<InstallmentSqlRow>(sql`
    select ${installmentSelect}
    from invoice_payments p
    ${installmentJoins}
    ${installmentAllocatedJoin}
    where ${sql.join(installmentConditions(organizationId, filter), sql` and `)}
    order by coalesce(p.paid_on, p.due_date) desc nulls last, i.number, p.id
    ${filter.limit !== undefined ? sql`limit ${filter.limit}` : sql``}
    ${filter.offset ? sql`offset ${filter.offset}` : sql``}
    ${filter.lock ? sql`for share of p` : sql``}`);
  return rows.map(toInstallmentRow);
}

/** Fattura letta per le citazioni dei movimenti (puntata 57, prompt 6): anche chiusa, con lo stato dalle sue rate. */
export interface PaymentMatchInvoiceRow {
  invoiceId: string;
  invoiceNumber: string;
  direction: 'issued' | 'received';
  documentType: 'invoice' | 'credit_note';
  counterpartyId: string | null;
  counterpartyName: string | null;
  issueDate: string | null;
  /** Dalle rate non rimosse: non più presente, stornata (una rata `reversed`), chiusa (tutte pagate), altrimenti aperta. */
  state: 'open' | 'paid_in_fic' | 'reversed' | 'missing';
}

export interface PaymentMatchInvoiceFilter {
  /** Fatture di queste controparti (cliente o fornitore). */
  counterpartyIds?: readonly string[];
  /** Fatture il cui primo gruppo di cifre del numero, senza zeri in testa, è uno di questi (il confronto esatto lo fa core). */
  numberKeys?: readonly string[];
  limit?: number;
}

/**
 * Fatture per le citazioni: delle controparti indicate o con i numeri indicati (almeno uno dei due filtri; vuoti ⇒
 * nessuna). Il numero si confronta qui solo in grande (cifre del numero, senza zeri in testa, comprese quelle dopo un
 * anno «2026/38»): il confronto esatto con le citazioni è `invoiceIsCited` di core.
 */
export async function readPaymentMatchInvoices(
  executor: PaymentMatchExecutor,
  organizationId: string,
  filter: PaymentMatchInvoiceFilter,
): Promise<PaymentMatchInvoiceRow[]> {
  const conditions: SQL[] = [];
  const list = (ids: readonly string[]) => sql.join(ids.map((id) => sql`${id}`), sql`, `);
  if (filter.counterpartyIds && filter.counterpartyIds.length > 0) {
    conditions.push(sql`coalesce(i.client_id, i.supplier_id) in (${list(filter.counterpartyIds)})`);
  }
  if (filter.numberKeys && filter.numberKeys.length > 0) {
    conditions.push(sql`exists (select 1 from regexp_matches(i.number, '[0-9]+', 'g') as g(part)
      where ltrim(g.part[1], '0') in (${list(filter.numberKeys)}))`);
  }
  if (conditions.length === 0) return [];
  const rows = await executor.execute<{
    id: string;
    number: string;
    direction: 'issued' | 'received';
    document_type: 'invoice' | 'credit_note';
    counterparty_id: string | null;
    counterparty_name: string | null;
    issue_date: string | null;
    state: 'open' | 'paid_in_fic' | 'reversed' | 'missing';
  }>(sql`
    select i.id, i.number, i.direction, i.document_type, coalesce(i.client_id, i.supplier_id) as counterparty_id,
           coalesce(c.name, s.name) as counterparty_name, i.issue_date::text as issue_date,
           case
             when i.missing_since is not null then 'missing'
             when exists (select 1 from invoice_payments q where q.organization_id = i.organization_id and q.invoice_id = i.id
                            and q.status = 'reversed' and q.removed_at is null) then 'reversed'
             when exists (select 1 from invoice_payments q where q.organization_id = i.organization_id and q.invoice_id = i.id
                            and q.removed_at is null)
              and not exists (select 1 from invoice_payments q where q.organization_id = i.organization_id and q.invoice_id = i.id
                            and q.removed_at is null and q.status <> 'paid') then 'paid_in_fic'
             else 'open'
           end as state
    from invoices i
    left join clients c on c.organization_id = i.organization_id and c.id = i.client_id
    left join suppliers s on s.organization_id = i.organization_id and s.id = i.supplier_id
    where i.organization_id = ${organizationId} and (${sql.join(conditions, sql` or `)})
    order by i.issue_date desc, i.number, i.id
    ${filter.limit !== undefined ? sql`limit ${filter.limit}` : sql``}`);
  return rows.map((row) => ({
    invoiceId: row.id,
    invoiceNumber: row.number,
    direction: row.direction,
    documentType: row.document_type,
    counterpartyId: row.counterparty_id,
    counterpartyName: row.counterparty_name,
    issueDate: row.issue_date,
    state: row.state,
  }));
}

/** Quante rate passano il filtro (per la paginazione). */
export async function countPaymentMatchInstallments(
  executor: PaymentMatchExecutor,
  organizationId: string,
  filter: PaymentMatchInstallmentFilter = {},
): Promise<number> {
  if (filter.ids && filter.ids.length === 0) return 0;
  const [row] = await executor.execute<{ n: number }>(sql`
    select count(*)::int as n
    from invoice_payments p
    ${installmentJoins}
    ${installmentAllocatedJoin}
    where ${sql.join(installmentConditions(organizationId, filter), sql` and `)}`);
  return row?.n ?? 0;
}

/** Chiavi delle proposte scartate (`<movimento>:<rate in ordine>`, come `paymentMatchProposalKey` di core). */
export async function readPaymentMatchDiscardKeys(executor: PaymentMatchExecutor, organizationId: string): Promise<Set<string>> {
  const rows = await executor.execute<{ key: string }>(sql`
    select bank_transaction_id::text || ':' || array_to_string(invoice_payment_ids, ',') as key
    from payment_match_discards where organization_id = ${organizationId}`);
  return new Set(rows.map((row) => row.key));
}

export interface PaymentMatchAllocationWrite {
  bankTransactionId: string;
  invoicePaymentId: string;
  amount: string;
  currency: string;
}

/**
 * Scrive un abbinamento confermato e le sue assegnazioni, nella transazione del chiamante (che ha già preso il lock e
 * controllato tutto con le regole di core: il database ricontrolla e rifiuta comunque).
 */
export async function insertPaymentMatch(
  tx: PaymentMatchExecutor,
  input: { organizationId: string; confirmedBy: string; note: string | null; allocations: readonly PaymentMatchAllocationWrite[] },
): Promise<string> {
  const [match] = await tx.execute<{ id: string }>(sql`
    insert into payment_matches (organization_id, status, note, confirmed_by)
    values (${input.organizationId}, 'confirmed', ${input.note}, ${input.confirmedBy})
    returning id`);
  if (!match) throw new Error('Inserimento dell’abbinamento senza risultato');
  for (const allocation of input.allocations) {
    await tx.execute(sql`
      insert into payment_match_allocations (organization_id, match_id, bank_transaction_id, invoice_payment_id, amount, currency)
      values (${input.organizationId}, ${match.id}, ${allocation.bankTransactionId}, ${allocation.invoicePaymentId},
        ${allocation.amount}, ${allocation.currency})`);
  }
  return match.id;
}

/** Annulla un abbinamento confermato (il guardiano scrive l'ora); restituisce lo stato trovato prima, null se manca. */
export async function cancelPaymentMatch(
  tx: PaymentMatchExecutor,
  input: { organizationId: string; matchId: string; cancelledBy: string; reason: string },
): Promise<string | null> {
  const [current] = await tx.execute<{ status: string }>(sql`
    select status from payment_matches where organization_id = ${input.organizationId} and id = ${input.matchId} for update`);
  if (!current) return null;
  if (current.status !== 'confirmed') return current.status;
  await tx.execute(sql`
    update payment_matches set status = 'cancelled', cancelled_by = ${input.cancelledBy}, cancelled_at = now(),
      cancel_reason = ${input.reason}
    where organization_id = ${input.organizationId} and id = ${input.matchId}`);
  return 'confirmed';
}

/** Scarta una proposta (rate in ordine crescente, come vuole il database); restituisce l'id. */
export async function insertPaymentMatchDiscard(
  tx: PaymentMatchExecutor,
  input: { organizationId: string; bankTransactionId: string; invoicePaymentIds: readonly string[]; reason: string; createdBy: string },
): Promise<string> {
  const ids = [...input.invoicePaymentIds].sort();
  const [row] = await tx.execute<{ id: string }>(sql`
    insert into payment_match_discards (organization_id, bank_transaction_id, invoice_payment_ids, reason, created_by)
    values (${input.organizationId}, ${input.bankTransactionId},
      array[${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)}]::uuid[], ${input.reason}, ${input.createdBy})
    returning id`);
  if (!row) throw new Error('Inserimento dello scarto senza risultato');
  return row.id;
}

/** Assegnazione letta con il suo abbinamento. */
export interface PaymentMatchAllocationRow {
  id: string;
  matchId: string;
  matchStatus: 'confirmed' | 'cancelled';
  confirmedAt: string;
  bankTransactionId: string;
  invoicePaymentId: string;
  amount: string;
  currency: string;
}

export interface PaymentMatchAllocationFilter {
  matchIds?: readonly string[];
  transactionIds?: readonly string[];
  installmentIds?: readonly string[];
  /** Solo gli abbinamenti confermati. */
  onlyConfirmed?: boolean;
}

/** Assegnazioni degli abbinamenti, movimenti o rate indicati. */
export async function readPaymentMatchAllocations(
  executor: PaymentMatchExecutor,
  organizationId: string,
  filter: PaymentMatchAllocationFilter,
): Promise<PaymentMatchAllocationRow[]> {
  const list = (ids: readonly string[]) => sql.join(ids.map((id) => sql`${id}`), sql`, `);
  const conditions: SQL[] = [sql`al.organization_id = ${organizationId}`];
  for (const ids of [filter.matchIds, filter.transactionIds, filter.installmentIds]) if (ids && ids.length === 0) return [];
  if (filter.matchIds) conditions.push(sql`al.match_id in (${list(filter.matchIds)})`);
  if (filter.transactionIds) conditions.push(sql`al.bank_transaction_id in (${list(filter.transactionIds)})`);
  if (filter.installmentIds) conditions.push(sql`al.invoice_payment_id in (${list(filter.installmentIds)})`);
  if (filter.onlyConfirmed) conditions.push(sql`m.status = 'confirmed'`);
  const rows = await executor.execute<{
    id: string;
    match_id: string;
    status: 'confirmed' | 'cancelled';
    confirmed_at: string;
    bank_transaction_id: string;
    invoice_payment_id: string;
    amount: string;
    currency: string;
  }>(sql`
    select al.id, al.match_id, m.status, m.confirmed_at::text as confirmed_at, al.bank_transaction_id, al.invoice_payment_id,
           al.amount::text as amount, al.currency
    from payment_match_allocations al
    join payment_matches m on m.organization_id = al.organization_id and m.id = al.match_id
    where ${sql.join(conditions, sql` and `)}
    order by m.confirmed_at desc, al.match_id, al.created_at, al.id`);
  return rows.map((row) => ({
    id: row.id,
    matchId: row.match_id,
    matchStatus: row.status,
    confirmedAt: row.confirmed_at,
    bankTransactionId: row.bank_transaction_id,
    invoicePaymentId: row.invoice_payment_id,
    amount: row.amount,
    currency: row.currency.trim(),
  }));
}

/**
 * Situazione di un movimento in SQL (alias `t` e `alloc`), la stessa di `movementSituation` di core (una prova le
 * confronta): commissione, giroconto, senza abbinamenti, abbinato del tutto o in parte.
 */
export const MOVEMENT_SITUATION_SQL = sql.raw(`(case
  when t.entry_kind = 'fee' then 'fee'
  when ${MOVEMENT_IN_TRANSFER} then 'internal_transfer'
  when alloc.allocated::numeric <= 0 or alloc.allocated_currency is null then 'unmatched'
  when alloc.allocated::numeric >= abs(case when alloc.allocated_currency = 'EUR' then t.amount
    when alloc.allocated_currency = t.original_currency then t.original_amount end) then 'matched'
  else 'partially_matched' end)`);

/** Identificativi dei movimenti dell'azienda nelle situazioni indicate (per il filtro `match` dei movimenti). */
export function movementIdsInSituations(organizationId: string, situations: readonly string[]): SQL {
  return sql`select t.id from bank_transactions t ${movementAllocatedJoin}
    where t.organization_id = ${organizationId}
      and ${MOVEMENT_SITUATION_SQL} in (${sql.join(situations.map((value) => sql`${value}`), sql`, `)})`;
}

/**
 * Riepilogo della riconciliazione: rate da riconciliare per verso, situazione e valuta (senza le pagate in Fatture in
 * Cloud senza movimento); a parte le rate non da riconciliare (pagate in Fatture in Cloud, di documenti stornati o non
 * più presenti), per verso, motivo e valuta; movimenti per verso e situazione.
 */
export async function readPaymentMatchSummary(executor: PaymentMatchExecutor, organizationId: string) {
  const installments = await executor.execute<{
    direction: 'issued' | 'received';
    situation: string;
    currency: string;
    count: number;
    amount: string;
    allocated: string;
  }>(sql`
    select i.direction, ${INSTALLMENT_SITUATION_SQL} as situation, p.currency, count(*)::int as count,
           sum(p.amount)::text as amount, sum(alloc.allocated::numeric)::text as allocated
    from invoice_payments p
    ${installmentJoins}
    ${installmentAllocatedJoin}
    where p.organization_id = ${organizationId} and ${INSTALLMENT_SITUATION_SQL} is not null
      and ${INSTALLMENT_SITUATION_SQL} <> 'paid_in_fic_without_movement'
    group by 1, 2, 3
    order by 1, 2, 3`);
  const closed = await executor.execute<{ direction: 'issued' | 'received'; reason: string; currency: string; count: number; amount: string }>(sql`
    select i.direction, ${INSTALLMENT_CLOSED_REASON_SQL} as reason, p.currency, count(*)::int as count, sum(p.amount)::text as amount
    from invoice_payments p
    ${installmentJoins}
    ${installmentAllocatedJoin}
    where p.organization_id = ${organizationId} and ${INSTALLMENT_CLOSED_REASON_SQL} is not null
    group by 1, 2, 3
    order by 1, 2, 3`);
  const movements = await executor.execute<{ direction: 'incoming' | 'outgoing'; situation: string; count: number; amount: string }>(sql`
    select case when t.amount > 0 then 'incoming' else 'outgoing' end as direction, ${MOVEMENT_SITUATION_SQL} as situation,
           count(*)::int as count, sum(t.amount)::text as amount
    from bank_transactions t
    ${movementAllocatedJoin}
    where t.organization_id = ${organizationId}
    group by 1, 2
    order by 1, 2`);
  const [matches] = await executor.execute<{ n: number }>(sql`
    select count(*)::int as n from payment_matches where organization_id = ${organizationId} and status = 'confirmed'`);
  return {
    installments: installments.map((row) => ({ ...row, currency: row.currency.trim() })),
    closed: closed.map((row) => ({ ...row, currency: row.currency.trim() })),
    movements,
    confirmedMatches: matches?.n ?? 0,
  };
}

/** Elenco degli abbinamenti dal più recente (id e verso), con il totale per la paginazione. */
export async function readPaymentMatchPage(
  executor: PaymentMatchExecutor,
  organizationId: string,
  filter: { status?: string; direction?: string; accountId?: string; limit: number; offset: number },
): Promise<{ ids: string[]; total: number }> {
  const conditions: SQL[] = [sql`m.organization_id = ${organizationId}`];
  if (filter.status) conditions.push(sql`m.status = ${filter.status}`);
  if (filter.direction) {
    conditions.push(sql`exists (select 1 from payment_match_allocations al
      join invoice_payments p on p.organization_id = al.organization_id and p.id = al.invoice_payment_id
      join invoices i on i.organization_id = p.organization_id and i.id = p.invoice_id
      where al.organization_id = m.organization_id and al.match_id = m.id and i.direction = ${filter.direction})`);
  }
  if (filter.accountId) {
    conditions.push(sql`exists (select 1 from payment_match_allocations al
      join bank_transactions t on t.organization_id = al.organization_id and t.id = al.bank_transaction_id
      where al.organization_id = m.organization_id and al.match_id = m.id and t.account_id = ${filter.accountId})`);
  }
  const where = sql.join(conditions, sql` and `);
  const [total] = await executor.execute<{ n: number }>(sql`select count(*)::int as n from payment_matches m where ${where}`);
  const rows = await executor.execute<{ id: string }>(sql`
    select m.id from payment_matches m where ${where}
    order by coalesce(m.cancelled_at, m.confirmed_at) desc, m.id desc
    limit ${filter.limit} offset ${filter.offset}`);
  return { ids: rows.map((row) => row.id), total: total?.n ?? 0 };
}

/** Abbinamenti per id: stato, nota, annullamento. */
export async function readPaymentMatchHeads(executor: PaymentMatchExecutor, organizationId: string, ids: readonly string[]) {
  if (ids.length === 0) return [];
  return executor.execute<{
    id: string;
    status: 'confirmed' | 'cancelled';
    note: string | null;
    confirmed_at: string;
    cancelled_at: string | null;
    cancel_reason: string | null;
  }>(sql`
    select id, status, note, confirmed_at::text as confirmed_at, cancelled_at::text as cancelled_at, cancel_reason
    from payment_matches
    where organization_id = ${organizationId} and id in (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})`);
}
