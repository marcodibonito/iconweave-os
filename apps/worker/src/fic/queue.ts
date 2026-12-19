import { FIC_IMPORT_QUEUE, FIC_IMPORT_QUEUE_OPTIONS, ficImportJobSchema } from '@iconweave/contracts';
import { type Database, sql } from '@iconweave/database';
import { fromDrizzle, type Job, type PgBoss } from 'pg-boss';
import type { FicImporter } from './importer.js';
import { guardedHandler } from '../safe-steps.js';

// Coda dell'importazione su pg-boss: il lavoro `{organizationId, runId}` (consegna almeno una volta: l'importatore è
// ripetibile). Le importazioni pianificate le accoda il giro di `scheduled-reads`.

export interface QueueLogger {
  log(message: string): void;
  warn(message: string): void;
}

/** Crea la coda se manca (idempotente). */
export async function createFicQueues(boss: PgBoss): Promise<void> {
  if (!(await boss.getQueue(FIC_IMPORT_QUEUE))) await boss.createQueue(FIC_IMPORT_QUEUE, { ...FIC_IMPORT_QUEUE_OPTIONS });
}

/** Accoda nella stessa transazione della riga del registro. */
export const sendInTransaction =
  (boss: PgBoss) =>
  async (tx: Parameters<Parameters<Database['transaction']>[0]>[0], job: { organizationId: string; runId: string }) => {
    await boss.send(FIC_IMPORT_QUEUE, job, { db: fromDrizzle(tx, sql) });
  };

export async function startFicWorkers(options: {
  boss: PgBoss;
  importer: FicImporter;
  logger: QueueLogger;
  /**
   * Dopo ogni importazione conclusa (per esempio la sincronizzazione del calendario, perché le rate creano scadenze).
   * Un suo errore non fa fallire l'importazione: resta un avviso nel log.
   */
  afterImport?: (organizationId: string) => Promise<void>;
}): Promise<void> {
  const { boss, importer, logger } = options;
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
}
