import {
  type AgentReportResponse,
  type AgentTaskDetailResponse,
  type AgentTaskListResponse,
  type AgentTaskSubtaskProposal,
  type AgentTaskTimelineResponse,
  type AgentTaskUpdateOutput,
  checkAgentTaskUpdate,
  type ErrorResponse,
  type ModelCatalogEntryResponse,
} from '@iconweave/contracts';
import type { JsonObject } from '@iconweave/core';
import {
  and,
  applySubtaskProposals,
  claimAgentReport,
  eq,
  finishAgentReport,
  readAgentTaskUpdateFacts,
  recordDeniedModelCall,
  requestAgentReport,
  schema,
} from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, missingId, NOW, startHarness } from '../testing/crm-harness.js';

// Sotto-compiti via HTTP (puntata 88), su PostgreSQL reale: `parentTaskId` alla creazione con gli errori sul campo, padre e
// figli nella scheda con la spesa della famiglia, conteggi e filtri nell'elenco, proposte del CEO nella scheda del suo
// aggiornamento e nella conversazione, chiusura di un padre con figli aperti (né bloccata né a cascata), isolamento (404).

let h: Harness;
let api: Api;
let entryId = '';

type Detail = AgentTaskDetailResponse & ErrorResponse;

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
  const created = await api<ModelCatalogEntryResponse>('/models/catalog', {
    method: 'POST',
    body: {
      key: 'sotto-eu',
      label: 'Modello europeo',
      route: 'anthropic_bedrock',
      modelId: 'eu.anthropic.fable-5-2',
      routeConfig: { awsRegion: 'eu-central-1' },
      retention: 'zero',
      dpa: true,
      inputPricePerMTok: '3',
      outputPricePerMTok: '15',
      priceCurrency: 'USD',
      pricesAsOf: '2026-11-17',
      capabilities: { structuredOutput: true, maxContextTokens: 200000 },
    },
  });
  entryId = created.body.id;
});

afterAll(async () => {
  await h?.close();
});

async function create(body: Record<string, unknown> = {}, session?: string): Promise<AgentTaskDetailResponse> {
  const reply = await api<AgentTaskDetailResponse>('/tasks', {
    body: { agentKey: 'ceo', title: 'Preparare il lancio', description: 'Coordinare i reparti.', ...body },
    ...(session ? { session } : {}),
  });
  expect(reply.status, JSON.stringify(reply.body)).toBe(201);
  return reply.body;
}

/** Aggiornamento del CEO completato come lo scrive il worker, con le proposte di sotto-compiti. */
async function ceoUpdate(parentId: string, proposals: AgentTaskSubtaskProposal[]): Promise<string> {
  const now = new Date(NOW);
  const organizationId = h.organizationA;
  const report = await requestAgentReport(h.db, async () => undefined, { organizationId, userId: h.userA, taskKey: 'ceo.task_update', agentTaskId: parentId, now });
  const facts = await readAgentTaskUpdateFacts(h.db, { organizationId, now, agentTaskId: parentId, agentKey: 'ceo', requestedAt: now });
  await claimAgentReport(h.db, { organizationId, reportId: report.id, input: facts as unknown as JsonObject, now });
  const output: AgentTaskUpdateOutput = {
    summary: 'Il lancio va avanti.',
    progress: 'Manca una parte.',
    nextStep: 'Dividere il lavoro.',
    questions: [],
    obstacles: [],
    suggestedStatus: 'continua',
    suggestedStatusReason: 'Va avanti.',
    closure: null,
    proposedEmail: null,
    replies: [],
    proposedSubtasks: proposals,
  };
  const checks = checkAgentTaskUpdate(output, facts);
  const [agent] = await h.db.select({ id: schema.agents.id }).from(schema.agents).where(and(eq(schema.agents.organizationId, organizationId), eq(schema.agents.key, 'ceo')));
  const callId = await recordDeniedModelCall(h.db, { organizationId, agentKey: 'ceo', taskKey: 'ceo.task_update', denyCode: 'MODEL_NOT_ASSIGNED', agentId: agent?.id as string, now });
  await finishAgentReport(h.db, {
    organizationId,
    reportId: report.id,
    now,
    outcome: {
      status: 'completed', output, modelCallIds: [callId], modelEntryId: entryId, region: 'eu', forced: false, estimatedCost: '0.0000', currency: 'EUR',
      outputChecks: checks as unknown as JsonObject,
    },
    onCompleted: async (tx) => {
      await applySubtaskProposals(tx, { organizationId, reportId: report.id, now, parentTaskId: parentId, proposals, checksPassed: checks.passed });
    },
  });
  return report.id;
}

describe('creazione con il padre', () => {
  it('il sotto-compito nasce col padre; padre e figli nella scheda; spesa della famiglia', async () => {
    const parent = await create();
    const child = await create({ agentKey: 'cfo', title: 'Stimare i costi', parentTaskId: parent.id });
    expect(child).toMatchObject({ parentTaskId: parent.id, parent: { id: parent.id, title: 'Preparare il lancio', agentKey: 'ceo', status: 'open' }, children: [], canHaveChildren: false });
    const detail = await api<AgentTaskDetailResponse>(`/tasks/${parent.id}`);
    expect(detail.body).toMatchObject({
      parentTaskId: null,
      parent: null,
      canHaveChildren: true,
      childCounts: { total: 1, open: 1, byStatus: { open: 1 } },
      familySpending: { chargedEur: '0.0000', reservedEur: '0.0000', children: 1 },
    });
    expect(detail.body.children).toMatchObject([{ id: child.id, agentKey: 'cfo', title: 'Stimare i costi', status: 'open', openedByDelegation: false, lastUpdate: null }]);
  });

  it('errori sul campo: già figlio, stesso agente, concluso, inesistente o di un’altra azienda', async () => {
    const parent = await create();
    const child = await create({ agentKey: 'cfo', parentTaskId: parent.id });
    const fail = (body: Record<string, unknown>) => api<ErrorResponse>('/tasks', { body: { agentKey: 'cmo', title: 'T', description: 'D', ...body } });
    expect((await fail({ parentTaskId: child.id })).body).toMatchObject({ statusCode: 422, code: 'AGENT_TASK_PARENT_NOT_ALLOWED', field: 'parentTaskId' });
    expect((await fail({ parentTaskId: parent.id, agentKey: 'ceo' })).body).toMatchObject({ statusCode: 422, code: 'AGENT_TASK_PARENT_NOT_ALLOWED', field: 'agentKey' });
    expect((await fail({ parentTaskId: missingId() })).body).toMatchObject({ statusCode: 422, field: 'parentTaskId' });
    const foreign = await create({}, h.sessionB);
    expect((await fail({ parentTaskId: foreign.id })).body).toMatchObject({ statusCode: 422, field: 'parentTaskId' });
    expect((await fail({ parentTaskId: 'non-un-id' })).status).toBe(400);
    const closed = await create();
    await api(`/tasks/${closed.id}/transitions`, { body: { to: 'cancelled', expectedVersion: 1, reason: 'Non serve' } });
    expect((await fail({ parentTaskId: closed.id })).body).toMatchObject({ statusCode: 422, code: 'AGENT_TASK_PARENT_NOT_ALLOWED', field: 'parentTaskId' });
    // Cambiare l'agente del figlio in quello del padre: rifiutato sul campo.
    const patched = await api<ErrorResponse>(`/tasks/${child.id}`, { method: 'PATCH', body: { expectedVersion: 1, agentKey: 'ceo' } });
    expect(patched.body).toMatchObject({ statusCode: 422, code: 'AGENT_TASK_PARENT_NOT_ALLOWED', field: 'agentKey' });
  });

  it('elenco: conteggi dei figli, filtro per padre e compiti principali; altra azienda non li vede', async () => {
    const parent = await create({ title: 'Padre elenco' });
    const one = await create({ agentKey: 'cfo', title: 'Figlio uno', parentTaskId: parent.id });
    await create({ agentKey: 'cmo', title: 'Figlio due', parentTaskId: parent.id });
    const byParent = await api<AgentTaskListResponse>(`/tasks?parentTaskId=${parent.id}`);
    expect(byParent.body.items.map((item) => item.title).sort()).toEqual(['Figlio due', 'Figlio uno']);
    const top = await api<AgentTaskListResponse>('/tasks?topLevel=true&limit=1000');
    expect(top.body.items.every((item) => item.parentTaskId === null)).toBe(true);
    expect(top.body.items.find((item) => item.id === parent.id)?.childCounts).toMatchObject({ total: 2, open: 2 });
    expect(top.body.items.some((item) => item.id === one.id)).toBe(false);
    expect((await api<AgentTaskListResponse>(`/tasks?parentTaskId=${parent.id}`, { session: h.sessionB })).body.items).toEqual([]);
    expect((await api(`/tasks/${parent.id}`, { session: h.sessionB })).status).toBe(404);
    expect((await api<ErrorResponse>('/tasks?topLevel=false')).status).toBe(400);
  });

  it('chiudere o annullare un padre con figli aperti non è bloccato e non li chiude; il conteggio lo dice', async () => {
    const parent = await create({ title: 'Padre da chiudere' });
    const child = await create({ agentKey: 'cfo', parentTaskId: parent.id });
    const moved = await api<Detail>(`/tasks/${parent.id}/transitions`, { body: { to: 'done', expectedVersion: 1 } });
    expect(moved.status).toBe(200);
    expect(moved.body).toMatchObject({ status: 'done', childCounts: { open: 1 }, canHaveChildren: false });
    expect((await api<AgentTaskDetailResponse>(`/tasks/${child.id}`)).body).toMatchObject({ status: 'open', parent: { status: 'done' } });
  });
});

describe('proposte del CEO', () => {
  it('nella scheda dell’aggiornamento e nella conversazione, con l’esito; il figlio rimanda al padre', async () => {
    const parent = await create({ title: 'Padre con proposte' });
    const reportId = await ceoUpdate(parent.id, [
      // Un titolo diverso dal figlio «Stimare i costi» ancora aperto, altrimenti sarebbe simile (puntata 105).
      { agentKey: 'cfo', title: 'Ricostruire il budget del lancio', description: 'Fare la stima.', reason: 'Serve al lancio.' },
      { agentKey: 'ceo', title: 'Per me', description: 'Fare io.', reason: 'Serve.' },
    ]);
    const report = await api<AgentReportResponse>(`/agent-reports/${reportId}`);
    expect(report.body.taskProposals?.map((p) => [p.position, p.agentKey, p.outcome, p.discardReason, p.parentTaskId, p.openedByDelegation])).toEqual([
      [1, 'cfo', 'created', null, parent.id, false],
      [2, 'ceo', 'discarded', 'AGENT_NOT_ALLOWED', parent.id, null],
    ]);
    const timeline = await api<AgentTaskTimelineResponse>(`/tasks/${parent.id}/timeline`);
    const update = timeline.body.items.find((item) => item.kind === 'update');
    expect(update?.kind === 'update' ? update.update.subtaskProposals.map((p) => p.outcome) : null).toEqual(['created', 'discarded']);
    const childId = report.body.taskProposals?.[0]?.agentTaskId as string;
    const child = await api<AgentTaskDetailResponse>(`/tasks/${childId}`);
    expect(child.body).toMatchObject({ status: 'proposed', origin: 'ceo', parentTaskId: parent.id, parent: { id: parent.id } });
    expect((await api(`/agent-reports/${reportId}`, { session: h.sessionB })).status).toBe(404);
    expect((await api(`/tasks/${childId}`, { session: h.sessionB })).status).toBe(404);
  });
});
