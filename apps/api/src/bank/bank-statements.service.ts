import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  BANK_STATEMENT_DEFAULT_FILE_NAME,
  BANK_STATEMENT_FILE_NAME_MAX,
  type BankStatementImportResponse,
  type BankStatementListQuery,
  type BankStatementUploadResponse,
  type ListResponse,
} from '@iconweave/contracts';
import { type BankStatement, bankDedupKeys, maskIban } from '@iconweave/core';
import { and, asc, count, desc, eq, inArray, schema, sql } from '@iconweave/database';
import { readCamt053 } from '@iconweave/integrations';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { findPostgresError } from '../common/database-errors.js';
import { DomainError, notFound } from '../common/domain-error.js';
import { isUuid, type Transaction } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';
import { bankAccountLockKey, toBankImportResponse } from './bank-records.js';

const { bankAccounts, bankStatementImports, bankTransactions } = schema;

const IMPORT_NOT_FOUND = 'Caricamento non trovato.';
/** Righe per istruzione d'inserimento dei movimenti (un file arriva a 20 000 movimenti). */
const INSERT_CHUNK = 500;

/**
 * Nome del file dichiarato nell'intestazione `x-file-name` (`encodeURIComponent`): solo il nome, senza percorso né
 * caratteri di controllo, al più 255 caratteri; assente o vuoto ⇒ `estratto-conto.xml`. Codifica rotta ⇒ 422.
 */
export function cleanStatementFileName(header: string | undefined): string {
  if (header === undefined || header.trim() === '') return BANK_STATEMENT_DEFAULT_FILE_NAME;
  let decoded: string;
  try {
    decoded = decodeURIComponent(header);
  } catch {
    throw new DomainError('BANK_STATEMENT_FILE_NAME_INVALID', 'Il nome del file non è leggibile.', 'fileName');
  }
  const base = decoded.slice(Math.max(decoded.lastIndexOf('/'), decoded.lastIndexOf('\\')) + 1);
  const clean = base.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim();
  if (clean === '') return BANK_STATEMENT_DEFAULT_FILE_NAME;
  return Array.from(clean).slice(0, BANK_STATEMENT_FILE_NAME_MAX).join('');
}

const duplicateError = (importId: string | null) =>
  new DomainError(
    'BANK_STATEMENT_DUPLICATE',
    'Questo file è già stato caricato: i suoi movimenti ci sono già.',
    undefined,
    undefined,
    undefined,
    importId ? { importId } : undefined,
  );

interface PlannedStatement {
  statement: BankStatement;
  keys: string[];
  account: { id: string; name: string; iban: string };
}

/**
 * Caricamento degli estratti conto CAMT.053 (puntata 55). Il file si legge in memoria (`readCamt053`), non si salva: si
 * conservano i movimenti, il periodo, i saldi e l'impronta. Tutto in una transazione: o entra tutto il file o niente.
 */
@Injectable()
export class BankStatementsService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private get db() {
    return this.database.db;
  }

  async upload(owner: OwnerContext, bytes: Uint8Array, fileName: string): Promise<BankStatementUploadResponse> {
    const read = readCamt053(bytes);
    if (!read.ok) {
      throw new DomainError('BANK_STATEMENT_INVALID', read.error.message, undefined, undefined, undefined, {
        reason: read.error.code,
        details: read.error.details,
      });
    }
    const document = read.document;
    const fileSha256 = createHash('sha256').update(bytes).digest('hex');
    const keysByStatement = bankDedupKeys(document.statements);
    const org = owner.organizationId;
    try {
      const imports = await this.db.transaction(async (tx) => {
        const previous = await this.findPrevious(tx, org, fileSha256);
        if (previous) throw duplicateError(previous);
        const planned = await this.planStatements(tx, org, document.statements, keysByStatement);
        // un caricamento alla volta per conto, in ordine fisso (niente stalli tra due file con gli stessi conti)
        for (const accountId of [...new Set(planned.map((p) => p.account.id))].sort()) {
          await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${bankAccountLockKey(org, accountId)}, 0))`);
        }
        // dopo il lock: un caricamento concorrente dello stesso file si è già chiuso
        const raced = await this.findPrevious(tx, org, fileSha256);
        if (raced) throw duplicateError(raced);
        const uploadedAt = this.clock.now().toISOString();
        const seen = new Map<string, Set<string>>();
        const responses: BankStatementImportResponse[] = [];
        for (const plan of planned) {
          const accountSeen = seen.get(plan.account.id) ?? new Set<string>();
          seen.set(plan.account.id, accountSeen);
          responses.push(
            await this.insertStatement(tx, owner, plan, {
              fileName,
              fileSha256,
              statementCount: document.statements.length,
              version: document.version,
              messageId: document.messageId,
              uploadedAt,
              seen: accountSeen,
            }),
          );
        }
        return responses;
      });
      return {
        fileSha256,
        fileName,
        imports,
        totals: {
          entriesRead: imports.reduce((sum, row) => sum + row.entriesRead, 0),
          entriesNew: imports.reduce((sum, row) => sum + row.entriesNew, 0),
          entriesExisting: imports.reduce((sum, row) => sum + row.entriesExisting, 0),
          pendingSkipped: imports.reduce((sum, row) => sum + row.pendingSkipped, 0),
        },
      };
    } catch (error) {
      // stesso file caricato in corsa da un'altra richiesta: l'unicità della riga 0 lo ferma; si rilegge il caricamento
      const pg = findPostgresError(error);
      if (pg?.code === '23505' && pg.constraint_name === 'bank_statement_imports_file_uq') {
        throw duplicateError(await this.findPrevious(this.db, org, fileSha256));
      }
      throw error;
    }
  }

  private async findPrevious(executor: Pick<Transaction, 'select'>, org: string, fileSha256: string): Promise<string | null> {
    const [row] = await executor
      .select({ id: bankStatementImports.id })
      .from(bankStatementImports)
      .where(and(eq(bankStatementImports.organizationId, org), eq(bankStatementImports.fileSha256, fileSha256)))
      .orderBy(asc(bankStatementImports.statementIndex))
      .limit(1);
    return row?.id ?? null;
  }

  /** Ogni estratto deve essere di un conto registrato e attivo dell'azienda, letto `for share` (cambio in corsa aspetta). */
  private async planStatements(
    tx: Transaction,
    org: string,
    statements: BankStatement[],
    keysByStatement: string[][],
  ): Promise<PlannedStatement[]> {
    const ibans = [...new Set(statements.map((statement) => statement.iban))];
    const rows = await tx
      .select({ id: bankAccounts.id, name: bankAccounts.name, iban: bankAccounts.iban, active: bankAccounts.active })
      .from(bankAccounts)
      .where(and(eq(bankAccounts.organizationId, org), inArray(bankAccounts.iban, ibans)))
      .for('share');
    const byIban = new Map(rows.map((row) => [row.iban, row]));
    return statements.map((statement, index) => {
      const account = byIban.get(statement.iban);
      if (!account || !account.active) {
        throw new DomainError(
          'BANK_ACCOUNT_UNKNOWN',
          account
            ? `L'estratto è del conto ${maskIban(statement.iban)}, che non è attivo: riattivalo per caricare il file.`
            : `L'estratto è del conto ${maskIban(statement.iban)}, che non è registrato: registralo prima di caricare il file.`,
          undefined,
          undefined,
          undefined,
          { ibanMasked: maskIban(statement.iban), statementIndex: index, accountId: account?.id ?? null },
        );
      }
      return { statement, keys: keysByStatement[index] ?? [], account: { id: account.id, name: account.name, iban: account.iban } };
    });
  }

  private async insertStatement(
    tx: Transaction,
    owner: OwnerContext,
    plan: PlannedStatement,
    file: {
      fileName: string;
      fileSha256: string;
      statementCount: number;
      version: string;
      messageId: string | null;
      uploadedAt: string;
      seen: Set<string>;
    },
  ): Promise<BankStatementImportResponse> {
    const org = owner.organizationId;
    const { statement, keys, account } = plan;
    const existing = new Set<string>();
    for (let start = 0; start < keys.length; start += 1000) {
      const chunk = keys.slice(start, start + 1000);
      const rows = await tx
        .select({ key: bankTransactions.dedupKey })
        .from(bankTransactions)
        .where(and(eq(bankTransactions.organizationId, org), eq(bankTransactions.accountId, account.id), inArray(bankTransactions.dedupKey, chunk)));
      for (const row of rows) existing.add(row.key);
    }
    const fresh = statement.entries
      .map((entry, position) => ({ entry, key: keys[position] ?? '' }))
      .filter(({ key }) => {
        if (existing.has(key) || file.seen.has(key)) return false;
        file.seen.add(key);
        return true;
      });
    const [inserted] = await tx
      .insert(bankStatementImports)
      .values({
        organizationId: org,
        accountId: account.id,
        fileName: file.fileName,
        fileSha256: file.fileSha256,
        statementIndex: statement.index,
        statementCount: file.statementCount,
        camtVersion: file.version,
        messageId: file.messageId,
        statementRef: statement.statementId,
        periodFrom: statement.periodFrom,
        periodTo: statement.periodTo,
        openingBalance: statement.openingBalance,
        closingBalance: statement.closingBalance,
        entriesRead: statement.entries.length,
        entriesNew: fresh.length,
        entriesExisting: statement.entries.length - fresh.length,
        pendingSkipped: statement.pendingSkipped,
        uploadedBy: owner.userId,
        uploadedAt: file.uploadedAt,
      })
      .returning();
    if (!inserted) throw new Error('Inserimento del caricamento senza risultato');
    let written = 0;
    for (let start = 0; start < fresh.length; start += INSERT_CHUNK) {
      const rows = await tx
        .insert(bankTransactions)
        .values(
          fresh.slice(start, start + INSERT_CHUNK).map(({ entry, key }) => ({
            organizationId: org,
            accountId: account.id,
            importId: inserted.id,
            bookingDate: entry.bookingDate,
            valueDate: entry.valueDate,
            amount: entry.amount,
            currency: entry.currency,
            direction: entry.amountCents > 0n ? 'incoming' : 'outgoing',
            reversal: entry.reversal,
            batchCount: entry.batchCount,
            counterpartyName: entry.counterpartyName,
            counterpartyIban: entry.counterpartyIban,
            remittance: entry.remittance,
            creditorReference: entry.creditorReference,
            accountServicerRef: entry.accountServicerRef,
            endToEndId: entry.endToEndId,
            transactionId: entry.transactionId,
            bankTransactionCode: entry.bankTransactionCode,
            dedupKey: key,
            createdAt: file.uploadedAt,
          })),
        )
        .onConflictDoNothing({ target: [bankTransactions.organizationId, bankTransactions.accountId, bankTransactions.dedupKey] })
        .returning({ id: bankTransactions.id });
      written += rows.length;
    }
    // sotto il lock del conto nessun altro scrive: un numero diverso è un difetto, e la transazione si annulla
    if (written !== fresh.length) throw new Error('Movimenti inseriti diversi da quelli previsti');
    return toBankImportResponse(inserted, account);
  }

  async list(owner: OwnerContext, query: BankStatementListQuery): Promise<ListResponse<BankStatementImportResponse>> {
    if (query.accountId !== undefined && !isUuid(query.accountId)) {
      return { items: [], total: 0, limit: query.limit, offset: query.offset };
    }
    const where = and(
      eq(bankStatementImports.organizationId, owner.organizationId),
      query.accountId ? eq(bankStatementImports.accountId, query.accountId) : undefined,
    );
    const [totalRow] = await this.db.select({ n: count() }).from(bankStatementImports).where(where);
    const rows = await this.db
      .select({ row: bankStatementImports, name: bankAccounts.name, iban: bankAccounts.iban })
      .from(bankStatementImports)
      .innerJoin(
        bankAccounts,
        and(eq(bankAccounts.organizationId, bankStatementImports.organizationId), eq(bankAccounts.id, bankStatementImports.accountId)),
      )
      .where(where)
      .orderBy(desc(bankStatementImports.uploadedAt), asc(bankStatementImports.fileSha256), asc(bankStatementImports.statementIndex))
      .limit(query.limit)
      .offset(query.offset);
    return {
      items: rows.map(({ row, name, iban }) => toBankImportResponse(row, { name, iban })),
      total: totalRow?.n ?? 0,
      limit: query.limit,
      offset: query.offset,
    };
  }

  async get(owner: OwnerContext, id: string): Promise<BankStatementImportResponse> {
    if (!isUuid(id)) throw notFound(IMPORT_NOT_FOUND);
    const [found] = await this.db
      .select({ row: bankStatementImports, name: bankAccounts.name, iban: bankAccounts.iban })
      .from(bankStatementImports)
      .innerJoin(
        bankAccounts,
        and(eq(bankAccounts.organizationId, bankStatementImports.organizationId), eq(bankAccounts.id, bankStatementImports.accountId)),
      )
      .where(and(eq(bankStatementImports.organizationId, owner.organizationId), eq(bankStatementImports.id, id)));
    if (!found) throw notFound(IMPORT_NOT_FOUND);
    return toBankImportResponse(found.row, { name: found.name, iban: found.iban });
  }
}
