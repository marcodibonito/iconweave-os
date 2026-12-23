import { AGENT_REPORT_SCHEDULE_QUEUE, AGENT_REPORT_SCHEDULE_QUEUE_OPTIONS, AGENT_REPORT_SCHEDULE_TICK } from '@iconweave/contracts';
import { dueScheduleDate } from '@iconweave/core';
import {
  type AgentReportSend,
  type Database,
  enabledReportSchedules,
  reportScheduleOf,
  runScheduledReportTurn,
  type ScheduledTurnResult,
} from '@iconweave/database';
import type { PgBoss } from 'pg-boss';
import { FIC_SCHEDULE_TZ } from '../fic/config.js';
import type { QueueLogger } from '../fic/queue.js';
import type { PresenceGate } from '../system-presence.js';

// Giro della pianificazione dei rapporti degli agenti (coda `agent-report-schedule-tick`, ogni minuto, `stately`):
// legge le ultime versioni ACCESE di tutte le aziende, chiede alla regola pura `dueScheduleDate` se adesso un turno è
// dovuto e, per ognuno, `runScheduledReportTurn` crea il rapporto (riga, turno e lavoro `agent-report` nella stessa
// transazione, con la stessa funzione dei rapporti chiesti a mano) o segna il turno saltato con il motivo. Ripetibile:
// il registro dei turni e l'indice unico dei pianificati fanno sì che due giri (o due consegne dello stesso giro) creino
// al più un rapporto per compito e giorno. Nessuna chiamata di rete: il modello lo chiama il lavoro `agent-report`.
// Fuori dalla finestra del turno nulla si recupera. Log solo quando nasce un rapporto o cambia il motivo di un salto
// (niente righe a ogni minuto), con soli identificativi e codici.

export interface AgentReportSchedulerOptions {
  db: Database;
  send: AgentReportSend;
  logger: QueueLogger;
  /**
   * Presenza del computer (puntata 107): un turno parte solo col computer sveglio da abbastanza. Altrimenti nulla, nemmeno
   * un salto: il giro dopo (dentro la finestra del turno) riprova. Il rapporto chiesto a mano parte sempre.
   */
  presence?: PresenceGate;
}

export interface SchedulerTickResult {
  due: number;
  results: { organizationId: string; taskKey: string; scheduledFor: string; result: ScheduledTurnResult }[];
}

export class AgentReportScheduler {
  constructor(private readonly options: AgentReportSchedulerOptions) {}

  async tick(now: Date): Promise<SchedulerTickResult> {
    const { db, send, logger } = this.options;
    if (this.options.presence && !this.options.presence.awakeEnough()) return { due: 0, results: [] };
    const schedules = await enabledReportSchedules(db);
    const results: SchedulerTickResult['results'] = [];
    for (const schedule of schedules) {
      const scheduledFor = dueScheduleDate(now, reportScheduleOf(schedule));
      if (!scheduledFor) continue;
      let result: ScheduledTurnResult;
      try {
        result = await runScheduledReportTurn(db, send, { schedule, scheduledFor, now });
      } catch (error) {
        // Un'azienda non ferma le altre; il giro successivo riprova (tutto è ripetibile).
        logger.warn(
          `Rapporti pianificati: turno ${schedule.taskKey} del ${scheduledFor} non scritto (${error instanceof Error ? error.name : 'errore'})`,
        );
        continue;
      }
      results.push({ organizationId: schedule.organizationId, taskKey: schedule.taskKey, scheduledFor, result });
      if (result.status === 'created') {
        logger.log(`Rapporti pianificati: ${schedule.taskKey} del ${scheduledFor} accodato (rapporto ${result.reportId})`);
      } else if (result.status === 'skipped' && result.changed) {
        logger.log(`Rapporti pianificati: ${schedule.taskKey} del ${scheduledFor} saltato (${result.code})`);
      }
    }
    return { due: results.length, results };
  }
}

export async function createAgentReportScheduleQueue(boss: PgBoss): Promise<void> {
  if (!(await boss.getQueue(AGENT_REPORT_SCHEDULE_QUEUE))) {
    await boss.createQueue(AGENT_REPORT_SCHEDULE_QUEUE, { ...AGENT_REPORT_SCHEDULE_QUEUE_OPTIONS });
  }
}

/**
 * Pianifica e lavora il giro ogni minuto. Il giro gira sempre (anche senza nessuna pianificazione accesa costa una
 * lettura): accendere o spegnere è un dato nel database, non una configurazione del worker. `schedule: null` lo spegne.
 */
export async function startAgentReportScheduleWorkers(options: {
  boss: PgBoss;
  scheduler: AgentReportScheduler;
  logger: QueueLogger;
  schedule?: string | null;
  clock?: { now(): Date };
}): Promise<void> {
  const { boss, scheduler, logger } = options;
  const clock = options.clock ?? { now: () => new Date() };
  const cron = options.schedule === undefined ? AGENT_REPORT_SCHEDULE_TICK : options.schedule;
  await createAgentReportScheduleQueue(boss);
  if (cron === null) {
    await boss.unschedule(AGENT_REPORT_SCHEDULE_QUEUE);
    return;
  }
  await boss.schedule(AGENT_REPORT_SCHEDULE_QUEUE, cron, null, { tz: FIC_SCHEDULE_TZ });
  await boss.work<unknown>(AGENT_REPORT_SCHEDULE_QUEUE, async () => {
    try {
      await scheduler.tick(clock.now());
    } catch (error) {
      logger.warn(`Rapporti pianificati: giro interrotto (${error instanceof Error ? error.name : 'errore'})`);
    }
  });
}
