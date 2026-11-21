import {
  checkOfferReview,
  type OfferAssessmentReportOutput,
  offerAssessmentOutputSchema,
  type OfferEstimateReportOutput,
  type OfferReviewReportOutput,
} from '@iconweave/contracts';
import { canonicalJson, payloadHash } from '@iconweave/core';
import {
  and,
  createDatabase,
  type Database,
  eq,
  insertInternalCostVersion,
  insertModelBudgetVersion,
  readOfferAssessmentFacts,
  requestAgentReport,
  schema,
  seedOwner,
} from '@iconweave/database';
import { createTestDatabase, type TestDatabase } from '@iconweave/database/testing';
import { ModelGateway } from '@iconweave/integrations';
import { FakeLLMProvider } from '@iconweave/integrations/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { OFFER_ASSESSMENT_INSTRUCTIONS, OFFER_ASSESSMENT_MAX_TOKENS } from './offer-assessment.js';
import { AgentReportRunner } from './runner.js';

// Valutazione del CEO sull'offerta su PostgreSQL reale con un modello simulato (`FakeLLMProvider`, nessuna chiamata
// vera): i numeri del codice, gli esiti degli altri agenti come dati (il parere del CFO fatto dal worker), le altre
// trattative solo contate; controlli deterministici salvati con il rapporto; offerta e trattativa mai cambiate dal CEO;
// trattativa chiusa o margine sparito dopo la richiesta ⇒ negato senza chiamare il modello. Dati riservati: il modello è
// locale (LM Studio simulato).

let testDb: TestDatabase;
let connection: ReturnType<typeof createDatabase>;
let db: Database;
const A = { org: '', user: '' };
let current = new Date('2026-11-20T09:00:00.000Z');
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
  const seeded = await seedOwner(db, { organizationName: 'Valutazione A', email: 'valutazione-a@example.test', fullName: 'A' });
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
  for (const key of ['cto', 'cfo', 'ceo']) {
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

const request = (opportunityId: string, taskKey: 'cto.offer_estimate' | 'cfo.offer_review' | 'ceo.offer_assessment' = 'ceo.offer_assessment') =>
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

const REVIEW: OfferReviewReportOutput = {
  summary: 'Il margine minimo è sotto la soglia del 25%.',
  assessment: 'rilievi_gravi',
  findings: [{ topic: 'margine', severity: 'grave', text: 'Margine minimo di 1.025,00 € sotto la soglia.' }],
  questions: ['Le 18,5 giornate includono i test?'],
  suggestions: [],
};

const OUTPUT: OfferAssessmentReportOutput = {
  summary: 'Offerta da 7.660,00 € con il margine minimo sotto la soglia del 25%.',
  priority: 'media',
  priorityReason: 'Chiusura prevista non indicata.',
  terms: 'da_rivedere',
  termsReason: 'Il CFO segnala rilievi gravi sul margine.',
  sustainability: 'a_rischio',
  sustainabilityReason: 'Margine minimo di 1.025,00 €.',
  suggestion: 'da_rivedere',
  reasons: ['Il parere del CFO ha rilievi gravi.'],
  questions: ['Le 18,5 giornate includono i test?'],
};

/** Parere del CFO fatto dal worker sulla trattativa. */
async function reviewed(opportunityId: string): Promise<void> {
  const report = await request(opportunityId, 'cfo.offer_review');
  provider.program({ kind: 'complete', text: JSON.stringify(REVIEW) });
  const row = await runner.run({ organizationId: A.org, reportId: report.id });
  expect(row?.status).toBe('completed');
  expect(checkOfferReview(REVIEW, row?.input).passed).toBe(true);
}

describe('valutazione del CEO', () => {
  it('completata: dati del codice e parere del CFO come dati, istruzioni fisse, controlli salvati, nulla cambiato', async () => {
    const opportunityId = await reviewable();
    await reviewed(opportunityId);
    const report = await request(opportunityId);
    const facts = await readOfferAssessmentFacts(db, { organizationId: A.org, opportunityId, now: clock.now() });
    expect(facts.margin).toMatchObject({ workTotal: '7500.00', marginMin: '1025.00', belowThreshold: true });
    expect(facts.estimate).toMatchObject({ current: true });
    expect(facts.cfoReview).toMatchObject({ current: true, assessment: 'rilievi_gravi', offerVersion: 1 });
    expect(facts.missing).toEqual({ estimate: null, leadQualification: 'NO_LEAD', cfoReview: null });
    provider.program({ kind: 'complete', text: JSON.stringify(OUTPUT), usage: { input: 1500, output: 400 } });
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row).toMatchObject({ status: 'completed', output: OUTPUT, opportunityId, region: 'local', modelEntryId: entryId });
    expect(row?.input).toEqual(facts);
    expect(row?.inputHash).toBe(payloadHash(row?.input));
    expect(row?.outputChecks).toEqual({
      passed: true,
      graveErrors: [],
      warnings: [],
      results: ['numbers', 'actions', 'risk', 'stale_input'].map((check) => ({
        check,
        severity: check === 'numbers' || check === 'actions' ? 'grave' : 'warning',
        passed: true,
        details: [],
        count: 0,
      })),
    });
    const sent = provider.requests.at(-1);
    expect(sent?.system).toBe(OFFER_ASSESSMENT_INSTRUCTIONS);
    expect(sent?.messages[0]?.text).toContain(`<dati>\n${canonicalJson(facts)}\n</dati>`);
    expect(sent?.maxTokens).toBe(OFFER_ASSESSMENT_MAX_TOKENS);
    expect(sent?.outputSchema).toBe(offerAssessmentOutputSchema);
    for (const text of [JSON.stringify(sent), JSON.stringify(row?.input), logs.join('\n')]) {
      for (const secret of [CLIENT_EMAIL, 'Zefiro']) expect(text).not.toContain(secret);
    }
    expect(logs.join('\n')).not.toContain(OUTPUT.summary);
    const [opportunity] = await db.select({ stage: schema.opportunities.stage }).from(schema.opportunities).where(eq(schema.opportunities.id, opportunityId));
    expect(opportunity?.stage).toBe('open');
    const proposals = await db.select({ status: schema.proposals.status, amount: schema.proposals.amount }).from(schema.proposals).where(eq(schema.proposals.opportunityId, opportunityId));
    expect(proposals).toEqual([{ status: 'draft', amount: '7660.00' }]);
  });

  it('numeri inventati e azioni affermate ⇒ errori gravi; «pronta» con rischi ⇒ avviso; senza parere ⇒ avviso di dati', async () => {
    const opportunityId = await reviewable();
    await reviewed(opportunityId);
    const report = await request(opportunityId);
    const bad: OfferAssessmentReportOutput = {
      ...OUTPUT,
      summary: 'Ho firmato l’offerta: il margine reale è del 42%.',
      suggestion: 'pronta_per_consenso',
    };
    provider.program({ kind: 'complete', text: JSON.stringify(bad) });
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row?.status).toBe('completed');
    expect(row?.outputChecks).toMatchObject({
      passed: false,
      graveErrors: ['INVENTED_NUMBER', 'ACTION_CLAIM'],
      warnings: ['SUGGESTION_IGNORES_RISK'],
    });

    const withoutReview = await reviewable();
    const second = await request(withoutReview);
    provider.program({ kind: 'complete', text: JSON.stringify({ ...OUTPUT, suggestion: 'pronta_per_consenso' }) });
    const secondRow = await runner.run({ organizationId: A.org, reportId: second.id });
    expect(secondRow?.outputChecks).toMatchObject({ passed: true, warnings: ['SUGGESTION_IGNORES_RISK', 'SUGGESTION_ON_STALE_INPUT'] });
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

  it('trattativa chiusa dopo la richiesta ⇒ negata SUBJECT_CLOSED; margine sparito ⇒ MARGIN_NOT_AVAILABLE; mai il modello', async () => {
    const closed = await reviewable();
    const first = await request(closed);
    await db.update(schema.opportunities).set({ stage: 'won' }).where(eq(schema.opportunities.id, closed));
    const before = provider.requests.length;
    expect(await runner.run({ organizationId: A.org, reportId: first.id })).toMatchObject({ status: 'denied', outcomeCode: 'SUBJECT_CLOSED', input: null });
    expect(provider.requests.length).toBe(before);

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
