import type {
  AuditEventResponse,
  ErrorResponse,
  ListResponse,
  ModelAssignmentHistoryItem,
  ModelAssignmentsResponse,
  ModelAssignmentUpdateResponse,
  ModelCallResponse,
  ModelCatalogCreateInput,
  ModelCatalogEntryResponse,
  ModelCatalogUpdateResponse,
  ModelConnectionResponse,
  ModelOverrideResponse,
  ModelSummaryResponse,
  ModelTaskResponse,
  ModelViolationErrorResponse,
} from '@iconweave/contracts';
import {
  and,
  declareModelProviderStatus,
  eq,
  finishModelCall,
  insertModelBudgetVersion,
  recordDeniedModelCall,
  recordStartedModelCall,
  schema,
  sql,
} from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, missingId, NOW, startHarness } from '../testing/crm-harness.js';

// Un modello per agente via HTTP, su PostgreSQL reale: compiti, catalogo con la regione calcolata e i campi immutabili,
// assegnazioni a versioni con compare-and-set, violazioni della classe dei dati senza e con forzatura, forzature
// riusate, superate, revocate, scadute e rinnovate (orologio sostituito), registro delle chiamate, strade configurate,
// isolamento tra aziende.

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

const DAY = 86_400_000;
const at = (days: number) => new Date(Date.parse(NOW) + days * DAY).toISOString();

type Reply<T> = T & ErrorResponse;

const bedrockEu: ModelCatalogCreateInput = {
  key: 'fable-bedrock-eu',
  label: 'Fable 5.2 su Bedrock (Francoforte)',
  route: 'anthropic_bedrock',
  modelId: 'eu.anthropic.fable-5-2',
  routeConfig: { awsRegion: 'eu-central-1' },
  retention: 'zero',
  dpa: true,
  inputPricePerMTok: '3',
  outputPricePerMTok: '15.000000',
  priceCurrency: 'USD',
  pricesAsOf: '2026-11-17',
  capabilities: { structuredOutput: true, maxContextTokens: 200000 },
};
const directUs: ModelCatalogCreateInput = {
  key: 'opus-api',
  label: 'Opus 5.5 (API diretta)',
  route: 'anthropic_api',
  modelId: 'claude-opus-5-5',
  retention: 'standard',
  dpa: false,
  inputPricePerMTok: '5.50',
  outputPricePerMTok: '25',
  priceCurrency: 'USD',
  pricesAsOf: '2026-11-17',
  capabilities: { structuredOutput: true, maxContextTokens: 1000000 },
};
const plainUs: ModelCatalogCreateInput = { ...directUs, key: 'haiku-api', label: 'Haiku (senza uscita strutturata)', modelId: 'claude-haiku-x', capabilities: { structuredOutput: false, maxContextTokens: 200000 } };

const ids: Record<string, string> = {};

const createEntry = (body: unknown, session?: string) =>
  api<Reply<ModelCatalogEntryResponse>>('/models/catalog', { method: 'POST', body, ...(session ? { session } : {}) });
const put = (agentKey: string, body: unknown, session?: string) =>
  api<Reply<ModelAssignmentUpdateResponse> & Partial<ModelViolationErrorResponse>>(`/models/assignments/${agentKey}`, {
    method: 'PUT',
    body,
    ...(session ? { session } : {}),
  });
const assignmentsOf = async () => (await api<ModelAssignmentsResponse>('/models/assignments')).body;
const agentOf = async (key: string) => {
  const item = (await assignmentsOf()).items.find((i) => i.agent.key === key);
  if (!item) throw new Error(`agente ${key} assente`);
  return item;
};
const summary = async () => (await api<ModelSummaryResponse>('/models/summary')).body;
const audits = (kind: string) =>
  h.db
    .select()
    .from(schema.auditEvents)
    .where(and(eq(schema.auditEvents.organizationId, h.organizationA), eq(schema.auditEvents.kind, kind)));
const versionsOf = (organizationId: string) =>
  h.db.select().from(schema.modelAssignments).where(eq(schema.modelAssignments.organizationId, organizationId));
const overrideRows = () => h.db.select().from(schema.modelDataClassOverrides).where(eq(schema.modelDataClassOverrides.organizationId, h.organizationA));

describe('accesso', () => {
  const routes: [string, string][] = [
    ['GET', '/models/tasks'],
    ['GET', '/models/summary'],
    ['GET', '/models/connection'],
    ['GET', '/models/catalog'],
    ['POST', '/models/catalog'],
    ['GET', `/models/catalog/${missingId()}`],
    ['PATCH', `/models/catalog/${missingId()}`],
    ['GET', '/models/assignments'],
    ['GET', '/models/assignments/cmo/history'],
    ['PUT', '/models/assignments/cmo'],
    ['GET', '/models/overrides'],
    ['GET', `/models/overrides/${missingId()}`],
    ['POST', `/models/overrides/${missingId()}/revoke`],
    ['POST', `/models/overrides/${missingId()}/renew`],
    ['GET', '/models/calls'],
    ['GET', `/models/calls/${missingId()}`],
  ];
  it.each(routes)('%s %s senza sessione ⇒ 401', async (method, path) => {
    const reply = await api<ErrorResponse>(path, { method, session: null, ...(method === 'GET' ? {} : { body: {} }) });
    expect(reply.status).toBe(401);
  });

  it('nessun DELETE', async () => {
    expect((await api(`/models/catalog/${missingId()}`, { method: 'DELETE' })).status).toBe(404);
    expect((await api('/models/assignments/cmo', { method: 'DELETE' })).status).toBe(404);
  });
});

describe('compiti e strade', () => {
  it('i sei compiti con agente, classe, regioni ammesse e bisogni', async () => {
    const reply = await api<ListResponse<ModelTaskResponse>>('/models/tasks');
    expect(reply.status).toBe(200);
    expect(reply.body.items.map((t) => t.key)).toEqual(['ceo.briefing', 'ceo.evening_report', 'ceo.initiative_recommendation', 'ceo.offer_assessment', 'ceo.task_planning', 'ceo.task_update', 'cfo.commentary', 'cfo.initiative_review', 'cfo.offer_review', 'cfo.task_update', 'cmo.drafting', 'cmo.initiative_review', 'cmo.lead_qualification', 'cmo.mail_triage', 'cmo.offer_draft', 'cmo.task_update', 'cto.coding', 'cto.initiative_review', 'cto.offer_estimate', 'cto.system_report', 'cto.task_update', 'rnd.initiative_dossier', 'rnd.research', 'rnd.task_update', 'rnd.weekly_review']);
    expect(reply.body.items.find((t) => t.key === 'cmo.mail_triage')).toEqual({
      key: 'cmo.mail_triage',
      agentKey: 'cmo',
      label: 'Smistamento della posta in arrivo',
      dataClass: 'personal',
      allowedRegions: ['local', 'eu'],
      needs: { structuredOutput: true },
    });
  });

  it('strade non dichiarate ⇒ non ancora noto; poi sì/no con la data, per azienda', async () => {
    expect((await api<ModelConnectionResponse>('/models/connection')).body).toEqual({
      emergencyStopActive: false,
      routes: [
        { route: 'anthropic_api', configured: 'unknown', endpoints: [], reauthorizationRequired: false, declaredAt: null },
        { route: 'anthropic_bedrock', configured: 'unknown', endpoints: [], reauthorizationRequired: false, declaredAt: null },
        { route: 'openai', configured: 'unknown', endpoints: [], reauthorizationRequired: false, declaredAt: null },
        { route: 'openrouter', configured: 'unknown', endpoints: [], reauthorizationRequired: false, declaredAt: null },
        { route: 'lmstudio', configured: 'unknown', endpoints: [], reauthorizationRequired: false, declaredAt: null },
        { route: 'openai_chatgpt', configured: 'unknown', endpoints: [], reauthorizationRequired: false, declaredAt: null },
      ],
    });
    await declareModelProviderStatus(h.db, { organizationId: h.organizationA, route: 'anthropic_api', configured: true, now: new Date(NOW) });
    await declareModelProviderStatus(h.db, { organizationId: h.organizationA, route: 'anthropic_bedrock', configured: false, now: new Date(NOW) });
    const reply = await api<ModelConnectionResponse>('/models/connection');
    expect(reply.body.routes).toEqual([
      { route: 'anthropic_api', configured: 'yes', endpoints: [], reauthorizationRequired: false, declaredAt: NOW },
      { route: 'anthropic_bedrock', configured: 'no', endpoints: [], reauthorizationRequired: false, declaredAt: NOW },
      { route: 'openai', configured: 'unknown', endpoints: [], reauthorizationRequired: false, declaredAt: null },
      { route: 'openrouter', configured: 'unknown', endpoints: [], reauthorizationRequired: false, declaredAt: null },
      { route: 'lmstudio', configured: 'unknown', endpoints: [], reauthorizationRequired: false, declaredAt: null },
      { route: 'openai_chatgpt', configured: 'unknown', endpoints: [], reauthorizationRequired: false, declaredAt: null },
    ]);
    expect(JSON.stringify(reply.body)).not.toMatch(/key|token|secret/i);
    const other = await api<ModelConnectionResponse>('/models/connection', { session: h.sessionB });
    expect(other.body.routes.map((r) => r.configured)).toEqual(['unknown', 'unknown', 'unknown', 'unknown', 'unknown', 'unknown']);
  });
});

describe('catalogo', () => {
  it('crea le voci con la regione calcolata, prezzi come stringhe decimali e audit', async () => {
    const eu = await createEntry(bedrockEu);
    expect(eu.status).toBe(201);
    expect(eu.body).toMatchObject({
      key: 'fable-bedrock-eu',
      route: 'anthropic_bedrock',
      routeConfig: { awsRegion: 'eu-central-1' },
      region: 'eu',
      regionProblem: null,
      inputPricePerMTok: '3.00',
      outputPricePerMTok: '15.00',
      capabilities: { structuredOutput: true, maxContextTokens: 200000 },
      active: true,
      version: 1,
      createdBy: h.userA,
      createdAt: NOW,
      usedBy: [],
    });
    ids.eu = eu.body.id;
    const us = await createEntry(directUs);
    expect(us.body).toMatchObject({ region: 'us', routeConfig: {}, inputPricePerMTok: '5.50' });
    ids.us = us.body.id;
    const plain = await createEntry(plainUs);
    ids.plain = plain.body.id;
    const global = await createEntry({ ...bedrockEu, key: 'fable-bedrock-global', modelId: 'global.anthropic.fable-5-2' });
    expect(global.body.region).toBe('us');
    ids.global = global.body.id;
    const created = await audits('model_catalog_changed');
    expect(created).toHaveLength(4);
    expect(created[0]).toMatchObject({ actorKind: 'owner', actorUserId: h.userA });
    expect(created.map((a) => (a.details as { change: string }).change)).toEqual(['created', 'created', 'created', 'created']);
  });

  it('chiave doppia ⇒ 409 DUPLICATE su key; configurazione sbagliata ⇒ 400 col campo esatto', async () => {
    const dup = await createEntry(bedrockEu);
    expect(dup.status).toBe(409);
    expect(dup.body).toMatchObject({ code: 'DUPLICATE', field: 'key' });
    const cases: [unknown, string][] = [
      [{ ...bedrockEu, key: 'x1', routeConfig: { awsRegion: 'europa' } }, 'routeConfig.awsRegion'],
      [{ ...bedrockEu, key: 'x2', routeConfig: {} }, 'routeConfig.awsRegion'],
      [{ ...bedrockEu, key: 'x3', routeConfig: { awsRegion: 'eu-west-1', accessKey: 'AKIA' } }, 'routeConfig.accessKey'],
      [{ ...directUs, key: 'x4', routeConfig: { awsRegion: 'eu-west-1' } }, 'routeConfig.awsRegion'],
      [{ ...directUs, key: 'x5', inputPricePerMTok: 3 }, 'inputPricePerMTok'],
      [{ ...directUs, key: 'x6', apiKey: 'sk-segreto' }, 'apiKey'],
    ];
    for (const [body, field] of cases) {
      const reply = await createEntry(body);
      expect(reply.status, field).toBe(400);
      expect(reply.body, field).toMatchObject({ code: 'REQUEST_INVALID', field });
    }
    const rows = await h.db.select().from(schema.modelCatalogEntries).where(eq(schema.modelCatalogEntries.organizationId, h.organizationA));
    expect(rows).toHaveLength(4);
  });

  it('elenco a pagine con filtro active; altra azienda o id non valido ⇒ 404', async () => {
    const all = await api<ListResponse<ModelCatalogEntryResponse>>('/models/catalog?limit=2');
    expect(all.body).toMatchObject({ total: 4, limit: 2, offset: 0 });
    expect(all.body.items).toHaveLength(2);
    expect((await api<ListResponse<ModelCatalogEntryResponse>>('/models/catalog?active=false')).body.total).toBe(0);
    expect((await api<ErrorResponse>('/models/catalog?active=forse')).body).toMatchObject({ code: 'REQUEST_INVALID', field: 'active' });
    expect((await api<ErrorResponse>('/models/catalog?limit=1001')).body).toMatchObject({ code: 'REQUEST_INVALID', field: 'limit' });
    expect((await api<ListResponse<ModelCatalogEntryResponse>>('/models/catalog', { session: h.sessionB })).body.total).toBe(0);
    expect((await api(`/models/catalog/${ids.eu}`, { session: h.sessionB })).status).toBe(404);
    expect((await api('/models/catalog/non-un-id')).status).toBe(404);
    expect((await api<ModelCatalogEntryResponse>(`/models/catalog/${ids.eu}`)).body.region).toBe('eu');
  });

  it('modifica: campi immutabili ⇒ 400 «crea una voce nuova»; versione sbagliata ⇒ 409; poi versione 2 e audit', async () => {
    for (const [field, value] of [
      ['key', 'altra'],
      ['route', 'anthropic_api'],
      ['modelId', 'anthropic.altro'],
      ['routeConfig', { awsRegion: 'us-east-1' }],
    ] as const) {
      const reply = await api<ErrorResponse>(`/models/catalog/${ids.eu}`, { method: 'PATCH', body: { expectedVersion: 1, [field]: value } });
      expect(reply.status, field).toBe(400);
      expect(reply.body, field).toMatchObject({ code: 'REQUEST_INVALID', field });
      expect(reply.body.message, field).toMatch(/crea una voce nuova/);
    }
    const stale = await api<ErrorResponse>(`/models/catalog/${ids.eu}`, { method: 'PATCH', body: { expectedVersion: 2, label: 'X' } });
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({ code: 'MODEL_CATALOG_VERSION_CONFLICT', field: 'expectedVersion' });
    const ok = await api<ModelCatalogUpdateResponse>(`/models/catalog/${ids.eu}`, {
      method: 'PATCH',
      body: { expectedVersion: 1, inputPricePerMTok: '3.30', pricesAsOf: '2026-11-18', label: 'Fable 5.2 UE' },
    });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ version: 2, inputPricePerMTok: '3.30', pricesAsOf: '2026-11-18', label: 'Fable 5.2 UE', region: 'eu', deactivatedInUseBy: [] });
    const updated = (await audits('model_catalog_changed')).filter((a) => (a.details as { change: string }).change === 'updated');
    expect(updated).toHaveLength(1);
    expect(updated[0]?.details).toMatchObject({ entryId: ids.eu, version: 2, fields: ['inputPricePerMtok', 'label', 'pricesAsOf'] });
    expect((await api(`/models/catalog/${ids.eu}`, { method: 'PATCH', session: h.sessionB, body: { expectedVersion: 2, label: 'B' } })).status).toBe(404);
  });
});

describe('assegnazioni', () => {
  it('all\'inizio nessun agente ha un modello: versione 0, chiamate negate MODEL_NOT_ASSIGNED', async () => {
    const state = await assignmentsOf();
    expect(state.items.map((i) => i.agent.key)).toEqual(['ceo', 'cfo', 'cmo', 'cto', 'rnd']);
    expect(state.items.every((i) => i.current === null && i.version === 0)).toBe(true);
    const cmo = state.items.find((i) => i.agent.key === 'cmo');
    expect(cmo?.tasks.map((t) => [t.taskKey, t.candidates.length, t.decision])).toEqual([
      ['cmo.drafting', 0, { allowed: false, denyCode: 'MODEL_NOT_ASSIGNED' }],
      ['cmo.initiative_review', 0, { allowed: false, denyCode: 'MODEL_NOT_ASSIGNED' }],
      ['cmo.lead_qualification', 0, { allowed: false, denyCode: 'MODEL_NOT_ASSIGNED' }],
      ['cmo.mail_triage', 0, { allowed: false, denyCode: 'MODEL_NOT_ASSIGNED' }],
      ['cmo.offer_draft', 0, { allowed: false, denyCode: 'MODEL_NOT_ASSIGNED' }],
      ['cmo.task_update', 0, { allowed: false, denyCode: 'MODEL_NOT_ASSIGNED' }],
    ]);
    expect(await summary()).toEqual({
      emergencyStopActive: false,
      forcedActive: 0,
      expiringSoon: 0,
      blockedByExpiry: 0,
      deniedByDataClass: 0,
      agentsWithoutModel: 5,
      budget: { configured: true, monthPercent: 0, dayPercent: 0, agentsWithModel: 0 },
    });
  });

  it('voce ammessa dalla classe ⇒ versione 1, compiti ammessi, voce usata nel catalogo', async () => {
    const reply = await put('cfo', { primaryEntryId: ids.eu, fallbackEntryId: null, effort: 'high', expectedVersion: 0 });
    expect(reply.status).toBe(200);
    expect(reply.body.createdOverrides).toEqual([]);
    expect(reply.body.assignment).toMatchObject({
      agent: { key: 'cfo', active: true },
      version: 1,
      current: { version: 1, primary: { id: ids.eu, region: 'eu' }, fallback: null, effort: 'high', createdBy: h.userA, createdAt: NOW },
    });
    expect(reply.body.assignment.tasks[0]).toMatchObject({
      taskKey: 'cfo.commentary',
      candidates: [{ role: 'primary', entryId: ids.eu, region: 'eu', status: 'allowed', denyCode: null, override: null }],
      decision: { allowed: true, denyCode: null },
    });
    expect((await api<ModelCatalogEntryResponse>(`/models/catalog/${ids.eu}`)).body.usedBy).toEqual([{ agentKey: 'cfo', role: 'primary' }]);
    expect(await audits('model_assignment_changed')).toHaveLength(1);
  });

  it('agente senza compiti, inesistente o di altra forma ⇒ 404', async () => {
    for (const key of ['notifier', 'xyz', '__proto__']) {
      expect((await put(key, { primaryEntryId: ids.eu, fallbackEntryId: null, effort: 'low', expectedVersion: 0 })).status, key).toBe(404);
      expect((await api(`/models/assignments/${key}/history`)).status, key).toBe(404);
    }
  });

  it('versione sbagliata ⇒ 409 col campo; voci inesistenti, d\'altra azienda, uguali o senza capacità ⇒ 422 col campo', async () => {
    const base = { primaryEntryId: ids.eu, fallbackEntryId: null, effort: 'high' };
    for (const expectedVersion of [0, 2, 9]) {
      const reply = await put('cfo', { ...base, expectedVersion });
      expect(reply.status, String(expectedVersion)).toBe(409);
      expect(reply.body).toMatchObject({ code: 'MODEL_ASSIGNMENT_VERSION_CONFLICT', field: 'expectedVersion' });
    }
    const missing = await put('cmo', { ...base, primaryEntryId: missingId(), expectedVersion: 0 });
    expect(missing.status).toBe(422);
    expect(missing.body).toMatchObject({ code: 'REFERENCE_INVALID', field: 'primaryEntryId' });
    const otherOrg = await put('cmo', { ...base, expectedVersion: 0 }, h.sessionB);
    expect(otherOrg.status).toBe(422);
    expect(otherOrg.body).toMatchObject({ code: 'REFERENCE_INVALID', field: 'primaryEntryId' });
    const same = await put('cmo', { ...base, fallbackEntryId: ids.eu, expectedVersion: 0 });
    expect(same.status).toBe(422);
    expect(same.body).toMatchObject({ code: 'DATA_INVALID', field: 'fallbackEntryId' });
    const capability = await put('cmo', { ...base, fallbackEntryId: ids.plain, expectedVersion: 0 });
    expect(capability.status).toBe(422);
    expect(capability.body).toMatchObject({ code: 'MODEL_CAPABILITY_MISSING', field: 'fallbackEntryId' });
    expect(capability.body.message).toMatch(/Smistamento della posta/);
    const body400 = await put('cmo', { ...base, effort: 'ultra', expectedVersion: 0 });
    expect(body400.status).toBe(400);
    expect(body400.body).toMatchObject({ code: 'REQUEST_INVALID', field: 'effort' });
    expect((await versionsOf(h.organizationA)).length).toBe(1);
    expect((await versionsOf(h.organizationB)).length).toBe(0);
  });

  it('violazione della classe senza forza ⇒ 409 con l\'elenco e nulla scritto', async () => {
    const reply = await put('cmo', { primaryEntryId: ids.us, fallbackEntryId: null, effort: 'medium', expectedVersion: 0 });
    expect(reply.status).toBe(409);
    expect(reply.body.code).toBe('MODEL_DATA_CLASS_VIOLATION');
    expect(reply.body.violations).toEqual([
      { taskKey: 'cmo.drafting', taskLabel: 'Bozze di offerte ed email', dataClass: 'personal', entryId: ids.us, entryKey: 'opus-api', entryLabel: 'Opus 5.5 (API diretta)', region: 'us', role: 'primary' },
      { taskKey: 'cmo.initiative_review', taskLabel: 'Parere del CMO sull’iniziativa', dataClass: 'confidential', entryId: ids.us, entryKey: 'opus-api', entryLabel: 'Opus 5.5 (API diretta)', region: 'us', role: 'primary' },
      { taskKey: 'cmo.lead_qualification', taskLabel: 'Qualificazione di un lead con bozza di risposta', dataClass: 'personal', entryId: ids.us, entryKey: 'opus-api', entryLabel: 'Opus 5.5 (API diretta)', region: 'us', role: 'primary' },
      { taskKey: 'cmo.mail_triage', taskLabel: 'Smistamento della posta in arrivo', dataClass: 'personal', entryId: ids.us, entryKey: 'opus-api', entryLabel: 'Opus 5.5 (API diretta)', region: 'us', role: 'primary' },
      { taskKey: 'cmo.offer_draft', taskLabel: 'Bozza d’offerta per una trattativa', dataClass: 'confidential', entryId: ids.us, entryKey: 'opus-api', entryLabel: 'Opus 5.5 (API diretta)', region: 'us', role: 'primary' },
      { taskKey: 'cmo.task_update', taskLabel: 'Aggiornamento del CMO su un compito', dataClass: 'confidential', entryId: ids.us, entryKey: 'opus-api', entryLabel: 'Opus 5.5 (API diretta)', region: 'us', role: 'primary' },
    ]);
    expect((await versionsOf(h.organizationA)).length).toBe(1);
    expect(await overrideRows()).toHaveLength(0);
  });

  it('forza con un elenco diverso ⇒ 409 MODEL_FORCE_MISMATCH con l\'elenco calcolato; forza senza violazioni ⇒ 400', async () => {
    const partial = await put('cmo', {
      primaryEntryId: ids.us,
      fallbackEntryId: null,
      effort: 'medium',
      expectedVersion: 0,
      force: { reason: 'Solo una', violations: [{ taskKey: 'cmo.drafting', entryId: ids.us, role: 'primary' }] },
    });
    expect(partial.status).toBe(409);
    expect(partial.body).toMatchObject({ code: 'MODEL_FORCE_MISMATCH', field: 'force.violations' });
    expect(partial.body.violations).toHaveLength(6);
    const extra = await put('cmo', {
      primaryEntryId: ids.us,
      fallbackEntryId: null,
      effort: 'medium',
      expectedVersion: 0,
      force: {
        reason: 'Una di troppo',
        violations: [
          { taskKey: 'cmo.drafting', entryId: ids.us, role: 'primary' },
          { taskKey: 'cmo.mail_triage', entryId: ids.us, role: 'primary' },
          { taskKey: 'cmo.mail_triage', entryId: ids.us, role: 'fallback' },
        ],
      },
    });
    expect(extra.body.code).toBe('MODEL_FORCE_MISMATCH');
    const needless = await put('cfo', {
      primaryEntryId: ids.eu,
      fallbackEntryId: null,
      effort: 'high',
      expectedVersion: 1,
      force: { reason: 'Niente', violations: [{ taskKey: 'cfo.commentary', entryId: ids.eu, role: 'primary' }] },
    });
    expect(needless.status).toBe(400);
    expect(needless.body).toMatchObject({ code: 'MODEL_FORCE_NOT_NEEDED', field: 'force' });
    const emptyReason = await put('cmo', {
      primaryEntryId: ids.us,
      fallbackEntryId: null,
      effort: 'medium',
      expectedVersion: 0,
      force: { reason: '  ', violations: [{ taskKey: 'cmo.drafting', entryId: ids.us, role: 'primary' }] },
    });
    expect(emptyReason.status).toBe(400);
    expect(emptyReason.body).toMatchObject({ code: 'REQUEST_INVALID', field: 'force.reason' });
    expect((await versionsOf(h.organizationA)).length).toBe(1);
    expect(await overrideRows()).toHaveLength(0);
  });

  it('forza corretta ⇒ versione, due forzature di 30 giorni e audit nella stessa risposta', async () => {
    const reply = await put('cmo', {
      primaryEntryId: ids.us,
      fallbackEntryId: null,
      effort: 'medium',
      expectedVersion: 0,
      force: {
        reason: 'Prova di qualità con dati finti, per un mese',
        violations: [
          { taskKey: 'cmo.mail_triage', entryId: ids.us, role: 'primary' },
          { taskKey: 'cmo.offer_draft', entryId: ids.us, role: 'primary' },
          { taskKey: 'cmo.lead_qualification', entryId: ids.us, role: 'primary' },
          { taskKey: 'cmo.drafting', entryId: ids.us, role: 'primary' },
          { taskKey: 'cmo.initiative_review', entryId: ids.us, role: 'primary' },
          { taskKey: 'cmo.task_update', entryId: ids.us, role: 'primary' },
        ],
      },
    });
    expect(reply.status).toBe(200);
    expect(reply.body.createdOverrides).toHaveLength(6);
    expect(reply.body.reusedOverrides).toEqual([]);
    const tasks = reply.body.assignment.tasks;
    expect(tasks.map((t) => [t.taskKey, t.candidates[0]?.status, t.decision.allowed])).toEqual([
      ['cmo.drafting', 'forced', true],
      ['cmo.initiative_review', 'forced', true],
      ['cmo.lead_qualification', 'forced', true],
      ['cmo.mail_triage', 'forced', true],
      ['cmo.offer_draft', 'forced', true],
      ['cmo.task_update', 'forced', true],
    ]);
    expect(tasks[0]?.candidates[0]?.override).toMatchObject({ reason: 'Prova di qualità con dati finti, per un mese', createdAt: NOW, expiresAt: at(30), status: 'active' });
    const rows = await overrideRows();
    expect(rows).toHaveLength(6);
    expect(rows.every((r) => r.assignmentId === reply.body.assignment.current?.id)).toBe(true);
    const created = await audits('model_override_created');
    expect(created).toHaveLength(6);
    expect(created.every((a) => a.reason === 'Prova di qualità con dati finti, per un mese' && a.agentKey === 'cmo')).toBe(true);
    const changed = (await audits('model_assignment_changed')).find((a) => a.agentKey === 'cmo');
    expect(changed?.details).toMatchObject({ version: 1, previousVersion: 0, createdOverrides: reply.body.createdOverrides });
    expect(await summary()).toMatchObject({ forcedActive: 6, deniedByDataClass: 0, agentsWithoutModel: 3 });
    ids.overrideDrafting = rows.find((r) => r.taskKey === 'cmo.drafting')?.id ?? '';
    ids.overrideLead = rows.find((r) => r.taskKey === 'cmo.lead_qualification')?.id ?? '';
    ids.overrideTriage = rows.find((r) => r.taskKey === 'cmo.mail_triage')?.id ?? '';
    ids.overrideOffer = rows.find((r) => r.taskKey === 'cmo.offer_draft')?.id ?? '';
    ids.overrideCmoInitiative = rows.find((r) => r.taskKey === 'cmo.initiative_review')?.id ?? '';
    ids.overrideCmoTask = rows.find((r) => r.taskKey === 'cmo.task_update')?.id ?? '';
  });

  it('stessa terna ancora valida ⇒ forzatura riusata, non duplicata', async () => {
    const reply = await put('cmo', {
      primaryEntryId: ids.us,
      fallbackEntryId: null,
      effort: 'high',
      expectedVersion: 1,
      force: {
        reason: 'Cambio solo il livello',
        violations: [
          { taskKey: 'cmo.drafting', entryId: ids.us, role: 'primary' },
          { taskKey: 'cmo.initiative_review', entryId: ids.us, role: 'primary' },
          { taskKey: 'cmo.lead_qualification', entryId: ids.us, role: 'primary' },
          { taskKey: 'cmo.mail_triage', entryId: ids.us, role: 'primary' },
          { taskKey: 'cmo.offer_draft', entryId: ids.us, role: 'primary' },
          { taskKey: 'cmo.task_update', entryId: ids.us, role: 'primary' },
        ],
      },
    });
    expect(reply.status).toBe(200);
    expect(reply.body.createdOverrides).toEqual([]);
    expect(reply.body.reusedOverrides.sort()).toEqual([ids.overrideDrafting, ids.overrideCmoInitiative, ids.overrideLead, ids.overrideTriage, ids.overrideOffer, ids.overrideCmoTask].sort());
    expect(reply.body.assignment.version).toBe(2);
    expect(await overrideRows()).toHaveLength(6);
  });

  it('riserva forzata separatamente: la principale resta ammessa', async () => {
    const reply = await put('ceo', {
      primaryEntryId: ids.eu,
      fallbackEntryId: ids.global,
      effort: 'max',
      expectedVersion: 0,
      // Sei compiti del CEO trattano dati riservati (briefing, rapporto della sera, raccomandazione sull'iniziativa,
      // valutazione dell'offerta, proposte di compito e aggiornamento sui compiti): la riserva US li viola tutti.
      force: {
        reason: 'Riserva globale solo se Francoforte non risponde',
        violations: [
          { taskKey: 'ceo.briefing', entryId: ids.global, role: 'fallback' },
          { taskKey: 'ceo.evening_report', entryId: ids.global, role: 'fallback' },
          { taskKey: 'ceo.initiative_recommendation', entryId: ids.global, role: 'fallback' },
          { taskKey: 'ceo.offer_assessment', entryId: ids.global, role: 'fallback' },
          { taskKey: 'ceo.task_planning', entryId: ids.global, role: 'fallback' },
          { taskKey: 'ceo.task_update', entryId: ids.global, role: 'fallback' },
        ],
      },
    });
    expect(reply.status).toBe(200);
    expect(reply.body.createdOverrides).toHaveLength(6);
    const task = reply.body.assignment.tasks[0];
    expect(task?.candidates.map((c) => [c.role, c.status, c.region])).toEqual([
      ['primary', 'allowed', 'eu'],
      ['fallback', 'forced', 'us'],
    ]);
    const ceoOverrides = (await api<ListResponse<ModelOverrideResponse>>('/models/overrides?agentKey=ceo')).body.items;
    ids.overrideCeo = ceoOverrides.find((o) => o.taskKey === 'ceo.briefing')?.id ?? '';
    ids.overrideCeoAssessment = ceoOverrides.find((o) => o.taskKey === 'ceo.offer_assessment')?.id ?? '';
    ids.overrideCeoEvening = ceoOverrides.find((o) => o.taskKey === 'ceo.evening_report')?.id ?? '';
    ids.overrideCeoRecommendation = ceoOverrides.find((o) => o.taskKey === 'ceo.initiative_recommendation')?.id ?? '';
    ids.overrideCeoTask = ceoOverrides.find((o) => o.taskKey === 'ceo.task_update')?.id ?? '';
    ids.overrideCeoPlanning = ceoOverrides.find((o) => o.taskKey === 'ceo.task_planning')?.id ?? '';
    expect(ids.overrideCeoPlanning).not.toBe('');
    expect(ids.overrideCeoTask).not.toBe('');
    expect(ids.overrideCeoRecommendation).not.toBe('');
    expect(ids.overrideCeo).not.toBe('');
    expect(ids.overrideCeoEvening).not.toBe('');
    expect(ids.overrideCeoAssessment).not.toBe('');
  });

  it('due PUT concorrenti con la stessa versione: uno solo vince', async () => {
    // Voce europea: dalla stima delle trattative (`cto.offer_estimate`, dati riservati) il CTO non va più su una voce US
    // senza forzatura.
    const body = { primaryEntryId: ids.eu, fallbackEntryId: null, effort: 'low', expectedVersion: 0 };
    const replies = await Promise.all([put('cto', body), put('cto', { ...body, effort: 'high' })]);
    expect(replies.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(replies.find((r) => r.status === 409)?.body.code).toBe('MODEL_ASSIGNMENT_VERSION_CONFLICT');
    const cto = (await versionsOf(h.organizationA)).filter((r) => r.version === 1 && r.primaryEntryId === ids.eu && r.fallbackEntryId === null);
    expect(cto.length).toBeGreaterThanOrEqual(1);
    expect((await agentOf('cto')).version).toBe(1);
  });

  it('storia a versioni, dalla più recente, con le forzature nate con ciascuna', async () => {
    const reply = await api<ListResponse<ModelAssignmentHistoryItem>>('/models/assignments/cmo/history');
    expect(reply.status).toBe(200);
    expect(reply.body.total).toBe(2);
    expect(reply.body.items.map((i) => [i.version, i.effort, i.overrides.length])).toEqual([
      [2, 'high', 0],
      [1, 'medium', 6],
    ]);
    expect(reply.body.items[1]?.overrides.map((o) => o.taskKey)).toEqual(['cmo.drafting', 'cmo.initiative_review', 'cmo.lead_qualification', 'cmo.mail_triage', 'cmo.offer_draft', 'cmo.task_update']);
    const page = await api<ListResponse<ModelAssignmentHistoryItem>>('/models/assignments/cmo/history?limit=1&offset=1');
    expect(page.body.items.map((i) => i.version)).toEqual([1]);
    expect((await api<ListResponse<ModelAssignmentHistoryItem>>('/models/assignments/cmo/history', { session: h.sessionB })).body.total).toBe(0);
  });
});

describe('forzature', () => {
  it('elenco con stato e filtri; altra azienda o id non valido ⇒ 404', async () => {
    const all = await api<ListResponse<ModelOverrideResponse>>('/models/overrides');
    expect(all.body.total).toBe(12);
    expect(all.body.items.every((o) => o.status === 'active')).toBe(true);
    const detail = await api<ModelOverrideResponse>(`/models/overrides/${ids.overrideDrafting}`);
    expect(detail.body).toMatchObject({
      agentKey: 'cmo',
      taskKey: 'cmo.drafting',
      taskLabel: 'Bozze di offerte ed email',
      dataClass: 'personal',
      entry: { id: ids.us, region: 'us' },
      assignmentVersion: 1,
      status: 'active',
      renewal: { allowed: false, blockedBy: 'TOO_EARLY' },
    });
    expect((await api<ListResponse<ModelOverrideResponse>>('/models/overrides?agentKey=ceo')).body.total).toBe(6);
    expect((await api<ErrorResponse>('/models/overrides?status=altro')).body).toMatchObject({ code: 'REQUEST_INVALID', field: 'status' });
    expect((await api<ListResponse<ModelOverrideResponse>>('/models/overrides', { session: h.sessionB })).body.total).toBe(0);
    expect((await api(`/models/overrides/${ids.overrideDrafting}`, { session: h.sessionB })).status).toBe(404);
    expect((await api('/models/overrides/123')).status).toBe(404);
    expect((await api(`/models/overrides/${ids.overrideDrafting}/revoke`, { method: 'POST', body: {}, session: h.sessionB })).status).toBe(404);
  });

  it('cambiando voce le forzature su quella vecchia diventano superate e smettono di valere', async () => {
    const reply = await put('cmo', { primaryEntryId: ids.eu, fallbackEntryId: null, effort: 'high', expectedVersion: 2 });
    expect(reply.status).toBe(200);
    expect(reply.body.assignment.tasks.every((t) => t.candidates[0]?.status === 'allowed')).toBe(true);
    const superseded = await api<ListResponse<ModelOverrideResponse>>('/models/overrides?status=superseded');
    expect(superseded.body.items.map((o) => o.id).sort()).toEqual([ids.overrideDrafting, ids.overrideCmoInitiative, ids.overrideLead, ids.overrideTriage, ids.overrideOffer, ids.overrideCmoTask].sort());
    expect(superseded.body.items[0]?.renewal).toEqual({ allowed: false, blockedBy: 'NOT_IN_ASSIGNMENT' });
    expect((await api<ListResponse<ModelOverrideResponse>>('/models/overrides?status=active')).body.total).toBe(6);
    expect(await summary()).toMatchObject({ forcedActive: 6 });
    const renew = await api<ErrorResponse & { blockedBy?: string }>(`/models/overrides/${ids.overrideDrafting}/renew`, { body: { reason: 'Ancora' } });
    expect(renew.status).toBe(409);
    expect(renew.body).toMatchObject({ code: 'MODEL_OVERRIDE_NOT_RENEWABLE', blockedBy: 'NOT_IN_ASSIGNMENT' });
  });

  it('revoca una volta sola, con audit; poi non si rinnova', async () => {
    const first = await api<ModelOverrideResponse>(`/models/overrides/${ids.overrideTriage}/revoke`, { body: { note: 'Non serve più' } });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ status: 'revoked', revokedBy: h.userA, revokeNote: 'Non serve più', revokedAt: NOW, renewal: { allowed: false, blockedBy: 'REVOKED' } });
    const again = await api<ErrorResponse>(`/models/overrides/${ids.overrideTriage}/revoke`, { body: {} });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('MODEL_OVERRIDE_ALREADY_REVOKED');
    const long = await api<ErrorResponse>(`/models/overrides/${ids.overrideDrafting}/revoke`, { body: { note: 'x'.repeat(501) } });
    expect(long.body).toMatchObject({ code: 'REQUEST_INVALID', field: 'note' });
    const revoked = await audits('model_override_revoked');
    expect(revoked).toHaveLength(1);
    expect(revoked[0]).toMatchObject({ agentKey: 'cmo', reason: 'Non serve più' });
    expect((await api<ListResponse<ModelOverrideResponse>>('/models/overrides?status=revoked')).body.total).toBe(1);
    const renew = await api<ErrorResponse & { blockedBy?: string }>(`/models/overrides/${ids.overrideTriage}/renew`, { body: { reason: 'Ancora' } });
    expect(renew.body).toMatchObject({ code: 'MODEL_OVERRIDE_NOT_RENEWABLE', blockedBy: 'REVOKED' });
  });

  it('i quattro tipi d\'audit dei modelli si leggono e si filtrano da GET /audit-events', async () => {
    for (const kind of ['model_catalog_changed', 'model_assignment_changed', 'model_override_created', 'model_override_revoked']) {
      const reply = await api<ListResponse<AuditEventResponse>>(`/audit-events?kind=${kind}`);
      expect(reply.status, kind).toBe(200);
      expect(reply.body.total, kind).toBeGreaterThan(0);
      expect(reply.body.items.every((event) => event.kind === kind && event.actorKind === 'owner'), kind).toBe(true);
    }
    const all = await api<ListResponse<AuditEventResponse>>('/audit-events?limit=1000');
    expect(all.body.items.some((event) => event.kind === 'model_override_revoked')).toBe(true);
  });

  it('attiva e lontana dalla scadenza ⇒ rinnovo rifiutato TOO_EARLY', async () => {
    const renew = await api<ErrorResponse & { blockedBy?: string }>(`/models/overrides/${ids.overrideCeo}/renew`, { body: { reason: 'Presto' } });
    expect(renew.status).toBe(409);
    expect(renew.body).toMatchObject({ code: 'MODEL_OVERRIDE_NOT_RENEWABLE', blockedBy: 'TOO_EARLY' });
    expect((await api<ErrorResponse>(`/models/overrides/${ids.overrideCeo}/renew`, { body: { reason: '' } })).body).toMatchObject({ field: 'reason' });
  });

  it('negli ultimi 7 giorni conta come in scadenza; dopo 30 giorni scade da sola e blocca la riserva', async () => {
    await h.setNow(at(24));
    expect(await summary()).toMatchObject({ forcedActive: 6, expiringSoon: 6, blockedByExpiry: 0 });
    expect((await api<ModelOverrideResponse>(`/models/overrides/${ids.overrideCeo}`)).body.renewal).toEqual({ allowed: true, blockedBy: null });

    await h.setNow(at(30));
    const ceo = await agentOf('ceo');
    const fallback = ceo.tasks[0]?.candidates.find((c) => c.role === 'fallback');
    expect(fallback).toMatchObject({ status: 'denied', denyCode: 'MODEL_DATA_CLASS_DENIED', expiredOverride: { id: ids.overrideCeo, status: 'expired' } });
    expect(ceo.tasks[0]?.decision).toEqual({ allowed: true, denyCode: null });
    expect(await summary()).toMatchObject({ forcedActive: 0, blockedByExpiry: 6, deniedByDataClass: 6 });
    expect((await assignmentsOf()).blockedByExpiry).toBe(6);
    // la scadenza viene prima di «superata»: anche quelle di cmo.drafting, cmo.initiative_review, cmo.lead_qualification e cmo.offer_draft (voce non più
    // assegnata) ora sono scadute
    expect((await api<ListResponse<ModelOverrideResponse>>('/models/overrides?status=expired')).body.items.map((o) => o.id).sort()).toEqual(
      [
        ids.overrideCeo, ids.overrideCeoEvening, ids.overrideCeoRecommendation, ids.overrideCeoAssessment, ids.overrideCeoTask, ids.overrideCeoPlanning,
        ids.overrideDrafting, ids.overrideCmoInitiative, ids.overrideLead, ids.overrideOffer, ids.overrideCmoTask,
      ].sort(),
    );
    expect((await api<ListResponse<ModelOverrideResponse>>('/models/overrides?status=superseded')).body.total).toBe(0);
  });

  it('rinnovo di una scaduta ⇒ forzatura nuova di 30 giorni con il motivo nuovo; poi NEWER_OVERRIDE', async () => {
    const renew = await api<ModelOverrideResponse>(`/models/overrides/${ids.overrideCeo}/renew`, { body: { reason: 'Serve un altro mese' } });
    expect(renew.status).toBe(201);
    expect(renew.body).toMatchObject({ reason: 'Serve un altro mese', status: 'active', createdAt: at(30), expiresAt: at(60), taskKey: 'ceo.briefing', entry: { id: ids.global } });
    expect(renew.body.id).not.toBe(ids.overrideCeo);
    const created = (await audits('model_override_created')).find((a) => (a.details as { overrideId: string }).overrideId === renew.body.id);
    expect(created).toMatchObject({ reason: 'Serve un altro mese', details: { renewedFrom: ids.overrideCeo } });
    expect((await agentOf('ceo')).tasks[0]?.candidates.find((c) => c.role === 'fallback')?.status).toBe('forced');
    // Le forzature del rapporto della sera, della raccomandazione sull'iniziativa e della valutazione dell'offerta restano
    // scadute: bloccano ancora la riserva per quei compiti.
    expect(await summary()).toMatchObject({ forcedActive: 1, blockedByExpiry: 5 });
    const twice = await api<ErrorResponse & { blockedBy?: string }>(`/models/overrides/${ids.overrideCeo}/renew`, { body: { reason: 'Di nuovo' } });
    expect(twice.body).toMatchObject({ code: 'MODEL_OVERRIDE_NOT_RENEWABLE', blockedBy: 'NEWER_OVERRIDE' });
    // revoca ammessa anche dopo la scadenza
    const late = await api<ModelOverrideResponse>(`/models/overrides/${ids.overrideCeo}/revoke`, { body: {} });
    expect(late.body).toMatchObject({ status: 'revoked', revokeNote: null });
    await h.resetNow();
  });
});

describe('arresto di emergenza e voce disattivata', () => {
  it('le modifiche restano ammesse; le risposte di stato lo indicano', async () => {
    expect((await api('/company/emergency-stop', { body: { reason: 'Prova' } })).status).toBe(200);
    const state = await assignmentsOf();
    expect(state.emergencyStopActive).toBe(true);
    expect(state.items.find((i) => i.agent.key === 'cfo')?.tasks[0]?.decision).toEqual({ allowed: false, denyCode: 'EMERGENCY_STOP' });
    expect((await api<ModelConnectionResponse>('/models/connection')).body.emergencyStopActive).toBe(true);
    // La voce europea: la rassegna della ricerca (dati riservati) non va negli Stati Uniti.
    const reply = await put('rnd', { primaryEntryId: ids.eu, fallbackEntryId: null, effort: 'low', expectedVersion: 0 });
    expect(reply.status).toBe(200);
    expect((await api('/company/emergency-stop/resume', { body: { reason: 'Fine prova' } })).status).toBe(200);
  });

  it('disattivare una voce usata è ammesso e la risposta dice per chi; poi le chiamate sono negate MODEL_INACTIVE', async () => {
    const entry = (await api<ModelCatalogEntryResponse>(`/models/catalog/${ids.eu}`)).body;
    expect(entry.usedBy.map((u) => u.agentKey)).toEqual(['ceo', 'cfo', 'cmo', 'cto', 'rnd']);
    const reply = await api<ModelCatalogUpdateResponse>(`/models/catalog/${ids.eu}`, { method: 'PATCH', body: { expectedVersion: entry.version, active: false } });
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({ active: false, deactivatedInUseBy: ['ceo', 'cfo', 'cmo', 'cto', 'rnd'] });
    const cfo = await agentOf('cfo');
    expect(cfo.tasks[0]?.candidates[0]).toMatchObject({ status: 'denied', denyCode: 'MODEL_INACTIVE' });
    expect(cfo.tasks[0]?.decision).toEqual({ allowed: false, denyCode: 'MODEL_INACTIVE' });
    const inactive = await put('cfo', { primaryEntryId: ids.eu, fallbackEntryId: null, effort: 'high', expectedVersion: 1 });
    expect(inactive.status).toBe(422);
    expect(inactive.body).toMatchObject({ code: 'MODEL_INACTIVE', field: 'primaryEntryId' });
    expect((await api<ListResponse<ModelCatalogEntryResponse>>('/models/catalog?active=false')).body.items.map((e) => e.id)).toEqual([ids.eu]);
  });
});

describe('registro delle chiamate', () => {
  it('elenco dal più recente con filtri, scheda, nessun testo; altra azienda ⇒ 404', async () => {
    const [agent] = await h.db
      .select()
      .from(schema.agents)
      .where(and(eq(schema.agents.organizationId, h.organizationA), eq(schema.agents.key, 'cmo')));
    const [assignment] = (await versionsOf(h.organizationA)).filter((r) => r.agentId === agent?.id && r.version === 1);
    if (!agent || !assignment) throw new Error('dati mancanti');
    const denied = await recordDeniedModelCall(h.db, { organizationId: h.organizationA, agentKey: 'cmo', taskKey: 'cmo.drafting', denyCode: 'MODEL_DATA_CLASS_DENIED', now: new Date(at(1)) });
    const target = {
      agentId: agent.id,
      dataClass: 'personal' as const,
      assignmentId: assignment.id,
      entryId: ids.us as string,
      route: 'anthropic_api' as const,
      modelId: 'claude-opus-5-5',
      region: 'us' as const,
      overrideId: ids.overrideDrafting as string,
      attempt: 1 as const,
    };
    const started = await recordStartedModelCall(h.db, {
      reservation: { budgetVersionId: budgetA, reservedEur: '0.0500' }, organizationId: h.organizationA, agentKey: 'cmo', taskKey: 'cmo.drafting', target, now: new Date(at(2)) });
    await finishModelCall(h.db, {
      organizationId: h.organizationA,
      callId: started,
      startedAt: new Date(at(2)),
      finishedAt: new Date(Date.parse(at(2)) + 1500),
      outcome: { status: 'completed', usage: { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 0, cacheWriteTokens: 0, estimatedCost: '0.0105', currency: 'USD' } },
      costEur: '0.0097',
    });

    const all = await api<ListResponse<ModelCallResponse>>('/models/calls');
    expect(all.body.items.map((c) => c.id)).toEqual([started, denied]);
    expect(all.body.items[0]).toMatchObject({
      status: 'completed',
      forced: true,
      overrideId: ids.overrideDrafting,
      entry: { id: ids.us, key: 'opus-api' },
      region: 'us',
      usage: { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 0, cacheWriteTokens: 0 },
      estimatedCost: '0.0105',
      currency: 'USD',
      durationMs: 1500,
      attempt: 1,
      budgetVersionId: budgetA,
      reservedEur: '0.0500',
      costEur: '0.0097',
    });
    expect(all.body.items[1]).toMatchObject({
      status: 'denied',
      denyCode: 'MODEL_DATA_CLASS_DENIED',
      entry: null,
      usage: null,
      forced: false,
      budgetVersionId: null,
      reservedEur: null,
      costEur: null,
    });
    expect((await api<ListResponse<ModelCallResponse>>('/models/calls?forced=true')).body.items.map((c) => c.id)).toEqual([started]);
    expect((await api<ListResponse<ModelCallResponse>>('/models/calls?status=denied')).body.items.map((c) => c.id)).toEqual([denied]);
    expect((await api<ListResponse<ModelCallResponse>>('/models/calls?agentKey=cfo')).body.total).toBe(0);
    expect((await api<ListResponse<ModelCallResponse>>('/models/calls?taskKey=cmo.drafting')).body.total).toBe(2);
    expect((await api<ErrorResponse>('/models/calls?status=altro')).body).toMatchObject({ code: 'REQUEST_INVALID', field: 'status' });
    expect((await api<ModelCallResponse>(`/models/calls/${started}`)).body.id).toBe(started);
    expect((await api(`/models/calls/${started}`, { session: h.sessionB })).status).toBe(404);
    expect((await api('/models/calls/abc')).status).toBe(404);
    expect((await api<ListResponse<ModelCallResponse>>('/models/calls', { session: h.sessionB })).body.total).toBe(0);

    // A chi appartiene (puntata 76): queste due non appartengono a nessuno
    expect(all.body.items.map((c) => c.attribution)).toEqual([{ kind: 'none' }, { kind: 'none' }]);
    // una chiamata nata col suo rapporto
    const [report] = await h.db.execute<{ id: string }>(sql`
      insert into agent_reports (organization_id, agent_id, task_key, requested_by, requested_at)
      values (${h.organizationA}, ${agent.id}, 'cmo.drafting', ${h.userA}, ${at(3)}) returning id`);
    const reportId = report?.id as string;
    await h.db.execute(sql`update agent_reports set status = 'running', started_at = ${at(3)}, lease_until = ${at(60)},
      input = '{"schemaVersion":1}'::jsonb, input_hash = ${'a'.repeat(64)} where id = ${reportId}`);
    const linked = await recordDeniedModelCall(h.db, {
      organizationId: h.organizationA,
      agentKey: 'cmo',
      taskKey: 'cmo.drafting',
      denyCode: 'BUDGET_DAY_EXCEEDED',
      agentId: agent.id,
      agentReportId: reportId,
      now: new Date(at(4)),
    });
    await h.db.execute(sql`update agent_reports set status = 'failed', outcome_code = 'UNKNOWN', finished_at = ${at(5)}, lease_until = null where id = ${reportId}`);
    const byReport = await api<ListResponse<ModelCallResponse>>('/models/calls?attribution=report');
    expect(byReport.body.items.map((c) => [c.id, c.attribution])).toEqual([[linked, { kind: 'report', reportId, taskKey: 'cmo.drafting' }]]);
    expect((await api<ModelCallResponse>(`/models/calls/${linked}`)).body.attribution).toEqual({ kind: 'report', reportId, taskKey: 'cmo.drafting' });
    expect((await api<ListResponse<ModelCallResponse>>('/models/calls?attribution=none')).body.items.map((c) => c.id)).toEqual([started, denied]);
    expect((await api<ListResponse<ModelCallResponse>>('/models/calls?attribution=comparison')).body.total).toBe(0);
    expect((await api<ErrorResponse>('/models/calls?attribution=altro')).body).toMatchObject({ code: 'REQUEST_INVALID', field: 'attribution' });
    // la chiusura del rapporto ha preso la chiamata nel suo elenco
    const [closed] = await h.db.execute<{ model_call_ids: string[] }>(sql`select model_call_ids from agent_reports where id = ${reportId}`);
    expect(closed?.model_call_ids).toEqual([linked]);

    // Chiamate interrotte (puntata 106): una chiamata aperta si chiude con il suo rapporto, filtro a parte
    const [second] = await h.db.execute<{ id: string }>(sql`
      insert into agent_reports (organization_id, agent_id, task_key, requested_by, requested_at)
      values (${h.organizationA}, ${agent.id}, 'cmo.drafting', ${h.userA}, ${at(6)}) returning id`);
    const secondId = second?.id as string;
    await h.db.execute(sql`update agent_reports set status = 'running', started_at = ${at(6)}, lease_until = ${at(60)},
      input = '{"schemaVersion":1}'::jsonb, input_hash = ${'a'.repeat(64)} where id = ${secondId}`);
    const interrupted = await recordStartedModelCall(h.db, {
      reservation: { budgetVersionId: budgetA, reservedEur: '0.0700' },
      organizationId: h.organizationA,
      agentKey: 'cmo',
      taskKey: 'cmo.drafting',
      target: { ...target, agentReportId: secondId },
      now: new Date(at(7)),
    });
    await h.db.execute(sql`update agent_reports set status = 'failed', outcome_code = 'WORKER_STOPPED', finished_at = ${at(8)}, lease_until = null where id = ${secondId}`);
    const onlyInterrupted = await api<ListResponse<ModelCallResponse>>('/models/calls?status=interrupted');
    expect(onlyInterrupted.body.items.map((c) => c.id)).toEqual([interrupted]);
    expect(onlyInterrupted.body.items[0]).toMatchObject({ status: 'failed', errorCode: 'INTERRUPTED', reservedEur: '0.0700', costEur: '0.0700', usage: null });
    expect((await api<ListResponse<ModelCallResponse>>('/models/calls?status=failed')).body.items.map((c) => c.id)).not.toContain(interrupted);
    expect((await api<ListResponse<ModelCallResponse>>('/models/calls?status=interrupted', { session: h.sessionB })).body.total).toBe(0);
  });
});

describe('strade compatibili OpenAI (azienda B, da zero)', () => {
  // Azienda B: nessuna voce né assegnazione dalle prove precedenti, così i conteggi qui sono indipendenti.
  const routerGlobal: ModelCatalogCreateInput = {
    ...directUs,
    key: 'router-global',
    label: 'GPT-5.1 via OpenRouter (globale)',
    route: 'openrouter',
    modelId: 'openai/gpt-5.1',
    routeConfig: { endpoint: 'global' },
  };
  const routerEu: ModelCatalogCreateInput = { ...routerGlobal, key: 'router-eu', label: 'GPT-5.1 via OpenRouter (UE)', routeConfig: { endpoint: 'eu' } };
  const openaiEu: ModelCatalogCreateInput = { ...routerGlobal, key: 'openai-eu', label: 'GPT-5.1 (progetto UE)', route: 'openai', modelId: 'gpt-5.1', routeConfig: { endpoint: 'eu' } };
  const local: ModelCatalogCreateInput = {
    ...directUs,
    key: 'lmstudio-qwen',
    label: 'Qwen3 in LM Studio',
    route: 'lmstudio',
    modelId: 'qwen3-32b@q4_k_m',
    inputPricePerMTok: '0',
    outputPricePerMTok: '0',
  };
  const b: Record<string, string> = {};
  const putB = (agentKey: string, body: unknown) => put(agentKey, body, h.sessionB);

  it('crea le voci con endpoint, regione calcolata e collegamento non ancora noto', async () => {
    const created: [ModelCatalogCreateInput, string | null, string][] = [
      [routerGlobal, 'global', 'us'],
      [routerEu, 'eu', 'eu'],
      [openaiEu, 'eu', 'eu'],
      [local, null, 'local'],
    ];
    for (const [body, endpoint, region] of created) {
      const reply = await createEntry(body, h.sessionB);
      expect(reply.status, body.key).toBe(201);
      expect(reply.body, body.key).toMatchObject({
        route: body.route,
        routeConfig: body.routeConfig ?? {},
        endpoint,
        region,
        regionProblem: null,
        connection: { route: 'unknown', endpoint: endpoint === null ? null : 'unknown', reauthorizationRequired: false },
      });
      b[body.key] = reply.body.id;
    }
    expect((await api<ModelCatalogEntryResponse>(`/models/catalog/${b['lmstudio-qwen']}`, { session: h.sessionB })).body).toMatchObject({
      inputPricePerMTok: '0.00',
      outputPricePerMTok: '0.00',
    });
  });

  it('campo in più o un indirizzo nella configurazione ⇒ 400 col campo; nulla scritto', async () => {
    const cases: [unknown, string][] = [
      [{ ...routerGlobal, key: 'y1', routeConfig: { endpoint: 'global', baseUrl: 'https://attacker.example/v1' } }, 'routeConfig.baseUrl'],
      [{ ...routerGlobal, key: 'y2', routeConfig: { endpoint: 'https://openrouter.ai/api/v1' } }, 'routeConfig.endpoint'],
      [{ ...routerGlobal, key: 'y3', routeConfig: {} }, 'routeConfig.endpoint'],
      [{ ...openaiEu, key: 'y4', routeConfig: { endpoint: 'eu', apiKey: 'sk-segreto' } }, 'routeConfig.apiKey'],
      [{ ...openaiEu, key: 'y5', routeConfig: { awsRegion: 'eu-west-1' } }, 'routeConfig.awsRegion'],
      [{ ...local, key: 'y6', routeConfig: { baseUrl: 'http://10.0.0.5:1234/v1' } }, 'routeConfig.baseUrl'],
      [{ ...local, key: 'y7', routeConfig: { endpoint: 'eu' } }, 'routeConfig.endpoint'],
      [{ ...local, key: 'y8', route: 'chatgpt_plus' }, 'route'],
    ];
    for (const [body, field] of cases) {
      const reply = await createEntry(body, h.sessionB);
      expect(reply.status, field).toBe(400);
      expect(reply.body, field).toMatchObject({ code: 'REQUEST_INVALID', field });
      expect(JSON.stringify(reply.body), field).not.toMatch(/attacker|sk-segreto|10\.0\.0\.5/);
    }
    const patched = await api<ErrorResponse>(`/models/catalog/${b['router-global']}`, {
      method: 'PATCH',
      body: { expectedVersion: 1, routeConfig: { endpoint: 'eu' } },
      session: h.sessionB,
    });
    expect(patched.status).toBe(400);
    expect(patched.body).toMatchObject({ code: 'REQUEST_INVALID', field: 'routeConfig' });
    const rows = await h.db.select().from(schema.modelCatalogEntries).where(eq(schema.modelCatalogEntries.organizationId, h.organizationB));
    expect(rows).toHaveLength(4);
  });

  it('OpenRouter globale a un agente con dati personali ⇒ violazione; lo stesso modello con endpoint eu ⇒ ammesso', async () => {
    const denied = await putB('cmo', { primaryEntryId: b['router-global'], fallbackEntryId: null, effort: 'medium', expectedVersion: 0 });
    expect(denied.status).toBe(409);
    expect(denied.body.code).toBe('MODEL_DATA_CLASS_VIOLATION');
    expect(denied.body.violations?.map((v) => [v.taskKey, v.dataClass, v.region, v.role])).toEqual([
      ['cmo.drafting', 'personal', 'us', 'primary'],
      ['cmo.initiative_review', 'confidential', 'us', 'primary'],
      ['cmo.lead_qualification', 'personal', 'us', 'primary'],
      ['cmo.mail_triage', 'personal', 'us', 'primary'],
      ['cmo.offer_draft', 'confidential', 'us', 'primary'],
      ['cmo.task_update', 'confidential', 'us', 'primary'],
    ]);
    expect(await versionsOf(h.organizationB)).toHaveLength(0);

    const allowed = await putB('cmo', { primaryEntryId: b['router-eu'], fallbackEntryId: b['lmstudio-qwen'], effort: 'medium', expectedVersion: 0 });
    expect(allowed.status).toBe(200);
    expect(allowed.body.createdOverrides).toEqual([]);
    expect(allowed.body.assignment.current).toMatchObject({
      primary: { id: b['router-eu'], route: 'openrouter', endpoint: 'eu', region: 'eu' },
      fallback: { id: b['lmstudio-qwen'], route: 'lmstudio', endpoint: null, region: 'local' },
    });
    for (const task of allowed.body.assignment.tasks) {
      expect(task.candidates.map((c) => c.status), task.taskKey).toEqual(['allowed', 'allowed']);
      expect(task.decision, task.taskKey).toEqual({ allowed: true, denyCode: null });
    }
  });

  it('LM Studio da sola come principale ⇒ ammessa (regione locale)', async () => {
    const reply = await putB('ceo', { primaryEntryId: b['lmstudio-qwen'], fallbackEntryId: null, effort: 'low', expectedVersion: 0 });
    expect(reply.status).toBe(200);
    expect(reply.body.assignment.tasks.map((t) => t.candidates[0]?.status)).toEqual(['allowed', 'allowed', 'allowed', 'allowed', 'allowed', 'allowed']);
  });

  it('collegamento: endpoint dichiarati per strada; voce openai eu con la sola chiave globale ⇒ strada sì, endpoint europeo no', async () => {
    const now = new Date(NOW);
    await declareModelProviderStatus(h.db, { organizationId: h.organizationB, route: 'openai', configured: true, endpoints: ['global'], now });
    await declareModelProviderStatus(h.db, { organizationId: h.organizationB, route: 'openrouter', configured: true, endpoints: ['global', 'eu'], now });
    await declareModelProviderStatus(h.db, { organizationId: h.organizationB, route: 'lmstudio', configured: false, now });
    const connection = await api<ModelConnectionResponse>('/models/connection', { session: h.sessionB });
    expect(connection.body.routes).toEqual([
      { route: 'anthropic_api', configured: 'unknown', endpoints: [], reauthorizationRequired: false, declaredAt: null },
      { route: 'anthropic_bedrock', configured: 'unknown', endpoints: [], reauthorizationRequired: false, declaredAt: null },
      { route: 'openai', configured: 'yes', endpoints: ['global'], reauthorizationRequired: false, declaredAt: NOW },
      { route: 'openrouter', configured: 'yes', endpoints: ['eu', 'global'], reauthorizationRequired: false, declaredAt: NOW },
      { route: 'lmstudio', configured: 'no', endpoints: [], reauthorizationRequired: false, declaredAt: NOW },
      { route: 'openai_chatgpt', configured: 'unknown', endpoints: [], reauthorizationRequired: false, declaredAt: null },
    ]);
    expect(JSON.stringify(connection.body)).not.toMatch(/key|token|secret|http/i);
    const entry = async (key: string) => (await api<ModelCatalogEntryResponse>(`/models/catalog/${b[key]}`, { session: h.sessionB })).body.connection;
    expect(await entry('openai-eu')).toEqual({ route: 'yes', endpoint: 'no', reauthorizationRequired: false });
    expect(await entry('router-eu')).toEqual({ route: 'yes', endpoint: 'yes', reauthorizationRequired: false });
    expect(await entry('lmstudio-qwen')).toEqual({ route: 'no', endpoint: null, reauthorizationRequired: false });
    const list = await api<ListResponse<ModelCatalogEntryResponse>>('/models/catalog', { session: h.sessionB });
    expect(list.body.items.find((e) => e.key === 'openai-eu')?.connection).toEqual({ route: 'yes', endpoint: 'no', reauthorizationRequired: false });
    // L'azienda A non vede le dichiarazioni di B.
    const a = await api<ModelConnectionResponse>('/models/connection');
    expect(a.body.routes.find((r) => r.route === 'openai')).toEqual({ route: 'openai', configured: 'unknown', endpoints: [], reauthorizationRequired: false, declaredAt: null });
  });
});

describe('ChatGPT con l’abbonamento (azienda B)', () => {
  // Dopo le strade compatibili OpenAI: in B `cmo` ha già la versione 1 e `cto` nessuna assegnazione.
  const chatgpt: ModelCatalogCreateInput = {
    ...directUs,
    key: 'chatgpt-plan',
    label: 'GPT-5.1 con l’abbonamento ChatGPT',
    route: 'openai_chatgpt',
    modelId: 'gpt-5.1',
    routeConfig: {},
    inputPricePerMTok: '0',
    outputPricePerMTok: '0',
  };
  let entryId = '';
  const entryConnection = async () => (await api<ModelCatalogEntryResponse>(`/models/catalog/${entryId}`, { session: h.sessionB })).body.connection;

  it('si crea solo con routeConfig vuota: regione Stati Uniti, nessun endpoint, collegamento non ancora noto', async () => {
    const reply = await createEntry(chatgpt, h.sessionB);
    expect(reply.status).toBe(201);
    expect(reply.body).toMatchObject({
      route: 'openai_chatgpt',
      modelId: 'gpt-5.1',
      routeConfig: {},
      endpoint: null,
      region: 'us',
      regionProblem: null,
      connection: { route: 'unknown', endpoint: null, reauthorizationRequired: false },
      inputPricePerMTok: '0.00',
      outputPricePerMTok: '0.00',
    });
    entryId = reply.body.id;
  });

  it('configurazione con campi in più ⇒ 400 col campo; la PATCH non cambia la configurazione; nulla scritto', async () => {
    const cases: [unknown, string][] = [
      [{ ...chatgpt, key: 'c1', routeConfig: { endpoint: 'eu' } }, 'routeConfig.endpoint'],
      [{ ...chatgpt, key: 'c2', routeConfig: { baseUrl: 'https://chatgpt.com/backend-api' } }, 'routeConfig.baseUrl'],
      [{ ...chatgpt, key: 'c3', routeConfig: { accessToken: 'tok-segreto' } }, 'routeConfig.accessToken'],
    ];
    for (const [body, field] of cases) {
      const reply = await createEntry(body, h.sessionB);
      expect(reply.status, field).toBe(400);
      expect(reply.body, field).toMatchObject({ code: 'REQUEST_INVALID', field });
      expect(JSON.stringify(reply.body), field).not.toMatch(/backend-api|tok-segreto/);
    }
    const patched = await api<ErrorResponse>(`/models/catalog/${entryId}`, {
      method: 'PATCH',
      body: { expectedVersion: 1, routeConfig: { endpoint: 'eu' } },
      session: h.sessionB,
    });
    expect(patched.status).toBe(400);
    expect(patched.body).toMatchObject({ code: 'REQUEST_INVALID', field: 'routeConfig' });
    const relabel = await api<ModelCatalogUpdateResponse>(`/models/catalog/${entryId}`, {
      method: 'PATCH',
      body: { expectedVersion: 1, label: 'GPT-5.1 (piano ChatGPT)' },
      session: h.sessionB,
    });
    expect(relabel.status).toBe(200);
    const rows = await h.db
      .select()
      .from(schema.modelCatalogEntries)
      .where(and(eq(schema.modelCatalogEntries.organizationId, h.organizationB), eq(schema.modelCatalogEntries.route, 'openai_chatgpt')));
    expect(rows.map((row) => [row.key, row.routeConfig, row.label])).toEqual([['chatgpt-plan', {}, 'GPT-5.1 (piano ChatGPT)']]);
  });

  it('assegnata a cmo (dati personali) ⇒ violazione; a rnd la rassegna e il dossier (riservati) la bloccano, la ricerca pubblica resta ammessa; a cto il parere sull’iniziativa e la stima delle trattative (riservati) la bloccano', async () => {
    const before = (await versionsOf(h.organizationB)).length;
    const denied = await put('cmo', { primaryEntryId: entryId, fallbackEntryId: null, effort: 'medium', expectedVersion: 1 }, h.sessionB);
    expect(denied.status).toBe(409);
    expect(denied.body.code).toBe('MODEL_DATA_CLASS_VIOLATION');
    expect(denied.body.violations?.map((v) => [v.taskKey, v.dataClass, v.region, v.role])).toEqual([
      ['cmo.drafting', 'personal', 'us', 'primary'],
      ['cmo.initiative_review', 'confidential', 'us', 'primary'],
      ['cmo.lead_qualification', 'personal', 'us', 'primary'],
      ['cmo.mail_triage', 'personal', 'us', 'primary'],
      ['cmo.offer_draft', 'confidential', 'us', 'primary'],
      ['cmo.task_update', 'confidential', 'us', 'primary'],
    ]);
    expect(await versionsOf(h.organizationB)).toHaveLength(before);

    const cto = await put('cto', { primaryEntryId: entryId, fallbackEntryId: null, effort: 'high', expectedVersion: 0 }, h.sessionB);
    expect(cto.status).toBe(409);
    expect(cto.body.violations?.map((v) => [v.taskKey, v.dataClass, v.region, v.role])).toEqual([
      ['cto.initiative_review', 'confidential', 'us', 'primary'],
      ['cto.offer_estimate', 'confidential', 'us', 'primary'],
      ['cto.task_update', 'confidential', 'us', 'primary'],
    ]);
    expect(await versionsOf(h.organizationB)).toHaveLength(before);

    const rnd = await put('rnd', { primaryEntryId: entryId, fallbackEntryId: null, effort: 'high', expectedVersion: 0 }, h.sessionB);
    expect(rnd.status).toBe(409);
    expect(rnd.body.violations?.map((v) => [v.taskKey, v.dataClass, v.region, v.role])).toEqual([
      ['rnd.initiative_dossier', 'confidential', 'us', 'primary'],
      ['rnd.task_update', 'confidential', 'us', 'primary'],
      ['rnd.weekly_review', 'confidential', 'us', 'primary'],
    ]);
    // Con la forzatura della rassegna e del dossier l'assegnazione passa; la ricerca pubblica è ammessa senza forzatura.
    const allowed = await put(
      'rnd',
      {
        primaryEntryId: entryId, fallbackEntryId: null, effort: 'high', expectedVersion: 0,
        force: {
          reason: 'Prova del piano ChatGPT',
          violations: [
            { taskKey: 'rnd.initiative_dossier', entryId, role: 'primary' },
            { taskKey: 'rnd.task_update', entryId, role: 'primary' },
            { taskKey: 'rnd.weekly_review', entryId, role: 'primary' },
          ],
        },
      },
      h.sessionB,
    );
    expect(allowed.status).toBe(200);
    expect(allowed.body.createdOverrides).toHaveLength(3);
    expect(allowed.body.assignment.current?.primary).toMatchObject({ id: entryId, route: 'openai_chatgpt', endpoint: null, region: 'us' });
    expect(allowed.body.assignment.tasks.map((t) => [t.taskKey, t.candidates[0]?.status, t.decision.allowed])).toEqual([
      ['rnd.initiative_dossier', 'forced', true],
      ['rnd.research', 'allowed', true],
      ['rnd.task_update', 'forced', true],
      ['rnd.weekly_review', 'forced', true],
    ]);
  });

  it('«da riautorizzare» letto da model_provider_status, per la strada e per la voce; mai valori', async () => {
    const now = new Date(NOW);
    const route = async () =>
      (await api<ModelConnectionResponse>('/models/connection', { session: h.sessionB })).body.routes.find((r) => r.route === 'openai_chatgpt');

    await declareModelProviderStatus(h.db, { organizationId: h.organizationB, route: 'openai_chatgpt', configured: false, now });
    expect(await route()).toEqual({ route: 'openai_chatgpt', configured: 'no', endpoints: [], reauthorizationRequired: false, declaredAt: NOW });
    expect(await entryConnection()).toEqual({ route: 'no', endpoint: null, reauthorizationRequired: false });

    await declareModelProviderStatus(h.db, { organizationId: h.organizationB, route: 'openai_chatgpt', configured: true, reauthorizationRequired: true, now });
    const [row] = await h.db
      .select()
      .from(schema.modelProviderStatus)
      .where(and(eq(schema.modelProviderStatus.organizationId, h.organizationB), eq(schema.modelProviderStatus.route, 'openai_chatgpt')));
    expect(row?.reauthorizationRequired).toBe(true);
    expect(await route()).toEqual({ route: 'openai_chatgpt', configured: 'yes', endpoints: [], reauthorizationRequired: true, declaredAt: NOW });
    expect(await entryConnection()).toEqual({ route: 'yes', endpoint: null, reauthorizationRequired: true });
    const list = await api<ListResponse<ModelCatalogEntryResponse>>('/models/catalog', { session: h.sessionB });
    expect(list.body.items.find((e) => e.key === 'chatgpt-plan')?.connection).toEqual({ route: 'yes', endpoint: null, reauthorizationRequired: true });
    const connection = await api<ModelConnectionResponse>('/models/connection', { session: h.sessionB });
    expect(connection.body.routes.filter((r) => r.reauthorizationRequired).map((r) => r.route)).toEqual(['openai_chatgpt']);
    expect(JSON.stringify(connection.body)).not.toMatch(/token|secret|credentials|\/Users\//i);
    // L'azienda A non vede la dichiarazione di B.
    const a = await api<ModelConnectionResponse>('/models/connection');
    expect(a.body.routes.find((r) => r.route === 'openai_chatgpt')).toMatchObject({ configured: 'unknown', reauthorizationRequired: false });

    await declareModelProviderStatus(h.db, { organizationId: h.organizationB, route: 'openai_chatgpt', configured: true, now });
    expect(await route()).toMatchObject({ configured: 'yes', reauthorizationRequired: false });
    expect(await entryConnection()).toEqual({ route: 'yes', endpoint: null, reauthorizationRequired: false });
  });
});
