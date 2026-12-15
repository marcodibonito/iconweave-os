import { randomUUID } from 'node:crypto';
import {
  type AgentTaskDetailResponse,
  type AgentTaskListResponse,
  type AgentTaskNoteListResponse,
  type AgentTaskNoteResponse,
  type AgentTaskSummaryResponse,
  type AgentTaskTimelineResponse,
  type AgentTaskUpdateOutput,
  checkAgentTaskUpdate,
  type ErrorResponse,
} from '@iconweave/contracts';
import { payloadHash } from '@iconweave/core';
import { and, eq, readAgentTaskUpdateFacts, recordAgentTaskNoteAnswersSafely, schema, sql } from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, missingId, NOW, startHarness } from '../testing/crm-harness.js';

// Conversazione nel compito (puntata 87) via HTTP, su PostgreSQL reale: il messaggio che risponde a un aggiornamento e
// chiede una risposta, il 422 sul campo, lo stato del messaggio e la risposta dell'agente nelle note, la cronologia, il
// filtro e i conteggi dei messaggi in attesa, l'isolamento tra aziende (404). L'aggiornamento completato si scrive come
// lo scrive il worker (dati letti dal codice, controlli), poi le risposte si registrano con la stessa funzione del worker.

let h: Harness;
let api: Api;
type Reply<T> = T & ErrorResponse;

const OUTPUT: AgentTaskUpdateOutput = {
  summary: 'Il compito è in corso.',
  progress: 'Risultano da classificare alcune uscite.',
  nextStep: 'Partire dalle commissioni.',
  questions: ['Vanno tutte nella stessa categoria?'],
  obstacles: [],
  suggestedStatus: 'continua',
  suggestedStatusReason: 'Il lavoro va avanti.',
  closure: null,
  proposedEmail: null,
  replies: [],
  proposedSubtasks: [],
};

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
});

afterAll(async () => {
  await h?.close();
});

/** Aggiornamento completato del compito, chiesto all'istante indicato; con le risposte registrate come nel worker. */
async function completedUpdate(taskId: string, requestedAt: Date, output: AgentTaskUpdateOutput = OUTPUT): Promise<string> {
  const facts = await readAgentTaskUpdateFacts(h.db, { organizationId: h.organizationA, now: new Date(NOW), agentTaskId: taskId, agentKey: 'cfo', requestedAt });
  const checks = checkAgentTaskUpdate(output, facts);
  const [agent] = await h.db.select({ id: schema.agents.id }).from(schema.agents).where(and(eq(schema.agents.organizationId, h.organizationA), eq(schema.agents.key, 'cfo')));
  const at = requestedAt.toISOString();
  return h.db.transaction(async (tx) => {
    await tx.execute(sql`set local session_replication_role = replica`);
    const rows = await tx.execute<{ id: string }>(sql`
      insert into agent_reports (organization_id, agent_id, task_key, status, requested_by, requested_at, started_at, finished_at, input, input_hash,
        output, output_checks, model_entry_id, model_call_ids, region, forced, estimated_cost, currency, agent_task_id)
      values (${h.organizationA}, ${agent?.id as string}, 'cfo.task_update', 'completed', ${h.userA}, ${at}::timestamptz, ${at}::timestamptz, ${at}::timestamptz,
        ${JSON.stringify(facts)}::jsonb, ${payloadHash(facts as never)}, ${JSON.stringify(output)}::jsonb, ${JSON.stringify(checks)}::jsonb,
        ${randomUUID()}::uuid, array[gen_random_uuid()], 'local', false, 0, 'EUR', ${taskId}) returning id`);
    await tx.execute(sql`set local session_replication_role = origin`);
    const id = rows[0]?.id as string;
    await recordAgentTaskNoteAnswersSafely(tx, { organizationId: h.organizationA, now: requestedAt, report: { id, agentTaskId: taskId }, facts, output, outputChecks: checks }, (error) => {
      throw error;
    });
    return id;
  });
}

async function newTask(session?: string): Promise<AgentTaskDetailResponse> {
  const reply = await api<AgentTaskDetailResponse>('/tasks', {
    body: { agentKey: 'cfo', title: 'Controllare le spese', description: 'Guardare le uscite del mese' },
    ...(session ? { session } : {}),
  });
  expect(reply.status, JSON.stringify(reply.body)).toBe(201);
  return reply.body;
}

const minutes = (n: number) => new Date(new Date(NOW).getTime() + n * 60_000);

describe('conversazione nel compito via HTTP', () => {
  it('rispondere a un aggiornamento: solo uno completato dello stesso compito, altrimenti 422 sul campo', async () => {
    const task = await newTask();
    const other = await newTask();
    const missing = await api<ErrorResponse>(`/tasks/${task.id}/notes`, { body: { body: 'Ciao', replyToReportId: missingId() } });
    expect(missing.status).toBe(422);
    expect(missing.body).toMatchObject({ code: 'AGENT_TASK_REPLY_NOT_ALLOWED', field: 'replyToReportId' });
    expect((await api<ErrorResponse>(`/tasks/${task.id}/notes`, { body: { body: 'Ciao', replyToReportId: 'x' } })).status).toBe(400);
    const update = await completedUpdate(task.id, minutes(-60));
    const wrong = await api<ErrorResponse>(`/tasks/${other.id}/notes`, { body: { body: 'Ciao', replyToReportId: update } });
    expect(wrong.status).toBe(422);
    expect(wrong.body.field).toBe('replyToReportId');
    // L'altra azienda, sul suo compito, con l'aggiornamento di A: 422; sul compito di A: 404.
    const taskB = await newTask(h.sessionB);
    expect((await api<ErrorResponse>(`/tasks/${taskB.id}/notes`, { body: { body: 'Ciao', replyToReportId: update }, session: h.sessionB })).status).toBe(422);
    expect((await api(`/tasks/${task.id}/notes`, { body: { body: 'Ciao', replyToReportId: update }, session: h.sessionB })).status).toBe(404);
  });

  it('domanda con risposta attesa, poi la risposta dell’agente: stato, testo, cronologia, filtro e conteggi', async () => {
    const task = await newTask();
    const first = await completedUpdate(task.id, minutes(-60));
    const before = (await api<AgentTaskSummaryResponse>('/tasks/summary')).body;
    const message = await api<Reply<AgentTaskNoteResponse>>(`/tasks/${task.id}/notes`, {
      body: { body: 'Sì, tutte nella stessa categoria. Quante sono?', replyToReportId: first, expectsAnswer: true },
    });
    expect(message.status, JSON.stringify(message.body)).toBe(201);
    expect(message.body).toMatchObject({ replyToReportId: first, expectsAnswer: true, answer: null, answerState: 'waiting' });
    await h.setNow(new Date(new Date(NOW).getTime() + 10_000).toISOString());
    const plain = await api<Reply<AgentTaskNoteResponse>>(`/tasks/${task.id}/notes`, { body: { body: 'Solo una nota' } });
    await h.resetNow();
    expect(plain.body).toMatchObject({ expectsAnswer: false, replyToReportId: null, answerState: 'none' });

    const waiting = await api<AgentTaskListResponse>('/tasks?waiting=true');
    expect(waiting.status).toBe(200);
    expect(waiting.body.items.find((item) => item.id === task.id)?.waitingMessages).toBe(1);
    expect(waiting.body.items.every((item) => item.waitingMessages > 0)).toBe(true);
    expect((await api('/tasks?waiting=false')).status).toBe(400);
    const during = (await api<AgentTaskSummaryResponse>('/tasks/summary')).body;
    expect(during.waitingMessages).toBe(before.waitingMessages + 1);
    expect(during).toMatchObject({ proposed: expect.any(Number), waitingMessagesOverdue: expect.any(Number), closedWithoutAnswerRecent: expect.any(Number) });
    expect((await api<AgentTaskDetailResponse>(`/tasks/${task.id}`)).body.waitingMessages).toBe(1);

    const answer = 'Secondo i dati non lo so ancora: le conto nel prossimo passo.';
    const second = await completedUpdate(task.id, minutes(1), {
      ...OUTPUT,
      replies: [
        { messageRef: 'M2', answer },
        { messageRef: 'M1', answer: 'Ricevuto.' },
      ],
    });
    const notes = await api<AgentTaskNoteListResponse>(`/tasks/${task.id}/notes`);
    const byId = new Map(notes.body.items.map((item) => [item.id, item]));
    expect(byId.get(message.body.id)).toMatchObject({ answerState: 'answered', answer: { reportId: second, text: answer } });
    expect(byId.get(plain.body.id)).toMatchObject({ answerState: 'answered', answer: { reportId: second, text: 'Ricevuto.' } });
    expect((await api<AgentTaskSummaryResponse>('/tasks/summary')).body.waitingMessages).toBe(before.waitingMessages);
    expect((await api<AgentTaskListResponse>('/tasks?waiting=true')).body.items.some((item) => item.id === task.id)).toBe(false);

    const timeline = await api<AgentTaskTimelineResponse>(`/tasks/${task.id}/timeline?limit=10`);
    expect(timeline.status).toBe(200);
    expect(timeline.body.total).toBe(4);
    expect(timeline.body.items.map((item) => item.kind)).toEqual(['update', 'message', 'message', 'update']);
    const latest = timeline.body.items[0];
    expect(latest?.kind === 'update' ? latest.update : null).toMatchObject({
      id: second,
      status: 'completed',
      checksPassed: true,
      questions: ['Vanno tutte nella stessa categoria?'],
      replies: [
        { messageRef: 'M2', noteId: message.body.id, answer, recorded: true },
        { messageRef: 'M1', noteId: plain.body.id, answer: 'Ricevuto.', recorded: true },
      ],
    });
    const page = await api<AgentTaskTimelineResponse>(`/tasks/${task.id}/timeline?limit=2&offset=2`);
    expect(page.body.items.map((item) => item.kind)).toEqual(['message', 'update']);
  });

  it("cronologia e note di un'altra azienda o con un id non valido ⇒ 404", async () => {
    const task = await newTask();
    expect((await api(`/tasks/${task.id}/timeline`, { session: h.sessionB })).status).toBe(404);
    expect((await api(`/tasks/${missingId()}/timeline`)).status).toBe(404);
    expect((await api('/tasks/non-un-id/timeline')).status).toBe(404);
    expect((await api(`/tasks/${task.id}/timeline`, { session: null })).status).toBe(401);
    const summaryB = await api<AgentTaskSummaryResponse>('/tasks/summary', { session: h.sessionB });
    expect(summaryB.body).toMatchObject({ waitingMessages: 0, waitingMessagesOverdue: 0 });
  });
});
