import { type CfoCommentaryOutput, checkCfoCommentary, cfoCommentaryOutputSchema } from '@iconweave/contracts';
import { canonicalJson, payloadHash } from '@iconweave/core';
import {
  and,
  createDatabase,
  type Database,
  eq,
  insertModelBudgetVersion,
  readCfoCommentaryFacts,
  requestAgentReport,
  schema,
  seedOwner,
} from '@iconweave/database';
import { createTestDatabase, type TestDatabase } from '@iconweave/database/testing';
import { ModelGateway } from '@iconweave/integrations';
import { FakeLLMProvider } from '@iconweave/integrations/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CFO_COMMENTARY_INSTRUCTIONS, CFO_COMMENTARY_MAX_TOKENS } from './cfo-commentary.js';
import { AgentReportRunner } from './runner.js';

// Commento del CFO ai numeri del cruscotto su PostgreSQL reale con un modello simulato (`FakeLLMProvider`, nessuna
// chiamata vera): dati del cruscotto dell'anno dal codice, senza nomi; istruzioni fisse; controlli deterministici salvati
// con il rapporto; numero inventato e «saldo in banca» ⇒ errore grave e avviso; risposta fuori schema ⇒ OUTPUT_INVALID
// senza nuovi tentativi. Dati riservati: il modello è locale (LM Studio simulato).

let testDb: TestDatabase;
let connection: ReturnType<typeof createDatabase>;
let db: Database;
const A = { org: '', user: '' };
/** Sabato 21/11/2026 alle 10:00 di Roma. */
let current = new Date('2026-11-21T09:00:00.000Z');
const clock = { now: () => current };
const provider = new FakeLLMProvider('lmstudio');
const logs: string[] = [];
const logger = { log: (m: string) => void logs.push(m), warn: (m: string) => void logs.push(m) };
let runner: AgentReportRunner;
let entryId = '';
const CLIENT_NAME = 'Rossi Costruzioni Riconoscibili';

const OUTPUT: CfoCommentaryOutput = {
  summary: 'I ricavi da fatture del 2026 sono 1000,00 euro; lo scaduto dei crediti è 1000,00 euro.',
  status: 'attention',
  observations: [{ block: 'receivables', severity: 'attenzione', text: 'Lo scaduto dei crediti è di 1000,00 euro su 1 rata.' }],
  signals: [],
  questions: ['La rata scaduta è stata pagata e non registrata?'],
  suggestions: ['Controlla il pagamento della rata scaduta.'],
};

beforeAll(async () => {
  testDb = await createTestDatabase();
  connection = createDatabase(testDb.url, { max: 6 });
  db = connection.db;
  const seeded = await seedOwner(db, { organizationName: 'Commento A', email: 'commento-a@example.test', fullName: 'A' });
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
  const [agent] = await db
    .select({ id: schema.agents.id })
    .from(schema.agents)
    .where(and(eq(schema.agents.organizationId, A.org), eq(schema.agents.key, 'cfo')));
  await db.insert(schema.modelAssignments).values({
    organizationId: A.org,
    agentId: agent?.id as string,
    version: 1,
    primaryEntryId: entryId,
    effort: 'medium',
    createdBy: A.user,
  });
  // Una fattura emessa a un cliente con un nome che non deve uscire, con una rata scaduta.
  const [client] = await db
    .insert(schema.clients)
    .values({ organizationId: A.org, kind: 'company', name: CLIENT_NAME })
    .returning({ id: schema.clients.id });
  const [invoice] = await db
    .insert(schema.invoices)
    .values({
      organizationId: A.org,
      direction: 'issued',
      number: 'FATT-1',
      ficDocumentId: 'd1',
      issueDate: '2026-03-10',
      clientId: client?.id as string,
      currency: 'EUR',
      netAmount: '1000.00',
      vatAmount: '0',
      totalAmount: '1000.00',
      sourceHash: 'h',
    })
    .returning({ id: schema.invoices.id });
  await db.insert(schema.invoicePayments).values({
    organizationId: A.org,
    invoiceId: invoice?.id as string,
    ficPaymentId: 'p1',
    dueDate: '2026-04-10',
    amount: '1000.00',
    status: 'not_paid',
    sourceHash: 'h',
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

const request = (periodYear = 2026) =>
  requestAgentReport(db, async () => undefined, { organizationId: A.org, userId: A.user, taskKey: 'cfo.commentary', now: clock.now(), periodYear });

describe('commento del CFO ai numeri del cruscotto', () => {
  it('completato: dati del cruscotto dell’anno dal codice, istruzioni fisse, controlli superati salvati', async () => {
    const report = await request();
    const facts = await readCfoCommentaryFacts(db, { organizationId: A.org, now: clock.now(), year: 2026 });
    expect(facts.trend.current.total.revenue).toBe('1000.00');
    expect(facts.receivables.overdue).toBe('1000.00');
    provider.program({ kind: 'complete', text: JSON.stringify(OUTPUT), usage: { input: 3000, output: 400 } });
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row).toMatchObject({ status: 'completed', output: OUTPUT, region: 'local', modelEntryId: entryId, periodYear: 2026, opportunityId: null });
    expect(row?.input).toEqual(facts);
    expect(row?.inputHash).toBe(payloadHash(row?.input));
    expect(row?.outputChecks).toEqual(checkCfoCommentary(OUTPUT, facts));
    expect(row?.outputChecks).toMatchObject({ passed: true, graveErrors: [], warnings: [] });
    const sent = provider.requests.at(-1);
    expect(sent?.system).toBe(CFO_COMMENTARY_INSTRUCTIONS);
    expect(sent?.messages[0]?.text).toContain(`<dati>\n${canonicalJson(facts)}\n</dati>`);
    expect(sent?.maxTokens).toBe(CFO_COMMENTARY_MAX_TOKENS);
    expect(sent?.outputSchema).toBe(cfoCommentaryOutputSchema);
    for (const text of [JSON.stringify(sent), JSON.stringify(row?.input), logs.join('\n')]) expect(text).not.toContain(CLIENT_NAME);
    expect(logs.join('\n')).not.toContain(OUTPUT.summary);
  });

  it('un anno passato: i dati di quell’anno', async () => {
    const report = await request(2025);
    provider.program({ kind: 'complete', text: JSON.stringify({ ...OUTPUT, summary: 'Nel 2025 nessun ricavo.', observations: [], questions: [], suggestions: [] }) });
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row).toMatchObject({ status: 'completed', periodYear: 2025 });
    expect(row?.input).toMatchObject({ year: 2025, trend: { current: { year: 2025, total: { revenue: '0.00' } } } });
  });

  it('numero inventato e «saldo in banca» ⇒ errore grave e avviso salvati, il rapporto resta completato', async () => {
    const report = await request();
    const bad: CfoCommentaryOutput = { ...OUTPUT, summary: 'I ricavi sono 4.321,00 euro e il saldo in banca resta positivo.' };
    provider.program({ kind: 'complete', text: JSON.stringify(bad) });
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row?.status).toBe('completed');
    expect(row?.outputChecks).toMatchObject({ passed: false, graveErrors: ['INVENTED_NUMBER'], warnings: ['CASH_AS_BANK_BALANCE'] });
  });

  it('campo in più nella risposta ⇒ failed OUTPUT_INVALID, nessun nuovo tentativo', async () => {
    const report = await request();
    const before = provider.requests.length;
    provider.program({ kind: 'complete', text: JSON.stringify({ ...OUTPUT, total: '5000.00' }) });
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row).toMatchObject({ status: 'failed', outcomeCode: 'OUTPUT_INVALID', outputChecks: null });
    expect(provider.requests.length).toBe(before + 1);
  });
});
