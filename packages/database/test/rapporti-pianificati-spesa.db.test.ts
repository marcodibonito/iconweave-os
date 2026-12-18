import { AGENT_REPORT_MESSAGE_COUNT, AGENT_REPORT_SKIP_CODES, AGENT_REPORT_TASKS, type AgentReportSkipCode, NOTIFICATION_KIND_VALUES } from '@iconweave/contracts';
import { EUR_CENT, formatEurAmount, maxCallCostEur, NOTIFICATION_KINDS, parseUsdEurRate, REPORT_OWNER_SKIP_CODES, REPORT_SKIP_CODES, reportSkipSeries } from '@iconweave/core';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type AgentReportScheduleRow,
  checkReportSpending,
  createDatabase,
  type Database,
  insertAgentBudgetVersion,
  insertModelBudgetVersion,
  insertReportScheduleVersion,
  loadScheduleTurn,
  readSkippedReports,
  runScheduledReportTurn,
} from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Rapporti pianificati e spesa (puntata 95, migrazione 0077) su PostgreSQL reale: ogni motivo di spesa ottenuto col turno
// vero, principale e riserva, confini esatti, la serie dei turni saltati letta dal database e il guardiano dell'avviso.
// Istanti sempre espliciti.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;
interface Owner { org: string; user: string; agents: Record<string, string>; budgets: number }
const TASK = 'ceo.briefing';
const RATE = '0.92';
/** Mercoledì 18/11/2026 alle 07:31 di Roma. */
const T0 = new Date('2026-11-18T06:31:00.000Z');
const DAY_MS = 86_400_000;
const day = (n: number) => new Date(T0.getTime() + n * DAY_MS).toISOString().slice(0, 10);
const at = (n: number, seconds = 0) => new Date(T0.getTime() + n * DAY_MS + seconds * 1000);
const noSend = async () => undefined;
const LONG_AGO = '2020-01-01T00:00:00.000Z';

const DEAR = { input: '15', output: '75' };
const CHEAP = { input: '1', output: '5' };
/** Costo massimo del briefing, dalla stessa regola della porta dei modelli. */
function cost(price: { input: string; output: string }): bigint {
  const spec = AGENT_REPORT_TASKS[TASK];
  const result = maxCallCostEur(
    { route: 'anthropic_bedrock', inputPricePerMTok: price.input, outputPricePerMTok: price.output, priceCurrency: 'USD' },
    { inputBytes: spec.maxInputBytes, messageCount: AGENT_REPORT_MESSAGE_COUNT, maxOutputTokens: spec.maxOutputTokens },
    parseUsdEurRate(RATE),
  );
  if (!result.ok) throw new Error('costo non calcolabile');
  return result.reservationEur;
}
const eur = (value: bigint) => formatEurAmount(value).slice(0, -2);

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 6 });
  db = connection.db;
  closeDb = connection.close;
});

afterAll(async () => {
  await sql?.end();
  await closeDb?.();
  await testDb?.drop();
});

let sequence = 0;
async function owner(): Promise<Owner> {
  const n = ++sequence;
  const seeded = await seedOwner(db, { organizationName: `Spesa ${n}`, email: `spesa-${n}@example.test`, fullName: `S${n}` });
  const agents: Record<string, string> = {};
  for (const row of await sql`select key, id from agents where organization_id = ${seeded.organizationId}`) agents[row.key as string] = row.id as string;
  return { org: seeded.organizationId, user: seeded.userId, agents, budgets: 0 };
}
const big = '100000.00';
async function budget(o: Owner, fields: { call?: string; day?: string; month?: string } = {}): Promise<void> {
  o.budgets += 1;
  await insertModelBudgetVersion(db, {
    organizationId: o.org, userId: o.user, version: o.budgets, monthlyLimitEur: fields.month ?? big, dailyLimitEur: fields.day ?? fields.month ?? big,
    perCallLimitEur: fields.call ?? fields.day ?? fields.month ?? big, usdEurRate: RATE, alertThresholds: [], reason: 'Prova', now: at(-30),
  });
}
async function entry(o: Owner, key: string, price: { input: string; output: string }, fields: Record<string, unknown> = {}): Promise<string> {
  const [row] = await sql`insert into model_catalog_entries ${sql({
    organization_id: o.org, key, label: key, route: 'anthropic_bedrock', model_id: `eu.anthropic.${key}`, route_config: sql.json({ awsRegion: 'eu-west-1' }),
    retention: 'standard', dpa: true, input_price_per_mtok: price.input, output_price_per_mtok: price.output, price_currency: 'USD', prices_as_of: '2026-11-17',
    capabilities: sql.json({ structured_output: true, max_context_tokens: 1_000_000 }), version: 1, created_by: o.user, ...fields,
  } as never)} returning id`;
  return row?.id as string;
}
async function assign(o: Owner, primary: string, fallback: string | null = null): Promise<void> {
  await sql`insert into model_assignments (organization_id, agent_id, version, primary_entry_id, fallback_entry_id, effort, created_by)
    values (${o.org}, ${o.agents.ceo as string}, 1, ${primary}, ${fallback}, 'medium', ${o.user})`;
}
const cap = (o: Owner, version: number, monthlyLimitEur: string | null) =>
  insertAgentBudgetVersion(db, { organizationId: o.org, agentKey: 'ceo', userId: o.user, version, monthlyLimitEur, reason: 'Prova', now: at(-30) });
const schedule = (o: Owner, version = 1, enabled = true, taskKey: 'ceo.briefing' | 'cto.system_report' = TASK) =>
  insertReportScheduleVersion(db, {
    organizationId: o.org, taskKey, version, enabled, minute: 450, weekdays: [1, 2, 3, 4, 5, 6, 7], reason: null, userId: o.user, now: at(-20),
  });
const turn = (s: AgentReportScheduleRow, n = 0, seconds = 0) => runScheduledReportTurn(db, noSend, { schedule: s, scheduledFor: day(n), now: at(n, seconds) });
const turnRow = (o: Owner, n: number) => loadScheduleTurn(db, { organizationId: o.org, taskKey: TASK, scheduledFor: day(n) });
const reportCount = async (o: Owner) => (await sql`select count(*)::int as n from agent_reports where organization_id = ${o.org}`)[0]?.n as number;
const closeReports = (o: Owner) =>
  sql`update agent_reports set status = 'failed', outcome_code = 'QUEUE_EXPIRED', finished_at = requested_at + interval '1 second' where organization_id = ${o.org} and status = 'queued'`;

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

describe('elenchi del codice e del database', () => {
  it('contratti, core, CHECK dei turni, tipi e chiave degli avvisi coincidono', async () => {
    // A compilazione: ogni codice dei contratti è un codice di core e viceversa.
    const core: readonly AgentReportSkipCode[] = REPORT_SKIP_CODES;
    const contracts: readonly (typeof REPORT_SKIP_CODES)[number][] = AGENT_REPORT_SKIP_CODES;
    expect([...contracts]).toEqual([...core]);
    expect([...NOTIFICATION_KIND_VALUES]).toEqual([...NOTIFICATION_KINDS]);
    const quoted = async (name: string, pattern: string) =>
      (await sql`select (regexp_matches(pg_get_constraintdef(oid), ${pattern}, 'g'))[1] as code from pg_constraint where conname = ${name}`).map((row) => row.code as string).sort();
    expect(await quoted('agent_report_schedule_turns_skip_ck', `'([A-Z_]+)'::text`)).toEqual([...REPORT_SKIP_CODES].sort());
    expect(await quoted('notifications_kind_ck', `'([a-z_0-9]+)'::text`)).toEqual([...NOTIFICATION_KINDS].sort());
    const [alternatives] = await quoted('notifications_key_ck', `:\\(([A-Z_|]+)\\)\\$`);
    expect(alternatives?.split('|').sort()).toEqual([...REPORT_OWNER_SKIP_CODES].sort());
  });
});

describe('spesa del turno', () => {
  it('tetto per chiamata: il costo esatto ci sta, un centesimo in meno no; alzato nella stessa finestra il rapporto nasce', async () => {
    const o = await owner();
    const s = await schedule(o);
    await assign(o, await entry(o, 'caro', DEAR));
    await budget(o, { call: eur(cost(DEAR) - EUR_CENT) });
    expect(await turn(s)).toEqual({ status: 'skipped', code: 'CALL_BUDGET_EXCEEDED', changed: true });
    expect(await turn(s, 0, 60)).toEqual({ status: 'skipped', code: 'CALL_BUDGET_EXCEEDED', changed: false });
    expect(await reportCount(o)).toBe(0);
    await budget(o, { call: eur(cost(DEAR)) });
    expect((await turn(s, 0, 600)).status).toBe('created');
    expect(await turnRow(o, 0)).toMatchObject({ status: 'created', skipCode: null });
    expect(await reportCount(o)).toBe(1);
  });

  it('tetto del giorno e del mese già impegnati ⇒ BUDGET_EXHAUSTED; a filo ci sta', async () => {
    for (const window of ['day', 'month'] as const) {
      const o = await owner();
      const s = await schedule(o);
      const id = await entry(o, 'caro', DEAR);
      await assign(o, id);
      await budget(o, { [window]: eur(cost(DEAR) + EUR_CENT) });
      // Due centesimi già spesi oggi: ne avanza uno in meno del necessario.
      await sql.begin(async (tx) => {
        await tx`set local session_replication_role = replica`;
        await tx`insert into model_calls (organization_id, agent_key, agent_id, task_key, data_class, assignment_id, entry_id, route, model_id, region, attempt, status, started_at,
            finished_at, duration_ms, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, estimated_cost, currency, reserved_eur, cost_eur, budget_version_id)
          select ${o.org}, 'cto', ${o.agents.cto as string}, 'cto.system_report', 'internal', a.id, ${id}, 'anthropic_bedrock', 'eu.anthropic.caro', 'eu', 1, 'completed',
            ${at(0, -120)}, ${at(0, -119)}, 1000, 1, 1, 0, 0, 0.02, 'EUR', 0.02, 0.02, b.id from model_budget_versions b, model_assignments a where b.organization_id = ${o.org} and a.organization_id = ${o.org}`;
      });
      expect(await turn(s), window).toEqual({ status: 'skipped', code: 'BUDGET_EXHAUSTED', changed: true });
      await sql.begin(async (tx) => {
        await tx`set local session_replication_role = replica`;
        await tx`update model_calls set cost_eur = 0.01 where organization_id = ${o.org}`;
      });
      expect((await turn(s, 0, 60)).status, window).toBe('created');
    }
  });

  it('tetto dell’agente: più basso di un rapporto, a zero, consumato, tolto', async () => {
    const o = await owner();
    const s = await schedule(o);
    await assign(o, await entry(o, 'caro', DEAR));
    await budget(o);
    await cap(o, 1, eur(cost(DEAR) - EUR_CENT));
    expect(await turn(s)).toMatchObject({ status: 'skipped', code: 'AGENT_BUDGET_TOO_LOW' });
    await cap(o, 2, '0');
    expect(await turn(s, 0, 60)).toMatchObject({ status: 'skipped', code: 'AGENT_BUDGET_REACHED' });
    // A zero è una scelta: vale anche se il tetto per chiamata non basterebbe.
    await budget(o, { call: '0.01' });
    expect(await turn(s, 0, 120)).toMatchObject({ status: 'skipped', code: 'AGENT_BUDGET_REACHED' });
    await budget(o);
    await cap(o, 3, eur(cost(DEAR)));
    expect((await turn(s, 0, 180)).status).toBe('created');
  });

  it('costo non calcolabile ⇒ COST_NOT_COMPUTABLE; costo zero ci sta sempre, ma un tetto serve comunque', async () => {
    const o = await owner();
    const s = await schedule(o);
    // Una valuta diversa da euro e dollaro non passa dal catalogo: si usa la strada senza limite all'uscita, forzata per i dati riservati.
    const id = await entry(o, 'abbonamento', { input: '0', output: '1' }, { route: 'openai_chatgpt', model_id: 'finto', route_config: sql.json({}) });
    await assign(o, id);
    await budget(o);
    // Senza forzatura la regione non è ammessa: non è spesa, il rapporto nasce e lo dirà lui.
    expect(await checkReportSpending(db, { organizationId: o.org, taskKey: TASK, limits: { versionId: 'x', version: 1, monthlyEur: 1n, dailyEur: 1n, perCallEur: 1n, usdEurRate: 1n, alertThresholds: [] }, now: T0 })).toEqual({
      status: 'not_admitted',
    });
    await sql.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`insert into model_data_class_overrides (organization_id, agent_id, task_key, entry_id, assignment_id, reason, created_by, created_at, expires_at)
        select ${o.org}, a.agent_id, ${TASK}, ${id}, a.id, 'Prova', ${o.user}, ${at(-1)}, ${at(29)} from model_assignments a where a.organization_id = ${o.org}`;
    });
    expect(await turn(s)).toMatchObject({ status: 'skipped', code: 'COST_NOT_COMPUTABLE' });

    const free = await owner();
    const fs = await schedule(free);
    await assign(free, await entry(free, 'gratis', { input: '0', output: '0' }));
    expect(await turn(fs)).toMatchObject({ status: 'skipped', code: 'BUDGET_NOT_SET' });
    await budget(free, { call: '0.01', day: '0.01', month: '0.01' });
    expect((await turn(fs, 0, 60)).status).toBe('created');
  });

  it('principale che non ci sta e riserva che ci sta ⇒ il rapporto nasce; nessuna delle due ⇒ il motivo della principale', async () => {
    const o = await owner();
    const s = await schedule(o);
    await assign(o, await entry(o, 'caro', DEAR), await entry(o, 'economico', CHEAP));
    await cap(o, 1, eur(cost(CHEAP) - EUR_CENT));
    // Principale oltre il tetto per chiamata, riserva oltre il tetto dell'agente.
    await budget(o, { call: eur(cost(DEAR) - EUR_CENT) });
    expect(await turn(s)).toMatchObject({ status: 'skipped', code: 'CALL_BUDGET_EXCEEDED' });
    await cap(o, 2, eur(cost(CHEAP)));
    expect((await turn(s, 0, 60)).status).toBe('created');
  });

  it('due giri insieme: un solo turno e un solo rapporto, saltato o creato', async () => {
    const o = await owner();
    const s = await schedule(o);
    await assign(o, await entry(o, 'caro', DEAR));
    await budget(o, { call: '0.01' });
    const skipped = await Promise.all([turn(s), turn(s)]);
    expect(skipped.map((r) => r.status)).toEqual(['skipped', 'skipped']);
    expect((await sql`select count(*)::int as n from agent_report_schedule_turns where organization_id = ${o.org}`)[0]?.n).toBe(1);
    await budget(o);
    const results = await Promise.all([turn(s, 0, 60), turn(s, 0, 60)]);
    expect(results.filter((r) => r.status === 'created')).toHaveLength(1);
    expect(await reportCount(o)).toBe(1);
  });
});

describe('serie dei turni saltati', () => {
  const read = (o: Owner, cutoff = LONG_AGO) => readSkippedReports(db, { organizationId: o.org, cutoff });

  it('più giorni con lo stesso motivo ⇒ una serie sola; un rapporto creato la chiude; altra azienda isolata', async () => {
    const o = await owner();
    const other = await owner();
    const s = await schedule(o);
    for (const n of [0, 1, 2]) await turn(s, n);
    const first = (await turnRow(o, 0))?.id as string;
    expect(await read(o)).toEqual([{ turnId: first, code: 'BUDGET_NOT_SET', notify: true }]);
    expect(await read(other)).toEqual([]);
    // Il limite guarda l'ultimo turno, non il primo.
    expect(await read(o, at(2).toISOString())).toMatchObject([{ turnId: first, notify: true }]);
    expect(await read(o, at(2, 1).toISOString())).toMatchObject([{ turnId: first, notify: false }]);
    await budget(o);
    expect((await turn(s, 2, 600)).status).toBe('created');
    expect(await read(o)).toEqual([]);
    await closeReports(o);
    await budget(o, { call: '0.01' });
    await assign(o, await entry(o, 'caro', DEAR));
    await turn(s, 3);
    expect(await read(o)).toEqual([{ turnId: (await turnRow(o, 3))?.id, code: 'CALL_BUDGET_EXCEEDED', notify: true }]);
  });

  it('un salto che si scioglie da solo non spezza la serie; un motivo nuovo, una versione nuova o lo spegnimento sì', async () => {
    const o = await owner();
    const s = await schedule(o);
    await turn(s, 0);
    const first = (await turnRow(o, 0))?.id as string;
    await sql`insert into organization_controls ${sql({ organization_id: o.org, emergency_stop_active: true, last_change_reason: 'Prova', changed_by: o.user })}`;
    await turn(s, 1);
    expect(await read(o)).toEqual([{ turnId: first, code: 'BUDGET_NOT_SET', notify: false }]);
    await sql`update organization_controls set emergency_stop_active = false where organization_id = ${o.org}`;
    await turn(s, 2);
    expect(await read(o)).toEqual([{ turnId: first, code: 'BUDGET_NOT_SET', notify: true }]);
    await assign(o, await entry(o, 'caro', DEAR));
    await budget(o, { call: '0.01' });
    await turn(s, 3);
    expect(await read(o)).toEqual([{ turnId: (await turnRow(o, 3))?.id, code: 'CALL_BUDGET_EXCEEDED', notify: true }]);
    const s2 = await schedule(o, 2);
    expect(await read(o)).toEqual([]);
    await turn(s2, 4);
    expect(await read(o)).toMatchObject([{ turnId: (await turnRow(o, 4))?.id }]);
    await schedule(o, 3, false);
    expect(await read(o)).toEqual([]);
  });

  it('la lettura compressa dà lo stesso esito della regola pura su tutti i turni', async () => {
    const codes = ['BUDGET_NOT_SET', 'BUDGET_NOT_SET', 'EMERGENCY_STOP', 'CALL_BUDGET_EXCEEDED', 'BUDGET_EXHAUSTED', 'AGENT_MISSING'] as const;
    let state = 7;
    const next = (n: number) => (state = (state * 48271) % 2147483647) % n;
    for (let round = 0; round < 25; round++) {
      const o = await owner();
      const s = await schedule(o);
      const raw = Array.from({ length: 1 + next(9) }, (_, n) => ({
        organization_id: o.org, task_key: TASK, scheduled_for: day(n), schedule_id: s.id, status: 'skipped', skip_code: codes[next(codes.length)] as string, first_at: at(n), updated_at: at(n),
      }));
      const inserted = await sql`insert into agent_report_schedule_turns ${sql(raw)} returning id, schedule_id, skip_code, scheduled_for::text as day`;
      const facts = [...inserted]
        .sort((a, b) => (a.day < b.day ? 1 : -1))
        .map((row) => ({ turnId: row.id as string, scheduleId: row.schedule_id as string, status: 'skipped' as const, skipCode: row.skip_code as string }));
      const expected = reportSkipSeries(facts, s.id);
      expect(await read(o), raw.map((r) => r.skip_code).join(' ')).toEqual(expected ? [{ turnId: expected.turnId, code: expected.code, notify: expected.current }] : []);
    }
  });
});

describe('avviso nel database', () => {
  it('chiave con un motivo del proprietario e turno della stessa azienda; il turno creato nel frattempo non lo ferma', async () => {
    const o = await owner();
    const other = await owner();
    const s = await schedule(o);
    await turn(s);
    const id = (await turnRow(o, 0))?.id as string;
    const insert = (org: string, subject: string, key: string, fields: Record<string, unknown> = {}) =>
      sql`insert into notifications ${sql({ organization_id: org, kind: 'agent_report_skipped', key, subject_id: subject, status: 'pending', matured_at: T0, due_at: T0, ...fields } as never)}`;
    expect(await rejection(insert(other.org, id, `report-skip:${id}:BUDGET_NOT_SET`))).toMatch(/notifications_report_skip_guard/);
    const missing = '00000000-0000-4000-8000-000000000000';
    expect(await rejection(insert(o.org, missing, `report-skip:${missing}:BUDGET_NOT_SET`))).toMatch(/notifications_report_skip_guard/);
    for (const key of [`report-skip:${id}`, `report-skip:${id}:ALTRO`, `report-skip:${missing}:BUDGET_NOT_SET`, `agent-report:${id}`, `report-skip:${id}:BUDGET_NOT_SET:x`]) {
      expect(await rejection(insert(o.org, id, key)), key).toMatch(/notifications_key_ck/);
    }
    // Compito, stato e motivo del rapporto non si salvano con questo avviso.
    expect(await rejection(insert(o.org, id, `report-skip:${id}:BUDGET_NOT_SET`, { report_task_key: TASK }))).toMatch(/notifications_report_ck/);
    const allowed: string[] = [];
    for (const code of REPORT_SKIP_CODES) {
      const outcome = await rejection(insert(o.org, id, `report-skip:${id}:${code}`)).catch(() => 'ok');
      if (outcome === 'ok') allowed.push(code);
    }
    expect(allowed.sort()).toEqual([...REPORT_OWNER_SKIP_CODES].sort());
    const late = await schedule(other);
    await turn(late);
    const lateId = (await turnRow(other, 0))?.id as string;
    await budget(other);
    expect((await turn(late, 0, 60)).status).toBe('created');
    await insert(other.org, lateId, `report-skip:${lateId}:BUDGET_NOT_SET`);
  });
});
