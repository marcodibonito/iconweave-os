import type {
  AgentReportListItem,
  AgentReportSchedulePreviewResponse,
  AgentReportScheduleResponse,
  AgentReportSchedulesResponse,
  ErrorResponse,
  ListResponse,
  ModelAssignmentUpdateResponse,
  ModelCatalogCreateInput,
  ModelCatalogEntryResponse,
} from '@iconweave/contracts';
import { formatEurAmount, parseEurAmount } from '@iconweave/core';
import { and, eq, insertModelBudgetVersion, schema } from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, missingId, NOW, startHarness } from '../testing/crm-harness.js';

// Pianificazione dei rapporti via HTTP, su PostgreSQL reale. L'orologio dell'API è fermo a venerdì 13/11/2026 alle 09:00
// di Roma (`NOW`): prossima esecuzione e stima del mese si controllano su istanti esatti. Nessun modello, nessun worker.

let h: Harness;
let api: Api;
type Reply<T> = T & ErrorResponse;
const TASK = 'ceo.briefing';
const EVENING = 'ceo.evening_report';

const schedules = (session?: string) => api<Reply<AgentReportSchedulesResponse>>('/agent-reports/schedules', session ? { session } : {});
const put = (body: unknown, task = TASK, session?: string) =>
  api<Reply<AgentReportScheduleResponse> & { blockers?: string[]; currentVersion?: number }>(`/agent-reports/schedules/${task}`, {
    method: 'PUT',
    body,
    ...(session ? { session } : {}),
  });
const itemOf = (reply: { body: AgentReportSchedulesResponse }, task = TASK) => reply.body.items.find((i) => i.taskKey === task);

const bedrockEu: ModelCatalogCreateInput = {
  key: 'briefing-bedrock-eu',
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

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
  await insertModelBudgetVersion(h.db, {
    organizationId: h.organizationA,
    userId: h.userA,
    version: 1,
    monthlyLimitEur: '400.00',
    dailyLimitEur: '40.00',
    perCallLimitEur: '5.00',
    usdEurRate: '0.92',
    alertThresholds: [50, 80],
    reason: 'Tetto per le prove',
    now: new Date(NOW),
  });
});

afterAll(async () => {
  await h?.close();
});

describe('sessione', () => {
  it.each([
    ['GET', '/agent-reports/schedules'],
    ['GET', `/agent-reports/schedules/${TASK}/preview?time=07:30&weekdays=1`],
    ['PUT', `/agent-reports/schedules/${TASK}`],
  ])('%s %s senza sessione ⇒ 401', async (method, path) => {
    expect((await api(path, { method, session: null, ...(method === 'PUT' ? { body: {} } : {}) })).status).toBe(401);
  });
});

describe('pianificazione', () => {
  it('mai salvata: spenta, versione 0, valori proposti, nessuna esecuzione; senza modello non si accende', async () => {
    const reply = await schedules();
    expect(reply.status).toBe(200);
    expect(reply.body.now).toBe(NOW);
    expect(reply.body.budgetConfigured).toBe(true);
    expect(reply.body.items.map((i) => i.taskKey)).toEqual(['cto.system_report', 'ceo.briefing', 'ceo.evening_report', 'rnd.weekly_review', 'ceo.task_planning']);
    expect(itemOf(reply, EVENING)).toMatchObject({ version: 0, enabled: false, proposed: { enabled: true, time: '19:00', weekdays: [1, 2, 3, 4, 5] } });
    expect(itemOf(reply)).toMatchObject({
      version: 0,
      enabled: false,
      time: null,
      weekdays: [],
      proposed: { enabled: true, time: '07:30', weekdays: [1, 2, 3, 4, 5] },
      windowMinutes: 120,
      timeZone: 'Europe/Rome',
      nextRun: null,
      dueNow: null,
      lastTurn: null,
      estimate: { remainingRuns: 0, month: '2026-11' },
      model: null,
      canEnable: false,
      enableBlockers: ['MODEL_NOT_ASSIGNED'],
    });
    expect(itemOf(reply, 'cto.system_report')?.proposed).toEqual({ enabled: false, time: '08:00', weekdays: [1] });
    const refused = await put({ expectedVersion: 0, enabled: true, time: '07:30', weekdays: [1, 2, 3, 4, 5] });
    expect(refused.status).toBe(422);
    expect(refused.body).toMatchObject({ code: 'AGENT_REPORT_SCHEDULE_BLOCKED', field: 'enabled', blockers: ['MODEL_NOT_ASSIGNED'] });
    expect((await schedules()).body.items.every((i) => i.version === 0)).toBe(true);
  });

  it('spenta si salva sempre: versione 1, audit del proprietario nella stessa transazione', async () => {
    const saved = await put({ expectedVersion: 0, enabled: false, time: '07:30', weekdays: [], reason: 'Prima prova' });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ version: 1, enabled: false, time: '07:30', weekdays: [], reason: 'Prima prova', createdBy: h.userA });
    const events = await h.db
      .select()
      .from(schema.auditEvents)
      .where(and(eq(schema.auditEvents.organizationId, h.organizationA), eq(schema.auditEvents.kind, 'agent_report_schedule_changed')));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      actorKind: 'owner',
      actorUserId: h.userA,
      reason: 'Prima prova',
      details: { taskKey: TASK, before: null, after: { version: 1, enabled: false, time: '07:30', weekdays: [] } },
    });
  });

  it('corpo non valido ⇒ 400 (come ogni corpo: il modulo lo controlla prima con lo stesso schema); compito sconosciuto ⇒ 404; versione sbagliata ⇒ 409', async () => {
    for (const body of [
      { expectedVersion: 1, enabled: true, time: '07:30', weekdays: [] },
      { expectedVersion: 1, enabled: true, time: '24:00', weekdays: [1] },
      { expectedVersion: 1, enabled: true, time: '07:30', weekdays: [8] },
      { expectedVersion: 1, enabled: true, time: '07:30', weekdays: [1], extra: true },
    ]) {
      const reply = await put(body);
      expect(reply.status, JSON.stringify(body)).toBe(400);
      expect(reply.body.code).toBe('REQUEST_INVALID');
    }
    expect((await put({ expectedVersion: 0, enabled: false, time: '07:30', weekdays: [] }, 'cfo.commentary')).status).toBe(404);
    expect((await api(`/agent-reports/schedules/cfo.commentary/preview?time=07:30&weekdays=1`)).status).toBe(404);
    const conflict = await put({ expectedVersion: 0, enabled: false, time: '07:30', weekdays: [] });
    expect(conflict.status).toBe(409);
    expect(conflict.body).toMatchObject({ code: 'AGENT_REPORT_SCHEDULE_VERSION_CONFLICT', field: 'expectedVersion', currentVersion: 1 });
  });

  it('con il modello assegnato si accende: prossima esecuzione, turni rimasti nel mese e stima dal costo massimo', async () => {
    const created = await api<Reply<ModelCatalogEntryResponse>>('/models/catalog', { method: 'POST', body: bedrockEu });
    expect(created.status).toBe(201);
    const assigned = await api<Reply<ModelAssignmentUpdateResponse>>('/models/assignments/ceo', {
      method: 'PUT',
      body: { primaryEntryId: created.body.id, fallbackEntryId: null, effort: 'medium', expectedVersion: 0 },
    });
    expect(assigned.status).toBe(200);
    const saved = await put({ expectedVersion: 1, enabled: true, time: '07:30', weekdays: [5, 1, 2, 3, 4, 1] });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({
      version: 2,
      enabled: true,
      time: '07:30',
      weekdays: [1, 2, 3, 4, 5],
      // Venerdì 13 alle 09:00: il turno di oggi è già passato (07:30), il prossimo è lunedì 16 alle 07:30 di Roma.
      nextRun: { date: '2026-11-16', at: '2026-11-16T06:30:00.000Z' },
      // Ancora in finestra (07:30–09:30): il turno di oggi è dovuto, ma non si conta tra i rimasti.
      dueNow: '2026-11-13',
      model: { role: 'primary', label: bedrockEu.label, modelId: bedrockEu.modelId, region: 'eu' },
      canEnable: true,
      enableBlockers: [],
    });
    // 16–20, 23–27 e 30 novembre.
    expect(saved.body.estimate.remainingRuns).toBe(11);
    const max = saved.body.estimate.maxCostEur;
    expect(max).toMatch(/^\d+\.\d{4}$/);
    expect(saved.body.estimate.estimateEur).toBe(formatEurAmount(parseEurAmount(max as string) * 11n));
  });

  it('anteprima di ora e giorni non salvati: stesse regole, nessuna scrittura', async () => {
    const reply = await api<Reply<AgentReportSchedulePreviewResponse>>(`/agent-reports/schedules/${TASK}/preview?time=08:00&weekdays=6`);
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({
      taskKey: TASK,
      time: '08:00',
      weekdays: [6],
      nextRun: { date: '2026-11-14', at: '2026-11-14T07:00:00.000Z' },
      estimate: { remainingRuns: 3, month: '2026-11' },
      enableBlockers: [],
    });
    expect((await api(`/agent-reports/schedules/${TASK}/preview?time=8&weekdays=6`)).status).toBe(400);
    expect((await schedules()).body.items.find((i) => i.taskKey === TASK)?.version).toBe(2);
  });

  it('rapporto della sera: si accende alle 19:00 con lo stesso modello del CEO; la sua fila di versioni è separata', async () => {
    const preview = await api<Reply<AgentReportSchedulePreviewResponse>>(`/agent-reports/schedules/${EVENING}/preview?time=19:00&weekdays=1,2,3,4,5`);
    expect(preview.status).toBe(200);
    // Venerdì 13 alle 09:00: il turno di stasera alle 19:00 di Roma è il prossimo e si conta tra i rimasti.
    expect(preview.body).toMatchObject({ taskKey: EVENING, nextRun: { date: '2026-11-13', at: '2026-11-13T18:00:00.000Z' }, enableBlockers: [] });
    const saved = await put({ expectedVersion: 0, enabled: true, time: '19:00', weekdays: [1, 2, 3, 4, 5], reason: 'Sera' }, EVENING);
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({
      taskKey: EVENING,
      version: 1,
      enabled: true,
      time: '19:00',
      nextRun: { date: '2026-11-13', at: '2026-11-13T18:00:00.000Z' },
      dueNow: null,
      // 13, 16–20, 23–27 e 30 novembre.
      estimate: { remainingRuns: 12, month: '2026-11' },
      canEnable: true,
    });
    expect(itemOf(await schedules())?.version).toBe(2);
    expect((await put({ expectedVersion: 0, enabled: false, time: '19:00', weekdays: [] }, EVENING)).status).toBe(409);
  });

  it('isolamento: l’altra azienda vede la sua (mai salvata, senza tetto); non si accende senza tetto', async () => {
    const other = await schedules(h.sessionB);
    expect(other.body.budgetConfigured).toBe(false);
    expect(itemOf(other)).toMatchObject({ version: 0, enabled: false, enableBlockers: ['BUDGET_NOT_SET', 'MODEL_NOT_ASSIGNED'] });
    const refused = await put({ expectedVersion: 0, enabled: true, time: '07:30', weekdays: [1] }, TASK, h.sessionB);
    expect(refused.status).toBe(422);
    expect(refused.body.blockers).toEqual(['BUDGET_NOT_SET', 'MODEL_NOT_ASSIGNED']);
  });
});

describe('origine dei rapporti e ultimo turno', () => {
  it('elenco con l’origine e il giorno del turno, filtro per origine; ultimo turno nella pianificazione', async () => {
    const [agent] = await h.db
      .select({ id: schema.agents.id })
      .from(schema.agents)
      .where(and(eq(schema.agents.organizationId, h.organizationA), eq(schema.agents.key, 'ceo')));
    const [report] = await h.db
      .insert(schema.agentReports)
      .values({
        organizationId: h.organizationA,
        agentId: agent?.id as string,
        taskKey: TASK,
        requestedBy: h.userA,
        requestedAt: NOW,
        origin: 'scheduled',
        scheduledFor: '2026-11-13',
      })
      .returning();
    const [schedule] = await h.db
      .select({ id: schema.agentReportSchedules.id })
      .from(schema.agentReportSchedules)
      .where(and(eq(schema.agentReportSchedules.organizationId, h.organizationA), eq(schema.agentReportSchedules.version, 2)));
    await h.db.insert(schema.agentReportScheduleTurns).values({
      organizationId: h.organizationA,
      taskKey: TASK,
      scheduledFor: '2026-11-13',
      scheduleId: schedule?.id as string,
      status: 'created',
      reportId: report?.id as string,
      firstAt: NOW,
      updatedAt: NOW,
    });
    const scheduled = await api<Reply<ListResponse<AgentReportListItem>>>('/agent-reports?origin=scheduled');
    expect(scheduled.body.items).toEqual([expect.objectContaining({ id: report?.id, origin: 'scheduled', scheduledFor: '2026-11-13' })]);
    const manual = await api<Reply<ListResponse<AgentReportListItem>>>('/agent-reports?origin=manual');
    expect(manual.body.items.some((i) => i.id === report?.id)).toBe(false);
    expect((await api('/agent-reports?origin=automatic')).status).toBe(400);
    const detail = await api<Reply<AgentReportListItem>>(`/agent-reports/${report?.id}`);
    expect(detail.body).toMatchObject({ origin: 'scheduled', scheduledFor: '2026-11-13' });
    expect(itemOf(await schedules())?.lastTurn).toMatchObject({
      scheduledFor: '2026-11-13',
      status: 'created',
      skipCode: null,
      report: { id: report?.id, status: 'queued', reportStatus: null },
      firstAt: NOW,
    });
    expect((await api(`/agent-reports/${missingId()}`)).status).toBe(404);
  });

  it('turno saltato per la spesa: il motivo com’è nella risposta, solo alla sua azienda', async () => {
    const [schedule] = await h.db
      .select({ id: schema.agentReportSchedules.id })
      .from(schema.agentReportSchedules)
      .where(and(eq(schema.agentReportSchedules.organizationId, h.organizationA), eq(schema.agentReportSchedules.version, 2)));
    for (const [day, skipCode] of [['2026-11-14', 'CALL_BUDGET_EXCEEDED'], ['2026-11-15', 'BUDGET_EXHAUSTED'], ['2026-11-16', 'AGENT_BUDGET_TOO_LOW'], ['2026-11-17', 'COST_NOT_COMPUTABLE']] as const) {
      await h.db.insert(schema.agentReportScheduleTurns).values({
        organizationId: h.organizationA, taskKey: TASK, scheduledFor: day, scheduleId: schedule?.id as string, status: 'skipped', skipCode, firstAt: NOW, updatedAt: NOW,
      });
      expect(itemOf(await schedules())?.lastTurn).toEqual({ scheduledFor: day, status: 'skipped', skipCode, report: null, firstAt: NOW, updatedAt: NOW });
    }
    expect(itemOf(await schedules(h.sessionB))?.lastTurn).toBeNull();
  });
});
