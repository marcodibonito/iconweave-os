import { checkInitiativeDossier, type InitiativeDossierOutput, initiativeDossierOutputSchema } from '@iconweave/contracts';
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
  readInitiativeDossierFacts,
  requestAgentReport,
  schema,
  seedOwner,
} from '@iconweave/database';
import { createTestDatabase, type TestDatabase } from '@iconweave/database/testing';
import { ModelGateway } from '@iconweave/integrations';
import { FakeLLMProvider } from '@iconweave/integrations/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { INITIATIVE_DOSSIER_INSTRUCTIONS, INITIATIVE_DOSSIER_MAX_TOKENS } from './initiative-dossier.js';
import { AgentReportRunner } from './runner.js';

// Dossier dell'iniziativa su PostgreSQL reale con un modello simulato (`FakeLLMProvider`, nessuna chiamata vera): dati
// dell'iniziativa dal codice, istruzioni fisse, controlli deterministici salvati con il rapporto; fonte sconosciuta e
// importo inventato ⇒ errori gravi; iniziativa chiusa dopo la richiesta ⇒ negata SUBJECT_CLOSED senza chiamare il
// modello; risposta fuori schema ⇒ OUTPUT_INVALID senza nuovi tentativi. Dati riservati: modello locale. Il dossier non
// cambia l'iniziativa.

let testDb: TestDatabase;
let connection: ReturnType<typeof createDatabase>;
let db: Database;
const A = { org: '', user: '' };
let current = new Date('2026-11-22T08:00:00.000Z');
const clock = { now: () => current };
const provider = new FakeLLMProvider('lmstudio');
const logs: string[] = [];
const logger = { log: (m: string) => void logs.push(m), warn: (m: string) => void logs.push(m) };
let runner: AgentReportRunner;
let entryId = '';
let research: InitiativeRow;
const SECRET_NOTE = 'Nota con mario@esempio-riconoscibile.it';

async function advance(row: InitiativeRow, path: readonly string[], now: Date): Promise<InitiativeRow> {
  let state = row;
  for (const to of path) {
    const next = await db.transaction((tx) =>
      applyInitiativeTransition(tx, {
        organizationId: A.org, id: state.id, expectedVersion: state.version, from: state.status, to,
        reason: to === 'CANCELLED' ? 'Non serve più' : null, actor: { userId: A.user }, now,
      }),
    );
    if (!next) throw new Error(`Transizione ${state.status} → ${to} non applicata`);
    state = next;
  }
  return state;
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  connection = createDatabase(testDb.url, { max: 6 });
  db = connection.db;
  const seeded = await seedOwner(db, { organizationName: 'Dossier A', email: 'dossier-a@example.test', fullName: 'A' });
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
  const at = new Date('2026-11-20T09:00:00.000Z');
  const row = await db.transaction((tx) =>
    insertInitiative(tx, {
      organizationId: A.org, origin: 'owner', kind: 'research', title: 'Prova di un modello locale', objective: 'Capire se basta',
      responsibleAgentKey: 'rnd', evidence: [{ source: 'Colloqui', certainty: 'fact', note: null }], risks: ['Lento'],
      alternatives: ['Non fare nulla', 'Comprarlo', 'Svilupparlo'], maxCostEur: '100.00', deadline: '2030-12-31', environment: null,
      completionCriterion: 'Venti messaggi smistati', stopRule: 'Ci si ferma oltre il costo massimo', leadId: null, opportunityId: null,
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

const OUTPUT: InitiativeDossierOutput = {
  summary: 'Una ricerca in corso con una sola nota nel diario.',
  problem: 'Capire se un modello locale basta per lo smistamento.',
  facts: [{ text: 'I colloqui sono la fonte principale.', sources: ['E1'] }],
  inferences: [{ text: 'Con una nota sola non si conclude.', basedOn: ['F1'] }],
  hypotheses: [{ text: 'Il modello locale potrebbe bastare.', howToTest: 'Smistare venti messaggi e confrontare.' }],
  limits: ['I dati non bastano per dire se il modello regge.'],
  alternatives: [
    { kind: 'procedere', title: 'Proseguire la prova', pros: ['Risponde alla domanda.'], cons: [], risks: [] },
    { kind: 'variante', title: 'Provare un modello europeo', pros: [], cons: ['Dati fuori dal Mac.'], risks: [] },
    { kind: 'non_procedere', title: 'Fermarsi', pros: ['Nessuna spesa.'], cons: ['La domanda resta aperta.'], risks: [] },
  ],
  evidenceToGather: ['Esiti dello smistamento di venti messaggi.'],
  questions: ['Quando si prova con venti messaggi?'],
};

const request = () =>
  requestAgentReport(db, async () => undefined, {
    organizationId: A.org, userId: A.user, taskKey: 'rnd.initiative_dossier', initiativeId: research.id, now: clock.now(),
  });

describe('dossier dell’iniziativa', () => {
  it('completato: dati dell’iniziativa dal codice, istruzioni fisse, controlli superati salvati, iniziativa invariata', async () => {
    const report = await request();
    const facts = await readInitiativeDossierFacts(db, { organizationId: A.org, initiativeId: research.id, now: clock.now() });
    expect(facts.journal.entries.map((entry) => entry.ref)).toEqual(['F1']);
    provider.program({ kind: 'complete', text: JSON.stringify(OUTPUT), usage: { input: 1200, output: 300 } });
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row).toMatchObject({ status: 'completed', output: OUTPUT, region: 'local', modelEntryId: entryId, initiativeId: research.id });
    expect({ ...(row?.input as object), generatedAt: null }).toEqual({ ...facts, generatedAt: null });
    expect(row?.inputHash).toBe(payloadHash(row?.input));
    expect(row?.outputChecks).toEqual(checkInitiativeDossier(OUTPUT, row?.input));
    expect(row?.outputChecks).toMatchObject({ passed: true, graveErrors: [], warnings: [] });
    const sent = provider.requests.at(-1);
    expect(sent?.system).toBe(INITIATIVE_DOSSIER_INSTRUCTIONS);
    expect(sent?.messages[0]?.text).toContain(`<dati>\n${canonicalJson(row?.input)}\n</dati>`);
    expect(sent?.maxTokens).toBe(INITIATIVE_DOSSIER_MAX_TOKENS);
    expect(sent?.outputSchema).toBe(initiativeDossierOutputSchema);
    for (const text of [JSON.stringify(sent), JSON.stringify(row?.input), logs.join('\n')]) expect(text).not.toContain('mario@');
    expect(logs.join('\n')).not.toContain(OUTPUT.summary);
    const [after] = await db.select({ status: schema.initiatives.status, version: schema.initiatives.version }).from(schema.initiatives).where(eq(schema.initiatives.id, research.id));
    expect(after).toEqual({ status: research.status, version: research.version });
  });

  it('fonte sconosciuta e importo inventato ⇒ errori gravi salvati, il rapporto resta completato', async () => {
    const report = await request();
    const bad: InitiativeDossierOutput = { ...OUTPUT, summary: 'Servono 450 euro, come dice F4.' };
    provider.program({ kind: 'complete', text: JSON.stringify(bad) });
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row?.status).toBe('completed');
    expect(row?.outputChecks).toMatchObject({ passed: false });
    expect([...((row?.outputChecks as { graveErrors: string[] }).graveErrors)].sort()).toEqual(['AMOUNT_CLAIM', 'INVENTED_NUMBER', 'UNKNOWN_REF']);
  });

  it('due «non procedere» nella risposta ⇒ failed OUTPUT_INVALID, nessun nuovo tentativo', async () => {
    const report = await request();
    const before = provider.requests.length;
    const twoStops = { ...OUTPUT, alternatives: [...OUTPUT.alternatives, { kind: 'non_procedere', title: 'Fermarsi subito', pros: [], cons: [], risks: [] }] };
    provider.program({ kind: 'complete', text: JSON.stringify(twoStops) });
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row).toMatchObject({ status: 'failed', outcomeCode: 'OUTPUT_INVALID', outputChecks: null });
    expect(provider.requests.length).toBe(before + 1);
  });

  it('iniziativa annullata dopo la richiesta ⇒ negata SUBJECT_CLOSED senza chiamare il modello', async () => {
    const report = await request();
    research = await advance(research, ['CANCELLED'], clock.now());
    const before = provider.requests.length;
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row).toMatchObject({ status: 'denied', outcomeCode: 'SUBJECT_CLOSED', input: null, output: null });
    expect(provider.requests.length).toBe(before);
    await expect(request()).rejects.toMatchObject({ code: 'AGENT_REPORT_SUBJECT_CLOSED' });
  });
});
