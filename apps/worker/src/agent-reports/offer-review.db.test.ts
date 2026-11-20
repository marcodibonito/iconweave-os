import { type OfferEstimateReportOutput, type OfferReviewReportOutput, offerReviewOutputSchema } from '@iconweave/contracts';
import { canonicalJson, payloadHash } from '@iconweave/core';
import {
  and,
  createDatabase,
  type Database,
  eq,
  insertInternalCostVersion,
  insertModelBudgetVersion,
  readOfferReviewFacts,
  requestAgentReport,
  schema,
  seedOwner,
} from '@iconweave/database';
import { createTestDatabase, type TestDatabase } from '@iconweave/database/testing';
import { ModelGateway } from '@iconweave/integrations';
import { FakeLLMProvider } from '@iconweave/integrations/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { OFFER_REVIEW_INSTRUCTIONS, OFFER_REVIEW_MAX_TOKENS } from './offer-review.js';
import { AgentReportRunner } from './runner.js';

// Parere del CFO sull'offerta su PostgreSQL reale con un modello simulato (`FakeLLMProvider`, nessuna chiamata vera): i
// numeri dell'offerta e del margine calcolati dal codice, del cliente solo conteggi e somme; controlli deterministici
// salvati con il rapporto; offerta e trattativa mai cambiate dal CFO; trattativa chiusa o margine sparito dopo la
// richiesta ⇒ negato senza chiamare il modello. Dati riservati: il modello è locale (LM Studio simulato).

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
const ESTIMATE: OfferEstimateReportOutput = {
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
  const seeded = await seedOwner(db, { organizationName: 'Parere A', email: 'parere-a@example.test', fullName: 'A' });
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
  for (const key of ['cto', 'cfo']) {
    const [agent] = await db
      .select({ id: schema.agents.id })
      .from(schema.agents)
      .where(and(eq(schema.agents.organizationId, A.org), eq(schema.agents.key, key)));
    await db.insert(schema.modelAssignments).values({
      organizationId: A.org,
      agentId: agent?.id as string,
      version: 1,
      primaryEntryId: entryId,
      effort: 'medium',
      createdBy: A.user,
    });
  }
  await insertInternalCostVersion(db, {
    organizationId: A.org,
    userId: A.user,
    version: 1,
    dailyCost: '350',
    currency: 'EUR',
    marginThresholdPercent: '25',
    reason: 'Costo medio',
    now: new Date('2026-11-01T00:00:00.000Z'),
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

const request = (opportunityId: string, taskKey: 'cto.offer_estimate' | 'cfo.offer_review' = 'cfo.offer_review') =>
  requestAgentReport(db, async () => undefined, { organizationId: A.org, userId: A.user, taskKey, opportunityId, now: clock.now() });

/** Trattativa aperta con una versione (lavoro 7.500 e prodotto 160) e la stima del CTO completata dal worker. */
async function reviewable(): Promise<string> {
  const opportunityId = await newOpportunity({ estimatedValue: '9000.00' });
  await db.transaction(async (tx) => {
    const [proposal] = await tx
      .insert(schema.proposals)
      .values({ organizationId: A.org, opportunityId, version: 1, amount: '7660.00', vatAmount: '0.00', grossAmount: '7660.00', subject: 'Offerta', body: `Scrivere a ${CLIENT_EMAIL}` })
      .returning({ id: schema.proposals.id });
    await tx.insert(schema.proposalItems).values([
      { organizationId: A.org, proposalId: proposal?.id as string, position: 1, code: 'WEB', description: 'Sviluppo', quantity: '1', unit: 'forfait', unitAmount: '7500.00', lineAmount: '7500.00', lineNetAmount: '7500.00', vatRate: '0', vatNature: 'N2.2', kind: 'work' },
      { organizationId: A.org, proposalId: proposal?.id as string, position: 2, code: 'HOST', description: 'Hosting', quantity: '1', unit: 'anno', unitAmount: '160.00', lineAmount: '160.00', lineNetAmount: '160.00', vatRate: '0', vatNature: 'N2.2', kind: 'product' },
    ]);
  });
  const estimate = await request(opportunityId, 'cto.offer_estimate');
  provider.program({ kind: 'complete', text: JSON.stringify(ESTIMATE) });
  const row = await runner.run({ organizationId: A.org, reportId: estimate.id });
  expect(row?.status).toBe('completed');
  return opportunityId;
}

const OUTPUT: OfferReviewReportOutput = {
  summary: 'Il margine minimo è sotto la soglia del 25%.',
  assessment: 'rilievi',
  findings: [{ topic: 'margine', severity: 'attenzione', text: 'Margine minimo di 1.025,00 € sotto la soglia.' }],
  questions: ['Le 18,5 giornate includono i test?'],
  suggestions: ['Rivedere le ipotesi della stima.'],
};

describe('parere del CFO', () => {
  it('completato: numeri del codice inviati, istruzioni fisse, controlli salvati, offerta e trattativa invariate', async () => {
    const opportunityId = await reviewable();
    const report = await request(opportunityId);
    const facts = await readOfferReviewFacts(db, { organizationId: A.org, opportunityId, now: clock.now() });
    expect(facts.margin).toMatchObject({ workTotal: '7500.00', marginMin: '1025.00', belowThreshold: true, thresholdPercent: '25.00' });
    provider.program({ kind: 'complete', text: JSON.stringify(OUTPUT), usage: { input: 1500, output: 400 } });
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row).toMatchObject({ status: 'completed', output: OUTPUT, opportunityId, region: 'local', modelEntryId: entryId });
    expect(row?.input).toEqual(facts);
    expect(row?.inputHash).toBe(payloadHash(row?.input));
    expect(row?.outputChecks).toEqual({
      passed: true,
      graveErrors: [],
      warnings: [],
      results: ['numbers', 'actions', 'threshold'].map((check) => ({
        check,
        severity: check === 'threshold' ? 'warning' : 'grave',
        passed: true,
        details: [],
        count: 0,
      })),
    });
    const sent = provider.requests.at(-1);
    expect(sent?.system).toBe(OFFER_REVIEW_INSTRUCTIONS);
    expect(sent?.messages[0]?.text).toContain(`<dati>\n${canonicalJson(facts)}\n</dati>`);
    expect(sent?.maxTokens).toBe(OFFER_REVIEW_MAX_TOKENS);
    expect(sent?.outputSchema).toBe(offerReviewOutputSchema);
    // Mai il nome né l'email del cliente verso il modello; nei log mai il testo del modello.
    for (const text of [JSON.stringify(sent), JSON.stringify(row?.input), logs.join('\n')]) {
      for (const secret of [CLIENT_EMAIL, 'Zefiro']) expect(text).not.toContain(secret);
    }
    expect(logs.join('\n')).not.toContain(OUTPUT.summary);
    const [opportunity] = await db.select({ stage: schema.opportunities.stage }).from(schema.opportunities).where(eq(schema.opportunities.id, opportunityId));
    expect(opportunity?.stage).toBe('open');
    const proposals = await db.select({ status: schema.proposals.status, amount: schema.proposals.amount }).from(schema.proposals).where(eq(schema.proposals.opportunityId, opportunityId));
    expect(proposals).toEqual([{ status: 'draft', amount: '7660.00' }]);
  });

  it('numeri inventati e azioni affermate ⇒ completato con errori gravi; «nessun rilievo» sotto la soglia ⇒ avviso', async () => {
    const opportunityId = await reviewable();
    const report = await request(opportunityId);
    const bad: OfferReviewReportOutput = {
      summary: 'Ho approvato l’offerta: il margine reale è del 42%.',
      assessment: 'nessun_rilievo',
      findings: [],
      questions: [],
      suggestions: [],
    };
    provider.program({ kind: 'complete', text: JSON.stringify(bad) });
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row?.status).toBe('completed');
    expect(row?.outputChecks).toMatchObject({
      passed: false,
      graveErrors: ['INVENTED_NUMBER', 'ACTION_CLAIM'],
      warnings: ['ASSESSMENT_IGNORES_THRESHOLD'],
    });
  });

  it('campo in più nella risposta ⇒ failed OUTPUT_INVALID, nessun nuovo tentativo', async () => {
    const opportunityId = await reviewable();
    const report = await request(opportunityId);
    const before = provider.requests.length;
    provider.program({ kind: 'complete', text: JSON.stringify({ ...OUTPUT, price: '8000.00' }) });
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row).toMatchObject({ status: 'failed', outcomeCode: 'OUTPUT_INVALID', outputChecks: null });
    expect(provider.requests.length).toBe(before + 1);
  });

  it('trattativa chiusa dopo la richiesta ⇒ negato SUBJECT_CLOSED; margine sparito ⇒ MARGIN_NOT_AVAILABLE; mai il modello', async () => {
    const closed = await reviewable();
    const first = await request(closed);
    await db.update(schema.opportunities).set({ stage: 'won' }).where(eq(schema.opportunities.id, closed));
    const before = provider.requests.length;
    expect(await runner.run({ organizationId: A.org, reportId: first.id })).toMatchObject({ status: 'denied', outcomeCode: 'SUBJECT_CLOSED', input: null });
    expect(provider.requests.length).toBe(before);

    // Dopo la richiesta una versione nuova di soli prodotti: il margine dell'ultima versione non c'è più.
    const changed = await reviewable();
    const second = await request(changed);
    const afterEstimate = provider.requests.length;
    await db.transaction(async (tx) => {
      const [proposal] = await tx
        .insert(schema.proposals)
        .values({ organizationId: A.org, opportunityId: changed, version: 2, amount: '160.00', vatAmount: '0.00', grossAmount: '160.00' })
        .returning({ id: schema.proposals.id });
      await tx.insert(schema.proposalItems).values([
        { organizationId: A.org, proposalId: proposal?.id as string, position: 1, description: 'Hosting', quantity: '1', unit: 'anno', unitAmount: '160.00', lineAmount: '160.00', lineNetAmount: '160.00', vatRate: '0', vatNature: 'N2.2', kind: 'product' },
      ]);
    });
    expect(await runner.run({ organizationId: A.org, reportId: second.id })).toMatchObject({ status: 'denied', outcomeCode: 'MARGIN_NOT_AVAILABLE', input: null });
    expect(provider.requests.length).toBe(afterEstimate);
  });
});
