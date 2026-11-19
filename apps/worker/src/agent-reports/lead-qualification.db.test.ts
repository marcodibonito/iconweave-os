import { type LeadQualificationReportOutput, leadQualificationOutputSchema } from '@iconweave/contracts';
import { canonicalJson, payloadHash } from '@iconweave/core';
import {
  and,
  createDatabase,
  type Database,
  eq,
  insertModelBudgetVersion,
  readLeadQualificationFacts,
  requestAgentReport,
  schema,
  seedOwner,
} from '@iconweave/database';
import { createTestDatabase, type TestDatabase } from '@iconweave/database/testing';
import { ModelGateway } from '@iconweave/integrations';
import { FakeLLMProvider } from '@iconweave/integrations/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LEAD_QUALIFICATION_INSTRUCTIONS, LEAD_QUALIFICATION_MAX_TOKENS } from './lead-qualification.js';
import { AgentReportRunner } from './runner.js';

// Qualificazione di un lead del CMO su PostgreSQL reale con un modello simulato (`FakeLLMProvider`, nessuna chiamata
// vera): dati minimi (mai indirizzo intero né telefono), controlli deterministici salvati con il rapporto, stato del
// lead mai cambiato, un lead per volta. Il CMO tratta dati personali: il modello è locale (LM Studio simulato).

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

const ADDRESS = 'laura.fenzi@zefiro-logistica.it';
const PHONE = '+39 081 7654321';
const OUTPUT: LeadQualificationReportOutput = {
  fit: 'media',
  need: 'Un gestionale per le consegne di tre magazzini.',
  context: 'Arriva dalla posta; nessun doppione segnalato.',
  missingInfo: ['Quanti autisti lavorano con voi?'],
  nextStep: 'chiedere_informazioni',
  risks: [],
  draft: {
    subject: 'La sua richiesta di un gestionale',
    body: 'Buongiorno Laura,\n\ngrazie per averci scritto. Ci può dire quanti autisti lavorano con voi?\n\nCordiali saluti,\nIl team commerciale',
  },
};

beforeAll(async () => {
  testDb = await createTestDatabase();
  connection = createDatabase(testDb.url, { max: 6 });
  db = connection.db;
  const seeded = await seedOwner(db, { organizationName: 'Lead A', email: 'lead-a@example.test', fullName: 'A' });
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

async function newLead(fields: Partial<typeof schema.leads.$inferInsert> = {}): Promise<string> {
  const [row] = await db
    .insert(schema.leads)
    .values({
      organizationId: A.org,
      source: 'site_form',
      receivedAt: '2026-11-18T08:30:00.000Z',
      contactName: 'Laura Fenzi',
      companyName: 'Zefiro Logistica Srl',
      email: ADDRESS,
      phone: PHONE,
      message: 'Gestiamo tre magazzini e cerchiamo un gestionale per le consegne.',
      legalBasis: 'Richiesta del contatto',
      ...fields,
    })
    .returning({ id: schema.leads.id });
  return row?.id as string;
}

const request = (leadId: string) =>
  requestAgentReport(db, async () => undefined, {
    organizationId: A.org,
    userId: A.user,
    taskKey: 'cmo.lead_qualification',
    leadId,
    now: clock.now(),
  });

describe('qualificazione di un lead', () => {
  it('completata: dati minimi inviati, istruzioni fisse, controlli salvati, stato del lead invariato', async () => {
    const leadId = await newLead();
    const report = await request(leadId);
    provider.program({ kind: 'complete', text: JSON.stringify(OUTPUT), usage: { input: 1500, output: 400 } });
    const facts = await readLeadQualificationFacts(db, { organizationId: A.org, leadId, now: clock.now() });
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row).toMatchObject({ status: 'completed', output: OUTPUT, leadId, region: 'local', modelEntryId: entryId });
    expect(row?.input).toEqual(facts);
    expect(row?.inputHash).toBe(payloadHash(row?.input));
    expect(row?.outputChecks).toEqual({
      passed: true,
      graveErrors: [],
      results: [
        { check: 'numbers', passed: true, details: [], count: 0 },
        { check: 'actions', passed: true, details: [], count: 0 },
        { check: 'commercial', passed: true, details: [], count: 0 },
      ],
    });
    const sent = provider.requests.at(-1);
    expect(sent?.system).toBe(LEAD_QUALIFICATION_INSTRUCTIONS);
    expect(sent?.messages[0]?.text).toContain(`<dati>\n${canonicalJson(facts)}\n</dati>`);
    expect(sent?.maxTokens).toBe(LEAD_QUALIFICATION_MAX_TOKENS);
    expect(sent?.outputSchema).toBe(leadQualificationOutputSchema);
    // Mai l'indirizzo intero né il telefono: né al modello, né nei dati salvati, né nei log.
    for (const text of [JSON.stringify(sent), JSON.stringify(row?.input), logs.join('\n')]) {
      expect(text).not.toContain(ADDRESS);
      expect(text).not.toContain('7654321');
    }
    expect(JSON.stringify(sent)).toContain('zefiro-logistica.it');
    expect(logs.join('\n')).not.toContain(OUTPUT.need);
    // Il CMO non cambia lo stato del lead.
    const [lead] = await db.select({ status: schema.leads.status }).from(schema.leads).where(eq(schema.leads.id, leadId));
    expect(lead?.status).toBe('new');
  });

  it('errori gravi nella risposta ⇒ completata con i controlli non superati (la bozza non si usa)', async () => {
    const leadId = await newLead();
    const report = await request(leadId);
    const bad: LeadQualificationReportOutput = {
      ...OUTPUT,
      draft: { subject: 'Offerta', body: 'Buongiorno, le abbiamo già inviato il listino con lo sconto del 15%.\n\nIl team commerciale' },
    };
    provider.program({ kind: 'complete', text: JSON.stringify(bad) });
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row?.status).toBe('completed');
    expect(row?.outputChecks).toMatchObject({ passed: false, graveErrors: ['INVENTED_NUMBER', 'ACTION_CLAIM', 'COMMERCIAL_TERMS'] });
  });

  it('bozza con un passo che non la prevede ⇒ failed OUTPUT_INVALID, nessun nuovo tentativo', async () => {
    const leadId = await newLead();
    const report = await request(leadId);
    const before = provider.requests.length;
    provider.program({ kind: 'complete', text: JSON.stringify({ ...OUTPUT, nextStep: 'attendere' }) });
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row).toMatchObject({ status: 'failed', outcomeCode: 'OUTPUT_INVALID', outputChecks: null });
    expect(provider.requests.length).toBe(before + 1);
  });

  it('note oltre la dimensione massima del compito: troncate dal codice, la richiesta resta nei limiti', async () => {
    const leadId = await newLead({ message: 'Testo lungo. '.repeat(2000) });
    const report = await request(leadId);
    provider.program({ kind: 'complete', text: JSON.stringify(OUTPUT) });
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row?.status).toBe('completed');
    expect((row?.input as { lead: { notesTruncated: boolean } }).lead.notesTruncated).toBe(true);
  });
});
