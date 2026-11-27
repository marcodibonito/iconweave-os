import {
  type AccountBalanceSource,
  type CashMovement,
  isPresumedVatRate,
  type ManagementIssuedInvoice,
  type OpenItem,
  type PresumedVatRate,
  type StatementPeriod,
} from '@iconweave/core';
import { sql } from 'drizzle-orm';
import {
  type ExpenseExecutor,
  type ExpenseInvoiceSourceRow,
  type ExpenseManualSourceRow,
  type ExpenseMovementSourceRow,
  readExpenseSources,
} from './expenses.js';
import type { Database } from './index.js';

// Bilancio gestionale (puntata 60): le letture, tutte nella stessa transazione `repeatable read, read only` aperta da chi
// chiama (`MANAGEMENT_READ_TRANSACTION`), così competenza, cassa, saldi e crediti vedono lo stesso istante. I calcoli li
// fa la regola pura di core; qui solo righe. Nessuna scrittura tranne le aliquote presunte per categoria (migrazione
// 0059, sola aggiunta). Nessun nome di controparte né IBAN esce da qui verso il bilancio: le righe dei movimenti portano
// solo importi, date, codici, categorie e motivi scritti dal proprietario.

export const MANAGEMENT_READ_TRANSACTION = { isolationLevel: 'repeatable read', accessMode: 'read only' } as const;

// ---------------------------------------------------------------------------------------------------------------
// Aliquote presunte per categoria
// ---------------------------------------------------------------------------------------------------------------

export interface CategoryVatRateVersionRow {
  id: string;
  categoryId: string;
  version: number;
  vatRate: PresumedVatRate;
  reason: string | null;
  createdBy: string;
  createdAt: string;
}

/** «22.00» del database ⇒ «22». */
function rateText(value: string): PresumedVatRate {
  const text = value.replace(/\.0+$/, '').replace(/(\.\d*?)0+$/, '$1');
  if (!isPresumedVatRate(text)) throw new RangeError(`Aliquota presunta non riconosciuta: ${value.slice(0, 10)}`);
  return text;
}

const iso = (value: string | Date): string => (value instanceof Date ? value.toISOString() : new Date(value).toISOString());

type VatRateDbRow = { id: string; category_id: string; version: number; vat_rate: string; reason: string | null; created_by: string; created_at: string };

const vatRateRow = (row: VatRateDbRow): CategoryVatRateVersionRow => ({
  id: row.id,
  categoryId: row.category_id,
  version: row.version,
  vatRate: rateText(row.vat_rate),
  reason: row.reason,
  createdBy: row.created_by,
  createdAt: iso(row.created_at),
});

/** Storia delle aliquote presunte di una categoria, dalla più recente (vuota se mai indicata). */
export async function readCategoryVatRateHistory(executor: ExpenseExecutor, organizationId: string, categoryId: string): Promise<CategoryVatRateVersionRow[]> {
  const rows = await executor.execute<VatRateDbRow>(sql`
    select id, category_id, version, vat_rate::text as vat_rate, reason, created_by, created_at
    from expense_category_vat_rates
    where organization_id = ${organizationId} and category_id = ${categoryId}
    order by version desc`);
  return rows.map(vatRateRow);
}

/** Ultima versione per ogni categoria dell'azienda che ne ha una. */
export async function readLatestCategoryVatRates(executor: ExpenseExecutor, organizationId: string): Promise<CategoryVatRateVersionRow[]> {
  const rows = await executor.execute<VatRateDbRow>(sql`
    select distinct on (category_id) id, category_id, version, vat_rate::text as vat_rate, reason, created_by, created_at
    from expense_category_vat_rates
    where organization_id = ${organizationId}
    order by category_id, version desc`);
  return rows.map(vatRateRow);
}

export interface CategoryVatRateInsert {
  organizationId: string;
  categoryId: string;
  version: number;
  vatRate: PresumedVatRate;
  reason: string | null;
  createdBy: string;
}

/** Scrive una versione nuova; il guardiano della 0059 rifiuta una versione fuori fila. */
export async function insertCategoryVatRate(executor: ExpenseExecutor, value: CategoryVatRateInsert): Promise<CategoryVatRateVersionRow> {
  const rows = await executor.execute<VatRateDbRow>(sql`
    insert into expense_category_vat_rates (organization_id, category_id, version, vat_rate, reason, created_by)
    values (${value.organizationId}, ${value.categoryId}, ${value.version}, ${value.vatRate}, ${value.reason}, ${value.createdBy})
    returning id, category_id, version, vat_rate::text as vat_rate, reason, created_by, created_at`);
  return vatRateRow(rows[0] as VatRateDbRow);
}

// ---------------------------------------------------------------------------------------------------------------
// Fatti del bilancio
// ---------------------------------------------------------------------------------------------------------------

export interface ManagementAccountRow {
  id: string;
  name: string;
  kind: 'bank' | 'paypal';
  active: boolean;
  /** Caricamenti del conto: periodi (copertura) e saldi. */
  statements: (StatementPeriod & { importId: string; closingBalance: string | null; uploadedAt: string })[];
}

export interface ManagementFacts {
  organizationName: string;
  /** Emesse dal primo gennaio dell'anno prima al 31 dicembre dell'anno. */
  issued: ManagementIssuedInvoice[];
  expenseSources: { invoices: ExpenseInvoiceSourceRow[]; movements: ExpenseMovementSourceRow[]; manual: ExpenseManualSourceRow[] };
  /** Aliquota indicata dal proprietario per nome della categoria (i nomi sono unici per azienda). */
  categoryRates: Map<string, PresumedVatRate>;
  /** Movimenti dei due anni, con le loro condizioni (giroconto, classificazione, spesa a mano, abbinamenti). */
  movements: CashMovement[];
  accounts: ManagementAccountRow[];
  /** Somme giornaliere per conto dal 1° gennaio dell'anno in poi (per i saldi a fine mese). */
  daily: Map<string, AccountBalanceSource['daily']>;
  /** Residui aperti oggi: rate non pagate di documenti non stornati, documenti senza rate. */
  open: OpenItem[];
}

/** Tutte le letture del bilancio dell'anno `year` (e dell'anno prima, per il confronto) in una transazione già aperta. */
export async function readManagementFacts(tx: ExpenseExecutor, organizationId: string, year: number): Promise<ManagementFacts> {
  const from = `${year - 1}-01-01`;
  const to = `${year}-12-31`;

  const organization = await tx.execute<{ name: string }>(sql`select name from organizations where id = ${organizationId}`);

  const issued = await tx.execute<{
    id: string;
    document_type: 'invoice' | 'credit_note';
    issue_date: string;
    currency: string;
    net_amount: string;
    reversed: boolean | null;
    missing: boolean;
  }>(sql`
    select i.id, i.document_type, i.issue_date::text as issue_date, i.currency, i.net_amount::text as net_amount,
      (b.payment_status = 'reversed') as reversed, (i.missing_since is not null) as missing
    from invoices i
    left join invoice_balances b on b.organization_id = i.organization_id and b.invoice_id = i.id
    where i.organization_id = ${organizationId} and i.direction = 'issued' and i.issue_date between ${from} and ${to}
    order by i.issue_date, i.id`);

  const expenseSources = await readExpenseSources(tx, organizationId, { from, to });

  const rates = await tx.execute<{ name: string; vat_rate: string }>(sql`
    select c.name, r.vat_rate::text as vat_rate
    from fic_expense_categories c
    join lateral (
      select v.vat_rate from expense_category_vat_rates v
      where v.organization_id = c.organization_id and v.category_id = c.id
      order by v.version desc limit 1
    ) r on true
    where c.organization_id = ${organizationId}`);

  const movements = await tx.execute<{
    id: string;
    account_id: string;
    booking_date: string;
    amount: string;
    entry_kind: 'transaction' | 'fee';
    original_amount: string | null;
    in_transfer: boolean;
    kind: string | null;
    category: string | null;
    reason: string | null;
    manual_category: string | null;
  }>(sql`
    select t.id, t.account_id, t.booking_date::text as booking_date, t.amount::text as amount, t.entry_kind,
      t.original_amount::text as original_amount,
      exists (select 1 from internal_transfers x
        where x.organization_id = t.organization_id and x.status = 'confirmed'
          and (x.outgoing_transaction_id = t.id or x.incoming_transaction_id = t.id)) as in_transfer,
      lc.kind, cat.name as category, lc.reason, me.category as manual_category
    from bank_transactions t
    left join lateral (
      select c.kind, c.category_id, c.reason from bank_transaction_classifications c
      where c.organization_id = t.organization_id and c.bank_transaction_id = t.id
      order by c.version desc limit 1
    ) lc on true
    left join fic_expense_categories cat on cat.organization_id = t.organization_id and cat.id = lc.category_id
    left join lateral (
      select mc.name as category from manual_expenses e
      join fic_expense_categories mc on mc.organization_id = e.organization_id and mc.id = e.category_id
      where e.organization_id = t.organization_id and e.bank_transaction_id = t.id and e.status = 'active'
      limit 1
    ) me on true
    where t.organization_id = ${organizationId} and t.booking_date between ${from} and ${to}
    order by t.booking_date, t.id`);

  const allocations = await tx.execute<{ bank_transaction_id: string; direction: 'issued' | 'received'; currency: string; amount: string }>(sql`
    select al.bank_transaction_id, i.direction, al.currency, sum(al.amount)::numeric(18,2)::text as amount
    from payment_match_allocations al
    join payment_matches m on m.organization_id = al.organization_id and m.id = al.match_id and m.status = 'confirmed'
    join invoice_payments p on p.organization_id = al.organization_id and p.id = al.invoice_payment_id
    join invoices i on i.organization_id = p.organization_id and i.id = p.invoice_id
    join bank_transactions t on t.organization_id = al.organization_id and t.id = al.bank_transaction_id
    where al.organization_id = ${organizationId} and t.booking_date between ${from} and ${to}
    group by 1, 2, 3`);
  const allocationsByMovement = new Map<string, CashMovement['allocations'][number][]>();
  for (const row of allocations) {
    const list = allocationsByMovement.get(row.bank_transaction_id) ?? [];
    list.push({ direction: row.direction, currency: row.currency.trim(), amount: row.amount });
    allocationsByMovement.set(row.bank_transaction_id, list);
  }

  const accounts = await tx.execute<{ id: string; name: string; kind: 'bank' | 'paypal'; active: boolean }>(sql`
    select id, name, kind, active from bank_accounts where organization_id = ${organizationId} order by name, id`);
  const statements = await tx.execute<{
    id: string;
    account_id: string;
    period_from: string;
    period_to: string;
    closing_balance: string | null;
    uploaded_at: string;
  }>(sql`
    select id, account_id, period_from::text as period_from, period_to::text as period_to,
      closing_balance::text as closing_balance, uploaded_at
    from bank_statement_imports
    where organization_id = ${organizationId}
    order by period_from, id`);
  const daily = await tx.execute<{ account_id: string; booking_date: string; amount: string }>(sql`
    select account_id, booking_date::text as booking_date, sum(amount)::numeric(18,2)::text as amount
    from bank_transactions
    where organization_id = ${organizationId} and booking_date >= ${`${year}-01-01`}
    group by 1, 2
    order by 1, 2`);

  // Residui aperti: le rate non pagate e non rimosse dei documenti non stornati e, per un documento senza nessuna rata
  // non rimossa, il totale (vista `invoice_balances`: `open_amount` = totale, nessuna scadenza).
  const open = await tx.execute<{
    invoice_id: string;
    direction: 'issued' | 'received';
    document_type: 'invoice' | 'credit_note';
    currency: string;
    due_date: string | null;
    amount: string;
    missing: boolean;
  }>(sql`
    select i.id as invoice_id, i.direction, i.document_type, i.currency, p.due_date::text as due_date,
      p.amount::text as amount, (i.missing_since is not null) as missing
    from invoice_payments p
    join invoices i on i.organization_id = p.organization_id and i.id = p.invoice_id
    join invoice_balances b on b.organization_id = i.organization_id and b.invoice_id = i.id
    where p.organization_id = ${organizationId} and p.removed_at is null and p.status = 'not_paid'
      and b.payment_status <> 'reversed' and p.amount > 0
    union all
    select i.id, i.direction, i.document_type, i.currency, null, b.open_amount::text, (i.missing_since is not null)
    from invoices i
    join invoice_balances b on b.organization_id = i.organization_id and b.invoice_id = i.id
    where i.organization_id = ${organizationId} and b.open_amount > 0
      and not exists (select 1 from invoice_payments p
        where p.organization_id = i.organization_id and p.invoice_id = i.id and p.removed_at is null)`);

  const statementsByAccount = new Map<string, ManagementAccountRow['statements']>();
  for (const row of statements) {
    const list = statementsByAccount.get(row.account_id) ?? [];
    list.push({ importId: row.id, from: row.period_from, to: row.period_to, closingBalance: row.closing_balance, uploadedAt: iso(row.uploaded_at) });
    statementsByAccount.set(row.account_id, list);
  }
  const dailyByAccount = new Map<string, AccountBalanceSource['daily']>();
  for (const row of daily) {
    const list = (dailyByAccount.get(row.account_id) ?? []) as { date: string; amount: string }[];
    list.push({ date: row.booking_date, amount: row.amount });
    dailyByAccount.set(row.account_id, list);
  }

  return {
    organizationName: organization[0]?.name ?? '',
    issued: issued.map((row) => ({
      id: row.id,
      documentType: row.document_type,
      issueDate: row.issue_date,
      currency: row.currency.trim(),
      netAmount: row.net_amount,
      reversed: row.reversed === true,
      missing: row.missing,
    })),
    expenseSources,
    categoryRates: new Map(rates.map((row) => [row.name, rateText(row.vat_rate)])),
    movements: movements.map((row) => ({
      id: row.id,
      accountId: row.account_id,
      bookingDate: row.booking_date,
      amount: row.amount,
      entryKind: row.entry_kind,
      originalAmount: row.original_amount,
      inConfirmedTransfer: row.in_transfer,
      classification:
        row.kind === 'expense' && row.category !== null
          ? { kind: 'expense', category: row.category }
          : row.kind === 'not_expense' && row.reason !== null
            ? { kind: 'not_expense', reason: row.reason }
            : null,
      manualExpenseCategory: row.manual_category,
      allocations: allocationsByMovement.get(row.id) ?? [],
    })),
    accounts: accounts.map((row) => ({ id: row.id, name: row.name, kind: row.kind, active: row.active, statements: statementsByAccount.get(row.id) ?? [] })),
    daily: dailyByAccount,
    open: open.map((row) => ({
      invoiceId: row.invoice_id,
      direction: row.direction,
      documentType: row.document_type,
      currency: row.currency.trim(),
      dueDate: row.due_date,
      amount: row.amount,
      missing: row.missing,
    })),
  };
}

/** Apre la transazione di sola lettura e legge tutto. */
export function loadManagementFacts(db: Database, organizationId: string, year: number): Promise<ManagementFacts> {
  return db.transaction((tx) => readManagementFacts(tx, organizationId, year), MANAGEMENT_READ_TRANSACTION);
}
