import { formatEurAmount, type MaxCostResult, parseEurAmount } from '@iconweave/core';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createDatabase,
  type Database,
  finishModelCall,
  insertModelBudgetVersion,
  latestModelBudget,
  listModelBudgetVersions,
  type ModelCallTarget,
  readModelBudgetUsage,
  recordStartedModelCall,
  reserveModelCall,
} from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Tetto di spesa delle chiamate ai modelli (migrazione 0024), su PostgreSQL reale: versioni in sola aggiunta e in fila,
// valori del tetto controllati dal database, prenotazione obbligatoria sulle chiamate che partono e ricontrollata dal
// trigger (versione in vigore, per chiamata, mese e giorno di Roma), costo in euro solo a chiamata chiusa, somme del
// mese e del giorno, prenotazioni concorrenti serializzate, audit del proprietario, avvisi di soglia.
// Istanti sempre espliciti: nessun confronto tra l'orologio del processo e `now()` del database.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;
const A = { org: '', user: '', agents: {} as Record<string, string> };
const B = { org: '', user: '', agents: {} as Record<string, string> };

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 4 });
  db = connection.db;
  closeDb = connection.close;
  for (const [target, name] of [[A, 'A'], [B, 'B']] as const) {
    const seeded = await seedOwner(db, { organizationName: `Azienda ${name}`, email: `${name}@example.test`, fullName: name });
    target.org = seeded.organizationId;
    target.user = seeded.userId;
    const rows = await sql`select key, id from agents where organization_id = ${target.org}`;
    for (const row of rows) target.agents[row.key as string] = row.id as string;
  }
});

afterAll(async () => {
  await sql?.end();
  await closeDb?.();
  await testDb?.drop();
});

/** Messaggio dell'errore del database, anche quando Drizzle lo avvolge (`cause`), con il nome del vincolo. */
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

const T0 = new Date('2026-11-18T09:00:00.000Z');

interface VersionFields {
  monthly?: string;
  daily?: string;
  perCall?: string;
  rate?: string;
  thresholds?: number[];
  reason?: string;
  version?: number;
  org?: { org: string; user: string };
  user?: string;
}

async function nextVersion(org: string): Promise<number> {
  const [row] = await sql`select coalesce(max(version), 0)::int as v from model_budget_versions where organization_id = ${org}`;
  return (row?.v as number) + 1;
}

async function version(fields: VersionFields = {}) {
  const owner = fields.org ?? A;
  return insertModelBudgetVersion(db, {
    organizationId: owner.org,
    userId: fields.user ?? owner.user,
    version: fields.version ?? (await nextVersion(owner.org)),
    monthlyLimitEur: fields.monthly ?? '120.00',
    dailyLimitEur: fields.daily ?? '8.00',
    perCallLimitEur: fields.perCall ?? '2.00',
    usdEurRate: fields.rate ?? '0.92',
    alertThresholds: fields.thresholds ?? [50, 80],
    reason: fields.reason ?? 'Tetto proposto da D06',
    now: T0,
  });
}

describe('versioni del tetto', () => {
  it('in fila dalla prima; sola aggiunta', async () => {
    const owner = B;
    expect(await rejection(version({ org: owner, version: 2 }))).toMatch(/la versione nuova è 1, non 2/);
    const first = await version({ org: owner });
    expect(first).toMatchObject({ version: 1, monthlyLimitEur: '120.00', dailyLimitEur: '8.00', perCallLimitEur: '2.00', usdEurRate: '0.920000' });
    expect(first.alertThresholds).toEqual([50, 80]);
    expect(await rejection(version({ org: owner, version: 1 }))).toMatch(/la versione nuova è 2, non 1/);
    const second = await version({ org: owner, monthly: '200.00' });
    expect(second.version).toBe(2);
    expect((await latestModelBudget(db, owner.org))?.id).toBe(second.id);
    await expect(sql`update model_budget_versions set reason = 'altro' where id = ${first.id}`).rejects.toThrow(/non si modifica/);
    await expect(sql`delete from model_budget_versions where id = ${first.id}`).rejects.toThrow(/non si modifica né si cancella/);
    const page = await listModelBudgetVersions(db, { organizationId: owner.org, limit: 1, offset: 0 });
    expect(page.total).toBe(2);
    expect(page.rows.map((r) => r.version)).toEqual([2]);
  });

  it('tetti esatti, positivi, giorno ≤ mese, chiamata ≤ giorno, al più un milione', async () => {
    for (const [fields, pattern] of [
      [{ monthly: '0' }, /model_budget_versions_limits_ck/],
      [{ daily: '0', perCall: '0' }, /model_budget_versions_limits_ck/],
      [{ daily: '121' }, /model_budget_versions_limits_ck/],
      [{ perCall: '8.01' }, /model_budget_versions_limits_ck/],
      [{ monthly: '1000000.01', daily: '1', perCall: '1' }, /model_budget_versions_limits_ck/],
      [{ rate: '0' }, /model_budget_versions_rate_ck/],
    ] as const) {
      expect(await rejection(version(fields))).toMatch(pattern);
    }
  });

  it('soglie da 1 a 99 crescenti, al più quattro; nessuna ammessa', async () => {
    for (const thresholds of [[80, 50], [50, 50], [0], [100], [10, 20, 30, 40, 50]]) {
      expect(await rejection(version({ thresholds }))).toMatch(/model_budget_versions_thresholds_ck/);
    }
    await expect(sql`insert into model_budget_versions ${sql({
      organization_id: A.org, version: await nextVersion(A.org), monthly_limit_eur: '1', daily_limit_eur: '1', per_call_limit_eur: '1',
      alert_thresholds: [[50], [80]] as unknown as number[], usd_eur_rate: '1', reason: 'x', created_by: A.user,
    })}`).rejects.toThrow(/model_budget_versions_thresholds_ck/);
    const none = await version({ thresholds: [] });
    expect(none.alertThresholds).toEqual([]);
  });

  it('motivo obbligatorio e con un tetto di lunghezza; autore della stessa azienda', async () => {
    expect(await rejection(version({ reason: '   ' }))).toMatch(/model_budget_versions_reason_ck/);
    expect(await rejection(version({ reason: 'x'.repeat(2001) }))).toMatch(/model_budget_versions_reason_ck/);
    expect(await rejection(version({ user: B.user }))).toMatch(/model_budget_versions_created_by_fkey/);
  });

  it('audit: model_budget_changed solo del proprietario e con il motivo', async () => {
    const event = (fields: Record<string, unknown>) =>
      sql`insert into audit_events ${sql({ organization_id: A.org, kind: 'model_budget_changed', details: sql.json({}), ...fields } as never)}`;
    expect(await rejection(event({ actor_kind: 'owner', actor_user_id: A.user }))).toMatch(/audit_events_model_budget_ck/);
    expect(await rejection(event({ actor_kind: 'agent', agent_key: 'cfo', reason: 'Alzato' }))).toMatch(/audit_events_model_budget_ck/);
    await event({ actor_kind: 'owner', actor_user_id: A.user, reason: 'Primo tetto' });
  });
});

/** Voce, assegnazione e bersaglio di una chiamata dell'agente `rnd` nell'azienda indicata. */
async function targetFor(owner: { org: string; user: string }): Promise<ModelCallTarget> {
  const [agent] = await sql`select id from agents where organization_id = ${owner.org} and key = 'rnd'`;
  const [entry] = await sql`
    insert into model_catalog_entries (organization_id, key, label, route, model_id, route_config, retention, dpa,
      input_price_per_mtok, output_price_per_mtok, price_currency, prices_as_of, capabilities, version, created_by)
    values (${owner.org}, 'voce-rnd', 'Modello', 'anthropic_api', 'claude-opus-5-5', '{}'::jsonb, 'standard', true, '5', '25', 'USD',
      '2026-11-17', '{"structured_output": true, "max_context_tokens": 1000000}'::jsonb, 1, ${owner.user})
    returning id`;
  const [assignment] = await sql`
    insert into model_assignments (organization_id, agent_id, version, primary_entry_id, effort, created_by)
    values (${owner.org}, ${agent?.id as string}, 1, ${entry?.id as string}, 'medium', ${owner.user}) returning id`;
  return {
    agentId: agent?.id as string,
    dataClass: 'public',
    assignmentId: assignment?.id as string,
    entryId: entry?.id as string,
    route: 'anthropic_api',
    modelId: 'claude-opus-5-5',
    region: 'us',
    overrideId: null,
    attempt: 1,
  };
}

describe('prenotazione sulle chiamate', () => {
  const owner = { org: '', user: '' };
  let target: ModelCallTarget;
  let current = '';

  beforeAll(async () => {
    // Azienda a parte, con un tetto suo: le somme di questa sezione partono da zero.
    const seeded = await seedOwner(db, { organizationName: 'Azienda C', email: 'c@example.test', fullName: 'C' });
    owner.org = seeded.organizationId;
    owner.user = seeded.userId;
    target = await targetFor(owner);
    current = (await version({ org: owner, monthly: '10.00', daily: '5.00', perCall: '2.00' })).id;
  });

  const start = (reservedEur: string, now: Date, budgetVersionId = current) =>
    recordStartedModelCall(db, { organizationId: owner.org, agentKey: 'rnd', taskKey: 'rnd.research', target, now, reservation: { budgetVersionId, reservedEur } });
  const close = (callId: string, startedAt: Date, costEur: string | null) =>
    finishModelCall(db, {
      organizationId: owner.org,
      callId,
      startedAt,
      finishedAt: new Date(startedAt.getTime() + 1000),
      outcome: { status: 'failed', errorCode: 'AUTH', usage: null },
      costEur,
    });

  it('per chiamata e giorno ricontrollati dal trigger; prenotazione zero sempre ammessa', async () => {
    const at = new Date('2026-11-18T10:00:00.000Z');
    expect(await rejection(start('2.01', at))).toMatch(/oltre il tetto per chiamata/);
    expect(await rejection(start('0.005', at))).toMatch(/model_calls_reserved_ck/);
    const first = await start('2.00', at);
    const second = await start('2.00', at);
    expect(await rejection(start('1.01', at))).toMatch(/oltre il tetto del giorno/);
    await start('1.00', at);
    await start('0', at);
    // chiusa: conta il costo in euro, non più la prenotazione ⇒ si libera spazio
    await close(first, at, '0.50');
    await close(second, at, '0');
    const usage = await readModelBudgetUsage(db, { organizationId: owner.org, now: at });
    expect(formatEurAmount(usage.day.spent)).toBe('0.5000');
    expect(formatEurAmount(usage.day.reserved)).toBe('1.0000');
    expect(formatEurAmount(usage.day.committed)).toBe('1.5000');
    expect(usage.openReservations.count).toBe(1);
    await start('2.00', at);
  });

  it('il giorno è quello di Roma; il mese somma tutti i giorni e blocca oltre il tetto', async () => {
    // 18/11 23:30 UTC è già il 19 a Roma: un giorno nuovo, stesso mese.
    const tomorrow = new Date('2026-11-18T23:30:00.000Z');
    const before = await readModelBudgetUsage(db, { organizationId: owner.org, now: tomorrow });
    expect(before.day.label).toBe('2026-11-19');
    expect(before.day.committed).toBe(0n);
    expect(formatEurAmount(before.month.committed)).toBe('3.5000');
    await start('2.00', tomorrow);
    await start('2.00', tomorrow);
    await start('1.00', tomorrow);
    expect(formatEurAmount((await readModelBudgetUsage(db, { organizationId: owner.org, now: tomorrow })).month.committed)).toBe('8.5000');
    const later = new Date('2026-11-20T10:00:00.000Z');
    await start('1.50', later);
    expect(await rejection(start('0.01', later))).toMatch(/oltre il tetto del mese/);
    // dicembre: mese nuovo
    const december = new Date('2026-11-30T23:00:00.000Z');
    const fresh = await readModelBudgetUsage(db, { organizationId: owner.org, now: december });
    expect(fresh.month.label).toBe('2026-12');
    expect(fresh.month.committed).toBe(0n);
    // le prenotazioni ancora aperte restano contate nel loro mese e nel totale delle aperte
    expect(fresh.openReservations.count).toBeGreaterThan(0);
  });

  it('solo con la versione in vigore; mai su una riga negata; costo in euro solo alla chiusura e una volta', async () => {
    const at = new Date('2026-12-02T10:00:00.000Z');
    const old = current;
    current = (await version({ org: owner, monthly: '10.00', daily: '5.00', perCall: '2.00' })).id;
    expect(await rejection(start('1.00', at, old))).toMatch(/non usa il tetto in vigore/);
    const id = await start('1.00', at);
    await expect(sql`update model_calls set reserved_eur = 0.5 where id = ${id}`).rejects.toThrow(/prenotazione non cambiano/);
    expect(await rejection(close(id, at, null))).toMatch(/model_calls_cost_eur_ck/);
    await close(id, at, '0.4000');
    await expect(sql`update model_calls set cost_eur = 0 where id = ${id}`).rejects.toThrow(/già chiusa|costo in euro non cambia/);
    await expect(
      sql`insert into model_calls ${sql({
        organization_id: owner.org, agent_key: 'rnd', task_key: 'rnd.research', status: 'denied', deny_code: 'BUDGET_DAY_EXCEEDED',
        started_at: at, finished_at: at, duration_ms: 0, budget_version_id: current, reserved_eur: '1.00',
      })}`,
    ).rejects.toThrow(/model_calls_reserved_ck/);
    await sql`insert into model_calls ${sql({
      organization_id: owner.org, agent_key: 'rnd', task_key: 'rnd.research', status: 'denied', deny_code: 'BUDGET_DAY_EXCEEDED',
      started_at: at, finished_at: at, duration_ms: 0, budget_version_id: current,
    })}`;
    await expect(
      sql`insert into model_calls ${sql({
        organization_id: owner.org, agent_key: 'rnd', task_key: 'rnd.research', status: 'denied', deny_code: 'X',
        started_at: at, finished_at: at, duration_ms: 0, cost_eur: '0',
      })}`,
    ).rejects.toThrow(/nasce senza costo in euro/);
  });

  it('prenotazioni concorrenti: insieme oltre il residuo del giorno ⇒ una sola passa', async () => {
    const at = new Date('2026-12-10T10:00:00.000Z');
    const cost = (eur: string) => (): MaxCostResult => ({ ok: true, reservationEur: parseEurAmount(eur), inputTokens: 1, outputTokens: 1 });
    const reserve = () =>
      reserveModelCall(db, { organizationId: owner.org, agentKey: 'rnd', taskKey: 'rnd.research', target, now: at, cost: cost('2.00') });
    await reserve();
    await reserve();
    // residuo del giorno: 1,00 €; due prenotazioni da 1,00 in parallelo
    const both = await Promise.all([
      reserveModelCall(db, { organizationId: owner.org, agentKey: 'rnd', taskKey: 'rnd.research', target, now: at, cost: cost('1.00') }),
      reserveModelCall(db, { organizationId: owner.org, agentKey: 'rnd', taskKey: 'rnd.research', target, now: at, cost: cost('1.00') }),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual(['denied', 'reserved']);
    const denied = both.find((r) => r.status === 'denied');
    expect(denied).toMatchObject({ code: 'BUDGET_DAY_EXCEEDED' });
    const [row] = await sql`select status, deny_code, budget_version_id, reserved_eur from model_calls where id = ${denied?.callId as string}`;
    expect(row).toEqual({ status: 'denied', deny_code: 'BUDGET_DAY_EXCEEDED', budget_version_id: current, reserved_eur: null });
  });

  it('senza tetto ⇒ negata BUDGET_NOT_SET (anche a prezzo zero), riga denied senza versione; costo non calcolabile ⇒ il suo codice', async () => {
    const seeded = await seedOwner(db, { organizationName: 'Azienda D', email: 'd@example.test', fullName: 'D' });
    const dTarget = await targetFor({ org: seeded.organizationId, user: seeded.userId });
    const free = () => ({ ok: true as const, reservationEur: 0n, inputTokens: 1, outputTokens: 1 });
    const result = await reserveModelCall(db, {
      organizationId: seeded.organizationId,
      agentKey: 'rnd',
      taskKey: 'rnd.research',
      target: dTarget,
      now: T0,
      cost: free,
    });
    expect(result).toMatchObject({ status: 'denied', code: 'BUDGET_NOT_SET', limits: null });
    const [row] = await sql`select status, deny_code, budget_version_id, entry_id from model_calls where id = ${result.callId}`;
    expect(row).toEqual({ status: 'denied', deny_code: 'BUDGET_NOT_SET', budget_version_id: null, entry_id: dTarget.entryId });
    const unsupported = await reserveModelCall(db, {
      organizationId: owner.org,
      agentKey: 'rnd',
      taskKey: 'rnd.research',
      target,
      now: new Date('2026-12-11T10:00:00.000Z'),
      cost: () => ({ ok: false, code: 'BUDGET_CURRENCY_UNSUPPORTED' }),
    });
    expect(unsupported).toMatchObject({ status: 'denied', code: 'BUDGET_CURRENCY_UNSUPPORTED' });
  });
});

describe('avvisi di soglia della spesa', () => {
  it('chiave con mese, soglia e versione; numeri presenti e immutabili; versione della stessa azienda', async () => {
    const v = await version();
    const base = {
      organization_id: A.org,
      kind: 'model_budget_threshold',
      subject_id: v.id,
      status: 'pending',
      matured_at: T0,
      due_at: T0,
      budget_month: '2026-11',
      budget_threshold: 80,
      budget_committed_eur: '96.0000',
      budget_limit_eur: '120.00',
    };
    const [row] = await sql`insert into notifications ${sql({ ...base, key: `model-budget:2026-11:80:${v.id}` })} returning id`;
    await expect(sql`update notifications set budget_committed_eur = 1 where id = ${row?.id as string}`).rejects.toThrow(/non cambiano/);
    expect(await rejection(sql`insert into notifications ${sql({ ...base, key: `model-budget:2026-11:50:${v.id}` })}`)).toMatch(
      /notifications_key_ck/,
    );
    expect(
      await rejection(sql`insert into notifications ${sql({ ...base, budget_threshold: 50, budget_limit_eur: null, key: `model-budget:2026-11:50:${v.id}` })}`),
    ).toMatch(/notifications_budget_ck/);
    expect(
      await rejection(
        sql`insert into notifications ${sql({ ...base, kind: 'approval_pending', key: `approval:${v.id}` })}`,
      ),
    ).toMatch(/notifications_budget_ck/);
    const other = await version({ org: B });
    expect(
      await rejection(sql`insert into notifications ${sql({ ...base, subject_id: other.id, key: `model-budget:2026-11:80:${other.id}` })}`),
    ).toMatch(/versione del tetto di questa azienda/);
  });

  it('preferenza «Spesa dei modelli» accesa per le aziende esistenti', async () => {
    await sql`insert into notification_settings ${sql({
      organization_id: A.org, approvals_enabled: true, uncertain_enabled: true, failures_enabled: true, digest_enabled: true,
      quiet_start_minute: 1260, quiet_end_minute: 420, digest_minute: 450, version: 1, updated_by: A.user,
    })}`;
    const [row] = await sql`select model_budget_enabled from notification_settings where organization_id = ${A.org}`;
    expect(row?.model_budget_enabled).toBe(true);
  });
});
