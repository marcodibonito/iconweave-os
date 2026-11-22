import { checkWeeklyReview, type WeeklyReviewOutput, weeklyReviewOutputSchema } from '@iconweave/contracts';
import { canonicalJson, payloadHash } from '@iconweave/core';
import {
  and,
  applyInitiativeTransition,
  createDatabase,
  type Database,
  eq,
  type InitiativeRow,
  insertInitiative,
  insertInitiativeJournalEntry,
  insertModelBudgetVersion,
  readWeeklyReviewFacts,
  requestAgentReport,
  schema,
  seedOwner,
} from '@iconweave/database';
import { createTestDatabase, type TestDatabase } from '@iconweave/database/testing';
import { ModelGateway } from '@iconweave/integrations';
import { FakeLLMProvider } from '@iconweave/integrations/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AgentReportRunner } from './runner.js';
import { WEEKLY_REVIEW_INSTRUCTIONS, WEEKLY_REVIEW_MAX_TOKENS } from './weekly-review.js';

// Rassegna settimanale della ricerca su PostgreSQL reale con un modello simulato (`FakeLLMProvider`, nessuna chiamata
// vera): dati delle iniziative dal codice, istruzioni fisse, controlli deterministici salvati con il rapporto;
// riferimento sconosciuto e azione affermata ⇒ errori gravi; iniziative sparite dopo la richiesta ⇒ negata senza
// chiamare il modello; risposta fuori schema ⇒ OUTPUT_INVALID senza nuovi tentativi. Dati riservati: modello locale.

let testDb: TestDatabase;
let connection: ReturnType<typeof createDatabase>;
let db: Database;
const A = { org: '', user: '' };
/** Lunedì 23/11/2026 alle 09:00 di Roma. */
let current = new Date('2026-11-23T08:00:00.000Z');
const clock = { now: () => current };
const provider = new FakeLLMProvider('lmstudio');
const logs: string[] = [];
const logger = { log: (m: string) => void logs.push(m), warn: (m: string) => void logs.push(m) };
let runner: AgentReportRunner;
let entryId = '';
let research: InitiativeRow;
const SECRET_NOTE = 'Nota con mario@esempio-riconoscibile.it';

async function advance(row: InitiativeRow, path: readonly string[], now: Date): Promise<InitiativeRow> {
  let current = row;
  for (const to of path) {
    const next = await db.transaction((tx) =>
      applyInitiativeTransition(tx, {
        organizationId: A.org, id: current.id, expectedVersion: current.version, from: current.status, to,
        reason: to === 'CANCELLED' ? 'Non serve più' : null, actor: { userId: A.user }, now,
      }),
    );
    if (!next) throw new Error(`Transizione ${current.status} → ${to} non applicata`);
    current = next;
  }
  return current;
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  connection = createDatabase(testDb.url, { max: 6 });
  db = connection.db;
  const seeded = await seedOwner(db, { organizationName: 'Ricerca A', email: 'ricerca-a@example.test', fullName: 'A' });
  A.org = seeded.organizationId;
  A.user = seeded.userId;
  await insertModelBudgetVersion(db, {
    organizationId: A.org, userId: A.user, version: 1, monthlyLimitEur: '100000.00', dailyLimitEur: '10000.00', perCallLimitEur: '1000.00',
    usdEurRate: '0.92', alertThresholds: [50, 80], reason: 'Tetto largo per le prove', now: new Date('2026-11-01T00:00:00.000Z'),
  });
  const [entry] = await db
    .insert(schema.modelCatalogEntries)
    .values({
      organizationId: A.org, key: 'voce-locale', label: 'Modello locale di prova', route: 'lmstudio', modelId: 'qwen-prova', routeConfig: {},
      retention: 'zero', dpa: true, inputPricePerMtok: '0', outputPricePerMtok: '0', priceCurrency: 'EUR', pricesAsOf: '2026-11-17',
      capabilities: { structured_output: true, max_context_tokens: 128_000 }, version: 1, createdBy: A.user,
    })
    .returning({ id: schema.modelCatalogEntries.id });
  entryId = entry?.id as string;
  const [agent] = await db
    .select({ id: schema.agents.id })
    .from(schema.agents)
    .where(and(eq(schema.agents.organizationId, A.org), eq(schema.agents.key, 'rnd')));
  await db.insert(schema.modelAssignments).values({
    organizationId: A.org, agentId: agent?.id as string, version: 1, primaryEntryId: entryId, effort: 'medium', createdBy: A.user,
  });
  // Una ricerca in corso con una nota (con un indirizzo che non deve uscire).
  const at = new Date('2026-11-20T09:00:00.000Z');
  const row = await db.transaction((tx) =>
    insertInitiative(tx, {
      organizationId: A.org, origin: 'owner', kind: 'research', title: 'Prova di un modello locale', objective: 'Capire se basta',
      responsibleAgentKey: 'rnd', evidence: [{ source: 'Colloqui', certainty: 'fact', note: null }], risks: [],
      alternatives: ['Non fare nulla', 'Comprarlo', 'Svilupparlo'], maxCostEur: '100.00', deadline: '2030-12-31', environment: null,
      completionCriterion: 'Venti messaggi smistati', stopRule: 'Ci si ferma oltre 100 euro', leadId: null, opportunityId: null,
      createdBy: A.user, now: at,
    }),
  );
  research = await advance(row, ['PROPOSED', 'EVALUATING', 'AUTHORIZED', 'IN_PROGRESS'], at);
  await db.transaction((tx) =>
    insertInitiativeJournalEntry(tx, {
      organizationId: A.org, initiativeId: research.id, kind: 'note', text: SECRET_NOTE, source: null, certainty: null, amountEur: null,
      spentOn: null, reversesId: null, createdBy: A.user, now: at,
    }),
  );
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

const OUTPUT: WeeklyReviewOutput = {
  summary: 'Una ricerca in corso, I1, senza spese registrate.',
  status: 'ok',
  initiatives: [{ ref: 'I1', progress: 'Una nota nel diario questa settimana.', settled: [], openHypotheses: ['Il modello locale potrebbe bastare.'], risks: [] }],
  questions: ['Quando si prova con venti messaggi?'],
  suggestions: [{ kind: 'proseguire', ref: 'I1', text: 'Proseguire con la prova.' }],
};

const request = () => requestAgentReport(db, async () => undefined, { organizationId: A.org, userId: A.user, taskKey: 'rnd.weekly_review', now: clock.now() });

describe('rassegna settimanale della ricerca', () => {
  it('completata: dati delle iniziative dal codice, istruzioni fisse, controlli superati salvati', async () => {
    const report = await request();
    const facts = await readWeeklyReviewFacts(db, { organizationId: A.org, now: clock.now() });
    expect(facts.initiatives.map((item) => [item.ref, item.initiativeId])).toEqual([['I1', research.id]]);
    provider.program({ kind: 'complete', text: JSON.stringify(OUTPUT), usage: { input: 1200, output: 300 } });
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row).toMatchObject({ status: 'completed', output: OUTPUT, region: 'local', modelEntryId: entryId, leadId: null, opportunityId: null });
    expect(row?.input).toEqual(facts);
    expect(row?.inputHash).toBe(payloadHash(row?.input));
    expect(row?.outputChecks).toEqual(checkWeeklyReview(OUTPUT, facts));
    expect(row?.outputChecks).toMatchObject({ passed: true, graveErrors: [], warnings: [] });
    const sent = provider.requests.at(-1);
    expect(sent?.system).toBe(WEEKLY_REVIEW_INSTRUCTIONS);
    expect(sent?.messages[0]?.text).toContain(`<dati>\n${canonicalJson(facts)}\n</dati>`);
    expect(sent?.maxTokens).toBe(WEEKLY_REVIEW_MAX_TOKENS);
    expect(sent?.outputSchema).toBe(weeklyReviewOutputSchema);
    for (const text of [JSON.stringify(sent), JSON.stringify(row?.input), logs.join('\n')]) expect(text).not.toContain('mario@');
    expect(logs.join('\n')).not.toContain(OUTPUT.summary);
  });

  it('riferimento sconosciuto e azione affermata ⇒ errori gravi salvati, il rapporto resta completato', async () => {
    const report = await request();
    const bad: WeeklyReviewOutput = { ...OUTPUT, summary: 'Ho fermato I4.' };
    provider.program({ kind: 'complete', text: JSON.stringify(bad) });
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row?.status).toBe('completed');
    expect(row?.outputChecks).toMatchObject({ passed: false, graveErrors: ['ACTION_CLAIM', 'UNKNOWN_REF'] });
  });

  it('campo in più nella risposta ⇒ failed OUTPUT_INVALID, nessun nuovo tentativo', async () => {
    const report = await request();
    const before = provider.requests.length;
    provider.program({ kind: 'complete', text: JSON.stringify({ ...OUTPUT, decision: 'ferma I1' }) });
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row).toMatchObject({ status: 'failed', outcomeCode: 'OUTPUT_INVALID', outputChecks: null });
    expect(provider.requests.length).toBe(before + 1);
  });

  it('iniziative sparite dopo la richiesta ⇒ negata NOTHING_TO_REVIEW senza chiamare il modello', async () => {
    const report = await request();
    // Annullata con una data di dieci giorni fa: fuori dalla settimana.
    await advance(research, ['CANCELLED'], new Date('2026-11-13T09:00:00.000Z'));
    const before = provider.requests.length;
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row).toMatchObject({ status: 'denied', outcomeCode: 'NOTHING_TO_REVIEW', input: null, output: null });
    expect(provider.requests.length).toBe(before);
    // E una nuova richiesta non nasce.
    await expect(request()).rejects.toMatchObject({ code: 'AGENT_REPORT_NOTHING_TO_REVIEW' });
  });
});
