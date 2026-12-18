import { type AgentTaskAgentKey, type AgentTaskQuestionUpdate, type AgentTaskStatus, OPEN_QUESTIONS_TASK_STATUSES, openAgentTaskQuestions } from '@iconweave/core';
import { sql } from 'drizzle-orm';
import { pendingAgentTaskClosures } from './agent-task-closure.js';
import type { Database } from './index.js';

// Domande di un agente rimaste senza risposta (puntata 92), in lettura. Le domande stanno nella risposta
// dell'aggiornamento (`output.questions`); se sono ancora aperte lo dice ogni volta la sola regola pura di core
// (`openAgentTaskQuestions`) sui fatti raccolti qui, e non si salva nulla. L'avviso Telegram, il segno nell'elenco, il
// filtro di `/compiti`, il riquadro della scheda, la Home, «Squadra» e il battito (puntata 98) passano tutti da qui, quindi
// dicono lo stesso insieme per costruzione. Del testo delle domande si legge solo quante sono; i testi li rilegge a parte
// `readAgentTaskQuestionTexts`, per mostrarli e per comporre la risposta del proprietario.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
type Executor = Pick<Transaction, 'execute'>;

export interface OpenAgentTaskQuestionsRow {
  taskId: string;
  agentKey: AgentTaskAgentKey;
  /** Primo aggiornamento del giro con domande: il soggetto dell'avviso. */
  roundReportId: string;
  /** Aggiornamento più recente, quello a cui rispondere. */
  latestReportId: string;
  /** Quando quell'aggiornamento è finito. */
  askedAt: string;
  /** Versione del compito nei dati inviati a quell'aggiornamento (null se non si legge) e versione di adesso. */
  readTaskVersion: number | null;
  taskVersion: number;
}

const uuidList = (ids: readonly string[]) =>
  sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  );

/** Compiti attivi con domande aperte (tutta l'azienda, o solo quelli indicati). */
export async function readOpenAgentTaskQuestions(
  db: Executor,
  organizationId: string,
  options: {
    taskIds?: readonly string[];
    /** Compiti con una chiusura in attesa, se il chiamante li ha già letti con `pendingAgentTaskClosures`. */
    closurePendingTaskIds?: ReadonlySet<string>;
  } = {},
): Promise<OpenAgentTaskQuestionsRow[]> {
  const { taskIds } = options;
  if (taskIds && taskIds.length === 0) return [];
  const active = sql.join(
    OPEN_QUESTIONS_TASK_STATUSES.map((status) => sql`${status}`),
    sql`, `,
  );
  // Per compito bastano due aggiornamenti validi: l'ultimo completato e il primo con domande dopo l'ultimo messaggio.
  const rows = await db.execute<{
    task_id: string;
    agent_key: string;
    status: string;
    version: number;
    read_version: number | null;
    note_at: string | null;
    latest_id: string;
    latest_requested: string;
    latest_finished: string;
    latest_questions: number;
    round_id: string | null;
    round_requested: string | null;
    round_finished: string | null;
    round_questions: number | null;
  }>(sql`
    select t.id as task_id, t.agent_key, t.status, t.version, l.read_version, n.at::text as note_at,
      l.id as latest_id, l.requested_at::text as latest_requested, l.finished_at::text as latest_finished, l.questions as latest_questions,
      f.id as round_id, f.requested_at::text as round_requested, f.finished_at::text as round_finished, f.questions as round_questions
    from agent_tasks t
    cross join lateral (
      select max(m.created_at) as at from agent_task_notes m
      where m.organization_id = t.organization_id and m.agent_task_id = t.id
    ) n
    join lateral (
      select r.id, r.requested_at, r.finished_at,
        case when jsonb_typeof(r.input #> '{task,version}') = 'number' then (r.input #>> '{task,version}')::numeric end::int as read_version,
        case when jsonb_typeof(r.output -> 'questions') = 'array' then jsonb_array_length(r.output -> 'questions') else 0 end as questions
      from agent_reports r
      where r.organization_id = t.organization_id and r.agent_task_id = t.id and r.status = 'completed'
        and (r.output_checks ->> 'passed') = 'true'
      order by r.finished_at desc, r.id desc limit 1
    ) l on l.questions > 0
    left join lateral (
      select r.id, r.requested_at, r.finished_at, jsonb_array_length(r.output -> 'questions') as questions
      from agent_reports r
      where r.organization_id = t.organization_id and r.agent_task_id = t.id and r.status = 'completed'
        and (r.output_checks ->> 'passed') = 'true' and jsonb_typeof(r.output -> 'questions') = 'array'
        and r.output -> 'questions' <> '[]'::jsonb
        and (n.at is null or r.requested_at > n.at)
      order by r.requested_at, r.id limit 1
    ) f on true
    where t.organization_id = ${organizationId} and t.status in (${active})
      ${taskIds ? sql`and t.id in (${uuidList(taskIds)})` : sql``}
    order by t.created_at, t.id`);
  if (rows.length === 0) return [];
  const closing =
    options.closurePendingTaskIds ??
    new Set((await pendingAgentTaskClosures(db, organizationId, [...rows].map((row) => row.task_id))).map((row) => row.taskId));
  return [...rows].flatMap((row) => {
    const updates: AgentTaskQuestionUpdate[] = [
      { reportId: row.latest_id, requestedAt: new Date(row.latest_requested), finishedAt: new Date(row.latest_finished), questionCount: Number(row.latest_questions) },
    ];
    if (row.round_id !== null && row.round_id !== row.latest_id && row.round_requested !== null && row.round_finished !== null) {
      updates.push({ reportId: row.round_id, requestedAt: new Date(row.round_requested), finishedAt: new Date(row.round_finished), questionCount: Number(row.round_questions) });
    }
    const open = openAgentTaskQuestions({
      taskStatus: row.status as AgentTaskStatus,
      updates,
      latestOwnerNoteAt: row.note_at === null ? null : new Date(row.note_at),
      closurePending: closing.has(row.task_id),
    });
    return open
      ? [
          {
            taskId: row.task_id,
            agentKey: row.agent_key as AgentTaskAgentKey,
            ...open,
            askedAt: new Date(row.latest_finished).toISOString(),
            readTaskVersion: row.read_version === null ? null : Number(row.read_version),
            taskVersion: Number(row.version),
          },
        ]
      : [];
  });
}

/** Testi delle domande di un aggiornamento dell'azienda, dal rapporto salvato (li ha scritti un modello: sono dati). */
export async function readAgentTaskQuestionTexts(db: Executor, organizationId: string, reportId: string): Promise<string[]> {
  const rows = await db.execute<{ question: string }>(sql`
    select q.value #>> '{}' as question
    from agent_reports r
    cross join lateral jsonb_array_elements(case when jsonb_typeof(r.output -> 'questions') = 'array' then r.output -> 'questions' else '[]'::jsonb end)
      with ordinality as q(value, position)
    where r.organization_id = ${organizationId} and r.id = ${reportId}
    order by q.position`);
  return [...rows].map((row) => row.question);
}
