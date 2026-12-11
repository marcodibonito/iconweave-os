import {
  type AgentTaskDetailResponse,
  type AgentTaskListResponse,
  checkTaskPlanning,
  type DelegationsResponse,
  type DelegationUseListResponse,
  type ErrorResponse,
  type ModelCatalogEntryResponse,
  type PolicyResponse,
  type TaskPlanningOutput,
} from '@iconweave/contracts';
import type { JsonObject } from '@iconweave/core';
import { and, applyTaskProposals, claimAgentReport, eq, finishAgentReport, readTaskPlanningFacts, recordDeniedModelCall, requestAgentReport, schema } from '@iconweave/database';
import { useTaskDelegation } from '@iconweave/integrations';
import { signGateForTests } from '@iconweave/integrations/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, startHarness } from '../testing/crm-harness.js';

// Deleghe a gradi via HTTP (puntata 80), su PostgreSQL reale: attività e gate, concessione da `POST /policy/changes` con i
// rifiuti, stato e conteggi calcolati, usi a pagine, delega nel compito, presa in carico, isolamento tra aziende. Il rapporto
// del CEO è chiuso come lo chiude il worker, senza chiamare modelli. Orologio nel 2031.

let h: Harness;
let api: Api;
let entryId = '';
let now = new Date('2031-03-10T09:00:00.000Z');
const OTHER_ID = '33333333-3333-4333-8333-333333333333';
const delegation = {
  agentKey: 'ceo', activity: 'task.open', targetAgents: ['cmo', 'cfo'], maxPerDay: 1, maxCostCentsPerTask: 200, plafondCents: 1000,
  heartbeatAllowed: false, expiresAt: '2031-03-24T09:00:00.000Z', stopAfterCancelled: 2,
};

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
  await h.setNow(now.toISOString());
  const created = await api<ModelCatalogEntryResponse>('/models/catalog', {
    body: {
      key: 'deleghe-eu', label: 'Modello europeo', route: 'anthropic_bedrock', modelId: 'eu.anthropic.fable-5-2', routeConfig: { awsRegion: 'eu-central-1' }, retention: 'zero', dpa: true,
      inputPricePerMTok: '3', outputPricePerMTok: '15', priceCurrency: 'USD', pricesAsOf: '2026-11-17', capabilities: { structuredOutput: true, maxContextTokens: 200000 },
    },
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  entryId = created.body.id;
});
afterAll(async () => {
  await h?.close();
});

const overview = async (session?: string) => (await api<DelegationsResponse>('/delegations', session ? { session } : {})).body;
const change = async (command: unknown, session?: string) =>
  api<PolicyResponse & ErrorResponse>('/policy/changes', {
    body: { expectedVersion: (await overview(session)).policyVersion, command, reason: 'Prova', evidence: 'Verbale G2' },
    ...(session ? { session } : {}),
  });

async function plan(titles: string[]): Promise<string[]> {
  const organizationId = h.organizationA;
  const report = await requestAgentReport(h.db, async () => undefined, { organizationId, userId: h.userA, taskKey: 'ceo.task_planning', now });
  const facts = await readTaskPlanningFacts(h.db, { organizationId, now });
  await claimAgentReport(h.db, { organizationId, reportId: report.id, input: facts as unknown as JsonObject, now });
  const output: TaskPlanningOutput = {
    summary: 'Proposte.', status: 'ok', notes: [],
    proposals: titles.map((title) => ({ agentKey: 'cfo' as const, title, description: 'Da fare.', reason: 'Serve.', linkRef: null })),
  };
  const checks = checkTaskPlanning(output, facts);
  const [agent] = await h.db.select({ id: schema.agents.id }).from(schema.agents).where(and(eq(schema.agents.organizationId, organizationId), eq(schema.agents.key, 'ceo')));
  const callId = await recordDeniedModelCall(h.db, { organizationId, agentKey: 'ceo', taskKey: 'ceo.task_planning', denyCode: 'MODEL_NOT_ASSIGNED', agentId: agent?.id as string, now });
  const ids: string[] = [];
  await finishAgentReport(h.db, {
    organizationId, reportId: report.id, now,
    outcome: { status: 'completed', output, modelCallIds: [callId], modelEntryId: entryId, region: 'eu', forced: false, estimatedCost: '0.0100', currency: 'USD', outputChecks: checks as unknown as JsonObject },
    onCompleted: async (tx) => {
      const rows = await applyTaskProposals(tx, { organizationId, reportId: report.id, now, facts, output, checks }, { delegate: useTaskDelegation });
      ids.push(...rows.flatMap((row) => (row.agentTaskId ? [row.agentTaskId] : [])));
    },
  });
  return ids;
}

describe('deleghe via HTTP', () => {
  it('sessione obbligatoria; attività, gate e valori proposti senza nessuna delega', async () => {
    expect((await api('/delegations', { session: null })).status).toBe(401);
    expect((await api('/delegations/uses', { session: null })).status).toBe(401);
    const body = await overview();
    expect(body).toMatchObject({ policyVersion: 0, policyValid: true, emergencyStop: false, delegations: [], heldTasks: { count: 0, items: [] }, maxDays: 30, proposed: { maxPerDay: 1 } });
    expect(body.activities.map((a) => [a.key, a.grade, a.available, a.gatesOk, a.gates.map((g) => [g.gateKey, g.state])])).toEqual([
      ['task.open', 'B', true, false, [['G2', 'no_decision']]],
      ['initiative.draft', 'C', false, false, [['G3', 'no_decision']]],
      ['research.start', 'D', false, false, [['G4', 'no_decision'], ['G5', 'no_decision']]],
    ]);
    expect((await api<PolicyResponse>('/policy')).body.delegations).toEqual([]);
  });

  it('rifiuti della concessione, con codice, campo e gate mancanti', async () => {
    expect(await change({ kind: 'grant_delegation', delegation })).toMatchObject({ status: 422, body: { code: 'DELEGATION_GATE_MISSING', missingGates: ['G2'] } });
    for (const gateKey of ['G2', 'G3', 'G4', 'G5']) await signGateForTests(h.db, { organizationId: h.organizationA, userId: h.userA, gateKey, decision: 'go', reviewOn: '2031-06-30' });
    // Firmare non concede nulla, e le attività non disponibili restano tali anche con tutti i gate.
    expect((await overview()).delegations).toEqual([]);
    for (const activity of ['initiative.draft', 'research.start']) {
      expect(await change({ kind: 'grant_delegation', delegation: { ...delegation, activity } })).toMatchObject({ status: 422, body: { code: 'DELEGATION_ACTIVITY_UNAVAILABLE' } });
    }
    expect(await change({ kind: 'grant_delegation', delegation: { ...delegation, agentKey: 'cfo' } })).toMatchObject({ status: 422, body: { code: 'DELEGATION_AGENT_NOT_ALLOWED' } });
    expect(await change({ kind: 'grant_delegation', delegation: { ...delegation, expiresAt: '2031-04-30T00:00:00.000Z' } })).toMatchObject({ status: 422, body: { code: 'DELEGATION_EXPIRY_INVALID' } });
    expect((await change({ kind: 'grant_delegation', delegation: { ...delegation, maxPerDay: 99 } })).status).toBe(400);
    expect((await change({ kind: 'grant_delegation', delegation: { ...delegation, id: OTHER_ID } })).status).toBe(400);
    expect(await change({ kind: 'revoke_delegation', delegationId: OTHER_ID })).toMatchObject({ status: 404, body: { code: 'DELEGATION_NOT_FOUND' } });
  });

  let delegationId = '';
  let opened = '';
  let denied = '';
  it('concessa, usata e contata; la seconda è un conflitto', async () => {
    const granted = await change({ kind: 'grant_delegation', delegation });
    expect(granted.status, JSON.stringify(granted.body)).toBeLessThan(300);
    expect((await change({ kind: 'grant_delegation', delegation })).body.code).toBe('DELEGATION_EXISTS');
    const [before] = (await overview()).delegations;
    delegationId = before?.id ?? '';
    expect(before).toMatchObject({ grade: 'B', invalid: null, missingGates: [], nextUseBlockedBy: null, usage: { openedToday: 0, remainingToday: 1, residualCents: 1000, cancelledBeforeStop: 2 } });
    [opened, denied] = (await plan(['Aperto', 'Negato'])) as [string, string];
    expect((await overview()).delegations[0]).toMatchObject({
      invalid: null, nextUseBlockedBy: 'DAILY_LIMIT_REACHED', usage: { openedToday: 1, remainingToday: 0, committedCents: 200, residualCents: 800, opened: 1, cancelled: 0 },
    });
    const list = await api<DelegationUseListResponse>('/delegations/uses?limit=1');
    expect(list.body).toMatchObject({ total: 2, limit: 1, offset: 0 });
    const allowed = await api<DelegationUseListResponse>(`/delegations/uses?outcome=allowed&delegationId=${delegationId}`);
    expect(allowed.body.items).toMatchObject([{ code: 'DELEGATION_ALLOWED', committedCents: 200, targetAgentKey: 'cfo', task: { id: opened, title: 'Aperto', status: 'open' }, takenOverAt: null }]);
    expect((await api('/delegations/uses?outcome=boh')).status).toBe(400);
  });

  it('delega nel compito, in elenco e in scheda', async () => {
    const list = await api<AgentTaskListResponse>('/tasks');
    const byId = new Map(list.body.items.map((t) => [t.id, t.delegation]));
    expect(byId.get(opened)).toMatchObject({ outcome: 'allowed', delegationId, committedCents: 200, hold: 'HEARTBEAT_NOT_ALLOWED', takenOver: null, canTakeOver: true });
    expect(byId.get(denied)).toMatchObject({ outcome: 'denied', code: 'DAILY_LIMIT_REACHED', hold: null, canTakeOver: false });
    // Il solo compito aperto è fermo (battito non ammesso): è nei compiti da prendere in carico, il negato no.
    expect((await overview()).heldTasks).toMatchObject({ count: 1, items: [{ id: opened, title: 'Aperto', agentKey: 'cfo', hold: 'HEARTBEAT_NOT_ALLOWED' }] });
    expect((await overview(h.sessionB)).heldTasks).toEqual({ count: 0, items: [] });
    const mine = await api<AgentTaskDetailResponse>('/tasks', { body: { agentKey: 'cfo', title: 'Mio', description: 'Da fare.' } });
    expect(mine.status, JSON.stringify(mine.body)).toBe(201);
    expect(mine.body.delegation).toBeNull();
    expect((await api(`/tasks/${mine.body.id}/take-over`, { body: { expectedVersion: 1 } })).body).toMatchObject({ code: 'AGENT_TASK_NOT_DELEGATED' });
  });

  it('presa in carico: versione, una volta sola, altra azienda 404', async () => {
    const take = (id: string, expectedVersion: number, session?: string | null) => api<AgentTaskDetailResponse & ErrorResponse>(`/tasks/${id}/take-over`, { body: { expectedVersion }, ...(session === undefined ? {} : { session }) });
    expect((await take(opened, 2, null)).status).toBe(401);
    expect((await take(opened, 2, h.sessionB)).status).toBe(404);
    expect((await take('non-un-id', 2)).status).toBe(404);
    expect(await take(opened, 1)).toMatchObject({ status: 409, body: { code: 'AGENT_TASK_VERSION_CONFLICT', field: 'expectedVersion' } });
    expect((await take(opened, 0)).status).toBe(400);
    expect(await take(opened, 2)).toMatchObject({ status: 200, body: { version: 3, delegation: { hold: null, canTakeOver: false, takenOver: { by: h.userA } } } });
    expect(await take(opened, 3)).toMatchObject({ status: 409, body: { code: 'AGENT_TASK_ALREADY_TAKEN_OVER' } });
    expect((await overview()).heldTasks.count).toBe(0);
    const audit = await api<{ items: { kind: string }[] }>('/audit-events?kind=agent_task_taken_over');
    expect(audit.status, JSON.stringify(audit.body)).toBe(200);
    expect(audit.body.items).toHaveLength(1);
  });

  it('arresto, No-Go, sospensione e revoca nello stato calcolato', async () => {
    now = new Date('2031-03-11T09:00:00.000Z');
    await h.setNow(now.toISOString());
    const state = async () => (await overview()).delegations[0];
    expect(await state()).toMatchObject({ invalid: null, nextUseBlockedBy: null });
    await api('/company/emergency-stop', { body: { reason: 'Prova' } });
    expect(await state()).toMatchObject({ invalid: null, nextUseBlockedBy: 'EMERGENCY_STOP' });
    await api('/company/emergency-stop/resume', { body: { reason: 'Prova' } });
    // «Delega fino a» del verbale: il giorno stesso vale, dal giorno dopo no, con la data nella risposta.
    const g2 = async () => (await overview()).activities[0]?.gates[0];
    expect(await g2()).toMatchObject({ state: 'ok', delegationUntil: null });
    await signGateForTests(h.db, { organizationId: h.organizationA, userId: h.userA, gateKey: 'G2', decision: 'go', reviewOn: '2031-06-30', delegationUntil: '2031-03-11' });
    expect(await g2()).toMatchObject({ state: 'ok', delegationUntil: '2031-03-11' });
    await h.setNow('2031-03-11T23:00:00.000Z');
    expect(await g2()).toMatchObject({ state: 'delegation_ended', decision: 'go', delegationUntil: '2031-03-11' });
    expect(await state()).toMatchObject({ invalid: 'GATE_MISSING', missingGates: ['G2'], nextUseBlockedBy: 'GATE_MISSING' });
    await h.setNow(now.toISOString());
    await signGateForTests(h.db, { organizationId: h.organizationA, userId: h.userA, gateKey: 'G2', decision: 'no_go', reviewOn: '2031-06-30' });
    expect(await state()).toMatchObject({ invalid: 'GATE_MISSING', missingGates: ['G2'], nextUseBlockedBy: 'GATE_MISSING' });
    expect((await change({ kind: 'suspend_delegation', delegationId, reason: 'Pausa' })).status).toBeLessThan(300);
    expect(await state()).toMatchObject({ invalid: 'DELEGATION_SUSPENDED', suspension: { reason: 'Pausa' } });
    expect(await change({ kind: 'reactivate_delegation', delegationId })).toMatchObject({ status: 422, body: { code: 'DELEGATION_GATE_MISSING' } });
    expect((await change({ kind: 'revoke_delegation', delegationId })).body.delegations).toEqual([]);
    expect((await overview()).delegations).toEqual([]);
    expect((await api<DelegationUseListResponse>('/delegations/uses')).body.total).toBe(2);
    const versions = await api<{ items: { delegations: unknown[] }[] }>('/policy/versions');
    expect(versions.body.items.some((v) => v.delegations.length === 1)).toBe(true);
  });

  it('altra azienda: nessun uso e nessun gate', async () => {
    const other = await overview(h.sessionB);
    expect(other.delegations).toEqual([]);
    expect(other.activities[0]?.gates[0]?.state).toBe('no_decision');
    expect((await api<DelegationUseListResponse>(`/delegations/uses?delegationId=${delegationId}`, { session: h.sessionB })).body.total).toBe(0);
    expect(await change({ kind: 'revoke_delegation', delegationId }, h.sessionB)).toMatchObject({ status: 404 });
  });
});
