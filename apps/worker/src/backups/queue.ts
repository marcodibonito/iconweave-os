import {
  BACKUP_RUN_QUEUE,
  BACKUP_RUN_QUEUE_OPTIONS,
  BACKUP_SCHEDULE_CRON,
  BACKUP_SCHEDULE_QUEUE,
  BACKUP_SCHEDULE_QUEUE_OPTIONS,
  backupJobSchema,
  type BackupJob,
} from '@iconweave/contracts';
import { backupCoversTurn, restoreTestDue } from '@iconweave/core';
import {
  type BackupExpiryResult,
  declareBackupStatus,
  insertBackupRun,
  readBackupScheduleFacts,
  sql,
  type Database,
} from '@iconweave/database';
import { fromDrizzle, type PgBoss } from 'pg-boss';
import { FIC_SCHEDULE_TZ } from '../fic/config.js';
import type { QueueLogger } from '../fic/queue.js';
import { guardedHandler } from '../safe-steps.js';
import type { PresenceGate } from '../system-presence.js';
import type { BackupWorkerConfig } from './config.js';
import type { BackupRunner } from './runner.js';

// Code dei backup su pg-boss: il lavoro `backup-run` (copia o prova, accodato dall'API o dal giro nella stessa
// transazione della riga) SENZA ritentativi automatici, e il giro `backup-schedule-tick` ogni minuto (`stately`) che
// chiude le esecuzioni rimaste a metà e accoda la copia giornaliera e la prova di ripristino quando sono dovute. L'ultimo
// turno resta dovuto finché non c'è una copia riuscita dalla sua ora in poi o un tentativo per quel giorno: su un computer
// che di notte dorme la copia parte al risveglio (puntata 100). Al più una copia e una prova per turno, mai un secondo
// tentativo. Accendere o spegnere la pianificazione lo decide il proprietario.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
export type BackupSend = (tx: Transaction, job: BackupJob) => Promise<void>;

export const sendBackupInTransaction =
  (boss: PgBoss): BackupSend =>
  async (tx, job) => {
    await boss.send(BACKUP_RUN_QUEUE, job, { db: fromDrizzle(tx, sql) });
  };

export async function createBackupQueues(boss: PgBoss): Promise<void> {
  if (!(await boss.getQueue(BACKUP_RUN_QUEUE))) await boss.createQueue(BACKUP_RUN_QUEUE, { ...BACKUP_RUN_QUEUE_OPTIONS });
  if (!(await boss.getQueue(BACKUP_SCHEDULE_QUEUE))) await boss.createQueue(BACKUP_SCHEDULE_QUEUE, { ...BACKUP_SCHEDULE_QUEUE_OPTIONS });
}

/** Dichiarazione dello stato per ogni azienda (scrive solo se cambia). Mai i valori. */
export async function declareBackupConfig(db: Database, config: BackupWorkerConfig, now: Date): Promise<void> {
  const organizations = await db.execute<{ id: string }>(sql`select id from organizations`);
  for (const organization of organizations) {
    await declareBackupStatus(db, { organizationId: organization.id, issues: config.issues, keyFingerprint: config.keyFingerprint, now });
  }
}

export interface BackupTickResult {
  queued: Array<{ organizationId: string; runId: string; kind: 'backup' | 'restore_test' }>;
  expired: BackupExpiryResult;
}

export class BackupScheduler {
  constructor(
    private readonly options: {
      db: Database;
      runner: Pick<BackupRunner, 'expire'>;
      send: BackupSend;
      logger: QueueLogger;
      /** Presenza del computer (puntata 107): copia e prova pianificate partono solo col computer sveglio da abbastanza. */
      presence?: PresenceGate;
    },
  ) {}

  async tick(now: Date): Promise<BackupTickResult> {
    const { db, send, logger } = this.options;
    const expired = await this.options.runner.expire();
    if (expired.leaseExpired + expired.queueExpired > 0) {
      logger.warn(`Backup: esecuzioni rimaste a metà chiuse (lease ${expired.leaseExpired}, coda ${expired.queueExpired})`);
    }
    if (expired.systemSlept > 0) {
      logger.log(`Backup: ${expired.systemSlept} esecuzioni interrotte dal sonno del computer (SYSTEM_SLEPT): si riprovano da sole`);
    }
    const queued: BackupTickResult['queued'] = [];
    // In un risveglio di pochi secondi non si accoda nulla: il turno resta dovuto e lo prende il giro dopo.
    if (this.options.presence && !this.options.presence.awakeEnough()) return { queued, expired };
    const organizations = await db.execute<{ organization_id: string }>(sql`select distinct organization_id from backup_settings_versions`);
    for (const { organization_id: organizationId } of organizations) {
      try {
        const result = await this.organizationTick(organizationId, now);
        if (result) {
          queued.push(result);
          logger.log(`Backup: ${result.kind === 'backup' ? 'copia' : 'prova di ripristino'} pianificata ${result.runId} accodata`);
        }
      } catch (error) {
        // un'azienda non ferma le altre; il giro successivo riprova (tutto è ripetibile)
        logger.warn(`Backup: giro dell'azienda ${organizationId} interrotto (${error instanceof Error ? error.name : 'errore'})`);
      }
    }
    return { queued, expired };
  }

  private async organizationTick(organizationId: string, now: Date): Promise<BackupTickResult['queued'][number] | null> {
    const { db, send } = this.options;
    return db.transaction(async (tx) => {
      const { settings, turn, lastBackup } = await readBackupScheduleFacts(tx, { organizationId, now });
      if (!settings || turn === null) return null;
      if (turn.state === 'due') {
        const inserted = await insertBackupRun(tx, {
          organizationId,
          kind: 'backup',
          origin: 'scheduled',
          scheduledFor: turn.date,
          settingsVersionId: settings.id,
          now,
        });
        // un'altra esecuzione (anche di un'altra azienda) è in coda o in corso: il turno resta dovuto, al giro dopo
        if ('conflict' in inserted) return null;
        await send(tx, { organizationId, runId: inserted.row.id });
        return { organizationId, runId: inserted.row.id, kind: 'backup' as const };
      }
      // Prova automatica: dopo una copia riuscita dall'ora del turno in poi (anche a mano), se l'ultima prova riuscita è
      // abbastanza vecchia. Al più una per turno, comunque sia andata.
      if (turn.state !== 'done' || !backupCoversTurn(turn, lastBackup?.finishedAt ?? null)) return null;
      const [state] = await tx.execute<{ last_passed: string | null; tested: boolean }>(sql`
        select (select max(finished_at)::text from backup_runs
                  where organization_id = ${organizationId} and kind = 'restore_test' and status = 'completed') as last_passed,
               exists (select 1 from backup_runs where organization_id = ${organizationId} and origin = 'scheduled'
                         and kind = 'restore_test' and scheduled_for = ${turn.date}::date
                         and error_code is distinct from 'SYSTEM_SLEPT') as tested`);
      if (state?.tested) return null;
      const lastPassedAt = state?.last_passed ? new Date(state.last_passed) : null;
      if (!restoreTestDue({ turnDate: turn.date, lastPassedAt, everyDays: settings.restoreTestEveryDays })) return null;
      const [source] = await tx.execute<{ id: string }>(sql`
        select id from backup_runs
          where organization_id = ${organizationId} and kind = 'backup' and status = 'completed' and file_removed_at is null
          order by finished_at desc limit 1`);
      if (!source) return null;
      const inserted = await insertBackupRun(tx, {
        organizationId,
        kind: 'restore_test',
        origin: 'scheduled',
        scheduledFor: turn.date,
        settingsVersionId: settings.id,
        sourceBackupId: source.id,
        now,
      });
      if ('conflict' in inserted) return null;
      await send(tx, { organizationId, runId: inserted.row.id });
      return { organizationId, runId: inserted.row.id, kind: 'restore_test' as const };
    });
  }
}

export async function startBackupWorkers(options: {
  boss: PgBoss;
  runner: BackupRunner;
  scheduler: BackupScheduler;
  logger: QueueLogger;
  /** Espressione cron del giro; null = spento (prove). */
  schedule?: string | null;
  clock?: { now(): Date };
}): Promise<void> {
  const { boss, runner, scheduler, logger } = options;
  const clock = options.clock ?? { now: () => new Date() };
  const cron = options.schedule === undefined ? BACKUP_SCHEDULE_CRON : options.schedule;
  await createBackupQueues(boss);
  await boss.work<unknown>(BACKUP_RUN_QUEUE, async (jobs) => {
    for (const job of jobs) {
      const parsed = backupJobSchema.safeParse(job.data);
      if (!parsed.success) {
        logger.warn(`Lavoro dei backup scartato: dati non validi (${job.id})`);
        continue;
      }
      try {
        await runner.run(parsed.data);
      } catch (error) {
        // Solo il tipo dell'errore. Nessun nuovo tentativo (retryLimit 0): la riga presa in carico scade con il lease.
        logger.warn(`Backup ${parsed.data.runId}: lavoro interrotto (${error instanceof Error ? error.name : 'errore'})`);
      }
    }
  });
  if (cron === null) {
    await boss.unschedule(BACKUP_SCHEDULE_QUEUE);
    return;
  }
  await boss.schedule(BACKUP_SCHEDULE_QUEUE, cron, null, { tz: FIC_SCHEDULE_TZ });
  await boss.work<unknown>(
    BACKUP_SCHEDULE_QUEUE,
    guardedHandler(logger, BACKUP_SCHEDULE_QUEUE, async () => {
      await scheduler.tick(clock.now());
    }),
  );
}
