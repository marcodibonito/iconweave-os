import { AGENT_TASK_HEARTBEAT_QUEUE, AGENT_TASK_HEARTBEAT_QUEUE_OPTIONS, AGENT_TASK_HEARTBEAT_SCHEDULE } from '@iconweave/contracts';
import { type AgentReportSend, type Database, type HeartbeatTickResult, runAgentTaskHeartbeatTick } from '@iconweave/database';
import type { PgBoss } from 'pg-boss';
import { FIC_SCHEDULE_TZ } from '../fic/config.js';
import type { QueueLogger } from '../fic/queue.js';
import type { PresenceGate } from '../system-presence.js';

// Giro del battito dei compiti (coda `agent-task-heartbeat-tick`, ogni minuto, `stately`, nessun ritentativo): per le
// aziende con il battito acceso chiede un aggiornamento all'agente responsabile dei compiti aperti o in corso col
// battito acceso, quando l'intervallo è passato dall'ultima richiesta (`runAgentTaskHeartbeatTick` di database), oppure
// segna il salto col motivo. La richiesta crea riga e lavoro `agent-report` nella stessa transazione, come a mano; il
// modello lo chiama poi il lavoro `agent-report`. Ripetibile: due giri in corsa creano al più un aggiornamento per
// compito. Log solo quando nasce un aggiornamento o cambia il motivo di un salto, con soli identificativi e codici.

export interface AgentTaskHeartbeatOptions {
  db: Database;
  send: AgentReportSend;
  logger: QueueLogger;
  /**
   * Presenza del computer (puntata 107): il giro chiede aggiornamenti solo col computer sveglio da abbastanza. Altrimenti
   * non fa nulla, nemmeno un salto: il giro dopo riprova. L'aggiornamento chiesto a mano parte sempre.
   */
  presence?: PresenceGate;
}

export class AgentTaskHeartbeat {
  constructor(private readonly options: AgentTaskHeartbeatOptions) {}

  async tick(now: Date): Promise<HeartbeatTickResult> {
    const { db, send, logger } = this.options;
    if (this.options.presence && !this.options.presence.awakeEnough()) return { organizations: 0, results: [] };
    const result = await runAgentTaskHeartbeatTick(db, send, {
      now,
      // Un'azienda non ferma le altre; il giro successivo riprova (tutto è ripetibile).
      onError: (organizationId, error) =>
        logger.warn(`Battito dei compiti: giro dell'azienda ${organizationId} interrotto (${error instanceof Error ? error.name : 'errore'})`),
    });
    for (const row of result.results) {
      if (row.result.status === 'created') {
        logger.log(`Battito dei compiti: aggiornamento del compito ${row.taskId} accodato (rapporto ${row.result.reportId})`);
      } else if (row.result.status === 'skipped' && row.result.changed) {
        logger.log(`Battito dei compiti: compito ${row.taskId} saltato (${row.result.code})`);
      }
    }
    return result;
  }
}

export async function createAgentTaskHeartbeatQueue(boss: PgBoss): Promise<void> {
  if (!(await boss.getQueue(AGENT_TASK_HEARTBEAT_QUEUE))) {
    await boss.createQueue(AGENT_TASK_HEARTBEAT_QUEUE, { ...AGENT_TASK_HEARTBEAT_QUEUE_OPTIONS });
  }
}

/**
 * Pianifica e lavora il giro ogni minuto. Gira sempre (senza battito acceso costa una lettura): accendere o spegnere è
 * un dato nel database deciso dal proprietario. `schedule: null` lo spegne.
 */
export async function startAgentTaskHeartbeatWorkers(options: {
  boss: PgBoss;
  heartbeat: AgentTaskHeartbeat;
  logger: QueueLogger;
  schedule?: string | null;
  clock?: { now(): Date };
}): Promise<void> {
  const { boss, heartbeat, logger } = options;
  const clock = options.clock ?? { now: () => new Date() };
  const cron = options.schedule === undefined ? AGENT_TASK_HEARTBEAT_SCHEDULE : options.schedule;
  await createAgentTaskHeartbeatQueue(boss);
  if (cron === null) {
    await boss.unschedule(AGENT_TASK_HEARTBEAT_QUEUE);
    return;
  }
  await boss.schedule(AGENT_TASK_HEARTBEAT_QUEUE, cron, null, { tz: FIC_SCHEDULE_TZ });
  await boss.work<unknown>(AGENT_TASK_HEARTBEAT_QUEUE, async () => {
    try {
      await heartbeat.tick(clock.now());
    } catch (error) {
      logger.warn(`Battito dei compiti: giro interrotto (${error instanceof Error ? error.name : 'errore'})`);
    }
  });
}
