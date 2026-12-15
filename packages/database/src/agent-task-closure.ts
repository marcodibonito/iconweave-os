import {
  agentTaskClosureRefs,
  type AgentTaskClosureResponse,
  agentTaskUpdateStoredOutputSchema,
  type AgentTaskUpdateWarning,
  parseAgentTaskUpdateChecks,
} from '@iconweave/contracts';
import {
  agentTaskClosureState,
  type AgentTaskClosureState,
  type AgentTaskStatus,
  CLOSURE_PENDING_TASK_STATUSES,
  isAgentTaskTransitionAllowed,
} from '@iconweave/core';
import { and, eq, sql } from 'drizzle-orm';
import { agentReports } from './generated/schema.js';
import type { Database } from './index.js';

// Chiusura proposta dall'agente (migrazione 0074, puntata 91), in lettura. La proposta è la risposta dell'aggiornamento
// (`output.closure`); il suo stato si calcola qui ogni volta con la sola regola pura di core (`agentTaskClosureState`) sui
// fatti raccolti da una lettura, e non si salva mai. Scheda, elenco, riepilogo, battito e pagina «Squadra» passano tutti da
// `readAgentTaskClosures`, quindi dicono lo stesso numero per costruzione. Le due decisioni del proprietario
// (`acceptAgentTaskClosure`, `declineAgentTaskClosure`) stanno in `agent-tasks.ts`, con le altre scritture dei compiti:
// nessun agente ne ha una strada (regole 9 e 11).

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
type Executor = Pick<Transaction, 'select' | 'execute'>;

const openList = sql.join(
  CLOSURE_PENDING_TASK_STATUSES.map((status) => sql`${status}`),
  sql`, `,
);

export interface AgentTaskClosureRow {
  taskId: string;
  agentKey: string;
  reportId: string;
  state: AgentTaskClosureState;
  taskStatus: AgentTaskStatus;
  decidedAt: string | null;
  declineReason: string | null;
}

/**
 * La proposta di chiusura più recente per compito, col suo stato. Con `taskIds` quei compiti in qualunque stato; senza,
 * tutti i compiti dell'azienda su cui una proposta può ancora aspettare (aperti, in corso, bloccati).
 */
export async function readAgentTaskClosures(
  db: Pick<Executor, 'execute'>,
  organizationId: string,
  taskIds?: readonly string[],
): Promise<Map<string, AgentTaskClosureRow>> {
  if (taskIds && taskIds.length === 0) return new Map();
  const scope = taskIds
    ? sql`t.id in (${sql.join(
        taskIds.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})`
    : sql`t.status in (${openList})`;
  const rows = await db.execute<{
    task_id: string;
    agent_key: string;
    status: string;
    version: number;
    updated_at: string;
    report_id: string;
    requested_at: string;
    read_version: string | null;
    newer: boolean;
    accepted_at: string | null;
    declined_at: string | null;
    decline_reason: string | null;
    note_at: string | null;
  }>(sql`
    select t.id as task_id, t.agent_key, t.status, t.version, t.updated_at::text as updated_at,
      p.id as report_id, p.requested_at::text as requested_at, p.read_version,
      exists (
        select 1 from agent_reports n
        where n.organization_id = t.organization_id and n.agent_task_id = t.id and n.status = 'completed'
          and (n.finished_at, n.id) > (p.finished_at, p.id)) as newer,
      a.created_at::text as accepted_at, d.created_at::text as declined_at, d.body as decline_reason,
      (select max(n.created_at)::text from agent_task_notes n
        where n.organization_id = t.organization_id and n.agent_task_id = t.id) as note_at
    from agent_tasks t
    join lateral (
      select r.id, r.requested_at, r.finished_at, r.input #>> '{task,version}' as read_version
      from agent_reports r
      where r.organization_id = t.organization_id and r.agent_task_id = t.id and r.status = 'completed'
        and (r.output_checks ->> 'passed') = 'true' and jsonb_typeof(r.output -> 'closure') = 'object'
      order by r.finished_at desc, r.id desc limit 1
    ) p on true
    left join agent_task_transitions a on a.organization_id = t.organization_id and a.agent_task_id = t.id and a.closure_report_id = p.id
    left join agent_task_notes d on d.organization_id = t.organization_id and d.agent_task_id = t.id and d.reply_to_report_id = p.id and d.declines_closure
    where t.organization_id = ${organizationId} and ${scope}`);
  const result = new Map<string, AgentTaskClosureRow>();
  for (const row of rows) {
    const taskStatus = row.status as AgentTaskStatus;
    const readVersion = row.read_version === null ? Number.NaN : Number(row.read_version);
    const state = agentTaskClosureState({
      update: {
        completed: true,
        checksPassed: true,
        hasClosure: true,
        requestedAt: new Date(row.requested_at),
        taskVersion: Number.isInteger(readVersion) ? readVersion : null,
      },
      task: { status: taskStatus, version: Number(row.version), updatedAt: new Date(row.updated_at) },
      newerCompletedUpdate: row.newer,
      accepted: row.accepted_at !== null,
      declined: row.declined_at !== null,
      latestOwnerNoteAt: row.note_at === null ? null : new Date(row.note_at),
    });
    if (state === null) continue;
    const decidedAt = state === 'accepted' ? row.accepted_at : state === 'declined' ? row.declined_at : null;
    result.set(row.task_id, {
      taskId: row.task_id,
      agentKey: row.agent_key,
      reportId: row.report_id,
      state,
      taskStatus,
      decidedAt: decidedAt === null ? null : new Date(decidedAt).toISOString(),
      declineReason: state === 'declined' ? row.decline_reason : null,
    });
  }
  return result;
}

/** Compiti con una chiusura proposta in attesa del proprietario (tutta l'azienda, o solo quelli indicati). */
export async function pendingAgentTaskClosures(
  db: Pick<Executor, 'execute'>,
  organizationId: string,
  taskIds?: readonly string[],
): Promise<AgentTaskClosureRow[]> {
  return [...(await readAgentTaskClosures(db, organizationId, taskIds)).values()].filter((row) => row.state === 'pending');
}

const CLOSURE_WARNINGS: readonly AgentTaskUpdateWarning[] = ['CLOSURE_WITH_OPEN_SUBTASKS', 'CLOSURE_WITH_WAITING_MESSAGES'];

/** La proposta più recente di un compito per la scheda: testi del modello e riferimenti risolti dai dati inviati. */
export async function readAgentTaskClosureDetail(db: Executor, organizationId: string, taskId: string): Promise<AgentTaskClosureResponse | null> {
  const row = (await readAgentTaskClosures(db, organizationId, [taskId])).get(taskId);
  if (!row) return null;
  const [report] = await db
    .select({
      input: agentReports.input,
      output: agentReports.output,
      outputChecks: agentReports.outputChecks,
      requestedAt: agentReports.requestedAt,
      finishedAt: agentReports.finishedAt,
    })
    .from(agentReports)
    .where(and(eq(agentReports.organizationId, organizationId), eq(agentReports.id, row.reportId)))
    .limit(1);
  const output = agentTaskUpdateStoredOutputSchema.safeParse(report?.output);
  if (!report || !output.success || output.data.closure === null) return null;
  const refs = agentTaskClosureRefs(report.input);
  const warnings = parseAgentTaskUpdateChecks(report.outputChecks)?.warnings ?? [];
  return {
    reportId: row.reportId,
    state: row.state,
    requestedAt: new Date(report.requestedAt).toISOString(),
    finishedAt: report.finishedAt === null ? null : new Date(report.finishedAt).toISOString(),
    results: output.data.closure.results.map((result) => ({
      text: result.text,
      refs: [...new Set(result.refs)].map((ref) => ({ ref, ...(refs.get(ref) ?? { kind: 'unknown' as const, id: null }) })),
    })),
    leftOpen: output.data.closure.leftOpen,
    warnings: warnings.filter((warning) => CLOSURE_WARNINGS.includes(warning)),
    canAccept: row.state === 'pending' && isAgentTaskTransitionAllowed(row.taskStatus, 'done'),
    decidedAt: row.decidedAt,
    declineReason: row.declineReason,
  };
}
