import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  BANK_DEFAULT_FILE_NAMES,
  BANK_STATEMENT_FILE_NAME_MAX,
  type BankDeclaredBalances,
  type BankFileFormat,
  bankFileUploadOptionsSchema,
  type BankStatementFormat,
  type BankStatementDuplicateReason,
  type BankStatementImportResponse,
  type BankStatementListQuery,
  type BankStatementUploadResponse,
  type ListResponse,
} from '@iconweave/contracts';
import {
  type BankEntry,
  type BankFileSkipped,
  type BankMovementExtras,
  type BankStatement,
  bankDedupKeys,
  bankFileDedupKeys,
  checkBankFileBalances,
  maskIban,
} from '@iconweave/core';
import { and, asc, count, desc, eq, inArray, schema, sql } from '@iconweave/database';
import { readCamt053 } from '@iconweave/integrations';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { findPostgresError } from '../common/database-errors.js';
import { DomainError, notFound } from '../common/domain-error.js';
import { isUuid, type Transaction } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';
import { fileError, interpretRows, readRawBankFile } from './bank-file-reading.js';
import { readLatestProfile } from './bank-import-profiles.service.js';
import { bankAccountLockKey, readPreviousImports, skippedCounts, toBankImportResponse } from './bank-records.js';

const { bankAccounts, bankImportProfiles, bankStatementImports, bankTransactions } = schema;

const IMPORT_NOT_FOUND = 'Caricamento non trovato.';
/** Righe per istruzione d'inserimento dei movimenti (un file arriva a 20 000 movimenti). */
const INSERT_CHUNK = 500;

/**
 * Nome del file dichiarato nell'intestazione `x-file-name` (`encodeURIComponent`): solo il nome, senza percorso né
 * caratteri di controllo, al più 255 caratteri; assente o vuoto ⇒ `estratto-conto.xml` (`.csv`, `.xlsx` secondo il
 * formato). Codifica rotta ⇒ 422.
 */
export function cleanStatementFileName(header: string | undefined, format: BankStatementFormat = 'camt053'): string {
  const fallback = BANK_DEFAULT_FILE_NAMES[format];
  if (header === undefined || header.trim() === '') return fallback;
  let decoded: string;
  try {
    decoded = decodeURIComponent(header);
  } catch {
    throw new DomainError('BANK_STATEMENT_FILE_NAME_INVALID', 'Il nome del file non è leggibile.', 'fileName');
  }
  const base = decoded.slice(Math.max(decoded.lastIndexOf('/'), decoded.lastIndexOf('\\')) + 1);
  const clean = base.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim();
  if (clean === '') return fallback;
  return Array.from(clean).slice(0, BANK_STATEMENT_FILE_NAME_MAX).join('');
}

/** Caricamento precedente dello stesso file, letto per decidere se è un doppione. */
interface PreviousUpload {
  id: string;
  accountId: string;
  profileId: string | null;
  profileVersion: number | null;
}

const DUPLICATE_MESSAGES: Readonly<Record<BankStatementDuplicateReason, (version: number | null) => string>> = {
  SAME_FILE: () => 'Questo file è già stato caricato: i suoi movimenti ci sono già.',
  SAME_PROFILE: (version) =>
    `Questo file è già stato caricato con questo profilo di lettura${version === null ? '' : ` (versione ${version})`}: i suoi movimenti ci sono già. ` +
    'Si carica di nuovo solo dopo aver cambiato il profilo.',
  OTHER_ACCOUNT: () => 'Questo file è già stato caricato su un altro conto: lo stesso file non entra su due conti.',
};

/**
 * 409 `BANK_STATEMENT_DUPLICATE` con il motivo, il caricamento di prima e, per lo stesso profilo, la sua versione con il
 * conto e il formato (l'interfaccia rimanda al profilo da cambiare).
 */
function duplicateError(
  reason: BankStatementDuplicateReason,
  previous: PreviousUpload | null,
  file?: { accountId: string; format: BankFileFormat },
): DomainError {
  const version = reason === 'SAME_PROFILE' ? (previous?.profileVersion ?? null) : null;
  return new DomainError('BANK_STATEMENT_DUPLICATE', DUPLICATE_MESSAGES[reason](version), undefined, undefined, undefined, {
    reason,
    ...(previous ? { importId: previous.id } : {}),
    ...(reason === 'SAME_PROFILE' && version !== null ? { profileVersion: version } : {}),
    ...(reason === 'SAME_PROFILE' && file ? { accountId: file.accountId, format: file.format } : {}),
  });
}

/** CAMT.053: lo stesso file mai due volte (il primo estratto del file di prima fa da rimando). */
const camtDuplicate = (previous: readonly PreviousUpload[]): DomainError | null =>
  previous.length === 0 ? null : duplicateError('SAME_FILE', previous[0] ?? null);

/**
 * CSV ed Excel (puntata 57, prompt 5): lo stesso file rientra solo sullo stesso conto e con una versione del profilo
 * diversa da quelle di tutti i caricamenti precedenti dello stesso file. Un caricamento di prima senza profilo (lo stesso
 * byte per byte caricato come CAMT.053) resta un doppione.
 */
function fileDuplicate(
  previous: readonly PreviousUpload[],
  file: { accountId: string; format: BankFileFormat; profileId: string },
): DomainError | null {
  const otherAccount = previous.find((row) => row.accountId !== file.accountId);
  if (otherAccount) return duplicateError('OTHER_ACCOUNT', otherAccount);
  const withoutProfile = previous.find((row) => row.profileId === null);
  if (withoutProfile) return duplicateError('SAME_FILE', withoutProfile);
  const sameProfile = previous.find((row) => row.profileId === file.profileId);
  return sameProfile ? duplicateError('SAME_PROFILE', sameProfile, file) : null;
}

/** Violazioni dei vincoli del database sullo stesso file (0049, 0055): caricamenti in corsa. */
const FILE_UNIQUE_CONSTRAINTS = new Set(['bank_statement_imports_file_uq', 'bank_statement_imports_file_profile_uq']);
const FILE_ACCOUNT_EXCLUSION = 'bank_statement_imports_file_account_ex';

/** Movimento da inserire: del CAMT.053 (senza dati in più) o di un CSV o Excel (commissione, valuta d'origine, codici). */
type InsertableEntry = BankEntry & { extras?: BankMovementExtras };

/** Estratto da inserire: uno del CAMT.053, o il solo estratto di un file CSV o Excel (saldi forse assenti). */
type InsertableStatement = Pick<BankStatement, 'index' | 'statementId' | 'periodFrom' | 'periodTo' | 'pendingSkipped'> & {
  entries: InsertableEntry[];
  openingBalance: string | null;
  closingBalance: string | null;
  /** Righe saltate del file (vuoto per il CAMT.053). */
  skipped: BankFileSkipped;
};

interface PlannedStatement {
  statement: InsertableStatement;
  keys: string[];
  account: { id: string; name: string; iban: string | null; kind: string };
}

/** Chiave del movimento lordo di una commissione (stesso file), o null per un'operazione. */
function parentKeyOf(entries: readonly InsertableEntry[], keys: readonly string[], entry: InsertableEntry): string | null {
  const position = entry.extras?.parentPosition ?? null;
  if (entry.extras?.entryKind !== 'fee' || position === null) return null;
  // le posizioni dei movimenti di un file sono i loro indici (0, 1, 2…)
  return entries[position]?.position === position ? (keys[position] ?? null) : null;
}

const NO_SKIPPED: BankFileSkipped = { reasons: {}, statuses: {} };

const formatNotAllowed = () =>
  new DomainError(
    'BANK_STATEMENT_FORMAT_NOT_ALLOWED',
    'Il CAMT.053 si carica solo su un conto bancario: un conto PayPal si legge da un file CSV o Excel con il suo profilo.',
    'accountId',
  );

/** Intestazioni del caricamento CSV ed Excel, ancora come testo. */
export interface BankFileUploadHeaders {
  accountId: string | undefined;
  openingBalance: string | undefined;
  closingBalance: string | undefined;
}

/** Saldo validato (`"-12.30"`) ⇒ centesimi col segno. */
const balanceCents = (value: string | undefined): bigint | null => (value === undefined ? null : BigInt(value.replace('.', '')));

const FIELD_OF_OPTION: Readonly<Record<string, string>> = { accountId: 'accountId', openingBalance: 'openingBalance', closingBalance: 'closingBalance' };

function uploadResponse(fileSha256: string, fileName: string, imports: BankStatementImportResponse[]): BankStatementUploadResponse {
  const skipped: BankStatementUploadResponse['skipped'] = { reasons: {}, statuses: {} };
  for (const row of imports) {
    for (const [reason, n] of Object.entries(row.skipped.reasons) as Array<[keyof typeof skipped.reasons, number]>) {
      skipped.reasons[reason] = (skipped.reasons[reason] ?? 0) + n;
    }
    for (const [status, n] of Object.entries(row.skipped.statuses)) skipped.statuses[status] = (skipped.statuses[status] ?? 0) + n;
  }
  return {
    skipped,
    fileSha256,
    fileName,
    imports,
    totals: {
      entriesRead: imports.reduce((sum, row) => sum + row.entriesRead, 0),
      entriesNew: imports.reduce((sum, row) => sum + row.entriesNew, 0),
      entriesExisting: imports.reduce((sum, row) => sum + row.entriesExisting, 0),
      entriesEnriched: imports.reduce((sum, row) => sum + row.entriesEnriched, 0),
      pendingSkipped: imports.reduce((sum, row) => sum + row.pendingSkipped, 0),
    },
  };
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

  /**
   * `accountId` (intestazione facoltativa): se indicato deve essere un conto bancario; un conto PayPal ⇒ 422
   * `BANK_STATEMENT_FORMAT_NOT_ALLOWED` (anche dal database). Il conto vero lo dice l'IBAN dell'estratto.
   */
  async upload(owner: OwnerContext, bytes: Uint8Array, fileName: string, accountId?: string): Promise<BankStatementUploadResponse> {
    if (accountId !== undefined && accountId.trim() !== '' && isUuid(accountId.trim())) {
      const [chosen] = await this.db
        .select({ kind: bankAccounts.kind })
        .from(bankAccounts)
        .where(and(eq(bankAccounts.organizationId, owner.organizationId), eq(bankAccounts.id, accountId.trim())));
      if (chosen && chosen.kind !== 'bank') throw formatNotAllowed();
    }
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
        const before = camtDuplicate(await this.findPrevious(tx, org, fileSha256));
        if (before) throw before;
        const planned = await this.planStatements(tx, org, document.statements, keysByStatement);
        // un caricamento alla volta per conto, in ordine fisso (niente stalli tra due file con gli stessi conti)
        for (const accountId of [...new Set(planned.map((p) => p.account.id))].sort()) {
          await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${bankAccountLockKey(org, accountId)}, 0))`);
        }
        // dopo il lock: un caricamento concorrente dello stesso file si è già chiuso
        const raced = camtDuplicate(await this.findPrevious(tx, org, fileSha256));
        if (raced) throw raced;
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
              format: 'camt053',
              version: document.version,
              messageId: document.messageId,
              profile: null,
              declared: null,
              uploadedAt,
              seen: accountSeen,
            }),
          );
        }
        return responses;
      });
      return uploadResponse(fileSha256, fileName, imports);
    } catch (error) {
      // stesso file caricato in corsa da un'altra richiesta: l'unicità della riga 0 lo ferma; si rilegge il caricamento
      const pg = findPostgresError(error);
      if (pg && ((pg.code === '23505' && FILE_UNIQUE_CONSTRAINTS.has(pg.constraint_name ?? '')) || (pg.code === '23P01' && pg.constraint_name === FILE_ACCOUNT_EXCLUSION))) {
        throw camtDuplicate(await this.findPrevious(this.db, org, fileSha256)) ?? duplicateError('SAME_FILE', null);
      }
      throw error;
    }
  }

  /**
   * Caricamento di un estratto CSV o Excel (puntata 56): il conto lo indica il proprietario (il file non porta l'IBAN),
   * le colonne le dice l'ultimo profilo di lettura del conto per il formato (mancante ⇒ 422 `BANK_PROFILE_MISSING`), i
   * saldi sono facoltativi (scritti dal proprietario; con tutti e due, iniziale + movimenti = finale). Lo stesso file
   * rientra solo sullo stesso conto e con una versione del profilo che nessun caricamento precedente del file ha usato
   * (puntata 57, prompt 5: così un profilo nuovo porta i dettagli ai movimenti già presenti), altrimenti 409
   * `BANK_STATEMENT_DUPLICATE` col motivo. Come il CAMT.053: movimenti senza doppioni (`bankDedupKeys`), una transazione, un caricamento alla volta per
   * conto. Il profilo cambiato mentre si caricava ⇒ 409 `BANK_PROFILE_VERSION_CONFLICT` (anche dal database).
   */
  async uploadFile(
    owner: OwnerContext,
    format: BankFileFormat,
    bytes: Uint8Array,
    fileName: string,
    headers: BankFileUploadHeaders,
  ): Promise<BankStatementUploadResponse> {
    if (headers.accountId === undefined || headers.accountId.trim() === '') {
      throw new DomainError('REFERENCE_INVALID', 'Scegli il conto dell\'estratto: un file CSV o Excel non lo dice.', 'accountId');
    }
    const parsed = bankFileUploadOptionsSchema.safeParse({
      accountId: headers.accountId.trim(),
      ...(headers.openingBalance?.trim() ? { openingBalance: headers.openingBalance } : {}),
      ...(headers.closingBalance?.trim() ? { closingBalance: headers.closingBalance } : {}),
    });
    if (!parsed.success) {
      const [issue] = parsed.error.issues;
      const key = String(issue?.path[0] ?? 'accountId');
      throw new DomainError(key === 'accountId' ? 'REFERENCE_INVALID' : 'DATA_INVALID', key === 'accountId' ? 'Il conto indicato non esiste.' : (issue?.message ?? 'Saldo non valido.'), FIELD_OF_OPTION[key] ?? 'accountId');
    }
    const options = parsed.data;
    const org = owner.organizationId;
    const [account] = await this.db
      .select({ id: bankAccounts.id, name: bankAccounts.name, iban: bankAccounts.iban, kind: bankAccounts.kind, active: bankAccounts.active })
      .from(bankAccounts)
      .where(and(eq(bankAccounts.organizationId, org), eq(bankAccounts.id, options.accountId)));
    if (!account || !account.active) {
      throw new DomainError(
        'BANK_ACCOUNT_UNKNOWN',
        account ? 'Il conto scelto non è attivo: riattivalo per caricare il file.' : 'Il conto scelto non è registrato.',
        'accountId',
        undefined,
        undefined,
        { accountId: account?.id ?? null, statementIndex: 0 },
      );
    }
    const profile = await readLatestProfile(this.db, org, account.id, format);
    if (!profile) {
      throw new DomainError(
        'BANK_PROFILE_MISSING',
        `Il conto non ha ancora un profilo di lettura per i file ${format === 'csv' ? 'CSV' : 'Excel'}: scrivilo prima di caricare.`,
        'accountId',
        undefined,
        undefined,
        { format, accountId: account.id },
      );
    }
    const raw = readRawBankFile(format, bytes, profile.config);
    const read = interpretRows(profile.config, raw);
    const balances = checkBankFileBalances(read.movements, balanceCents(options.openingBalance), balanceCents(options.closingBalance), read.fileBalances);
    if (!balances.ok) throw fileError(balances.error);
    const entries: InsertableEntry[] = read.movements.map(
      ({ row: _row, entryKind, parentPosition, originalAmount, originalCurrency, providerTransactionId, providerReferenceId, providerType, details, ...entry }) => ({
        ...entry,
        extras: { entryKind, parentPosition, originalAmount, originalCurrency, providerTransactionId, providerReferenceId, providerType, details },
      }),
    );
    // chiave del conto nell'impronta: l'IBAN, o per un conto senza IBAN (PayPal) una chiave stabile del conto
    const keys = bankFileDedupKeys(account.iban ?? `PAYPAL:${account.id}`, read.movements);
    const fileSha256 = createHash('sha256').update(bytes).digest('hex');
    const sameFile = { accountId: account.id, format, profileId: profile.id };
    const plan: PlannedStatement = {
      statement: {
        index: 0,
        statementId: null,
        periodFrom: read.periodFrom,
        periodTo: read.periodTo,
        pendingSkipped: 0,
        entries,
        openingBalance: balances.openingBalance,
        closingBalance: balances.closingBalance,
        skipped: read.skipped,
      },
      keys,
      account: { id: account.id, name: account.name, iban: account.iban, kind: account.kind },
    };
    try {
      const imports = await this.db.transaction(async (tx) => {
        const before = fileDuplicate(await this.findPrevious(tx, org, fileSha256), sameFile);
        if (before) throw before;
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${bankAccountLockKey(org, account.id)}, 0))`);
        // dopo il lock: un caricamento concorrente dello stesso file con lo stesso profilo si è già chiuso
        const raced = fileDuplicate(await this.findPrevious(tx, org, fileSha256), sameFile);
        if (raced) throw raced;
        const latest = await readLatestProfile(tx, org, account.id, format);
        if (latest?.id !== profile.id) {
          throw new DomainError('BANK_PROFILE_VERSION_CONFLICT', 'Il profilo di lettura è cambiato mentre caricavi il file: ricaricalo.');
        }
        const inserted = [
          await this.insertStatement(tx, owner, plan, {
            fileName,
            fileSha256,
            statementCount: 1,
            format,
            version: null,
            messageId: null,
            profile: { id: profile.id, version: profile.version },
            declared: balances.declared,
            uploadedAt: this.clock.now().toISOString(),
            seen: new Set<string>(),
          }),
        ];
        // stesso file di un caricamento precedente, letto con un profilo nuovo: il rimando a quello di prima
        const previous = await readPreviousImports(tx, org, inserted.map((row) => row.id));
        return inserted.map((row) => ({ ...row, previousImport: previous.get(row.id) ?? null }));
      });
      return uploadResponse(fileSha256, fileName, imports);
    } catch (error) {
      // stesso file con lo stesso profilo (o su un altro conto) in corsa: lo ferma il database; si rilegge il caricamento
      const pg = findPostgresError(error);
      if (pg && ((pg.code === '23505' && FILE_UNIQUE_CONSTRAINTS.has(pg.constraint_name ?? '')) || (pg.code === '23P01' && pg.constraint_name === FILE_ACCOUNT_EXCLUSION))) {
        const previous = await this.findPrevious(this.db, org, fileSha256);
        throw fileDuplicate(previous, sameFile) ?? duplicateError(pg.code === '23P01' ? 'OTHER_ACCOUNT' : 'SAME_PROFILE', null, sameFile);
      }
      throw error;
    }
  }

  /**
   * Caricamenti di prima dello stesso file, dal primo estratto del file e poi dal più recente, con la versione del
   * profilo usato (null per il CAMT.053).
   */
  private async findPrevious(executor: Pick<Transaction, 'select'>, org: string, fileSha256: string): Promise<PreviousUpload[]> {
    return executor
      .select({
        id: bankStatementImports.id,
        accountId: bankStatementImports.accountId,
        profileId: bankStatementImports.profileId,
        profileVersion: bankImportProfiles.version,
      })
      .from(bankStatementImports)
      .leftJoin(
        bankImportProfiles,
        and(eq(bankImportProfiles.organizationId, bankStatementImports.organizationId), eq(bankImportProfiles.id, bankStatementImports.profileId)),
      )
      .where(and(eq(bankStatementImports.organizationId, org), eq(bankStatementImports.fileSha256, fileSha256)))
      .orderBy(asc(bankStatementImports.statementIndex), desc(bankStatementImports.uploadedAt), desc(bankStatementImports.insertedXact));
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
      .select({ id: bankAccounts.id, name: bankAccounts.name, iban: bankAccounts.iban, kind: bankAccounts.kind, active: bankAccounts.active })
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
      return {
        statement: { ...statement, skipped: NO_SKIPPED },
        keys: keysByStatement[index] ?? [],
        account: { id: account.id, name: account.name, iban: account.iban, kind: account.kind },
      };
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
      format: BankStatementFormat;
      version: string | null;
      messageId: string | null;
      profile: { id: string; version: number } | null;
      declared: BankDeclaredBalances | null;
      uploadedAt: string;
      seen: Set<string>;
    },
  ): Promise<BankStatementImportResponse> {
    const org = owner.organizationId;
    const { statement, keys, account } = plan;
    const existing = new Set<string>();
    /** Movimenti già presenti senza i dettagli dell'operazione: possono riceverli una volta sola (migrazione 0054). */
    const withoutDetails = new Set<string>();
    for (let start = 0; start < keys.length; start += 1000) {
      const chunk = keys.slice(start, start + 1000);
      const rows = await tx
        .select({ key: bankTransactions.dedupKey, details: bankTransactions.details })
        .from(bankTransactions)
        .where(and(eq(bankTransactions.organizationId, org), eq(bankTransactions.accountId, account.id), inArray(bankTransactions.dedupKey, chunk)));
      for (const row of rows) {
        existing.add(row.key);
        if (row.details === null) withoutDetails.add(row.key);
      }
    }
    const fresh = statement.entries
      .map((entry, position) => ({ entry, key: keys[position] ?? '', parentKey: parentKeyOf(statement.entries, keys, entry) }))
      .filter(({ key }) => {
        if (existing.has(key) || file.seen.has(key)) return false;
        file.seen.add(key);
        return true;
      });
    // arricchimento: un movimento già presente senza dettagli li riceve da questo file (la chiave non li contiene)
    const enrichment = new Map<string, string>();
    statement.entries.forEach((entry, position) => {
      const key = keys[position] ?? '';
      const details = entry.extras?.details ?? null;
      if (details !== null && withoutDetails.has(key) && !enrichment.has(key)) enrichment.set(key, details);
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
        format: file.format,
        camtVersion: file.version,
        profileId: file.profile?.id ?? null,
        declaredBalances: file.declared,
        messageId: file.messageId,
        statementRef: statement.statementId,
        periodFrom: statement.periodFrom,
        periodTo: statement.periodTo,
        openingBalance: statement.openingBalance,
        closingBalance: statement.closingBalance,
        entriesRead: statement.entries.length,
        entriesNew: fresh.length,
        entriesExisting: statement.entries.length - fresh.length,
        entriesEnriched: enrichment.size,
        pendingSkipped: statement.pendingSkipped,
        skippedRows: statement.skipped.reasons,
        skippedStatuses: statement.skipped.statuses,
        uploadedBy: owner.userId,
        uploadedAt: file.uploadedAt,
      })
      .returning();
    if (!inserted) throw new Error('Inserimento del caricamento senza risultato');
    // prima le operazioni, poi le commissioni (PayPal) con il loro lordo: nuovo in questo file o già presente
    const idByKey = new Map<string, string>();
    const operations = fresh.filter(({ entry }) => entry.extras?.entryKind !== 'fee');
    const fees = fresh.filter(({ entry }) => entry.extras?.entryKind === 'fee');
    const missingParents = [...new Set(fees.map(({ parentKey }) => parentKey).filter((key): key is string => key !== null))];
    let written = 0;
    const insertRows = async (batch: typeof fresh) => {
      for (let start = 0; start < batch.length; start += INSERT_CHUNK) {
        const rows = await tx
          .insert(bankTransactions)
          .values(
            batch.slice(start, start + INSERT_CHUNK).map(({ entry, key, parentKey }) => {
              const parentTransactionId = parentKey === null ? null : (idByKey.get(parentKey) ?? null);
              if (entry.extras?.entryKind === 'fee' && parentTransactionId === null) {
                throw new Error('Commissione senza il suo movimento lordo');
              }
              return {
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
            entryKind: entry.extras?.entryKind ?? 'transaction',
            parentTransactionId,
            originalAmount: entry.extras?.originalAmount ?? null,
            originalCurrency: entry.extras?.originalCurrency ?? null,
            providerTransactionId: entry.extras?.providerTransactionId ?? null,
            providerReferenceId: entry.extras?.providerReferenceId ?? null,
            providerType: entry.extras?.providerType ?? null,
            details: entry.extras?.details ?? null,
            createdAt: file.uploadedAt,
              };
            }),
          )
          .onConflictDoNothing({ target: [bankTransactions.organizationId, bankTransactions.accountId, bankTransactions.dedupKey] })
          .returning({ id: bankTransactions.id, key: bankTransactions.dedupKey });
        for (const row of rows) idByKey.set(row.key, row.id);
        written += rows.length;
      }
    };
    await insertRows(operations);
    const unresolved = missingParents.filter((key) => !idByKey.has(key));
    for (let start = 0; start < unresolved.length; start += 1000) {
      const rows = await tx
        .select({ id: bankTransactions.id, key: bankTransactions.dedupKey })
        .from(bankTransactions)
        .where(
          and(
            eq(bankTransactions.organizationId, org),
            eq(bankTransactions.accountId, account.id),
            eq(bankTransactions.entryKind, 'transaction'),
            inArray(bankTransactions.dedupKey, unresolved.slice(start, start + 1000)),
          ),
        );
      for (const row of rows) idByKey.set(row.key, row.id);
    }
    await insertRows(fees);
    // sotto il lock del conto nessun altro scrive: un numero diverso è un difetto, e la transazione si annulla
    if (written !== fresh.length) throw new Error('Movimenti inseriti diversi da quelli previsti');
    // da null a un valore, una volta sola: il guardiano del database ammette solo questa modifica, con questo caricamento
    const enriched = [...enrichment];
    let enrichedCount = 0;
    for (let start = 0; start < enriched.length; start += INSERT_CHUNK) {
      const values = sql.join(
        enriched.slice(start, start + INSERT_CHUNK).map(([key, details]) => sql`(${key}, ${details})`),
        sql`, `,
      );
      const rows = await tx.execute<{ id: string }>(sql`
        update bank_transactions t set details = v.details, details_import_id = ${inserted.id}
        from (values ${values}) as v(dedup_key, details)
        where t.organization_id = ${org} and t.account_id = ${account.id} and t.dedup_key = v.dedup_key and t.details is null
        returning t.id`);
      enrichedCount += rows.length;
    }
    if (enrichedCount !== enrichment.size) throw new Error('Movimenti arricchiti diversi da quelli previsti');
    return toBankImportResponse(inserted, account, file.profile?.version ?? null);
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
      .select({ row: bankStatementImports, name: bankAccounts.name, iban: bankAccounts.iban, kind: bankAccounts.kind, profileVersion: bankImportProfiles.version })
      .from(bankStatementImports)
      .innerJoin(
        bankAccounts,
        and(eq(bankAccounts.organizationId, bankStatementImports.organizationId), eq(bankAccounts.id, bankStatementImports.accountId)),
      )
      .leftJoin(
        bankImportProfiles,
        and(eq(bankImportProfiles.organizationId, bankStatementImports.organizationId), eq(bankImportProfiles.id, bankStatementImports.profileId)),
      )
      .where(where)
      .orderBy(desc(bankStatementImports.uploadedAt), asc(bankStatementImports.fileSha256), asc(bankStatementImports.statementIndex))
      .limit(query.limit)
      .offset(query.offset);
    const previous = await readPreviousImports(this.db, owner.organizationId, rows.map(({ row }) => row.id));
    return {
      items: rows.map(({ row, name, iban, kind, profileVersion }) =>
        toBankImportResponse(row, { name, iban, kind }, profileVersion, previous.get(row.id) ?? null),
      ),
      total: totalRow?.n ?? 0,
      limit: query.limit,
      offset: query.offset,
    };
  }

  async get(owner: OwnerContext, id: string): Promise<BankStatementImportResponse> {
    if (!isUuid(id)) throw notFound(IMPORT_NOT_FOUND);
    const [found] = await this.db
      .select({ row: bankStatementImports, name: bankAccounts.name, iban: bankAccounts.iban, kind: bankAccounts.kind, profileVersion: bankImportProfiles.version })
      .from(bankStatementImports)
      .innerJoin(
        bankAccounts,
        and(eq(bankAccounts.organizationId, bankStatementImports.organizationId), eq(bankAccounts.id, bankStatementImports.accountId)),
      )
      .leftJoin(
        bankImportProfiles,
        and(eq(bankImportProfiles.organizationId, bankStatementImports.organizationId), eq(bankImportProfiles.id, bankStatementImports.profileId)),
      )
      .where(and(eq(bankStatementImports.organizationId, owner.organizationId), eq(bankStatementImports.id, id)));
    if (!found) throw notFound(IMPORT_NOT_FOUND);
    const previous = await readPreviousImports(this.db, owner.organizationId, [found.row.id]);
    return toBankImportResponse(found.row, { name: found.name, iban: found.iban, kind: found.kind }, found.profileVersion, previous.get(found.row.id) ?? null);
  }
}
