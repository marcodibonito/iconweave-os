import type {
  AgentReportListItem,
  AgentReportOutput,
  AgentReportPendingErrorResponse,
  AgentReportPreflightResponse,
  AgentReportResponse,
  ErrorResponse,
  InternalCostResponse,
  ListResponse,
  ModelAssignmentUpdateResponse,
  ModelCatalogCreateInput,
  ModelCatalogEntryResponse,
  BriefingReportOutput,
  CfoCommentaryOutput,
  EveningReportOutput,
  LeadQualificationReportOutput,
  MailCandidateResponse,
  MailTriageBatchPreflightResponse,
  MailTriageBatchResponse,
  MailTriageReportOutput,
  OfferDraftReportOutput,
  OfferEstimateFacts,
  OfferEstimateReportOutput,
  OfferAssessmentReportOutput,
  OfferReviewReportOutput,
  OpportunityMarginResponse,
  ProposalResponse,
  ServiceCatalogItemResponse,
  SystemReportOutput,
  WeeklyReviewOutput,
  InitiativeDossierOutput,
} from '@iconweave/contracts';
import {
  AGENT_REPORT_QUEUE,
  BRIEFING_DATA_GROUPS,
  CFO_COMMENTARY_DATA_GROUPS,
  checkCfoCommentary,
  checkEveningReport,
  EVENING_REPORT_DATA_GROUPS,
  checkLeadQualification,
  checkMailTriage,
  checkOfferDraft,
  checkOfferEstimate,
  checkOfferAssessment,
  checkOfferReview,
  SYSTEM_REPORT_DATA_GROUPS,
  checkWeeklyReview,
  WEEKLY_REVIEW_DATA_GROUPS,
  checkInitiativeDossier,
  INITIATIVE_DOSSIER_DATA_GROUPS,
  CEO_INITIATIVE_RECOMMENDATION_DATA_GROUPS,
  CFO_INITIATIVE_REVIEW_DATA_GROUPS,
  checkInitiativeReview,
  INITIATIVE_OPINION_TASK_KEYS,
  INITIATIVE_REVIEW_DATA_GROUPS,
} from '@iconweave/contracts';
import { type JsonObject, payloadHash } from '@iconweave/core';
import {
  and,
  applyInitiativeTransition,
  claimAgentReport,
  declareModelProviderStatus,
  eq,
  finishAgentReport,
  insertInitiative,
  insertModelBudgetVersion,
  readBriefingFacts,
  readCfoCommentaryFacts,
  readEveningReportFacts,
  readLeadQualificationFacts,
  readMailTriageFacts,
  readOfferDraftFacts,
  readOfferEstimateFacts,
  readOfferAssessmentFacts,
  readOfferReviewFacts,
  readSystemReportFacts,
  readWeeklyReviewFacts,
  readInitiativeDossierFacts,
  readInitiativeReviewFacts,
  insertInitiativeJournalEntry,
  recordDeniedModelCall,
  recordStartedModelCall,
  schema,
  sql,
} from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, missingId, NOW, startHarness } from '../testing/crm-harness.js';

// Rapporti degli agenti via HTTP, su PostgreSQL reale: verifica preventiva (senza modello, con la voce assegnata, con la
// strada non configurata, con l'arresto di emergenza, con un rapporto già in corso), richiesta con il lavoro accodato
// nella stessa transazione, rapporto già in corso (409), compito non ammesso (422), elenco e scheda con i dati inviati
// esatti, isolamento tra aziende. Il modello non si chiama mai: l'esito lo scrive la prova come lo scriverebbe il worker.

let h: Harness;
let api: Api;

let budgetA: string;

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
  // Tetto di spesa largo (migrazione 0024): senza, ogni chiamata e ogni rapporto sarebbero negati BUDGET_NOT_SET.
  const budget = await insertModelBudgetVersion(h.db, {
    organizationId: h.organizationA,
    userId: h.userA,
    version: 1,
    monthlyLimitEur: '100000.00',
    dailyLimitEur: '10000.00',
    perCallLimitEur: '1000.00',
    usdEurRate: '0.92',
    alertThresholds: [50, 80],
    reason: 'Tetto largo per le prove',
    now: new Date(NOW),
  });
  budgetA = budget.id;
});

afterAll(async () => {
  await h?.close();
});

type Reply<T> = T & ErrorResponse;

const TASK = 'cto.system_report';
const preflight = (session?: string) =>
  api<Reply<AgentReportPreflightResponse>>(`/agent-reports/preflight?taskKey=${TASK}`, session ? { session } : {});
const ask = (body: unknown = { taskKey: TASK }, session?: string) =>
  api<Reply<AgentReportResponse> & Partial<AgentReportPendingErrorResponse>>('/agent-reports', { method: 'POST', body, ...(session ? { session } : {}) });

const bedrockEu: ModelCatalogCreateInput = {
  key: 'fable-bedrock-eu',
  label: 'Fable su Bedrock (Francoforte)',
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
};
const plain: ModelCatalogCreateInput = {
  ...bedrockEu,
  key: 'senza-struttura',
  label: 'Modello senza risposte strutturate',
  capabilities: { structuredOutput: false, maxContextTokens: 200000 },
};

let entryA = '';
let assignmentA = '';
let reportId = '';

const output: SystemReportOutput = {
  summary: 'Sistema in ordine, con una cosa da guardare.',
  status: 'attention',
  findings: [
    { severity: 'warning', area: 'ledger', text: 'Una azione con esito incerto da oltre un giorno.' },
    { severity: 'info', area: 'deadlines', text: 'Tre scadenze nei prossimi sette giorni.' },
  ],
  suggestions: ['Chiarisci l’azione incerta dal registro.'],
};

async function agentId(key: string): Promise<string> {
  const [agent] = await h.db
    .select({ id: schema.agents.id })
    .from(schema.agents)
    .where(and(eq(schema.agents.organizationId, h.organizationA), eq(schema.agents.key, key)));
  if (!agent) throw new Error(`agente ${key} assente`);
  return agent.id;
}
const ctoId = () => agentId('cto');

describe('sessione', () => {
  it.each([
    ['POST', '/agent-reports'],
    ['GET', '/agent-reports'],
    ['GET', `/agent-reports/preflight?taskKey=${TASK}`],
    ['GET', `/agent-reports/${missingId()}`],
  ])('%s %s senza sessione ⇒ 401', async (method, path) => {
    expect((await api(path, { method, session: null, ...(method === 'POST' ? { body: { taskKey: TASK } } : {}) })).status).toBe(401);
  });
});

describe('verifica preventiva', () => {
  it('senza modello assegnato: non parte (MODEL_NOT_ASSIGNED), nessuna voce, i gruppi di dati dallo schema', async () => {
    const reply = await preflight();
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({
      taskKey: TASK,
      agentKey: 'cto',
      dataClass: 'internal',
      allowedRegions: ['local', 'eu', 'us'],
      emergencyStopActive: false,
      agent: { exists: true, active: true },
      decision: { allowed: false, denyCode: 'MODEL_NOT_ASSIGNED' },
      candidates: [],
      willUse: null,
      pending: null,
      blockers: ['MODEL_NOT_ASSIGNED'],
      canStart: false,
    });
    expect(reply.body.dataGroups).toEqual([...SYSTEM_REPORT_DATA_GROUPS]);
    expect(reply.body.dataGroups).toContain('connections');
  });

  it('compito che non produce rapporti ⇒ 422 con il campo; compito malformato ⇒ 400', async () => {
    const other = await api<ErrorResponse>('/agent-reports/preflight?taskKey=cto.coding');
    expect(other.status).toBe(422);
    expect(other.body).toMatchObject({ code: 'AGENT_REPORT_TASK_NOT_ALLOWED', field: 'taskKey' });
    expect((await api('/agent-reports/preflight?taskKey=<script>')).status).toBe(400);
    expect((await api('/agent-reports/preflight')).status).toBe(400);
  });

  it('con la voce assegnata: la principale, la regione e il collegamento; strada non configurata ⇒ non parte', async () => {
    const created = await api<Reply<ModelCatalogEntryResponse>>('/models/catalog', { method: 'POST', body: bedrockEu });
    expect(created.status).toBe(201);
    entryA = created.body.id;
    const assigned = await api<Reply<ModelAssignmentUpdateResponse>>('/models/assignments/cto', {
      method: 'PUT',
      body: { primaryEntryId: entryA, fallbackEntryId: null, effort: 'medium', expectedVersion: 0 },
    });
    expect(assigned.status).toBe(200);
    assignmentA = assigned.body.assignment.current?.id ?? '';

    // Strada mai dichiarata dal worker: non si sa, la richiesta parte (lo dirà la chiamata).
    const unknown = await preflight();
    expect(unknown.body).toMatchObject({ decision: { allowed: true, denyCode: null }, willUse: 'primary', blockers: [], canStart: true });
    expect(unknown.body.candidates).toEqual([
      {
        role: 'primary',
        entry: {
          id: entryA,
          key: 'fable-bedrock-eu',
          label: 'Fable su Bedrock (Francoforte)',
          route: 'anthropic_bedrock',
          modelId: 'eu.anthropic.fable-5-2',
          endpoint: null,
          active: true,
          inputPricePerMTok: '3.00',
          outputPricePerMTok: '15.00',
          priceCurrency: 'USD',
          pricesAsOf: '2026-11-17',
          structuredOutput: true,
        },
        region: 'eu',
        status: 'allowed',
        denyCode: null,
        connection: { route: 'unknown', endpoint: null, reauthorizationRequired: false },
        routeState: 'unknown',
        // (65536 + 2048 + 64) token × 3 $ × 1,25 + 4096 × 15 $ = 0,31512 $ × 0,92 = 0,2899 € ⇒ 0,29 €
        budget: { maxCostEur: '0.2900', allowed: true, denyCode: null },
      },
    ]);

    await declareModelProviderStatus(h.db, { organizationId: h.organizationA, route: 'anthropic_bedrock', configured: false, now: new Date(NOW) });
    const missing = await preflight();
    expect(missing.body).toMatchObject({ willUse: null, blockers: ['ROUTE_NOT_CONFIGURED'], canStart: false });
    expect(missing.body.candidates[0]?.routeState).toBe('not_configured');

    await declareModelProviderStatus(h.db, { organizationId: h.organizationA, route: 'anthropic_bedrock', configured: true, now: new Date(NOW) });
    const ready = await preflight();
    expect(ready.body).toMatchObject({ willUse: 'primary', blockers: [], canStart: true });
    expect(ready.body.candidates[0]?.routeState).toBe('ready');
    expect(JSON.stringify(ready.body)).not.toMatch(/token|secret|password/i);
  });

  it('tetto di spesa: costo massimo e resto nella verifica; oltre il tetto per chiamata o senza tetto ⇒ non parte', async () => {
    const version = async (n: number, perCall: string, daily: string, monthly: string) =>
      insertModelBudgetVersion(h.db, {
        organizationId: h.organizationA,
        userId: h.userA,
        version: n,
        monthlyLimitEur: monthly,
        dailyLimitEur: daily,
        perCallLimitEur: perCall,
        usdEurRate: '0.92',
        alertThresholds: [50, 80],
        reason: `Versione ${n} per la prova`,
        now: new Date(NOW),
      });
    const open = await preflight();
    expect(open.body.budget).toEqual({
      configured: true,
      maxCostEur: '0.2900',
      monthRemainingEur: '100000.0000',
      dayRemainingEur: '10000.0000',
      perCallLimitEur: '1000.0000',
    });
    await version(2, '0.20', '1.00', '10.00');
    const tight = await preflight();
    expect(tight.body).toMatchObject({
      blockers: ['BUDGET_CALL_EXCEEDED'],
      canStart: false,
      budget: { configured: true, maxCostEur: '0.2900', perCallLimitEur: '0.2000', dayRemainingEur: '1.0000' },
    });
    expect(tight.body.candidates[0]?.budget).toEqual({ maxCostEur: '0.2900', allowed: false, denyCode: 'BUDGET_CALL_EXCEEDED' });
    // Tetto di nuovo largo (le chiamate scritte più avanti prenotano su questa versione, l'ultima).
    const restored = await version(3, '1000.00', '10000.00', '100000.00');
    budgetA = restored.id;
    expect((await preflight()).body).toMatchObject({ blockers: [], canStart: true });
  });

  it('con l’arresto di emergenza: negata (EMERGENCY_STOP), ma dice ancora quale voce verrebbe usata', async () => {
    expect((await api('/company/emergency-stop', { body: { reason: 'Prova dei rapporti' } })).status).toBe(200);
    const stopped = await preflight();
    expect(stopped.body).toMatchObject({
      emergencyStopActive: true,
      decision: { allowed: false, denyCode: 'EMERGENCY_STOP' },
      willUse: 'primary',
      blockers: ['EMERGENCY_STOP'],
      canStart: false,
    });
    expect((await api('/company/emergency-stop/resume', { body: { reason: 'Fine prova' } })).status).toBe(200);
    expect((await preflight()).body.canStart).toBe(true);
  });

  it('voce che perde le risposte strutturate (azienda B): MODEL_CAPABILITY_MISSING, voce scartata con il motivo', async () => {
    // Una voce senza risposte strutturate non si assegna nemmeno al CTO (il rapporto le chiede).
    const plainEntry = await api<Reply<ModelCatalogEntryResponse>>('/models/catalog', { method: 'POST', body: plain, session: h.sessionB });
    expect(plainEntry.status).toBe(201);
    const refused = await api<ErrorResponse>('/models/assignments/cto', {
      method: 'PUT',
      body: { primaryEntryId: plainEntry.body.id, fallbackEntryId: null, effort: 'low', expectedVersion: 0 },
      session: h.sessionB,
    });
    expect(refused.status).toBe(422);
    // Assegnata quando le aveva, poi modificata: la verifica preventiva lo dice con la stessa decisione della porta.
    const created = await api<Reply<ModelCatalogEntryResponse>>('/models/catalog', { method: 'POST', body: { ...bedrockEu, key: 'poi-senza' }, session: h.sessionB });
    const assigned = await api('/models/assignments/cto', {
      method: 'PUT',
      body: { primaryEntryId: created.body.id, fallbackEntryId: null, effort: 'low', expectedVersion: 0 },
      session: h.sessionB,
    });
    expect(assigned.status).toBe(200);
    const changed = await api(`/models/catalog/${created.body.id}`, {
      method: 'PATCH',
      body: { expectedVersion: created.body.version, capabilities: { structuredOutput: false, maxContextTokens: 200000 } },
      session: h.sessionB,
    });
    expect(changed.status).toBe(200);
    const reply = await preflight(h.sessionB);
    expect(reply.body).toMatchObject({
      decision: { allowed: false, denyCode: 'MODEL_CAPABILITY_MISSING' },
      willUse: null,
      blockers: ['MODEL_CAPABILITY_MISSING'],
      canStart: false,
    });
    expect(reply.body.candidates.map((c) => [c.role, c.status, c.denyCode, c.entry?.structuredOutput])).toEqual([
      ['primary', 'denied', 'MODEL_CAPABILITY_MISSING', false],
    ]);
  });
});

describe('richiesta', () => {
  it('202 con il rapporto in coda e il lavoro accodato (soli identificativi) nella stessa transazione', async () => {
    const reply = await ask();
    expect(reply.status).toBe(202);
    expect(reply.body).toMatchObject({
      taskKey: TASK,
      agentKey: 'cto',
      status: 'queued',
      outcomeCode: null,
      reportStatus: null,
      findings: null,
      model: null,
      requestedBy: h.userA,
      requestedAt: NOW,
      startedAt: null,
      input: null,
      inputHash: null,
      output: null,
      modelCallIds: [],
    });
    reportId = reply.body.id;
    const jobs = await h.db.execute<{ data: Record<string, unknown> }>(sql`select data from pgboss.job where name = ${AGENT_REPORT_QUEUE}`);
    expect(jobs.map((j) => j.data)).toEqual([{ organizationId: h.organizationA, reportId }]);
  });

  it('seconda richiesta ⇒ 409 AGENT_REPORT_PENDING con il rapporto in corso; nessun secondo lavoro', async () => {
    const reply = await ask();
    expect(reply.status).toBe(409);
    expect(reply.body).toMatchObject({ code: 'AGENT_REPORT_PENDING', reportId });
    const jobs = await h.db.execute(sql`select 1 from pgboss.job where name = ${AGENT_REPORT_QUEUE}`);
    expect(jobs.length).toBe(1);
    const check = await preflight();
    expect(check.body).toMatchObject({ blockers: ['REPORT_PENDING'], canStart: false, pending: { id: reportId, status: 'queued', requestedAt: NOW } });
  });

  it('compito non ammesso ⇒ 422 con il campo; corpo malformato ⇒ 400; nessuna riga', async () => {
    const other = await ask({ taskKey: 'cto.coding' });
    expect(other.status).toBe(422);
    expect(other.body).toMatchObject({ code: 'AGENT_REPORT_TASK_NOT_ALLOWED', field: 'taskKey' });
    for (const body of [{}, { taskKey: TASK, extra: 1 }, { taskKey: 'non valido' }]) expect((await ask(body)).status).toBe(400);
    const rows = await h.db.select().from(schema.agentReports).where(eq(schema.agentReports.organizationId, h.organizationA));
    expect(rows.length).toBe(1);
  });
});

describe('elenco e scheda', () => {
  it('rapporto completato (scritto come dal worker): dati inviati esatti con l’impronta, rapporto, voce, costo e chiamate', async () => {
    const facts = (await readSystemReportFacts(h.db, { organizationId: h.organizationA, now: new Date(NOW) })) as unknown as JsonObject;
    expect(await claimAgentReport(h.db, { organizationId: h.organizationA, reportId, input: facts, now: new Date(NOW) })).not.toBeNull();
    const callId = await recordStartedModelCall(h.db, {
      reservation: { budgetVersionId: budgetA, reservedEur: '0.0500' },
      organizationId: h.organizationA,
      agentKey: 'cto',
      taskKey: TASK,
      target: {
        agentId: await ctoId(),
        dataClass: 'internal',
        assignmentId: assignmentA,
        entryId: entryA,
        route: 'anthropic_bedrock',
        modelId: 'eu.anthropic.fable-5-2',
        region: 'eu',
        overrideId: null,
        attempt: 1,
      },
      now: new Date(NOW),
    });
    const finished = await finishAgentReport(h.db, {
      organizationId: h.organizationA,
      reportId,
      now: new Date(Date.parse(NOW) + 30_000),
      outcome: { status: 'completed', output, modelCallIds: [callId], modelEntryId: entryA, region: 'eu', forced: false, estimatedCost: '0.0123', currency: 'USD' },
    });
    expect(finished?.status).toBe('completed');

    const detail = await api<AgentReportResponse>(`/agent-reports/${reportId}`);
    expect(detail.status).toBe(200);
    expect(detail.body).toMatchObject({
      status: 'completed',
      reportStatus: 'attention',
      findings: { critical: 0, warning: 1, info: 1 },
      model: { id: entryA, key: 'fable-bedrock-eu', label: 'Fable su Bedrock (Francoforte)', route: 'anthropic_bedrock', modelId: 'eu.anthropic.fable-5-2', endpoint: null },
      region: 'eu',
      forced: false,
      estimatedCost: '0.0123',
      currency: 'USD',
      modelCallIds: [callId],
      startedAt: NOW,
      finishedAt: '2026-11-13T08:00:30.000Z',
      leaseUntil: null,
      output,
    });
    expect(detail.body.input).toEqual(facts);
    expect(detail.body.inputHash).toBe(payloadHash(facts));
    expect(Object.keys(detail.body.input ?? {}).sort()).toEqual([...SYSTEM_REPORT_DATA_GROUPS].sort());
  });

  it('elenco: senza dati in ingresso né testo, con lo stato del rapporto; filtri per compito e stato; totale', async () => {
    const list = await api<ListResponse<AgentReportListItem>>('/agent-reports');
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(1);
    expect(list.body.items[0]).toMatchObject({ id: reportId, status: 'completed', reportStatus: 'attention', model: { key: 'fable-bedrock-eu' } });
    expect(list.body.items[0]).not.toHaveProperty('input');
    expect(list.body.items[0]).not.toHaveProperty('output');
    expect((await api<ListResponse<AgentReportListItem>>(`/agent-reports?taskKey=${TASK}&status=completed&limit=1`)).body.total).toBe(1);
    expect((await api<ListResponse<AgentReportListItem>>('/agent-reports?status=denied')).body.total).toBe(0);
    expect((await api('/agent-reports?status=altro')).status).toBe(400);
    expect((await api('/agent-reports?taskKey=cto.coding')).status).toBe(400);
    expect((await api('/agent-reports?limit=1001')).status).toBe(400);
    expect((await preflight()).body).toMatchObject({ pending: null, canStart: true });
  });

  it('esito negato: codice della porta dei modelli, nessun rapporto, la chiamata negata nel registro', async () => {
    const queued = await ask();
    expect(queued.status).toBe(202);
    const id = queued.body.id;
    await claimAgentReport(h.db, { organizationId: h.organizationA, reportId: id, input: { schemaVersion: 1 }, now: new Date(NOW) });
    const callId = await recordDeniedModelCall(h.db, {
      organizationId: h.organizationA,
      agentKey: 'cto',
      taskKey: TASK,
      denyCode: 'EMERGENCY_STOP',
      agentId: await ctoId(),
      dataClass: 'internal',
      now: new Date(NOW),
    });
    await finishAgentReport(h.db, { organizationId: h.organizationA, reportId: id, now: new Date(NOW), outcome: { status: 'denied', outcomeCode: 'EMERGENCY_STOP', modelCallIds: [callId] } });
    const detail = await api<AgentReportResponse>(`/agent-reports/${id}`);
    expect(detail.body).toMatchObject({ status: 'denied', outcomeCode: 'EMERGENCY_STOP', reportStatus: null, findings: null, output: null, model: null, modelCallIds: [callId] });
    const denied = await api<ListResponse<AgentReportListItem>>('/agent-reports?status=denied');
    expect(denied.body.items.map((r) => r.id)).toEqual([id]);
    expect((await api<ListResponse<AgentReportListItem>>('/agent-reports')).body.total).toBe(2);
  });

  it('isolamento: i rapporti dell’altra azienda non compaiono e rispondono 404; id non valido ⇒ 404', async () => {
    const other = await api<ListResponse<AgentReportListItem>>('/agent-reports', { session: h.sessionB });
    expect(other.body).toMatchObject({ items: [], total: 0 });
    for (const id of [reportId, missingId(), '123', 'preflight-no']) {
      expect((await api(`/agent-reports/${id}`, { session: h.sessionB })).status, id).toBe(404);
    }
    expect((await api(`/agent-reports/${reportId}`)).status).toBe(200);
    // Il rapporto in corso è per azienda: B ne chiede uno suo (che il worker negherebbe: la sua voce non è ammessa).
    const b = await ask(undefined, h.sessionB);
    expect(b.status).toBe(202);
    expect(b.body.requestedBy).toBe(h.userB);
    expect((await api(`/agent-reports/${b.body.id}`)).status).toBe(404);
  });
});

describe('briefing del mattino del CEO', () => {
  const BRIEFING = 'ceo.briefing';
  const preflightBriefing = () => api<Reply<AgentReportPreflightResponse>>(`/agent-reports/preflight?taskKey=${BRIEFING}`);
  const { routeConfig: _bedrockConfig, ...withoutConfig } = bedrockEu;
  const directUs: ModelCatalogCreateInput = {
    ...withoutConfig,
    key: 'api-diretta-usa',
    label: 'API diretta (Stati Uniti)',
    route: 'anthropic_api',
    modelId: 'claude-fable-5-2',
  };
  let usEntry = '';
  let briefingId = '';
  let ceoAssignment = '';

  it('senza modello: il CEO non ha un modello (MODEL_NOT_ASSIGNED); dati riservati, solo Europa o locale; i gruppi del briefing', async () => {
    const reply = await preflightBriefing();
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({
      taskKey: BRIEFING,
      taskLabel: 'Briefing del mattino',
      agentKey: 'ceo',
      dataClass: 'confidential',
      allowedRegions: ['local', 'eu'],
      decision: { allowed: false, denyCode: 'MODEL_NOT_ASSIGNED' },
      candidates: [],
      blockers: ['MODEL_NOT_ASSIGNED'],
      canStart: false,
    });
    expect(reply.body.dataGroups).toEqual([...BRIEFING_DATA_GROUPS]);
    expect(reply.body.dataGroups).toContain('receivables');
  });

  it('modello negli Stati Uniti: assegnabile solo con una forzatura; revocata la forzatura, la regione non è ammessa', async () => {
    const created = await api<Reply<ModelCatalogEntryResponse>>('/models/catalog', { method: 'POST', body: directUs });
    expect(created.status).toBe(201);
    usEntry = created.body.id;
    const body = { primaryEntryId: usEntry, fallbackEntryId: null, effort: 'medium', expectedVersion: 0 };
    const refused = await api<Reply<{ code: string; violations: Array<{ taskKey: string }> }>>('/models/assignments/ceo', { method: 'PUT', body });
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('MODEL_DATA_CLASS_VIOLATION');
    // Anche il rapporto della sera, la raccomandazione sull'iniziativa, la valutazione dell'offerta, le proposte di compito
    // e l'aggiornamento sui compiti (dati riservati) chiedono la forzatura: il CEO ha sei compiti riservati.
    expect(refused.body.violations.map((v) => v.taskKey)).toEqual([BRIEFING, 'ceo.evening_report', 'ceo.initiative_recommendation', 'ceo.offer_assessment', 'ceo.task_planning', 'ceo.task_update']);
    const forced = await api<Reply<ModelAssignmentUpdateResponse>>('/models/assignments/ceo', {
      method: 'PUT',
      body: {
        ...body,
        force: {
          reason: 'Prova del briefing',
          violations: [
            { taskKey: BRIEFING, entryId: usEntry, role: 'primary' },
            { taskKey: 'ceo.evening_report', entryId: usEntry, role: 'primary' },
            { taskKey: 'ceo.initiative_recommendation', entryId: usEntry, role: 'primary' },
            { taskKey: 'ceo.offer_assessment', entryId: usEntry, role: 'primary' },
            { taskKey: 'ceo.task_planning', entryId: usEntry, role: 'primary' },
            { taskKey: 'ceo.task_update', entryId: usEntry, role: 'primary' },
          ],
        },
      },
    });
    expect(forced.status).toBe(200);
    const overrideId = forced.body.createdOverrides[0] ?? '';
    const withOverride = await preflightBriefing();
    expect(withOverride.body).toMatchObject({ decision: { allowed: true }, willUse: 'primary', blockers: [], canStart: true });
    expect(withOverride.body.candidates.map((c) => [c.role, c.status, c.region])).toEqual([['primary', 'forced', 'us']]);

    expect((await api(`/models/overrides/${overrideId}/revoke`, { body: { note: 'Fine prova' } })).status).toBe(200);
    const denied = await preflightBriefing();
    expect(denied.body).toMatchObject({
      decision: { allowed: false, denyCode: 'MODEL_DATA_CLASS_DENIED' },
      willUse: null,
      blockers: ['MODEL_DATA_CLASS_DENIED'],
      canStart: false,
    });
    expect(denied.body.candidates.map((c) => [c.status, c.denyCode, c.region])).toEqual([['denied', 'MODEL_DATA_CLASS_DENIED', 'us']]);
    ceoAssignment = String(forced.body.assignment.version);
  });

  it('modello in Europa: parte; la richiesta accoda il briefing accanto ai rapporti del CTO', async () => {
    const assigned = await api<Reply<ModelAssignmentUpdateResponse>>('/models/assignments/ceo', {
      method: 'PUT',
      body: { primaryEntryId: entryA, fallbackEntryId: null, effort: 'medium', expectedVersion: Number(ceoAssignment) },
    });
    expect(assigned.status).toBe(200);
    ceoAssignment = assigned.body.assignment.current?.id ?? '';
    const ready = await preflightBriefing();
    expect(ready.body).toMatchObject({ willUse: 'primary', blockers: [], canStart: true });
    expect(ready.body.candidates.map((c) => [c.status, c.region])).toEqual([['allowed', 'eu']]);

    const reply = await ask({ taskKey: BRIEFING });
    expect(reply.status).toBe(202);
    expect(reply.body).toMatchObject({ taskKey: BRIEFING, agentKey: 'ceo', status: 'queued' });
    briefingId = reply.body.id;
    const again = await ask({ taskKey: BRIEFING });
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: 'AGENT_REPORT_PENDING', reportId: briefingId });
    expect((await preflightBriefing()).body).toMatchObject({ blockers: ['REPORT_PENDING'], pending: { id: briefingId } });
  });

  it('briefing completato: dati inviati esatti, briefing con priorità e punti da guardare; filtro per compito', async () => {
    const facts = (await readBriefingFacts(h.db, { organizationId: h.organizationA, now: new Date(NOW) })) as unknown as JsonObject;
    expect(await claimAgentReport(h.db, { organizationId: h.organizationA, reportId: briefingId, input: facts, now: new Date(NOW) })).not.toBeNull();
    const callId = await recordStartedModelCall(h.db, {
      reservation: { budgetVersionId: budgetA, reservedEur: '0.0500' },
      organizationId: h.organizationA,
      agentKey: 'ceo',
      taskKey: BRIEFING,
      target: {
        agentId: await agentId('ceo'),
        dataClass: 'confidential',
        assignmentId: ceoAssignment,
        entryId: entryA,
        route: 'anthropic_bedrock',
        modelId: 'eu.anthropic.fable-5-2',
        region: 'eu',
        overrideId: null,
        attempt: 1,
      },
      now: new Date(NOW),
    });
    const briefing: BriefingReportOutput = {
      summary: 'Giornata con due cose da guardare.',
      status: 'attention',
      priorities: [{ area: 'receivables', text: 'Sollecita i crediti scaduti.' }],
      watchItems: [
        { severity: 'critical', area: 'actions', text: 'Un’azione incerta.' },
        { severity: 'info', area: 'sales', text: 'Nessun lead nuovo.' },
      ],
      suggestions: ['Apri lo scadenzario.'],
    };
    await finishAgentReport(h.db, {
      organizationId: h.organizationA,
      reportId: briefingId,
      now: new Date(Date.parse(NOW) + 20_000),
      outcome: { status: 'completed', output: briefing, modelCallIds: [callId], modelEntryId: entryA, region: 'eu', forced: false, estimatedCost: '0.0200', currency: 'USD' },
    });
    const detail = await api<AgentReportResponse>(`/agent-reports/${briefingId}`);
    expect(detail.status).toBe(200);
    expect(detail.body).toMatchObject({ taskKey: BRIEFING, status: 'completed', reportStatus: 'attention', findings: { critical: 1, warning: 0, info: 1 }, output: briefing });
    expect(detail.body.input).toEqual(facts);
    expect(Object.keys(detail.body.input ?? {}).sort()).toEqual([...BRIEFING_DATA_GROUPS].sort());

    const list = await api<ListResponse<AgentReportListItem>>(`/agent-reports?taskKey=${BRIEFING}`);
    expect(list.body.items.map((r) => r.id)).toEqual([briefingId]);
    const technical = await api<ListResponse<AgentReportListItem>>(`/agent-reports?taskKey=${TASK}`);
    expect(technical.body.items.every((r) => r.taskKey === TASK)).toBe(true);
    expect((await preflightBriefing()).body).toMatchObject({ pending: null, canStart: true });
  });
});

describe('rapporto della sera del CEO', () => {
  const EVENING = 'ceo.evening_report';
  const preflightEvening = (session?: string) => api<Reply<AgentReportPreflightResponse>>(`/agent-reports/preflight?taskKey=${EVENING}`, session ? { session } : {});
  let eveningId = '';

  it('verifica preventiva: dati riservati del CEO, solo Europa o locale, i gruppi della giornata; con la voce europea parte', async () => {
    const reply = await preflightEvening();
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({
      taskKey: EVENING,
      taskLabel: 'Rapporto della sera',
      agentKey: 'ceo',
      dataClass: 'confidential',
      allowedRegions: ['local', 'eu'],
      willUse: 'primary',
      blockers: [],
      canStart: true,
    });
    expect(reply.body.dataGroups).toEqual([...EVENING_REPORT_DATA_GROUPS]);
    // Nell'altra azienda il CEO non ha un modello.
    expect((await preflightEvening(h.sessionB)).body).toMatchObject({ blockers: expect.arrayContaining(['MODEL_NOT_ASSIGNED']), canStart: false });
  });

  it('richiesta: 202 senza soggetto, una sola in corso (409 con il rapporto), indipendente dal briefing; un soggetto è vietato', async () => {
    const withLead = await ask({ taskKey: EVENING, leadId: missingId() });
    expect(withLead.status).toBe(422);
    expect(withLead.body).toMatchObject({ field: 'leadId' });
    const reply = await ask({ taskKey: EVENING });
    expect(reply.status).toBe(202);
    expect(reply.body).toMatchObject({ taskKey: EVENING, agentKey: 'ceo', status: 'queued', origin: 'manual', leadId: null, opportunityId: null });
    eveningId = reply.body.id;
    const again = await ask({ taskKey: EVENING });
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: 'AGENT_REPORT_PENDING', reportId: eveningId });
    expect((await preflightEvening()).body).toMatchObject({ blockers: ['REPORT_PENDING'], pending: { id: eveningId } });
  });

  it('completato: dati inviati esatti, rapporto e controlli nella scheda; filtro per compito', async () => {
    const facts = (await readEveningReportFacts(h.db, { organizationId: h.organizationA, now: new Date(NOW) })) as unknown as JsonObject;
    expect(await claimAgentReport(h.db, { organizationId: h.organizationA, reportId: eveningId, input: facts, now: new Date(NOW) })).not.toBeNull();
    const ceoId = await agentId('ceo');
    const assignments = await h.db
      .select({ id: schema.modelAssignments.id, version: schema.modelAssignments.version })
      .from(schema.modelAssignments)
      .where(and(eq(schema.modelAssignments.organizationId, h.organizationA), eq(schema.modelAssignments.agentId, ceoId)));
    const ceoAssignmentId = assignments.sort((a, b) => b.version - a.version)[0]?.id ?? '';
    const callId = await recordStartedModelCall(h.db, {
      reservation: { budgetVersionId: budgetA, reservedEur: '0.0500' },
      organizationId: h.organizationA,
      agentKey: 'ceo',
      taskKey: EVENING,
      target: {
        agentId: ceoId,
        dataClass: 'confidential',
        assignmentId: ceoAssignmentId,
        entryId: entryA,
        route: 'anthropic_bedrock',
        modelId: 'eu.anthropic.fable-5-2',
        region: 'eu',
        overrideId: null,
        attempt: 1,
      },
      now: new Date(NOW),
    });
    const evening: EveningReportOutput = {
      summary: 'Giornata senza novità.',
      status: 'ok',
      happened: [],
      stillOpen: [{ severity: 'warning', area: 'approvals', text: 'Guardare i consensi in attesa.' }],
      tomorrow: [{ area: 'deadlines', text: 'Guardare lo scadenzario.' }],
      suggestions: [],
    };
    const checks = checkEveningReport(evening, facts);
    await finishAgentReport(h.db, {
      organizationId: h.organizationA,
      reportId: eveningId,
      now: new Date(Date.parse(NOW) + 20_000),
      outcome: {
        status: 'completed',
        output: evening,
        outputChecks: checks as unknown as JsonObject,
        modelCallIds: [callId],
        modelEntryId: entryA,
        region: 'eu',
        forced: false,
        estimatedCost: '0.0200',
        currency: 'USD',
      },
    });
    const detail = await api<AgentReportResponse>(`/agent-reports/${eveningId}`);
    expect(detail.status).toBe(200);
    expect(detail.body).toMatchObject({ taskKey: EVENING, status: 'completed', reportStatus: 'ok', findings: { critical: 0, warning: 1, info: 0 }, output: evening, checks });
    expect(detail.body.input).toEqual(facts);
    expect(Object.keys(detail.body.input ?? {}).sort()).toEqual([...EVENING_REPORT_DATA_GROUPS].sort());
    const list = await api<ListResponse<AgentReportListItem>>(`/agent-reports?taskKey=${EVENING}`);
    expect(list.body.items.map((r) => r.id)).toEqual([eveningId]);
    expect((await preflightEvening()).body).toMatchObject({ pending: null, canStart: true });
  });
});

describe('qualificazione di un lead del CMO', () => {
  const LEAD_TASK = 'cmo.lead_qualification';
  let leadA = '';
  let leadOther = '';
  let leadB = '';
  let qualificationId = '';
  const preflightLead = (leadId: string, session?: string) =>
    api<Reply<AgentReportPreflightResponse>>(`/agent-reports/preflight?taskKey=${LEAD_TASK}&leadId=${leadId}`, session ? { session } : {});
  const newLead = async (organizationId: string, fields: Partial<typeof schema.leads.$inferInsert> = {}) => {
    const [row] = await h.db
      .insert(schema.leads)
      .values({
        organizationId,
        source: 'site_form',
        receivedAt: NOW,
        contactName: 'Laura Fenzi',
        companyName: 'Zefiro Logistica Srl',
        email: 'laura.fenzi@zefiro-logistica.it',
        phone: '+39 081 7654321',
        message: 'Cerchiamo un gestionale per le consegne.',
        legalBasis: 'Richiesta del contatto',
        ...fields,
      })
      .returning({ id: schema.leads.id });
    return row?.id as string;
  };
  const lead: LeadQualificationReportOutput = {
    fit: 'media',
    need: 'Un gestionale per le consegne.',
    context: 'Nessun doppione.',
    missingInfo: ['Quanti autisti lavorano con voi?'],
    nextStep: 'chiedere_informazioni',
    risks: [],
    draft: { subject: 'La sua richiesta', body: 'Buongiorno,\n\nci può dire quanti autisti lavorano con voi?\n\nIl team commerciale' },
  };

  beforeAll(async () => {
    leadA = await newLead(h.organizationA);
    leadOther = await newLead(h.organizationA, { contactName: 'Altro contatto', email: 'altro@esempio-diverso.it', phone: null });
    leadB = await newLead(h.organizationB);
  });

  it('lead obbligatorio per la qualificazione e vietato per gli altri compiti (422 con il campo); lead dell’altra azienda ⇒ 404 o 422', async () => {
    expect((await api<ErrorResponse>(`/agent-reports/preflight?taskKey=${LEAD_TASK}`)).body).toMatchObject({
      code: 'AGENT_REPORT_SUBJECT_REQUIRED',
      field: 'leadId',
    });
    expect((await api<ErrorResponse>(`/agent-reports/preflight?taskKey=${TASK}&leadId=${leadA}`)).body).toMatchObject({
      code: 'AGENT_REPORT_SUBJECT_NOT_ALLOWED',
      field: 'leadId',
    });
    expect((await preflightLead(leadB)).status).toBe(404);
    expect((await api(`/agent-reports/preflight?taskKey=${LEAD_TASK}&leadId=123`)).status).toBe(400);
    const missing = await ask({ taskKey: LEAD_TASK });
    expect(missing.status).toBe(422);
    expect(missing.body).toMatchObject({ code: 'AGENT_REPORT_SUBJECT_REQUIRED', field: 'leadId' });
    const notAllowed = await ask({ taskKey: 'ceo.briefing', leadId: leadA });
    expect(notAllowed.body).toMatchObject({ code: 'AGENT_REPORT_SUBJECT_NOT_ALLOWED', field: 'leadId' });
    const other = await ask({ taskKey: LEAD_TASK, leadId: leadB });
    expect(other.status).toBe(422);
    expect(other.body).toMatchObject({ code: 'AGENT_REPORT_SUBJECT_NOT_FOUND', field: 'leadId' });
    const rows = await h.db.select().from(schema.agentReports).where(eq(schema.agentReports.taskKey, LEAD_TASK));
    expect(rows).toEqual([]);
  });

  it('verifica preventiva per il lead: dati personali (solo Europa o locale), dati che partirebbero campo per campo, mai l’indirizzo né il telefono', async () => {
    const before = await preflightLead(leadA);
    expect(before.body).toMatchObject({ dataClass: 'personal', allowedRegions: ['local', 'eu'], blockers: ['MODEL_NOT_ASSIGNED'], subject: { kind: 'lead', id: leadA } });
    const assigned = await api<Reply<ModelAssignmentUpdateResponse>>('/models/assignments/cmo', {
      method: 'PUT',
      body: { primaryEntryId: entryA, fallbackEntryId: null, effort: 'medium', expectedVersion: 0 },
    });
    expect(assigned.status).toBe(200);
    const ready = await preflightLead(leadA);
    expect(ready.body).toMatchObject({ canStart: true, blockers: [], willUse: 'primary', pending: null });
    expect(ready.body.candidates.map((c) => [c.status, c.region])).toEqual([['allowed', 'eu']]);
    expect(ready.body.dataGroups).toEqual(['schemaVersion', 'generatedAt', 'today', 'lead', 'mail', 'checks']);
    expect(ready.body.facts).toMatchObject({ lead: { contactName: 'Laura Fenzi', email: { domain: 'zefiro-logistica.it', generic: false }, hasPhone: true } });
    const text = JSON.stringify(ready.body.facts);
    expect(text).not.toContain('laura.fenzi@');
    expect(text).not.toContain('7654321');
    expect(ready.body.budget.maxCostEur).not.toBeNull();
  });

  it('richiesta: 202, una sola in corso per lo stesso lead (409 con il rapporto), un altro lead sì; preflight del lead lo dice', async () => {
    const reply = await ask({ taskKey: LEAD_TASK, leadId: leadA });
    expect(reply.status).toBe(202);
    expect(reply.body).toMatchObject({ taskKey: LEAD_TASK, agentKey: 'cmo', status: 'queued', leadId: leadA, checks: null, origin: 'manual' });
    qualificationId = reply.body.id;
    const again = await ask({ taskKey: LEAD_TASK, leadId: leadA });
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: 'AGENT_REPORT_PENDING', reportId: qualificationId });
    expect((await preflightLead(leadA)).body).toMatchObject({ blockers: ['REPORT_PENDING'], pending: { id: qualificationId } });
    expect((await preflightLead(leadOther)).body).toMatchObject({ blockers: [], pending: null });
    const other = await ask({ taskKey: LEAD_TASK, leadId: leadOther });
    expect(other.status).toBe(202);
    // Gli altri compiti restano come prima: il rapporto del CTO non è bloccato dalle qualificazioni.
    expect((await preflight()).body.blockers).not.toContain('REPORT_PENDING');
  });

  it('completata: controlli nella scheda, elenco filtrato per lead, nessuno stato del rapporto', async () => {
    const facts = (await readLeadQualificationFacts(h.db, { organizationId: h.organizationA, leadId: leadA, now: new Date(NOW) })) as unknown as JsonObject;
    expect(await claimAgentReport(h.db, { organizationId: h.organizationA, reportId: qualificationId, input: facts, now: new Date(NOW) })).not.toBeNull();
    const callId = await recordStartedModelCall(h.db, {
      reservation: { budgetVersionId: budgetA, reservedEur: '0.0500' },
      organizationId: h.organizationA,
      agentKey: 'cmo',
      taskKey: LEAD_TASK,
      target: {
        agentId: await agentId('cmo'),
        dataClass: 'personal',
        assignmentId: await cmoAssignment(),
        entryId: entryA,
        route: 'anthropic_bedrock',
        modelId: 'eu.anthropic.fable-5-2',
        region: 'eu',
        overrideId: null,
        attempt: 1,
      },
      now: new Date(NOW),
    });
    const checks = checkLeadQualification(lead, facts);
    await finishAgentReport(h.db, {
      organizationId: h.organizationA,
      reportId: qualificationId,
      now: new Date(Date.parse(NOW) + 20_000),
      outcome: {
        status: 'completed',
        output: lead,
        modelCallIds: [callId],
        modelEntryId: entryA,
        region: 'eu',
        forced: false,
        estimatedCost: '0.0200',
        currency: 'USD',
        outputChecks: checks as unknown as JsonObject,
      },
    });
    const detail = await api<AgentReportResponse>(`/agent-reports/${qualificationId}`);
    expect(detail.body).toMatchObject({ status: 'completed', leadId: leadA, reportStatus: null, findings: { critical: 0, warning: 0, info: 0 }, output: lead, checks });
    expect(detail.body.input).toEqual(facts);
    const list = await api<ListResponse<AgentReportListItem>>(`/agent-reports?taskKey=${LEAD_TASK}&leadId=${leadA}`);
    expect(list.body.items.map((r) => [r.id, r.leadId])).toEqual([[qualificationId, leadA]]);
    expect((await api<ListResponse<AgentReportListItem>>(`/agent-reports?leadId=${leadB}`)).body.total).toBe(0);
    expect((await api(`/agent-reports/${qualificationId}`, { session: h.sessionB })).status).toBe(404);
    // Il CMO non cambia lo stato del lead.
    const [row] = await h.db.select({ status: schema.leads.status }).from(schema.leads).where(eq(schema.leads.id, leadA));
    expect(row?.status).toBe('new');
  });
});

describe('smistamento della posta del CMO', () => {
  const MAIL_TASK = 'cmo.mail_triage';
  const ADDRESS = 'laura.fenzi@zefiro-logistica.it';
  let runA = '';
  let runB = '';
  let newest = '';
  let older = '';
  let decided = '';
  let theirs = '';
  let triageId = '';
  let sequence = 0;
  const preflightMail = (id: string, session?: string) =>
    api<Reply<AgentReportPreflightResponse>>(`/agent-reports/preflight?taskKey=${MAIL_TASK}&mailCandidateId=${id}`, session ? { session } : {});
  const batchPreflight = (session?: string) =>
    api<Reply<MailTriageBatchPreflightResponse>>('/agent-reports/mail-triage/batch/preflight', session ? { session } : {});
  const batch = (body: unknown = {}, session?: string) =>
    api<Reply<MailTriageBatchResponse>>('/agent-reports/mail-triage/batch', { method: 'POST', body, ...(session ? { session } : {}) });
  const candidates = (query = '', session?: string) =>
    api<Reply<ListResponse<MailCandidateResponse>>>(`/mail/candidates${query}`, session ? { session } : {});
  const newRun = async (organizationId: string, userId: string) => {
    const [row] = await h.db
      .insert(schema.mailRuns)
      .values({ organizationId, purpose: 'leads', trigger: 'manual', requestedBy: userId })
      .returning({ id: schema.mailRuns.id });
    return row?.id as string;
  };
  const newCandidate = async (organizationId: string, runId: string, fields: Partial<typeof schema.mailLeadCandidates.$inferInsert> = {}) => {
    sequence += 1;
    const [row] = await h.db
      .insert(schema.mailLeadCandidates)
      .values({
        organizationId,
        runId,
        messageId: `triage-${sequence}`,
        threadId: `triage-t${sequence}`,
        senderAddress: ADDRESS,
        senderName: 'Laura Fenzi',
        subject: 'Richiesta di preventivo',
        excerpt: 'Vorremmo un gestionale per le consegne.',
        receivedAt: new Date(Date.parse(NOW) - 86_400_000 + sequence * 60_000).toISOString(),
        ...fields,
      })
      .returning({ id: schema.mailLeadCandidates.id });
    return row?.id as string;
  };
  const triage: MailTriageReportOutput = {
    label: 'spam',
    confidence: 'alta',
    reason: 'Pubblicità non chiesta.',
    suggestedAction: 'scarta',
    discardReason: 'Pubblicità',
  };

  beforeAll(async () => {
    runA = await newRun(h.organizationA, h.userA);
    runB = await newRun(h.organizationB, h.userB);
    older = await newCandidate(h.organizationA, runA);
    newest = await newCandidate(h.organizationA, runA, { senderAddress: 'mario@gmail.com' });
    decided = await newCandidate(h.organizationA, runA);
    await h.db
      .update(schema.mailLeadCandidates)
      .set({ status: 'discarded', decidedBy: h.userA, decidedAt: NOW })
      .where(eq(schema.mailLeadCandidates.id, decided));
    theirs = await newCandidate(h.organizationB, runB);
  });

  it('candidato obbligatorio e vietato altrove (422 con il campo mailCandidateId); altra azienda ⇒ 404 o 422; già deciso ⇒ 422', async () => {
    expect((await api<ErrorResponse>(`/agent-reports/preflight?taskKey=${MAIL_TASK}`)).body).toMatchObject({
      code: 'AGENT_REPORT_SUBJECT_REQUIRED',
      field: 'mailCandidateId',
    });
    expect((await api<ErrorResponse>(`/agent-reports/preflight?taskKey=${TASK}&mailCandidateId=${older}`)).body).toMatchObject({
      code: 'AGENT_REPORT_SUBJECT_NOT_ALLOWED',
      field: 'mailCandidateId',
    });
    expect((await api<ErrorResponse>(`/agent-reports/preflight?taskKey=${MAIL_TASK}&leadId=${missingId()}&mailCandidateId=${older}`)).body).toMatchObject({
      code: 'AGENT_REPORT_SUBJECT_NOT_ALLOWED',
      field: 'leadId',
    });
    expect((await preflightMail(theirs)).status).toBe(404);
    expect((await api(`/agent-reports/preflight?taskKey=${MAIL_TASK}&mailCandidateId=123`)).status).toBe(400);
    expect((await ask({ taskKey: MAIL_TASK })).body).toMatchObject({ code: 'AGENT_REPORT_SUBJECT_REQUIRED', field: 'mailCandidateId' });
    expect((await ask({ taskKey: 'cmo.lead_qualification', mailCandidateId: older })).body).toMatchObject({
      code: 'AGENT_REPORT_SUBJECT_NOT_ALLOWED',
      field: 'mailCandidateId',
    });
    const other = await ask({ taskKey: MAIL_TASK, mailCandidateId: theirs });
    expect(other.status).toBe(422);
    expect(other.body).toMatchObject({ code: 'AGENT_REPORT_SUBJECT_NOT_FOUND', field: 'mailCandidateId' });
    const done = await ask({ taskKey: MAIL_TASK, mailCandidateId: decided });
    expect(done.status).toBe(422);
    expect(done.body).toMatchObject({ code: 'AGENT_REPORT_SUBJECT_NOT_PENDING', field: 'mailCandidateId' });
    const rows = await h.db.select().from(schema.agentReports).where(eq(schema.agentReports.taskKey, MAIL_TASK));
    expect(rows).toEqual([]);
  });

  it('verifica preventiva del candidato: dati personali, dati campo per campo senza l’indirizzo; già deciso ⇒ SUBJECT_NOT_PENDING', async () => {
    const ready = await preflightMail(older);
    expect(ready.body).toMatchObject({
      dataClass: 'personal',
      allowedRegions: ['local', 'eu'],
      canStart: true,
      blockers: [],
      subject: { kind: 'mail_candidate', id: older },
      dataGroups: ['schemaVersion', 'generatedAt', 'today', 'message', 'sender', 'checks'],
    });
    expect(ready.body.facts).toMatchObject({ sender: { domain: 'zefiro-logistica.it', genericMailbox: false, displayName: 'Laura Fenzi' } });
    expect(JSON.stringify(ready.body.facts)).not.toContain(ADDRESS);
    const done = await preflightMail(decided);
    expect(done.body).toMatchObject({ facts: null, canStart: false, blockers: ['SUBJECT_NOT_PENDING'] });
  });

  it('lotto, prima: quanti partirebbero, costo per candidato e in tutto; poi la richiesta di uno solo lo toglie dal lotto', async () => {
    const before = await batchPreflight();
    expect(before.status).toBe(200);
    expect(before.body).toMatchObject({ eligible: 2, eligibleTotal: 2, limit: 20, canStart: true, blockers: [], skipped: { ALREADY_TRIAGED: 0, IN_PROGRESS: 0 } });
    expect(before.body.preflight).toMatchObject({ taskKey: MAIL_TASK, subject: null, facts: null });
    const perCandidate = before.body.maxCostPerCandidateEur;
    expect(perCandidate).not.toBeNull();
    expect(Number(before.body.maxCostTotalEur)).toBeCloseTo(Number(perCandidate) * 2, 4);
    expect(before.body).toMatchObject({ totalWithinMonth: true, totalWithinDay: true });

    const reply = await ask({ taskKey: MAIL_TASK, mailCandidateId: older });
    expect(reply.status).toBe(202);
    expect(reply.body).toMatchObject({ taskKey: MAIL_TASK, status: 'queued', mailCandidateId: older, leadId: null, checks: null });
    triageId = reply.body.id;
    const again = await ask({ taskKey: MAIL_TASK, mailCandidateId: older });
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: 'AGENT_REPORT_PENDING', reportId: triageId });
    expect((await preflightMail(older)).body).toMatchObject({ blockers: ['REPORT_PENDING'], pending: { id: triageId } });
    expect((await batchPreflight()).body).toMatchObject({ eligible: 1, skipped: { IN_PROGRESS: 1 } });
  });

  it('candidati con l’ultimo smistamento e il filtro (in corso, da smistare); altra azienda esclusa', async () => {
    const all = await candidates('?status=pending');
    const byId = new Map(all.body.items.map((item) => [item.id, item]));
    expect(byId.get(older)?.triage).toMatchObject({ reportId: triageId, status: 'queued', label: null, checks: null });
    expect(byId.get(newest)?.triage).toBeNull();
    expect((await candidates('?triage=pending')).body.items.map((item) => item.id)).toEqual([older]);
    expect((await candidates('?status=pending&triage=none')).body.items.map((item) => item.id)).toEqual([newest]);
    expect((await candidates('?triage=urgente')).status).toBe(400);
    expect((await candidates('?triage=pending', h.sessionB)).body.total).toBe(0);
  });

  it('lotto: 202 con un rapporto per ogni candidato rimasto e il lavoro accodato; poi niente da smistare', async () => {
    const reply = await batch();
    expect(reply.status).toBe(202);
    expect(reply.body).toMatchObject({ created: 1, limit: 20, skipped: { ALREADY_TRIAGED: 0, IN_PROGRESS: 1, OVER_LIMIT: 0, NOT_PENDING: 0 } });
    const [created] = reply.body.reportIds;
    const [row] = await h.db.select().from(schema.agentReports).where(eq(schema.agentReports.id, created as string));
    expect(row).toMatchObject({ mailCandidateId: newest, status: 'queued', origin: 'manual', requestedBy: h.userA });
    const jobs = await h.db.execute<{ data: Record<string, unknown> }>(sql`select data from pgboss.job where name = ${AGENT_REPORT_QUEUE}`);
    expect(jobs.map((j) => j.data)).toContainEqual({ organizationId: h.organizationA, reportId: created });
    expect((await batch({ limit: 5 })).status).toBe(400);
    const empty = await batchPreflight();
    expect(empty.body).toMatchObject({ eligible: 0, canStart: false, blockers: ['NOTHING_TO_TRIAGE'], maxCostTotalEur: '0.0000' });
    expect((await batch()).body).toMatchObject({ created: 0, reportIds: [] });
    // L'altra azienda ha il suo lotto, con i suoi candidati.
    expect((await batchPreflight(h.sessionB)).body).toMatchObject({ eligible: 1 });
  });

  it('completato: etichetta, motivo e controlli accanto al candidato e nella scheda; filtro per etichetta; lo stato del candidato non cambia', async () => {
    const facts = (await readMailTriageFacts(h.db, { organizationId: h.organizationA, candidateId: older, now: new Date(NOW) })) as unknown as JsonObject;
    expect(await claimAgentReport(h.db, { organizationId: h.organizationA, reportId: triageId, input: facts, now: new Date(NOW) })).not.toBeNull();
    const callId = await recordStartedModelCall(h.db, {
      reservation: { budgetVersionId: budgetA, reservedEur: '0.0500' },
      organizationId: h.organizationA,
      agentKey: 'cmo',
      taskKey: MAIL_TASK,
      target: {
        agentId: await agentId('cmo'),
        dataClass: 'personal',
        assignmentId: await cmoAssignment(),
        entryId: entryA,
        route: 'anthropic_bedrock',
        modelId: 'eu.anthropic.fable-5-2',
        region: 'eu',
        overrideId: null,
        attempt: 1,
      },
      now: new Date(NOW),
    });
    const checks = checkMailTriage(triage, facts);
    await finishAgentReport(h.db, {
      organizationId: h.organizationA,
      reportId: triageId,
      now: new Date(Date.parse(NOW) + 20_000),
      outcome: {
        status: 'completed',
        output: triage,
        modelCallIds: [callId],
        modelEntryId: entryA,
        region: 'eu',
        forced: false,
        estimatedCost: '0.0050',
        currency: 'USD',
        outputChecks: checks as unknown as JsonObject,
      },
    });
    const detail = await api<AgentReportResponse>(`/agent-reports/${triageId}`);
    expect(detail.body).toMatchObject({ status: 'completed', mailCandidateId: older, leadId: null, reportStatus: null, output: triage, checks });
    const card = await api<MailCandidateResponse>(`/mail/candidates/${older}`);
    expect(card.body.status).toBe('pending');
    expect(card.body.triage).toMatchObject({
      reportId: triageId,
      status: 'completed',
      label: 'spam',
      confidence: 'alta',
      reason: 'Pubblicità non chiesta.',
      suggestedAction: 'scarta',
      discardReason: 'Pubblicità',
      checks: { passed: true },
    });
    expect((await candidates('?triage=spam')).body.items.map((item) => item.id)).toEqual([older]);
    expect((await candidates('?triage=altro')).body.total).toBe(0);
    const list = await api<ListResponse<AgentReportListItem>>(`/agent-reports?taskKey=${MAIL_TASK}&mailCandidateId=${older}`);
    expect(list.body.items.map((r) => [r.id, r.mailCandidateId])).toEqual([[triageId, older]]);
    // Lo scarto resta del proprietario, con il suo motivo: lo smistamento non lo fa e non lo cambia.
    const discarded = await api<MailCandidateResponse>(`/mail/candidates/${older}/discard`, { method: 'POST', body: { reason: 'Deciso da me' } });
    expect(discarded.body).toMatchObject({ status: 'discarded', discardedReason: 'Deciso da me', triage: { reportId: triageId, label: 'spam' } });
    expect((await api(`/mail/candidates/${older}`, { session: h.sessionB })).status).toBe(404);
  });
});

async function cmoAssignment(): Promise<string> {
  const [row] = await h.db
    .select({ id: schema.modelAssignments.id })
    .from(schema.modelAssignments)
    .where(and(eq(schema.modelAssignments.organizationId, h.organizationA), eq(schema.modelAssignments.agentId, await agentId('cmo'))));
  return row?.id as string;
}

describe('bozza d’offerta del CMO', () => {
  const OFFER_TASK = 'cmo.offer_draft';
  let opportunityA = '';
  let opportunityOther = '';
  let opportunityChf = '';
  let opportunityB = '';
  let draftId = '';
  const preflightOffer = (opportunityId: string, session?: string) =>
    api<Reply<AgentReportPreflightResponse>>(`/agent-reports/preflight?taskKey=${OFFER_TASK}&opportunityId=${opportunityId}`, session ? { session } : {});
  const newOpportunity = async (organizationId: string, fields: Partial<typeof schema.opportunities.$inferInsert> = {}) => {
    const [client] = await h.db
      .insert(schema.clients)
      .values({ organizationId, kind: 'company', name: 'Zefiro Logistica Srl', email: 'acquisti@zefiro-logistica.it' })
      .returning({ id: schema.clients.id });
    const [row] = await h.db
      .insert(schema.opportunities)
      .values({ organizationId, clientId: client?.id as string, title: 'Gestionale consegne', stage: 'open', ...fields })
      .returning({ id: schema.opportunities.id });
    return row?.id as string;
  };
  const draft: OfferDraftReportOutput = {
    subject: 'Proposta per il gestionale delle consegne',
    body: 'Buongiorno,\n\nle proponiamo lo sviluppo del gestionale.\n\nIl team commerciale',
    items: [{ code: 'SVIL-GEST', quantity: 1, note: null }],
    openQuestions: [],
    assumptions: [],
  };

  beforeAll(async () => {
    opportunityA = await newOpportunity(h.organizationA);
    opportunityOther = await newOpportunity(h.organizationA, { title: 'Sito vetrina' });
    opportunityChf = await newOpportunity(h.organizationA, { title: 'In franchi', currency: 'CHF' });
    opportunityB = await newOpportunity(h.organizationB);
  });

  it('trattativa obbligatoria per la bozza e vietata altrove (422 su opportunityId); altra azienda ⇒ 404 o 422', async () => {
    expect((await api<ErrorResponse>(`/agent-reports/preflight?taskKey=${OFFER_TASK}`)).body).toMatchObject({
      code: 'AGENT_REPORT_SUBJECT_REQUIRED',
      field: 'opportunityId',
    });
    expect((await api<ErrorResponse>(`/agent-reports/preflight?taskKey=${TASK}&opportunityId=${opportunityA}`)).body).toMatchObject({
      code: 'AGENT_REPORT_SUBJECT_NOT_ALLOWED',
      field: 'opportunityId',
    });
    expect((await preflightOffer(opportunityB)).status).toBe(404);
    expect((await preflightOffer(missingId())).status).toBe(404);
    expect((await api(`/agent-reports/preflight?taskKey=${OFFER_TASK}&opportunityId=123`)).status).toBe(400);
    expect((await ask({ taskKey: OFFER_TASK })).body).toMatchObject({ code: 'AGENT_REPORT_SUBJECT_REQUIRED', field: 'opportunityId' });
    expect((await ask({ taskKey: 'cmo.lead_qualification', opportunityId: opportunityA })).body).toMatchObject({
      code: 'AGENT_REPORT_SUBJECT_NOT_ALLOWED',
      field: 'opportunityId',
    });
    const other = await ask({ taskKey: OFFER_TASK, opportunityId: opportunityB });
    expect(other.status).toBe(422);
    expect(other.body).toMatchObject({ code: 'AGENT_REPORT_SUBJECT_NOT_FOUND', field: 'opportunityId' });
    expect(await h.db.select().from(schema.agentReports).where(eq(schema.agentReports.taskKey, OFFER_TASK))).toEqual([]);
  });

  it('verifica preventiva: listino vuoto ⇒ CATALOG_EMPTY; con il listino i dati campo per campo, mai l’email del cliente', async () => {
    const empty = await preflightOffer(opportunityA);
    expect(empty.body).toMatchObject({ dataClass: 'confidential', allowedRegions: ['local', 'eu'], subject: { kind: 'opportunity', id: opportunityA }, facts: null });
    expect(empty.body.blockers).toContain('CATALOG_EMPTY');
    expect(empty.body.canStart).toBe(false);
    expect(
      (await api('/service-catalog', { body: { code: 'SVIL-GEST', description: 'Sviluppo del gestionale', unitAmount: '9000', unit: 'forfait', kind: 'work', vatRate: '22' } })).status,
    ).toBe(201);
    const ready = await preflightOffer(opportunityA);
    expect(ready.body).toMatchObject({ canStart: true, blockers: [], pending: null });
    expect(ready.body.facts).toMatchObject({
      opportunity: { title: 'Gestionale consegne', stage: 'open', currency: 'EUR' },
      counterparty: { clientKind: 'company', companyName: 'Zefiro Logistica Srl' },
      catalog: { currency: 'EUR', items: [{ code: 'SVIL-GEST', unitAmount: '9000.00' }] },
    });
    expect(JSON.stringify(ready.body.facts)).not.toContain('acquisti@');
    // listino solo in euro: la trattativa in franchi non parte
    expect((await preflightOffer(opportunityChf)).body.blockers).toContain('CATALOG_EMPTY');
    expect((await ask({ taskKey: OFFER_TASK, opportunityId: opportunityChf })).status).toBe(202);
  });

  it('richiesta: 202, una sola in corso per la stessa trattativa (409 con il rapporto); un’altra sì; chiusa ⇒ 422 SUBJECT_CLOSED', async () => {
    const reply = await ask({ taskKey: OFFER_TASK, opportunityId: opportunityA });
    expect(reply.status).toBe(202);
    expect(reply.body).toMatchObject({ taskKey: OFFER_TASK, agentKey: 'cmo', status: 'queued', opportunityId: opportunityA, leadId: null, checks: null });
    draftId = reply.body.id;
    const again = await ask({ taskKey: OFFER_TASK, opportunityId: opportunityA });
    expect(again).toMatchObject({ status: 409, body: { code: 'AGENT_REPORT_PENDING', reportId: draftId } });
    expect((await preflightOffer(opportunityA)).body).toMatchObject({ blockers: ['REPORT_PENDING'], pending: { id: draftId } });
    expect((await ask({ taskKey: OFFER_TASK, opportunityId: opportunityOther })).status).toBe(202);
    const closed = await newOpportunity(h.organizationA, { title: 'Persa', stage: 'lost', lostReason: 'Prezzo' });
    expect((await preflightOffer(closed)).body.blockers).toContain('SUBJECT_CLOSED');
    const denied = await ask({ taskKey: OFFER_TASK, opportunityId: closed });
    expect(denied).toMatchObject({ status: 422, body: { code: 'AGENT_REPORT_SUBJECT_CLOSED', field: 'opportunityId' } });
  });

  it('completata: controlli nella scheda, elenco filtrato per trattativa', async () => {
    const facts = (await readOfferDraftFacts(h.db, { organizationId: h.organizationA, opportunityId: opportunityA, now: new Date(NOW) })) as unknown as JsonObject;
    expect(await claimAgentReport(h.db, { organizationId: h.organizationA, reportId: draftId, input: facts, now: new Date(NOW) })).not.toBeNull();
    const callId = await recordStartedModelCall(h.db, {
      reservation: { budgetVersionId: budgetA, reservedEur: '0.0500' },
      organizationId: h.organizationA,
      agentKey: 'cmo',
      taskKey: OFFER_TASK,
      target: {
        agentId: await agentId('cmo'),
        dataClass: 'confidential',
        assignmentId: await cmoAssignment(),
        entryId: entryA,
        route: 'anthropic_bedrock',
        modelId: 'eu.anthropic.fable-5-2',
        region: 'eu',
        overrideId: null,
        attempt: 1,
      },
      now: new Date(NOW),
    });
    const checks = checkOfferDraft(draft, facts);
    await finishAgentReport(h.db, {
      organizationId: h.organizationA,
      reportId: draftId,
      now: new Date(Date.parse(NOW) + 20_000),
      outcome: {
        status: 'completed',
        output: draft,
        modelCallIds: [callId],
        modelEntryId: entryA,
        region: 'eu',
        forced: false,
        estimatedCost: '0.0200',
        currency: 'USD',
        outputChecks: checks as unknown as JsonObject,
      },
    });
    const detail = await api<AgentReportResponse>(`/agent-reports/${draftId}`);
    expect(detail.body).toMatchObject({ status: 'completed', opportunityId: opportunityA, reportStatus: null, output: draft, checks: { passed: true } });
    const list = await api<ListResponse<AgentReportListItem>>(`/agent-reports?opportunityId=${opportunityA}`);
    expect(list.body.items.map((r) => [r.id, r.opportunityId])).toEqual([[draftId, opportunityA]]);
    expect((await api<ListResponse<AgentReportListItem>>(`/agent-reports?opportunityId=${opportunityB}`)).body.total).toBe(0);
    // Il CMO non cambia la trattativa e non crea versioni.
    const [row] = await h.db.select({ stage: schema.opportunities.stage }).from(schema.opportunities).where(eq(schema.opportunities.id, opportunityA));
    expect(row?.stage).toBe('open');
  });
});

describe('stima del CTO e margine della trattativa', () => {
  const ESTIMATE_TASK = 'cto.offer_estimate';
  let opportunityA = '';
  let opportunityB = '';
  const preflightEstimate = (opportunityId: string, session?: string) =>
    api<Reply<AgentReportPreflightResponse>>(`/agent-reports/preflight?taskKey=${ESTIMATE_TASK}&opportunityId=${opportunityId}`, session ? { session } : {});
  const margin = (opportunityId: string, session?: string) =>
    api<Reply<OpportunityMarginResponse>>(`/opportunities/${opportunityId}/margin`, session ? { session } : {});
  const newOpportunity = async (organizationId: string, fields: Partial<typeof schema.opportunities.$inferInsert> = {}) => {
    const [client] = await h.db
      .insert(schema.clients)
      .values({ organizationId, kind: 'company', name: 'Borea Trasporti Srl', email: 'ufficio@borea-trasporti.it' })
      .returning({ id: schema.clients.id });
    const [row] = await h.db
      .insert(schema.opportunities)
      .values({ organizationId, clientId: client?.id as string, title: 'Portale clienti', stage: 'open', ...fields })
      .returning({ id: schema.opportunities.id });
    return row?.id as string;
  };
  const clean: OfferEstimateReportOutput = {
    solution: 'Portale web con accesso dei clienti e consultazione delle spedizioni.',
    phases: [
      { name: 'Analisi', daysMin: 2, daysMax: 3, notes: null },
      { name: 'Sviluppo', daysMin: 8, daysMax: 12.5, notes: 'Pagine e servizi del portale.' },
    ],
    dependencies: ['Accesso ai dati delle spedizioni.'],
    risks: [{ text: 'Dati delle spedizioni incompleti.', impact: 'medio' }],
    assumptions: ['Una sola lingua.'],
    confidence: 'media',
  };
  const grave: OfferEstimateReportOutput = { ...clean, solution: 'Portale da 12.000 € con accesso dei clienti.' };

  /** Stima completata come la scriverebbe il worker, con i controlli calcolati dal codice. */
  async function completeEstimate(reportId: string, opportunityId: string, output: OfferEstimateReportOutput, finishedAtMs: number) {
    const facts = (await readOfferEstimateFacts(h.db, { organizationId: h.organizationA, opportunityId, now: new Date(NOW) })) as unknown as JsonObject;
    expect(await claimAgentReport(h.db, { organizationId: h.organizationA, reportId, input: facts, now: new Date(NOW) })).not.toBeNull();
    const callId = await recordStartedModelCall(h.db, {
      reservation: { budgetVersionId: budgetA, reservedEur: '0.0500' },
      organizationId: h.organizationA,
      agentKey: 'cto',
      taskKey: ESTIMATE_TASK,
      target: {
        agentId: await ctoId(),
        dataClass: 'confidential',
        assignmentId: assignmentA,
        entryId: entryA,
        route: 'anthropic_bedrock',
        modelId: 'eu.anthropic.fable-5-2',
        region: 'eu',
        overrideId: null,
        attempt: 1,
      },
      now: new Date(NOW),
    });
    const checks = checkOfferEstimate(output, facts as unknown as OfferEstimateFacts);
    await finishAgentReport(h.db, {
      organizationId: h.organizationA,
      reportId,
      now: new Date(finishedAtMs),
      outcome: {
        status: 'completed',
        output,
        modelCallIds: [callId],
        modelEntryId: entryA,
        region: 'eu',
        forced: false,
        estimatedCost: '0.0200',
        currency: 'USD',
        outputChecks: checks as unknown as JsonObject,
      },
    });
    return checks;
  }

  beforeAll(async () => {
    opportunityA = await newOpportunity(h.organizationA);
    opportunityB = await newOpportunity(h.organizationB);
  });

  it('trattativa obbligatoria; altra azienda ⇒ 404 o 422; dati senza importi né indirizzi; chiusa ⇒ SUBJECT_CLOSED', async () => {
    expect((await api<ErrorResponse>(`/agent-reports/preflight?taskKey=${ESTIMATE_TASK}`)).body).toMatchObject({
      code: 'AGENT_REPORT_SUBJECT_REQUIRED',
      field: 'opportunityId',
    });
    expect((await ask({ taskKey: ESTIMATE_TASK })).body).toMatchObject({ code: 'AGENT_REPORT_SUBJECT_REQUIRED', field: 'opportunityId' });
    expect((await preflightEstimate(opportunityB)).status).toBe(404);
    expect((await ask({ taskKey: ESTIMATE_TASK, opportunityId: opportunityB })).body).toMatchObject({ code: 'AGENT_REPORT_SUBJECT_NOT_FOUND', field: 'opportunityId' });

    await h.db.insert(schema.proposals).values({
      organizationId: h.organizationA,
      opportunityId: opportunityA,
      version: 1,
      amount: '9000.00',
      subject: 'Proposta per il portale',
      body: 'Gentile cliente, il portale costa 9.000 € in tutto. Scriva a ufficio@borea-trasporti.it.',
    });
    const ready = await preflightEstimate(opportunityA);
    expect(ready.body).toMatchObject({
      agentKey: 'cto',
      dataClass: 'confidential',
      allowedRegions: ['local', 'eu'],
      subject: { kind: 'opportunity', id: opportunityA },
      canStart: true,
      blockers: [],
    });
    expect(ready.body.facts).toMatchObject({ opportunity: { title: 'Portale clienti', stage: 'open' }, offer: { version: 1, redacted: true }, versionsTotal: 1 });
    const sent = JSON.stringify(ready.body.facts);
    expect(sent).not.toContain('9000');
    expect(sent).not.toContain('9.000');
    expect(sent).not.toContain('ufficio@');
    expect(sent).not.toContain('Borea');

    const closed = await newOpportunity(h.organizationA, { title: 'Vinta', stage: 'won' });
    expect((await preflightEstimate(closed)).body.blockers).toContain('SUBJECT_CLOSED');
    expect(await ask({ taskKey: ESTIMATE_TASK, opportunityId: closed })).toMatchObject({
      status: 422,
      body: { code: 'AGENT_REPORT_SUBJECT_CLOSED', field: 'opportunityId' },
    });
  });

  it('margine senza costo né stima: motivi in codici, righe senza numeri', async () => {
    expect((await margin(opportunityB)).status).toBe(404);
    expect((await margin(missingId())).status).toBe(404);
    expect((await margin('123')).status).toBe(404);
    const reply = await margin(opportunityA);
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({ opportunityId: opportunityA, computedAt: NOW, reasons: ['COST_NOT_SET', 'ESTIMATE_MISSING'], estimate: null, cost: null, estimatedCost: null });
    expect(reply.body.versions).toEqual([
      expect.objectContaining({ version: 1, total: '9000.00', currency: 'EUR', marginMin: null, marginMax: null, belowThreshold: null, reason: 'COST_NOT_SET' }),
    ]);
  });

  it('richiesta: 202 e una sola in corso per trattativa; completata pulita ⇒ margine calcolato dal codice', async () => {
    const reply = await ask({ taskKey: ESTIMATE_TASK, opportunityId: opportunityA });
    expect(reply.status).toBe(202);
    expect(reply.body).toMatchObject({ taskKey: ESTIMATE_TASK, agentKey: 'cto', status: 'queued', opportunityId: opportunityA, checks: null });
    const again = await ask({ taskKey: ESTIMATE_TASK, opportunityId: opportunityA });
    expect(again).toMatchObject({ status: 409, body: { code: 'AGENT_REPORT_PENDING', reportId: reply.body.id } });
    const checks = await completeEstimate(reply.body.id, opportunityA, clean, Date.parse(NOW) + 20_000);
    expect(checks.passed).toBe(true);
    const detail = await api<AgentReportResponse>(`/agent-reports/${reply.body.id}`);
    expect(detail.body).toMatchObject({ status: 'completed', opportunityId: opportunityA, output: clean, checks: { passed: true } });
    expect((await api<ListResponse<AgentReportListItem>>(`/agent-reports?taskKey=${ESTIMATE_TASK}&opportunityId=${opportunityA}`)).body.total).toBe(1);

    // Senza costo dichiarato il margine non si calcola, la stima sì.
    const withoutCost = await margin(opportunityA);
    expect(withoutCost.body.reasons).toEqual(['COST_NOT_SET']);
    expect(withoutCost.body.estimate).toMatchObject({ reportId: reply.body.id, daysMin: '10.0', daysMax: '15.5', phases: 2, confidence: 'media', newerWithErrors: false });

    // Costo 400 €/giorno, soglia 40%: costo 4000–6200 €, margine 5000 (55,6%) – 2800 (31,1%) ⇒ sotto la soglia.
    const cost = await api<Reply<InternalCostResponse>>('/finance/internal-cost', {
      method: 'PUT',
      body: { expectedVersion: 0, dailyCost: '400', marginThresholdPercent: '40', reason: 'Costo di una giornata per le prove' },
    });
    expect(cost.status).toBe(200);
    const computed = await margin(opportunityA);
    expect(computed.body).toMatchObject({
      reasons: [],
      cost: { version: 1, dailyCost: '400.00', currency: 'EUR', marginThresholdPercent: '40.00' },
      estimatedCost: { min: '4000.00', max: '6200.00', currency: 'EUR' },
    });
    expect(computed.body.versions).toEqual([
      expect.objectContaining({
        version: 1,
        total: '9000.00',
        marginMin: '2800.00',
        marginMax: '5000.00',
        marginMinPercent: { value: '31.1', reason: null },
        marginMaxPercent: { value: '55.6', reason: null },
        belowThreshold: true,
        reason: null,
      }),
    ]);
    // Il margine non si salva: nessuna colonna toccata sulla versione.
    const [proposal] = await h.db.select({ amount: schema.proposals.amount }).from(schema.proposals).where(eq(schema.proposals.opportunityId, opportunityA));
    expect(proposal?.amount).toBe('9000.00');
  });

  it('stima più recente con errori gravi: non usata, segnalata; solo stime con errori ⇒ ESTIMATE_HAS_ERRORS', async () => {
    const newer = await ask({ taskKey: ESTIMATE_TASK, opportunityId: opportunityA });
    expect(newer.status).toBe(202);
    const checks = await completeEstimate(newer.body.id, opportunityA, grave, Date.parse(NOW) + 60_000);
    expect(checks.passed).toBe(false);
    expect(checks.graveErrors).toContain('AMOUNT_CLAIM');
    const reply = await margin(opportunityA);
    expect(reply.body.estimate).toMatchObject({ newerWithErrors: true, daysMin: '10.0' });
    expect(reply.body.reasons).toEqual([]);

    const only = await newOpportunity(h.organizationA, { title: 'Solo errori' });
    const report = await ask({ taskKey: ESTIMATE_TASK, opportunityId: only });
    await completeEstimate(report.body.id, only, grave, Date.parse(NOW) + 90_000);
    const bad = await margin(only);
    expect(bad.body).toMatchObject({ reasons: ['ESTIMATE_HAS_ERRORS'], estimate: null, estimatedCost: null });
  });

  it('tipo delle voci: il costo del lavoro contro il solo totale del lavoro; solo prodotti o tipo mancante ⇒ motivo', async () => {
    const newItem = async (code: string, unitAmount: string, unit: string, kind: string) => {
      const reply = await api<ServiceCatalogItemResponse>('/service-catalog', { body: { code, description: code, unitAmount, unit, kind, vatRate: '22' } });
      expect(reply.status, JSON.stringify(reply.body)).toBe(201);
      return reply.body;
    };
    const version = async (items: unknown[]) => {
      const reply = await api<ProposalResponse>(`/opportunities/${opportunityA}/proposals`, { body: { items } });
      expect(reply.status, JSON.stringify(reply.body)).toBe(201);
      return reply.body;
    };
    const product = await newItem('BANQ-PRO', '2400', 'anno', 'product');
    // Prodotto 2.400 € + lavoro scritto a mano 9.000 €: costo 4.000–6.200 € contro i soli 9.000 € del lavoro.
    const mixed = await version([
      { catalogItemId: product.id, quantity: '1' },
      { description: 'Sviluppo del portale', quantity: '1', unit: 'forfait', unitAmount: '9000', kind: 'work', vatRate: '22' },
    ]);
    expect(mixed.items.map((item) => [item.kind, item.kindSource])).toEqual([
      ['product', 'item'],
      ['work', 'item'],
    ]);
    const onlyProducts = await version([{ catalogItemId: product.id, quantity: '1' }]);

    // Una voce «di prima», senza tipo (simulata togliendolo con il guardiano spento), in una versione nuova.
    const legacy = await newItem('VECCHIA-VOCE', '3000', 'forfait', 'work');
    await h.db.execute(sql`alter table service_catalog_items disable trigger service_catalog_items_guard`);
    await h.db.execute(sql`update service_catalog_items set kind = null where id = ${legacy.id}`);
    await h.db.execute(sql`alter table service_catalog_items enable trigger service_catalog_items_guard`);
    const unknown = await version([{ catalogItemId: legacy.id, quantity: '1' }]);
    expect(unknown.items[0]).toMatchObject({ kind: null, kindSource: null });

    const byVersion = async () => new Map((await margin(opportunityA)).body.versions.map((row) => [row.version, row]));
    let rows = await byVersion();
    expect(rows.get(mixed.version)).toMatchObject({
      total: '11400.00',
      basis: 'work_items',
      workTotal: '9000.00',
      productTotal: '2400.00',
      itemsKindUnknown: 0,
      marginMin: '2800.00',
      marginMax: '5000.00',
      marginMinPercent: { value: '31.1', reason: null },
      belowThreshold: true,
      reason: null,
    });
    expect(rows.get(onlyProducts.version)).toMatchObject({ reason: 'NO_WORK_ITEMS', marginMin: null, workTotal: '0.00', productTotal: '2400.00' });
    expect(rows.get(unknown.version)).toMatchObject({ reason: 'ITEM_KIND_UNKNOWN', itemsKindUnknown: 1, workTotal: null });
    // La versione 1, senza righe, resta sul totale con la base dichiarata.
    expect(rows.get(1)).toMatchObject({ basis: 'version_total', workTotal: null, reason: null });

    // Indicato il tipo nel listino, la riga senza tipo ripiega su quello della voce.
    expect((await api(`/service-catalog/${legacy.id}`, { method: 'PATCH', body: { kind: 'work' } })).status).toBe(200);
    rows = await byVersion();
    expect(rows.get(unknown.version)).toMatchObject({ reason: null, workTotal: '3000.00', marginMin: '-3200.00' });
    const detail = await api<{ proposals: ProposalResponse[] }>(`/opportunities/${opportunityA}`);
    const legacyRow = detail.body.proposals.find((proposal) => proposal.id === unknown.id)?.items[0];
    expect(legacyRow).toMatchObject({ kind: 'work', kindSource: 'catalog' });
  });
});

describe('parere del CFO sull’offerta', () => {
  const REVIEW_TASK = 'cfo.offer_review';
  const preflightReview = (opportunityId: string) =>
    api<Reply<AgentReportPreflightResponse>>(`/agent-reports/preflight?taskKey=${REVIEW_TASK}&opportunityId=${opportunityId}`);
  let vat = 9_876_543_210;
  const newOpportunity = async (organizationId: string, fields: Partial<typeof schema.opportunities.$inferInsert> = {}) => {
    vat += 1;
    const [client] = await h.db
      .insert(schema.clients)
      .values({ organizationId, kind: 'company', name: 'Libeccio Servizi Srl', email: 'conti@libeccio-servizi.it', vatNumber: String(vat).padStart(11, '0') })
      .returning({ id: schema.clients.id });
    const [row] = await h.db
      .insert(schema.opportunities)
      .values({ organizationId, clientId: client?.id as string, title: 'App prenotazioni', stage: 'open', ...fields })
      .returning({ id: schema.opportunities.id });
    return row?.id as string;
  };
  const estimate: OfferEstimateReportOutput = {
    solution: 'App web per le prenotazioni.',
    phases: [{ name: 'Sviluppo', daysMin: 10, daysMax: 15, notes: null }],
    dependencies: [],
    risks: [],
    assumptions: [],
    confidence: 'media',
  };
  const review: OfferReviewReportOutput = {
    summary: 'Offerta coerente con la stima.',
    assessment: 'rilievi',
    findings: [{ topic: 'stima', severity: 'attenzione', text: 'Intervallo delle giornate da confermare.' }],
    questions: [],
    suggestions: [],
  };

  /** Stima del CTO completata come la scriverebbe il worker. */
  async function completeEstimate(opportunityId: string) {
    const queued = await ask({ taskKey: 'cto.offer_estimate', opportunityId });
    expect(queued.status).toBe(202);
    const facts = (await readOfferEstimateFacts(h.db, { organizationId: h.organizationA, opportunityId, now: new Date(NOW) })) as unknown as JsonObject;
    expect(await claimAgentReport(h.db, { organizationId: h.organizationA, reportId: queued.body.id, input: facts, now: new Date(NOW) })).not.toBeNull();
    const callId = await recordDeniedModelCall(h.db, {
      organizationId: h.organizationA,
      agentKey: 'cto',
      taskKey: 'cto.offer_estimate',
      denyCode: 'MODEL_NOT_ASSIGNED',
      agentId: await ctoId(),
      now: new Date(NOW),
    });
    await finishAgentReport(h.db, {
      organizationId: h.organizationA,
      reportId: queued.body.id,
      now: new Date(Date.parse(NOW) + 10_000),
      outcome: {
        status: 'completed',
        output: estimate,
        modelCallIds: [callId],
        modelEntryId: entryA,
        region: 'eu',
        forced: false,
        estimatedCost: '0.0200',
        currency: 'USD',
        outputChecks: checkOfferEstimate(estimate, facts as unknown as OfferEstimateFacts) as unknown as JsonObject,
      },
    });
  }

  it('trattativa obbligatoria; altra azienda ⇒ 404 o 422; chiusa ⇒ SUBJECT_CLOSED; senza margine ⇒ MARGIN_NOT_AVAILABLE con i motivi', async () => {
    expect((await api<ErrorResponse>(`/agent-reports/preflight?taskKey=${REVIEW_TASK}`)).body).toMatchObject({ code: 'AGENT_REPORT_SUBJECT_REQUIRED', field: 'opportunityId' });
    expect((await ask({ taskKey: REVIEW_TASK })).body).toMatchObject({ code: 'AGENT_REPORT_SUBJECT_REQUIRED', field: 'opportunityId' });
    const other = await newOpportunity(h.organizationB);
    expect((await preflightReview(other)).status).toBe(404);
    expect((await ask({ taskKey: REVIEW_TASK, opportunityId: other })).body).toMatchObject({ code: 'AGENT_REPORT_SUBJECT_NOT_FOUND', field: 'opportunityId' });
    const closed = await newOpportunity(h.organizationA, { stage: 'lost', lostReason: 'Prezzo' });
    expect((await preflightReview(closed)).body.blockers).toContain('SUBJECT_CLOSED');
    expect(await ask({ taskKey: REVIEW_TASK, opportunityId: closed })).toMatchObject({ status: 422, body: { code: 'AGENT_REPORT_SUBJECT_CLOSED', field: 'opportunityId' } });

    const empty = await newOpportunity(h.organizationA);
    const blocked = await preflightReview(empty);
    expect(blocked.status).toBe(200);
    expect(blocked.body).toMatchObject({ agentKey: 'cfo', dataClass: 'confidential', canStart: false, facts: null, margin: { available: false, version: null } });
    expect(blocked.body.blockers).toContain('MARGIN_NOT_AVAILABLE');
    expect(blocked.body.margin?.reasons).toContain('ESTIMATE_MISSING');
    expect(await ask({ taskKey: REVIEW_TASK, opportunityId: empty })).toMatchObject({
      status: 422,
      body: { code: 'AGENT_REPORT_SUBJECT_MARGIN_NOT_AVAILABLE', field: 'opportunityId' },
    });
    expect((await api<ListResponse<AgentReportListItem>>(`/agent-reports?taskKey=${REVIEW_TASK}&opportunityId=${empty}`)).body.total).toBe(0);
  });

  it('con margine: dati campo per campo senza nome, email né partita IVA; 202, una in corso; completato con i controlli', async () => {
    const current = await api<InternalCostResponse>('/finance/internal-cost');
    const cost = await api<Reply<InternalCostResponse>>('/finance/internal-cost', {
      method: 'PUT',
      body: { expectedVersion: current.body.version, dailyCost: '400', marginThresholdPercent: '40', reason: 'Costo per il parere del CFO' },
    });
    expect(cost.status).toBe(200);
    const opportunityId = await newOpportunity(h.organizationA);
    await h.db.transaction(async (tx) => {
      const [proposal] = await tx
        .insert(schema.proposals)
        .values({ organizationId: h.organizationA, opportunityId, version: 1, amount: '9000.00', vatAmount: '0.00', grossAmount: '9000.00', subject: 'Offerta', body: 'Testo' })
        .returning({ id: schema.proposals.id });
      await tx.insert(schema.proposalItems).values({
        organizationId: h.organizationA,
        proposalId: proposal?.id as string,
        position: 1,
        code: 'APP',
        description: 'Sviluppo dell’app',
        quantity: '1',
        unit: 'forfait',
        unitAmount: '9000.00',
        lineAmount: '9000.00',
        lineNetAmount: '9000.00',
        vatRate: '0',
        vatNature: 'N2.2',
        kind: 'work',
      });
    });
    await completeEstimate(opportunityId);

    const ready = await preflightReview(opportunityId);
    expect(ready.body).toMatchObject({ agentKey: 'cfo', subject: { kind: 'opportunity', id: opportunityId }, margin: { available: true, version: 1, reasons: [] } });
    expect(ready.body.blockers).not.toContain('MARGIN_NOT_AVAILABLE');
    // Costo 4.000–6.000 €, margine 3.000–5.000 €: sotto la soglia del 40%.
    expect(ready.body.facts).toMatchObject({
      offer: { version: 1, total: '9000.00' },
      margin: { workTotal: '9000.00', costMin: '4000.00', costMax: '6000.00', marginMin: '3000.00', marginMax: '5000.00', belowThreshold: true },
      client: { overdueInstallments: 0, overdueAmount: '0.00' },
    });
    const sent = JSON.stringify(ready.body.facts);
    for (const secret of ['Libeccio', 'conti@', String(vat).padStart(11, '0')]) expect(sent).not.toContain(secret);

    const reply = await ask({ taskKey: REVIEW_TASK, opportunityId });
    expect(reply.status).toBe(202);
    expect(reply.body).toMatchObject({ taskKey: REVIEW_TASK, agentKey: 'cfo', status: 'queued', opportunityId, checks: null });
    expect(await ask({ taskKey: REVIEW_TASK, opportunityId })).toMatchObject({ status: 409, body: { code: 'AGENT_REPORT_PENDING', reportId: reply.body.id } });

    const facts = (await readOfferReviewFacts(h.db, { organizationId: h.organizationA, opportunityId, now: new Date(NOW) })) as unknown as JsonObject;
    expect(await claimAgentReport(h.db, { organizationId: h.organizationA, reportId: reply.body.id, input: facts, now: new Date(NOW) })).not.toBeNull();
    const callId = await recordDeniedModelCall(h.db, {
      organizationId: h.organizationA,
      agentKey: 'cfo',
      taskKey: REVIEW_TASK,
      denyCode: 'MODEL_NOT_ASSIGNED',
      agentId: await agentId('cfo'),
      now: new Date(NOW),
    });
    await finishAgentReport(h.db, {
      organizationId: h.organizationA,
      reportId: reply.body.id,
      now: new Date(Date.parse(NOW) + 30_000),
      outcome: {
        status: 'completed',
        output: review,
        modelCallIds: [callId],
        modelEntryId: entryA,
        region: 'eu',
        forced: false,
        estimatedCost: '0.0200',
        currency: 'USD',
        outputChecks: checkOfferReview(review, facts) as unknown as JsonObject,
      },
    });
    const detail = await api<AgentReportResponse>(`/agent-reports/${reply.body.id}`);
    expect(detail.body).toMatchObject({ status: 'completed', opportunityId, output: review, checks: { passed: true, graveErrors: [], warnings: [] } });
    const list = await api<ListResponse<AgentReportListItem>>(`/agent-reports?taskKey=${REVIEW_TASK}&opportunityId=${opportunityId}`);
    expect(list.body.total).toBe(1);
    // Il filtro per compito non confonde il parere con la stima della stessa trattativa.
    expect((await api<ListResponse<AgentReportListItem>>(`/agent-reports?opportunityId=${opportunityId}`)).body.total).toBe(2);
  });
});

describe('valutazione del CEO sull’offerta', () => {
  const REVIEW_TASK = 'cfo.offer_review';
  const ASSESSMENT_TASK = 'ceo.offer_assessment';
  const preflightAssessment = (opportunityId: string) =>
    api<Reply<AgentReportPreflightResponse>>(`/agent-reports/preflight?taskKey=${ASSESSMENT_TASK}&opportunityId=${opportunityId}`);
  let vat = 8_765_432_100;
  const newOpportunity = async (organizationId: string, fields: Partial<typeof schema.opportunities.$inferInsert> = {}) => {
    vat += 1;
    const [client] = await h.db
      .insert(schema.clients)
      .values({ organizationId, kind: 'company', name: 'Grecale Servizi Srl', email: 'conti@grecale-servizi.it', vatNumber: String(vat).padStart(11, '0') })
      .returning({ id: schema.clients.id });
    const [row] = await h.db
      .insert(schema.opportunities)
      .values({ organizationId, clientId: client?.id as string, title: 'App prenotazioni', stage: 'open', ...fields })
      .returning({ id: schema.opportunities.id });
    return row?.id as string;
  };
  const estimate: OfferEstimateReportOutput = {
    solution: 'App web per le prenotazioni.',
    phases: [{ name: 'Sviluppo', daysMin: 10, daysMax: 15, notes: null }],
    dependencies: [],
    risks: [],
    assumptions: [],
    confidence: 'media',
  };
  const review: OfferReviewReportOutput = {
    summary: 'Offerta coerente con la stima.',
    assessment: 'rilievi',
    findings: [{ topic: 'stima', severity: 'attenzione', text: 'Intervallo delle giornate da confermare.' }],
    questions: [],
    suggestions: [],
  };

  /** Stima del CTO completata come la scriverebbe il worker. */
  async function completeEstimate(opportunityId: string) {
    const queued = await ask({ taskKey: 'cto.offer_estimate', opportunityId });
    expect(queued.status).toBe(202);
    const facts = (await readOfferEstimateFacts(h.db, { organizationId: h.organizationA, opportunityId, now: new Date(NOW) })) as unknown as JsonObject;
    expect(await claimAgentReport(h.db, { organizationId: h.organizationA, reportId: queued.body.id, input: facts, now: new Date(NOW) })).not.toBeNull();
    const callId = await recordDeniedModelCall(h.db, {
      organizationId: h.organizationA,
      agentKey: 'cto',
      taskKey: 'cto.offer_estimate',
      denyCode: 'MODEL_NOT_ASSIGNED',
      agentId: await ctoId(),
      now: new Date(NOW),
    });
    await finishAgentReport(h.db, {
      organizationId: h.organizationA,
      reportId: queued.body.id,
      now: new Date(Date.parse(NOW) + 10_000),
      outcome: {
        status: 'completed',
        output: estimate,
        modelCallIds: [callId],
        modelEntryId: entryA,
        region: 'eu',
        forced: false,
        estimatedCost: '0.0200',
        currency: 'USD',
        outputChecks: checkOfferEstimate(estimate, facts as unknown as OfferEstimateFacts) as unknown as JsonObject,
      },
    });
  }

  const assessment: OfferAssessmentReportOutput = {
    summary: 'Offerta da rivedere: margine sotto la soglia.',
    priority: 'media',
    priorityReason: 'Nessuna chiusura prevista indicata.',
    terms: 'reggono',
    termsReason: 'Una sola voce di lavoro.',
    sustainability: 'a_rischio',
    sustainabilityReason: 'Margine minimo sotto la soglia.',
    suggestion: 'da_rivedere',
    reasons: ['Il parere del CFO segnala rilievi.'],
    questions: [],
  };

  /** Rapporto del compito completato come lo scriverebbe il worker, con i dati letti adesso. */
  async function completeReport(taskKey: 'cfo.offer_review' | 'ceo.offer_assessment', opportunityId: string, output: AgentReportOutput, checks: (facts: JsonObject) => JsonObject, at: number) {
    const queued = await ask({ taskKey, opportunityId });
    expect(queued.status).toBe(202);
    return finishReport(taskKey, opportunityId, queued.body.id, output, checks, at);
  }

  async function finishReport(
    taskKey: 'cfo.offer_review' | 'ceo.offer_assessment',
    opportunityId: string,
    reportId: string,
    output: AgentReportOutput,
    checks: (facts: JsonObject) => JsonObject,
    at: number,
  ) {
    const queued = { body: { id: reportId } };
    const facts = (
      taskKey === 'cfo.offer_review'
        ? await readOfferReviewFacts(h.db, { organizationId: h.organizationA, opportunityId, now: new Date(NOW) })
        : await readOfferAssessmentFacts(h.db, { organizationId: h.organizationA, opportunityId, now: new Date(NOW) })
    ) as unknown as JsonObject;
    expect(await claimAgentReport(h.db, { organizationId: h.organizationA, reportId: queued.body.id, input: facts, now: new Date(NOW) })).not.toBeNull();
    const agentKey = taskKey === 'cfo.offer_review' ? 'cfo' : 'ceo';
    const callId = await recordDeniedModelCall(h.db, {
      organizationId: h.organizationA,
      agentKey,
      taskKey,
      denyCode: 'MODEL_NOT_ASSIGNED',
      agentId: await agentId(agentKey),
      now: new Date(NOW),
    });
    await finishAgentReport(h.db, {
      organizationId: h.organizationA,
      reportId: queued.body.id,
      now: new Date(Date.parse(NOW) + at),
      outcome: {
        status: 'completed',
        output,
        modelCallIds: [callId],
        modelEntryId: entryA,
        region: 'eu',
        forced: false,
        estimatedCost: '0.0200',
        currency: 'USD',
        outputChecks: checks(facts),
      },
    });
    return { id: queued.body.id, facts };
  }

  it('trattativa obbligatoria; altra azienda ⇒ 404 o 422; chiusa ⇒ SUBJECT_CLOSED; senza margine ⇒ MARGIN_NOT_AVAILABLE', async () => {
    expect((await api<ErrorResponse>(`/agent-reports/preflight?taskKey=${ASSESSMENT_TASK}`)).body).toMatchObject({ code: 'AGENT_REPORT_SUBJECT_REQUIRED', field: 'opportunityId' });
    expect((await ask({ taskKey: ASSESSMENT_TASK })).body).toMatchObject({ code: 'AGENT_REPORT_SUBJECT_REQUIRED', field: 'opportunityId' });
    const other = await newOpportunity(h.organizationB);
    expect((await preflightAssessment(other)).status).toBe(404);
    expect((await ask({ taskKey: ASSESSMENT_TASK, opportunityId: other })).body).toMatchObject({ code: 'AGENT_REPORT_SUBJECT_NOT_FOUND', field: 'opportunityId' });
    const closed = await newOpportunity(h.organizationA, { stage: 'lost', lostReason: 'Prezzo' });
    expect((await preflightAssessment(closed)).body.blockers).toContain('SUBJECT_CLOSED');
    expect(await ask({ taskKey: ASSESSMENT_TASK, opportunityId: closed })).toMatchObject({ status: 422, body: { code: 'AGENT_REPORT_SUBJECT_CLOSED', field: 'opportunityId' } });

    const empty = await newOpportunity(h.organizationA);
    const blocked = await preflightAssessment(empty);
    expect(blocked.status).toBe(200);
    expect(blocked.body).toMatchObject({ agentKey: 'ceo', dataClass: 'confidential', canStart: false, facts: null, margin: { available: false, version: null } });
    expect(blocked.body.blockers).toContain('MARGIN_NOT_AVAILABLE');
    expect(await ask({ taskKey: ASSESSMENT_TASK, opportunityId: empty })).toMatchObject({
      status: 422,
      body: { code: 'AGENT_REPORT_SUBJECT_MARGIN_NOT_AVAILABLE', field: 'opportunityId' },
    });
    expect((await api<ListResponse<AgentReportListItem>>(`/agent-reports?taskKey=${ASSESSMENT_TASK}&opportunityId=${empty}`)).body.total).toBe(0);
  });

  it('con margine e parere del CFO: dati senza nome né email, 202, una in corso, completata con i controlli; filtro per compito', async () => {
    const current = await api<InternalCostResponse>('/finance/internal-cost');
    const cost = await api<Reply<InternalCostResponse>>('/finance/internal-cost', {
      method: 'PUT',
      body: { expectedVersion: current.body.version, dailyCost: '400', marginThresholdPercent: '40', reason: 'Costo per la valutazione del CEO' },
    });
    expect(cost.status).toBe(200);
    const opportunityId = await newOpportunity(h.organizationA);
    await h.db.transaction(async (tx) => {
      const [proposal] = await tx
        .insert(schema.proposals)
        .values({ organizationId: h.organizationA, opportunityId, version: 1, amount: '9000.00', vatAmount: '0.00', grossAmount: '9000.00', subject: 'Offerta', body: 'Testo' })
        .returning({ id: schema.proposals.id });
      await tx.insert(schema.proposalItems).values({
        organizationId: h.organizationA,
        proposalId: proposal?.id as string,
        position: 1,
        code: 'APP',
        description: 'Sviluppo dell’app',
        quantity: '1',
        unit: 'forfait',
        unitAmount: '9000.00',
        lineAmount: '9000.00',
        lineNetAmount: '9000.00',
        vatRate: '0',
        vatNature: 'N2.2',
        kind: 'work',
      });
    });
    await completeEstimate(opportunityId);
    await completeReport(REVIEW_TASK, opportunityId, review, (facts) => checkOfferReview(review, facts) as unknown as JsonObject, 20_000);

    const ready = await preflightAssessment(opportunityId);
    expect(ready.body).toMatchObject({ agentKey: 'ceo', subject: { kind: 'opportunity', id: opportunityId }, margin: { available: true, version: 1, reasons: [] } });
    expect(ready.body.blockers).not.toContain('MARGIN_NOT_AVAILABLE');
    expect(ready.body.facts).toMatchObject({
      offer: { version: 1, total: '9000.00' },
      margin: { workTotal: '9000.00', marginMin: '3000.00', belowThreshold: true },
      cfoReview: { current: true, assessment: 'rilievi', offerVersion: 1 },
      missing: { leadQualification: 'NO_LEAD', cfoReview: null },
    });
    const sent = JSON.stringify(ready.body.facts);
    for (const secret of ['Grecale', 'conti@', String(vat).padStart(11, '0')]) expect(sent).not.toContain(secret);

    const reply = await ask({ taskKey: ASSESSMENT_TASK, opportunityId });
    expect(reply.status).toBe(202);
    expect(reply.body).toMatchObject({ taskKey: ASSESSMENT_TASK, agentKey: 'ceo', status: 'queued', opportunityId, checks: null });
    expect(await ask({ taskKey: ASSESSMENT_TASK, opportunityId })).toMatchObject({ status: 409, body: { code: 'AGENT_REPORT_PENDING', reportId: reply.body.id } });

    const done = await finishReport(
      ASSESSMENT_TASK,
      opportunityId,
      reply.body.id,
      assessment,
      (facts) => checkOfferAssessment(assessment, facts) as unknown as JsonObject,
      40_000,
    );
    const detail = await api<AgentReportResponse>(`/agent-reports/${done.id}`);
    expect(detail.body).toMatchObject({ status: 'completed', opportunityId, output: assessment, checks: { passed: true, graveErrors: [], warnings: [] } });
    const list = await api<ListResponse<AgentReportListItem>>(`/agent-reports?taskKey=${ASSESSMENT_TASK}&opportunityId=${opportunityId}`);
    expect(list.body.total).toBe(1);
    // Il filtro per compito non confonde la valutazione con la stima e il parere della stessa trattativa.
    expect((await api<ListResponse<AgentReportListItem>>(`/agent-reports?taskKey=${REVIEW_TASK}&opportunityId=${opportunityId}`)).body.total).toBe(1);
  });
});

describe('commento del CFO ai numeri del cruscotto', () => {
  const COMMENTARY = 'cfo.commentary';
  const preflightCommentary = (query = '') => api<Reply<AgentReportPreflightResponse>>(`/agent-reports/preflight?taskKey=${COMMENTARY}${query}`);
  const commentary: CfoCommentaryOutput = {
    summary: 'I numeri dell’anno non mostrano problemi.',
    status: 'ok',
    observations: [{ block: 'trend', severity: 'info', text: 'Andamento senza scostamenti da segnalare.' }],
    signals: [],
    questions: [],
    suggestions: [],
  };

  it('anno: predefinito quello in corso a Roma; fuori dall’intervallo ⇒ 400 o 422 su year; su un altro compito ⇒ 422 su year', async () => {
    const reply = await preflightCommentary();
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({ taskKey: COMMENTARY, taskLabel: 'Commento ai numeri del cruscotto', agentKey: 'cfo', dataClass: 'confidential', subject: null, periodYear: 2026 });
    expect(reply.body.dataGroups).toEqual([...CFO_COMMENTARY_DATA_GROUPS]);
    expect(reply.body.facts).toMatchObject({ schemaVersion: 1, year: 2026, currency: 'EUR' });
    expect((await preflightCommentary('&year=2025')).body).toMatchObject({ periodYear: 2025, facts: { year: 2025 } });
    for (const year of ['1999', '2100', 'anno']) {
      const bad = await preflightCommentary(`&year=${year}`);
      expect(bad.status, year).toBe(400);
      expect(bad.body, year).toMatchObject({ code: 'REQUEST_INVALID', field: 'year' });
    }
    for (const year of [1999, 2100]) {
      expect(await ask({ taskKey: COMMENTARY, year }), String(year)).toMatchObject({ status: 422, body: { code: 'AGENT_REPORT_PERIOD_INVALID', field: 'year' } });
    }
    for (const year of ['2026', 2026.5]) expect((await ask({ taskKey: COMMENTARY, year })).status, String(year)).toBe(400);
    expect(await ask({ taskKey: 'ceo.evening_report', year: 2026 })).toMatchObject({ status: 422, body: { code: 'AGENT_REPORT_PERIOD_NOT_ALLOWED', field: 'year' } });
    expect((await api<ErrorResponse>('/agent-reports/preflight?taskKey=ceo.evening_report&year=2026')).body).toMatchObject({ code: 'AGENT_REPORT_PERIOD_NOT_ALLOWED', field: 'year' });
    // Un soggetto resta vietato.
    expect(await ask({ taskKey: COMMENTARY, opportunityId: missingId() })).toMatchObject({ status: 422, body: { field: 'opportunityId' } });
  });

  it('richiesta: 202 con l’anno; una sola in corso per azienda anche su un altro anno (409); completato con i controlli; filtro per anno', async () => {
    const reply = await ask({ taskKey: COMMENTARY, year: 2025 });
    expect(reply.status).toBe(202);
    expect(reply.body).toMatchObject({ taskKey: COMMENTARY, agentKey: 'cfo', status: 'queued', origin: 'manual', periodYear: 2025, opportunityId: null, checks: null });
    expect(await ask({ taskKey: COMMENTARY })).toMatchObject({ status: 409, body: { code: 'AGENT_REPORT_PENDING', reportId: reply.body.id } });
    expect((await preflightCommentary('&year=2026')).body).toMatchObject({ pending: { id: reply.body.id }, blockers: expect.arrayContaining(['REPORT_PENDING']) });

    const facts = (await readCfoCommentaryFacts(h.db, { organizationId: h.organizationA, now: new Date(NOW), year: 2025 })) as unknown as JsonObject;
    expect(await claimAgentReport(h.db, { organizationId: h.organizationA, reportId: reply.body.id, input: facts, now: new Date(NOW) })).not.toBeNull();
    const callId = await recordDeniedModelCall(h.db, {
      organizationId: h.organizationA,
      agentKey: 'cfo',
      taskKey: COMMENTARY,
      denyCode: 'MODEL_NOT_ASSIGNED',
      agentId: await agentId('cfo'),
      now: new Date(NOW),
    });
    const checks = checkCfoCommentary(commentary, facts);
    await finishAgentReport(h.db, {
      organizationId: h.organizationA,
      reportId: reply.body.id,
      now: new Date(Date.parse(NOW) + 20_000),
      outcome: {
        status: 'completed',
        output: commentary,
        outputChecks: checks as unknown as JsonObject,
        modelCallIds: [callId],
        modelEntryId: entryA,
        region: 'eu',
        forced: false,
        estimatedCost: '0.0200',
        currency: 'USD',
      },
    });
    const detail = await api<AgentReportResponse>(`/agent-reports/${reply.body.id}`);
    expect(detail.body).toMatchObject({ status: 'completed', periodYear: 2025, reportStatus: 'ok', findings: { critical: 0, warning: 0, info: 1 }, output: commentary, checks });
    expect(detail.body.input).toEqual(facts);

    const second = await ask({ taskKey: COMMENTARY });
    expect(second).toMatchObject({ status: 202, body: { periodYear: 2026 } });
    const of2025 = await api<ListResponse<AgentReportListItem>>(`/agent-reports?taskKey=${COMMENTARY}&year=2025`);
    expect(of2025.body.items.map((r) => [r.id, r.periodYear])).toEqual([[reply.body.id, 2025]]);
    expect((await api<ListResponse<AgentReportListItem>>(`/agent-reports?taskKey=${COMMENTARY}&year=2026`)).body.items.map((r) => r.id)).toEqual([second.body.id]);
    expect((await api<ListResponse<AgentReportListItem>>(`/agent-reports?taskKey=${COMMENTARY}`)).body.total).toBe(2);
    // Gli altri rapporti non hanno un anno.
    expect((await api<ListResponse<AgentReportListItem>>(`/agent-reports?taskKey=${TASK}`)).body.items.every((r) => r.periodYear === null)).toBe(true);
    // L'altra azienda non vede i commenti di A.
    expect((await api<ListResponse<AgentReportListItem>>(`/agent-reports?taskKey=${COMMENTARY}`, { session: h.sessionB })).body.total).toBe(0);
  });
});

describe('rassegna settimanale della ricerca', () => {
  const WEEKLY = 'rnd.weekly_review';
  const preflightWeekly = () => api<Reply<AgentReportPreflightResponse>>(`/agent-reports/preflight?taskKey=${WEEKLY}`);

  it('senza iniziative: ostacolo NOTHING_TO_REVIEW nella verifica e 422 alla richiesta; con una ricerca aperta parte', async () => {
    const before = await preflightWeekly();
    expect(before.status).toBe(200);
    expect(before.body).toMatchObject({ taskKey: WEEKLY, agentKey: 'rnd', dataClass: 'confidential', allowedRegions: ['local', 'eu'], canStart: false });
    expect(before.body.blockers).toContain('NOTHING_TO_REVIEW');
    expect(before.body.dataGroups).toEqual([...WEEKLY_REVIEW_DATA_GROUPS]);
    const refused = await ask({ taskKey: WEEKLY });
    expect(refused).toMatchObject({ status: 422, body: { code: 'AGENT_REPORT_NOTHING_TO_REVIEW', field: 'taskKey' } });

    const at = new Date(NOW);
    let row = await h.db.transaction((tx) =>
      insertInitiative(tx, {
        organizationId: h.organizationA, origin: 'owner', kind: 'research', title: 'Prova di un modello locale', objective: 'Capire',
        responsibleAgentKey: 'rnd', evidence: [{ source: 'Colloqui', certainty: 'fact', note: null }], risks: [],
        alternatives: ['Uno', 'Due', 'Tre'], maxCostEur: '50.00', deadline: '2030-12-31', environment: null, completionCriterion: 'Fatto',
        stopRule: 'Oltre 50 euro', leadId: null, opportunityId: null, createdBy: h.userA, now: at,
      }),
    );
    for (const to of ['PROPOSED', 'EVALUATING', 'AUTHORIZED']) {
      const next = await h.db.transaction((tx) =>
        applyInitiativeTransition(tx, {
          organizationId: h.organizationA, id: row.id, expectedVersion: row.version, from: row.status, to, reason: null,
          actor: { userId: h.userA }, now: at,
        }),
      );
      if (!next) throw new Error('Transizione non applicata');
      row = next;
    }
    expect((await preflightWeekly()).body.blockers).not.toContain('NOTHING_TO_REVIEW');
    // L'altra azienda non ha iniziative: per lei resta l'ostacolo.
    expect((await api<Reply<AgentReportPreflightResponse>>(`/agent-reports/preflight?taskKey=${WEEKLY}`, { session: h.sessionB })).body.blockers).toContain(
      'NOTHING_TO_REVIEW',
    );

    const reply = await ask({ taskKey: WEEKLY });
    expect(reply.status).toBe(202);
    expect(reply.body).toMatchObject({ taskKey: WEEKLY, agentKey: 'rnd', status: 'queued', origin: 'manual', leadId: null, opportunityId: null, periodYear: null });
    expect(await ask({ taskKey: WEEKLY })).toMatchObject({ status: 409, body: { code: 'AGENT_REPORT_PENDING', reportId: reply.body.id } });

    // Completata come la scriverebbe il worker: rischi contati per gravità, controlli nella scheda, filtro per compito.
    const facts = (await readWeeklyReviewFacts(h.db, { organizationId: h.organizationA, now: new Date(NOW) })) as unknown as JsonObject;
    expect(await claimAgentReport(h.db, { organizationId: h.organizationA, reportId: reply.body.id, input: facts, now: new Date(NOW) })).not.toBeNull();
    const callId = await recordDeniedModelCall(h.db, {
      organizationId: h.organizationA, agentKey: 'rnd', taskKey: WEEKLY, denyCode: 'MODEL_NOT_ASSIGNED', agentId: await agentId('rnd'),
      dataClass: 'confidential', now: new Date(NOW),
    });
    const output: WeeklyReviewOutput = {
      summary: 'Una ricerca autorizzata, I1.',
      status: 'attention',
      initiatives: [{ ref: 'I1', progress: 'Autorizzata.', settled: [], openHypotheses: [], risks: [{ kind: 'other', severity: 'attenzione', text: 'Non è ancora partita.' }] }],
      questions: [],
      suggestions: [{ kind: 'chiarire', ref: 'I1', text: 'Decidere quando parte.' }],
    };
    const checks = checkWeeklyReview(output, facts);
    await finishAgentReport(h.db, {
      organizationId: h.organizationA,
      reportId: reply.body.id,
      now: new Date(Date.parse(NOW) + 20_000),
      outcome: {
        status: 'completed', output, outputChecks: checks as unknown as JsonObject, modelCallIds: [callId], modelEntryId: entryA, region: 'eu',
        forced: false, estimatedCost: '0.0200', currency: 'USD',
      },
    });
    const detail = await api<AgentReportResponse>(`/agent-reports/${reply.body.id}`);
    expect(detail.body).toMatchObject({ status: 'completed', reportStatus: 'attention', findings: { critical: 0, warning: 1, info: 0 }, output, checks });
    expect(detail.body.input).toEqual(facts);
    const list = await api<ListResponse<AgentReportListItem>>(`/agent-reports?taskKey=${WEEKLY}`);
    expect(list.body.items.map((r) => r.id)).toEqual([reply.body.id]);
    expect((await api<ListResponse<AgentReportListItem>>(`/agent-reports?taskKey=${WEEKLY}`, { session: h.sessionB })).body.total).toBe(0);
  });
});

describe('dossier dell’iniziativa dell’R&D', () => {
  const DOSSIER = 'rnd.initiative_dossier';
  const preflightDossier = (initiativeId: string, session?: string) =>
    api<Reply<AgentReportPreflightResponse>>(`/agent-reports/preflight?taskKey=${DOSSIER}&initiativeId=${initiativeId}`, session ? { session } : {});
  const newInitiative = async (organizationId: string, userId: string, path: readonly string[], title = 'Nuovo servizio di assistenza') => {
    const at = new Date(NOW);
    let row = await h.db.transaction((tx) =>
      insertInitiative(tx, {
        organizationId, origin: 'owner', kind: 'strategic', title, objective: 'Capire se conviene, chiedendo a mario@esempio-riconoscibile.it',
        responsibleAgentKey: 'rnd', evidence: [{ source: 'Richieste dei clienti', certainty: 'fact', note: null }], risks: ['Poca domanda'],
        alternatives: ['Uno', 'Due', 'Tre'], maxCostEur: '80.00', deadline: '2030-12-31', environment: null, completionCriterion: 'Tre clienti',
        stopRule: 'Nessun interesse in un mese', leadId: null, opportunityId: null, createdBy: userId, now: at,
      }),
    );
    for (const to of path) {
      const next = await h.db.transaction((tx) =>
        applyInitiativeTransition(tx, {
          organizationId, id: row.id, expectedVersion: row.version, from: row.status, to, reason: to === 'CANCELLED' ? 'Non serve' : null,
          actor: { userId }, now: at,
        }),
      );
      if (!next) throw new Error('Transizione non applicata');
      row = next;
    }
    return row;
  };
  let initiativeA = '';
  let initiativeOther = '';
  let initiativeB = '';

  beforeAll(async () => {
    initiativeA = (await newInitiative(h.organizationA, h.userA, ['PROPOSED'])).id;
    initiativeOther = (await newInitiative(h.organizationA, h.userA, [], 'Bozza di un’altra idea')).id;
    initiativeB = (await newInitiative(h.organizationB, h.userB, ['PROPOSED'])).id;
    await h.db.transaction((tx) =>
      insertInitiativeJournalEntry(tx, {
        organizationId: h.organizationA, initiativeId: initiativeA, kind: 'note', text: 'Prima telefonata', source: null, certainty: null,
        amountEur: null, spentOn: null, reversesId: null, createdBy: h.userA, now: new Date(NOW),
      }),
    ).catch(() => undefined);
  });

  it('iniziativa obbligatoria per il dossier e vietata altrove (422 su initiativeId); altra azienda o inesistente ⇒ 404 o 422', async () => {
    expect((await api<ErrorResponse>(`/agent-reports/preflight?taskKey=${DOSSIER}`)).body).toMatchObject({ code: 'AGENT_REPORT_SUBJECT_REQUIRED', field: 'initiativeId' });
    expect((await api<ErrorResponse>(`/agent-reports/preflight?taskKey=${TASK}&initiativeId=${initiativeA}`)).body).toMatchObject({
      code: 'AGENT_REPORT_SUBJECT_NOT_ALLOWED',
      field: 'initiativeId',
    });
    expect((await preflightDossier(initiativeB)).status).toBe(404);
    expect((await preflightDossier(missingId())).status).toBe(404);
    expect((await api(`/agent-reports/preflight?taskKey=${DOSSIER}&initiativeId=123`)).status).toBe(400);
    expect((await ask({ taskKey: DOSSIER })).body).toMatchObject({ code: 'AGENT_REPORT_SUBJECT_REQUIRED', field: 'initiativeId' });
    expect((await ask({ taskKey: 'rnd.weekly_review', initiativeId: initiativeA })).body).toMatchObject({ code: 'AGENT_REPORT_SUBJECT_NOT_ALLOWED', field: 'initiativeId' });
    const other = await ask({ taskKey: DOSSIER, initiativeId: initiativeB });
    expect(other).toMatchObject({ status: 422, body: { code: 'AGENT_REPORT_SUBJECT_NOT_FOUND', field: 'initiativeId' } });
    expect(await h.db.select().from(schema.agentReports).where(eq(schema.agentReports.taskKey, DOSSIER))).toEqual([]);
  });

  it('verifica preventiva: dati riservati dell’R&D, solo Europa o locale, dati campo per campo senza indirizzi; chiusa ⇒ SUBJECT_CLOSED', async () => {
    const ready = await preflightDossier(initiativeA);
    expect(ready.status).toBe(200);
    expect(ready.body).toMatchObject({
      taskKey: DOSSIER, agentKey: 'rnd', dataClass: 'confidential', allowedRegions: ['local', 'eu'], subject: { kind: 'initiative', id: initiativeA },
    });
    expect(ready.body.dataGroups).toEqual([...INITIATIVE_DOSSIER_DATA_GROUPS]);
    expect(ready.body.blockers).not.toContain('SUBJECT_CLOSED');
    expect(ready.body.facts).toMatchObject({
      initiative: { initiativeId: initiativeA, status: 'PROPOSED', title: 'Nuovo servizio di assistenza' },
      evidence: { items: [{ ref: 'E1', source: 'Richieste dei clienti' }] },
    });
    expect(JSON.stringify(ready.body.facts)).not.toContain('mario@');
    const closed = await newInitiative(h.organizationA, h.userA, ['CANCELLED'], 'Annullata');
    const blocked = await preflightDossier(closed.id);
    expect(blocked.status).toBe(200);
    expect(blocked.body).toMatchObject({ facts: null, canStart: false });
    expect(blocked.body.blockers).toContain('SUBJECT_CLOSED');
    expect(await ask({ taskKey: DOSSIER, initiativeId: closed.id })).toMatchObject({
      status: 422,
      body: { code: 'AGENT_REPORT_SUBJECT_CLOSED', field: 'initiativeId' },
    });
  });

  it('richiesta: 202, una sola in corso per iniziativa (409 con il rapporto), un’altra sì; completato con i controlli; filtro per iniziativa', async () => {
    const reply = await ask({ taskKey: DOSSIER, initiativeId: initiativeA });
    expect(reply.status).toBe(202);
    expect(reply.body).toMatchObject({ taskKey: DOSSIER, agentKey: 'rnd', status: 'queued', origin: 'manual', initiativeId: initiativeA, opportunityId: null, checks: null });
    const id = reply.body.id;
    expect(await ask({ taskKey: DOSSIER, initiativeId: initiativeA })).toMatchObject({ status: 409, body: { code: 'AGENT_REPORT_PENDING', reportId: id } });
    expect((await preflightDossier(initiativeA)).body).toMatchObject({ pending: { id } });
    expect((await preflightDossier(initiativeA)).body.blockers).toContain('REPORT_PENDING');
    const second = await ask({ taskKey: DOSSIER, initiativeId: initiativeOther });
    expect(second.status).toBe(202);

    const facts = (await readInitiativeDossierFacts(h.db, { organizationId: h.organizationA, initiativeId: initiativeA, now: new Date(NOW) })) as unknown as JsonObject;
    expect(await claimAgentReport(h.db, { organizationId: h.organizationA, reportId: id, input: facts, now: new Date(NOW) })).not.toBeNull();
    const callId = await recordDeniedModelCall(h.db, {
      organizationId: h.organizationA, agentKey: 'rnd', taskKey: DOSSIER, denyCode: 'MODEL_NOT_ASSIGNED', agentId: await agentId('rnd'),
      dataClass: 'confidential', now: new Date(NOW),
    });
    const output: InitiativeDossierOutput = {
      summary: 'Un’iniziativa proposta, con una fonte sola.',
      problem: 'Capire se un servizio di assistenza conviene.',
      facts: [{ text: 'Alcuni clienti hanno chiesto assistenza.', sources: ['E1'] }],
      inferences: [],
      hypotheses: [{ text: 'Ci sarebbe domanda.', howToTest: 'Chiedere a tre clienti.' }],
      limits: ['I dati non bastano.'],
      alternatives: [
        { kind: 'procedere', title: 'Proseguire', pros: [], cons: [], risks: [] },
        { kind: 'variante', title: 'Solo per i clienti attuali', pros: [], cons: [], risks: [] },
        { kind: 'non_procedere', title: 'Fermarsi', pros: [], cons: [], risks: [] },
      ],
      evidenceToGather: [],
      questions: [],
    };
    const checks = checkInitiativeDossier(output, facts);
    await finishAgentReport(h.db, {
      organizationId: h.organizationA,
      reportId: id,
      now: new Date(Date.parse(NOW) + 20_000),
      outcome: {
        status: 'completed', output, outputChecks: checks as unknown as JsonObject, modelCallIds: [callId], modelEntryId: entryA, region: 'eu',
        forced: false, estimatedCost: '0.0200', currency: 'USD',
      },
    });
    const detail = await api<AgentReportResponse>(`/agent-reports/${id}`);
    expect(detail.body).toMatchObject({ status: 'completed', initiativeId: initiativeA, output, checks });
    expect(detail.body.input).toEqual(facts);
    const list = await api<ListResponse<AgentReportListItem>>(`/agent-reports?taskKey=${DOSSIER}&initiativeId=${initiativeA}`);
    expect(list.body.items.map((r) => [r.id, r.initiativeId])).toEqual([[id, initiativeA]]);
    expect((await api<ListResponse<AgentReportListItem>>(`/agent-reports?initiativeId=${initiativeOther}`)).body.items.map((r) => r.id)).toEqual([second.body.id]);
    expect((await api<ListResponse<AgentReportListItem>>(`/agent-reports?taskKey=${DOSSIER}`, { session: h.sessionB })).body.total).toBe(0);
    // L'iniziativa non cambia per il dossier.
    const [after] = await h.db.select({ status: schema.initiatives.status }).from(schema.initiatives).where(eq(schema.initiatives.id, initiativeA));
    expect(after?.status).toBe('PROPOSED');
  });

  it('pareri del CMO, del CTO, del CFO e raccomandazione del CEO: iniziativa obbligatoria, dati riservati, uno in corso per compito e iniziativa, filtro per iniziativa', async () => {
    const groups: Record<string, readonly string[]> = {
      'cmo.initiative_review': INITIATIVE_REVIEW_DATA_GROUPS,
      'cto.initiative_review': INITIATIVE_REVIEW_DATA_GROUPS,
      'cfo.initiative_review': CFO_INITIATIVE_REVIEW_DATA_GROUPS,
      'ceo.initiative_recommendation': CEO_INITIATIVE_RECOMMENDATION_DATA_GROUPS,
    };
    const closed = await newInitiative(h.organizationA, h.userA, ['CANCELLED'], 'Annullata per i pareri');
    const ids: Record<string, string> = {};
    for (const taskKey of INITIATIVE_OPINION_TASK_KEYS) {
      const agentKey = taskKey.split('.')[0];
      const preflight = (initiativeId: string) =>
        api<Reply<AgentReportPreflightResponse>>(`/agent-reports/preflight?taskKey=${taskKey}&initiativeId=${initiativeId}`);
      expect((await api<ErrorResponse>(`/agent-reports/preflight?taskKey=${taskKey}`)).body, taskKey).toMatchObject({
        code: 'AGENT_REPORT_SUBJECT_REQUIRED', field: 'initiativeId',
      });
      expect((await preflight(initiativeB)).status, taskKey).toBe(404);
      const ready = await preflight(initiativeA);
      expect(ready.status, taskKey).toBe(200);
      expect(ready.body, taskKey).toMatchObject({
        taskKey, agentKey, dataClass: 'confidential', allowedRegions: ['local', 'eu'], subject: { kind: 'initiative', id: initiativeA },
      });
      expect(ready.body.dataGroups, taskKey).toEqual([...(groups[taskKey] ?? [])]);
      // Il dossier completato con i controlli superati arriva nei dati, con la sua attualità.
      expect(ready.body.facts, taskKey).toMatchObject({ initiative: { initiativeId: initiativeA }, dossier: { current: true }, dossierMissing: null });
      expect(JSON.stringify(ready.body.facts)).not.toContain('mario@');
      const blocked = await preflight(closed.id);
      expect(blocked.body, taskKey).toMatchObject({ facts: null, canStart: false });
      expect(blocked.body.blockers, taskKey).toContain('SUBJECT_CLOSED');
      expect(await ask({ taskKey, initiativeId: closed.id }), taskKey).toMatchObject({ status: 422, body: { code: 'AGENT_REPORT_SUBJECT_CLOSED', field: 'initiativeId' } });
      expect(await ask({ taskKey }), taskKey).toMatchObject({ status: 422, body: { code: 'AGENT_REPORT_SUBJECT_REQUIRED', field: 'initiativeId' } });
      expect(await ask({ taskKey, initiativeId: initiativeB }), taskKey).toMatchObject({ status: 422, body: { code: 'AGENT_REPORT_SUBJECT_NOT_FOUND', field: 'initiativeId' } });
      const reply = await ask({ taskKey, initiativeId: initiativeA });
      expect(reply.status, taskKey).toBe(202);
      expect(reply.body, taskKey).toMatchObject({ taskKey, agentKey, status: 'queued', origin: 'manual', initiativeId: initiativeA, checks: null });
      ids[taskKey] = reply.body.id;
      expect(await ask({ taskKey, initiativeId: initiativeA }), taskKey).toMatchObject({ status: 409, body: { code: 'AGENT_REPORT_PENDING', reportId: reply.body.id } });
      expect((await preflight(initiativeA)).body.blockers, taskKey).toContain('REPORT_PENDING');
    }
    // Il CFO ha anche la ricerca attiva rispetto al tetto; il CEO i pareri (ancora nessuno completato), le altre iniziative e i tetti.
    const cfoFacts = await readInitiativeReviewFacts(h.db, { organizationId: h.organizationA, initiativeId: initiativeA, taskKey: 'cfo.initiative_review', now: new Date(NOW) });
    expect(cfoFacts).toMatchObject({ research: { includesThis: false } });
    const ceoFacts = (await readInitiativeReviewFacts(h.db, {
      organizationId: h.organizationA, initiativeId: initiativeA, taskKey: 'ceo.initiative_recommendation', now: new Date(NOW),
    })) as unknown as JsonObject;
    expect(ceoFacts).toMatchObject({ reviews: { cmo: null, cto: null, cfo: null }, reviewsMissing: { cmo: 'NONE', cto: 'NONE', cfo: 'NONE' } });

    // Il parere del CTO completato con i controlli: lo dice la scheda, il filtro per iniziativa lo trova.
    const ctoId = ids['cto.initiative_review'] ?? '';
    const facts = (await readInitiativeReviewFacts(h.db, {
      organizationId: h.organizationA, initiativeId: initiativeA, taskKey: 'cto.initiative_review', now: new Date(NOW),
    })) as unknown as JsonObject;
    expect(await claimAgentReport(h.db, { organizationId: h.organizationA, reportId: ctoId, input: facts, now: new Date(NOW) })).not.toBeNull();
    const callId = await recordDeniedModelCall(h.db, {
      organizationId: h.organizationA, agentKey: 'cto', taskKey: 'cto.initiative_review', denyCode: 'MODEL_NOT_ASSIGNED', agentId: await agentId('cto'),
      dataClass: 'confidential', now: new Date(NOW),
    });
    const output = {
      summary: 'Fattibile con un modello locale.', feasibility: 'con_riserve' as const,
      reasons: [{ text: 'Alcuni clienti hanno chiesto assistenza.', refs: ['E1'] }], technicalRisks: [], dependencies: [], questions: [],
    };
    const checks = checkInitiativeReview(output, facts);
    expect(checks.passed).toBe(true);
    await finishAgentReport(h.db, {
      organizationId: h.organizationA, reportId: ctoId, now: new Date(Date.parse(NOW) + 20_000),
      outcome: {
        status: 'completed', output, outputChecks: checks as unknown as JsonObject, modelCallIds: [callId], modelEntryId: entryA, region: 'eu',
        forced: false, estimatedCost: '0.0200', currency: 'USD',
      },
    });
    const detail = await api<AgentReportResponse>(`/agent-reports/${ctoId}`);
    expect(detail.body).toMatchObject({ status: 'completed', initiativeId: initiativeA, output, checks });
    const list = await api<ListResponse<AgentReportListItem>>(`/agent-reports?taskKey=cto.initiative_review&initiativeId=${initiativeA}`);
    expect(list.body.items.map((r) => r.id)).toEqual([ctoId]);
    const all = await api<ListResponse<AgentReportListItem>>(`/agent-reports?initiativeId=${initiativeA}&limit=100`);
    expect(new Set(all.body.items.map((r) => r.taskKey))).toEqual(new Set(['rnd.initiative_dossier', ...INITIATIVE_OPINION_TASK_KEYS]));
    expect((await api<ListResponse<AgentReportListItem>>(`/agent-reports?taskKey=ceo.initiative_recommendation`, { session: h.sessionB })).body.total).toBe(0);
    // Il CEO vede ora il parere del CTO, attuale.
    const ceoAfter = await readInitiativeReviewFacts(h.db, {
      organizationId: h.organizationA, initiativeId: initiativeA, taskKey: 'ceo.initiative_recommendation', now: new Date(Date.parse(NOW) + 30_000),
    });
    expect(ceoAfter).toMatchObject({ reviews: { cto: { reportId: ctoId, current: true, feasibility: 'con_riserve' } }, reviewsMissing: { cto: null } });
    const [after] = await h.db.select({ status: schema.initiatives.status }).from(schema.initiatives).where(eq(schema.initiatives.id, initiativeA));
    expect(after?.status).toBe('PROPOSED');
  });
});
