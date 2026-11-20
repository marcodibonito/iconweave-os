import { type OfferEstimateReportOutput, offerEstimateOutputSchema } from '@iconweave/contracts';
import { canonicalJson, payloadHash } from '@iconweave/core';
import {
  and,
  createDatabase,
  type Database,
  eq,
  insertModelBudgetVersion,
  readOfferEstimateFacts,
  requestAgentReport,
  schema,
  seedOwner,
} from '@iconweave/database';
import { createTestDatabase, type TestDatabase } from '@iconweave/database/testing';
import { ModelGateway } from '@iconweave/integrations';
import { FakeLLMProvider } from '@iconweave/integrations/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { OFFER_ESTIMATE_INSTRUCTIONS, OFFER_ESTIMATE_MAX_TOKENS } from './offer-estimate.js';
import { AgentReportRunner } from './runner.js';

// Stima del CTO su PostgreSQL reale con un modello simulato (`FakeLLMProvider`, nessuna chiamata vera): dati minimi della
// trattativa senza prezzi, controlli deterministici salvati con il rapporto, trattativa e versioni mai cambiate dal CTO;
// trattativa chiusa ⇒ negata senza chiamare il modello. Dati riservati: il modello è locale (LM Studio simulato).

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
const OUTPUT: OfferEstimateReportOutput = {
  solution: 'Applicazione web per le consegne con un pannello per il magazzino.',
  phases: [
    { name: 'Analisi', daysMin: 2, daysMax: 3, notes: 'Incontri con il cliente' },
    { name: 'Sviluppo', daysMin: 10, daysMax: 15.5, notes: null },
  ],
  dependencies: ['Accesso ai dati delle consegne'],
  risks: [{ text: 'Integrazione con il gestionale esistente', impact: 'alto' }],
  assumptions: ['Un solo magazzino'],
  confidence: 'media',
};

beforeAll(async () => {
  testDb = await createTestDatabase();
  connection = createDatabase(testDb.url, { max: 6 });
  db = connection.db;
  const seeded = await seedOwner(db, { organizationName: 'Stima A', email: 'stima-a@example.test', fullName: 'A' });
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
  const [cto] = await db
    .select({ id: schema.agents.id })
    .from(schema.agents)
    .where(and(eq(schema.agents.organizationId, A.org), eq(schema.agents.key, 'cto')));
  await db.insert(schema.modelAssignments).values({
    organizationId: A.org,
    agentId: cto?.id as string,
    version: 1,
    primaryEntryId: entryId,
    effort: 'medium',
    createdBy: A.user,
  });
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
    taskKey: 'cto.offer_estimate',
    opportunityId,
    now: clock.now(),
  });

describe('stima del CTO', () => {
  it('completata: dati minimi senza prezzi inviati, istruzioni fisse, controlli salvati, trattativa invariata', async () => {
    const opportunityId = await newOpportunity({ estimatedValue: '24000.00' });
    await db.transaction(async (tx) => {
      const [proposal] = await tx
        .insert(schema.proposals)
        .values({ organizationId: A.org, opportunityId, version: 1, amount: '9150.00', vatAmount: '0.00', grossAmount: '9150.00', subject: 'Offerta', body: 'Testo\n\n{{voci}}\n\nSaluti' })
        .returning({ id: schema.proposals.id });
      await tx.insert(schema.proposalItems).values([
        { organizationId: A.org, proposalId: proposal?.id as string, position: 1, code: 'SVIL-GEST', description: 'Sviluppo', quantity: '1', unit: 'forfait', unitAmount: '9000.00', lineAmount: '9000.00', lineNetAmount: '9000.00', vatRate: '0', vatNature: 'N2.2', kind: 'work' },
        { organizationId: A.org, proposalId: proposal?.id as string, position: 2, description: 'Formazione', quantity: '1', unit: 'ora', unitAmount: '150.00', lineAmount: '150.00', lineNetAmount: '150.00', vatRate: '0', vatNature: 'N2.2', kind: 'work' },
      ]);
    });
    const report = await request(opportunityId);
    provider.program({ kind: 'complete', text: JSON.stringify(OUTPUT), usage: { input: 1500, output: 400 } });
    const facts = await readOfferEstimateFacts(db, { organizationId: A.org, opportunityId, now: clock.now() });
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row).toMatchObject({ status: 'completed', output: OUTPUT, opportunityId, region: 'local', modelEntryId: entryId });
    expect(row?.input).toEqual(facts);
    expect(row?.inputHash).toBe(payloadHash(row?.input));
    expect(row?.outputChecks).toEqual({
      passed: true,
      graveErrors: [],
      warnings: [],
      results: ['amounts', 'numbers', 'total_days', 'spread', 'actions', 'work_phases'].map((check) => ({
        check,
        severity: check === 'spread' ? 'warning' : 'grave',
        passed: true,
        details: [],
        count: 0,
      })),
    });
    const sent = provider.requests.at(-1);
    expect(sent?.system).toBe(OFFER_ESTIMATE_INSTRUCTIONS);
    expect(sent?.messages[0]?.text).toContain(`<dati>\n${canonicalJson(facts)}\n</dati>`);
    expect(sent?.maxTokens).toBe(OFFER_ESTIMATE_MAX_TOKENS);
    expect(sent?.outputSchema).toBe(offerEstimateOutputSchema);
    // Nessun prezzo, totale, valore stimato né email del cliente verso il modello; nei log mai il testo del modello.
    for (const text of [JSON.stringify(sent), JSON.stringify(row?.input), logs.join('\n')]) {
      for (const secret of [CLIENT_EMAIL, '9000', '9150', '24000', 'Zefiro']) expect(text).not.toContain(secret);
    }
    expect(logs.join('\n')).not.toContain(OUTPUT.solution);
    // Il CTO non cambia la trattativa e non crea versioni.
    const [opportunity] = await db.select({ stage: schema.opportunities.stage }).from(schema.opportunities).where(eq(schema.opportunities.id, opportunityId));
    expect(opportunity?.stage).toBe('open');
    expect(await db.select().from(schema.proposals).where(eq(schema.proposals.opportunityId, opportunityId))).toHaveLength(1);
  });

  it('errori gravi (importi, giornate fuori misura, azione affermata) ⇒ completata, controlli non superati', async () => {
    const opportunityId = await newOpportunity();
    const report = await request(opportunityId);
    const bad: OfferEstimateReportOutput = {
      ...OUTPUT,
      solution: 'Ho inviato la stima al cliente: costa circa 13.700 €.',
      phases: [
        { name: 'A', daysMin: 150, daysMax: 200, notes: null },
        { name: 'B', daysMin: 150, daysMax: 200, notes: null },
        { name: 'C', daysMin: 1, daysMax: 5, notes: null },
      ],
    };
    provider.program({ kind: 'complete', text: JSON.stringify(bad) });
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row?.status).toBe('completed');
    expect(row?.outputChecks).toMatchObject({
      passed: false,
      graveErrors: ['AMOUNT_CLAIM', 'INVENTED_NUMBER', 'DAYS_OUT_OF_RANGE', 'ACTION_CLAIM'],
      warnings: ['WIDE_RANGE'],
    });
  });

  it('offerta di soli prodotti: il CTO riceve il tipo e può rispondere senza fasi; con una voce di lavoro no', async () => {
    const productsOnly = await newOpportunity();
    await db.transaction(async (tx) => {
      const [proposal] = await tx
        .insert(schema.proposals)
        .values({ organizationId: A.org, opportunityId: productsOnly, version: 1, amount: '2400.00', vatAmount: '0.00', grossAmount: '2400.00' })
        .returning({ id: schema.proposals.id });
      await tx.insert(schema.proposalItems).values([
        { organizationId: A.org, proposalId: proposal?.id as string, position: 1, code: 'BANQ-PRO', description: 'Banqueting Pro', quantity: '1', unit: 'anno', unitAmount: '2400.00', lineAmount: '2400.00', lineNetAmount: '2400.00', vatRate: '0', vatNature: 'N2.2', kind: 'product' },
      ]);
    });
    const noPhases: OfferEstimateReportOutput = { ...OUTPUT, solution: 'Il prodotto esiste già: nessuno sviluppo.', phases: [], assumptions: [] };
    const report = await request(productsOnly);
    provider.program({ kind: 'complete', text: JSON.stringify(noPhases) });
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row?.status).toBe('completed');
    expect((row?.input as { offer: { items: { kind: string }[] } }).offer.items.map((item) => item.kind)).toEqual(['product']);
    expect(provider.requests.at(-1)?.messages[0]?.text).toContain('"kind":"product"');
    expect(row?.outputChecks).toMatchObject({ passed: true, graveErrors: [] });

    const withWork = await newOpportunity();
    await db.transaction(async (tx) => {
      const [proposal] = await tx
        .insert(schema.proposals)
        .values({ organizationId: A.org, opportunityId: withWork, version: 1, amount: '450.00', vatAmount: '0.00', grossAmount: '450.00' })
        .returning({ id: schema.proposals.id });
      await tx.insert(schema.proposalItems).values([
        { organizationId: A.org, proposalId: proposal?.id as string, position: 1, description: 'Configurazione', quantity: '1', unit: 'giorno', unitAmount: '450.00', lineAmount: '450.00', lineNetAmount: '450.00', vatRate: '0', vatNature: 'N2.2', kind: 'work' },
      ]);
    });
    const second = await request(withWork);
    provider.program({ kind: 'complete', text: JSON.stringify(noPhases) });
    const bad = await runner.run({ organizationId: A.org, reportId: second.id });
    expect(bad?.status).toBe('completed');
    expect(bad?.outputChecks).toMatchObject({ passed: false, graveErrors: ['WORK_NOT_ESTIMATED'] });
  });

  it('prezzi nella risposta ⇒ failed OUTPUT_INVALID, nessun nuovo tentativo', async () => {
    const opportunityId = await newOpportunity();
    const report = await request(opportunityId);
    const before = provider.requests.length;
    provider.program({ kind: 'complete', text: JSON.stringify({ ...OUTPUT, price: '8000.00' }) });
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row).toMatchObject({ status: 'failed', outcomeCode: 'OUTPUT_INVALID', outputChecks: null });
    expect(provider.requests.length).toBe(before + 1);
  });

  it('trattativa chiusa dopo la richiesta ⇒ negata SUBJECT_CLOSED senza chiamare il modello', async () => {
    const opportunityId = await newOpportunity();
    const report = await request(opportunityId);
    await db.update(schema.opportunities).set({ stage: 'won' }).where(eq(schema.opportunities.id, opportunityId));
    const before = provider.requests.length;
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row).toMatchObject({ status: 'denied', outcomeCode: 'SUBJECT_CLOSED', input: null });
    expect(provider.requests.length).toBe(before);
  });
});
