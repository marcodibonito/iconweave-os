import type {
  AgentCostResponse,
  AgentReportListItem,
  AgentReportResponse,
  ErrorResponse,
  ListResponse,
  ManualBaselinesResponse,
  ManualBaselineState,
  ManualBaselineVersionResponse,
  SystemReportOutput,
} from '@iconweave/contracts';
import { AGENT_REPORT_TASK_KEYS } from '@iconweave/contracts';
import { payloadHash } from '@iconweave/core';
import {
  and,
  eq,
  finishModelCall,
  insertModelBudgetVersion,
  type ModelCallTarget,
  recordStartedModelCall,
  schema,
  sql,
} from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, missingId, NOW, startHarness } from '../testing/crm-harness.js';

// Costo degli agenti via HTTP, su PostgreSQL reale (migrazione 0041): giudizio del proprietario su un rapporto completato
// con il compare-and-set e l'audit, rapporto non completato (409), riferimento manuale per compito (versioni, 409, 422 col
// campo, 404 sul compito), indicatori del mese e dell'anno, filtro dell'elenco per giudizio, isolamento tra aziende. Il
// modello non si chiama mai: i rapporti e le chiamate li scrive la prova come li scriverebbe il worker.

let h: Harness;
let api: Api;
type Reply<T> = T & ErrorResponse;

const TASK = 'cto.system_report';
const OUTPUT: SystemReportOutput = { summary: 'Tutto in ordine.', status: 'ok', findings: [], suggestions: [] };
let ctoId = '';
let budgetId = '';
let target: ModelCallTarget;
let entryId = '';

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
  const [cto] = await h.db
    .select({ id: schema.agents.id })
    .from(schema.agents)
    .where(and(eq(schema.agents.organizationId, h.organizationA), eq(schema.agents.key, 'cto')));
  ctoId = cto?.id as string;
  budgetId = (
    await insertModelBudgetVersion(h.db, {
      organizationId: h.organizationA,
      userId: h.userA,
      version: 1,
      monthlyLimitEur: '1000.00',
      dailyLimitEur: '500.00',
      perCallLimitEur: '20.00',
      usdEurRate: '0.92',
      alertThresholds: [],
      reason: 'Tetto di prova',
      now: new Date(NOW),
    })
  ).id;
  const entries = await h.db.execute<{ id: string }>(sql`
    insert into model_catalog_entries (organization_id, key, label, route, model_id, route_config, retention, dpa,
      input_price_per_mtok, output_price_per_mtok, price_currency, prices_as_of, capabilities, version, created_by)
    values (${h.organizationA}, 'voce-cto', 'Modello', 'anthropic_bedrock', 'eu.anthropic.claude-opus-5-5',
      '{"awsRegion": "eu-west-1"}'::jsonb, 'standard', true, '5', '25', 'USD', '2026-11-17',
      '{"structured_output": true, "max_context_tokens": 1000000}'::jsonb, 1, ${h.userA})
    returning id`);
  entryId = entries[0]?.id as string;
  const assignments = await h.db.execute<{ id: string }>(sql`
    insert into model_assignments (organization_id, agent_id, version, primary_entry_id, effort, created_by)
    values (${h.organizationA}, ${ctoId}, 1, ${entryId}, 'medium', ${h.userA}) returning id`);
  target = {
    agentId: ctoId,
    dataClass: 'internal',
    assignmentId: assignments[0]?.id as string,
    entryId,
    route: 'anthropic_bedrock',
    modelId: 'eu.anthropic.claude-opus-5-5',
    region: 'eu',
    overrideId: null,
    attempt: 1,
  };
});

afterAll(async () => {
  await h?.close();
});

/** Chiamata chiusa con il costo in euro (prenotazione 0,05 €). */
async function call(cost: string): Promise<string> {
  const startedAt = new Date(new Date(NOW).getTime() - 3_600_000);
  const id = await recordStartedModelCall(h.db, {
    organizationId: h.organizationA,
    agentKey: 'cto',
    taskKey: TASK,
    target,
    now: startedAt,
    reservation: { budgetVersionId: budgetId, reservedEur: '0.0500' },
  });
  await finishModelCall(h.db, {
    organizationId: h.organizationA,
    callId: id,
    startedAt,
    finishedAt: new Date(startedAt.getTime() + 1000),
    outcome: { status: 'completed', usage: { inputTokens: 100, outputTokens: 50, cacheReadTokens: 0, cacheWriteTokens: 0, estimatedCost: '0.0100', currency: 'USD' } },
    costEur: cost,
  });
  return id;
}

/** Rapporto del CTO dell'azienda A chiesto all'istante indicato: in coda oppure completato con una chiamata. */
async function report(requestedAt: string, completed = true): Promise<string> {
  const [row] = await h.db
    .insert(schema.agentReports)
    .values({ organizationId: h.organizationA, agentId: ctoId, taskKey: TASK, requestedBy: h.userA, requestedAt })
    .returning({ id: schema.agentReports.id });
  const id = row?.id as string;
  if (!completed) return id;
  const base = new Date(requestedAt).getTime();
  const input = { schemaVersion: 1, x: 1 };
  await h.db
    .update(schema.agentReports)
    .set({
      status: 'running',
      startedAt: new Date(base + 1000).toISOString(),
      leaseUntil: new Date(base + 3_600_000).toISOString(),
      input,
      inputHash: payloadHash(input),
    })
    .where(eq(schema.agentReports.id, id));
  await h.db
    .update(schema.agentReports)
    .set({
      status: 'completed',
      finishedAt: new Date(base + 2000).toISOString(),
      leaseUntil: null,
      output: OUTPUT,
      modelCallIds: [await call('0.1000')],
      modelEntryId: entryId,
      region: 'eu',
      forced: false,
      estimatedCost: '0.0100',
      currency: 'USD',
    })
    .where(eq(schema.agentReports.id, id));
  return id;
}

const judge = (id: string, body: unknown, session?: string) =>
  api<Reply<AgentReportResponse>>(`/agent-reports/${id}/verdict`, { method: 'PUT', body, ...(session ? { session } : {}) });
const setBaseline = (taskKey: string, body: unknown, session?: string) =>
  api<Reply<ManualBaselineState>>(`/agent-reports/manual-baselines/${taskKey}`, { method: 'PUT', body, ...(session ? { session } : {}) });

async function auditCount(kind: string): Promise<number> {
  const rows = await h.db
    .select({ id: schema.auditEvents.id })
    .from(schema.auditEvents)
    .where(and(eq(schema.auditEvents.organizationId, h.organizationA), eq(schema.auditEvents.kind, kind)));
  return rows.length;
}

const baselineBody = { expectedVersion: 0, minutesPerResult: 30, hourlyCost: '40.00', sample: 'Cinque rapporti scritti a mano', reason: 'Prima misura' };

describe('sessione', () => {
  it.each([
    ['GET', '/agent-reports/costs'],
    ['GET', '/agent-reports/manual-baselines'],
    ['PUT', `/agent-reports/manual-baselines/${TASK}`],
    ['GET', `/agent-reports/manual-baselines/${TASK}/versions`],
    ['PUT', `/agent-reports/${missingId()}/verdict`],
  ])('%s %s senza sessione ⇒ 401', async (method, path) => {
    expect((await api(path, { method, session: null, ...(method === 'PUT' ? { body: {} } : {}) })).status).toBe(401);
  });
});

describe('giudizio del proprietario', () => {
  let completed = '';
  let queued = '';

  beforeAll(async () => {
    completed = await report('2026-11-10T09:00:00.000Z');
    queued = await report('2026-11-12T09:00:00.000Z', false);
  });

  it('primo giudizio: versione 1, nella scheda e nella storia, audit con la nota', async () => {
    const before = await auditCount('agent_report_verdict');
    const reply = await judge(completed, { verdict: 'rework', note: ' Manca il registro ', expectedVersion: 0 });
    expect(reply.status).toBe(200);
    expect(reply.body.verdict).toMatchObject({ version: 1, verdict: 'rework', note: 'Manca il registro', decidedBy: h.userA });
    expect(reply.body.verdictHistory).toHaveLength(1);
    expect(await auditCount('agent_report_verdict')).toBe(before + 1);
    const [event] = await h.db
      .select()
      .from(schema.auditEvents)
      .where(and(eq(schema.auditEvents.organizationId, h.organizationA), eq(schema.auditEvents.kind, 'agent_report_verdict')));
    expect(event).toMatchObject({ actorKind: 'owner', actorUserId: h.userA, reason: 'Manca il registro' });
    expect(event?.details).toMatchObject({ reportId: completed, taskKey: TASK, version: 1, before: null, after: 'rework' });
  });

  it('versione sbagliata ⇒ 409 su expectedVersion, nulla cambia; quella giusta vince, l’ultimo giudizio vale', async () => {
    const stale = await judge(completed, { verdict: 'accepted', expectedVersion: 0 });
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({ code: 'AGENT_REPORT_VERDICT_VERSION_CONFLICT', field: 'expectedVersion' });
    const next = await judge(completed, { verdict: 'accepted', expectedVersion: 1 });
    expect(next.status).toBe(200);
    expect(next.body.verdict).toMatchObject({ version: 2, verdict: 'accepted', note: null });
    expect(next.body.verdictHistory.map((item) => item.verdict)).toEqual(['accepted', 'rework']);
    const detail = await api<AgentReportResponse>(`/agent-reports/${completed}`);
    expect(detail.body.verdict?.version).toBe(2);
  });

  it('rapporto non completato ⇒ 409 AGENT_REPORT_NOT_COMPLETED, nessun audit', async () => {
    const before = await auditCount('agent_report_verdict');
    const reply = await judge(queued, { verdict: 'accepted', expectedVersion: 0 });
    expect(reply.status).toBe(409);
    expect(reply.body.code).toBe('AGENT_REPORT_NOT_COMPLETED');
    expect(await auditCount('agent_report_verdict')).toBe(before);
  });

  it('forma sbagliata ⇒ 400 col campo; rapporto inesistente, malformato o di un’altra azienda ⇒ 404', async () => {
    const bad = await judge(completed, { verdict: 'buono', expectedVersion: 2 });
    expect(bad.status).toBe(400);
    expect(bad.body.field).toBe('verdict');
    expect((await judge(missingId(), { verdict: 'accepted', expectedVersion: 0 })).status).toBe(404);
    expect((await judge('non-un-id', { verdict: 'accepted', expectedVersion: 0 })).status).toBe(404);
    expect((await judge(completed, { verdict: 'accepted', expectedVersion: 2 }, h.sessionB)).status).toBe(404);
  });

  it('elenco: giudizio sui completati, null sugli altri; filtro per ultimo giudizio e «nessuno»', async () => {
    const list = await api<ListResponse<AgentReportListItem>>(`/agent-reports?taskKey=${TASK}`);
    const byId = new Map(list.body.items.map((item) => [item.id, item]));
    expect(byId.get(completed)?.verdict).toMatchObject({ verdict: 'accepted', version: 2 });
    expect(byId.get(queued)?.verdict).toBeNull();
    const accepted = await api<ListResponse<AgentReportListItem>>('/agent-reports?verdict=accepted');
    expect(accepted.body.items.map((item) => item.id)).toEqual([completed]);
    expect((await api<ListResponse<AgentReportListItem>>('/agent-reports?verdict=rework')).body.total).toBe(0);
    const none = await api<ListResponse<AgentReportListItem>>('/agent-reports?verdict=none');
    expect(none.body.items.map((item) => item.id)).toContain(queued);
    expect(none.body.items.map((item) => item.id)).not.toContain(completed);
    expect((await api('/agent-reports?verdict=buono')).status).toBe(400);
  });
});

describe('riferimento manuale', () => {
  it('senza versioni: un elemento per compito, current null e versione 0', async () => {
    const reply = await api<ManualBaselinesResponse>('/agent-reports/manual-baselines', { session: h.sessionB });
    expect(reply.status).toBe(200);
    expect(reply.body.items.map((item) => item.taskKey)).toEqual([...AGENT_REPORT_TASK_KEYS]);
    expect(reply.body.items.every((item) => item.current === null && item.version === 0)).toBe(true);
  });

  it('nuova versione con l’audit e il motivo; versione sbagliata ⇒ 409; valori fuori regola ⇒ 422 col campo', async () => {
    const before = await auditCount('manual_baseline_changed');
    const created = await setBaseline(TASK, baselineBody);
    expect(created.status).toBe(200);
    expect(created.body).toMatchObject({ taskKey: TASK, version: 1, current: { minutesPerResult: 30, hourlyCost: '40.00', currency: 'EUR' } });
    expect(await auditCount('manual_baseline_changed')).toBe(before + 1);

    const stale = await setBaseline(TASK, { ...baselineBody, minutesPerResult: 45 });
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({ code: 'MANUAL_BASELINE_VERSION_CONFLICT', field: 'expectedVersion' });

    for (const [field, change] of [
      ['minutesPerResult', { minutesPerResult: 0 }],
      ['minutesPerResult', { minutesPerResult: 6001 }],
      ['hourlyCost', { hourlyCost: '0.00' }],
    ] as const) {
      const invalid = await setBaseline(TASK, { ...baselineBody, expectedVersion: 1, ...change });
      expect(invalid.status).toBe(422);
      expect(invalid.body).toMatchObject({ code: 'MANUAL_BASELINE_INVALID', field });
    }
    const shape = await setBaseline(TASK, { ...baselineBody, expectedVersion: 1, reason: '  ' });
    expect(shape.status).toBe(400);
    expect(shape.body.field).toBe('reason');
    expect(await auditCount('manual_baseline_changed')).toBe(before + 1);

    const second = await setBaseline(TASK, { ...baselineBody, expectedVersion: 1, minutesPerResult: 45, hourlyCost: null, reason: 'Misura nuova' });
    expect(second.status).toBe(200);
    expect(second.body).toMatchObject({ version: 2, current: { minutesPerResult: 45, hourlyCost: null } });
  });

  it('versioni a pagine dalla più recente; compito sconosciuto ⇒ 404; altra azienda non vede nulla', async () => {
    const versions = await api<ListResponse<ManualBaselineVersionResponse>>(`/agent-reports/manual-baselines/${TASK}/versions?limit=1`);
    expect(versions.body).toMatchObject({ total: 2, limit: 1, offset: 0 });
    expect(versions.body.items.map((item) => item.version)).toEqual([2]);
    expect((await api(`/agent-reports/manual-baselines/cto.coding/versions`)).status).toBe(404);
    expect((await setBaseline('cto.coding', baselineBody)).status).toBe(404);
    const other = await api<ListResponse<ManualBaselineVersionResponse>>(`/agent-reports/manual-baselines/${TASK}/versions`, { session: h.sessionB });
    expect(other.body.total).toBe(0);
  });
});

describe('indicatori', () => {
  it('mese per data di richiesta a Roma: chiesti, giudicati, addebitato e riferimento in vigore', async () => {
    const reply = await api<Reply<AgentCostResponse>>('/agent-reports/costs?year=2026&month=11');
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({ year: 2026, month: 11, period: { from: '2026-11-01', until: '2026-12-01' }, minSample: 3 });
    const cto = reply.body.tasks.find((item) => item.taskKey === TASK);
    expect(cto).toMatchObject({
      requested: { total: 2 },
      completed: 1,
      active: 1,
      judged: { total: 1, accepted: 1 },
      chargedEur: '0.1000',
      acceptanceRate: { value: null, reason: 'INSUFFICIENT_DATA', numerator: 1, denominator: 1 },
      manualMinutes: { value: 45 },
      manualCostPerResult: { value: null, reason: 'HOURLY_COST_NOT_SET' },
      ownerInterventions: { verdictsGiven: 2 },
      baseline: { version: 2 },
    });
    expect(reply.body.tasks.map((item) => item.taskKey)).toEqual([...AGENT_REPORT_TASK_KEYS]);
  });

  it('anno intero senza mese; mese di ottobre vuoto; altra azienda a zero; anno o mese fuori regola ⇒ 400 col campo', async () => {
    const year = await api<AgentCostResponse>('/agent-reports/costs?year=2026');
    expect(year.body).toMatchObject({ month: null, period: { from: '2026-01-01', until: '2027-01-01' } });
    expect(year.body.total.requested.total).toBe(2);
    const october = await api<AgentCostResponse>('/agent-reports/costs?year=2026&month=10');
    expect(october.body.total.requested.total).toBe(0);
    const other = await api<AgentCostResponse>('/agent-reports/costs?year=2026&month=11', { session: h.sessionB });
    expect(other.body.total.requested.total).toBe(0);
    const bad = await api<ErrorResponse>('/agent-reports/costs?year=1999');
    expect(bad.status).toBe(400);
    expect(bad.body.field).toBe('year');
    const badMonth = await api<ErrorResponse>('/agent-reports/costs?year=2026&month=13');
    expect(badMonth.body.field).toBe('month');
  });
});
