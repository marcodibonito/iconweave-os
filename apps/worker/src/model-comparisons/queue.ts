import {
  MODEL_COMPARISON_EXPIRY_QUEUE,
  MODEL_COMPARISON_EXPIRY_SCHEDULE,
  MODEL_COMPARISON_QUEUE,
  MODEL_COMPARISON_QUEUE_OPTIONS,
  modelComparisonJobSchema,
} from '@iconweave/contracts';
import { type ModelComparisonSend, sql } from '@iconweave/database';
import { fromDrizzle, type PgBoss } from 'pg-boss';
import { FIC_SCHEDULE_TZ } from '../fic/config.js';
import type { QueueLogger } from '../fic/queue.js';
import { guardedHandler } from '../safe-steps.js';
import type { ModelComparisonRunner } from './runner.js';

// Code del confronto tra modelli su pg-boss: il lavoro `model-comparison` (accodato dall'API alla creazione e dal
// worker dopo ogni riga, sempre nella transazione che lo rende necessario) SENZA ritentativi automatici (un nuovo
// tentativo sarebbe una seconda chiamata al modello), e il controllo periodico delle righe rimaste a metà.

export async function createModelComparisonQueues(boss: PgBoss): Promise<void> {
  for (const name of [MODEL_COMPARISON_QUEUE, MODEL_COMPARISON_EXPIRY_QUEUE]) {
    if (!(await boss.getQueue(name))) await boss.createQueue(name, { ...MODEL_COMPARISON_QUEUE_OPTIONS });
  }
}

/** Accodamento del lavoro `model-comparison` nella transazione indicata. */
export const sendModelComparisonInTransaction =
  (boss: PgBoss): ModelComparisonSend =>
  async (tx, job) => {
    await boss.send(MODEL_COMPARISON_QUEUE, job, { db: fromDrizzle(tx, sql) });
  };

export async function startModelComparisonWorkers(options: {
  boss: PgBoss;
  runner: ModelComparisonRunner;
  logger: QueueLogger;
  expirySchedule?: string | null;
}): Promise<void> {
  const { boss, runner, logger } = options;
  const schedule = options.expirySchedule === undefined ? MODEL_COMPARISON_EXPIRY_SCHEDULE : options.expirySchedule;
  await createModelComparisonQueues(boss);
  await boss.work<unknown>(MODEL_COMPARISON_QUEUE, async (jobs) => {
    for (const job of jobs) {
      const parsed = modelComparisonJobSchema.safeParse(job.data);
      if (!parsed.success) {
        logger.warn(`Lavoro del confronto scartato: dati non validi (${job.id})`);
        continue;
      }
      try {
        await runner.run(parsed.data);
      } catch (error) {
        // Nessun nuovo tentativo (retryLimit 0): una riga presa in carico scade con il lease, il controllo periodico
        // riprende il confronto dalla riga successiva.
        logger.warn(`Confronto ${parsed.data.comparisonId}: lavoro interrotto (${error instanceof Error ? error.name : 'errore'})`);
      }
    }
  });
  if (schedule) {
    await boss.schedule(MODEL_COMPARISON_EXPIRY_QUEUE, schedule, null, { tz: FIC_SCHEDULE_TZ });
    await boss.work<unknown>(
      MODEL_COMPARISON_EXPIRY_QUEUE,
      guardedHandler(logger, MODEL_COMPARISON_EXPIRY_QUEUE, async () => {
        await runner.expire();
      }),
    );
  } else {
    await boss.unschedule(MODEL_COMPARISON_EXPIRY_QUEUE);
  }
}
