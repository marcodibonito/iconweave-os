import { randomBytes } from 'node:crypto';
import { checkInitiativeDossier, type InitiativeDossierOutput, initiativeDossierFactsSchema } from '@iconweave/contracts';
import { addDays, payloadHash, romeDate, spendingFromTotals } from '@iconweave/core';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  AgentReportError,
  applyInitiativeTransition,
  createDatabase,
  type Database,
  EMPTY_SPENDING_SUMS,
  fitInitiativeDossierFacts,
  INITIATIVE_DOSSIER_READ_TRANSACTION,
  initiativeDossierFactsBytes,
  InitiativeDossierSubjectClosed,
  InitiativeDossierSubjectMissing,
  type InitiativeContent,
  type InitiativeRow,
  insertInitiative,
  insertInitiativeJournalEntry,
  readInitiativeDossierFacts,
  readInitiativeDossierSubject,
  readInitiativeSpendingSums,
  recordDeniedModelCall,
  requestAgentReport,
} from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Dossier dell'iniziativa (migrazione 0046) su PostgreSQL reale: `agent_reports.initiative_id` con la chiave esterna
// composta, obbligatoria per il compito e vietata per gli altri, mai pianificata, immutabile; un solo dossier in corso per
// iniziativa; controlli obbligatori; riferimento manuale; richiesta; dati inviati (forma chiusa, riferimenti, testi
// ripuliti, spese solo nei totali e uguali al diario, tetti, altra azienda e iniziativa chiusa).

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;

interface Org {
  org: string;
  user: string;
  agents: Record<string, string>;
}
const TASK = 'rnd.initiative_dossier';
const OWNER_NAME = 'Ottavio Riconoscibile';
const noSend = async () => undefined;
const NOW = new Date(Math.floor(Date.now() / 1000) * 1000);
const TODAY = romeDate(NOW);

async function freshOrg(fullName = 'X'): Promise<Org> {
  const seeded = await seedOwner(db, {
    organizationName: `Dossier ${randomBytes(3).toString('hex')}`,
    email: `${randomBytes(4).toString('hex')}@example.test`,
    fullName,
  });
  const owner: Org = { org: seeded.organizationId, user: seeded.userId, agents: {} };
  const rows = await sql`select key, id from agents where organization_id = ${owner.org}`;
  for (const row of rows) owner.agents[row.key as string] = row.id as string;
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
  evidence: [
    { source: 'Colloqui', certainty: 'fact', note: null },
    { source: 'Impressione', certainty: 'hypothesis', note: 'Da verificare' },
  ],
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
    const report =
      to === 'COMPLETED' ? { outcome: 'goal_met', actualCostEur: '10.00', decision: 'stop', report: 'Fatto.', reviewedBy: owner.user } : undefined;
    const next = await db.transaction((tx) =>
      applyInitiativeTransition(tx, {
        organizationId: owner.org, id: current.id, expectedVersion: current.version, from: current.status, to, reason,
        actor: { userId: owner.user }, report, now: NOW,
      }),
    );
    if (!next) throw new Error(`Transizione ${current.status} → ${to} non applicata`);
    current = next;
  }
  return current;
}

const OPEN = ['PROPOSED', 'EVALUATING', 'AUTHORIZED', 'IN_PROGRESS'] as const;

async function initiative(owner: Org, path: readonly string[], fields: Partial<InitiativeContent> = {}): Promise<InitiativeRow> {
  const row = await db.transaction((tx) =>
    insertInitiative(tx, { ...READY, ...fields, organizationId: owner.org, origin: 'owner', kind: 'research', createdBy: owner.user, now: NOW }),
  );
  return advance(owner, row, path);
}

const journal = (
  owner: Org,
  ini: { id: string },
  fields: { kind?: string; text?: string; source?: string | null; certainty?: string | null; amountEur?: string | null; spentOn?: string | null; reversesId?: string | null; now?: Date } = {},
) =>
  db.transaction((tx) =>
    insertInitiativeJournalEntry(tx, {
      organizationId: owner.org,
      initiativeId: ini.id,
      kind: (fields.kind ?? 'note') as 'note',
      text: fields.text ?? 'Avanzamento',
      source: fields.source ?? null,
      certainty: (fields.certainty ?? null) as null,
      amountEur: fields.amountEur ?? null,
      spentOn: fields.spentOn ?? null,
      reversesId: fields.reversesId ?? null,
      createdBy: owner.user,
      now: fields.now ?? NOW,
    }),
  );

const reportRow = (owner: Org, fields: Record<string, unknown> = {}) => ({
  organization_id: owner.org, agent_id: owner.agents.rnd as string, task_key: TASK, requested_by: owner.user,
  requested_at: new Date(NOW.getTime() - 120_000), origin: 'manual', ...fields,
});

async function requestError(promise: Promise<unknown>): Promise<string> {
  const error = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(AgentReportError);
  return (error as AgentReportError).code;
}

describe('migrazione 0046: vincoli', () => {
  it('iniziativa obbligatoria per il dossier e vietata per gli altri compiti; chiave esterna nella stessa azienda', async () => {
    const A = await freshOrg();
    const B = await freshOrg();
    const ini = await initiative(A, OPEN);
    const other = await initiative(B, OPEN);
    expect(await rejection(sql`insert into agent_reports ${sql(reportRow(A))}`)).toMatch(/agent_reports_subject_ck/);
    expect(await rejection(sql`insert into agent_reports ${sql(reportRow(A, { task_key: 'rnd.weekly_review', initiative_id: ini.id }))}`)).toMatch(
      /agent_reports_subject_ck/,
    );
    expect(await rejection(sql`insert into agent_reports ${sql(reportRow(A, { initiative_id: other.id }))}`)).toMatch(/agent_reports_initiative_id_fkey/);
    const [row] = await sql`insert into agent_reports ${sql(reportRow(A, { initiative_id: ini.id }))} returning id, status`;
    expect(row?.status).toBe('queued');
  });

  it('mai pianificato; un solo dossier in corso per iniziativa; i compiti senza soggetto restano indipendenti', async () => {
    const A = await freshOrg();
    const one = await initiative(A, OPEN);
    const two = await initiative(A, ['PROPOSED']);
    expect(await rejection(sql`insert into agent_reports ${sql(reportRow(A, { initiative_id: one.id, origin: 'scheduled', scheduled_for: TODAY }))}`)).toMatch(
      /pianificat|subject_origin_ck/,
    );
    await sql`insert into agent_reports ${sql(reportRow(A, { initiative_id: one.id }))}`;
    expect(await rejection(sql`insert into agent_reports ${sql(reportRow(A, { initiative_id: one.id }))}`)).toMatch(/agent_reports_active_initiative_uq/);
    await sql`insert into agent_reports ${sql(reportRow(A, { initiative_id: two.id }))}`;
    await sql`insert into agent_reports ${sql(reportRow(A, { task_key: 'rnd.weekly_review' }))}`;
    expect(await rejection(sql`insert into agent_reports ${sql(reportRow(A, { task_key: 'rnd.weekly_review' }))}`)).toMatch(/agent_reports_active_uq/);
    const indexes = await sql`select indexname from pg_indexes where tablename = 'agent_reports' and indexname like 'agent_reports_%initiative%'`;
    expect(indexes.map((index) => index.indexname).sort()).toEqual(['agent_reports_active_initiative_uq', 'agent_reports_initiative_idx']);
  });

  it('l’iniziativa non cambia; controlli obbligatori al completamento; riferimento manuale ammesso', async () => {
    const A = await freshOrg();
    const ini = await initiative(A, OPEN);
    const other = await initiative(A, ['PROPOSED']);
    const [report] = await sql`insert into agent_reports ${sql(reportRow(A, { initiative_id: ini.id }))} returning id`;
    const id = report?.id as string;
    expect(await rejection(sql`update agent_reports set status = 'running', initiative_id = ${other.id} where id = ${id}`)).toMatch(/identità/);
    const INPUT = { schemaVersion: 1 };
    await sql`update agent_reports set ${sql({
      status: 'running', started_at: new Date(), lease_until: new Date(Date.now() + 60_000), input: sql.json(INPUT), input_hash: payloadHash(INPUT),
    } as never)} where id = ${id}`;
    const call = await recordDeniedModelCall(db, {
      organizationId: A.org, agentKey: 'rnd', taskKey: TASK, denyCode: 'MODEL_NOT_ASSIGNED', agentId: A.agents.rnd as string, now: new Date(),
    });
    const [entry] = await sql`
      insert into model_catalog_entries (organization_id, key, label, route, model_id, route_config, retention, dpa,
        input_price_per_mtok, output_price_per_mtok, price_currency, prices_as_of, capabilities, active, version, created_by)
      values (${A.org}, ${`voce-${randomBytes(4).toString('hex')}`}, 'Modello di prova', 'anthropic_bedrock', 'eu.anthropic.claude-opus-5-5',
        '{"awsRegion": "eu-west-1"}'::jsonb, 'standard', true, '5', '25', 'USD', '2026-11-17',
        '{"structured_output": true, "max_context_tokens": 1000000}'::jsonb, true, 1, ${A.user})
      returning id`;
    const OUTPUT: InitiativeDossierOutput = {
      summary: 'Sintesi.', problem: 'Problema.', facts: [], inferences: [], hypotheses: [], limits: ['I dati non bastano.'],
      alternatives: [
        { kind: 'procedere', title: 'Avanti', pros: [], cons: [], risks: [] },
        { kind: 'variante', title: 'Altra strada', pros: [], cons: [], risks: [] },
        { kind: 'non_procedere', title: 'Fermarsi', pros: [], cons: [], risks: [] },
      ],
      evidenceToGather: [], questions: [],
    };
    const completion = (checks: unknown) =>
      sql`update agent_reports set ${sql({
        status: 'completed', finished_at: new Date(Date.now() + 1000), lease_until: null, output: sql.json(OUTPUT as never),
        output_checks: checks === null ? null : sql.json(checks as never), model_call_ids: [call], model_entry_id: entry?.id as string,
        region: 'eu', forced: false, estimated_cost: '0.0100', currency: 'USD',
      } as never)} where id = ${id}`;
    expect(await rejection(completion(null))).toMatch(/agent_reports_output_checks_ck/);
    await completion(checkInitiativeDossier(OUTPUT, INPUT));
    const [saved] = await sql`select status, initiative_id from agent_reports where id = ${id}`;
    expect(saved).toEqual({ status: 'completed', initiative_id: ini.id });

    const baseline = {
      organization_id: A.org, task_key: TASK, version: 1, minutes_per_result: 120, currency: 'EUR', sample: 'Tre dossier', reason: 'Prova',
      created_by: A.user,
    };
    await sql`insert into manual_baseline_versions ${sql(baseline)}`;
    // Le pianificazioni non ammettono il compito.
    expect(
      await rejection(sql`insert into agent_report_schedules ${sql({ organization_id: A.org, task_key: TASK, version: 1, enabled: true, run_minute: 540, weekdays: [1], created_by: A.user })}`),
    ).toMatch(/task_key_ck/);
  });
});

describe('richiesta del dossier', () => {
  it('iniziativa obbligatoria, solo per questo compito, nella stessa azienda, non chiusa, una sola in corso, mai pianificata', async () => {
    const A = await freshOrg();
    const B = await freshOrg();
    const ini = await initiative(A, ['PROPOSED']);
    const closed = await initiative(A, ['CANCELLED']);
    const foreign = await initiative(B, OPEN);
    const base = { organizationId: A.org, userId: A.user, taskKey: TASK, now: NOW };
    expect(await requestError(requestAgentReport(db, noSend, base))).toBe('AGENT_REPORT_SUBJECT_REQUIRED');
    expect(await requestError(requestAgentReport(db, noSend, { ...base, taskKey: 'rnd.weekly_review', initiativeId: ini.id }))).toBe(
      'AGENT_REPORT_SUBJECT_NOT_ALLOWED',
    );
    expect(await requestError(requestAgentReport(db, noSend, { ...base, initiativeId: foreign.id }))).toBe('AGENT_REPORT_SUBJECT_NOT_FOUND');
    expect(await requestError(requestAgentReport(db, noSend, { ...base, initiativeId: closed.id }))).toBe('AGENT_REPORT_SUBJECT_CLOSED');
    const sent: unknown[] = [];
    const row = await requestAgentReport(db, async (job) => void sent.push(job), { ...base, initiativeId: ini.id });
    expect(row).toMatchObject({ taskKey: TASK, initiativeId: ini.id, origin: 'manual', status: 'queued' });
    expect(sent).toHaveLength(1);
    expect(await requestError(requestAgentReport(db, noSend, { ...base, initiativeId: ini.id }))).toBe('AGENT_REPORT_PENDING');
    expect(await readInitiativeDossierSubject(db, A.org, closed.id)).toEqual({ status: 'CANCELLED', allowed: false });
    expect(await readInitiativeDossierSubject(db, A.org, foreign.id)).toBeNull();
  });
});

describe('dati del dossier', () => {
  it('forma chiusa, riferimenti, testi ripuliti, diario dalla più recente, spese solo nei totali e uguali al diario', async () => {
    const A = await freshOrg(OWNER_NAME);
    const ini = await initiative(A, OPEN, {
      title: `Prova con ${OWNER_NAME} e mario@esempio-riconoscibile.it`,
      objective: 'Budget di € 1.200 e telefono 333 1234567',
      evidence: [
        { source: 'Colloqui con Ottavio', certainty: 'fact', note: null },
        { source: 'Impressione', certainty: 'hypothesis', note: 'Da verificare' },
      ],
    });
    const refunded = await journal(A, ini, { kind: 'expense', text: 'Licenza segreta', amountEur: '50.00', spentOn: TODAY });
    await journal(A, ini, { kind: 'expense_reversal', text: 'Rimborsata', amountEur: '50.00', spentOn: TODAY, reversesId: refunded.id });
    await journal(A, ini, { kind: 'expense', text: 'Noleggio segreto', amountEur: '80.00', spentOn: TODAY });
    const note = await journal(A, ini, { text: 'Prima nota', now: new Date(NOW.getTime() + 1000) });
    const finding = await journal(A, ini, {
      kind: 'finding', text: 'Regge il carico, dice Ottavio', source: 'Prova sul Mac', certainty: 'hypothesis', now: new Date(NOW.getTime() + 2000),
    });

    const facts = await readInitiativeDossierFacts(db, { organizationId: A.org, initiativeId: ini.id, now: new Date(NOW.getTime() + 5000) });
    expect(initiativeDossierFactsSchema.parse(facts)).toEqual(facts);
    expect(facts.initiative).toMatchObject({ initiativeId: ini.id, version: ini.version, status: 'IN_PROGRESS', redacted: true, overdue: false, daysToDeadline: 10 });
    expect(facts.initiative.title).not.toContain('Ottavio');
    expect(facts.initiative.title).not.toContain('@');
    expect(facts.initiative.objective).not.toMatch(/1\.200|1234567/);
    expect(facts.evidence.items.map((item) => [item.ref, item.evidenceIndex, item.certainty])).toEqual([
      ['E1', 0, 'fact'],
      ['E2', 1, 'hypothesis'],
    ]);
    expect(facts.evidence.items[0]?.source).not.toContain('Ottavio');
    expect(facts.journal.entries.map((entry) => [entry.ref, entry.entryId, entry.kind])).toEqual([
      ['F1', finding.id, 'finding'],
      ['F2', note.id, 'note'],
    ]);
    expect(facts.journal.entries[0]?.text).toBe('Regge il carico, dice [nome omesso]');
    expect(facts.journal).toMatchObject({ omitted: 0, totalEntries: 5 });
    expect(new Date(facts.journal.lastEntryAt ?? 0).getTime()).toBe(NOW.getTime() + 2000);
    const sums = await readInitiativeSpendingSums(db, A.org, [ini.id]);
    const expected = spendingFromTotals({ maxCostEur: '100.00', ...(sums.get(ini.id) ?? EMPTY_SPENDING_SUMS) });
    expect(facts.spending).toMatchObject({ maxCostEur: expected.maxCostEur, spentEur: expected.spentEur, remainingEur: expected.remainingEur });
    expect(facts.spending).toEqual({ maxCostEur: '100.00', spentEur: '80.00', remainingEur: '20.00', overMaxCost: false, expenseCount: 2, reversedCount: 1 });
    const text = JSON.stringify(facts);
    for (const secret of ['Riconoscibile', 'Licenza segreta', 'Noleggio segreto', A.user, '@']) expect(text).not.toContain(secret);
  });

  it('al più 30 voci del diario (le altre contate) e tetto di dimensione dalla coda', async () => {
    const A = await freshOrg();
    const ini = await initiative(A, OPEN);
    for (let i = 0; i < 32; i += 1) await journal(A, ini, { text: `Nota ${i} ${'x'.repeat(300)}`, now: new Date(NOW.getTime() + i * 1000) });
    const facts = await readInitiativeDossierFacts(db, { organizationId: A.org, initiativeId: ini.id, now: new Date(NOW.getTime() + 60_000) });
    expect(facts.journal.entries).toHaveLength(30);
    expect(facts.journal.omitted).toBe(2);
    expect(facts.journal.entries[0]?.text).toMatch(/^Nota 31/);
    expect(facts.journal.entries.at(-1)?.ref).toBe('F30');
    const small = fitInitiativeDossierFacts(facts, 4_000);
    expect(initiativeDossierFactsBytes(small)).toBeLessThanOrEqual(4_000);
    expect(small.journal.entries.length).toBeLessThan(30);
    expect(small.journal.omitted).toBe(2 + (30 - small.journal.entries.length));
    expect(small.journal.entries.map((entry) => entry.ref)).toEqual(facts.journal.entries.slice(0, small.journal.entries.length).map((entry) => entry.ref));
  });

  it('iniziativa di un’altra azienda ⇒ mancante; chiusa ⇒ chiusa; una transazione di sola lettura', async () => {
    const A = await freshOrg();
    const B = await freshOrg();
    const foreign = await initiative(B, OPEN);
    const closed = await initiative(A, ['PROPOSED', 'EVALUATING', 'REJECTED']);
    await expect(readInitiativeDossierFacts(db, { organizationId: A.org, initiativeId: foreign.id, now: NOW })).rejects.toBeInstanceOf(
      InitiativeDossierSubjectMissing,
    );
    await expect(readInitiativeDossierFacts(db, { organizationId: A.org, initiativeId: closed.id, now: NOW })).rejects.toBeInstanceOf(
      InitiativeDossierSubjectClosed,
    );
    expect(INITIATIVE_DOSSIER_READ_TRANSACTION).toEqual({ isolationLevel: 'repeatable read', accessMode: 'read only' });
  });
});
