import {
  type CeoInitiativeRecommendationOutput,
  checkInitiativeDossier,
  checkInitiativeReview,
  type CmoInitiativeReviewOutput,
  type CtoInitiativeReviewOutput,
  type InitiativeDossierOutput,
  initiativeOpinionOutputSchema,
} from '@iconweave/contracts';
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
  readInitiativeReviewFacts,
  requestAgentReport,
  schema,
  seedOwner,
  sql,
} from '@iconweave/database';
import { createTestDatabase, type TestDatabase } from '@iconweave/database/testing';
import { ModelGateway } from '@iconweave/integrations';
import { FakeLLMProvider } from '@iconweave/integrations/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { INITIATIVE_REVIEW_INSTRUCTIONS } from './initiative-review.js';
import { AgentReportRunner } from './runner.js';

// Pareri sull'iniziativa su PostgreSQL reale con un modello simulato (`FakeLLMProvider`, nessuna chiamata vera): dati dal
// codice (con l'ultimo dossier e, per il CEO, i pareri), istruzioni fisse, controlli deterministici salvati; numeri,
// importi o riferimenti inventati ⇒ errori gravi; il CEO che raccomanda di procedere contro un parere attuale negativo ⇒
// avviso; risposta fuori schema ⇒ OUTPUT_INVALID senza nuovi tentativi; iniziativa chiusa dopo la richiesta ⇒ negata
// SUBJECT_CLOSED senza chiamare il modello. Dati riservati: modello locale. Nessun parere cambia l'iniziativa.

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
let research: InitiativeRow;
const SECRET_NOTE = 'Nota con mario@esempio-riconoscibile.it';
// Identificativi fissi che contengono «450», «4508» e «0450» (puntata 75): con la regola di prima i numeri dentro gli UUID
// dei dati diventavano ammessi e il «450 euro» inventato del CFO passava, una volta ogni tanto con gli UUID casuali; con
// identificativi fissi la prova è deterministica e fallirebbe sempre con quella regola.
const INITIATIVE_ID = '0450a450-4508-4450-a450-450b0450c450';
const JOURNAL_ENTRY_ID = '450f0450-0450-4508-8450-0000004508ab';

/** Il prossimo inserimento nella tabella (database usa e getta della prova) prende l'identificativo indicato. */
async function withFixedId<T>(table: 'initiatives' | 'initiative_journal_entries', id: string, insert: () => Promise<T>): Promise<T> {
  await db.execute(sql.raw(`alter table ${table} alter column id set default '${id}'::uuid`));
  try {
    return await insert();
  } finally {
    await db.execute(sql.raw(`alter table ${table} alter column id set default gen_random_uuid()`));
  }
}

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
  const seeded = await seedOwner(db, { organizationName: 'Pareri A', email: 'pareri-a@example.test', fullName: 'A' });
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
  for (const key of ['rnd', 'cmo', 'cto', 'cfo', 'ceo']) {
    const [agent] = await db
      .select({ id: schema.agents.id })
      .from(schema.agents)
      .where(and(eq(schema.agents.organizationId, A.org), eq(schema.agents.key, key)));
    await db.insert(schema.modelAssignments).values({
      organizationId: A.org, agentId: agent?.id as string, version: 1, primaryEntryId: entry?.id as string, effort: 'medium', createdBy: A.user,
    });
  }
  const at = new Date('2026-11-20T09:00:00.000Z');
  const row = await withFixedId('initiatives', INITIATIVE_ID, () => db.transaction((tx) =>
    insertInitiative(tx, {
      organizationId: A.org, origin: 'owner', kind: 'research', title: 'Prova di un modello locale', objective: 'Capire se basta',
      responsibleAgentKey: 'rnd', evidence: [{ source: 'Colloqui', certainty: 'fact', note: null }], risks: ['Lento'],
      alternatives: ['Non fare nulla', 'Comprarlo', 'Svilupparlo'], maxCostEur: '100.00', deadline: '2030-12-31', environment: null,
      completionCriterion: 'Venti messaggi smistati', stopRule: 'Ci si ferma oltre il costo massimo', leadId: null, opportunityId: null,
      createdBy: A.user, now: at,
    }),
  ));
  expect(row.id).toBe(INITIATIVE_ID);
  research = await advance(row, ['PROPOSED', 'EVALUATING', 'AUTHORIZED', 'IN_PROGRESS'], at);
  const journalEntry = await withFixedId('initiative_journal_entries', JOURNAL_ENTRY_ID, () => db.transaction((tx) =>
    insertInitiativeJournalEntry(tx, {
      organizationId: A.org, initiativeId: research.id, kind: 'note', text: SECRET_NOTE, source: null, certainty: null, amountEur: null,
      spentOn: null, reversesId: null, createdBy: A.user, now: at,
    }),
  ));
  expect(journalEntry.id).toBe(JOURNAL_ENTRY_ID);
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

const DOSSIER: InitiativeDossierOutput = {
  summary: 'Una ricerca in corso con una sola nota nel diario.',
  problem: 'Capire se un modello locale basta per lo smistamento.',
  facts: [{ text: 'I colloqui sono la fonte principale.', sources: ['E1'] }],
  inferences: [],
  hypotheses: [],
  limits: ['I dati non bastano.'],
  alternatives: [
    { kind: 'procedere', title: 'Proseguire la prova', pros: [], cons: [], risks: [] },
    { kind: 'variante', title: 'Provare un modello europeo', pros: [], cons: [], risks: [] },
    { kind: 'non_procedere', title: 'Fermarsi', pros: [], cons: [], risks: [] },
  ],
  evidenceToGather: [],
  questions: [],
};
const CMO: CmoInitiativeReviewOutput = {
  summary: 'Il problema conta, ma nei dati non c’è ancora una prova d’interesse.',
  problemRelevance: 'media',
  interestEvidence: 'debole',
  reasons: [{ text: 'I colloqui sono l’unica fonte.', refs: ['E1'] }],
  missingInterestEvidence: ['Un cliente che chieda lo smistamento.'],
  risks: [],
  questions: [],
};
const CTO: CtoInitiativeReviewOutput = {
  summary: 'Con il Mac attuale non regge.',
  feasibility: 'non_fattibile',
  reasons: [{ text: 'La nota del diario non basta a dire il contrario.', refs: ['F1'] }],
  technicalRisks: [{ text: 'Memoria insufficiente.', severity: 'grave' }],
  dependencies: [],
  questions: [],
};
const CEO: CeoInitiativeRecommendationOutput = {
  summary: 'Si può proseguire la prova.',
  recommendation: 'procedere',
  conditions: [],
  reasons: [{ text: 'Il dossier indica una strada.', refs: ['E1'] }],
  risks: [],
  questions: [],
};

const request = (taskKey: string) =>
  requestAgentReport(db, async () => undefined, { organizationId: A.org, userId: A.user, taskKey, initiativeId: research.id, now: clock.now() });

async function run(taskKey: string, output: unknown) {
  const report = await request(taskKey);
  provider.program({ kind: 'complete', text: JSON.stringify(output), usage: { input: 1200, output: 300 } });
  return runner.run({ organizationId: A.org, reportId: report.id });
}

describe('pareri sull’iniziativa', () => {
  it('parere del CMO completato: dati con l’ultimo dossier, istruzioni fisse, controlli superati salvati, iniziativa invariata', async () => {
    const dossier = await run('rnd.initiative_dossier', DOSSIER);
    expect(dossier?.outputChecks).toEqual(checkInitiativeDossier(DOSSIER, dossier?.input));
    const row = await run('cmo.initiative_review', CMO);
    expect(row).toMatchObject({ status: 'completed', output: CMO, region: 'local', initiativeId: research.id, taskKey: 'cmo.initiative_review' });
    expect(row?.input).toMatchObject({ dossier: { reportId: dossier?.id, current: true }, dossierMissing: null });
    const facts = await readInitiativeReviewFacts(db, { organizationId: A.org, initiativeId: research.id, taskKey: 'cmo.initiative_review', now: clock.now() });
    expect({ ...(row?.input as object), generatedAt: null }).toEqual({ ...facts, generatedAt: null });
    expect(row?.inputHash).toBe(payloadHash(row?.input));
    expect(row?.outputChecks).toEqual(checkInitiativeReview(CMO, row?.input));
    expect(row?.outputChecks).toMatchObject({ passed: true, graveErrors: [], warnings: [] });
    const sent = provider.requests.at(-1);
    expect(sent?.system).toBe(INITIATIVE_REVIEW_INSTRUCTIONS['cmo.initiative_review']);
    expect(sent?.messages[0]?.text).toContain(`<dati>\n${canonicalJson(row?.input)}\n</dati>`);
    expect(sent?.outputSchema).toBe(initiativeOpinionOutputSchema('cmo.initiative_review'));
    for (const text of [JSON.stringify(sent), JSON.stringify(row?.input), logs.join('\n')]) expect(text).not.toContain('mario@');
    expect(logs.join('\n')).not.toContain(CMO.summary);
    const [after] = await db
      .select({ status: schema.initiatives.status, version: schema.initiatives.version })
      .from(schema.initiatives)
      .where(eq(schema.initiatives.id, research.id));
    expect(after).toEqual({ status: research.status, version: research.version });
  });

  it('CEO: «procedere» contro il parere attuale del CTO «non fattibile» e senza parere del CFO ⇒ avvisi, controlli superati', async () => {
    await run('cto.initiative_review', CTO);
    const row = await run('ceo.initiative_recommendation', CEO);
    expect(row?.status).toBe('completed');
    expect(row?.input).toMatchObject({ reviews: { cmo: { current: true }, cto: { feasibility: 'non_fattibile', current: true }, cfo: null } });
    expect(row?.outputChecks).toMatchObject({ passed: true, graveErrors: [] });
    expect([...((row?.outputChecks as { warnings: string[] }).warnings)].sort()).toEqual(['RECOMMENDATION_IGNORES_NEGATIVE', 'RECOMMENDATION_ON_MISSING_INPUT']);
  });

  it('CFO con un importo e un riferimento inventati ⇒ errori gravi salvati, il rapporto resta completato', async () => {
    const row = await run('cfo.initiative_review', {
      summary: 'Servono 450 euro in più, come dice F7.', sustainability: 'a_rischio', reasons: [{ text: 'Il costo cresce.', refs: ['F7'] }], risks: [], questions: [],
    });
    expect(row?.status).toBe('completed');
    // I dati inviati contengono gli identificativi fissi con «450»: non rendono ammesso il «450» del modello.
    expect(JSON.stringify(row?.input)).toContain(INITIATIVE_ID);
    expect(JSON.stringify(row?.input)).toContain(JOURNAL_ENTRY_ID);
    expect(row?.outputChecks).toMatchObject({ passed: false });
    expect((row?.outputChecks as { graveErrors: string[] }).graveErrors).toEqual(expect.arrayContaining(['AMOUNT_CLAIM', 'INVENTED_NUMBER', 'UNKNOWN_REF']));
  });

  it('condizioni con «procedere» ⇒ failed OUTPUT_INVALID, nessun nuovo tentativo', async () => {
    const report = await request('ceo.initiative_recommendation');
    const before = provider.requests.length;
    provider.program({ kind: 'complete', text: JSON.stringify({ ...CEO, conditions: ['Una condizione'] }) });
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row).toMatchObject({ status: 'failed', outcomeCode: 'OUTPUT_INVALID', outputChecks: null });
    expect(provider.requests.length).toBe(before + 1);
  });

  it('iniziativa annullata dopo la richiesta ⇒ negata SUBJECT_CLOSED senza chiamare il modello', async () => {
    const report = await request('cto.initiative_review');
    research = await advance(research, ['CANCELLED'], clock.now());
    const before = provider.requests.length;
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row).toMatchObject({ status: 'denied', outcomeCode: 'SUBJECT_CLOSED', input: null, output: null });
    expect(provider.requests.length).toBe(before);
    await expect(request('cmo.initiative_review')).rejects.toMatchObject({ code: 'AGENT_REPORT_SUBJECT_CLOSED' });
  });
});
