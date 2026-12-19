import { MAIL_IMPORT_QUEUE, MAIL_IMPORT_QUEUE_OPTIONS, mailImportJobSchema } from '@iconweave/contracts';
import { type Database, sql } from '@iconweave/database';
import { fromDrizzle, type Job, type PgBoss } from 'pg-boss';
import type { QueueLogger } from '../fic/queue.js';
import type { MailImporter } from './importer.js';
import { guardedHandler } from '../safe-steps.js';

// Coda della lettura della posta su pg-boss: il lavoro `{organizationId, runId}` (consegna almeno una volta: la lettura è
// ripetibile). Le letture pianificate, una per scopo (lead e F24), le accoda il giro di `scheduled-reads`.

export async function createMailQueues(boss: PgBoss): Promise<void> {
  if (!(await boss.getQueue(MAIL_IMPORT_QUEUE))) await boss.createQueue(MAIL_IMPORT_QUEUE, { ...MAIL_IMPORT_QUEUE_OPTIONS });
}

/** Accoda nella stessa transazione della riga del registro. */
export const sendMailInTransaction =
  (boss: PgBoss) =>
  async (tx: Parameters<Parameters<Database['transaction']>[0]>[0], job: { organizationId: string; runId: string }) => {
    await boss.send(MAIL_IMPORT_QUEUE, job, { db: fromDrizzle(tx, sql) });
  };

export async function startMailWorkers(options: {
  boss: PgBoss;
  importer: MailImporter;
  logger: QueueLogger;
}): Promise<void> {
  const { boss, importer, logger } = options;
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
}
