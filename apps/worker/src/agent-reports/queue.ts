import {
  AGENT_REPORT_EXPIRY_QUEUE,
  AGENT_REPORT_EXPIRY_SCHEDULE,
  AGENT_REPORT_QUEUE,
  AGENT_REPORT_QUEUE_OPTIONS,
  agentReportJobSchema,
} from '@iconweave/contracts';
import { type AgentReportSend, sql } from '@iconweave/database';
import { fromDrizzle, type PgBoss } from 'pg-boss';
import { FIC_SCHEDULE_TZ } from '../fic/config.js';
import type { QueueLogger } from '../fic/queue.js';
import { guardedHandler } from '../safe-steps.js';
import type { AgentReportRunner } from './runner.js';

// Code dei rapporti degli agenti su pg-boss: il lavoro `agent-report` (accodato dall'API nella stessa transazione della
// richiesta del proprietario) SENZA ritentativi automatici (un nuovo tentativo sarebbe una seconda chiamata al
// modello), e il controllo periodico che chiude i rapporti rimasti a metà (lease scaduto, coda persa).

export async function createAgentReportQueues(boss: PgBoss): Promise<void> {
  for (const name of [AGENT_REPORT_QUEUE, AGENT_REPORT_EXPIRY_QUEUE]) {
    const existing = await boss.getQueue(name);
    if (!existing) await boss.createQueue(name, { ...AGENT_REPORT_QUEUE_OPTIONS });
    // Coda creata prima della puntata 65 con una scadenza più corta del lease di un modello locale: si allinea.
    else if (existing.expireInSeconds !== AGENT_REPORT_QUEUE_OPTIONS.expireInSeconds) {
      await boss.updateQueue(name, { expireInSeconds: AGENT_REPORT_QUEUE_OPTIONS.expireInSeconds });
    }
  }
}

/** Accodamento del lavoro `agent-report` nella transazione della riga del rapporto (rapporti pianificati). */
export const sendAgentReportInTransaction =
  (boss: PgBoss): AgentReportSend =>
  async (tx, job) => {
    await boss.send(AGENT_REPORT_QUEUE, job, { db: fromDrizzle(tx, sql) });
  };

export async function startAgentReportWorkers(options: {
  boss: PgBoss;
  runner: AgentReportRunner;
  logger: QueueLogger;
  /** Espressione cron del controllo periodico; null = spento (la presa in carico successiva chiude comunque). */
  expirySchedule?: string | null;
}): Promise<void> {
  const { boss, runner, logger } = options;
  const schedule = options.expirySchedule === undefined ? AGENT_REPORT_EXPIRY_SCHEDULE : options.expirySchedule;
  await createAgentReportQueues(boss);
  // Catene commerciali (puntata 82): il passo successivo si accoda nella transazione che completa il precedente.
  runner.attachSend(sendAgentReportInTransaction(boss));
  await boss.work<unknown>(AGENT_REPORT_QUEUE, async (jobs) => {
    for (const job of jobs) {
      const parsed = agentReportJobSchema.safeParse(job.data);
      if (!parsed.success) {
        logger.warn(`Lavoro del rapporto scartato: dati non validi (${job.id})`);
        continue;
      }
      try {
        await runner.run(parsed.data);
      } catch (error) {
        // Solo il tipo dell'errore: il testo potrebbe contenere dati. Nessun nuovo tentativo (retryLimit 0): un
        // rapporto preso in carico scade da sé con il lease.
        logger.warn(`Rapporto ${parsed.data.reportId}: lavoro interrotto (${error instanceof Error ? error.name : 'errore'})`);
      }
    }
  });
  if (schedule) {
    await boss.schedule(AGENT_REPORT_EXPIRY_QUEUE, schedule, null, { tz: FIC_SCHEDULE_TZ });
    await boss.work<unknown>(
      AGENT_REPORT_EXPIRY_QUEUE,
      guardedHandler(logger, AGENT_REPORT_EXPIRY_QUEUE, async () => {
        await runner.expire();
      }),
    );
  } else {
    await boss.unschedule(AGENT_REPORT_EXPIRY_QUEUE);
  }
}
