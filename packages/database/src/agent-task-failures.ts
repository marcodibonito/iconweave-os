import { agentTaskUpdateOutcomeEffect, HEARTBEAT_FAILURES_READ_MAX, NEUTRAL_AGENT_TASK_UPDATE_OUTCOMES } from '@iconweave/contracts';
import { heartbeatFailuresInARow, type HeartbeatUpdateEffect } from '@iconweave/core';
import { sql } from 'drizzle-orm';
import type { Database } from './index.js';

// Errori di fila degli aggiornamenti di un compito (puntata 96), calcolati alla lettura e mai salvati. Quali aggiornamenti
// contano lo dice ogni volta la sola regola pura di core (`heartbeatFailuresInARow`) con la classificazione dei contratti;
// qui si raccolgono i fatti, pochi per compito. Il giro del battito, il controllo sotto il lock della richiesta, l'avviso
// Telegram e le pagine passano tutti da qui, quindi dicono lo stesso numero per costruzione.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
type Executor = Pick<Transaction, 'execute'>;

export interface AgentTaskUpdateFailuresRow {
  /** Errori di fila, al massimo `HEARTBEAT_FAILURES_READ_MAX`. */
  count: number;
  lastOutcomeCode: string | null;
  lastReportId: string;
  lastAt: Date;
}

/**
 * Errori di fila per compito (solo i compiti che ne hanno). Contano gli aggiornamenti chiesti dopo la più recente di:
 * ultima modifica o cambio di stato del compito (`agent_tasks.updated_at`, che solo il proprietario sposta: un
 * aggiornamento dell'agente non tocca la riga), ultimo messaggio del proprietario, ultima assegnazione del modello
 * all'agente di adesso, ultima modifica di una delle voci assegnate nel catalogo, ultima forzatura dell'agente, ultima
 * versione del battito. I codici neutri si tolgono già nella lettura, così non nascondono gli errori che hanno intorno.
 */
export async function readAgentTaskUpdateFailures(
  db: Executor,
  organizationId: string,
  taskIds: readonly string[],
): Promise<Map<string, AgentTaskUpdateFailuresRow>> {
  if (taskIds.length === 0) return new Map();
  const ids = sql.join(
    taskIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
  const neutral = sql.join(
    NEUTRAL_AGENT_TASK_UPDATE_OUTCOMES.map((code) => sql`${code}`),
    sql`, `,
  );
  const iso = (column: string) => sql`to_char(${sql.raw(column)} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
  const rows = await db.execute<{
    task_id: string;
    reset_at: string;
    id: string;
    status: string;
    outcome_code: string | null;
    requested_at: string;
    finished_at: string;
  }>(sql`
    select t.id as task_id, ${iso('reset.at')} as reset_at, u.id, u.status, u.outcome_code,
      ${iso('u.requested_at')} as requested_at, ${iso('u.finished_at')} as finished_at
    from agent_tasks t
    left join agents a on a.organization_id = t.organization_id and a.key = t.agent_key
    left join lateral (
      select s.created_at, s.primary_entry_id, s.fallback_entry_id from model_assignments s
      where s.organization_id = t.organization_id and s.agent_id = a.id
      order by s.version desc limit 1
    ) m on true
    cross join lateral (
      select greatest(
        t.updated_at,
        m.created_at,
        (select max(n.created_at) from agent_task_notes n where n.organization_id = t.organization_id and n.agent_task_id = t.id),
        (select max(e.updated_at) from model_catalog_entries e
          where e.organization_id = t.organization_id and e.id in (m.primary_entry_id, m.fallback_entry_id)),
        (select max(o.created_at) from model_data_class_overrides o where o.organization_id = t.organization_id and o.agent_id = a.id),
        (select v.created_at from agent_task_heartbeat_versions v where v.organization_id = t.organization_id order by v.version desc limit 1)
      ) as at
    ) reset
    cross join lateral (
      select r.id, r.status, r.outcome_code, r.requested_at, r.finished_at from agent_reports r
      where r.organization_id = t.organization_id and r.agent_task_id = t.id and r.status in ('completed', 'failed', 'denied')
        and r.requested_at > reset.at
        and (r.status = 'completed' or r.outcome_code is null or r.outcome_code not in (${neutral}))
      order by r.requested_at desc, r.id desc
      limit ${HEARTBEAT_FAILURES_READ_MAX}
    ) u
    where t.organization_id = ${organizationId} and t.id in (${ids})
    order by t.id, u.requested_at desc, u.id desc`);
  interface Update {
    effect: HeartbeatUpdateEffect;
    requestedAt: Date;
    id: string;
    outcomeCode: string | null;
    finishedAt: Date;
  }
  const byTask = new Map<string, { resetAt: Date; updates: Update[] }>();
  for (const row of rows) {
    const facts = byTask.get(row.task_id) ?? { resetAt: new Date(row.reset_at), updates: [] };
    facts.updates.push({
      effect: row.status === 'completed' ? 'completed' : agentTaskUpdateOutcomeEffect(row.outcome_code),
      requestedAt: new Date(row.requested_at),
      id: row.id,
      outcomeCode: row.outcome_code,
      finishedAt: new Date(row.finished_at),
    });
    byTask.set(row.task_id, facts);
  }
  const result = new Map<string, AgentTaskUpdateFailuresRow>();
  for (const [taskId, { resetAt, updates }] of byTask) {
    const failures = heartbeatFailuresInARow(updates, resetAt);
    const last = failures[0];
    if (last) result.set(taskId, { count: failures.length, lastOutcomeCode: last.outcomeCode, lastReportId: last.id, lastAt: last.finishedAt });
  }
  return result;
}
