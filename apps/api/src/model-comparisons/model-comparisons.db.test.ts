import type {
  ErrorResponse,
  ListResponse,
  ModelCatalogCreateInput,
  ModelCatalogEntryResponse,
  ModelComparisonBlockedResponse,
  ModelComparisonCasesResponse,
  ModelComparisonListItem,
  ModelComparisonPreviewResponse,
  ModelCallResponse,
  ModelComparisonResponse,
} from '@iconweave/contracts';
import { BENCHMARK_CASE_KEYS, MODEL_COMPARISON_QUEUE } from '@iconweave/contracts';
import {
  and,
  claimNextComparisonItem,
  declareModelProviderStatus,
  eq,
  finishComparisonItem,
  insertModelBudgetVersion,
  type ModelComparisonSend,
  recordDeniedModelCall,
  reserveModelCall,
  schema,
  sql,
} from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, missingId, NOW, startHarness } from '../testing/crm-harness.js';

// Confronto tra modelli via HTTP, su PostgreSQL reale: casi, anteprima del costo con i blocchi, creazione con il lavoro
// accodato nella stessa transazione (costo cambiato 409, tetto sotto il massimo 422, blocchi 422), dettaglio cieco
// (nessuna voce per etichetta, nessuna chiamata né istante prima della scoperta), voto con compare-and-set, scoperta
// anticipata solo con conferma, annullamento, isolamento tra aziende. Nessun modello si chiama: le righe le chiude la
// prova con le funzioni del worker.

let h: Harness;
let api: Api;
type Reply<T> = T & ErrorResponse;

const entry = (key: string): ModelCatalogCreateInput => ({
  key,
  label: `Modello ${key}`,
  route: 'anthropic_bedrock',
  modelId: `eu.anthropic.${key}`,
  routeConfig: { awsRegion: 'eu-central-1' },
  retention: 'zero',
  dpa: true,
  inputPricePerMTok: '3',
  outputPricePerMTok: '15',
  priceCurrency: 'USD',
  pricesAsOf: '2026-11-17',
  capabilities: { structuredOutput: true, maxContextTokens: 200000 },
});

const ids: string[] = [];
const noSend: ModelComparisonSend = async () => undefined;

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
  for (const key of ['alfa', 'beta', 'gamma']) {
    const created = await api<Reply<ModelCatalogEntryResponse>>('/models/catalog', { method: 'POST', body: entry(key) });
    expect(created.status).toBe(201);
    ids.push(created.body.id);
  }
});

afterAll(async () => {
  await h?.close();
});

const preview = (body: unknown, session?: string) =>
  api<Reply<ModelComparisonPreviewResponse>>('/models/comparisons/preview', { method: 'POST', body, ...(session ? { session } : {}) });
const create = (body: unknown, session?: string) =>
  api<Reply<ModelComparisonResponse> & Partial<ModelComparisonBlockedResponse>>('/models/comparisons', {
    method: 'POST',
    body,
    ...(session ? { session } : {}),
  });
const detail = (id: string, session?: string) => api<Reply<ModelComparisonResponse>>(`/models/comparisons/${id}`, session ? { session } : {});

describe('sessione', () => {
  it.each([
    ['GET', '/models/comparisons'],
    ['GET', '/models/comparisons/cases'],
    ['POST', '/models/comparisons/preview'],
    ['POST', '/models/comparisons'],
    ['GET', `/models/comparisons/${missingId()}`],
    ['POST', `/models/comparisons/${missingId()}/reveal`],
  ])('%s %s senza sessione ⇒ 401', async (method, path) => {
    expect((await api(path, { method, session: null, ...(method === 'POST' ? { body: {} } : {}) })).status).toBe(401);
  });
});

describe('casi', () => {
  it('cinque casi con istruzioni e dati esatti, il sesto non disponibile, tetto proposto, impronta della raccolta', async () => {
    const reply = await api<ModelComparisonCasesResponse>('/models/comparisons/cases');
    expect(reply.status).toBe(200);
    expect(reply.body.cases.map((c) => c.key)).toEqual([...BENCHMARK_CASE_KEYS]);
    expect(reply.body.unavailable).toHaveLength(1);
    expect(reply.body).toMatchObject({ dataClass: 'public', minEntries: 2, maxEntries: 4, proposedCapEur: '100.00' });
    expect(reply.body.suiteHash).toMatch(/^[0-9a-f]{64}$/);
    expect(reply.body.cases[0]?.instructions.startsWith(reply.body.preamble)).toBe(true);
  });
});

describe('anteprima e blocchi', () => {
  it('senza tetto di spesa e senza strada dichiarata: blocchi generali e per voce, nessun costo in dollari', async () => {
    const reply = await preview({ entryIds: [ids[0], ids[1]], caseKeys: ['mail_triage'] });
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({ blockers: ['BUDGET_NOT_SET'], canStart: false, calls: 4, maxCostEur: null });
    expect(reply.body.entries.every((e) => e.blockers.includes('PROVIDER_NOT_CONFIGURED'))).toBe(true);
    const refused = await create({ entryIds: [ids[0], ids[1]], caseKeys: ['mail_triage'], capEur: '100', expectedMaxCostEur: '0.0000' });
    expect(refused.status).toBe(422);
    expect(refused.body).toMatchObject({ code: 'MODEL_COMPARISON_BLOCKED', blockers: ['BUDGET_NOT_SET'] });
    expect(refused.body.entryBlockers).toHaveLength(2);
  });

  it('voce di un\'altra azienda o richiesta non valida', async () => {
    expect((await preview({ entryIds: [ids[0], ids[1]], caseKeys: ['mail_triage'] }, h.sessionB)).body).toMatchObject({
      code: 'REFERENCE_INVALID',
      field: 'entryIds.0',
    });
    expect((await preview({ entryIds: [ids[0]], caseKeys: ['mail_triage'] })).status).toBe(400);
    expect((await preview({ entryIds: [ids[0], ids[0]], caseKeys: ['mail_triage'] })).status).toBe(400);
    expect((await preview({ entryIds: [ids[0], ids[1]], caseKeys: ['issue_con_test'] })).status).toBe(400);
  });

  it('con tetto e strada: costo massimo per voce e in tutto, nessun blocco', async () => {
    await insertModelBudgetVersion(h.db, {
      organizationId: h.organizationA,
      userId: h.userA,
      version: 1,
      monthlyLimitEur: '1000.00',
      dailyLimitEur: '500.00',
      perCallLimitEur: '5.00',
      usdEurRate: '0.92',
      alertThresholds: [50, 80],
      reason: 'Tetto delle prove',
      now: new Date(NOW),
    });
    await declareModelProviderStatus(h.db, { organizationId: h.organizationA, route: 'anthropic_bedrock', configured: true, now: new Date(NOW) });
    const reply = await preview({ entryIds: [ids[0], ids[1]], caseKeys: ['mail_triage', 'lead_qualification'] });
    expect(reply.body).toMatchObject({ blockers: [], warnings: [], canStart: true, calls: 8 });
    const [a, b] = reply.body.entries;
    expect(a?.maxCostEur).toMatch(/^\d+\.\d{4}$/);
    expect(a?.maxCostEur).toBe(b?.maxCostEur);
    const sum = (Number(a?.maxCostEur) + Number(b?.maxCostEur)).toFixed(4);
    expect(reply.body.maxCostEur).toBe(sum);
  });
});

let comparisonId = '';

describe('creazione', () => {
  it('costo cambiato ⇒ 409; tetto sotto il massimo senza conferma ⇒ 422; nessuna riga scritta', async () => {
    const changed = await create({ entryIds: [ids[0], ids[1]], caseKeys: ['mail_triage'], capEur: '100', expectedMaxCostEur: '9999.0000' });
    expect(changed.status).toBe(409);
    expect(changed.body).toMatchObject({ code: 'MODEL_COMPARISON_COST_CHANGED', field: 'expectedMaxCostEur' });
    const max = (await preview({ entryIds: [ids[0], ids[1]], caseKeys: ['mail_triage'] })).body.maxCostEur as string;
    const low = await create({ entryIds: [ids[0], ids[1]], caseKeys: ['mail_triage'], capEur: '0.01', expectedMaxCostEur: max });
    expect(low.status).toBe(422);
    expect(low.body).toMatchObject({ code: 'MODEL_COMPARISON_CAP_BELOW_MAX', field: 'capEur' });
    const rows = await h.db.execute(sql`select 1 from model_comparisons`);
    expect(rows.length).toBe(0);
  });

  it('202: confronto in coda, lavoro accodato, etichette cieche, nessuna voce per etichetta, audit senza etichette', async () => {
    const max = (await preview({ entryIds: [ids[0], ids[1]], caseKeys: ['mail_triage'] })).body.maxCostEur as string;
    const reply = await create({ entryIds: [ids[0], ids[1]], caseKeys: ['mail_triage'], capEur: '100', expectedMaxCostEur: max });
    expect(reply.status).toBe(202);
    comparisonId = reply.body.id;
    expect(reply.body).toMatchObject({ status: 'queued', revealed: false, maxCostEur: max, capEur: '100.00', dataClass: 'public' });
    expect(reply.body.labels.map((l) => [l.label, l.entry, l.maxCostEur])).toEqual([
      ['A', null, null],
      ['B', null, null],
    ]);
    expect(reply.body.candidates.map((c) => c.key)).toEqual(['alfa', 'beta']);
    expect(reply.body.items).toHaveLength(4);
    expect(reply.body.items.every((item) => item.call === null && item.startedAt === null)).toBe(true);
    expect(JSON.stringify(reply.body.items)).not.toContain(ids[0]);
    expect(reply.body.summary.every((s) => s.usage === null)).toBe(true);
    const jobs = await h.db.execute<{ data: Record<string, unknown> }>(sql`select data from pgboss.job where name = ${MODEL_COMPARISON_QUEUE}`);
    expect(jobs.map((j) => j.data)).toEqual([{ organizationId: h.organizationA, comparisonId }]);
    const audit = await h.db
      .select()
      .from(schema.auditEvents)
      .where(and(eq(schema.auditEvents.organizationId, h.organizationA), eq(schema.auditEvents.kind, 'model_comparison_created')));
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit[0])).not.toMatch(/"label"/);
  });

  it('elenco a pagine; altra azienda ⇒ elenco vuoto e 404', async () => {
    const list = await api<ListResponse<ModelComparisonListItem>>('/models/comparisons?limit=1');
    expect(list.body).toMatchObject({ total: 1, limit: 1, offset: 0 });
    expect(list.body.items[0]).toMatchObject({ id: comparisonId, status: 'queued', revealed: false });
    expect((await api<ListResponse<ModelComparisonListItem>>('/models/comparisons', { session: h.sessionB })).body.total).toBe(0);
    expect((await detail(comparisonId, h.sessionB)).status).toBe(404);
    expect((await detail('non-un-id')).status).toBe(404);
    expect((await api('/models/comparisons?limit=1001')).status).toBe(400);
  });
});

describe('voti, scoperta e annullamento', () => {
  it('voto solo sulle risposte complete, tutti i criteri, compare-and-set sulla versione', async () => {
    const claim = await claimNextComparisonItem(h.db, { organizationId: h.organizationA, comparisonId, now: new Date(NOW) });
    if (claim.status !== 'claimed') throw new Error('nessuna riga');
    const itemId = claim.claimed.item.id;
    // Costi attribuiti (puntata 76): una chiamata della riga si legge «attribuita a un confronto» nel registro.
    const callId = await recordDeniedModelCall(h.db, {
      organizationId: h.organizationA,
      agentKey: 'benchmark',
      taskKey: `benchmark.${claim.claimed.item.caseKey}`,
      denyCode: 'COMPARISON_CAP_REACHED',
      comparisonItemId: itemId,
      now: new Date(NOW),
    });
    const attributed = await api<ListResponse<ModelCallResponse>>('/models/calls?attribution=comparison');
    expect(attributed.body.items.map((item) => [item.id, item.attribution])).toEqual([[callId, { kind: 'comparison', comparisonId, itemId }]]);
    expect((await api<ModelCallResponse>(`/models/calls/${callId}`)).body.attribution).toEqual({ kind: 'comparison', comparisonId, itemId });
    expect((await api<ListResponse<ModelCallResponse>>('/models/calls?attribution=none')).body.items.map((item) => item.id)).not.toContain(callId);
    const output = { label: 'richiesta_offerta', confidence: 'alta', reason: 'Chiede un preventivo.' };
    await finishComparisonItem(h.db, noSend, { organizationId: h.organizationA, itemId, now: new Date(NOW), outcome: { status: 'completed', output } });

    const shown = (await detail(comparisonId)).body;
    const done = shown.items.find((item) => item.id === itemId);
    expect(done).toMatchObject({ status: 'completed', output, votable: true, vote: null, voteVersion: 0, call: null, startedAt: null });
    const pending = shown.items.find((item) => item.status === 'pending');

    const path = (id: string) => `/models/comparisons/${comparisonId}/items/${id}/vote`;
    const scores = { motivazione: 4, prudenza: 5 };
    expect((await api(path(pending?.id as string), { method: 'PUT', body: { scores, expectedVersion: 0 } })).body).toMatchObject({
      code: 'MODEL_COMPARISON_NOT_VOTABLE',
    });
    expect((await api(path(itemId), { method: 'PUT', body: { scores: { motivazione: 4 }, expectedVersion: 0 } })).body).toMatchObject({
      code: 'MODEL_COMPARISON_VOTE_INVALID',
      field: 'scores.prudenza',
    });
    expect((await api(path(itemId), { method: 'PUT', body: { scores: { ...scores, tono: 3 }, expectedVersion: 0 } })).body).toMatchObject({
      field: 'scores.tono',
    });
    expect((await api(path(itemId), { method: 'PUT', body: { scores: { motivazione: 6, prudenza: 5 }, expectedVersion: 0 } })).status).toBe(400);
    const voted = await api<Reply<ModelComparisonResponse>>(path(itemId), { method: 'PUT', body: { scores, note: 'Bene', expectedVersion: 0 } });
    expect(voted.status).toBe(200);
    expect(voted.body.items.find((item) => item.id === itemId)?.vote).toMatchObject({ scores, note: 'Bene', version: 1, afterReveal: false });
    const stale = await api(path(itemId), { method: 'PUT', body: { scores, expectedVersion: 0 } });
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({ code: 'MODEL_COMPARISON_VOTE_VERSION_CONFLICT', field: 'expectedVersion' });
    expect((await api(path(itemId), { method: 'PUT', body: { scores, expectedVersion: 0 }, session: h.sessionB })).status).toBe(404);
  });

  it('annullamento delle righe non partite; un secondo annullamento ⇒ 409', async () => {
    const cancelled = await api<Reply<ModelComparisonResponse>>(`/models/comparisons/${comparisonId}/cancel`, { method: 'POST', body: {} });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body).toMatchObject({ status: 'cancelled', cancellable: false });
    expect(cancelled.body.counts).toMatchObject({ completed: 1, cancelled: 3, pending: 0 });
    expect((await api(`/models/comparisons/${comparisonId}/cancel`, { method: 'POST', body: {} })).body).toMatchObject({
      code: 'MODEL_COMPARISON_NOT_CANCELLABLE',
    });
  });

  it('scoperta: senza conferma solo quando è tutto votato; poi i nomi, una volta sola', async () => {
    // Tutto votato (l'unica risposta completa) e confronto chiuso: la scoperta non è anticipata.
    const before = (await detail(comparisonId)).body;
    expect(before).toMatchObject({ revealable: true, revealNeedsConfirmation: false });
    const reply = await api<Reply<ModelComparisonResponse>>(`/models/comparisons/${comparisonId}/reveal`, { method: 'POST', body: {} });
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({ revealed: true, revealedEarly: false, revealable: false });
    expect(reply.body.labels.map((l) => l.entry?.key).sort()).toEqual(['alfa', 'beta']);
    expect(reply.body.labels.every((l) => l.maxCostEur !== null)).toBe(true);
    expect(reply.body.items.find((item) => item.status === 'completed')?.startedAt).not.toBeNull();
    expect((await api(`/models/comparisons/${comparisonId}/reveal`, { method: 'POST', body: {} })).body).toMatchObject({
      code: 'MODEL_COMPARISON_ALREADY_REVEALED',
    });
  });

  it('scoperta anticipata: 422 senza conferma, con conferma resta scritta', async () => {
    const max = (await preview({ entryIds: [ids[1], ids[2]], caseKeys: ['mail_triage'] })).body.maxCostEur as string;
    const created = await create({ entryIds: [ids[1], ids[2]], caseKeys: ['mail_triage'], capEur: '100', expectedMaxCostEur: max });
    expect(created.status).toBe(202);
    expect(created.body).toMatchObject({ revealNeedsConfirmation: true });
    const path = `/models/comparisons/${created.body.id}/reveal`;
    const refused = await api(path, { method: 'POST', body: {} });
    expect(refused.status).toBe(422);
    expect(refused.body).toMatchObject({ code: 'MODEL_COMPARISON_REVEAL_NOT_CONFIRMED', field: 'confirmEarly' });
    const early = await api<Reply<ModelComparisonResponse>>(path, { method: 'POST', body: { confirmEarly: true } });
    expect(early.body).toMatchObject({ revealed: true, revealedEarly: true });
    const audit = await h.db
      .select()
      .from(schema.auditEvents)
      .where(and(eq(schema.auditEvents.organizationId, h.organizationA), eq(schema.auditEvents.kind, 'model_comparison_revealed')));
    expect(audit).toHaveLength(2);
  });
});

describe('chiamata interrotta (puntata 110)', () => {
  it('alla cieca solo «interrotta», nessun costo né istante; dopo la scoperta l’addebito e il riepilogo che la conta', async () => {
    const max = (await preview({ entryIds: [ids[0], ids[2]], caseKeys: ['mail_triage'] })).body.maxCostEur as string;
    const created = await create({ entryIds: [ids[0], ids[2]], caseKeys: ['mail_triage'], capEur: '100', expectedMaxCostEur: max });
    expect(created.status).toBe(202);
    const id = created.body.id;
    const claim = await claimNextComparisonItem(h.db, { organizationId: h.organizationA, comparisonId: id, now: new Date(NOW) });
    if (claim.status !== 'claimed') throw new Error('nessuna riga');
    const itemId = claim.claimed.item.id;
    const [entryRow] = await h.db.execute<{ entry_id: string; model_id: string }>(sql`
      select e.entry_id, c.model_id from model_comparison_items i
      join model_comparison_entries e on e.organization_id = i.organization_id and e.id = i.comparison_entry_id
      join model_catalog_entries c on c.organization_id = e.organization_id and c.id = e.entry_id
      where i.id = ${itemId}`);
    const reserved = await reserveModelCall(h.db, {
      organizationId: h.organizationA,
      agentKey: 'benchmark',
      taskKey: `benchmark.${claim.claimed.item.caseKey}`,
      target: {
        agentId: null,
        assignmentId: null,
        dataClass: 'public',
        entryId: entryRow?.entry_id as string,
        route: 'anthropic_bedrock',
        modelId: entryRow?.model_id as string,
        region: 'eu',
        overrideId: null,
        attempt: 1,
        comparisonItemId: itemId,
      },
      now: new Date(NOW),
      cost: () => ({ ok: true, reservationEur: 600n, inputTokens: 10, outputTokens: 10 }),
      comparison: { comparisonId: id, capEur: 1_000_000n },
    });
    if (reserved.status !== 'reserved') throw new Error('chiamata non prenotata');
    // Il worker si ferma a metà chiamata: la riga si chiude e, nella stessa transazione, la chiamata come interrotta.
    await finishComparisonItem(h.db, noSend, {
      organizationId: h.organizationA,
      itemId,
      now: new Date(NOW),
      outcome: { status: 'failed', outcomeCode: 'WORKER_STOPPED' },
    });
    const [call] = await h.db.execute<{ status: string; error_code: string | null; cost_eur: string | null }>(
      sql`select status, error_code, cost_eur::text from model_calls where comparison_item_id = ${itemId}`,
    );
    expect(call).toMatchObject({ status: 'failed', error_code: 'INTERRUPTED', cost_eur: '0.0600' });

    const blind = (await detail(id)).body;
    const blindItem = blind.items.find((item) => item.id === itemId);
    expect(blindItem).toMatchObject({ status: 'failed', outcomeCode: 'WORKER_STOPPED', callInterrupted: true, call: null, startedAt: null, finishedAt: null });
    expect(blind.items.filter((item) => item.id !== itemId).every((item) => item.callInterrupted === false)).toBe(true);
    expect(blind.summary.every((row) => row.usage === null)).toBe(true);
    expect(blind.labels.every((label) => label.entry === null && label.maxCostEur === null)).toBe(true);
    // nessun dato della chiamata prima della scoperta: né l'identificativo, né l'importo, né il codice d'errore
    const blindText = JSON.stringify(blind.items);
    expect(blindText).not.toContain(reserved.callId);
    expect(blindText).not.toContain('0.0600');
    expect(blindText).not.toContain('INTERRUPTED');
    expect(Object.keys(blindItem ?? {}).sort()).toEqual(
      ['call', 'callInterrupted', 'caseKey', 'checks', 'finishedAt', 'id', 'inputKey', 'label', 'outcomeCode', 'output', 'startedAt', 'status', 'votable', 'vote', 'voteVersion'].sort(),
    );

    const revealed = await api<Reply<ModelComparisonResponse>>(`/models/comparisons/${id}/reveal`, { method: 'POST', body: { confirmEarly: true } });
    expect(revealed.status).toBe(200);
    const shown = revealed.body.items.find((item) => item.id === itemId);
    expect(shown).toMatchObject({ callInterrupted: true, call: { id: reserved.callId, status: 'failed', errorCode: 'INTERRUPTED', reservedEur: '0.0600', costEur: '0.0600' } });
    const label = revealed.body.summary.find((row) => row.label === shown?.label);
    expect(label?.usage).toMatchObject({ calls: 1, costEur: '0.0600', interruptedCalls: 1, interruptedEur: '0.0600' });
    const other = revealed.body.summary.find((row) => row.label !== shown?.label);
    expect(other?.usage).toMatchObject({ calls: 0, costEur: '0.0000', interruptedCalls: 0, interruptedEur: '0.0000' });
  });
});
