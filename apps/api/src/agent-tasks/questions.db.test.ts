import { randomUUID } from 'node:crypto';
import {
  type AgentOverviewResponse,
  type AgentTaskDetailResponse,
  type AgentTaskListResponse,
  type AgentTaskNoteListResponse,
  type AgentTaskNoteResponse,
  type AgentTaskSummaryResponse,
  type AgentTaskUpdateOutput,
  checkAgentTaskUpdate,
  type ErrorResponse,
} from '@iconweave/contracts';
import { payloadHash } from '@iconweave/core';
import { and, eq, readAgentTaskUpdateFacts, schema, sql } from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, missingId, NOW, startHarness } from '../testing/crm-harness.js';

// Risposte alle domande di un agente e compiti scaduti (puntata 98) via HTTP, su PostgreSQL reale: le domande vengono dal
// rapporto salvato, un solo messaggio, corse, rifiuti col campo, altra azienda (404), stessi numeri in elenco, riepilogo e
// «Squadra».

let h: Harness;
let api: Api;
type Reply<T> = T & ErrorResponse;

const QUESTIONS = ['Vanno tutte nella stessa categoria?', 'Entro quando serve?', 'Chi legge il risultato?'];
const OUTPUT: AgentTaskUpdateOutput = {
  summary: 'Il compito è in corso.',
  progress: 'Risultano da classificare alcune uscite.',
  nextStep: 'Partire dalle commissioni.',
  questions: QUESTIONS,
  obstacles: [],
  suggestedStatus: 'continua',
  suggestedStatusReason: 'Il lavoro va avanti.',
  closure: null,
  proposedEmail: null,
  replies: [],
  proposedSubtasks: [],
};
const minutes = (n: number) => new Date(new Date(NOW).getTime() + n * 60_000);

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
});

afterAll(async () => {
  await h?.close();
});

async function completedUpdate(taskId: string, requestedAt: Date, output: AgentTaskUpdateOutput = OUTPUT): Promise<string> {
  const facts = await readAgentTaskUpdateFacts(h.db, { organizationId: h.organizationA, now: new Date(NOW), agentTaskId: taskId, agentKey: 'cfo', requestedAt });
  const [agent] = await h.db.select({ id: schema.agents.id }).from(schema.agents).where(and(eq(schema.agents.organizationId, h.organizationA), eq(schema.agents.key, 'cfo')));
  const at = requestedAt.toISOString();
  return h.db.transaction(async (tx) => {
    await tx.execute(sql`set local session_replication_role = replica`);
    const rows = await tx.execute<{ id: string }>(sql`
      insert into agent_reports (organization_id, agent_id, task_key, status, requested_by, requested_at, started_at, finished_at, input, input_hash,
        output, output_checks, model_entry_id, model_call_ids, region, forced, estimated_cost, currency, agent_task_id)
      values (${h.organizationA}, ${agent?.id as string}, 'cfo.task_update', 'completed', ${h.userA}, ${at}::timestamptz, ${at}::timestamptz, ${at}::timestamptz,
        ${JSON.stringify(facts)}::jsonb, ${payloadHash(facts as never)}, ${JSON.stringify(output)}::jsonb, ${JSON.stringify(checkAgentTaskUpdate(output, facts))}::jsonb,
        ${randomUUID()}::uuid, array[gen_random_uuid()], 'local', false, 0, 'EUR', ${taskId}) returning id`);
    return rows[0]?.id as string;
  });
}

async function newTask(over: Record<string, unknown> = {}): Promise<AgentTaskDetailResponse> {
  const reply = await api<AgentTaskDetailResponse>('/tasks', { body: { agentKey: 'cfo', title: 'Controllare le spese', description: 'Guardare le uscite del mese', ...over } });
  expect(reply.status, JSON.stringify(reply.body)).toBe(201);
  return reply.body;
}

const detail = async (id: string) => (await api<AgentTaskDetailResponse>(`/tasks/${id}`)).body;
const summary = async () => (await api<AgentTaskSummaryResponse>('/tasks/summary')).body;
const total = async (query: string) => (await api<AgentTaskListResponse>(`/tasks?${query}`)).body.total;
const signalsOf = async () => (await api<AgentOverviewResponse>('/agents/overview')).body.agents.find((agent) => agent.agentKey === 'cfo');

async function answer(id: string, body: Record<string, unknown>, session?: string | null) {
  await h.setNow(minutes(5).toISOString());
  const reply = await api<Reply<AgentTaskNoteResponse>>(`/tasks/${id}/questions/answer`, { body, ...(session === undefined ? {} : { session }) });
  await h.resetNow();
  return reply;
}

describe('risposte alle domande', () => {
  it('la scheda porta le domande del rapporto; rispondere crea un messaggio, e i numeri tornano uguali ovunque', async () => {
    const task = await newTask();
    expect(task.openQuestions).toBeNull();
    const reportId = await completedUpdate(task.id, minutes(1));
    const before = await detail(task.id);
    expect(before.openQuestions).toEqual({ reportId, askedAt: minutes(1).toISOString(), questions: QUESTIONS });
    expect(before.questionsOpen).toBe(true);
    const count = (await summary()).questionsOpen;
    expect(count).toBe(1);
    expect(await total('questions=open')).toBe(count);
    expect(await signalsOf()).toMatchObject({ questionsToAnswer: count, signals: expect.arrayContaining(['QUESTIONS_TO_ANSWER']) });

    const reply = await answer(task.id, { reportId, answers: [{ index: 1, text: 'Entro gennaio.' }], note: '' });
    expect(reply.status, JSON.stringify(reply.body)).toBe(201);
    expect(reply.body).toMatchObject({ replyToReportId: reportId, expectsAnswer: false, declinesClosure: false, answerState: 'none' });
    expect(reply.body.body).toContain(`2. Domanda: ${QUESTIONS[1]}\nRisposta: Entro gennaio.`);
    expect(reply.body.body.match(/Senza risposta\./g)).toHaveLength(2);

    const after = await detail(task.id);
    expect(after).toMatchObject({ openQuestions: null, questionsOpen: false, status: 'open', version: 1 });
    expect((await summary()).questionsOpen).toBe(0);
    expect((await signalsOf())?.signals).not.toContain('QUESTIONS_TO_ANSWER');
    const again = await answer(task.id, { reportId, answers: [{ index: 0, text: 'Sì' }] });
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: 'AGENT_TASK_QUESTIONS_NOT_OPEN', field: 'reportId' });
  });

  it('rifiuti: 422 col campo, 400 sulla forma, 409 su un aggiornamento superato, 404 per un’altra azienda, 401 senza sessione', async () => {
    const task = await newTask();
    const old = await completedUpdate(task.id, minutes(1));
    const reportId = await completedUpdate(task.id, minutes(2));
    const one = [{ index: 0, text: 'Sì' }];
    const cases: [Record<string, unknown>, number, string, string][] = [
      [{ reportId, answers: [] }, 422, 'AGENT_TASK_ANSWERS_INVALID', 'answers'],
      [{ reportId, answers: [{ index: 3, text: 'Sì' }] }, 422, 'AGENT_TASK_ANSWERS_INVALID', 'answers.0.index'],
      [{ reportId, answers: [...one, ...one] }, 422, 'AGENT_TASK_ANSWERS_INVALID', 'answers.1.index'],
      [{ reportId, answers: [{ index: 0, text: 'x'.repeat(3990) }] }, 422, 'AGENT_TASK_ANSWERS_INVALID', 'answers.0.text'],
      [{ reportId, answers: one, note: 'x'.repeat(3990) }, 422, 'AGENT_TASK_ANSWERS_INVALID', 'note'],
      [{ reportId: old, answers: one }, 409, 'AGENT_TASK_QUESTIONS_NOT_OPEN', 'reportId'],
      [{ reportId: missingId(), answers: one }, 409, 'AGENT_TASK_QUESTIONS_NOT_OPEN', 'reportId'],
    ];
    for (const [body, status, code, field] of cases) {
      const reply = await answer(task.id, body);
      expect(reply.status, JSON.stringify(reply.body)).toBe(status);
      expect(reply.body).toMatchObject({ code, field });
    }
    expect((await answer(task.id, { reportId, answers: one, questions: ['Falsa?'] })).status).toBe(400);
    expect((await answer(task.id, { reportId, answers: one }, h.sessionB)).status).toBe(404);
    expect((await answer(missingId(), { reportId, answers: one })).status).toBe(404);
    expect((await answer('non-valido', { reportId, answers: one })).status).toBe(404);
    expect((await answer(task.id, { reportId, answers: one }, null)).status).toBe(401);
    expect((await api<AgentTaskNoteListResponse>(`/tasks/${task.id}/notes`)).body.total).toBe(0);
  });

  it('richieste in corsa: una sola vince e il messaggio è uno', async () => {
    const task = await newTask();
    const reportId = await completedUpdate(task.id, minutes(1));
    await h.setNow(minutes(5).toISOString());
    const replies = await Promise.all(
      Array.from({ length: 5 }, (_, n) => api<Reply<AgentTaskNoteResponse>>(`/tasks/${task.id}/questions/answer`, { body: { reportId, answers: [{ index: 0, text: `Risposta ${n}` }] } })),
    );
    await h.resetNow();
    expect(replies.map((reply) => reply.status).sort()).toEqual([201, 409, 409, 409, 409]);
    expect((await api<AgentTaskNoteListResponse>(`/tasks/${task.id}/notes`)).body.total).toBe(1);
  });

  it('battito acceso: la scheda dice che aspetta e non ha un prossimo orario; dopo una modifica riparte, le domande restano', async () => {
    await api('/tasks/heartbeat', { method: 'PUT', body: { expectedVersion: 0, enabled: true, interval: '1h', reason: 'Prova' } });
    const task = await newTask({ heartbeatEnabled: true });
    await completedUpdate(task.id, minutes(1));
    expect((await detail(task.id)).heartbeat).toMatchObject({ active: true, waitsForAnswers: true, nextAt: null });
    const edited = await api<AgentTaskDetailResponse>(`/tasks/${task.id}`, { method: 'PATCH', body: { expectedVersion: 1, deadline: '2030-01-31' } });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    expect(edited.body.heartbeat.waitsForAnswers).toBe(false);
    expect(edited.body.heartbeat.nextAt).not.toBeNull();
    expect(edited.body.questionsOpen).toBe(true);
  });
});

describe('compiti scaduti', () => {
  it('la scadenza passata si vede in elenco, filtro e riepilogo; il giorno stesso no; un compito chiuso no', async () => {
    const day = (offset: number) => new Date(new Date(NOW).getTime() + offset * 86_400_000).toISOString().slice(0, 10);
    const start = (await summary()).overdue;
    const late = await newTask({ deadline: day(-2) });
    const today = await newTask({ deadline: day(0) });
    const closed = await newTask({ deadline: day(-2) });
    await api(`/tasks/${closed.id}/transitions`, { body: { to: 'cancelled', expectedVersion: 1, reason: 'Non serve più' } });
    expect(late).toMatchObject({ overdue: true, daysToDeadline: -2 });
    expect(today).toMatchObject({ overdue: false, daysToDeadline: 0 });
    expect((await detail(closed.id)).overdue).toBe(false);
    expect((await summary()).overdue).toBe(start + 1);
    const list = (await api<AgentTaskListResponse>('/tasks?overdue=true')).body;
    expect(list.total).toBe(start + 1);
    expect(list.items.every((item) => item.overdue)).toBe(true);
    expect((await api('/tasks?overdue=no')).status).toBe(400);
    expect((await api<AgentTaskListResponse>('/tasks?overdue=true', { session: h.sessionB })).body.total).toBe(0);
    // Data nuova ⇒ non è più scaduto.
    const moved = await api<AgentTaskDetailResponse>(`/tasks/${late.id}`, { method: 'PATCH', body: { expectedVersion: 1, deadline: day(10) } });
    expect(moved.body.overdue).toBe(false);
  });
});
