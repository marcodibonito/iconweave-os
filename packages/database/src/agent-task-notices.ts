import {
  type AgentTaskNoticeFacts,
  HEARTBEAT_STOPPED_CODES,
  HEARTBEAT_STOPPED_NOTICE_MINUTES,
  heartbeatDueNow,
  heartbeatSkipStillValid,
  isHeartbeatInterval,
  type StoppedHeartbeatFact,
} from '@iconweave/core';
import { sql } from 'drizzle-orm';
import { pendingAgentTaskClosures } from './agent-task-closure.js';
import { latestHeartbeatMessages } from './agent-task-conversation.js';
import { readAgentTaskUpdateFailures } from './agent-task-failures.js';
import { readOpenAgentTaskQuestions } from './agent-task-questions.js';
import { lastAgentTaskUpdates, latestHeartbeatVersion } from './agent-tasks.js';
import type { Database } from './index.js';

// Ciò che nei compiti degli agenti aspetta il proprietario, per gli avvisi Telegram (puntata 92): poche letture aggregate,
// solo identificativi e istanti. Ogni fatto viene dalla sua regola unica: la chiusura da `agentTaskClosureState`, le
// domande da `openAgentTaskQuestions`, il battito dall'ultimo salto scritto dal giro del worker.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
type Executor = Pick<Transaction, 'select' | 'execute'>;

export async function readAgentTaskNotices(db: Executor, input: { organizationId: string; now: Date }): Promise<AgentTaskNoticeFacts> {
  const { organizationId, now } = input;
  const proposed = await db.execute<{ id: string }>(sql`
    select id from agent_tasks where organization_id = ${organizationId} and status = 'proposed' order by created_at, id`);
  const closures = await pendingAgentTaskClosures(db, organizationId);
  const questions = await readOpenAgentTaskQuestions(db, organizationId, { closurePendingTaskIds: new Set(closures.map((row) => row.taskId)) });
  return {
    proposedTaskIds: [...proposed].map((row) => row.id),
    closureReportIds: closures.map((row) => row.reportId),
    questionReportIds: questions.map((row) => row.roundReportId),
    stoppedHeartbeats: await readStoppedHeartbeats(db, { organizationId, now }),
  };
}

/**
 * Battiti fermi da almeno `HEARTBEAT_STOPPED_NOTICE_MINUTES` per un motivo che solo il proprietario può togliere, con il
 * battito acceso per l'azienda e per il compito. Il giro riscrive la riga del salto solo quando il motivo cambia e solo
 * se il compito è dovuto: una riga può quindi restare vecchia (aggiornamento chiesto a mano, intervallo allungato, battito
 * spento e riacceso). Per questo si conta solo un compito dovuto adesso (uno fermo per gli errori di fila lo è sempre, con la
 * stessa regola del giro) e solo se il motivo vale ancora, e il tempo parte dalla più recente tra la riga e
 * l'ultima versione del battito.
 */
export async function readStoppedHeartbeats(db: Executor, input: { organizationId: string; now: Date }): Promise<StoppedHeartbeatFact[]> {
  const { organizationId, now } = input;
  const heartbeat = await latestHeartbeatVersion(db, organizationId);
  const interval = heartbeat?.intervalCode ?? null;
  const limit = now.getTime() - HEARTBEAT_STOPPED_NOTICE_MINUTES * 60_000;
  if (!heartbeat?.enabled || interval === null || !isHeartbeatInterval(interval) || Date.parse(heartbeat.createdAt) > limit) return [];
  const rows = await db.execute<{ id: string; task_id: string; code: string; since: string }>(sql`
    select s.id, s.agent_task_id as task_id, s.skip_code as code, to_char(s.since at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as since
    from agent_task_heartbeat_skips s
    join agent_tasks t on t.organization_id = s.organization_id and t.id = s.agent_task_id
    where s.organization_id = ${organizationId} and s.since <= ${new Date(limit).toISOString()}::timestamptz
      and s.skip_code in (${sql.join(
        HEARTBEAT_STOPPED_CODES.map((code) => sql`${code}`),
        sql`, `,
      )})
      and t.heartbeat_enabled and t.status in ('open', 'in_progress')
    order by s.since, s.id`);
  if (rows.length === 0) return [];
  const taskIds = [...rows].map((row) => row.task_id);
  const lastRequested = await lastAgentTaskUpdates(db, organizationId, taskIds);
  const waiting = await latestHeartbeatMessages(db, organizationId, taskIds);
  const failures = await readAgentTaskUpdateFailures(db, organizationId, taskIds);
  return [...rows].flatMap((row) => {
    const count = failures.get(row.task_id)?.count ?? 0;
    const last = lastRequested.get(row.task_id);
    // Le domande senza risposta hanno il loro avviso: qui arrivano solo i motivi di `HEARTBEAT_STOPPED_CODES`.
    const due = heartbeatDueNow(now, last ? new Date(last.requestedAt) : null, interval, waiting.get(row.task_id) ?? null, count);
    return due && heartbeatSkipStillValid(row.code, { failures: count, waitsForAnswers: false }) ? [{ skipId: row.id, since: new Date(row.since) }] : [];
  });
}
