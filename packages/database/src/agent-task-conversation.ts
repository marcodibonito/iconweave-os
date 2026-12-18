import {
  AGENT_TASK_MESSAGE_CLOSED_ALERT_DAYS,
  AGENT_TASK_MESSAGE_WAITING_ALERT_HOURS,
  AGENT_TASK_UPDATE_TASK_KEYS,
  type AgentTaskLastUpdate,
  type AgentTaskNoteResponse,
  type AgentTaskReplyResponse,
  type AgentTaskStatus,
  type AgentTaskTimelineItem,
  type TaskProposalResponse,
  agentTaskMessageState,
  agentTaskUpdateMessagesOf,
  agentTaskUpdateStoredOutputSchema,
  parseAgentTaskUpdateChecks,
} from '@iconweave/contracts';
import { FINAL_AGENT_TASK_STATUSES } from '@iconweave/core';
import { and, asc, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { agentReports, agentTaskNoteAnswers, agentTaskNotes, agentTaskProposals, agentTasks } from './generated/schema.js';
import { delegationOutcomesOfTasks, taskProposalResponse } from './task-planning.js';
import type { Database } from './index.js';

// La conversazione nel compito (migrazione 0072, puntata 87). Il proprietario scrive messaggi (le note del compito) che
// possono rispondere a un aggiornamento e chiedere una risposta; l'agente, nel suo aggiornamento successivo, risponde
// punto per punto (`replies`). Il codice registra quale aggiornamento ha risposto a quale messaggio nella transazione che
// completa l'aggiornamento, solo con i controlli superati, in sola aggiunta; il testo della risposta resta nel rapporto.
// Lo stato del messaggio si calcola alla lettura (`agentTaskMessageState` di contracts), mai salvato. Rispondere non
// cambia lo stato del compito, non crea azioni e non va su Telegram (regole 1, 9 e 11).

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
type Executor = Pick<Transaction, 'select' | 'insert' | 'update' | 'execute'>;

const FINAL = FINAL_AGENT_TASK_STATUSES as readonly string[];
const finalList = sql.join(
  FINAL.map((status) => sql`${status}`),
  sql`, `,
);
const updateKeysList = sql.join(
  AGENT_TASK_UPDATE_TASK_KEYS.map((key) => sql`${key}`),
  sql`, `,
);

const isoOf = (value: string | Date): string => new Date(value).toISOString();

function idList(ids: readonly string[]): SQL {
  return sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Messaggio che risponde a un aggiornamento
// ---------------------------------------------------------------------------------------------------------------

/** L'aggiornamento indicato è un aggiornamento completato di questo compito (letto nella transazione della nota). */
export async function isReplyableUpdate(tx: Pick<Executor, 'select'>, organizationId: string, taskId: string, reportId: string): Promise<boolean> {
  const [row] = await tx
    .select({ status: agentReports.status, taskKey: agentReports.taskKey, agentTaskId: agentReports.agentTaskId })
    .from(agentReports)
    .where(and(eq(agentReports.organizationId, organizationId), eq(agentReports.id, reportId)))
    .limit(1);
  return (
    row !== undefined &&
    row.status === 'completed' &&
    row.agentTaskId === taskId &&
    (AGENT_TASK_UPDATE_TASK_KEYS as readonly string[]).includes(row.taskKey)
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Registrazione delle risposte (nella transazione che completa l'aggiornamento)
// ---------------------------------------------------------------------------------------------------------------

export interface AgentTaskAnswersInput {
  organizationId: string;
  now: Date;
  report: { id: string; agentTaskId: string };
  /** Dati inviati al modello, come salvati sul rapporto. */
  facts: unknown;
  /** Risposta del modello, controllata con lo schema. */
  output: unknown;
  /** Controlli della risposta, come salvati sul rapporto. */
  outputChecks: unknown;
}

export type AgentTaskAnswersOutcome =
  | { status: 'recorded'; noteIds: string[]; ignored: number }
  /** Nessuna risposta da registrare: la risposta non ne ha, o i dati non avevano messaggi. */
  | { status: 'none' }
  /** Controlli con errori gravi: nessuna risposta registrata. */
  | { status: 'checks_failed' };

/**
 * Registra le risposte dell'aggiornamento ai messaggi effettivamente inviati e ancora senza risposta (un messaggio che ha
 * già una risposta resta com'è: la nuova si ignora). In un savepoint: un errore non fa fallire il completamento del
 * rapporto (null, con `onError`).
 */
export async function recordAgentTaskNoteAnswersSafely(
  tx: Transaction,
  input: AgentTaskAnswersInput,
  onError: (error: unknown) => void = () => {},
): Promise<AgentTaskAnswersOutcome | null> {
  const parsed = agentTaskUpdateStoredOutputSchema.safeParse(input.output);
  const replies = parsed.success ? parsed.data.replies : [];
  if (replies.length === 0) return { status: 'none' };
  // Messaggi dei dati inviati, della versione 3 in poi (un aggiornamento chiesto prima della puntata 88 si completa lo stesso).
  const messages = agentTaskUpdateMessagesOf(input.facts);
  if (messages.length === 0) return { status: 'none' };
  if (parseAgentTaskUpdateChecks(input.outputChecks)?.passed !== true) return { status: 'checks_failed' };
  const byRef = new Map(messages.map((item) => [item.ref, item.noteId]));
  const noteIds = [...new Set(replies.flatMap((reply) => (byRef.has(reply.messageRef) ? [byRef.get(reply.messageRef) as string] : [])))];
  if (noteIds.length === 0) return { status: 'none' };
  try {
    return await tx.transaction(async (savepoint) => {
      const rows = await savepoint
        .insert(agentTaskNoteAnswers)
        .values(
          noteIds.map((noteId) => ({
            organizationId: input.organizationId,
            agentTaskId: input.report.agentTaskId,
            noteId,
            reportId: input.report.id,
            answeredAt: input.now.toISOString(),
          })),
        )
        .onConflictDoNothing({ target: [agentTaskNoteAnswers.organizationId, agentTaskNoteAnswers.noteId] })
        .returning({ noteId: agentTaskNoteAnswers.noteId });
      const recorded = rows.map((row) => row.noteId);
      return { status: 'recorded' as const, noteIds: recorded, ignored: noteIds.length - recorded.length };
    });
  } catch (error) {
    onError(error);
    return null;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Letture: messaggi con la risposta e lo stato
// ---------------------------------------------------------------------------------------------------------------

type NoteRow = typeof agentTaskNotes.$inferSelect;

/** Risposte registrate per messaggio, col testo riletto dal rapporto che ha risposto. */
export async function readAgentTaskNoteAnswers(
  db: Pick<Executor, 'select'>,
  organizationId: string,
  noteIds: readonly string[],
): Promise<Map<string, { reportId: string; answeredAt: string; text: string | null }>> {
  const result = new Map<string, { reportId: string; answeredAt: string; text: string | null }>();
  if (noteIds.length === 0) return result;
  const rows = await db
    .select({
      noteId: agentTaskNoteAnswers.noteId,
      reportId: agentTaskNoteAnswers.reportId,
      answeredAt: agentTaskNoteAnswers.answeredAt,
      input: agentReports.input,
      output: agentReports.output,
    })
    .from(agentTaskNoteAnswers)
    .innerJoin(agentReports, and(eq(agentReports.organizationId, agentTaskNoteAnswers.organizationId), eq(agentReports.id, agentTaskNoteAnswers.reportId)))
    .where(and(eq(agentTaskNoteAnswers.organizationId, organizationId), inArray(agentTaskNoteAnswers.noteId, [...noteIds])));
  for (const row of rows) {
    const ref = agentTaskUpdateMessagesOf(row.input).find((item) => item.noteId === row.noteId)?.ref ?? null;
    const output = agentTaskUpdateStoredOutputSchema.safeParse(row.output);
    const text = ref !== null && output.success ? (output.data.replies.find((reply) => reply.messageRef === ref)?.answer ?? null) : null;
    result.set(row.noteId, { reportId: row.reportId, answeredAt: isoOf(row.answeredAt), text });
  }
  return result;
}

/** Messaggi ⇒ risposte dell'API, con la risposta dell'agente e lo stato calcolato adesso. */
export async function describeAgentTaskNotes(
  db: Pick<Executor, 'select'>,
  organizationId: string,
  taskStatus: AgentTaskStatus,
  rows: readonly NoteRow[],
): Promise<AgentTaskNoteResponse[]> {
  const answers = await readAgentTaskNoteAnswers(
    db,
    organizationId,
    rows.map((row) => row.id),
  );
  return rows.map((row) => {
    const answer = answers.get(row.id) ?? null;
    return {
      id: row.id,
      body: row.body,
      createdBy: row.createdBy,
      createdAt: isoOf(row.createdAt),
      replyToReportId: row.replyToReportId,
      expectsAnswer: row.expectsAnswer,
      declinesClosure: row.declinesClosure,
      answer,
      answerState: agentTaskMessageState({ expectsAnswer: row.expectsAnswer, answered: answer !== null, taskStatus }),
    };
  });
}

/** Condizione SQL «messaggio che risponde a un aggiornamento con domande» sulla tabella delle note (puntata 98). */
const answersQuestionsNote = sql`exists (
  select 1 from agent_reports r
  where r.organization_id = ${agentTaskNotes.organizationId} and r.id = ${agentTaskNotes.replyToReportId}
    and jsonb_typeof(r.output -> 'questions') = 'array' and r.output -> 'questions' <> '[]'::jsonb)`;
/** Condizione SQL «messaggio in attesa di risposta» sulla tabella delle note (compito ancora da controllare a parte). */
const unansweredNote = sql`${agentTaskNotes.expectsAnswer} and not exists (
  select 1 from agent_task_note_answers a
  where a.organization_id = ${agentTaskNotes.organizationId} and a.note_id = ${agentTaskNotes.id})`;

/** Messaggi in attesa di risposta per compito (0 su un compito concluso), per una pagina di compiti. */
export async function countWaitingMessages(db: Pick<Executor, 'select'>, organizationId: string, taskIds: readonly string[]): Promise<Map<string, number>> {
  if (taskIds.length === 0) return new Map();
  const rows = await db
    .select({ taskId: agentTaskNotes.agentTaskId, n: sql<number>`count(*)::int` })
    .from(agentTaskNotes)
    .innerJoin(agentTasks, and(eq(agentTasks.organizationId, agentTaskNotes.organizationId), eq(agentTasks.id, agentTaskNotes.agentTaskId)))
    .where(
      and(
        eq(agentTaskNotes.organizationId, organizationId),
        inArray(agentTaskNotes.agentTaskId, [...taskIds]),
        sql`${agentTasks.status} not in (${finalList})`,
        unansweredNote,
      ),
    )
    .groupBy(agentTaskNotes.agentTaskId);
  return new Map(rows.map((row) => [row.taskId, Number(row.n)]));
}

/** Filtro dell'elenco dei compiti: almeno un messaggio in attesa di risposta, su un compito non concluso. */
export function waitingMessagesTaskFilter(): SQL {
  return sql`${agentTasks.status} not in (${finalList}) and exists (
    select 1 from agent_task_notes n
    where n.organization_id = ${agentTasks.organizationId} and n.agent_task_id = ${agentTasks.id} and n.expects_answer
      and not exists (select 1 from agent_task_note_answers a where a.organization_id = n.organization_id and a.note_id = n.id))`;
}

/**
 * Istante del messaggio più recente che l'agente deve leggere presto, per compito: uno in attesa di risposta (puntata 87), o
 * uno che risponde a un aggiornamento con domande (puntata 98, dal riquadro delle domande o da «Rispondi»). Il battito lo
 * confronta con l'ultima richiesta di aggiornamento (`heartbeatDueForMessage` di core): anticipa il giro una volta sola.
 */
export async function latestHeartbeatMessages(
  db: Pick<Executor, 'execute'>,
  organizationId: string,
  taskIds: readonly string[],
): Promise<Map<string, Date>> {
  if (taskIds.length === 0) return new Map();
  const rows = await db.execute<{ task_id: string; at: string }>(sql`
    select n.agent_task_id as task_id,
      to_char(max(n.created_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at
    from agent_task_notes n
    where n.organization_id = ${organizationId} and n.agent_task_id in (${idList(taskIds)})
      and (
        (n.expects_answer and not exists (
          select 1 from agent_task_note_answers a where a.organization_id = n.organization_id and a.note_id = n.id))
        or exists (
          select 1 from agent_reports r
          where r.organization_id = n.organization_id and r.id = n.reply_to_report_id
            and jsonb_typeof(r.output -> 'questions') = 'array' and r.output -> 'questions' <> '[]'::jsonb)
      )
    group by n.agent_task_id`);
  return new Map([...rows].map((row) => [row.task_id, new Date(row.at)]));
}

/** Conteggi dei messaggi per la voce «Compiti» e per la Home. */
export async function agentTaskMessageSummary(
  db: Pick<Executor, 'execute'>,
  organizationId: string,
  now: Date,
): Promise<{ waiting: number; overdue: number; closedRecent: number }> {
  const overdueBefore = new Date(now.getTime() - AGENT_TASK_MESSAGE_WAITING_ALERT_HOURS * 3_600_000).toISOString();
  const closedAfter = new Date(now.getTime() - AGENT_TASK_MESSAGE_CLOSED_ALERT_DAYS * 86_400_000).toISOString();
  const [row] = await db.execute<{ waiting: number; overdue: number; closed_recent: number }>(sql`
    select
      count(*) filter (where t.status not in (${finalList}))::int as waiting,
      count(*) filter (where t.status not in (${finalList}) and n.created_at < ${overdueBefore}::timestamptz)::int as overdue,
      count(*) filter (where t.status in (${finalList}) and exists (
        select 1 from agent_task_transitions tr
        where tr.organization_id = t.organization_id and tr.agent_task_id = t.id and tr.to_status in (${finalList})
          and tr.created_at >= ${closedAfter}::timestamptz))::int as closed_recent
    from agent_task_notes n
    join agent_tasks t on t.organization_id = n.organization_id and t.id = n.agent_task_id
    where n.organization_id = ${organizationId} and n.expects_answer
      and not exists (select 1 from agent_task_note_answers a where a.organization_id = n.organization_id and a.note_id = n.id)`);
  return { waiting: Number(row?.waiting ?? 0), overdue: Number(row?.overdue ?? 0), closedRecent: Number(row?.closed_recent ?? 0) };
}

// ---------------------------------------------------------------------------------------------------------------
// Cronologia del compito: messaggi e aggiornamenti in ordine di tempo
// ---------------------------------------------------------------------------------------------------------------

/** Risposte di un aggiornamento col messaggio risolto dai dati inviati, e se sono state registrate. */
export function resolveAgentTaskReplies(input: unknown, output: unknown, recordedNoteIds: ReadonlySet<string>): AgentTaskReplyResponse[] {
  const parsed = agentTaskUpdateStoredOutputSchema.safeParse(output);
  if (!parsed.success) return [];
  const byRef = new Map(agentTaskUpdateMessagesOf(input).map((item) => [item.ref, item.noteId]));
  return parsed.data.replies.map((reply) => {
    const noteId = byRef.get(reply.messageRef) ?? null;
    return { messageRef: reply.messageRef, noteId, answer: reply.answer, recorded: noteId !== null && recordedNoteIds.has(noteId) };
  });
}

/**
 * Cronologia di un compito a pagine (dal più recente): messaggi del proprietario (all'istante di scrittura) e
 * aggiornamenti dell'agente di qualunque esito (alla fine, o alla richiesta se non ancora finiti).
 */
export async function listAgentTaskTimeline(
  db: Pick<Executor, 'select' | 'execute'>,
  input: { organizationId: string; taskId: string; taskStatus: AgentTaskStatus; limit: number; offset: number },
): Promise<{ items: AgentTaskTimelineItem[]; total: number }> {
  const { organizationId, taskId } = input;
  const union = sql`
    select 'message' as kind, n.id, n.created_at as at from agent_task_notes n
      where n.organization_id = ${organizationId} and n.agent_task_id = ${taskId}
    union all
    select 'update' as kind, r.id, coalesce(r.finished_at, r.requested_at) as at from agent_reports r
      where r.organization_id = ${organizationId} and r.agent_task_id = ${taskId} and r.task_key in (${updateKeysList})`;
  const [page, counted] = await Promise.all([
    db.execute<{ kind: 'message' | 'update'; id: string }>(sql`
      select kind, id from (${union}) entries order by at desc, id desc limit ${input.limit} offset ${input.offset}`),
    db.execute<{ n: number }>(sql`select count(*)::int as n from (${union}) entries`),
  ]);
  const entries = [...page];
  const noteIds = entries.filter((entry) => entry.kind === 'message').map((entry) => entry.id);
  const reportIds = entries.filter((entry) => entry.kind === 'update').map((entry) => entry.id);
  const [noteRows, reportRows, recordedRows, proposalRows] = await Promise.all([
    noteIds.length === 0
      ? Promise.resolve([] as NoteRow[])
      : db.select().from(agentTaskNotes).where(and(eq(agentTaskNotes.organizationId, organizationId), inArray(agentTaskNotes.id, noteIds))),
    reportIds.length === 0
      ? Promise.resolve([])
      : db
          .select({
            id: agentReports.id,
            status: agentReports.status,
            origin: agentReports.origin,
            requestedAt: agentReports.requestedAt,
            finishedAt: agentReports.finishedAt,
            input: agentReports.input,
            output: agentReports.output,
            outputChecks: agentReports.outputChecks,
            outcomeCode: agentReports.outcomeCode,
          })
          .from(agentReports)
          .where(and(eq(agentReports.organizationId, organizationId), inArray(agentReports.id, reportIds))),
    reportIds.length === 0
      ? Promise.resolve([])
      : db
          .select({ reportId: agentTaskNoteAnswers.reportId, noteId: agentTaskNoteAnswers.noteId })
          .from(agentTaskNoteAnswers)
          .where(and(eq(agentTaskNoteAnswers.organizationId, organizationId), inArray(agentTaskNoteAnswers.reportId, reportIds))),
    reportIds.length === 0
      ? Promise.resolve([])
      : db
          .select()
          .from(agentTaskProposals)
          .where(and(eq(agentTaskProposals.organizationId, organizationId), inArray(agentTaskProposals.reportId, reportIds)))
          .orderBy(asc(agentTaskProposals.position)),
  ]);
  const delegated = await delegationOutcomesOfTasks(
    db,
    organizationId,
    proposalRows.flatMap((row) => (row.agentTaskId === null ? [] : [row.agentTaskId])),
  );
  const proposalsByReport = new Map<string, TaskProposalResponse[]>();
  for (const row of proposalRows) {
    const list = proposalsByReport.get(row.reportId) ?? [];
    list.push(taskProposalResponse(row, row.agentTaskId === null ? null : (delegated.get(row.agentTaskId) ?? false)));
    proposalsByReport.set(row.reportId, list);
  }
  const notes = new Map((await describeAgentTaskNotes(db, organizationId, input.taskStatus, noteRows)).map((note) => [note.id, note]));
  const reports = new Map(reportRows.map((row) => [row.id, row]));
  const recordedByReport = new Map<string, Set<string>>();
  for (const row of recordedRows) {
    const set = recordedByReport.get(row.reportId) ?? new Set<string>();
    set.add(row.noteId);
    recordedByReport.set(row.reportId, set);
  }
  const items: AgentTaskTimelineItem[] = entries.flatMap((entry): AgentTaskTimelineItem[] => {
    if (entry.kind === 'message') {
      const message = notes.get(entry.id);
      return message ? [{ kind: 'message', at: message.createdAt, message }] : [];
    }
    const row = reports.get(entry.id);
    if (!row) return [];
    const completed = row.status === 'completed';
    const output = completed ? agentTaskUpdateStoredOutputSchema.safeParse(row.output) : null;
    const checks = completed ? parseAgentTaskUpdateChecks(row.outputChecks) : null;
    const at = isoOf(row.finishedAt ?? row.requestedAt);
    return [
      {
        kind: 'update',
        at,
        update: {
          id: row.id,
          status: row.status as AgentTaskLastUpdate['status'],
          origin: row.origin === 'heartbeat' ? 'heartbeat' : 'manual',
          requestedAt: isoOf(row.requestedAt),
          finishedAt: row.finishedAt === null ? null : isoOf(row.finishedAt),
          summary: output?.success ? output.data.summary : null,
          questions: output?.success ? output.data.questions : [],
          replies: completed ? resolveAgentTaskReplies(row.input, row.output, recordedByReport.get(row.id) ?? new Set()) : [],
          checksPassed: checks === null ? null : checks.passed,
          outcomeCode: row.outcomeCode,
          subtaskProposals: proposalsByReport.get(row.id) ?? [],
        },
      },
    ];
  });
  return { items, total: Number([...counted][0]?.n ?? 0) };
}

/** Ultimi messaggi del compito (per la lettura dei dati): righe con la risposta registrata o no. */
export async function readAgentTaskMessagesBefore(
  db: Pick<Executor, 'select' | 'execute'>,
  input: { organizationId: string; taskId: string; before: Date; limit: number },
): Promise<{ total: number; waiting: number; rows: (NoteRow & { answered: boolean })[] }> {
  const { organizationId, taskId, before, limit } = input;
  const beforeIso = before.toISOString();
  const base = and(
    eq(agentTaskNotes.organizationId, organizationId),
    eq(agentTaskNotes.agentTaskId, taskId),
    sql`${agentTaskNotes.createdAt} < ${beforeIso}::timestamptz`,
  );
  const answered = sql<boolean>`exists (select 1 from agent_task_note_answers a where a.organization_id = ${agentTaskNotes.organizationId} and a.note_id = ${agentTaskNotes.id})`;
  const [[counts], answersRows, waitingRows, recentRows] = await Promise.all([
    db
      .select({
        total: sql<number>`count(*)::int`,
        waiting: sql<number>`(count(*) filter (where ${unansweredNote}))::int`,
      })
      .from(agentTaskNotes)
      .where(base),
    // Prima l'ultima risposta alle domande dell'agente (puntata 98), poi i messaggi in attesa di risposta (dal più recente),
    // poi gli altri fino al tetto.
    db
      .select({ note: agentTaskNotes, answered })
      .from(agentTaskNotes)
      .where(and(base, answersQuestionsNote))
      .orderBy(desc(agentTaskNotes.createdAt), desc(agentTaskNotes.id))
      .limit(1),
    db
      .select({ note: agentTaskNotes, answered })
      .from(agentTaskNotes)
      .where(and(base, unansweredNote))
      .orderBy(desc(agentTaskNotes.createdAt), desc(agentTaskNotes.id))
      .limit(limit),
    db
      .select({ note: agentTaskNotes, answered })
      .from(agentTaskNotes)
      .where(base)
      .orderBy(desc(agentTaskNotes.createdAt), desc(agentTaskNotes.id))
      .limit(limit),
  ]);
  const chosen = new Map<string, NoteRow & { answered: boolean }>();
  for (const row of [...answersRows, ...waitingRows, ...recentRows]) {
    if (chosen.size >= limit) break;
    if (!chosen.has(row.note.id)) chosen.set(row.note.id, { ...row.note, answered: Boolean(row.answered) });
  }
  const rows = [...chosen.values()].sort((a, b) => {
    const diff = new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    return diff !== 0 ? diff : b.id < a.id ? -1 : b.id > a.id ? 1 : 0;
  });
  return { total: Number(counts?.total ?? 0), waiting: Number(counts?.waiting ?? 0), rows };
}
