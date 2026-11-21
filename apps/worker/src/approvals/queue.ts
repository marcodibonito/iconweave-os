import {
  APPROVAL_EXECUTION_QUEUE,
  APPROVAL_EXPIRY_QUEUE,
  APPROVAL_EXPIRY_SCHEDULE,
  APPROVAL_QUEUE_OPTIONS,
  approvalExecutionJobSchema,
} from '@iconweave/contracts';
import type { Job, PgBoss } from 'pg-boss';
import { FIC_SCHEDULE_TZ } from '../fic/config.js';
import type { QueueLogger } from '../fic/queue.js';
import { guardedHandler } from '../safe-steps.js';
import { type ApprovalExecutor, describeOutcome } from './executor.js';

// Code del motore delle approvazioni su pg-boss: l'esecuzione dell'azione approvata (accodata dall'API nella stessa
// transazione dell'approvazione) e la pianificazione periodica che segna scaduti i consensi oltre il termine e
// presenta al proprietario le richieste in coda per il tetto giornaliero (regola 6), fino al tetto del giorno.

export async function createApprovalQueues(boss: PgBoss): Promise<void> {
  for (const name of [APPROVAL_EXECUTION_QUEUE, APPROVAL_EXPIRY_QUEUE]) {
    if (!(await boss.getQueue(name))) await boss.createQueue(name, { ...APPROVAL_QUEUE_OPTIONS });
  }
}

export async function startApprovalWorkers(options: {
  boss: PgBoss;
  executor: ApprovalExecutor;
  logger: QueueLogger;
  /**
   * Espressione cron della scadenza dei consensi e della presentazione dalla coda; null = spenta (la sicurezza non
   * dipende da lei: decide il Governor; senza, le richieste in coda restano in coda finché il proprietario non le guarda).
   */
  expirySchedule?: string | null;
  clock?: { now(): Date };
}): Promise<void> {
  const { boss, executor, logger } = options;
  const clock = options.clock ?? { now: () => new Date() };
  const schedule = options.expirySchedule === undefined ? APPROVAL_EXPIRY_SCHEDULE : options.expirySchedule;
  await createApprovalQueues(boss);
  await boss.work<unknown>(
    APPROVAL_EXECUTION_QUEUE,
    guardedHandler(logger, APPROVAL_EXECUTION_QUEUE, async (jobs: Job<unknown>[]) => {
      for (const job of jobs) {
        const parsed = approvalExecutionJobSchema.safeParse(job.data);
        if (!parsed.success) {
          logger.warn(`Lavoro di esecuzione approvata scartato: dati non validi (${job.id})`);
          continue;
        }
        // Un errore (database, audit) fa ripetere il lavoro a pg-boss: la ripetizione è sicura (ledger e consenso).
        describeOutcome(parsed.data, await executor.run(parsed.data), logger);
      }
    }),
  );
  if (schedule) {
    await boss.schedule(APPROVAL_EXPIRY_QUEUE, schedule, null, { tz: FIC_SCHEDULE_TZ });
    await boss.work<unknown>(
      APPROVAL_EXPIRY_QUEUE,
      guardedHandler(logger, APPROVAL_EXPIRY_QUEUE, async () => {
        const now = clock.now();
        const expired = await executor.expire(now);
        if (expired.length > 0) logger.log(`Consensi scaduti: ${expired.length}`);
        const presented = await executor.present(now);
        if (presented.length > 0) logger.log(`Richieste di consenso presentate dalla coda: ${presented.length}`);
      }),
    );
  } else {
    await boss.unschedule(APPROVAL_EXPIRY_QUEUE);
  }
}
