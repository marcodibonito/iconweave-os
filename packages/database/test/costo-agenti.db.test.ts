import { randomUUID } from 'node:crypto';
import type { SystemReportOutput } from '@iconweave/contracts';
import { payloadHash } from '@iconweave/core';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  AGENT_COST_READ_TRANSACTION,
  createDatabase,
  type Database,
  finishModelCall,
  insertAgentReportVerdict,
  insertManualBaselineVersion,
  insertModelBudgetVersion,
  latestAgentReportVerdicts,
  listAgentReportVerdicts,
  listManualBaselineVersions,
  type ModelCallTarget,
  readAgentCostsIn,
  recordStartedModelCall,
} from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Giudizio del proprietario sui rapporti e riferimento manuale per compito (migrazione 0041) su PostgreSQL reale: sola
// aggiunta, versioni in fila dal trigger, giudizio solo su un rapporto completato della stessa azienda, valori del
// riferimento nei limiti, audit dei due atti solo del proprietario. Poi gli indicatori del costo degli agenti: periodo
// per data di richiesta nel fuso di Roma, ultimo giudizio, chiamate contate una volta, prenotato a parte, isolamento.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;
interface Org {
  org: string;
  user: string;
  agents: Record<string, string>;
  budget: string;
  entry: string;
  target: ModelCallTarget;
}
const A = { agents: {} } as Org;
const B = { agents: {} } as Org;
const TASK = 'cto.system_report';
const OUTPUT: SystemReportOutput = { summary: 'Tutto in ordine.', status: 'ok', findings: [], suggestions: [] };
const HOUR = 3_600_000;

async function seed(target: Org, name: string) {
  const seeded = await seedOwner(db, { organizationName: `Costo ${name}`, email: `costo-${name}@example.test`, fullName: name });
  target.org = seeded.organizationId;
  target.user = seeded.userId;
  for (const row of await sql`select key, id from agents where organization_id = ${target.org}`) target.agents[row.key as string] = row.id as string;
  const budget = await insertModelBudgetVersion(db, {
    organizationId: target.org,
    userId: target.user,
    version: 1,
    monthlyLimitEur: '1000.00',
    dailyLimitEur: '500.00',
    perCallLimitEur: '20.00',
    usdEurRate: '0.92',
    alertThresholds: [],
    reason: 'Tetto di prova',
    now: new Date(),
  });
  target.budget = budget.id;
  const [entry] = await sql`
    insert into model_catalog_entries (organization_id, key, label, route, model_id, route_config, retention, dpa,
      input_price_per_mtok, output_price_per_mtok, price_currency, prices_as_of, capabilities, version, created_by)
    values (${target.org}, 'voce-cto', 'Modello', 'anthropic_bedrock', 'eu.anthropic.claude-opus-5-5', '{"awsRegion": "eu-west-1"}'::jsonb,
      'standard', true, '5', '25', 'USD', '2026-11-17', '{"structured_output": true, "max_context_tokens": 1000000}'::jsonb, 1, ${target.user})
    returning id`;
  const [assignment] = await sql`
    insert into model_assignments (organization_id, agent_id, version, primary_entry_id, effort, created_by)
    values (${target.org}, ${target.agents.cto as string}, 1, ${entry?.id as string}, 'medium', ${target.user}) returning id`;
  target.entry = entry?.id as string;
  target.target = {
    agentId: target.agents.cto as string,
    dataClass: 'internal',
    assignmentId: assignment?.id as string,
    entryId: entry?.id as string,
    route: 'anthropic_bedrock',
    modelId: 'eu.anthropic.claude-opus-5-5',
    region: 'eu',
    overrideId: null,
    attempt: 1,
  };
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 4 });
  db = connection.db;
  closeDb = connection.close;
  await seed(A, 'A');
  await seed(B, 'B');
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

/** Chiamata al modello partita con la prenotazione e, se indicato, chiusa con il costo in euro. */
async function call(t: Org, reserved: string, cost: string | null): Promise<string> {
  const startedAt = new Date(Date.now() - 2 * HOUR);
  const id = await recordStartedModelCall(db, {
    organizationId: t.org,
    agentKey: 'cto',
    taskKey: TASK,
    target: t.target,
    now: startedAt,
    reservation: { budgetVersionId: t.budget, reservedEur: reserved },
  });
  if (cost !== null) {
    const usage = { inputTokens: 100, outputTokens: 50, cacheReadTokens: 0, cacheWriteTokens: 0, estimatedCost: '0.0100', currency: 'USD' as const };
    await finishModelCall(db, {
      organizationId: t.org,
      callId: id,
      startedAt,
      finishedAt: new Date(startedAt.getTime() + 1000),
      outcome: { status: 'completed', usage },
      costEur: cost,
    });
  }
  return id;
}

interface ReportOptions {
  requestedAt: Date;
  status?: 'completed' | 'failed' | 'denied' | 'queued';
  calls?: string[];
}

/** Rapporto tecnico del CTO: in coda, oppure preso in carico e finito con le chiamate indicate. */
async function report(t: Org, options: ReportOptions): Promise<string> {
  const [row] = await sql`insert into agent_reports ${sql({
    organization_id: t.org,
    agent_id: t.agents.cto as string,
    task_key: TASK,
    requested_by: t.user,
    requested_at: options.requestedAt,
  } as never)} returning id`;
  const id = row?.id as string;
  const status = options.status ?? 'completed';
  if (status === 'queued') return id;
  if (status === 'denied') {
    await sql`update agent_reports set ${sql({
      status: 'denied',
      outcome_code: 'BUDGET_NOT_SET',
      finished_at: new Date(options.requestedAt.getTime() + 1000),
    } as never)} where id = ${id}`;
    return id;
  }
  const input = { schemaVersion: 1, x: 1 };
  const startedAt = new Date(options.requestedAt.getTime() + 1000);
  const finishedAt = new Date(options.requestedAt.getTime() + 2000);
  await sql`update agent_reports set ${sql({
    status: 'running',
    started_at: startedAt,
    lease_until: new Date(finishedAt.getTime() + HOUR),
    input: sql.json(input),
    input_hash: payloadHash(input),
  } as never)} where id = ${id}`;
  if (status === 'failed') {
    await sql`update agent_reports set ${sql({
      status: 'failed',
      outcome_code: 'TIMEOUT',
      finished_at: finishedAt,
      lease_until: null,
      model_call_ids: options.calls ?? [],
    } as never)} where id = ${id}`;
    return id;
  }
  await sql`update agent_reports set ${sql({
    status: 'completed',
    finished_at: finishedAt,
    lease_until: null,
    output: sql.json(OUTPUT as never),
    model_call_ids: options.calls ?? [await call(t, '0.0500', '0.0100')],
    model_entry_id: t.entry,
    region: 'eu',
    forced: false,
    estimated_cost: '0.0100',
    currency: 'USD',
  } as never)} where id = ${id}`;
  return id;
}

const verdict = (t: Org, reportId: string, version: number, value: 'accepted' | 'rework' | 'rejected', note: string | null = null) =>
  insertAgentReportVerdict(db, { organizationId: t.org, reportId, userId: t.user, version, verdict: value, note, now: new Date() });

const baseline = (t: Org, fields: Partial<Parameters<typeof insertManualBaselineVersion>[1]> = {}) =>
  insertManualBaselineVersion(db, {
    organizationId: t.org,
    userId: t.user,
    taskKey: TASK,
    version: 1,
    minutesPerResult: 30,
    hourlyCost: '40.00',
    currency: 'EUR',
    sample: 'Cinque rapporti scritti a mano a ottobre 2026',
    reason: 'Prima misura',
    now: new Date(),
    ...fields,
  });

describe('migrazione 0041: giudizio del proprietario', () => {
  it('solo su un rapporto completato: in coda, non riuscito o negato ⇒ rifiutato', async () => {
    const recent = new Date(Date.now() - 10 * HOUR);
    const queued = await report(A, { requestedAt: recent, status: 'queued' });
    expect(await rejection(verdict(A, queued, 1, 'accepted'))).toMatch(/si giudica solo un rapporto completato, non queued/);
    await sql`update agent_reports set status = 'failed', outcome_code = 'QUEUE_EXPIRED', finished_at = now() where id = ${queued}`;
    expect(await rejection(verdict(A, queued, 1, 'accepted'))).toMatch(/non failed/);
    const denied = await report(A, { requestedAt: recent, status: 'denied' });
    expect(await rejection(verdict(A, denied, 1, 'rework'))).toMatch(/non denied/);
  });

  it('versioni in fila per rapporto, vale l’ultima; nessuna modifica né cancellazione', async () => {
    const id = await report(A, { requestedAt: new Date(Date.now() - 9 * HOUR) });
    expect(await rejection(verdict(A, id, 2, 'accepted'))).toMatch(/la versione nuova è 1, non 2/);
    await verdict(A, id, 1, 'rework', 'Manca il dettaglio del registro');
    expect(await rejection(verdict(A, id, 1, 'accepted'))).toMatch(/la versione nuova è 2, non 1/);
    await verdict(A, id, 2, 'accepted');
    const history = await listAgentReportVerdicts(db, A.org, id);
    expect(history.map((row) => [row.version, row.verdict])).toEqual([
      [2, 'accepted'],
      [1, 'rework'],
    ]);
    expect((await latestAgentReportVerdicts(db, A.org, [id])).get(id)?.verdict).toBe('accepted');
    // l'altra azienda non lo vede
    expect((await latestAgentReportVerdicts(db, B.org, [id])).size).toBe(0);
    expect(await rejection(sql`update agent_report_verdicts set verdict = 'rejected' where report_id = ${id}`)).toMatch(/non si modifica né si cancella/);
    expect(await rejection(sql`delete from agent_report_verdicts where report_id = ${id}`)).toMatch(/non si modifica né si cancella/);
  });

  it('esito, nota e riferimenti nella stessa azienda', async () => {
    const id = await report(A, { requestedAt: new Date(Date.now() - 8 * HOUR) });
    const insert = (fields: Record<string, unknown>) =>
      sql`insert into agent_report_verdicts ${sql({ organization_id: A.org, report_id: id, version: 1, verdict: 'accepted', decided_by: A.user, ...fields } as never)}`;
    expect(await rejection(insert({ verdict: 'ok' }))).toMatch(/agent_report_verdicts_verdict_ck/);
    expect(await rejection(insert({ note: '   ' }))).toMatch(/agent_report_verdicts_note_ck/);
    expect(await rejection(insert({ note: 'x'.repeat(501) }))).toMatch(/agent_report_verdicts_note_ck/);
    expect(await rejection(insert({ decided_by: B.user }))).toMatch(/agent_report_verdicts_decided_by_fkey/);
    // il rapporto di A con l'azienda di B: la chiave composta non lo trova
    expect(await rejection(insert({ organization_id: B.org, decided_by: B.user }))).toMatch(/completato, non \?|agent_report_verdicts_report_id_fkey/);
    expect(await rejection(insert({ report_id: randomUUID() }))).toMatch(/completato, non \?|agent_report_verdicts_report_id_fkey/);
    await insert({ note: 'x'.repeat(500) });
  });
});

describe('migrazione 0041: riferimento manuale', () => {
  it('versioni in fila per compito, sola aggiunta', async () => {
    expect(await rejection(baseline(A, { version: 2 }))).toMatch(/la versione nuova è 1, non 2/);
    await baseline(A);
    await baseline(A, { version: 2, hourlyCost: null, minutesPerResult: 45 });
    // un altro compito ha la sua fila
    await baseline(A, { taskKey: 'ceo.briefing' });
    const { rows, total } = await listManualBaselineVersions(db, { organizationId: A.org, taskKey: TASK, limit: 1, offset: 0 });
    expect(total).toBe(2);
    expect(rows.map((row) => [row.version, row.minutesPerResult, row.hourlyCost])).toEqual([[2, 45, null]]);
    expect(await rejection(sql`update manual_baseline_versions set minutes_per_result = 1 where organization_id = ${A.org}`)).toMatch(/non si modifica né si cancella/);
    expect(await rejection(sql`delete from manual_baseline_versions where organization_id = ${A.org}`)).toMatch(/non si modifica né si cancella/);
  });

  it('valori nei limiti, compito dei rapporti, autore della stessa azienda', async () => {
    const insert = (fields: Record<string, unknown>) =>
      sql`insert into manual_baseline_versions ${sql({
        organization_id: B.org,
        task_key: 'cfo.commentary',
        version: 1,
        minutes_per_result: 30,
        sample: 'Campione',
        reason: 'Motivo',
        created_by: B.user,
        ...fields,
      } as never)}`;
    expect(await rejection(insert({ task_key: 'cto.coding' }))).toMatch(/manual_baseline_versions_task_key_ck/);
    expect(await rejection(insert({ minutes_per_result: 0 }))).toMatch(/manual_baseline_versions_minutes_ck/);
    expect(await rejection(insert({ minutes_per_result: 6001 }))).toMatch(/manual_baseline_versions_minutes_ck/);
    expect(await rejection(insert({ hourly_cost: '0' }))).toMatch(/manual_baseline_versions_hourly_cost_ck/);
    expect(await rejection(insert({ currency: 'USD' }))).toMatch(/manual_baseline_versions_currency_ck/);
    expect(await rejection(insert({ sample: ' ' }))).toMatch(/manual_baseline_versions_sample_ck/);
    expect(await rejection(insert({ reason: 'x'.repeat(501) }))).toMatch(/manual_baseline_versions_reason_ck/);
    expect(await rejection(insert({ created_by: A.user }))).toMatch(/manual_baseline_versions_created_by_fkey/);
    await insert({ minutes_per_result: 6000, hourly_cost: '35.50' });
  });

  it('audit dei due atti: solo del proprietario, il riferimento con il motivo', async () => {
    const audit = (kind: string, fields: Record<string, unknown>) =>
      sql`insert into audit_events ${sql({ organization_id: A.org, kind, details: sql.json({}), ...fields } as never)}`;
    expect(await rejection(audit('agent_report_verdict', { actor_kind: 'system' }))).toMatch(/audit_events_agent_report_verdict_ck/);
    await audit('agent_report_verdict', { actor_kind: 'owner', actor_user_id: A.user });
    expect(await rejection(audit('manual_baseline_changed', { actor_kind: 'system', reason: 'Motivo' }))).toMatch(/audit_events_manual_baseline_ck/);
    expect(await rejection(audit('manual_baseline_changed', { actor_kind: 'owner', actor_user_id: A.user }))).toMatch(/audit_events_manual_baseline_ck/);
    await audit('manual_baseline_changed', { actor_kind: 'owner', actor_user_id: A.user, reason: 'Motivo' });
  });
});

describe('indicatori del costo degli agenti', () => {
  const read = (t: Org, year?: number, month?: number) =>
    db.transaction((tx) => readAgentCostsIn(tx, { organizationId: t.org, year, month, now: new Date() }), AGENT_COST_READ_TRANSACTION);

  it('periodo per data di richiesta nel fuso di Roma, ultimo giudizio, chiamate una volta, prenotato a parte', async () => {
    // B: un'azienda pulita per contare esattamente. Gennaio 2025 a Roma: dal 31/12/2024 23:00 UTC.
    const jan = (iso: string) => new Date(iso);
    const callsShared = [await call(B, '0.0500', '0.1000'), await call(B, '0.0500', '0.2000')];
    const r1 = await report(B, { requestedAt: jan('2024-12-31T23:30:00.000Z'), calls: callsShared });
    const r2 = await report(B, { requestedAt: jan('2025-01-10T10:00:00.000Z'), calls: [await call(B, '0.0500', '0.3000')] });
    const r3 = await report(B, { requestedAt: jan('2025-01-20T10:00:00.000Z'), calls: [await call(B, '0.0500', '0.0000')] });
    const r4 = await report(B, { requestedAt: jan('2025-01-25T10:00:00.000Z'), calls: [await call(B, '0.0700', null)] });
    await report(B, { requestedAt: jan('2025-01-26T10:00:00.000Z'), status: 'failed', calls: [await call(B, '0.0400', '0.0400')] });
    await report(B, { requestedAt: jan('2025-01-27T10:00:00.000Z'), status: 'denied' });
    // fuori: 31/01 alle 23:30 UTC è già febbraio a Roma; il 31/12/2024 alle 22:30 UTC è ancora il 2024
    await report(B, { requestedAt: jan('2025-01-31T23:30:00.000Z'), calls: [await call(B, '0.0500', '5.0000')] });
    await report(B, { requestedAt: jan('2024-12-31T22:30:00.000Z'), calls: [await call(B, '0.0500', '7.0000')] });
    await verdict(B, r1, 1, 'rework');
    await verdict(B, r1, 2, 'accepted');
    await verdict(B, r2, 1, 'accepted');
    await verdict(B, r3, 1, 'rework');
    // r4 non giudicato

    const january = await read(B, 2025, 1);
    expect(january.period).toEqual({ from: '2025-01-01', until: '2025-02-01' });
    const cto = january.tasks.find((task) => task.taskKey === TASK);
    expect(cto).toMatchObject({
      requested: { total: 6, manual: 6, scheduled: 0 },
      completed: 4,
      failed: 1,
      denied: 1,
      active: 0,
      judged: { total: 3, accepted: 2, rework: 1, rejected: 0 },
      unjudged: 1,
      acceptanceRate: { value: '66.7', numerator: 2, denominator: 3, reason: null },
      reworkRate: { value: '33.3', numerator: 1, denominator: 3, reason: null },
      calls: 6,
      // 0,10 + 0,20 + 0,30 + 0,00 + 0,04 (non riuscito, ma speso)
      chargedEur: '0.6400',
      // la sola chiamata ancora aperta
      reservedEur: '0.0700',
      costPerAccepted: { value: '0.3200', reason: null },
      baseline: null,
      manualMinutes: { value: null, reason: 'BASELINE_NOT_SET' },
      differencePerAccepted: { value: null, reason: 'BASELINE_NOT_SET' },
      ownerInterventions: { manualRequests: 6, verdictsGiven: 4 },
    });
    expect(january.total).toMatchObject({ completed: 4, chargedEur: '0.6400', judged: { total: 3, accepted: 2 } });
    // gli altri compiti ci sono, vuoti
    expect(january.tasks).toHaveLength(12);
    expect(january.tasks.find((task) => task.taskKey === 'ceo.briefing')).toMatchObject({ requested: { total: 0 }, costPerAccepted: { reason: 'INSUFFICIENT_DATA' } });

    // con il riferimento (quello in vigore oggi)
    await baseline(B, { minutesPerResult: 20, hourlyCost: '30.00' });
    const withBaseline = (await read(B, 2025, 1)).tasks.find((task) => task.taskKey === TASK);
    expect(withBaseline?.baseline).toMatchObject({ version: 1, minutesPerResult: 20, hourlyCost: '30.00', currency: 'EUR' });
    expect(withBaseline?.manualMinutes).toEqual({ value: 40, reason: null });
    expect(withBaseline?.manualCostPerResult).toEqual({ value: '10.0000', reason: null });
    expect(withBaseline?.manualCostTotal).toEqual({ value: '20.0000', reason: null });
    expect(withBaseline?.differencePerAccepted).toEqual({ value: '9.6800', reason: null });

    // tutto l'anno 2025 comprende febbraio; il 2024 la richiesta delle 22:30 UTC
    const year = await read(B, 2025);
    expect(year.month).toBeNull();
    expect(year.tasks.find((task) => task.taskKey === TASK)?.chargedEur).toBe('5.6400');
    expect((await read(B, 2024)).tasks.find((task) => task.taskKey === TASK)?.chargedEur).toBe('7.0000');
    // un rapporto in coda conta tra gli attivi
    await report(B, { requestedAt: jan('2025-01-28T10:00:00.000Z'), status: 'queued' });
    expect((await read(B, 2025, 1)).tasks.find((task) => task.taskKey === TASK)?.active).toBe(1);
    // l'altra azienda non vede nulla di B
    const other = (await read(A, 2025, 1)).tasks.find((task) => task.taskKey === TASK);
    expect(other).toMatchObject({ requested: { total: 0 }, chargedEur: '0.0000', judged: { total: 0 } });
  });

  it('senza anno vale l’anno in corso a Roma', async () => {
    const result = await read(A);
    expect(result.year).toBe(result.currentYear);
    expect(result.month).toBeNull();
    expect(result.minSample).toBe(3);
  });
});
