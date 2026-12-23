import { randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { chmod, readdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { BackupJob } from '@iconweave/contracts';
import {
  BACKUP_KEY_TABLES,
  BACKUP_LEASE_RENEW_SECONDS,
  BACKUP_RTO_HOURS,
  backupFileName,
  backupFilesToRemove,
  isBackupFileName,
  restoreDatabaseName,
  restoreChecksPassed,
  restoreTargetAllowed,
  withinRto,
  type BackupConfigIssue,
  type BackupErrorCode,
  type BackupRestoreCheck,
  backupFailureCode,
} from '@iconweave/core';
import {
  claimBackupRun,
  completeBackup,
  createDatabase,
  type BackupExpiryResult,
  expireBackupRuns,
  failBackupRun,
  findBackupRun,
  finishRestoreTest,
  latestBackupSettings,
  markBackupFilesRemoved,
  readMigrationJournal,
  renewBackupLease,
  sql,
  type BackupRunRow,
  type Database,
  type MigrationJournalEntry,
} from '@iconweave/database';
import type { QueueLogger } from '../fic/queue.js';
import type { PresenceGate, SleepWitness } from '../system-presence.js';
import { commandEnv, databaseTarget, pgDumpArgs, pgRestoreArgs, startCommand, urlForDatabase, type DatabaseTarget } from './commands.js';
import { inspectBackupConfig, type BackupWorkerConfig } from './config.js';
import { BackupFailure, decryptToFile, encryptToFile, fileSha256 } from './crypto.js';

// Esecuzione di una copia o di una prova di ripristino (coda `backup-run`, nessun nuovo tentativo automatico). La riga si
// prende con un compare-and-set (`queued → running`) e un lease rinnovato ogni minuto; finisce `completed` o `failed`
// con un codice chiuso. Il database in uso NON si tocca mai in scrittura: la copia lo legge con `pg_dump`, la prova
// ripristina in un database usa e getta `iw_restore_<16 esadecimali>` dello stesso server, cancellato alla fine anche in
// caso d'errore, con un controllo esplicito che il nome non sia mai quello del collegamento configurato. Nel log solo
// identificativi e codici: mai percorsi, comandi, uscite dei comandi o messaggi d'errore.
// L'arresto di emergenza non ferma i backup: una copia non è un'azione verso l'esterno e serve proprio nei guai.

export interface BackupRunnerOptions {
  db: Database;
  /** Collegamento del worker: il database da copiare, mai una destinazione del ripristino. */
  databaseUrl: string;
  config: BackupWorkerConfig;
  logger: QueueLogger;
  clock?: { now(): Date };
  /** Registro delle migrazioni del repository (predefinito: quello del pacchetto del database). */
  journal?: readonly MigrationJournalEntry[];
  /** Solo per le prove: rinnovo del lease più frequente, nome casuale del database di prova. */
  leaseRenewMs?: number;
  randomHex?: () => string;
  /** Ambiente di base dei comandi (predefinito `process.env`). */
  env?: NodeJS.ProcessEnv;
  /** Istanza del worker registrata all'avvio (migrazione 0063): l'esecuzione presa la porta con sé. */
  workerInstanceId?: string | null;
  /**
   * Presenza del computer (puntata 107): una copia o una prova non riuscita per un comando o un collegamento interrotto
   * mentre il computer dormiva si chiude `SYSTEM_SLEPT` (il turno resta dovuto, nessun avviso). Dalla puntata 109 anche
   * il lease scaduto di un'esecuzione della propria istanza durante un sonno, e il giro di scadenza aspetta che il
   * computer sia sveglio da abbastanza prima di chiuderne una.
   */
  presence?: SleepWitness & PresenceGate;
}

const configFailure = (issues: readonly BackupConfigIssue[]): BackupErrorCode | null => {
  if (issues.includes('KEY_MISSING') || issues.includes('KEY_INVALID')) return 'KEY_MISSING';
  if (issues.some((issue) => issue.startsWith('DIR_'))) return 'DIR_MISSING';
  if (issues.length > 0) return 'COMMAND_MISSING';
  return null;
};

export type BackupRunOutcome = { status: 'completed' | 'failed' | 'skipped'; errorCode?: BackupErrorCode };

export class BackupRunner {
  private readonly clock: { now(): Date };
  private readonly target: DatabaseTarget;

  constructor(private readonly options: BackupRunnerOptions) {
    this.clock = options.clock ?? { now: () => new Date() };
    this.target = databaseTarget(options.databaseUrl);
  }

  /**
   * Chiude le esecuzioni rimaste a metà (lease o coda scaduti). Quelle di questa istanza col lease scaduto aspettano che il
   * computer sia sveglio da abbastanza e, se un sonno è caduto dopo l'ultimo rinnovo, si chiudono `SYSTEM_SLEPT` (puntata 109).
   */
  async expire(): Promise<BackupExpiryResult> {
    const id = this.options.workerInstanceId ?? null;
    const presence = this.options.presence;
    const own = id && presence ? { id, hold: !presence.awakeEnough(), sleptAfter: (instant: Date) => presence.sleptAfter(instant) } : null;
    return expireBackupRuns(this.options.db, this.clock.now(), own);
  }

  async run(job: BackupJob): Promise<BackupRunOutcome> {
    const { db, logger } = this.options;
    const claimed = await claimBackupRun(db, {
      organizationId: job.organizationId,
      runId: job.runId,
      now: this.clock.now(),
      workerInstanceId: this.options.workerInstanceId ?? null,
    });
    if (!claimed) return { status: 'skipped' };
    const mark = this.options.presence?.mark();
    const renew = setInterval(() => {
      renewBackupLease(db, { organizationId: job.organizationId, runId: job.runId, now: this.clock.now() }).catch(() => undefined);
    }, this.options.leaseRenewMs ?? BACKUP_LEASE_RENEW_SECONDS * 1000);
    renew.unref();
    try {
      const config = await inspectBackupConfig(this.options.config);
      const missing = configFailure(config.issues);
      if (missing) throw new BackupFailure(missing);
      if (claimed.kind === 'backup') {
        await this.backup(claimed, config);
        logger.log(`Backup: copia ${claimed.id} riuscita`);
        return { status: 'completed' };
      }
      const passed = await this.restoreTest(claimed, config);
      logger.log(`Backup: prova di ripristino ${claimed.id} ${passed ? 'riuscita' : 'non riuscita (CHECK_FAILED)'}`);
      return passed ? { status: 'completed' } : { status: 'failed', errorCode: 'CHECK_FAILED' };
    } catch (error) {
      const failure: BackupErrorCode = error instanceof BackupFailure ? error.code : claimed.kind === 'backup' ? 'DUMP_FAILED' : 'RESTORE_FAILED';
      const code = backupFailureCode(failure, mark !== undefined && this.options.presence!.sleptSince(mark));
      await failBackupRun(db, { organizationId: job.organizationId, runId: job.runId, now: this.clock.now(), errorCode: code });
      logger.warn(`Backup: ${claimed.kind === 'backup' ? 'copia' : 'prova di ripristino'} ${claimed.id} non riuscita (${code})`);
      return { status: 'failed', errorCode: code };
    } finally {
      clearInterval(renew);
    }
  }

  // -----------------------------------------------------------------------------------------------------------
  // Copia
  // -----------------------------------------------------------------------------------------------------------

  private async backup(row: BackupRunRow, config: BackupWorkerConfig): Promise<void> {
    const { db } = this.options;
    const dir = config.dir as string;
    const key = config.key as Buffer;
    // cartella riservata al proprietario del processo
    await chmod(dir, 0o700).catch(() => undefined);
    const counts = await this.sourceCounts();
    const fileName = backupFileName(this.clock.now(), row.id);
    const path = join(dir, fileName);
    const command = startCommand(pgDumpArgs(config.dumpCommand as string[], this.target), commandEnv(this.target, this.options.env));
    let encrypted: { sizeBytes: number; sha256: string };
    try {
      encrypted = await encryptToFile(command.stdout, path, key);
    } catch (error) {
      await command.done;
      if (error instanceof BackupFailure) throw error;
      throw new BackupFailure('DUMP_FAILED');
    }
    const exit = await command.done;
    if (exit.code !== 0) {
      await unlink(path).catch(() => undefined);
      throw new BackupFailure('DUMP_FAILED');
    }
    const ok = await completeBackup(db, {
      organizationId: row.organizationId,
      runId: row.id,
      now: this.clock.now(),
      fileName,
      sizeBytes: encrypted.sizeBytes,
      fileSha256: encrypted.sha256,
      keyFingerprint: config.keyFingerprint as string,
      migrationsCount: counts.migrations,
      tablesCount: counts.tables,
    });
    if (!ok) {
      // la riga è stata chiusa nel frattempo (lease scaduto): un file senza riga non resta
      await unlink(path).catch(() => undefined);
      return;
    }
    await this.rotate(row.organizationId, dir, fileName);
  }

  private async sourceCounts(): Promise<{ migrations: number; tables: number }> {
    const [row] = await this.options.db.execute<{ migrations: number; tables: number }>(sql`
      select (select count(*) from drizzle.__drizzle_migrations)::int as migrations,
             (select count(*) from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE')::int as tables`);
    return { migrations: row?.migrations ?? 0, tables: row?.tables ?? 0 };
  }

  /** Rotazione: tiene le ultime `keepCount` copie (impostazioni dell'azienda); senza impostazioni non toglie nulla. */
  private async rotate(organizationId: string, dir: string, justWritten: string): Promise<void> {
    const settings = await latestBackupSettings(this.options.db, organizationId);
    if (!settings) return;
    const names = (await readdir(dir)).filter(isBackupFileName);
    const remove = backupFilesToRemove(names, settings.keepCount, [justWritten]);
    const removed: string[] = [];
    for (const name of remove) {
      try {
        await unlink(join(dir, name));
        removed.push(name);
      } catch {
        // già assente: lo si segna comunque
        removed.push(name);
      }
    }
    await markBackupFilesRemoved(this.options.db, { fileNames: removed, now: this.clock.now() });
  }

  // -----------------------------------------------------------------------------------------------------------
  // Prova di ripristino
  // -----------------------------------------------------------------------------------------------------------

  private async restoreTest(row: BackupRunRow, config: BackupWorkerConfig): Promise<boolean> {
    const { db } = this.options;
    const startedAt = new Date(row.startedAt as string);
    const source = row.sourceBackupId ? await findBackupRun(db, row.organizationId, row.sourceBackupId) : undefined;
    if (!source || source.kind !== 'backup' || source.status !== 'completed' || source.fileRemovedAt || !source.fileName) {
      throw new BackupFailure('FILE_MISSING');
    }
    const dir = config.dir as string;
    const path = join(dir, source.fileName);
    if ((await fileSha256(path)) !== source.fileSha256) throw new BackupFailure('FILE_TAMPERED');

    const hex = this.options.randomHex ? this.options.randomHex() : randomBytes(8).toString('hex');
    const restoreName = restoreDatabaseName(hex);
    // Mai il database in uso: il nome ha la forma dei database usa e getta ed è diverso da quello configurato.
    assertRestoreTarget(restoreName, this.target.database);
    const tempPath = join(dir, `.restore-${hex}.dump`);
    try {
      await decryptToFile(path, tempPath, config.key as Buffer);
      await db.execute(sql`create database ${sql.identifier(restoreName)}`);
      const command = startCommand(pgRestoreArgs(config.restoreCommand as string[], this.target, restoreName), commandEnv(this.target, this.options.env));
      try {
        await pipeline(createReadStream(tempPath), command.stdin);
      } catch {
        // il comando ha chiuso l'ingresso: l'esito lo dice il codice d'uscita
      }
      const exit = await command.done;
      if (exit.code !== 0) throw new BackupFailure('RESTORE_FAILED');
      const checks = await this.checks(restoreName, source, startedAt);
      await finishRestoreTest(db, { organizationId: row.organizationId, runId: row.id, now: this.clock.now(), checks });
      return restoreChecksPassed(checks);
    } finally {
      await unlink(tempPath).catch(() => undefined);
      await this.dropRestoreDatabase(restoreName);
    }
  }

  /** Cancella il database usa e getta (anche se non c'è). Mai quello in uso. */
  private async dropRestoreDatabase(name: string): Promise<void> {
    assertRestoreTarget(name, this.target.database);
    try {
      await this.options.db.execute(sql`drop database if exists ${sql.identifier(name)} with (force)`);
    } catch {
      this.options.logger.warn('Backup: database della prova di ripristino non cancellato (riprova al prossimo avvio)');
    }
  }

  private async checks(restoreName: string, source: BackupRunRow, startedAt: Date): Promise<BackupRestoreCheck[]> {
    const journal = this.options.journal ?? readMigrationJournal();
    const connection = createDatabase(urlForDatabase(this.options.databaseUrl, restoreName), { max: 1 });
    const checks: BackupRestoreCheck[] = [];
    try {
      const restored = connection.db;
      const count = async (query: Parameters<Database['execute']>[0]): Promise<number | null> => {
        try {
          const [row] = await restored.execute<{ n: number }>(query);
          return typeof row?.n === 'number' ? row.n : null;
        } catch {
          return null;
        }
      };
      // Migrazioni: quante e l'ultima uguali alla copia e al registro del repository.
      let migrations: number | null = null;
      let lastAt: number | null = null;
      try {
        const [row] = await restored.execute<{ n: number; last: string | null }>(
          sql`select count(*)::int as n, max(created_at)::text as last from drizzle.__drizzle_migrations`,
        );
        migrations = row?.n ?? null;
        lastAt = row?.last ? Number(row.last) : null;
      } catch {
        migrations = null;
      }
      const journalOk =
        migrations !== null && (migrations === 0 ? lastAt === null : journal[migrations - 1]?.when === lastAt);
      checks.push({ code: 'MIGRATIONS', ok: migrations !== null && migrations === source.migrationsCount && journalOk, expected: source.migrationsCount, found: migrations });
      const tables = await count(sql`select count(*)::int as n from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`);
      checks.push({ code: 'TABLES', ok: tables !== null && tables === source.tablesCount, expected: source.tablesCount, found: tables });
      for (const [code, table] of Object.entries(BACKUP_KEY_TABLES) as Array<[keyof typeof BACKUP_KEY_TABLES, string]>) {
        const n = await count(sql`select count(*)::int as n from ${sql.identifier(table)}`);
        checks.push({ code, ok: n !== null, expected: null, found: n });
      }
    } finally {
      await connection.close();
    }
    const elapsed = this.clock.now().getTime() - startedAt.getTime();
    checks.push({ code: 'RTO', ok: withinRto(elapsed), expected: BACKUP_RTO_HOURS * 3600, found: Math.max(0, Math.round(elapsed / 1000)) });
    return checks;
  }
}

/** Il database del ripristino ha la forma usa e getta ed è diverso da quello configurato; altrimenti si ferma tutto. */
export function assertRestoreTarget(target: string, configuredDatabase: string): void {
  if (!restoreTargetAllowed(target, configuredDatabase)) throw new BackupFailure('RESTORE_FAILED');
}
