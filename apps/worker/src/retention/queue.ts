import {
  RETENTION_RUN_QUEUE,
  RETENTION_RUN_QUEUE_OPTIONS,
  RETENTION_TICK_CRON,
  RETENTION_TICK_QUEUE,
  RETENTION_TICK_QUEUE_OPTIONS,
  retentionJobSchema,
  type RetentionJob,
} from '@iconweave/contracts';
import { retentionDueDate } from '@iconweave/core';
import { insertRetentionRun, listRetentionOrganizations, sql, type Database } from '@iconweave/database';
import { fromDrizzle, type PgBoss } from 'pg-boss';
import { FIC_SCHEDULE_TZ } from '../fic/config.js';
import type { QueueLogger } from '../fic/queue.js';
import { guardedHandler } from '../safe-steps.js';
import type { PresenceGate } from '../system-presence.js';
import type { RetentionRunner } from './runner.js';

// Code della conservazione su pg-boss: il lavoro `retention-run` (accodato dall'API o dal giro nella stessa transazione
// della riga) SENZA ritentativi automatici, e il giro orario `retention-tick` (al minuto 30, fuso di Roma, `stately`) che
// chiude le pulizie rimaste a metà e, dalle 03:30, accoda la pulizia del giorno: una per il sistema (istanze del worker,
// regola tecnica fissa) e una per ogni azienda che ha scelto i giorni da tenere. Mai un recupero dei giorni persi;
// un'azienda senza impostazioni non ha pulizie.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
export type RetentionSend = (tx: Transaction, job: RetentionJob) => Promise<void>;

export const sendRetentionInTransaction =
  (boss: PgBoss): RetentionSend =>
  async (tx, job) => {
    await boss.send(RETENTION_RUN_QUEUE, job, { db: fromDrizzle(tx, sql) });
  };

export async function createRetentionQueues(boss: PgBoss): Promise<void> {
  if (!(await boss.getQueue(RETENTION_RUN_QUEUE))) await boss.createQueue(RETENTION_RUN_QUEUE, { ...RETENTION_RUN_QUEUE_OPTIONS });
  if (!(await boss.getQueue(RETENTION_TICK_QUEUE))) await boss.createQueue(RETENTION_TICK_QUEUE, { ...RETENTION_TICK_QUEUE_OPTIONS });
}

export interface RetentionTickResult {
  /** Giorno di Roma del turno, null prima delle 03:30. */
  day: string | null;
  queued: Array<{ organizationId: string | null; runId: string }>;
  expired: { leaseExpired: number; queueExpired: number };
}

export class RetentionScheduler {
  constructor(
    private readonly options: {
      db: Database;
      runner: Pick<RetentionRunner, 'expire'>;
      send: RetentionSend;
      logger: QueueLogger;
      /** Presenza del computer (puntata 107): la pulizia pianificata parte solo col computer sveglio da abbastanza. */
      presence?: PresenceGate;
    },
  ) {}

  async tick(now: Date): Promise<RetentionTickResult> {
    const { db, logger } = this.options;
    const expired = await this.options.runner.expire();
    if (expired.leaseExpired + expired.queueExpired > 0) {
      logger.warn(`Conservazione: pulizie rimaste a metà chiuse (lease ${expired.leaseExpired}, coda ${expired.queueExpired})`);
    }
    const day = retentionDueDate(now);
    const queued: RetentionTickResult['queued'] = [];
    if (day === null) return { day, queued, expired };
    if (this.options.presence && !this.options.presence.awakeEnough()) return { day, queued, expired };
    const targets: Array<{ organizationId: string | null; settingsVersionId: string | null }> = [
      { organizationId: null, settingsVersionId: null },
      ...(await listRetentionOrganizations(db)),
    ];
    for (const target of targets) {
      try {
        const runId = await this.enqueue(target, day, now);
        if (runId) {
          queued.push({ organizationId: target.organizationId, runId });
          logger.log(`Conservazione: pulizia ${target.organizationId === null ? 'di sistema' : 'dell’azienda'} ${runId} accodata`);
        }
      } catch (error) {
        // un'azienda non ferma le altre; il giro successivo riprova (l'indice unico tiene una pulizia al giorno)
        logger.warn(`Conservazione: giro interrotto per ${target.organizationId ?? 'il sistema'} (${error instanceof Error ? error.name : 'errore'})`);
      }
    }
    return { day, queued, expired };
  }

  private async enqueue(target: { organizationId: string | null; settingsVersionId: string | null }, day: string, now: Date): Promise<string | null> {
    return this.options.db.transaction(async (tx) => {
      const inserted = await insertRetentionRun(tx, {
        organizationId: target.organizationId,
        origin: 'scheduled',
        scheduledFor: day,
        settingsVersionId: target.settingsVersionId,
        now,
      });
      // già fatta oggi, o un'altra in coda o in corso: niente
      if ('conflict' in inserted) return null;
      await this.options.send(tx, { runId: inserted.row.id });
      return inserted.row.id;
    });
  }
}

export async function startRetentionWorkers(options: {
  boss: PgBoss;
  runner: RetentionRunner;
  scheduler: RetentionScheduler;
  logger: QueueLogger;
  /** Espressione cron del giro; null = spento (prove). */
  schedule?: string | null;
  clock?: { now(): Date };
}): Promise<void> {
  const { boss, runner, scheduler, logger } = options;
  const clock = options.clock ?? { now: () => new Date() };
  const cron = options.schedule === undefined ? RETENTION_TICK_CRON : options.schedule;
  await createRetentionQueues(boss);
  await boss.work<unknown>(RETENTION_RUN_QUEUE, async (jobs) => {
    for (const job of jobs) {
      const parsed = retentionJobSchema.safeParse(job.data);
      if (!parsed.success) {
        logger.warn(`Lavoro della conservazione scartato: dati non validi (${job.id})`);
        continue;
      }
      try {
        await runner.run(parsed.data);
      } catch (error) {
        // Nessun nuovo tentativo (retryLimit 0): la riga presa in carico scade con il lease.
        logger.warn(`Conservazione ${parsed.data.runId}: lavoro interrotto (${error instanceof Error ? error.name : 'errore'})`);
      }
    }
  });
  if (cron === null) {
    await boss.unschedule(RETENTION_TICK_QUEUE);
    return;
  }
  await boss.schedule(RETENTION_TICK_QUEUE, cron, null, { tz: FIC_SCHEDULE_TZ });
  await boss.work<unknown>(
    RETENTION_TICK_QUEUE,
    guardedHandler(logger, RETENTION_TICK_QUEUE, async () => {
      await scheduler.tick(clock.now());
    }),
  );
}
