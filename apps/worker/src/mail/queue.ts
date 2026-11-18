import {
  MAIL_IMPORT_QUEUE,
  MAIL_IMPORT_QUEUE_OPTIONS,
  MAIL_IMPORT_SCHEDULE_QUEUE,
  MAIL_PURPOSES,
  MAIL_QUEUED_EXPIRY_SECONDS,
  MAIL_RUN_STALE_SECONDS,
  mailImportJobSchema,
} from '@iconweave/contracts';
import { type Database, enqueueMailRun, schema, sql } from '@iconweave/database';
import { fromDrizzle, type Job, type PgBoss } from 'pg-boss';
import { FIC_SCHEDULE_TZ } from '../fic/config.js';
import type { QueueLogger } from '../fic/queue.js';
import type { MailImporter } from './importer.js';
import { guardedHandler } from '../safe-steps.js';

// Code della lettura della posta su pg-boss: il lavoro `{organizationId, runId}` (consegna almeno una volta: la lettura
// è ripetibile) e la pianificazione giornaliera, che accoda le due letture (lead e F24) per ogni azienda che ne ha già
// chiesta almeno una. Ogni lettura è un'esecuzione a sé: una negata non ferma l'altra.

export async function createMailQueues(boss: PgBoss): Promise<void> {
  for (const name of [MAIL_IMPORT_QUEUE, MAIL_IMPORT_SCHEDULE_QUEUE]) {
    if (!(await boss.getQueue(name))) await boss.createQueue(name, { ...MAIL_IMPORT_QUEUE_OPTIONS });
  }
}

/** Accoda nella stessa transazione della riga del registro. */
export const sendMailInTransaction =
  (boss: PgBoss) =>
  async (tx: Parameters<Parameters<Database['transaction']>[0]>[0], job: { organizationId: string; runId: string }) => {
    await boss.send(MAIL_IMPORT_QUEUE, job, { db: fromDrizzle(tx, sql) });
  };

/** Accoda le letture pianificate: per ogni azienda che ne ha già fatta una, i due scopi, se non ce n'è una attiva. */
export async function enqueueScheduledMail(db: Database, boss: PgBoss, now: Date): Promise<number> {
  const organizations = await db.selectDistinct({ id: schema.mailRuns.organizationId }).from(schema.mailRuns);
  let enqueued = 0;
  for (const { id } of organizations) {
    for (const purpose of MAIL_PURPOSES) {
      const { alreadyActive } = await enqueueMailRun(
        db,
        {
          organizationId: id,
          purpose,
          trigger: 'schedule',
          requestedBy: null,
          now,
          staleSeconds: MAIL_RUN_STALE_SECONDS,
          queuedExpirySeconds: MAIL_QUEUED_EXPIRY_SECONDS,
        },
        sendMailInTransaction(boss),
      );
      if (!alreadyActive) enqueued++;
    }
  }
  return enqueued;
}

export async function startMailWorkers(options: {
  boss: PgBoss;
  db: Database;
  importer: MailImporter;
  schedule: string | null;
  logger: QueueLogger;
  clock?: { now(): Date };
}): Promise<void> {
  const { boss, db, importer, logger } = options;
  const clock = options.clock ?? { now: () => new Date() };
  await createMailQueues(boss);
  await boss.work<unknown>(
    MAIL_IMPORT_QUEUE,
    guardedHandler(logger, MAIL_IMPORT_QUEUE, async (jobs: Job<unknown>[]) => {
      for (const job of jobs) {
        const parsed = mailImportJobSchema.safeParse(job.data);
        if (!parsed.success) {
          logger.warn(`Lavoro di lettura della posta scartato: dati non validi (${job.id})`);
          continue;
        }
        const row = await importer.run(parsed.data);
        // Solo identificativo, scopo e stato: mai indirizzi, oggetti o credenziali.
        logger.log(
          `Lettura della posta ${parsed.data.runId} (${row?.purpose ?? '?'}): ${row?.status ?? 'non trovata'}${row?.outcomeCode ? ` (${row.outcomeCode})` : ''}`,
        );
      }
    }),
  );
  if (options.schedule) {
    await boss.schedule(MAIL_IMPORT_SCHEDULE_QUEUE, options.schedule, null, { tz: FIC_SCHEDULE_TZ });
    await boss.work<unknown>(
      MAIL_IMPORT_SCHEDULE_QUEUE,
      guardedHandler(logger, MAIL_IMPORT_SCHEDULE_QUEUE, async () => {
        await importer.closeAbandoned(null);
        const count = await enqueueScheduledMail(db, boss, clock.now());
        logger.log(`Pianificazione giornaliera della posta: ${count} letture accodate`);
      }),
    );
    logger.log(`Lettura della posta pianificata: ${options.schedule} (${FIC_SCHEDULE_TZ})`);
  } else {
    await boss.unschedule(MAIL_IMPORT_SCHEDULE_QUEUE);
    logger.log('Lettura della posta pianificata spenta (MAIL_IMPORT_SCHEDULE=off)');
  }
}
