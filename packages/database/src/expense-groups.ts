import {
  type ClassifiedMovement,
  EXPENSE_GROUP_MOVEMENT_LIMIT,
  EXPENSE_SIGNAL_INVOICE_MAX_DAYS,
  EXPENSE_SIGNAL_SUPPLIER_MAX_DAYS,
  proposeTransfers,
  type SignalInstallment,
  type SignalInvoice,
  type SignalMovement,
} from '@iconweave/core';
import { type SQL, sql } from 'drizzle-orm';
import { type ExpenseExecutor, SETTLED_ELSEWHERE_SQL, UNCLASSIFIED_SQL, type UnclassifiedMovementRow } from './expenses.js';
import { readTransferCandidatePairs } from './internal-transfers.js';

// Fatti per le uscite a gruppi (puntata 99): poche letture nella stessa transazione, aperta da chi chiama `repeatable
// read, read only`. Si leggono TUTTE le uscite da classificare (fino al tetto), senza filtri: i segnali non devono
// cambiare con il filtro. Gruppi, segnali e precedente li compongono le regole di core; nulla si salva. Controparti,
// causali e dettagli sono dati personali: mai nei log.

/** Classificazioni lette al più per il precedente, dalla più recente. */
export const EXPENSE_GROUP_CLASSIFIED_LIMIT = 5000;

export interface ExpenseGroupMovementRow extends UnclassifiedMovementRow, SignalMovement {
  entryKind: 'transaction' | 'fee';
}

export interface ExpenseGroupClassifiedRow extends ClassifiedMovement, SignalMovement {
  /** Non spesa, fuori dai giroconti confermati e non abbinata: può tenere la fattura che la spiega. */
  claims: boolean;
}

export interface ExpenseGroupFacts {
  companyName: string | null;
  movements: ExpenseGroupMovementRow[];
  truncated: boolean;
  classified: ExpenseGroupClassifiedRow[];
  classifiedTruncated: boolean;
  /** Uscite con una proposta di giroconto (stessa lettura e stessa regola di `/internal-transfers/proposals`). */
  transferCandidates: Set<string>;
  transfersTruncated: boolean;
  installments: SignalInstallment[];
  invoices: SignalInvoice[];
}

type MovementSqlRow = {
  id: string;
  booking_date: string;
  amount: string;
  currency: string;
  original_amount: string | null;
  original_currency: string | null;
  entry_kind: 'transaction' | 'fee';
  counterparty_name: string | null;
  remittance: string | null;
  details: string | null;
};

const MOVEMENT_COLUMNS = sql.raw(`t.id, t.booking_date::text as booking_date, t.amount::text as amount, t.currency,
  t.original_amount::text as original_amount, t.original_currency, t.entry_kind, t.counterparty_name, t.remittance, t.details`);

const toSignalMovement = (row: MovementSqlRow) => ({
  id: row.id,
  bookingDate: row.booking_date,
  amount: row.amount,
  currency: row.currency.trim(),
  originalAmount: row.original_amount,
  originalCurrency: row.original_currency?.trim() ?? null,
  entryKind: row.entry_kind,
  counterpartyName: row.counterparty_name,
  remittance: row.remittance,
  details: row.details,
});

/** Documento ricevuto valido (alias `i`): fattura, ancora presente in Fatture in Cloud, nessuna rata stornata. */
const VALID_RECEIVED_SQL = sql.raw(`(i.direction = 'received' and i.document_type = 'invoice' and i.missing_since is null
  and not exists (select 1 from invoice_payments q where q.organization_id = i.organization_id and q.invoice_id = i.id
    and q.status = 'reversed' and q.removed_at is null))`);

const shift = (date: string, days: number): string => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

export async function readExpenseGroupFacts(executor: ExpenseExecutor, organizationId: string): Promise<ExpenseGroupFacts> {
  const [company] = await executor.execute<{ name: string }>(sql`select name from organizations where id = ${organizationId}`);
  const rows = await executor.execute<MovementSqlRow & { account_id: string; account_name: string; account_kind: 'bank' | 'paypal'; parent_transaction_id: string | null; version: number }>(sql`
    select ${MOVEMENT_COLUMNS}, t.account_id, a.name as account_name, a.kind as account_kind, t.parent_transaction_id,
      coalesce((select max(c.version) from bank_transaction_classifications c
        where c.organization_id = t.organization_id and c.bank_transaction_id = t.id), 0)::int as version
    from bank_transactions t
    join bank_accounts a on a.organization_id = t.organization_id and a.id = t.account_id
    where t.organization_id = ${organizationId} and ${UNCLASSIFIED_SQL}
    order by t.booking_date desc, t.created_at desc, t.id desc
    limit ${EXPENSE_GROUP_MOVEMENT_LIMIT + 1}`);
  const movements: ExpenseGroupMovementRow[] = rows.slice(0, EXPENSE_GROUP_MOVEMENT_LIMIT).map((row) => ({
    ...toSignalMovement(row),
    accountId: row.account_id,
    accountName: row.account_name,
    accountKind: row.account_kind,
    parentTransactionId: row.parent_transaction_id,
    version: row.version,
  }));

  const classifiedRows = await executor.execute<
    MovementSqlRow & {
      kind: 'expense' | 'not_expense';
      category_id: string | null;
      category_name: string | null;
      category_selectable: boolean;
      reason: string | null;
      classified_at: string;
      claims: boolean;
    }
  >(sql`
    select ${MOVEMENT_COLUMNS}, c.kind, c.category_id, k.name as category_name, (k.id is not null and k.missing_since is null) as category_selectable,
      c.reason, c.created_at::text as classified_at, (c.kind = 'not_expense' and not ${SETTLED_ELSEWHERE_SQL}) as claims
    from bank_transaction_classifications c
    join bank_transactions t on t.organization_id = c.organization_id and t.id = c.bank_transaction_id
    left join fic_expense_categories k on k.organization_id = c.organization_id and k.id = c.category_id
    where c.organization_id = ${organizationId} and c.kind in ('expense', 'not_expense')
      and not exists (select 1 from bank_transaction_classifications n where n.organization_id = c.organization_id
        and n.bank_transaction_id = c.bank_transaction_id and n.version > c.version)
    order by c.created_at desc, c.id desc
    limit ${EXPENSE_GROUP_CLASSIFIED_LIMIT + 1}`);
  const classified: ExpenseGroupClassifiedRow[] = classifiedRows.slice(0, EXPENSE_GROUP_CLASSIFIED_LIMIT).map((row) => ({
    ...toSignalMovement(row),
    outcome: row.kind,
    categoryId: row.category_id,
    categoryName: row.category_name,
    categorySelectable: row.category_selectable,
    reason: row.reason,
    classifiedAt: new Date(row.classified_at).toISOString(),
    claims: row.claims,
  }));

  const base = {
    companyName: company?.name ?? null,
    movements,
    truncated: rows.length > EXPENSE_GROUP_MOVEMENT_LIMIT,
    classified,
    classifiedTruncated: classifiedRows.length > EXPENSE_GROUP_CLASSIFIED_LIMIT,
  };
  const first = movements.at(-1);
  const last = movements[0];
  // niente da classificare: nessun segnale da cercare
  if (!first || !last) return { ...base, transferCandidates: new Set(), transfersTruncated: false, installments: [], invoices: [] };

  const transfers = await readTransferCandidatePairs(executor, organizationId);
  const around = (column: string, days: number): SQL =>
    sql`${sql.raw(column)} between ${shift(first.bookingDate, -days)} and ${shift(last.bookingDate, days)}`;
  // margine oltre i giorni del segnale: ai bordi una spesa già decisa deve trovare la SUA rata, non quella di un'altra
  const margin = 3 * EXPENSE_SIGNAL_INVOICE_MAX_DAYS;
  const installments = await executor.execute<{
    id: string;
    invoice_id: string;
    number: string;
    supplier_id: string | null;
    supplier_name: string | null;
    amount: string;
    currency: string;
    paid_on: string | null;
    due_date: string | null;
    issue_date: string | null;
    invoice_net: string | null;
    invoice_total: string;
    invoice_installments: number;
  }>(sql`
    select p.id, p.invoice_id, i.number, i.supplier_id, s.name as supplier_name, p.amount::text as amount, p.currency,
      p.paid_on::text as paid_on, p.due_date::text as due_date, i.issue_date::text as issue_date,
      case when i.currency = p.currency then i.net_amount::text end as invoice_net, i.total_amount::text as invoice_total,
      (select count(*) from invoice_payments v where v.organization_id = p.organization_id and v.invoice_id = p.invoice_id
        and v.removed_at is null and v.status <> 'reversed')::int as invoice_installments
    from invoice_payments p
    join invoices i on i.organization_id = p.organization_id and i.id = p.invoice_id
    left join suppliers s on s.organization_id = i.organization_id and s.id = i.supplier_id
    where p.organization_id = ${organizationId} and p.removed_at is null and p.status <> 'reversed' and p.amount > 0
      and ${VALID_RECEIVED_SQL}
      and (${around('p.paid_on', margin)} or ${around('p.due_date', margin)}
        or ${around('i.issue_date', margin)})
      and not exists (select 1 from payment_match_allocations al
        join payment_matches m on m.organization_id = al.organization_id and m.id = al.match_id and m.status = 'confirmed'
        where al.organization_id = p.organization_id and al.invoice_payment_id = p.id)`);
  const invoices = await executor.execute<{ supplier_id: string; supplier_name: string; issue_date: string }>(sql`
    select i.supplier_id, s.name as supplier_name, i.issue_date::text as issue_date
    from invoices i
    join suppliers s on s.organization_id = i.organization_id and s.id = i.supplier_id
    where i.organization_id = ${organizationId} and ${VALID_RECEIVED_SQL} and ${around('i.issue_date', EXPENSE_SIGNAL_SUPPLIER_MAX_DAYS)}`);
  return {
    ...base,
    transferCandidates: new Set(proposeTransfers(transfers.pairs).map((proposal) => proposal.outgoing.id)),
    transfersTruncated: transfers.truncated,
    installments: installments.map((row) => ({
      id: row.id,
      invoiceId: row.invoice_id,
      invoiceNumber: row.number,
      supplierId: row.supplier_id,
      supplierName: row.supplier_name,
      amount: row.amount,
      currency: row.currency.trim(),
      paidOn: row.paid_on,
      dueDate: row.due_date,
      issueDate: row.issue_date,
      invoiceNet: row.invoice_net,
      invoiceTotal: row.invoice_total,
      invoiceInstallments: row.invoice_installments,
    })),
    invoices: invoices.map((row) => ({ supplierId: row.supplier_id, supplierName: row.supplier_name, issueDate: row.issue_date })),
  };
}
