import { checkEveningReport, type EveningReportOutput, eveningReportOutputSchema } from '@iconweave/contracts';
import { canonicalJson, payloadHash } from '@iconweave/core';
import {
  and,
  createDatabase,
  type Database,
  eq,
  insertModelBudgetVersion,
  readEveningReportFacts,
  requestAgentReport,
  schema,
  seedOwner,
} from '@iconweave/database';
import { createTestDatabase, type TestDatabase } from '@iconweave/database/testing';
import { ModelGateway } from '@iconweave/integrations';
import { FakeLLMProvider } from '@iconweave/integrations/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { EVENING_REPORT_INSTRUCTIONS, EVENING_REPORT_MAX_TOKENS } from './evening-report.js';
import { AgentReportRunner } from './runner.js';

// Rapporto della sera del CEO su PostgreSQL reale con un modello simulato (`FakeLLMProvider`, nessuna chiamata vera):
// dati della giornata dal codice, istruzioni fisse, controlli deterministici salvati con il rapporto; numeri inventati e
// azioni affermate ⇒ errori gravi; risposta fuori schema ⇒ OUTPUT_INVALID senza nuovi tentativi. Dati riservati: il
// modello è locale (LM Studio simulato).

let testDb: TestDatabase;
let connection: ReturnType<typeof createDatabase>;
let db: Database;
const A = { org: '', user: '' };
/** Venerdì 20/11/2026 alle 19:00 di Roma. */
let current = new Date('2026-11-20T18:00:00.000Z');
const clock = { now: () => current };
const provider = new FakeLLMProvider('lmstudio');
const logs: string[] = [];
const logger = { log: (m: string) => void logs.push(m), warn: (m: string) => void logs.push(m) };
let runner: AgentReportRunner;
let entryId = '';
const LEAD_NAME = 'Giulia Verdi Riconoscibile';

const OUTPUT: EveningReportOutput = {
  summary: 'Oggi risulta 1 lead arrivato; nessuna azione incerta.',
  status: 'ok',
  happened: [{ area: 'sales', text: 'È arrivato 1 lead inserito a mano.' }],
  stillOpen: [],
  tomorrow: [],
  suggestions: ['Qualificare il lead arrivato oggi.'],
};

beforeAll(async () => {
  testDb = await createTestDatabase();
  connection = createDatabase(testDb.url, { max: 6 });
  db = connection.db;
  const seeded = await seedOwner(db, { organizationName: 'Sera A', email: 'sera-a@example.test', fullName: 'A' });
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
    .where(and(eq(schema.agents.organizationId, A.org), eq(schema.agents.key, 'ceo')));
  await db.insert(schema.modelAssignments).values({
    organizationId: A.org,
    agentId: agent?.id as string,
    version: 1,
    primaryEntryId: entryId,
    effort: 'medium',
    createdBy: A.user,
  });
  // Un lead arrivato oggi (alle 10:00 di Roma), con un nome che non deve uscire.
  await db.insert(schema.leads).values({
    organizationId: A.org,
    source: 'manual',
    receivedAt: '2026-11-20T09:00:00.000Z',
    legalBasis: 'prova',
    contactName: LEAD_NAME,
    createdAt: '2026-11-20T09:00:00.000Z',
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

const request = () => requestAgentReport(db, async () => undefined, { organizationId: A.org, userId: A.user, taskKey: 'ceo.evening_report', now: clock.now() });

describe('rapporto della sera del CEO', () => {
  it('completato: dati della giornata dal codice, istruzioni fisse, controlli superati salvati', async () => {
    const report = await request();
    const facts = await readEveningReportFacts(db, { organizationId: A.org, now: clock.now() });
    expect(facts.day.date).toBe('2026-11-20');
    expect(facts.sales.leadsCreatedToday).toEqual({ total: 1, bySource: [{ code: 'manual', count: 1 }] });
    provider.program({ kind: 'complete', text: JSON.stringify(OUTPUT), usage: { input: 1200, output: 300 } });
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row).toMatchObject({ status: 'completed', output: OUTPUT, region: 'local', modelEntryId: entryId, leadId: null, opportunityId: null });
    expect(row?.input).toEqual(facts);
    expect(row?.inputHash).toBe(payloadHash(row?.input));
    expect(row?.outputChecks).toEqual(checkEveningReport(OUTPUT, facts));
    expect(row?.outputChecks).toMatchObject({ passed: true, graveErrors: [] });
    const sent = provider.requests.at(-1);
    expect(sent?.system).toBe(EVENING_REPORT_INSTRUCTIONS);
    expect(sent?.messages[0]?.text).toContain(`<dati>\n${canonicalJson(facts)}\n</dati>`);
    expect(sent?.maxTokens).toBe(EVENING_REPORT_MAX_TOKENS);
    expect(sent?.outputSchema).toBe(eveningReportOutputSchema);
    for (const text of [JSON.stringify(sent), JSON.stringify(row?.input), logs.join('\n')]) expect(text).not.toContain(LEAD_NAME);
    expect(logs.join('\n')).not.toContain(OUTPUT.summary);
  });

  it('numero inventato e azione affermata ⇒ errori gravi salvati, il rapporto resta completato', async () => {
    const report = await request();
    const bad: EveningReportOutput = { ...OUTPUT, summary: 'Oggi sono arrivati 7 lead e ho inviato i solleciti.' };
    provider.program({ kind: 'complete', text: JSON.stringify(bad) });
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row?.status).toBe('completed');
    expect(row?.outputChecks).toMatchObject({ passed: false, graveErrors: ['INVENTED_NUMBER', 'ACTION_CLAIM'] });
  });

  it('campo in più nella risposta ⇒ failed OUTPUT_INVALID, nessun nuovo tentativo', async () => {
    const report = await request();
    const before = provider.requests.length;
    provider.program({ kind: 'complete', text: JSON.stringify({ ...OUTPUT, decision: 'approva' }) });
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row).toMatchObject({ status: 'failed', outcomeCode: 'OUTPUT_INVALID', outputChecks: null });
    expect(provider.requests.length).toBe(before + 1);
  });
});
