import type {
  BankAccountCurrency,
  BankAccountKind,
  BankFileSkippedCounts,
  BankTransactionEntryKind,
  BankTransactionFee,
  BankTransactionInternalTransfer,
  BankAccountLastImport,
  BankAccountLastStatement,
  BankDeclaredBalances,
  BankFileFormat,
  BankStatementFormat,
  BankAccountResponse,
  BankPreviousImport,
  BankStatementImportResponse,
  BankTransactionDirection,
  BankTransactionReconciliation,
  BankTransactionResponse,
} from '@iconweave/contracts';
import { maskIban } from '@iconweave/core';
import { and, eq, inArray, schema, sql } from '@iconweave/database';
import { type Executor, iso } from '../common/persistence.js';
import { EMPTY_MOVEMENT_RECONCILIATION } from '../payment-matches/payment-match-views.js';

// Letture e forme delle risposte dell'area Banca (puntata 55), condivise dai tre servizi.

const { bankAccounts, bankImportProfiles, bankStatementImports, bankTransactions } = schema;

export type BankAccountRow = typeof bankAccounts.$inferSelect;
export type BankImportRow = typeof bankStatementImports.$inferSelect;
export type BankTransactionRow = typeof bankTransactions.$inferSelect;

/** Chiave del lock consultivo di un conto: i caricamenti dello stesso conto passano uno alla volta. */
export const bankAccountLockKey = (organizationId: string, accountId: string) => `iconweave:bank-account:${organizationId}:${accountId}`;

interface AccountStats {
  transactionCount: number;
  hasStatements: boolean;
  lastStatement: BankAccountLastStatement | null;
  lastImport: BankAccountLastImport | null;
  importProfiles: Record<BankFileFormat, number | null>;
}

const emptyStats = (): AccountStats => ({
  transactionCount: 0,
  hasStatements: false,
  lastStatement: null,
  lastImport: null,
  importProfiles: { csv: null, xlsx: null },
});

/**
 * Conteggio dei movimenti, ultimo estratto con i saldi (il saldo del conto), ultimo caricamento di qualunque formato
 * (anche CSV o Excel senza saldi) e versione dei profili di lettura dei conti indicati: quattro letture.
 */
export async function readAccountStats(executor: Executor, organizationId: string, ids: string[]): Promise<Map<string, AccountStats>> {
  const stats = new Map<string, AccountStats>(ids.map((id) => [id, emptyStats()]));
  if (ids.length === 0) return stats;
  const counts = await executor
    .select({ accountId: bankTransactions.accountId, n: sql<number>`count(*)::int` })
    .from(bankTransactions)
    .where(and(eq(bankTransactions.organizationId, organizationId), inArray(bankTransactions.accountId, ids)))
    .groupBy(bankTransactions.accountId);
  for (const row of counts) {
    const entry = stats.get(row.accountId);
    if (entry) entry.transactionCount = row.n;
  }
  const idList = sql.join(ids.map((id) => sql`${id}`), sql`, `);
  const latest = await executor.execute<{
    account_id: string;
    id: string;
    period_to: string;
    closing_balance: string;
    uploaded_at: string;
  }>(sql`
    select distinct on (account_id) account_id, id, period_to::text as period_to, closing_balance::text as closing_balance,
           uploaded_at::text as uploaded_at
    from bank_statement_imports
    where organization_id = ${organizationId} and account_id in (${idList})
      and closing_balance is not null
    order by account_id, period_to desc, uploaded_at desc, statement_index desc`);
  for (const row of latest) {
    const entry = stats.get(row.account_id);
    if (!entry) continue;
    entry.lastStatement = {
      importId: row.id,
      periodTo: row.period_to,
      closingBalance: row.closing_balance,
      uploadedAt: iso(row.uploaded_at),
    };
  }
  const lastImports = await executor.execute<{
    account_id: string;
    id: string;
    format: string;
    period_to: string;
    uploaded_at: string;
    has_balances: boolean;
  }>(sql`
    select distinct on (account_id) account_id, id, format, period_to::text as period_to, uploaded_at::text as uploaded_at,
           closing_balance is not null as has_balances
    from bank_statement_imports
    where organization_id = ${organizationId} and account_id in (${idList})
    order by account_id, period_to desc, uploaded_at desc, statement_index desc`);
  for (const row of lastImports) {
    const entry = stats.get(row.account_id);
    if (!entry) continue;
    entry.hasStatements = true;
    entry.lastImport = {
      importId: row.id,
      format: row.format as BankStatementFormat,
      periodTo: row.period_to,
      uploadedAt: iso(row.uploaded_at),
      hasBalances: row.has_balances,
    };
  }
  const profiles = await executor
    .select({ accountId: bankImportProfiles.accountId, format: bankImportProfiles.format, version: sql<number>`max(${bankImportProfiles.version})::int` })
    .from(bankImportProfiles)
    .where(and(eq(bankImportProfiles.organizationId, organizationId), inArray(bankImportProfiles.accountId, ids)))
    .groupBy(bankImportProfiles.accountId, bankImportProfiles.format);
  for (const row of profiles) {
    const entry = stats.get(row.accountId);
    if (entry && (row.format === 'csv' || row.format === 'xlsx')) entry.importProfiles[row.format] = row.version;
  }
  return stats;
}

/** IBAN coperto, o null per un conto senza IBAN (PayPal). */
export const maskedOrNull = (iban: string | null): string | null => (iban === null ? null : maskIban(iban));

export function toBankAccountResponse(row: BankAccountRow, stats: AccountStats | undefined): BankAccountResponse {
  return {
    id: row.id,
    kind: row.kind as BankAccountKind,
    name: row.name,
    iban: row.iban,
    ibanMasked: maskedOrNull(row.iban),
    providerAccountRef: row.providerAccountRef,
    currency: row.currency as BankAccountCurrency,
    active: row.active,
    hasStatements: stats?.hasStatements ?? false,
    lastStatement: stats?.lastStatement ?? null,
    lastImport: stats?.lastImport ?? null,
    importProfiles: stats?.importProfiles ?? { csv: null, xlsx: null },
    transactionCount: stats?.transactionCount ?? 0,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

export function toBankImportResponse(
  row: BankImportRow,
  account: { name: string; iban: string | null; kind: string },
  profileVersion: number | null = null,
  previousImport: BankPreviousImport | null = null,
): BankStatementImportResponse {
  return {
    id: row.id,
    accountId: row.accountId,
    accountName: account.name,
    accountKind: account.kind as BankAccountKind,
    ibanMasked: maskedOrNull(account.iban),
    fileName: row.fileName,
    fileSha256: row.fileSha256,
    statementIndex: row.statementIndex,
    statementCount: row.statementCount,
    format: row.format as BankStatementFormat,
    camtVersion: row.camtVersion,
    profileId: row.profileId,
    profileVersion: row.profileId ? profileVersion : null,
    messageId: row.messageId,
    statementRef: row.statementRef,
    periodFrom: row.periodFrom,
    periodTo: row.periodTo,
    openingBalance: row.openingBalance,
    closingBalance: row.closingBalance,
    declaredBalances: (row.declaredBalances as BankDeclaredBalances | null) ?? null,
    entriesRead: row.entriesRead,
    entriesNew: row.entriesNew,
    entriesExisting: row.entriesExisting,
    entriesEnriched: row.entriesEnriched,
    pendingSkipped: row.pendingSkipped,
    skipped: skippedCounts(row.skippedRows, row.skippedStatuses),
    uploadedAt: iso(row.uploadedAt),
    previousImport,
  };
}

/**
 * Caricamento precedente dello stesso file per ogni caricamento indicato (puntata 57, prompt 5): stessa azienda, stessa
 * impronta e stessa posizione nel file, il più recente caricato prima (ora del caricamento, poi transazione che l'ha
 * inserito, perché due caricamenti possono avere la stessa ora). Una lettura per pagina; ricavato, mai salvato.
 */
export async function readPreviousImports(db: Executor, organizationId: string, importIds: readonly string[]): Promise<Map<string, BankPreviousImport>> {
  const result = new Map<string, BankPreviousImport>();
  if (importIds.length === 0) return result;
  const rows = await db.execute<{ for_id: string; id: string; uploaded_at: string; version: number | null }>(sql`
    select distinct on (r.id) r.id as for_id, p.id, p.uploaded_at::text as uploaded_at, pr.version
    from bank_statement_imports r
    join bank_statement_imports p
      on p.organization_id = r.organization_id and p.file_sha256 = r.file_sha256 and p.statement_index = r.statement_index
      and p.id <> r.id and (p.uploaded_at, p.inserted_xact) < (r.uploaded_at, r.inserted_xact)
    left join bank_import_profiles pr on pr.organization_id = p.organization_id and pr.id = p.profile_id
    where r.organization_id = ${organizationId} and r.id in ${sql`(${sql.join(importIds.map((id) => sql`${id}::uuid`), sql`, `)})`}
    order by r.id, p.uploaded_at desc, p.inserted_xact desc`);
  for (const row of rows) {
    result.set(row.for_id, { id: row.id, uploadedAt: iso(row.uploaded_at), profileVersion: row.version === null ? null : Number(row.version) });
  }
  return result;
}

/** Oggetto di conteggi salvato (jsonb, già controllato dal database) ⇒ mappa di numeri; altro ⇒ vuoto. */
function countsOf(value: unknown): Record<string, number> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, number] => typeof entry[1] === 'number'));
}

export function skippedCounts(rows: unknown, statuses: unknown): BankFileSkippedCounts {
  return { reasons: countsOf(rows) as BankFileSkippedCounts['reasons'], statuses: countsOf(statuses) };
}

/** Collegamenti di un movimento: commissione del lordo e giroconto confermato. */
export interface TransactionLinks {
  fee: BankTransactionFee | null;
  internalTransfer: BankTransactionInternalTransfer | null;
}

/**
 * Commissioni collegate e giroconti confermati dei movimenti indicati: due letture. Il giroconto riporta l'altro
 * movimento e il suo conto (solo nome e data: niente controparte né causale).
 */
export async function readTransactionLinks(executor: Executor, organizationId: string, ids: string[]): Promise<Map<string, TransactionLinks>> {
  const links = new Map<string, TransactionLinks>(ids.map((id) => [id, { fee: null, internalTransfer: null }]));
  if (ids.length === 0) return links;
  const idList = sql.join(ids.map((id) => sql`${id}`), sql`, `);
  const fees = await executor.execute<{ parent_transaction_id: string; id: string; amount: string }>(sql`
    select parent_transaction_id, id, amount::text as amount
    from bank_transactions
    where organization_id = ${organizationId} and entry_kind = 'fee' and parent_transaction_id in (${idList})`);
  for (const row of fees) {
    const entry = links.get(row.parent_transaction_id);
    if (entry) entry.fee = { id: row.id, amount: row.amount };
  }
  const transfers = await executor.execute<{
    id: string;
    transaction_id: string;
    side: 'outgoing' | 'incoming';
    other_transaction_id: string;
    other_account_id: string;
    other_account_name: string;
    other_booking_date: string;
    created_at: string;
  }>(sql`
    select t.id, x.transaction_id, x.side, x.other_transaction_id, x.other_account_id, a.name as other_account_name,
           o.booking_date::text as other_booking_date, t.created_at::text as created_at
    from internal_transfers t
    cross join lateral (values
      (t.outgoing_transaction_id, 'outgoing', t.incoming_transaction_id, t.incoming_account_id),
      (t.incoming_transaction_id, 'incoming', t.outgoing_transaction_id, t.outgoing_account_id)
    ) as x(transaction_id, side, other_transaction_id, other_account_id)
    join bank_transactions o on o.organization_id = t.organization_id and o.id = x.other_transaction_id
    join bank_accounts a on a.organization_id = t.organization_id and a.id = x.other_account_id
    where t.organization_id = ${organizationId} and t.status = 'confirmed' and x.transaction_id in (${idList})`);
  for (const row of transfers) {
    const entry = links.get(row.transaction_id);
    if (!entry) continue;
    entry.internalTransfer = {
      id: row.id,
      side: row.side,
      otherTransactionId: row.other_transaction_id,
      otherAccountId: row.other_account_id,
      otherAccountName: row.other_account_name,
      otherBookingDate: row.other_booking_date,
      createdAt: iso(row.created_at),
    };
  }
  return links;
}

export function toBankTransactionResponse(
  row: BankTransactionRow,
  account: { name: string; kind: string },
  links: TransactionLinks | undefined,
  reconciliation: BankTransactionReconciliation | undefined,
): BankTransactionResponse {
  return {
    id: row.id,
    accountId: row.accountId,
    accountName: account.name,
    importId: row.importId,
    bookingDate: row.bookingDate,
    valueDate: row.valueDate,
    amount: row.amount,
    currency: 'EUR',
    direction: row.direction as BankTransactionDirection,
    reversal: row.reversal,
    batchCount: row.batchCount,
    counterpartyName: row.counterpartyName,
    counterpartyIban: row.counterpartyIban,
    remittance: row.remittance,
    creditorReference: row.creditorReference,
    accountServicerRef: row.accountServicerRef,
    endToEndId: row.endToEndId,
    transactionId: row.transactionId,
    bankTransactionCode: row.bankTransactionCode,
    accountKind: account.kind as BankAccountKind,
    entryKind: row.entryKind as BankTransactionEntryKind,
    parentTransactionId: row.parentTransactionId,
    fee: links?.fee ?? null,
    originalAmount: row.originalAmount,
    originalCurrency: row.originalCurrency,
    providerTransactionId: row.providerTransactionId,
    providerReferenceId: row.providerReferenceId,
    providerType: row.providerType,
    details: row.details,
    detailsImportId: row.detailsImportId,
    internalTransfer: links?.internalTransfer ?? null,
    reconciliation: reconciliation ?? EMPTY_MOVEMENT_RECONCILIATION,
    createdAt: iso(row.createdAt),
  };
}
