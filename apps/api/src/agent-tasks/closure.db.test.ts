import { randomUUID } from 'node:crypto';
import {
  type AgentOverviewResponse,
  type AgentTaskDetailResponse,
  type AgentTaskListResponse,
  type AgentTaskNoteListResponse,
  type AgentTaskSummaryResponse,
  type AgentTaskUpdateOutput,
  checkAgentTaskUpdate,
  type ErrorResponse,
} from '@iconweave/contracts';
import { payloadHash } from '@iconweave/core';
import { and, eq, readAgentTaskUpdateFacts, recordAgentTaskNoteAnswersSafely, schema, sql } from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, missingId, NOW, startHarness } from '../testing/crm-harness.js';

// Chiusura proposta dall'agente (puntata 91) via HTTP, su PostgreSQL reale: la proposta nella scheda, il segno e il filtro
// nell'elenco, lo stesso numero in riepilogo e «Squadra», accettazione e rinvio con la versione attesa, le decisioni in
// corsa, i 409 in parole, l'isolamento tra aziende (404). Nessuna azione né consenso nasce da una decisione.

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


const CLOSING: AgentTaskUpdateOutput = {
  ...OUTPUT,
  questions: [],
  suggestedStatus: 'da_chiudere',
  suggestedStatusReason: 'Risulta concluso.',
  closure: { results: [{ text: 'Le uscite risultano classificate.', refs: ['U1'] }], leftOpen: [] },
};

/** Compito con un aggiornamento («U1») e poi la proposta di chiusura; restituisce compito e rapporto della proposta. */
async function proposed(): Promise<{ task: AgentTaskDetailResponse; reportId: string }> {
  const task = await newTask();
  await completedUpdate(task.id, minutes(1));
  return { task, reportId: await completedUpdate(task.id, minutes(2), CLOSING) };
}

async function decide(kind: 'accept' | 'decline', taskId: string, reportId: string, over: Record<string, unknown> = {}, session?: string | null) {
  await h.setNow(minutes(3).toISOString());
  const reply = await api<Reply<AgentTaskDetailResponse>>(`/tasks/${taskId}/closure/${kind}`, {
    body: { reportId, expectedVersion: 1, ...(kind === 'decline' ? { reason: 'Mancano le uscite di dicembre.' } : {}), ...over },
    ...(session === undefined ? {} : { session }),
  });
  await h.resetNow();
  return reply;
}

describe('domande senza risposta via HTTP (puntata 92)', () => {
  it('segno nell’elenco e nella scheda, filtro `?questions=open`; una risposta le toglie; con una chiusura in attesa vale quella', async () => {
    const open = async () => (await api<AgentTaskListResponse>('/tasks?questions=open')).body;
    const before = (await open()).total;
    const task = await newTask();
    expect(task.questionsOpen).toBe(false);
    await completedUpdate(task.id, minutes(1));
    expect((await api<AgentTaskDetailResponse>(`/tasks/${task.id}`)).body).toMatchObject({ questionsOpen: true, closurePending: false });
    const list = await open();
    expect(list.total).toBe(before + 1);
    expect(list.items.every((item) => item.questionsOpen)).toBe(true);
    expect(list.items.map((item) => item.id)).toContain(task.id);
    // Si combina con gli altri filtri; valori sbagliati rifiutati; l'altra azienda non vede nulla.
    expect((await api<AgentTaskListResponse>('/tasks?questions=open&agentKey=cto')).body.total).toBe(0);
    expect((await api<Reply<object>>('/tasks?questions=true'))).toMatchObject({ status: 400, body: { field: 'questions' } });
    expect((await api<AgentTaskListResponse>('/tasks?questions=open', { session: h.sessionB })).body).toMatchObject({ total: 0, items: [] });
    await completedUpdate(task.id, minutes(2), { ...CLOSING, questions: ['Va bene così?'] });
    expect((await api<AgentTaskDetailResponse>(`/tasks/${task.id}`)).body).toMatchObject({ questionsOpen: false, closurePending: true });
    expect((await api<AgentTaskListResponse>('/tasks?questions=open&closure=pending')).body.total).toBe(0);

    const answered = await newTask();
    await completedUpdate(answered.id, minutes(1));
    await h.setNow(minutes(3).toISOString());
    expect((await api(`/tasks/${answered.id}/notes`, { body: { body: 'Sì, la stessa.' } })).status).toBe(201);
    await h.resetNow();
    expect((await api<AgentTaskDetailResponse>(`/tasks/${answered.id}`)).body.questionsOpen).toBe(false);
    expect((await open()).total).toBe(before);
  });
});

describe('chiusura proposta via HTTP', () => {
  it('scheda, segno, filtro, riepilogo e squadra dicono la stessa cosa', async () => {
    const before = (await api<AgentTaskSummaryResponse>('/tasks/summary')).body.closuresPending;
    const plain = await newTask();
    expect((await api<AgentTaskDetailResponse>(`/tasks/${plain.id}`)).body).toMatchObject({ closure: null, closurePending: false });
    const { task, reportId } = await proposed();
    const detail = (await api<AgentTaskDetailResponse>(`/tasks/${task.id}`)).body;
    expect(detail).toMatchObject({ status: 'open', version: 1, closurePending: true, closure: { reportId, state: 'pending', canAccept: true, leftOpen: [], warnings: [] } });
    expect(detail.closure?.results[0]?.refs[0]).toMatchObject({ ref: 'U1', kind: 'update', id: expect.any(String) });
    const filtered = (await api<AgentTaskListResponse>('/tasks?closure=pending')).body;
    expect(filtered.total).toBe(before + 1);
    expect(filtered.items.every((item) => item.closurePending)).toBe(true);
    expect(filtered.items.some((item) => item.id === task.id)).toBe(true);
    expect((await api<AgentTaskListResponse>('/tasks?closure=pending&agentKey=cto')).body.total).toBe(0);
    expect((await api('/tasks?closure=true')).status).toBe(400);
    expect((await api<AgentTaskSummaryResponse>('/tasks/summary')).body.closuresPending).toBe(before + 1);
    const team = (await api<AgentOverviewResponse>('/agents/overview')).body.agents;
    expect(team.reduce((sum, agent) => sum + agent.closuresToDecide, 0)).toBe(before + 1);
    expect(team.find((agent) => agent.agentKey === 'cfo')?.signals).toContain('CLOSURES_TO_DECIDE');
    // L'altra azienda non vede nulla.
    expect((await api<AgentTaskListResponse>('/tasks?closure=pending', { session: h.sessionB })).body).toMatchObject({ total: 0, items: [] });
    expect((await api<AgentTaskSummaryResponse>('/tasks/summary', { session: h.sessionB })).body.closuresPending).toBe(0);
  });

  it('accettare chiude il compito e la storia dice quale proposta; nessuna azione né consenso', async () => {
    const { task, reportId } = await proposed();
    const reply = await decide('accept', task.id, reportId);
    expect(reply.status, JSON.stringify(reply.body)).toBe(200);
    expect(reply.body).toMatchObject({ status: 'done', version: 2, closurePending: false, closure: { state: 'accepted', canAccept: false, decidedAt: minutes(3).toISOString() } });
    expect(reply.body.transitions.at(-1)).toMatchObject({ toStatus: 'done', closureReportId: reportId });
    expect(reply.body.transitions[0]?.closureReportId).toBeNull();
    const again = await decide('accept', task.id, reportId, { expectedVersion: 2 });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('AGENT_TASK_CLOSURE_NOT_PENDING');
    const [n] = await h.db.execute<{ n: number }>(sql`select ((select count(*) from approvals where organization_id = ${h.organizationA}) + (select count(*) from external_action_ledger where organization_id = ${h.organizationA}))::int as n`);
    expect(n?.n).toBe(0);
  });

  it('«non ancora»: messaggio che aspetta una risposta, compito com’è; motivo obbligatorio', async () => {
    const { task, reportId } = await proposed();
    const empty = await decide('decline', task.id, reportId, { reason: '  ' });
    expect(empty.status).toBe(400);
    expect((await api<AgentTaskNoteListResponse>(`/tasks/${task.id}/notes`)).body.items).toEqual([]);
    const reply = await decide('decline', task.id, reportId);
    expect(reply.status, JSON.stringify(reply.body)).toBe(200);
    expect(reply.body).toMatchObject({ status: 'open', version: 1, waitingMessages: 1, closurePending: false, closure: { state: 'declined', declineReason: 'Mancano le uscite di dicembre.' } });
    const notes = (await api<AgentTaskNoteListResponse>(`/tasks/${task.id}/notes`)).body.items;
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ body: 'Mancano le uscite di dicembre.', replyToReportId: reportId, expectsAnswer: true, declinesClosure: true, answerState: 'waiting' });
    // Un messaggio normale in risposta alla stessa proposta non è un rinvio.
    const plain = await api<{ declinesClosure: boolean }>(`/tasks/${task.id}/notes`, { body: { body: 'Altro', replyToReportId: reportId } });
    expect(plain.body.declinesClosure).toBe(false);
  });

  it('un messaggio la supera: 409 e nulla cambia; versione sbagliata e corpo non valido', async () => {
    const { task, reportId } = await proposed();
    const wrongVersion = await decide('accept', task.id, reportId, { expectedVersion: 5 });
    expect(wrongVersion.status).toBe(409);
    expect(wrongVersion.body.code).toBe('AGENT_TASK_VERSION_CONFLICT');
    expect((await decide('accept', task.id, 'non-un-id')).status).toBe(400);
    expect((await decide('accept', task.id, missingId())).body.code).toBe('AGENT_TASK_CLOSURE_NOT_PENDING');
    await h.setNow(minutes(3).toISOString());
    await api(`/tasks/${task.id}/notes`, { body: { body: 'Aspetta' } });
    await h.resetNow();
    for (const kind of ['accept', 'decline'] as const) {
      const reply = await decide(kind, task.id, reportId);
      expect(reply.status).toBe(409);
      expect(reply.body.code).toBe('AGENT_TASK_CLOSURE_NOT_PENDING');
    }
    expect((await api<AgentTaskDetailResponse>(`/tasks/${task.id}`)).body).toMatchObject({ status: 'open', closurePending: false, closure: { state: 'superseded' } });
  });

  it('decisioni in corsa: una sola vince', async () => {
    const { task, reportId } = await proposed();
    await h.setNow(minutes(3).toISOString());
    const body = { reportId, expectedVersion: 1 };
    const replies = await Promise.all([
      api(`/tasks/${task.id}/closure/accept`, { body }),
      api(`/tasks/${task.id}/closure/decline`, { body: { ...body, reason: 'Manca qualcosa' } }),
      api(`/tasks/${task.id}/closure/accept`, { body }),
    ]);
    await h.resetNow();
    expect(replies.map((reply) => reply.status).sort()).toEqual([200, 409, 409]);
  });

  it('altra azienda, id non valido, senza sessione', async () => {
    const { task, reportId } = await proposed();
    for (const kind of ['accept', 'decline'] as const) {
      expect((await decide(kind, task.id, reportId, {}, h.sessionB)).status).toBe(404);
      expect((await decide(kind, missingId(), reportId)).status).toBe(404);
      expect((await decide(kind, 'non-un-id', reportId)).status).toBe(404);
      expect((await decide(kind, task.id, reportId, {}, null)).status).toBe(401);
    }
    expect((await api<AgentTaskDetailResponse>(`/tasks/${task.id}`)).body.closure?.state).toBe('pending');
  });
});
