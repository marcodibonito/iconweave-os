import { randomBytes } from 'node:crypto';
import { checkWeeklyReview, type WeeklyReviewOutput, weeklyReviewFactsSchema } from '@iconweave/contracts';
import { addDays, payloadHash, romeDate, spendingFromTotals } from '@iconweave/core';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  AgentReportError,
  applyInitiativeTransition,
  countWeeklyReviewInitiatives,
  createDatabase,
  type Database,
  EMPTY_SPENDING_SUMS,
  type InitiativeContent,
  type InitiativeRow,
  insertInitiative,
  insertInitiativeJournalEntry,
  insertModelBudgetVersion,
  insertReportScheduleVersion,
  readInitiativeSpendingSums,
  readWeeklyReviewFacts,
  recordDeniedModelCall,
  requestAgentReport,
  runScheduledReportTurn,
  WEEKLY_REVIEW_READ_TRANSACTION,
} from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Rassegna settimanale della ricerca (migrazione 0045) su PostgreSQL reale: vincoli allargati al compito e al motivo di
// salto; richiesta e turno pianificato senza iniziative; dati inviati (forma chiusa, settimana nel fuso di Roma, testi
// ripuliti, tetti, numeri uguali al diario, altra azienda esclusa).

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;

interface Org {
  org: string;
  user: string;
  agents: Record<string, string>;
}
const TASK = 'rnd.weekly_review';
const OWNER_NAME = 'Ottavio Riconoscibile';
const noSend = async () => undefined;

/** Adesso (al secondo): le iniziative nascono ora; la rassegna si legge «fra tre giorni», così la scadenza è passata. */
const NOW = new Date(Math.floor(Date.now() / 1000) * 1000);
const TODAY = romeDate(NOW);
const LATER = new Date(NOW.getTime() + 3 * 86_400_000);
const OLD = new Date(NOW.getTime() - 12 * 86_400_000);

async function freshOrg(fullName = 'X'): Promise<Org> {
  const seeded = await seedOwner(db, {
    organizationName: `Ricerca ${randomBytes(3).toString('hex')}`,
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
  evidence: [{ source: 'Colloqui', certainty: 'fact', note: null }],
  risks: [],
  alternatives: ['Non fare nulla', 'Comprarlo', 'Svilupparlo'],
  maxCostEur: '100.00',
  deadline: addDays(TODAY, 2),
  environment: 'Ambiente segreto Riconoscibile',
  completionCriterion: 'Venti messaggi smistati',
  stopRule: 'Ci si ferma oltre il costo massimo',
  leadId: null,
  opportunityId: null,
};

async function advance(owner: Org, row: InitiativeRow, path: readonly string[], now: Date): Promise<InitiativeRow> {
  let current = row;
  for (const to of path) {
    const reason = ['REJECTED', 'BLOCKED', 'CANCELLED'].includes(to) ? 'Motivo' : null;
    const report =
      to === 'COMPLETED' ? { outcome: 'goal_met', actualCostEur: '10.00', decision: 'stop', report: 'Fatto.', reviewedBy: owner.user } : undefined;
    const next = await db.transaction((tx) =>
      applyInitiativeTransition(tx, {
        organizationId: owner.org, id: current.id, expectedVersion: current.version, from: current.status, to, reason,
        actor: { userId: owner.user }, report, now,
      }),
    );
    if (!next) throw new Error(`Transizione ${current.status} → ${to} non applicata`);
    current = next;
  }
  return current;
}

const OPEN = ['PROPOSED', 'EVALUATING', 'AUTHORIZED', 'IN_PROGRESS'] as const;
const DONE = [...OPEN, 'UNDER_REVIEW', 'COMPLETED'] as const;

async function initiative(
  owner: Org,
  path: readonly string[],
  fields: Partial<InitiativeContent> & { kind?: 'strategic' | 'research'; now?: Date } = {},
): Promise<InitiativeRow> {
  const { kind = 'strategic', now = NOW, ...content } = fields;
  const row = await db.transaction((tx) =>
    insertInitiative(tx, { ...READY, ...content, organizationId: owner.org, origin: 'owner', kind, createdBy: owner.user, now }),
  );
  return advance(owner, row, path, now);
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

describe('migrazione 0045: vincoli allargati', () => {
  it('pianificazione, turno saltato, avvisi, controlli obbligatori e riferimento manuale ammettono la rassegna', async () => {
    const A = await freshOrg();
    const base = { organization_id: A.org, task_key: TASK, version: 1, enabled: true, run_minute: 540, weekdays: [1], created_by: A.user };
    const [schedule] = await sql`insert into agent_report_schedules ${sql(base)} returning id`;
    expect(await rejection(sql`insert into agent_report_schedules ${sql({ ...base, task_key: 'rnd.research' })}`)).toMatch(/task_key_ck/);

    const turn = { organization_id: A.org, task_key: TASK, scheduled_for: TODAY, schedule_id: schedule?.id as string, status: 'skipped', first_at: NOW, updated_at: NOW };
    expect(await rejection(sql`insert into agent_report_schedule_turns ${sql({ ...turn, skip_code: 'NOTHING_TO_TRIAGE' })}`)).toMatch(/skip_ck/);
    await sql`insert into agent_report_schedule_turns ${sql({ ...turn, skip_code: 'NOTHING_TO_REVIEW' })}`;

    const [report] = await sql`insert into agent_reports ${sql({
      organization_id: A.org, agent_id: A.agents.rnd as string, task_key: TASK, requested_by: A.user,
      requested_at: new Date(NOW.getTime() - 120_000), origin: 'scheduled', scheduled_for: addDays(TODAY, -7),
    })} returning id`;
    const id = report?.id as string;
    await sql`update agent_reports set status = 'denied', outcome_code = 'NOTHING_TO_REVIEW', finished_at = ${new Date(NOW.getTime() - 60_000)} where id = ${id}`;
    const failed = {
      organization_id: A.org, subject_id: id, status: 'pending', matured_at: NOW, due_at: NOW, kind: 'agent_report_failed',
      key: `agent-report:${id}`, report_task_key: TASK, report_reason: 'other',
    };
    expect(await rejection(sql`insert into notifications ${sql({ ...failed, report_task_key: 'rnd.research' })}`)).toMatch(/notifications_report/);
    await sql`insert into notifications ${sql(failed)}`;

    const baseline = {
      organization_id: A.org, task_key: TASK, version: 1, minutes_per_result: 90, currency: 'EUR', sample: 'Tre rassegne', reason: 'Prova',
      created_by: A.user,
    };
    expect(await rejection(sql`insert into manual_baseline_versions ${sql({ ...baseline, task_key: 'rnd.research' })}`)).toMatch(/task_key_ck/);
    await sql`insert into manual_baseline_versions ${sql(baseline)}`;
  });

  it('i controlli sono obbligatori al completamento', async () => {
    const A = await freshOrg();
    await initiative(A, OPEN);
    const row = await requestAgentReport(db, noSend, { organizationId: A.org, userId: A.user, taskKey: TASK, now: NOW });
    expect(row).toMatchObject({ taskKey: TASK, origin: 'manual', status: 'queued' });
    const INPUT = { schemaVersion: 1 };
    await sql`update agent_reports set ${sql({
      status: 'running', started_at: new Date(), lease_until: new Date(Date.now() + 60_000), input: sql.json(INPUT), input_hash: payloadHash(INPUT),
    } as never)} where id = ${row.id}`;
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
    const OUTPUT: WeeklyReviewOutput = { summary: 'Settimana tranquilla.', status: 'ok', initiatives: [], questions: [], suggestions: [] };
    const completion = (checks: unknown) =>
      sql`update agent_reports set ${sql({
        status: 'completed', finished_at: new Date(Date.now() + 1000), lease_until: null, output: sql.json(OUTPUT as never),
        output_checks: checks === null ? null : sql.json(checks as never), model_call_ids: [call], model_entry_id: entry?.id as string,
        region: 'eu', forced: false, estimated_cost: '0.0100', currency: 'USD',
      } as never)} where id = ${row.id}`;
    expect(await rejection(completion(null))).toMatch(/agent_reports_output_checks_ck/);
    await completion(checkWeeklyReview(OUTPUT, INPUT));
    const [saved] = await sql`select status from agent_reports where id = ${row.id}`;
    expect(saved?.status).toBe('completed');
  });
});

describe('nessuna iniziativa da esaminare', () => {
  it('richiesta a mano ⇒ AGENT_REPORT_NOTHING_TO_REVIEW, nulla nasce; turno pianificato ⇒ saltato NOTHING_TO_REVIEW', async () => {
    const A = await freshOrg();
    // Una bozza e una chiusa da 12 giorni non contano.
    await initiative(A, []);
    await initiative(A, DONE, { now: OLD });
    expect(await countWeeklyReviewInitiatives(db, A.org, NOW)).toBe(0);
    const error = await requestAgentReport(db, noSend, { organizationId: A.org, userId: A.user, taskKey: TASK, now: NOW }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AgentReportError);
    expect((error as AgentReportError).code).toBe('AGENT_REPORT_NOTHING_TO_REVIEW');
    const [{ n }] = (await sql`select count(*)::int as n from agent_reports where organization_id = ${A.org}`) as unknown as [{ n: number }];
    expect(n).toBe(0);

    await insertModelBudgetVersion(db, {
      organizationId: A.org, userId: A.user, version: 1, monthlyLimitEur: '120.00', dailyLimitEur: '8.00', perCallLimitEur: '2.00',
      usdEurRate: '0.92', alertThresholds: [50, 80], reason: 'Tetto per le prove', now: new Date(NOW.getTime() - 3_600_000),
    });
    const schedule = await insertReportScheduleVersion(db, {
      organizationId: A.org, taskKey: TASK, version: 1, enabled: true, minute: 540, weekdays: [1, 2, 3, 4, 5, 6, 7], reason: null,
      userId: A.user, now: new Date(NOW.getTime() - 3_600_000),
    });
    expect(await runScheduledReportTurn(db, noSend, { schedule, scheduledFor: TODAY, now: NOW })).toMatchObject({ status: 'skipped', code: 'NOTHING_TO_REVIEW' });
    const [turn] = await sql`select status, skip_code from agent_report_schedule_turns where organization_id = ${A.org}`;
    expect(turn).toEqual({ status: 'skipped', skip_code: 'NOTHING_TO_REVIEW' });

    // Con un'iniziativa aperta il turno crea il rapporto.
    await initiative(A, OPEN);
    expect(await runScheduledReportTurn(db, noSend, { schedule, scheduledFor: TODAY, now: new Date(NOW.getTime() + 60_000) })).toMatchObject({ status: 'created' });
  });
});

describe('dati della rassegna', () => {
  it('settimana, testi ripuliti, diario, costo uguale alla scheda, tetti e altre iniziative; altra azienda esclusa', async () => {
    const A = await freshOrg(OWNER_NAME);
    const B = await freshOrg();
    // Ricerca in corso, oltre il costo massimo, con la scadenza che sarà passata al momento della lettura.
    const research = await initiative(A, OPEN, {
      kind: 'research',
      title: `Prova con ${OWNER_NAME} e mario@esempio-riconoscibile.it`,
      objective: 'Budget di € 1.200 e telefono 333 1234567',
    });
    const spent = await journal(A, research, { kind: 'expense', text: 'Noleggio scheda', amountEur: '80.00', spentOn: TODAY });
    const refunded = await journal(A, research, { kind: 'expense', text: 'Licenza', amountEur: '50.00', spentOn: TODAY });
    await journal(A, research, { kind: 'expense_reversal', text: 'Rimborsata', amountEur: '50.00', spentOn: TODAY, reversesId: refunded.id });
    await journal(A, research, { kind: 'expense', text: 'Altra spesa', amountEur: '30.00', spentOn: TODAY });
    await journal(A, research, { kind: 'finding', text: 'Regge il carico, dice Ottavio', source: 'Prova sul Mac', certainty: 'hypothesis' });
    // Strategica in corso con 12 note: 10 inviate, 2 contate; più una nota vecchia, fuori dalla settimana.
    const busy = await initiative(A, OPEN, { maxCostEur: '500.00', deadline: '2030-12-31' });
    for (let i = 0; i < 12; i += 1) await journal(A, busy, { text: `Nota ${i}`, now: new Date(NOW.getTime() + i * 1000) });
    // Completata adesso (inclusa) e completata 12 giorni fa (fuori, contata tra le altre); una bozza (contata).
    const done = await initiative(A, DONE);
    await initiative(A, DONE, { now: OLD });
    await initiative(A, []);
    // L'altra azienda: un'iniziativa aperta che A non deve vedere.
    await initiative(B, OPEN, { title: 'Iniziativa di B Riconoscibile' });

    expect(await countWeeklyReviewInitiatives(db, A.org, LATER)).toBe(3);
    const facts = await readWeeklyReviewFacts(db, { organizationId: A.org, now: LATER });
    expect(weeklyReviewFactsSchema.parse(facts)).toEqual(facts);
    expect(facts.week).toEqual({ from: addDays(romeDate(LATER), -6), to: romeDate(LATER), timeZone: 'Europe/Rome' });
    expect(facts.initiatives.map((item) => item.ref)).toEqual(['I1', 'I2', 'I3']);
    expect(new Set(facts.initiatives.map((item) => item.initiativeId))).toEqual(new Set([research.id, busy.id, done.id]));
    expect(facts.omittedInitiatives).toBe(0);
    expect(facts.otherInitiatives).toEqual({ total: 2, byStatus: [{ code: 'DRAFT', count: 1 }, { code: 'COMPLETED', count: 1 }] });
    expect(facts.caps).toEqual({
      dailyInitiativeCap: { limit: 3, proposed: true, usedToday: 0 },
      concurrentResearchCap: { limit: 2, proposed: true, active: 1 },
    });

    const r = facts.initiatives.find((item) => item.initiativeId === research.id)!;
    expect(r).toMatchObject({ kind: 'research', status: 'IN_PROGRESS', origin: 'owner', redacted: true, overdue: true, daysToDeadline: -1, closedOn: null });
    expect(r.title).not.toContain('Ottavio');
    expect(r.title).not.toContain('@');
    expect(r.objective).not.toMatch(/1\.200|1234567/);
    const sums = await readInitiativeSpendingSums(db, A.org, [research.id]);
    const expected = spendingFromTotals({ maxCostEur: '100.00', ...(sums.get(research.id) ?? EMPTY_SPENDING_SUMS) });
    expect(r.spending).toEqual({ maxCostEur: expected.maxCostEur, spentEur: expected.spentEur, remainingEur: expected.remainingEur, overMaxCost: true });
    expect(r.spending).toEqual({ maxCostEur: '100.00', spentEur: '110.00', remainingEur: '-10.00', overMaxCost: true });
    const finding = r.journal.entries.find((entry) => entry.kind === 'finding');
    expect(finding).toMatchObject({ certainty: 'hypothesis', source: 'Prova sul Mac', amountEur: null, spentOn: null });
    expect(finding?.text).toBe('Regge il carico, dice [nome omesso]');
    expect(r.journal.entries).toHaveLength(5);
    expect(r.journal.entries.find((entry) => entry.kind === 'expense' && entry.text === 'Noleggio scheda')).toMatchObject({
      amountEur: '80.00', spentOn: TODAY, certainty: null, source: null,
    });
    expect(spent.amountEur).toBe('80.00');

    const b = facts.initiatives.find((item) => item.initiativeId === busy.id)!;
    expect(b.journal.entries).toHaveLength(10);
    expect(b.journal.omitted).toBe(2);
    expect(b.journal.entries[0]?.text).toBe('Nota 11');
    expect(b).toMatchObject({ deadline: '2030-12-31', overdue: false, spending: { maxCostEur: '500.00', spentEur: '0.00', remainingEur: '500.00', overMaxCost: false } });
    expect(b.daysToDeadline).toBeGreaterThan(1000);

    const d = facts.initiatives.find((item) => item.initiativeId === done.id)!;
    expect(d).toMatchObject({ status: 'COMPLETED', closedOn: TODAY, overdue: false });

    const text = JSON.stringify(facts);
    for (const secret of ['Riconoscibile', 'Ambiente segreto', A.user, B.org, '@']) expect(text).not.toContain(secret);

    // Una settimana dopo la completata non c'è più: resta solo chi è aperto.
    const later = await readWeeklyReviewFacts(db, { organizationId: A.org, now: new Date(NOW.getTime() + 9 * 86_400_000) });
    expect(later.initiatives.map((item) => item.initiativeId).sort()).toEqual([research.id, busy.id].sort());
  });

  it('al più 20 iniziative, dalla più recente; le altre contate', async () => {
    const C = await freshOrg();
    const created: string[] = [];
    for (let i = 0; i < 22; i += 1) {
      const row = await initiative(C, ['PROPOSED', 'EVALUATING', 'AUTHORIZED'], { now: new Date(NOW.getTime() - (22 - i) * 60_000) });
      created.push(row.id);
    }
    const facts = await readWeeklyReviewFacts(db, { organizationId: C.org, now: NOW });
    expect(facts.initiatives).toHaveLength(20);
    expect(facts.omittedInitiatives).toBe(2);
    expect(facts.initiatives[0]?.initiativeId).toBe(created[21]);
    expect(facts.initiatives.at(-1)?.ref).toBe('I20');
  });

  it('una transazione di sola lettura', () => {
    expect(WEEKLY_REVIEW_READ_TRANSACTION).toEqual({ isolationLevel: 'repeatable read', accessMode: 'read only' });
  });
});
