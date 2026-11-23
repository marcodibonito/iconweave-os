import type {
  BankAccountCurrency,
  BankAccountLastStatement,
  BankAccountResponse,
  BankStatementImportResponse,
  BankTransactionDirection,
  BankTransactionResponse,
} from '@iconweave/contracts';
import { maskIban } from '@iconweave/core';
import { and, eq, inArray, schema, sql } from '@iconweave/database';
import { type Executor, iso } from '../common/persistence.js';

// Letture e forme delle risposte dell'area Banca (puntata 55), condivise dai tre servizi.

const { bankAccounts, bankStatementImports, bankTransactions } = schema;

export type BankAccountRow = typeof bankAccounts.$inferSelect;
export type BankImportRow = typeof bankStatementImports.$inferSelect;
export type BankTransactionRow = typeof bankTransactions.$inferSelect;

/** Chiave del lock consultivo di un conto: i caricamenti dello stesso conto passano uno alla volta. */
export const bankAccountLockKey = (organizationId: string, accountId: string) => `iconweave:bank-account:${organizationId}:${accountId}`;

interface AccountStats {
  transactionCount: number;
  hasStatements: boolean;
  lastStatement: BankAccountLastStatement | null;
}

/** Conteggio dei movimenti e ultimo estratto (per fine periodo, poi caricamento) dei conti indicati: due letture. */
export async function readAccountStats(executor: Executor, organizationId: string, ids: string[]): Promise<Map<string, AccountStats>> {
  const stats = new Map<string, AccountStats>(ids.map((id) => [id, { transactionCount: 0, hasStatements: false, lastStatement: null }]));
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
    where organization_id = ${organizationId} and account_id in (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})
    order by account_id, period_to desc, uploaded_at desc, statement_index desc`);
  for (const row of latest) {
    const entry = stats.get(row.account_id);
    if (!entry) continue;
    entry.hasStatements = true;
    entry.lastStatement = {
      importId: row.id,
      periodTo: row.period_to,
      closingBalance: row.closing_balance,
      uploadedAt: iso(row.uploaded_at),
    };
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
    transactionCount: stats?.transactionCount ?? 0,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

export function toBankImportResponse(row: BankImportRow, account: { name: string; iban: string }): BankStatementImportResponse {
  return {
    id: row.id,
    accountId: row.accountId,
    accountName: account.name,
    ibanMasked: maskIban(account.iban),
    fileName: row.fileName,
    fileSha256: row.fileSha256,
    statementIndex: row.statementIndex,
    statementCount: row.statementCount,
    camtVersion: row.camtVersion,
    messageId: row.messageId,
    statementRef: row.statementRef,
    periodFrom: row.periodFrom,
    periodTo: row.periodTo,
    openingBalance: row.openingBalance,
    closingBalance: row.closingBalance,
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
