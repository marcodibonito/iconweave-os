import { randomBytes } from 'node:crypto';
import {
  ceoInitiativeRecommendationFactsSchema,
  type CeoInitiativeRecommendationFacts,
  type CfoInitiativeReviewFacts,
  checkInitiativeDossier,
  checkInitiativeReview,
  type CmoInitiativeReviewOutput,
  type CtoInitiativeReviewOutput,
  INITIATIVE_OPINION_TASK_KEYS,
  type InitiativeDossierOutput,
  type InitiativeReviewFacts,
  initiativeReviewFactsSchema,
} from '@iconweave/contracts';
import { addDays, payloadHash, romeDate } from '@iconweave/core';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  AgentReportError,
  applyInitiativeTransition,
  createDatabase,
  type Database,
  INITIATIVE_REVIEW_READ_TRANSACTION,
  InitiativeDossierSubjectClosed,
  InitiativeDossierSubjectMissing,
  type InitiativeContent,
  type InitiativeRow,
  insertInitiative,
  insertInitiativeJournalEntry,
  readInitiativeDossierFacts,
  readInitiativeReviewFacts,
  recordDeniedModelCall,
  requestAgentReport,
} from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Pareri sull'iniziativa (migrazione 0047) su PostgreSQL reale: l'iniziativa è obbligatoria per i quattro compiti e
// vietata altrove, mai pianificati, un solo rapporto in corso per azienda, compito e iniziativa, controlli obbligatori,
// riferimento manuale; richiesta; dati inviati (base del dossier, ultimo dossier con i controlli superati e la sua
// attualità, ricerca attiva per il CFO, pareri, altre iniziative e tetti per il CEO, testi degli altri agenti ripuliti).

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;

interface Org {
  org: string;
  user: string;
  agents: Record<string, string>;
  entry: string;
}
const noSend = async () => undefined;
const NOW = new Date(Math.floor(Date.now() / 1000) * 1000);
const TODAY = romeDate(NOW);
const at = (seconds: number) => new Date(NOW.getTime() + seconds * 1000);

async function freshOrg(): Promise<Org> {
  const seeded = await seedOwner(db, {
    organizationName: `Pareri ${randomBytes(3).toString('hex')}`,
    email: `${randomBytes(4).toString('hex')}@example.test`,
    fullName: 'X',
  });
  const owner: Org = { org: seeded.organizationId, user: seeded.userId, agents: {}, entry: '' };
  const rows = await sql`select key, id from agents where organization_id = ${owner.org}`;
  for (const row of rows) owner.agents[row.key as string] = row.id as string;
  const [entry] = await sql`
    insert into model_catalog_entries (organization_id, key, label, route, model_id, route_config, retention, dpa,
      input_price_per_mtok, output_price_per_mtok, price_currency, prices_as_of, capabilities, active, version, created_by)
    values (${owner.org}, ${`voce-${randomBytes(4).toString('hex')}`}, 'Modello di prova', 'anthropic_bedrock', 'eu.anthropic.claude-opus-5-5',
      '{"awsRegion": "eu-west-1"}'::jsonb, 'standard', true, '5', '25', 'USD', '2026-11-17',
      '{"structured_output": true, "max_context_tokens": 1000000}'::jsonb, true, 1, ${owner.user})
    returning id`;
  owner.entry = entry?.id as string;
  return owner;
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 4, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 4 });
  db = connection.db;
  closeDb = connection.close;
});

afterAll(async () => {
  await sql?.end();
  await closeDb?.();
  await testDb?.drop();
});

async function rejection(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    const inner = (error as { cause?: unknown }).cause ?? error;
    const { message, constraint_name: constraint } = inner as { message?: string; constraint_name?: string };
    return `${message ?? ''} ${constraint ?? ''}`;
  }
  throw new Error('Nessun errore: era atteso un rifiuto');
}

const READY: InitiativeContent = {
  title: 'Prova di un modello locale',
  objective: 'Capire se basta per lo smistamento',
  responsibleAgentKey: 'rnd',
  evidence: [{ source: 'Colloqui', certainty: 'fact', note: null }],
  risks: ['Lento sul Mac'],
  alternatives: ['Non fare nulla', 'Comprarlo', 'Svilupparlo'],
  maxCostEur: '100.00',
  deadline: addDays(TODAY, 10),
  environment: 'Mac del worker',
  completionCriterion: 'Venti messaggi smistati',
  stopRule: 'Ci si ferma oltre il costo massimo',
  leadId: null,
  opportunityId: null,
};

async function advance(owner: Org, row: InitiativeRow, path: readonly string[]): Promise<InitiativeRow> {
  let current = row;
  for (const to of path) {
    const reason = ['REJECTED', 'BLOCKED', 'CANCELLED'].includes(to) ? 'Motivo' : null;
    const next = await db.transaction((tx) =>
      applyInitiativeTransition(tx, {
        organizationId: owner.org, id: current.id, expectedVersion: current.version, from: current.status, to, reason,
        actor: { userId: owner.user }, now: NOW,
      }),
    );
    if (!next) throw new Error(`Transizione ${current.status} → ${to} non applicata`);
    current = next;
  }
  return current;
}

const OPEN = ['PROPOSED', 'EVALUATING', 'AUTHORIZED', 'IN_PROGRESS'] as const;

async function initiative(owner: Org, path: readonly string[], fields: Partial<InitiativeContent> & { kind?: 'research' | 'strategic' } = {}) {
  const { kind = 'research', ...content } = fields;
  const row = await db.transaction((tx) =>
    insertInitiative(tx, { ...READY, ...content, organizationId: owner.org, origin: 'owner', kind, createdBy: owner.user, now: NOW }),
  );
  return advance(owner, row, path);
}

const note = (owner: Org, ini: { id: string }, now: Date) =>
  db.transaction((tx) =>
    insertInitiativeJournalEntry(tx, {
      organizationId: owner.org, initiativeId: ini.id, kind: 'note', text: 'Avanzamento', source: null, certainty: null, amountEur: null,
      spentOn: null, reversesId: null, createdBy: owner.user, now,
    }),
  );

const agentOf = (taskKey: string) => taskKey.split('.')[0] as string;
const reportRow = (owner: Org, taskKey: string, fields: Record<string, unknown> = {}) => ({
  organization_id: owner.org, agent_id: owner.agents[agentOf(taskKey)] as string, task_key: taskKey, requested_by: owner.user,
  requested_at: new Date(NOW.getTime() - 120_000), origin: 'manual', ...fields,
});

/** Un rapporto completato con i dati, la risposta e i controlli indicati (riga in coda → in corso → completata). */
async function completed(owner: Org, taskKey: string, initiativeId: string, input: unknown, output: unknown, checks: unknown, finishedAt: Date) {
  const [report] = await sql`insert into agent_reports ${sql(reportRow(owner, taskKey, { initiative_id: initiativeId }))} returning id`;
  const id = report?.id as string;
  await sql`update agent_reports set ${sql({
    status: 'running', started_at: new Date(finishedAt.getTime() - 1000), lease_until: new Date(Date.now() + 60_000),
    input: sql.json(input as never), input_hash: payloadHash(input),
  } as never)} where id = ${id}`;
  const call = await recordDeniedModelCall(db, {
    organizationId: owner.org, agentKey: agentOf(taskKey), taskKey, denyCode: 'MODEL_NOT_ASSIGNED', agentId: owner.agents[agentOf(taskKey)] as string,
    now: new Date(),
  });
  await sql`update agent_reports set ${sql({
    status: 'completed', finished_at: finishedAt, lease_until: null, output: sql.json(output as never),
    output_checks: checks === null ? null : sql.json(checks as never), model_call_ids: [call], model_entry_id: owner.entry, region: 'eu',
    forced: false, estimated_cost: '0.0100', currency: 'USD',
  } as never)} where id = ${id}`;
  return id;
}

const DOSSIER_OUTPUT: InitiativeDossierOutput = {
  summary: 'Sintesi del dossier.', problem: 'Il problema.', facts: [{ text: 'Colloqui fatti.', sources: ['E1'] }], inferences: [], hypotheses: [],
  limits: ['I dati non bastano.'],
  alternatives: [
    { kind: 'procedere', title: 'Avanti', pros: [], cons: [], risks: [] },
    { kind: 'variante', title: 'Altra strada', pros: [], cons: [], risks: [] },
    { kind: 'non_procedere', title: 'Fermarsi', pros: [], cons: [], risks: [] },
  ],
  evidenceToGather: [], questions: [],
};
const CMO_OUTPUT: CmoInitiativeReviewOutput = {
  summary: 'Scrivere a mario@esempio-riconoscibile.it per il problema.', problemRelevance: 'media', interestEvidence: 'assente',
  reasons: [{ text: 'Nessun cliente sentito.', refs: [] }], missingInterestEvidence: ['Un colloquio.'], risks: [], questions: [],
};
const CTO_OUTPUT: CtoInitiativeReviewOutput = {
  summary: 'Fattibile.', feasibility: 'non_fattibile', reasons: [{ text: 'Il Mac è lento.', refs: ['E1'] }],
  technicalRisks: [{ text: 'Memoria.', severity: 'grave' }], dependencies: ['Un modello locale.'], questions: [],
};
const CFO_OUTPUT = { summary: 'Regge.', sustainability: 'sostenibile', reasons: [{ text: 'Dentro il costo massimo.', refs: [] }], risks: [], questions: [] };
const PASSED = { results: [], graveErrors: [], warnings: [], passed: true };
const FAILED = { results: [], graveErrors: ['INVENTED_NUMBER'], warnings: [], passed: false };

async function requestError(promise: Promise<unknown>): Promise<string> {
  const error = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(AgentReportError);
  return (error as AgentReportError).code;
}

describe('migrazione 0047: vincoli', () => {
  it('iniziativa obbligatoria per i quattro pareri; mai pianificati; uno in corso per compito e iniziativa', async () => {
    const A = await freshOrg();
    const ini = await initiative(A, OPEN);
    for (const taskKey of INITIATIVE_OPINION_TASK_KEYS) {
      expect(await rejection(sql`insert into agent_reports ${sql(reportRow(A, taskKey))}`)).toMatch(/agent_reports_subject_ck/);
      expect(
        await rejection(sql`insert into agent_reports ${sql(reportRow(A, taskKey, { initiative_id: ini.id, origin: 'scheduled', scheduled_for: TODAY }))}`),
      ).toMatch(/pianificat|subject_origin_ck/);
      const [row] = await sql`insert into agent_reports ${sql(reportRow(A, taskKey, { initiative_id: ini.id }))} returning status`;
      expect(row?.status).toBe('queued');
      expect(await rejection(sql`insert into agent_reports ${sql(reportRow(A, taskKey, { initiative_id: ini.id }))}`)).toMatch(
        /agent_reports_active_initiative_uq/,
      );
      // Le pianificazioni non ammettono il compito.
      expect(
        await rejection(
          sql`insert into agent_report_schedules ${sql({ organization_id: A.org, task_key: taskKey, version: 1, enabled: true, run_minute: 540, weekdays: [1], created_by: A.user })}`,
        ),
      ).toMatch(/task_key_ck/);
    }
    // Il compito è dell'agente del prefisso.
    expect(
      await rejection(sql`insert into agent_reports ${sql({ ...reportRow(A, 'cmo.initiative_review', { initiative_id: ini.id }), agent_id: A.agents.cto as string })}`),
    ).toMatch(/non è dell'agente/);
  });

  it('controlli obbligatori al completamento; riferimento del lavoro manuale ammesso', async () => {
    const A = await freshOrg();
    const ini = await initiative(A, OPEN);
    for (const [index, taskKey] of INITIATIVE_OPINION_TASK_KEYS.entries()) {
      const output = taskKey === 'cfo.initiative_review' ? CFO_OUTPUT : taskKey === 'cto.initiative_review' ? CTO_OUTPUT : CMO_OUTPUT;
      expect(await rejection(completed(A, taskKey, ini.id, { schemaVersion: 1 }, output, null, at(index)))).toMatch(/agent_reports_output_checks_ck/);
      await sql`update agent_reports set status = 'failed', finished_at = started_at + interval '1 second', lease_until = null, outcome_code = 'OUTPUT_INVALID'
        where organization_id = ${A.org} and task_key = ${taskKey} and status = 'running'`;
      await completed(A, taskKey, ini.id, { schemaVersion: 1 }, output, PASSED, at(index));
      await sql`insert into manual_baseline_versions ${sql({
        organization_id: A.org, task_key: taskKey, version: 1, minutes_per_result: 60, currency: 'EUR', sample: 'Tre pareri', reason: 'Prova', created_by: A.user,
      })}`;
    }
  });
});

describe('richiesta dei pareri', () => {
  it('iniziativa obbligatoria, nella stessa azienda, non chiusa; i compiti sono indipendenti fra loro', async () => {
    const A = await freshOrg();
    const B = await freshOrg();
    const ini = await initiative(A, ['PROPOSED']);
    const closed = await initiative(A, ['CANCELLED']);
    const foreign = await initiative(B, OPEN);
    for (const taskKey of INITIATIVE_OPINION_TASK_KEYS) {
      const base = { organizationId: A.org, userId: A.user, taskKey, now: NOW };
      expect(await requestError(requestAgentReport(db, noSend, base))).toBe('AGENT_REPORT_SUBJECT_REQUIRED');
      expect(await requestError(requestAgentReport(db, noSend, { ...base, initiativeId: foreign.id }))).toBe('AGENT_REPORT_SUBJECT_NOT_FOUND');
      expect(await requestError(requestAgentReport(db, noSend, { ...base, initiativeId: closed.id }))).toBe('AGENT_REPORT_SUBJECT_CLOSED');
      const row = await requestAgentReport(db, noSend, { ...base, initiativeId: ini.id });
      expect(row).toMatchObject({ taskKey, initiativeId: ini.id, origin: 'manual', status: 'queued' });
      expect(await requestError(requestAgentReport(db, noSend, { ...base, initiativeId: ini.id }))).toBe('AGENT_REPORT_PENDING');
      expect(
        await requestError(requestAgentReport(db, noSend, { organizationId: A.org, userId: A.user, taskKey, origin: 'scheduled', now: NOW } as never)),
      ).toMatch(/AGENT_REPORT_/);
    }
  });
});

describe('dati dei pareri', () => {
  it('base del dossier; nessun dossier ⇒ NONE, solo con errori gravi ⇒ NOT_PASSED, superato dal diario ⇒ non attuale', async () => {
    const A = await freshOrg();
    const ini = await initiative(A, OPEN);
    const read = (taskKey: (typeof INITIATIVE_OPINION_TASK_KEYS)[number], now = at(100)) =>
      readInitiativeReviewFacts(db, { organizationId: A.org, initiativeId: ini.id, taskKey, now });

    const empty = (await read('cmo.initiative_review')) as InitiativeReviewFacts;
    expect(initiativeReviewFactsSchema.parse(empty)).toEqual(empty);
    expect(empty).toMatchObject({ dossier: null, dossierMissing: 'NONE' });
    const dossierFacts = await readInitiativeDossierFacts(db, { organizationId: A.org, initiativeId: ini.id, now: at(1) });
    const { dossier: _d, dossierMissing: _m, ...base } = empty;
    expect({ ...base, generatedAt: dossierFacts.generatedAt }).toEqual(dossierFacts);

    await completed(A, 'rnd.initiative_dossier', ini.id, dossierFacts, DOSSIER_OUTPUT, FAILED, at(2));
    expect(await read('cto.initiative_review')).toMatchObject({ dossier: null, dossierMissing: 'NOT_PASSED' });

    const dossierId = await completed(A, 'rnd.initiative_dossier', ini.id, dossierFacts, DOSSIER_OUTPUT, checkInitiativeDossier(DOSSIER_OUTPUT, dossierFacts), at(3));
    const withDossier = (await read('cto.initiative_review')) as InitiativeReviewFacts;
    expect(withDossier.dossierMissing).toBeNull();
    expect(withDossier.dossier).toMatchObject({
      reportId: dossierId, current: true, staleBecause: [], summary: 'Sintesi del dossier.', facts: [{ text: 'Colloqui fatti.', sources: ['E1'] }],
    });
    expect(withDossier.dossier?.alternatives.map((item) => item.kind)).toEqual(['procedere', 'variante', 'non_procedere']);

    await note(A, ini, at(4));
    const later = (await read('cmo.initiative_review')) as InitiativeReviewFacts;
    expect(later.dossier).toMatchObject({ reportId: dossierId, current: false, staleBecause: ['JOURNAL_CHANGED'] });
  });

  it('CFO: le iniziative di ricerca attive rispetto al tetto proposto', async () => {
    const A = await freshOrg();
    const ini = await initiative(A, OPEN);
    await initiative(A, OPEN);
    await initiative(A, ['PROPOSED']);
    const facts = (await readInitiativeReviewFacts(db, { organizationId: A.org, initiativeId: ini.id, taskKey: 'cfo.initiative_review', now: at(10) })) as CfoInitiativeReviewFacts;
    expect(facts.research).toEqual({ active: 2, cap: 2, capProposed: true, includesThis: true });
    expect(facts.spending).toMatchObject({ maxCostEur: '100.00', spentEur: '0.00' });
  });

  it('CEO: i tre pareri solo con i controlli superati, attualità sul dossier, testi ripuliti, altre iniziative e tetti', async () => {
    const A = await freshOrg();
    const ini = await initiative(A, OPEN);
    await initiative(A, ['PROPOSED'], { kind: 'strategic' });
    await initiative(A, ['CANCELLED']);
    const readCeo = async (now: Date) =>
      (await readInitiativeReviewFacts(db, { organizationId: A.org, initiativeId: ini.id, taskKey: 'ceo.initiative_recommendation', now })) as CeoInitiativeRecommendationFacts;

    const none = await readCeo(at(10));
    expect(none.reviews).toEqual({ cmo: null, cto: null, cfo: null });
    expect(none.reviewsMissing).toEqual({ cmo: 'NONE', cto: 'NONE', cfo: 'NONE' });
    expect(none.otherInitiatives).toEqual({ total: 1, byStatus: [{ code: 'PROPOSED', count: 1 }], byKind: [{ code: 'strategic', count: 1 }] });
    expect(none.caps).toEqual({
      dailyInitiativeCap: { limit: 3, proposed: true, usedToday: 0 },
      concurrentResearchCap: { limit: 2, proposed: true, active: 1 },
    });

    const dossierFacts = await readInitiativeDossierFacts(db, { organizationId: A.org, initiativeId: ini.id, now: at(11) });
    const dossierId = await completed(A, 'rnd.initiative_dossier', ini.id, dossierFacts, DOSSIER_OUTPUT, PASSED, at(12));
    const reviewInput = (await readInitiativeReviewFacts(db, { organizationId: A.org, initiativeId: ini.id, taskKey: 'cmo.initiative_review', now: at(13) })) as InitiativeReviewFacts;
    expect(reviewInput.dossier?.reportId).toBe(dossierId);
    const cmoId = await completed(A, 'cmo.initiative_review', ini.id, reviewInput, CMO_OUTPUT, checkInitiativeReview(CMO_OUTPUT, reviewInput), at(14));
    await completed(A, 'cto.initiative_review', ini.id, reviewInput, CTO_OUTPUT, PASSED, at(15));
    await completed(A, 'cfo.initiative_review', ini.id, reviewInput, CFO_OUTPUT, FAILED, at(16));

    const facts = await readCeo(at(20));
    expect(ceoInitiativeRecommendationFactsSchema.parse(facts)).toEqual(facts);
    expect(facts.reviews.cmo).toMatchObject({ reportId: cmoId, current: true, interestEvidence: 'assente', problemRelevance: 'media' });
    expect(facts.reviews.cmo?.summary).not.toContain('@');
    expect(facts.reviews.cto).toMatchObject({ current: true, feasibility: 'non_fattibile', technicalRisks: [{ text: 'Memoria.', severity: 'grave' }] });
    expect(facts.reviews.cfo).toBeNull();
    expect(facts.reviewsMissing).toEqual({ cmo: null, cto: null, cfo: 'NOT_PASSED' });
    expect(JSON.stringify(facts)).not.toContain('mario@');

    // Un dossier nuovo rende i pareri non attuali (scritti su un altro dossier).
    const newer = await completed(A, 'rnd.initiative_dossier', ini.id, dossierFacts, DOSSIER_OUTPUT, PASSED, at(21));
    const after = await readCeo(at(22));
    expect(after.dossier?.reportId).toBe(newer);
    expect(after.reviews.cmo).toMatchObject({ current: false, staleBecause: ['DOSSIER_CHANGED'] });
  });

  it('iniziativa di un’altra azienda ⇒ mancante; chiusa ⇒ chiusa; una transazione di sola lettura', async () => {
    const A = await freshOrg();
    const B = await freshOrg();
    const foreign = await initiative(B, OPEN);
    const closed = await initiative(A, ['PROPOSED', 'EVALUATING', 'REJECTED']);
    for (const taskKey of INITIATIVE_OPINION_TASK_KEYS) {
      await expect(readInitiativeReviewFacts(db, { organizationId: A.org, initiativeId: foreign.id, taskKey, now: NOW })).rejects.toBeInstanceOf(
        InitiativeDossierSubjectMissing,
      );
      await expect(readInitiativeReviewFacts(db, { organizationId: A.org, initiativeId: closed.id, taskKey, now: NOW })).rejects.toBeInstanceOf(
        InitiativeDossierSubjectClosed,
      );
    }
    expect(INITIATIVE_REVIEW_READ_TRANSACTION).toEqual({ isolationLevel: 'repeatable read', accessMode: 'read only' });
  });
});
