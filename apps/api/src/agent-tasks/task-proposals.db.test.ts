import {
  type AgentReportPreflightResponse,
  type AgentReportResponse,
  type AgentTaskDetailResponse,
  type AgentTaskSummaryResponse,
  checkTaskPlanning,
  type ErrorResponse,
  type LeadResponse,
  type ListResponse,
  type AgentTaskListResponse,
  type ModelCatalogEntryResponse,
  type PolicyResponse,
  type TaskPlanningOutput,
  type TaskPlanningProposal,
  taskPlanningStoredFactsSchema,
} from '@iconweave/contracts';
import type { JsonObject } from '@iconweave/core';
import {
  and,
  applyTaskProposals,
  claimAgentReport,
  eq,
  finishAgentReport,
  readTaskPlanningFacts,
  recordDeniedModelCall,
  requestAgentReport,
  schema,
} from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, NOW, startHarness } from '../testing/crm-harness.js';

// Proposte di compito del CEO via HTTP (migrazione 0060, Prompt 2 della puntata 62), su PostgreSQL reale: il rapporto
// completato come lo scrive il worker (nessun modello chiamato), le proposte nella scheda del rapporto con l'esito, i
// compiti proposti con il rimando al rapporto, il riepilogo per la voce «Compiti», l'accettazione con la scelta del
// battito, il rifiuto con il motivo, il tetto nella policy e l'isolamento tra aziende (404).

let h: Harness;
let api: Api;
let entryId = '';

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
  const created = await api<ModelCatalogEntryResponse>('/models/catalog', {
    method: 'POST',
    body: {
      key: 'proposte-eu',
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
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  entryId = created.body.id;
});

afterAll(async () => {
  await h?.close();
});

async function agentId(key: string): Promise<string> {
  const [agent] = await h.db
    .select({ id: schema.agents.id })
    .from(schema.agents)
    .where(and(eq(schema.agents.organizationId, h.organizationA), eq(schema.agents.key, key)));
  if (!agent) throw new Error(`agente ${key} assente`);
  return agent.id;
}

const proposal = (fields: Partial<TaskPlanningProposal> = {}): TaskPlanningProposal => ({
  agentKey: 'cfo',
  title: 'Controllare le fatture scadute',
  description: 'Guardare le rate scadute e preparare un riepilogo.',
  reason: 'Ci sono scadenze aperte.',
  linkRef: null,
  ...fields,
});

/** Rapporto `ceo.task_planning` chiuso come lo chiude il worker: proposte scritte nella stessa transazione. */
async function plan(proposals: TaskPlanningProposal[], at = 0): Promise<string> {
  const now = new Date(Date.parse(NOW) + at);
  const report = await requestAgentReport(h.db, async () => undefined, { organizationId: h.organizationA, userId: h.userA, taskKey: 'ceo.task_planning', now });
  const facts = await readTaskPlanningFacts(h.db, { organizationId: h.organizationA, now });
  expect(await claimAgentReport(h.db, { organizationId: h.organizationA, reportId: report.id, input: facts as unknown as JsonObject, now })).not.toBeNull();
  const output: TaskPlanningOutput = { summary: 'Proposte di oggi.', status: 'ok', proposals, notes: [] };
  const checks = checkTaskPlanning(output, facts);
  const callId = await recordDeniedModelCall(h.db, {
    organizationId: h.organizationA,
    agentKey: 'ceo',
    taskKey: 'ceo.task_planning',
    denyCode: 'MODEL_NOT_ASSIGNED',
    agentId: await agentId('ceo'),
    now,
  });
  const finished = await finishAgentReport(h.db, {
    organizationId: h.organizationA,
    reportId: report.id,
    now,
    outcome: {
      status: 'completed',
      output,
      modelCallIds: [callId],
      modelEntryId: entryId,
      region: 'eu',
      forced: false,
      estimatedCost: '0.0100',
      currency: 'USD',
      outputChecks: checks as unknown as JsonObject,
    },
    onCompleted: async (tx) => {
      await applyTaskProposals(tx, { organizationId: h.organizationA, reportId: report.id, now, facts, output, checks });
    },
  });
  expect(finished?.status).toBe('completed');
  return report.id;
}

type Detail = AgentTaskDetailResponse & ErrorResponse;
const move = (id: string, body: Record<string, unknown>, session?: string) =>
  api<Detail>(`/tasks/${id}/transitions`, { body, ...(session ? { session } : {}) });

describe('proposte di compito del CEO', () => {
  let reportId = '';
  let created: string[] = [];

  it('nessuna proposta ⇒ riepilogo a zero', async () => {
    const summary = await api<AgentTaskSummaryResponse>('/tasks/summary');
    expect(summary.status).toBe(200);
    expect(summary.body).toEqual({ proposed: 0, closuresPending: 0, waitingMessages: 0, waitingMessagesOverdue: 0, closedWithoutAnswerRecent: 0, questionsOpen: 0, overdue: 0 });
    expect((await api('/tasks/summary', { session: null })).status).toBe(401);
  });

  it('controllo preventivo del compito: agente ceo, dati riservati, gruppi di dati, nessun soggetto', async () => {
    const reply = await api<AgentReportPreflightResponse>('/agent-reports/preflight?taskKey=ceo.task_planning');
    expect(reply.status, JSON.stringify(reply.body)).toBe(200);
    expect(reply.body).toMatchObject({ taskKey: 'ceo.task_planning', agentKey: 'ceo', dataClass: 'confidential', subject: null, canStart: false });
    expect(reply.body.dataGroups.length).toBeGreaterThan(0);
  });

  it('il rapporto porta le proposte con l’esito; il doppione di un compito aperto è scartato', async () => {
    const owner = await api<AgentTaskDetailResponse>('/tasks', { body: { agentKey: 'cmo', title: 'Richiamare il cliente', description: 'Telefonare.' } });
    expect(owner.status).toBe(201);
    const lead = await api<LeadResponse>('/leads', { body: { legalBasis: 'Richiesta del contatto', contactName: 'Paola Rossi', companyName: 'Rossi Srl' } });
    expect(lead.status, JSON.stringify(lead.body)).toBe(201);
    const facts = await readTaskPlanningFacts(h.db, { organizationId: h.organizationA, now: new Date(NOW) });
    const leadRef = facts.linkables.leads.items.find((item) => item.title.includes('Rossi'))?.ref;
    expect(leadRef).toBeDefined();
    // I dati del modello non portano il nome del contatto.
    expect(JSON.stringify(facts)).not.toContain('Paola');

    reportId = await plan([
      proposal({ agentKey: 'cmo', title: 'Qualificare il lead nuovo', linkRef: leadRef ?? null }),
      proposal(),
      proposal({ agentKey: 'cmo', title: 'Richiamare il cliente' }),
    ]);
    const report = await api<AgentReportResponse>(`/agent-reports/${reportId}`);
    expect(report.status).toBe(200);
    // Dati inviati salvati alla versione 2 (puntata 73), riletti con lo schema salvato.
    expect(taskPlanningStoredFactsSchema.parse(report.body.input)).toMatchObject({ schemaVersion: 2, company: { approvals: { queued: 0, lastQueuedExpectedDay: null } } });
    expect(report.body.taskProposals.map((p) => [p.position, p.outcome, p.discardReason])).toEqual([
      [1, 'created', null],
      [2, 'created', null],
      [3, 'discarded', 'DUPLICATE'],
    ]);
    expect(report.body.taskProposals[0]?.link).toEqual({ kind: 'lead', id: lead.body.id });
    created = report.body.taskProposals.flatMap((p) => (p.agentTaskId ? [p.agentTaskId] : []));
    expect(created).toHaveLength(2);
    expect((await api(`/agent-reports/${reportId}`, { session: h.sessionB })).status).toBe(404);
  });

  it('i compiti proposti: origine ceo, stato proposto, rimando al rapporto; riepilogo; altra azienda ⇒ 404', async () => {
    const task = await api<AgentTaskDetailResponse>(`/tasks/${created[0]}`);
    expect(task.status).toBe(200);
    expect(task.body).toMatchObject({
      origin: 'ceo',
      status: 'proposed',
      createdBy: null,
      heartbeatEnabled: false,
      mayProposeEmail: false,
      proposedBy: { reportId, position: 1, reason: 'Ci sono scadenze aperte.' },
    });
    expect(task.body.link).toMatchObject({ kind: 'lead' });
    expect(task.body.allowedTransitions.map((t) => [t.to, t.reasonRequired]).sort()).toEqual([
      ['open', false],
      ['rejected', true],
    ]);
    const list = await api<AgentTaskListResponse>('/tasks?status=proposed');
    expect(list.body.items.map((item) => item.id).sort()).toEqual([...created].sort());
    expect(list.body.items.every((item) => item.proposedBy?.reportId === reportId)).toBe(true);
    expect((await api<AgentTaskSummaryResponse>('/tasks/summary')).body).toMatchObject({ proposed: 2 });
    expect((await api<AgentTaskSummaryResponse>('/tasks/summary', { session: h.sessionB })).body).toMatchObject({ proposed: 0 });
    expect((await api(`/tasks/${created[0]}`, { session: h.sessionB })).status).toBe(404);
    expect((await move(created[0] ?? '', { to: 'open', expectedVersion: 1 }, h.sessionB)).status).toBe(404);
    const owner = (await api<ListResponse<AgentTaskDetailResponse>>('/tasks?origin=owner')).body.items[0];
    expect(owner?.proposedBy).toBeNull();
  });

  it('accettare con il battito acceso: proposto ⇒ aperto; la scelta del battito solo nell’accettazione', async () => {
    const accepted = await move(created[0] ?? '', { to: 'open', expectedVersion: 1, heartbeatEnabled: true, mayProposeEmail: true });
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
    expect(accepted.body).toMatchObject({ status: 'open', version: 2, heartbeatEnabled: true, mayProposeEmail: true });
    expect(accepted.body.transitions.at(-1)).toMatchObject({ fromStatus: 'proposed', toStatus: 'open', actorUserId: h.userA });
    const later = await move(created[0] ?? '', { to: 'in_progress', expectedVersion: 2, heartbeatEnabled: false });
    expect(later.status).toBe(422);
    expect(later.body).toMatchObject({ code: 'AGENT_TASK_HEARTBEAT_CHOICE_NOT_ALLOWED', field: 'heartbeatEnabled' });
    expect((await api<AgentTaskSummaryResponse>('/tasks/summary')).body).toMatchObject({ proposed: 1 });
  });

  it('rifiutare chiede il motivo; poi il compito è chiuso', async () => {
    const noReason = await move(created[1] ?? '', { to: 'rejected', expectedVersion: 1 });
    expect(noReason.status).toBe(422);
    expect(noReason.body.code).toBe('AGENT_TASK_REASON_REQUIRED');
    const rejected = await move(created[1] ?? '', { to: 'rejected', expectedVersion: 1, reason: 'Lo faccio io' });
    expect(rejected.status).toBe(200);
    expect(rejected.body).toMatchObject({ status: 'rejected', editable: false, allowedTransitions: [] });
    expect(rejected.body.transitions.at(-1)).toMatchObject({ toStatus: 'rejected', reason: 'Lo faccio io' });
    expect((await api<AgentTaskSummaryResponse>('/tasks/summary')).body).toMatchObject({ proposed: 0 });
  });

  it('errore grave (riferimento sconosciuto) ⇒ nessun compito; le proposte restano scartate col motivo', async () => {
    const id = await plan([proposal({ title: 'Altro compito', linkRef: 'L99' }), proposal({ title: 'Terzo compito' })], 60_000);
    const report = await api<AgentReportResponse>(`/agent-reports/${id}`);
    expect(report.body.taskProposals.map((p) => [p.outcome, p.discardReason, p.agentTaskId])).toEqual([
      ['discarded', 'UNKNOWN_REF', null],
      ['discarded', 'CHECKS_FAILED', null],
    ]);
    expect((await api<AgentTaskSummaryResponse>('/tasks/summary')).body).toMatchObject({ proposed: 0 });
  });

  it('tetto giornaliero: le proposte oltre il tetto sono scartate CAP_REACHED', async () => {
    // Due compiti già nati oggi, tetto proposto 3: nasce una sola proposta delle due.
    const id = await plan([proposal({ title: 'Quarto compito' }), proposal({ title: 'Quinto compito' })], 120_000);
    const report = await api<AgentReportResponse>(`/agent-reports/${id}`);
    expect(report.body.taskProposals.map((p) => [p.outcome, p.discardReason])).toEqual([
      ['created', null],
      ['discarded', 'CAP_REACHED'],
    ]);
  });

  it('proposalIssues (puntata 105): calcolati alla lettura sui proposti del CEO, null per gli altri, mai salvati', async () => {
    const proposed = (await api<AgentTaskListResponse>('/tasks?status=proposed')).body.items;
    expect(proposed).toHaveLength(1);
    const target = proposed[0]!;
    expect(target.proposalIssues).toEqual([]);
    // L'orologio dell'API dopo la nascita della proposta (a NOW + 2 minuti).
    await h.setNow(new Date(Date.parse(NOW) + 180_000).toISOString());
    const open = await api<AgentTaskDetailResponse>('/tasks', { body: { agentKey: 'cfo', title: 'Pagamento ai fornitori in ritardo', description: 'Ricostruire le date.' } });
    expect(open.status).toBe(201);
    expect(open.body.proposalIssues).toBeNull();
    // Il proprietario cambia il testo della proposta: gli avvisi seguono il testo di adesso.
    const edited = await api<AgentTaskDetailResponse>(`/tasks/${target.id}`, {
      method: 'PATCH',
      body: { expectedVersion: target.version, title: 'Avviare il pagamento ai fornitori in ritardo ([importo omesso])' },
    });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    const expected = [
      { code: 'OWNER_ONLY_ACTION', phrases: ['avviare il pagamento'] },
      { code: 'REDACTED_TEXT', placeholders: ['[importo omesso]'] },
      { code: 'SIMILAR_TASK', taskId: open.body.id, title: 'Pagamento ai fornitori in ritardo' },
    ];
    expect(edited.body.proposalIssues).toEqual(expected);
    expect((await api<AgentTaskDetailResponse>(`/tasks/${target.id}`)).body.proposalIssues).toEqual(expected);
    expect((await api<AgentTaskListResponse>('/tasks?status=proposed')).body.items[0]?.proposalIssues).toEqual(expected);
    // Gli avvisi non bloccano: il proprietario può ancora accettarla.
    const accepted = await move(target.id, { to: 'open', expectedVersion: edited.body.version, heartbeatEnabled: false });
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
    expect(accepted.body.proposalIssues).toBeNull();
    await h.resetNow();
  });
});

describe('tetto nella policy', () => {
  const change = (body: Record<string, unknown>) => api<PolicyResponse & { code?: string }>('/policy/changes', { method: 'POST', body });

  it('non indicato ⇒ 3 proposto; abbassarlo è una restrizione, alzarlo chiede le evidenze; fuori misura ⇒ 400', async () => {
    const before = (await api<PolicyResponse>('/policy')).body;
    expect(before.limits).toMatchObject({ dailyTaskProposalCap: 3, dailyTaskProposalCapIsProposed: true });
    const lowered = await change({ expectedVersion: before.version, reason: 'Meno proposte', command: { kind: 'set_daily_task_proposal_cap', cap: 1 } });
    expect(lowered.status, JSON.stringify(lowered.body)).toBe(201);
    const after = (await api<PolicyResponse>('/policy')).body;
    expect(after.limits).toMatchObject({ dailyTaskProposalCap: 1, dailyTaskProposalCapIsProposed: false });
    const raised = await change({ expectedVersion: after.version, reason: 'Più proposte', command: { kind: 'set_daily_task_proposal_cap', cap: 5 } });
    expect(raised.status).toBe(422);
    expect(raised.body.code).toBe('POLICY_EVIDENCE_REQUIRED');
    const withEvidence = await change({
      expectedVersion: after.version,
      reason: 'Più proposte',
      evidence: 'Le proposte di una settimana erano utili',
      command: { kind: 'set_daily_task_proposal_cap', cap: 5 },
    });
    expect(withEvidence.status).toBe(201);
    const invalid = await change({ expectedVersion: after.version + 1, reason: 'Troppe', evidence: 'Prova', command: { kind: 'set_daily_task_proposal_cap', cap: 21 } });
    expect(invalid.status).toBe(400);
    expect((await api<PolicyResponse>('/policy', { session: h.sessionB })).body.limits.dailyTaskProposalCap).toBe(3);
  });
});
