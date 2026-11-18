import {
  FIC_IMPORT_QUEUE,
  FIC_IMPORT_QUEUE_OPTIONS,
  FIC_IMPORT_SCHEDULE_QUEUE,
  FIC_QUEUED_EXPIRY_SECONDS,
  FIC_RUN_STALE_SECONDS,
  ficImportJobSchema,
} from '@iconweave/contracts';
import { type Database, enqueueImportRun, schema, sql } from '@iconweave/database';
import { fromDrizzle, type Job, type PgBoss } from 'pg-boss';
import { FIC_SCHEDULE_TZ } from './config.js';
import type { FicImporter } from './importer.js';
import { guardedHandler } from '../safe-steps.js';

// Code dell'importazione su pg-boss: il lavoro `{organizationId, runId}` (consegna almeno una volta: l'importatore è
// ripetibile) e la pianificazione giornaliera, che accoda un'importazione per ogni azienda che ne ha già chiesta una.

export interface QueueLogger {
  log(message: string): void;
  warn(message: string): void;
}

/** Crea le code se mancano (idempotente). */
export async function createFicQueues(boss: PgBoss): Promise<void> {
  for (const name of [FIC_IMPORT_QUEUE, FIC_IMPORT_SCHEDULE_QUEUE]) {
    if (!(await boss.getQueue(name))) await boss.createQueue(name, { ...FIC_IMPORT_QUEUE_OPTIONS });
  }
}

/** Accoda nella stessa transazione della riga del registro. */
export const sendInTransaction =
  (boss: PgBoss) =>
  async (tx: Parameters<Parameters<Database['transaction']>[0]>[0], job: { organizationId: string; runId: string }) => {
    await boss.send(FIC_IMPORT_QUEUE, job, { db: fromDrizzle(tx, sql) });
  };

/** Accoda le importazioni pianificate: una per azienda che ne ha già fatta almeno una, se non ne ha di attive. */
export async function enqueueScheduled(db: Database, boss: PgBoss, now: Date): Promise<number> {
  const organizations = await db.selectDistinct({ id: schema.importRuns.organizationId }).from(schema.importRuns);
  let enqueued = 0;
  for (const { id } of organizations) {
    const { alreadyActive } = await enqueueImportRun(
      db,
      {
        organizationId: id,
        source: 'fatture_in_cloud',
        trigger: 'schedule',
        requestedBy: null,
        now,
        staleSeconds: FIC_RUN_STALE_SECONDS,
        queuedExpirySeconds: FIC_QUEUED_EXPIRY_SECONDS,
      },
      sendInTransaction(boss),
    );
    if (!alreadyActive) enqueued++;
  }
  return enqueued;
}

export async function startFicWorkers(options: {
  boss: PgBoss;
  db: Database;
  importer: FicImporter;
  schedule: string | null;
  logger: QueueLogger;
  clock?: { now(): Date };
  /**
   * Dopo ogni importazione conclusa (per esempio la sincronizzazione del calendario, perché le rate creano scadenze).
   * Un suo errore non fa fallire l'importazione: resta un avviso nel log.
   */
  afterImport?: (organizationId: string) => Promise<void>;
}): Promise<void> {
  const { boss, db, importer, logger } = options;
  const clock = options.clock ?? { now: () => new Date() };
  await createFicQueues(boss);
  await boss.work<unknown>(
    FIC_IMPORT_QUEUE,
    guardedHandler(logger, FIC_IMPORT_QUEUE, async (jobs: Job<unknown>[]) => {
      for (const job of jobs) {
        const parsed = ficImportJobSchema.safeParse(job.data);
        // Lavoro malformato: non si ripete, si scarta (i dati del lavoro sono solo identificativi).
        if (!parsed.success) {
          logger.warn(`Lavoro di importazione scartato: dati non validi (${job.id})`);
          continue;
        }
        const row = await importer.run(parsed.data);
        logger.log(`Importazione ${parsed.data.runId}: ${row?.status ?? 'non trovata'}${row?.outcomeCode ? ` (${row.outcomeCode})` : ''}`);
        if (row?.status === 'completed' && options.afterImport) {
          await options.afterImport(row.organizationId).catch((error: unknown) => {
            logger.warn(`Dopo l'importazione ${parsed.data.runId}: passo successivo non riuscito (${error instanceof Error ? error.name : 'errore'})`);
          });
        }
      }
    }),
  );
  if (options.schedule) {
    await boss.schedule(FIC_IMPORT_SCHEDULE_QUEUE, options.schedule, null, { tz: FIC_SCHEDULE_TZ });
    await boss.work<unknown>(
      FIC_IMPORT_SCHEDULE_QUEUE,
      guardedHandler(logger, FIC_IMPORT_SCHEDULE_QUEUE, async () => {
        await importer.closeAbandoned(null);
        const count = await enqueueScheduled(db, boss, clock.now());
        logger.log(`Pianificazione giornaliera: ${count} importazioni accodate`);
      }),
    );
    logger.log(`Importazione pianificata: ${options.schedule} (${FIC_SCHEDULE_TZ})`);
  } else {
    await boss.unschedule(FIC_IMPORT_SCHEDULE_QUEUE);
    logger.log('Importazione pianificata spenta (FIC_IMPORT_SCHEDULE=off)');
  }
}
