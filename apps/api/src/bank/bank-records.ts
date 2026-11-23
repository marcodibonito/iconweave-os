import type {
  BankAccountCurrency,
  BankAccountLastImport,
  BankAccountLastStatement,
  BankDeclaredBalances,
  BankFileFormat,
  BankStatementFormat,
  BankAccountResponse,
  BankStatementImportResponse,
  BankTransactionDirection,
  BankTransactionResponse,
} from '@iconweave/contracts';
import { maskIban } from '@iconweave/core';
import { and, eq, inArray, schema, sql } from '@iconweave/database';
import { type Executor, iso } from '../common/persistence.js';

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

export function toBankAccountResponse(row: BankAccountRow, stats: AccountStats | undefined): BankAccountResponse {
  return {
    id: row.id,
    name: row.name,
    iban: row.iban,
    ibanMasked: maskIban(row.iban),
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
  account: { name: string; iban: string },
  profileVersion: number | null = null,
): BankStatementImportResponse {
  return {
    id: row.id,
    accountId: row.accountId,
    accountName: account.name,
    ibanMasked: maskIban(account.iban),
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
    pendingSkipped: row.pendingSkipped,
    uploadedAt: iso(row.uploadedAt),
  };
}

export function toBankTransactionResponse(row: BankTransactionRow, accountName: string): BankTransactionResponse {
  return {
    id: row.id,
    accountId: row.accountId,
    accountName,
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
    createdAt: iso(row.createdAt),
  };
}
