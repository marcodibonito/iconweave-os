import { type OfferDraftReportOutput, offerDraftOutputSchema } from '@iconweave/contracts';
import { canonicalJson, payloadHash } from '@iconweave/core';
import {
  and,
  createDatabase,
  type Database,
  eq,
  insertModelBudgetVersion,
  readOfferDraftFacts,
  requestAgentReport,
  schema,
  seedOwner,
} from '@iconweave/database';
import { createTestDatabase, type TestDatabase } from '@iconweave/database/testing';
import { ModelGateway } from '@iconweave/integrations';
import { FakeLLMProvider } from '@iconweave/integrations/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { OFFER_DRAFT_INSTRUCTIONS, OFFER_DRAFT_MAX_TOKENS } from './offer-draft.js';
import { AgentReportRunner } from './runner.js';

// Bozza d'offerta del CMO su PostgreSQL reale con un modello simulato (`FakeLLMProvider`, nessuna chiamata vera): dati
// minimi della trattativa e listino attivo, controlli deterministici salvati con il rapporto, trattativa e versioni mai
// cambiate dal CMO; trattativa chiusa, listino vuoto o sparito ⇒ negata senza chiamare il modello. Dati riservati: il
// modello è locale (LM Studio simulato).

let testDb: TestDatabase;
let connection: ReturnType<typeof createDatabase>;
let db: Database;
const A = { org: '', user: '' };
let current = new Date('2026-11-19T09:00:00.000Z');
const clock = { now: () => current };
const provider = new FakeLLMProvider('lmstudio');
const logs: string[] = [];
const logger = { log: (m: string) => void logs.push(m), warn: (m: string) => void logs.push(m) };
let runner: AgentReportRunner;
let entryId = '';

const CLIENT_EMAIL = 'acquisti@zefiro-logistica.it';
const OUTPUT: OfferDraftReportOutput = {
  subject: 'Proposta per il gestionale delle consegne',
  body: 'Buongiorno,\n\nle proponiamo lo sviluppo del gestionale e l’assistenza per un anno.\n\n{{voci}}\n\nCordiali saluti,\nIl team commerciale',
  items: [
    { code: 'SVIL-GEST', quantity: 1, note: 'Sviluppo del gestionale' },
    { code: 'ASSIST-MESE', quantity: 12, note: null },
  ],
  openQuestions: ['Quanti magazzini vanno collegati?'],
  assumptions: ['Assistenza per un anno.'],
};

async function catalogItem(code: string, fields: Partial<typeof schema.serviceCatalogItems.$inferInsert> = {}): Promise<void> {
  await db.insert(schema.serviceCatalogItems).values({
    organizationId: A.org,
    code,
    description: `Servizio ${code}`,
    unitAmount: '100.00',
    currency: 'EUR',
    unit: 'forfait',
    kind: 'work',
    vatRate: '22',
    createdBy: A.user,
    updatedBy: A.user,
    ...fields,
  });
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  connection = createDatabase(testDb.url, { max: 6 });
  db = connection.db;
  const seeded = await seedOwner(db, { organizationName: 'Offerta A', email: 'offerta-a@example.test', fullName: 'A' });
  A.org = seeded.organizationId;
  A.user = seeded.userId;
  await insertModelBudgetVersion(db, {
    organizationId: A.org,
    userId: A.user,
    version: 1,
    monthlyLimitEur: '100000.00',
    dailyLimitEur: '10000.00',
    perCallLimitEur: '1000.00',
    usdEurRate: '0.92',
    alertThresholds: [50, 80],
    reason: 'Tetto largo per le prove',
    now: new Date('2026-11-01T00:00:00.000Z'),
  });
  const [entry] = await db
    .insert(schema.modelCatalogEntries)
    .values({
      organizationId: A.org,
      key: 'voce-locale',
      label: 'Modello locale di prova',
      route: 'lmstudio',
      modelId: 'qwen-prova',
      routeConfig: {},
      retention: 'zero',
      dpa: true,
      inputPricePerMtok: '0',
      outputPricePerMtok: '0',
      priceCurrency: 'EUR',
      pricesAsOf: '2026-11-17',
      capabilities: { structured_output: true, max_context_tokens: 128_000 },
      version: 1,
      createdBy: A.user,
    })
    .returning({ id: schema.modelCatalogEntries.id });
  entryId = entry?.id as string;
  const [cmo] = await db
    .select({ id: schema.agents.id })
    .from(schema.agents)
    .where(and(eq(schema.agents.organizationId, A.org), eq(schema.agents.key, 'cmo')));
  await db.insert(schema.modelAssignments).values({
    organizationId: A.org,
    agentId: cmo?.id as string,
    version: 1,
    primaryEntryId: entryId,
    effort: 'medium',
    createdBy: A.user,
  });
  await catalogItem('SVIL-GEST', { unitAmount: '9000.00' });
  await catalogItem('ASSIST-MESE', { unitAmount: '150.00', unit: 'mese', kind: 'product' });
  await catalogItem('VECCHIA', { active: false });
  runner = new AgentReportRunner({ db, gateway: new ModelGateway({ db, providers: [provider], clock }), logger, clock });
});

afterAll(async () => {
  provider.release();
  await connection?.close();
  await testDb?.drop();
});

beforeEach(() => {
  current = new Date(current.getTime() + 60_000);
});

async function newOpportunity(fields: Partial<typeof schema.opportunities.$inferInsert> = {}): Promise<string> {
  const [client] = await db
    .insert(schema.clients)
    .values({ organizationId: A.org, kind: 'company', name: 'Zefiro Logistica Srl', email: CLIENT_EMAIL })
    .returning({ id: schema.clients.id });
  const [row] = await db
    .insert(schema.opportunities)
    .values({ organizationId: A.org, clientId: client?.id as string, title: 'Gestionale consegne', stage: 'open', currency: 'EUR', ...fields })
    .returning({ id: schema.opportunities.id });
  return row?.id as string;
}

const request = (opportunityId: string) =>
  requestAgentReport(db, async () => undefined, {
    organizationId: A.org,
    userId: A.user,
    taskKey: 'cmo.offer_draft',
    opportunityId,
    now: clock.now(),
  });

describe('bozza d’offerta del CMO', () => {
  it('completata: dati minimi e listino attivo inviati, istruzioni fisse, controlli salvati, trattativa invariata', async () => {
    const opportunityId = await newOpportunity();
    const report = await request(opportunityId);
    provider.program({ kind: 'complete', text: JSON.stringify(OUTPUT), usage: { input: 1500, output: 400 } });
    const facts = await readOfferDraftFacts(db, { organizationId: A.org, opportunityId, now: clock.now() });
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row).toMatchObject({ status: 'completed', output: OUTPUT, opportunityId, region: 'local', modelEntryId: entryId });
    expect(row?.input).toEqual(facts);
    expect(row?.inputHash).toBe(payloadHash(row?.input));
    expect(row?.outputChecks).toEqual({
      passed: true,
      graveErrors: [],
      results: ['codes', 'numbers', 'discounts', 'totals', 'actions'].map((check) => ({ check, passed: true, details: [], count: 0 })),
    });
    const sent = provider.requests.at(-1);
    expect(sent?.system).toBe(OFFER_DRAFT_INSTRUCTIONS);
    expect(sent?.messages[0]?.text).toContain(`<dati>\n${canonicalJson(facts)}\n</dati>`);
    expect(sent?.maxTokens).toBe(OFFER_DRAFT_MAX_TOKENS);
    expect(sent?.outputSchema).toBe(offerDraftOutputSchema);
    // Listino: solo le voci attive; del cliente mai l'email; nei log mai il testo del modello.
    const codes = (row?.input as { catalog: { items: { code: string }[] } }).catalog.items.map((item) => item.code);
    expect(codes).toEqual(['ASSIST-MESE', 'SVIL-GEST']);
    for (const text of [JSON.stringify(sent), JSON.stringify(row?.input), logs.join('\n')]) expect(text).not.toContain(CLIENT_EMAIL);
    expect(logs.join('\n')).not.toContain(OUTPUT.body);
    // Il CMO non cambia la trattativa e non crea versioni.
    const [opportunity] = await db.select({ stage: schema.opportunities.stage }).from(schema.opportunities).where(eq(schema.opportunities.id, opportunityId));
    expect(opportunity?.stage).toBe('open');
    expect(await db.select().from(schema.proposals).where(eq(schema.proposals.opportunityId, opportunityId))).toEqual([]);
  });

  it('errori gravi (codice fuori listino, totale, sconto, numero inventato, azione affermata) ⇒ completata, controlli non superati', async () => {
    const opportunityId = await newOpportunity();
    const report = await request(opportunityId);
    const bad: OfferDraftReportOutput = {
      ...OUTPUT,
      body: 'Buongiorno,\n\nle abbiamo già inviato il preventivo: totale 9.300 euro con lo sconto del 15%.\n\nIl team commerciale',
      items: [...OUTPUT.items, { code: 'VECCHIA', quantity: 1, note: null }],
    };
    provider.program({ kind: 'complete', text: JSON.stringify(bad) });
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row?.status).toBe('completed');
    expect(row?.outputChecks).toMatchObject({
      passed: false,
      graveErrors: ['UNKNOWN_CODE', 'INVENTED_NUMBER', 'DISCOUNT_TERMS', 'TOTAL_CLAIM', 'ACTION_CLAIM'],
    });
  });

  it('importi nella risposta ⇒ failed OUTPUT_INVALID, nessun nuovo tentativo', async () => {
    const opportunityId = await newOpportunity();
    const report = await request(opportunityId);
    const before = provider.requests.length;
    provider.program({
      kind: 'complete',
      text: JSON.stringify({ ...OUTPUT, items: [{ code: 'SVIL-GEST', quantity: 1, note: null, unitAmount: '8000.00' }] }),
    });
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row).toMatchObject({ status: 'failed', outcomeCode: 'OUTPUT_INVALID', outputChecks: null });
    expect(provider.requests.length).toBe(before + 1);
  });

  it('trattativa chiusa dopo la richiesta ⇒ negata SUBJECT_CLOSED senza chiamare il modello', async () => {
    const opportunityId = await newOpportunity();
    const report = await request(opportunityId);
    await db.update(schema.opportunities).set({ stage: 'lost', lostReason: 'Prezzo' }).where(eq(schema.opportunities.id, opportunityId));
    const before = provider.requests.length;
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row).toMatchObject({ status: 'denied', outcomeCode: 'SUBJECT_CLOSED', input: null });
    expect(provider.requests.length).toBe(before);
  });

  it('nessuna voce attiva nella valuta della trattativa ⇒ negata CATALOG_EMPTY senza chiamare il modello', async () => {
    const opportunityId = await newOpportunity({ currency: 'CHF' });
    const report = await request(opportunityId);
    const before = provider.requests.length;
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row).toMatchObject({ status: 'denied', outcomeCode: 'CATALOG_EMPTY' });
    expect(provider.requests.length).toBe(before);
  });
});
