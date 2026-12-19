import { type SQL, sql } from 'drizzle-orm';
import type { Database } from './index.js';

// Spese (migrazione 0058, puntata 59). Qui le letture e le scritture: le categorie lette da Fatture in Cloud, le fonti
// dell'elenco unico (documenti ricevuti, uscite classificate come spesa, spese a mano), le uscite da classificare, le
// versioni della classificazione e le spese a mano. L'elenco lo compone la regola pura di core (`composeExpenses`); i
// guardiani del database ripetono i controlli sotto il blocco della riga del movimento. Nessuna regola sceglie una
// categoria. Controparti, causali, dettagli e IBAN sono dati personali: mai nei log.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
/** La connessione o una transazione aperta. */
export type ExpenseExecutor = Pick<Transaction, 'execute'>;

// ---------------------------------------------------------------------------------------------------------------
// Condizioni sul movimento in SQL (le stesse delle funzioni della 0058)
// ---------------------------------------------------------------------------------------------------------------

/** Ultimo tipo di versione della classificazione del movimento con alias `alias` (null se mai classificato). */
const latestKindSql = (alias: string) => `(select c.kind from bank_transaction_classifications c
    where c.organization_id = ${alias}.organization_id and c.bank_transaction_id = ${alias}.id
    order by c.version desc limit 1)`;

const inTransferSql = (alias: string) => `exists (select 1 from internal_transfers x
    where x.organization_id = ${alias}.organization_id and x.status = 'confirmed'
      and (x.outgoing_transaction_id = ${alias}.id or x.incoming_transaction_id = ${alias}.id))`;

const matchedSql = (alias: string) => `exists (select 1 from payment_match_allocations al
    join payment_matches m on m.organization_id = al.organization_id and m.id = al.match_id and m.status = 'confirmed'
    where al.organization_id = ${alias}.organization_id and al.bank_transaction_id = ${alias}.id)`;

const paysManualSql = (alias: string) => `exists (select 1 from manual_expenses e
    where e.organization_id = ${alias}.organization_id and e.bank_transaction_id = ${alias}.id and e.status = 'active')`;

/**
 * Il movimento con alias `alias` è già una spesa: classificato come spesa (ultima versione) o pagamento di una spesa a
 * mano non annullata. Un movimento così non entra in un giroconto né in un abbinamento (lo rifiutano anche i guardiani).
 */
export function movementIsExpenseSql(alias: string): SQL {
  return sql.raw(`(coalesce(${latestKindSql(alias)}, '') = 'expense' or ${paysManualSql(alias)})`);
}

/**
 * Uscita da classificare (alias `t`): negativa, lorda o commissione, fuori dai giroconti confermati, non abbinata, non
 * pagamento di una spesa a mano, senza esito (mai classificata o con l'ultima versione annullata).
 */
export const UNCLASSIFIED_SQL = sql.raw(`(t.amount < 0 and t.entry_kind in ('transaction', 'fee')
  and not ${inTransferSql('t')} and not ${matchedSql('t')} and not ${paysManualSql('t')}
  and coalesce(${latestKindSql('t')}, 'cancelled') = 'cancelled')`);

/** Movimento (alias `t`) in un giroconto confermato o abbinato a una fattura: ha già la sua spiegazione. */
export const SETTLED_ELSEWHERE_SQL = sql.raw(`(${inTransferSql('t')} or ${matchedSql('t')})`);

// ---------------------------------------------------------------------------------------------------------------
// Categorie di Fatture in Cloud
// ---------------------------------------------------------------------------------------------------------------

/**
 * Salva le categorie lette da Fatture in Cloud: nuove inserite, esistenti segnate viste ora (e di nuovo presenti), quelle
 * che non tornano più segnate `missing_since` (mai cancellate: le classificazioni di prima restano leggibili). Va
 * chiamata solo con l'elenco intero; i nomi già ripuliti (senza spazi ai lati, non vuoti, al più 200 caratteri).
 */
export async function saveFicExpenseCategories(
  executor: ExpenseExecutor,
  organizationId: string,
  names: readonly string[],
  seenAt: Date,
): Promise<{ created: number; updated: number; missing: number }> {
  const unique = [...new Set(names)];
  let created = 0;
  let updated = 0;
  const at = seenAt.toISOString();
  for (const name of unique) {
    const rows = await executor.execute<{ inserted: boolean }>(sql`
      insert into fic_expense_categories (organization_id, name, first_seen_at, last_seen_at, missing_since)
      values (${organizationId}, ${name}, ${at}, ${at}, null)
      on conflict (organization_id, name) do update set
        last_seen_at = greatest(fic_expense_categories.first_seen_at, excluded.last_seen_at),
        missing_since = null, updated_at = now()
      returning (xmax = 0) as inserted`);
    if (rows[0]?.inserted) created += 1;
    else updated += 1;
  }
  const missing = await executor.execute<{ id: string }>(sql`
    update fic_expense_categories set missing_since = ${at}, updated_at = now()
    where organization_id = ${organizationId} and missing_since is null
      and name not in (select jsonb_array_elements_text(${JSON.stringify(unique)}::jsonb))
    returning id`);
  return { created, updated, missing: missing.length };
}

export interface ExpenseCategoryRow {
  id: string;
  name: string;
  firstSeenAt: string;
  lastSeenAt: string;
  missingSince: string | null;
}

const iso = (value: string | Date | null): string | null =>
  value === null ? null : value instanceof Date ? value.toISOString() : new Date(value).toISOString();

/** Categorie dell'azienda in ordine di nome, le categorie scritte solo sui documenti e l'ultima lettura. */
export async function readExpenseCategories(
  executor: ExpenseExecutor,
  organizationId: string,
): Promise<{ items: ExpenseCategoryRow[]; documentOnly: string[]; lastReadAt: string | null }> {
  const rows = await executor.execute<{ id: string; name: string; first_seen_at: string; last_seen_at: string; missing_since: string | null }>(sql`
    select id, name, first_seen_at, last_seen_at, missing_since from fic_expense_categories
    where organization_id = ${organizationId}
    order by name, id`);
  const documentOnly = await executor.execute<{ category: string }>(sql`
    select distinct i.category from invoices i
    where i.organization_id = ${organizationId} and i.direction = 'received' and i.category is not null
      and not exists (select 1 from fic_expense_categories c
        where c.organization_id = i.organization_id and c.name = i.category and c.missing_since is null)
    order by i.category`);
  const items = rows.map((row) => ({
    id: row.id,
    name: row.name,
    firstSeenAt: iso(row.first_seen_at) as string,
    lastSeenAt: iso(row.last_seen_at) as string,
    missingSince: iso(row.missing_since),
  }));
  const lastReadAt = items.reduce<string | null>((latest, item) => (latest === null || item.lastSeenAt > latest ? item.lastSeenAt : latest), null);
  return {
    items: items.sort((a, b) => a.name.localeCompare(b.name, 'it')),
    documentOnly: documentOnly.map((row) => row.category).filter((name) => !items.some((item) => item.name === name && item.missingSince === null)),
    lastReadAt,
  };
}

/** Una categoria dell'azienda, o null (inesistente o di un'altra azienda). */
export async function readExpenseCategory(executor: ExpenseExecutor, organizationId: string, id: string): Promise<ExpenseCategoryRow | null> {
  const rows = await executor.execute<{ id: string; name: string; first_seen_at: string; last_seen_at: string; missing_since: string | null }>(sql`
    select id, name, first_seen_at, last_seen_at, missing_since from fic_expense_categories
    where organization_id = ${organizationId} and id = ${id}`);
  const row = rows[0];
  return row
    ? { id: row.id, name: row.name, firstSeenAt: iso(row.first_seen_at) as string, lastSeenAt: iso(row.last_seen_at) as string, missingSince: iso(row.missing_since) }
    : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Fonti dell'elenco unico
// ---------------------------------------------------------------------------------------------------------------

export interface ExpenseSourceFilter {
  /** Giorno compreso (documento, contabile o della spesa). */
  from?: string;
  to?: string;
}

export interface ExpenseInvoiceSourceRow {
  id: string;
  documentType: 'invoice' | 'credit_note';
  number: string;
  issueDate: string;
  currency: string;
  netAmount: string;
  vatAmount: string;
  totalAmount: string;
  category: string | null;
  supplierId: string | null;
  counterpartyName: string | null;
  reversed: boolean;
  missing: boolean;
}

export interface ExpenseMovementSourceRow {
  id: string;
  entryKind: 'transaction' | 'fee';
  bookingDate: string;
  amount: string;
  currency: string;
  category: string;
  counterpartyName: string | null;
  note: string | null;
  accountId: string;
  accountName: string;
  inConfirmedTransfer: boolean;
  matchedToInvoice: boolean;
}

export interface ExpenseManualSourceRow {
  id: string;
  spentOn: string;
  amount: string;
  category: string;
  counterparty: string;
  description: string;
  bankTransactionId: string | null;
}

const range = (column: string, filter: ExpenseSourceFilter): SQL[] => {
  const conditions: SQL[] = [];
  if (filter.from) conditions.push(sql`${sql.raw(column)} >= ${filter.from}`);
  if (filter.to) conditions.push(sql`${sql.raw(column)} <= ${filter.to}`);
  return conditions;
};

const andAll = (conditions: SQL[]) => sql.join(conditions, sql` and `);

/**
 * Le tre fonti dell'elenco nel periodo, lette nella stessa transazione (chi chiama la apre `repeatable read`): tutti i
 * documenti ricevuti (anche stornati e non più presenti, che la regola esclude e conta), le uscite e le commissioni la cui
 * ultima classificazione è una spesa (con le difese contro i doppioni), le spese a mano non annullate.
 */
export async function readExpenseSources(
  executor: ExpenseExecutor,
  organizationId: string,
  filter: ExpenseSourceFilter = {},
): Promise<{ invoices: ExpenseInvoiceSourceRow[]; movements: ExpenseMovementSourceRow[]; manual: ExpenseManualSourceRow[] }> {
  const invoices = await executor.execute<{
    id: string;
    document_type: 'invoice' | 'credit_note';
    number: string;
    issue_date: string;
    currency: string;
    net_amount: string;
    vat_amount: string;
    total_amount: string;
    category: string | null;
    supplier_id: string | null;
    supplier_name: string | null;
    reversed: boolean;
    missing: boolean;
  }>(sql`
    select i.id, i.document_type, i.number, i.issue_date::text as issue_date, i.currency, i.net_amount::text as net_amount,
      i.vat_amount::text as vat_amount, i.total_amount::text as total_amount, i.category, i.supplier_id,
      s.name as supplier_name, (b.payment_status = 'reversed') as reversed, (i.missing_since is not null) as missing
    from invoices i
    left join invoice_balances b on b.organization_id = i.organization_id and b.invoice_id = i.id
    left join suppliers s on s.organization_id = i.organization_id and s.id = i.supplier_id
    where ${andAll([sql`i.organization_id = ${organizationId}`, sql`i.direction = 'received'`, ...range('i.issue_date', filter)])}
    order by i.issue_date desc, i.id`);
  const movements = await executor.execute<{
    id: string;
    entry_kind: 'transaction' | 'fee';
    booking_date: string;
    amount: string;
    currency: string;
    category: string;
    counterparty_name: string | null;
    note: string | null;
    account_id: string;
    account_name: string;
    in_transfer: boolean;
    matched: boolean;
  }>(sql`
    select t.id, t.entry_kind, t.booking_date::text as booking_date, t.amount::text as amount, t.currency,
      cat.name as category, t.counterparty_name, lc.note, t.account_id, a.name as account_name,
      ${sql.raw(inTransferSql('t'))} as in_transfer, ${sql.raw(matchedSql('t'))} as matched
    from bank_transactions t
    join bank_accounts a on a.organization_id = t.organization_id and a.id = t.account_id
    join lateral (
      select c.kind, c.category_id, c.note from bank_transaction_classifications c
      where c.organization_id = t.organization_id and c.bank_transaction_id = t.id
      order by c.version desc limit 1
    ) lc on lc.kind = 'expense'
    join fic_expense_categories cat on cat.organization_id = t.organization_id and cat.id = lc.category_id
    where ${andAll([sql`t.organization_id = ${organizationId}`, ...range('t.booking_date', filter)])}
    order by t.booking_date desc, t.id`);
  const manual = await executor.execute<{
    id: string;
    spent_on: string;
    amount: string;
    category: string;
    counterparty: string;
    description: string;
    bank_transaction_id: string | null;
  }>(sql`
    select e.id, e.spent_on::text as spent_on, e.amount::text as amount, cat.name as category, e.counterparty,
      e.description, e.bank_transaction_id
    from manual_expenses e
    join fic_expense_categories cat on cat.organization_id = e.organization_id and cat.id = e.category_id
    where ${andAll([sql`e.organization_id = ${organizationId}`, sql`e.status = 'active'`, ...range('e.spent_on', filter)])}
    order by e.spent_on desc, e.id`);
  return {
    invoices: invoices.map((row) => ({
      id: row.id,
      documentType: row.document_type,
      number: row.number,
      issueDate: row.issue_date,
      currency: row.currency.trim(),
      netAmount: row.net_amount,
      vatAmount: row.vat_amount,
      totalAmount: row.total_amount,
      category: row.category,
      supplierId: row.supplier_id,
      counterpartyName: row.supplier_name,
      reversed: row.reversed === true,
      missing: row.missing,
    })),
    movements: movements.map((row) => ({
      id: row.id,
      entryKind: row.entry_kind,
      bookingDate: row.booking_date,
      amount: row.amount,
      currency: row.currency.trim(),
      category: row.category,
      counterpartyName: row.counterparty_name,
      note: row.note,
      accountId: row.account_id,
      accountName: row.account_name,
      inConfirmedTransfer: row.in_transfer,
      matchedToInvoice: row.matched,
    })),
    manual: manual.map((row) => ({
      id: row.id,
      spentOn: row.spent_on,
      amount: row.amount,
      category: row.category,
      counterparty: row.counterparty,
      description: row.description,
      bankTransactionId: row.bank_transaction_id,
    })),
  };
}

/** Nomi dei conti per identificativo (per le righe delle spese a mano con il pagamento). */
export async function readBankAccountNames(executor: ExpenseExecutor, organizationId: string): Promise<Map<string, string>> {
  const rows = await executor.execute<{ id: string; name: string }>(sql`
    select id, name from bank_accounts where organization_id = ${organizationId}`);
  return new Map(rows.map((row) => [row.id, row.name]));
}

// ---------------------------------------------------------------------------------------------------------------
// Uscite da classificare
// ---------------------------------------------------------------------------------------------------------------

export interface UnclassifiedFilter {
  accountId?: string;
  from?: string;
  to?: string;
  /** Importo in valore assoluto: solo le uscite di esattamente questo importo. */
  amount?: string;
  entryKind?: 'transaction' | 'fee';
  /** Ricerca senza distinzione di maiuscole in controparte, causale e dettagli. */
  q?: string;
  /** Identificativi esatti (per la classificazione in blocco o il controllo di un pagamento). */
  ids?: readonly string[];
}

export interface UnclassifiedMovementRow {
  id: string;
  accountId: string;
  accountName: string;
  accountKind: 'bank' | 'paypal';
  bookingDate: string;
  amount: string;
  currency: string;
  entryKind: 'transaction' | 'fee';
  parentTransactionId: string | null;
  counterpartyName: string | null;
  remittance: string | null;
  details: string | null;
  version: number;
}

const unclassifiedConditions = (organizationId: string, filter: UnclassifiedFilter): SQL[] => {
  const conditions: SQL[] = [sql`t.organization_id = ${organizationId}`, UNCLASSIFIED_SQL];
  if (filter.accountId) conditions.push(sql`t.account_id = ${filter.accountId}`);
  conditions.push(...range('t.booking_date', filter));
  if (filter.amount) conditions.push(sql`t.amount = -(${filter.amount}::numeric)`);
  if (filter.entryKind) conditions.push(sql`t.entry_kind = ${filter.entryKind}`);
  if (filter.q) {
    const pattern = `%${filter.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    conditions.push(sql`(t.counterparty_name ilike ${pattern} or t.remittance ilike ${pattern} or t.details ilike ${pattern})`);
  }
  if (filter.ids) {
    conditions.push(filter.ids.length === 0 ? sql`false` : sql`t.id in (${sql.join(filter.ids.map((id) => sql`${id}`), sql`, `)})`);
  }
  return conditions;
};

/** Uscite da classificare, dalla più recente, con il totale e la somma (negativa) di tutte le filtrate. */
export async function readUnclassifiedMovements(
  executor: ExpenseExecutor,
  organizationId: string,
  filter: UnclassifiedFilter,
  page: { limit: number; offset: number },
): Promise<{ rows: UnclassifiedMovementRow[]; total: number; amount: string; byCurrency: { currency: string; count: number; amount: string }[] }> {
  const where = andAll(unclassifiedConditions(organizationId, filter));
  const rows = await executor.execute<{
    id: string;
    account_id: string;
    account_name: string;
    account_kind: 'bank' | 'paypal';
    booking_date: string;
    amount: string;
    currency: string;
    entry_kind: 'transaction' | 'fee';
    parent_transaction_id: string | null;
    counterparty_name: string | null;
    remittance: string | null;
    details: string | null;
    version: number;
  }>(sql`
    select t.id, t.account_id, a.name as account_name, a.kind as account_kind, t.booking_date::text as booking_date,
      t.amount::text as amount, t.currency, t.entry_kind, t.parent_transaction_id, t.counterparty_name, t.remittance,
      t.details,
      coalesce((select max(c.version) from bank_transaction_classifications c
        where c.organization_id = t.organization_id and c.bank_transaction_id = t.id), 0)::int as version
    from bank_transactions t
    join bank_accounts a on a.organization_id = t.organization_id and a.id = t.account_id
    where ${where}
    order by t.booking_date desc, t.created_at desc, t.id desc
    limit ${page.limit} offset ${page.offset}`);
  const totals = await executor.execute<{ currency: string; count: number; amount: string }>(sql`
    select t.currency, count(*)::int as count, sum(t.amount)::text as amount
    from bank_transactions t
    where ${where}
    group by t.currency
    order by t.currency`);
  const byCurrency = totals.map((row) => ({ currency: row.currency.trim(), count: row.count, amount: row.amount }));
  const eur = byCurrency.find((row) => row.currency === 'EUR');
  return {
    rows: rows.map((row) => ({
      id: row.id,
      accountId: row.account_id,
      accountName: row.account_name,
      accountKind: row.account_kind,
      bookingDate: row.booking_date,
      amount: row.amount,
      currency: row.currency.trim(),
      entryKind: row.entry_kind,
      parentTransactionId: row.parent_transaction_id,
      counterpartyName: row.counterparty_name,
      remittance: row.remittance,
      details: row.details,
      version: row.version,
    })),
    total: byCurrency.reduce((sum, row) => sum + row.count, 0),
    amount: eur?.amount ?? '0.00',
    byCurrency,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Classificazione di un movimento
// ---------------------------------------------------------------------------------------------------------------

export interface MovementClassificationState {
  id: string;
  amount: string;
  currency: string;
  entryKind: 'transaction' | 'fee';
  bookingDate: string;
  accountId: string;
  inConfirmedTransfer: boolean;
  matchedToInvoice: boolean;
  /** Spesa a mano non annullata pagata con questo movimento. */
  manualExpense: { id: string; spentOn: string; amount: string; description: string } | null;
  latestVersion: number;
  latestKind: 'expense' | 'not_expense' | 'cancelled' | null;
}

/**
 * Stato del movimento per la classificazione o per il pagamento di una spesa a mano. Con `lock` la riga resta bloccata
 * (`for no key update`, come nei guardiani) fino alla fine della transazione: giroconti, assegnazioni, spese a mano e
 * classificazioni in corsa sullo stesso movimento aspettano. Null se il movimento non è dell'azienda.
 */
export async function readMovementClassificationState(
  executor: ExpenseExecutor,
  organizationId: string,
  transactionId: string,
  options: { lock?: boolean } = {},
): Promise<MovementClassificationState | null> {
  if (options.lock) {
    const locked = await executor.execute<{ id: string }>(sql`
      select id from bank_transactions where organization_id = ${organizationId} and id = ${transactionId} for no key update`);
    if (locked.length === 0) return null;
  }
  const rows = await executor.execute<{
    id: string;
    amount: string;
    currency: string;
    entry_kind: 'transaction' | 'fee';
    booking_date: string;
    account_id: string;
    in_transfer: boolean;
    matched: boolean;
    latest_version: number;
    latest_kind: 'expense' | 'not_expense' | 'cancelled' | null;
    manual_id: string | null;
    manual_spent_on: string | null;
    manual_amount: string | null;
    manual_description: string | null;
  }>(sql`
    select t.id, t.amount::text as amount, t.currency, t.entry_kind, t.booking_date::text as booking_date, t.account_id,
      ${sql.raw(inTransferSql('t'))} as in_transfer, ${sql.raw(matchedSql('t'))} as matched,
      coalesce((select max(c.version) from bank_transaction_classifications c
        where c.organization_id = t.organization_id and c.bank_transaction_id = t.id), 0)::int as latest_version,
      ${sql.raw(latestKindSql('t'))} as latest_kind,
      e.id as manual_id, e.spent_on::text as manual_spent_on, e.amount::text as manual_amount, e.description as manual_description
    from bank_transactions t
    left join manual_expenses e on e.organization_id = t.organization_id and e.bank_transaction_id = t.id and e.status = 'active'
    where t.organization_id = ${organizationId} and t.id = ${transactionId}`);
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    amount: row.amount,
    currency: row.currency.trim(),
    entryKind: row.entry_kind,
    bookingDate: row.booking_date,
    accountId: row.account_id,
    inConfirmedTransfer: row.in_transfer,
    matchedToInvoice: row.matched,
    manualExpense:
      row.manual_id !== null
        ? { id: row.manual_id, spentOn: row.manual_spent_on as string, amount: row.manual_amount as string, description: row.manual_description as string }
        : null,
    latestVersion: row.latest_version,
    latestKind: row.latest_kind,
  };
}

export interface ClassificationInsert {
  organizationId: string;
  transactionId: string;
  version: number;
  kind: 'expense' | 'not_expense' | 'cancelled';
  categoryId: string | null;
  note: string | null;
  reason: string | null;
  createdBy: string;
}

/** Scrive una versione della classificazione (il guardiano controlla versione, movimento e categoria). */
export async function insertClassification(executor: ExpenseExecutor, value: ClassificationInsert): Promise<string> {
  const rows = await executor.execute<{ id: string }>(sql`
    insert into bank_transaction_classifications
      (organization_id, bank_transaction_id, version, kind, category_id, note, reason, created_by)
    values (${value.organizationId}, ${value.transactionId}, ${value.version}, ${value.kind}, ${value.categoryId},
      ${value.note}, ${value.reason}, ${value.createdBy})
    returning id`);
  return (rows[0] as { id: string }).id;
}

export interface ClassificationVersionRow {
  id: string;
  version: number;
  kind: 'expense' | 'not_expense' | 'cancelled';
  categoryId: string | null;
  categoryName: string | null;
  note: string | null;
  reason: string | null;
  createdAt: string;
}

/** Versioni della classificazione del movimento, dalla più recente. */
export async function readClassificationHistory(
  executor: ExpenseExecutor,
  organizationId: string,
  transactionId: string,
): Promise<ClassificationVersionRow[]> {
  const rows = await executor.execute<{
    id: string;
    version: number;
    kind: 'expense' | 'not_expense' | 'cancelled';
    category_id: string | null;
    category_name: string | null;
    note: string | null;
    reason: string | null;
    created_at: string;
  }>(sql`
    select c.id, c.version, c.kind, c.category_id, cat.name as category_name, c.note, c.reason, c.created_at
    from bank_transaction_classifications c
    left join fic_expense_categories cat on cat.organization_id = c.organization_id and cat.id = c.category_id
    where c.organization_id = ${organizationId} and c.bank_transaction_id = ${transactionId}
    order by c.version desc`);
  return rows.map((row) => ({
    id: row.id,
    version: row.version,
    kind: row.kind,
    categoryId: row.category_id,
    categoryName: row.category_name,
    note: row.note,
    reason: row.reason,
    createdAt: iso(row.created_at) as string,
  }));
}

// ---------------------------------------------------------------------------------------------------------------
// Spese a mano
// ---------------------------------------------------------------------------------------------------------------

export interface ManualExpenseInsert {
  organizationId: string;
  spentOn: string;
  amount: string;
  counterparty: string;
  categoryId: string;
  description: string;
  receiptNumber: string | null;
  receiptDate: string | null;
  receiptIssuer: string | null;
  bankTransactionId: string | null;
  createdBy: string;
}

/** Inserisce una spesa a mano (il guardiano controlla giorno, categoria e pagamento). */
export async function insertManualExpense(executor: ExpenseExecutor, value: ManualExpenseInsert): Promise<string> {
  const rows = await executor.execute<{ id: string }>(sql`
    insert into manual_expenses (organization_id, spent_on, amount, counterparty, category_id, description,
      receipt_number, receipt_date, receipt_issuer, bank_transaction_id, created_by)
    values (${value.organizationId}, ${value.spentOn}, ${value.amount}, ${value.counterparty}, ${value.categoryId},
      ${value.description}, ${value.receiptNumber}, ${value.receiptDate}, ${value.receiptIssuer}, ${value.bankTransactionId},
      ${value.createdBy})
    returning id`);
  return (rows[0] as { id: string }).id;
}

/**
 * Annulla una spesa a mano con il motivo, con la riga bloccata. Restituisce lo stato di prima (`active` se annullata
 * ora, `cancelled` se lo era già: nulla cambia), o null se la spesa non è dell'azienda.
 */
export async function cancelManualExpense(
  executor: ExpenseExecutor,
  value: { organizationId: string; id: string; cancelledBy: string; reason: string },
): Promise<'active' | 'cancelled' | null> {
  const rows = await executor.execute<{ status: 'active' | 'cancelled' }>(sql`
    select status from manual_expenses where organization_id = ${value.organizationId} and id = ${value.id} for update`);
  const before = rows[0]?.status ?? null;
  if (before !== 'active') return before;
  await executor.execute(sql`
    update manual_expenses set status = 'cancelled', cancelled_by = ${value.cancelledBy}, cancelled_at = now(),
      cancel_reason = ${value.reason}
    where organization_id = ${value.organizationId} and id = ${value.id}`);
  return before;
}

export interface ManualExpenseRow {
  id: string;
  status: 'active' | 'cancelled';
  spentOn: string;
  amount: string;
  counterparty: string;
  categoryId: string;
  categoryName: string;
  description: string;
  receiptNumber: string | null;
  receiptDate: string | null;
  receiptIssuer: string | null;
  bankTransaction: { id: string; accountId: string; accountName: string; bookingDate: string; amount: string } | null;
  createdAt: string;
  cancelledAt: string | null;
  cancelReason: string | null;
}

export interface ManualExpenseFilter {
  ids?: readonly string[];
  status?: 'active' | 'cancelled';
}

/** Spese a mano, dalla più recente, con il totale delle filtrate. */
export async function readManualExpenses(
  executor: ExpenseExecutor,
  organizationId: string,
  filter: ManualExpenseFilter,
  page: { limit: number; offset: number },
): Promise<{ rows: ManualExpenseRow[]; total: number }> {
  const conditions: SQL[] = [sql`e.organization_id = ${organizationId}`];
  if (filter.status) conditions.push(sql`e.status = ${filter.status}`);
  if (filter.ids) {
    conditions.push(filter.ids.length === 0 ? sql`false` : sql`e.id in (${sql.join(filter.ids.map((id) => sql`${id}`), sql`, `)})`);
  }
  const where = andAll(conditions);
  const rows = await executor.execute<{
    id: string;
    status: 'active' | 'cancelled';
    spent_on: string;
    amount: string;
    counterparty: string;
    category_id: string;
    category_name: string;
    description: string;
    receipt_number: string | null;
    receipt_date: string | null;
    receipt_issuer: string | null;
    tx_id: string | null;
    tx_account_id: string | null;
    tx_account_name: string | null;
    tx_booking_date: string | null;
    tx_amount: string | null;
    created_at: string;
    cancelled_at: string | null;
    cancel_reason: string | null;
  }>(sql`
    select e.id, e.status, e.spent_on::text as spent_on, e.amount::text as amount, e.counterparty, e.category_id,
      cat.name as category_name, e.description, e.receipt_number, e.receipt_date::text as receipt_date, e.receipt_issuer,
      t.id as tx_id, t.account_id as tx_account_id, a.name as tx_account_name, t.booking_date::text as tx_booking_date,
      t.amount::text as tx_amount, e.created_at, e.cancelled_at, e.cancel_reason
    from manual_expenses e
    join fic_expense_categories cat on cat.organization_id = e.organization_id and cat.id = e.category_id
    left join bank_transactions t on t.organization_id = e.organization_id and t.id = e.bank_transaction_id
    left join bank_accounts a on a.organization_id = t.organization_id and a.id = t.account_id
    where ${where}
    order by e.spent_on desc, e.created_at desc, e.id
    limit ${page.limit} offset ${page.offset}`);
  const count = await executor.execute<{ total: number }>(sql`select count(*)::int as total from manual_expenses e where ${where}`);
  return {
    rows: rows.map((row) => ({
      id: row.id,
      status: row.status,
      spentOn: row.spent_on,
      amount: row.amount,
      counterparty: row.counterparty,
      categoryId: row.category_id,
      categoryName: row.category_name,
      description: row.description,
      receiptNumber: row.receipt_number,
      receiptDate: row.receipt_date,
      receiptIssuer: row.receipt_issuer,
      bankTransaction:
        row.tx_id !== null
          ? {
              id: row.tx_id,
              accountId: row.tx_account_id as string,
              accountName: row.tx_account_name as string,
              bookingDate: row.tx_booking_date as string,
              amount: row.tx_amount as string,
            }
          : null,
      createdAt: iso(row.created_at) as string,
      cancelledAt: iso(row.cancelled_at),
      cancelReason: row.cancel_reason,
    })),
    total: count[0]?.total ?? 0,
  };
}
