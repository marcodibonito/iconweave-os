import { randomBytes } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { evaluateGateEvidence } from '@iconweave/core';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  closeLostWorkerExecutions,
  createDatabase,
  type Database,
  expireStaleReports,
  failQueuedAgentReport,
  finishAgentReport,
  readGateFacts,
  registerWorkerInstance,
  stopWorkerInstance,
} from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, migrationsFolder, type TestDatabase } from '../src/testing.js';

// Costi attribuiti (migrazione 0067, puntata 76) su PostgreSQL reale: ogni chiamata a un modello nasce collegata al suo
// rapporto (`model_calls.agent_report_id`), il collegamento non cambia, il rapporto è in corso, dello stesso agente e
// dello stesso compito; chiudendo un rapporto da qualunque strada `model_call_ids` si completa con le chiamate collegate;
// il riempimento delle righe di prima viene solo dagli elenchi salvati; l'evidenza `COSTS_ATTRIBUTED` con i quattro esiti.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;

interface Owner {
  org: string;
  user: string;
  cto: string;
  ceo: string;
  entry: string;
  ctoAssignment: string;
  ceoAssignment: string;
  budget: string;
}
const A: Owner = { org: '', user: '', cto: '', ceo: '', entry: '', ctoAssignment: '', ceoAssignment: '', budget: '' };
const B: Owner = { ...A };

let T0 = new Date('2026-11-01T10:00:00.000Z');
const MIN = 60_000;
const at = (minutes: number) => new Date(T0.getTime() + minutes * MIN);

async function setupOwner(sqlc: postgres.Sql, database: Database, target: Owner, name: string, withModels = true): Promise<void> {
  const seeded = await seedOwner(database, { organizationName: `Costi ${name}`, email: `costi-${name.toLowerCase()}@example.test`, fullName: name });
  target.org = seeded.organizationId;
  target.user = seeded.userId;
  const agents = await sqlc`select id, key from agents where organization_id = ${target.org} and key in ('cto', 'ceo')`;
  target.cto = agents.find((row) => row.key === 'cto')?.id as string;
  target.ceo = agents.find((row) => row.key === 'ceo')?.id as string;
  if (!withModels) return;
  const [entry] = await sqlc`
    insert into model_catalog_entries (organization_id, key, label, route, model_id, route_config, retention, dpa,
      input_price_per_mtok, output_price_per_mtok, price_currency, prices_as_of, capabilities, active, version, created_by)
    values (${target.org}, 'voce-prova', 'Voce di prova', 'openai_chatgpt', 'modello-prova', '{}'::jsonb,
      'standard', true, '0', '0', 'USD', '2026-11-17', '{"structured_output": true, "max_context_tokens": 1000000}'::jsonb, true, 1, ${target.user})
    returning id`;
  target.entry = entry?.id as string;
  for (const [agentId, key] of [[target.cto, 'ctoAssignment'], [target.ceo, 'ceoAssignment']] as const) {
    const [assignment] = await sqlc`
      insert into model_assignments (organization_id, agent_id, version, primary_entry_id, effort, created_by)
      values (${target.org}, ${agentId}, 1, ${target.entry}, 'medium', ${target.user}) returning id`;
    target[key] = assignment?.id as string;
  }
  const [budget] = await sqlc`insert into model_budget_versions ${sqlc({
    organization_id: target.org,
    version: 1,
    monthly_limit_eur: '120.00',
    daily_limit_eur: '8.00',
    per_call_limit_eur: '2.00',
    alert_thresholds: [50, 80],
    usd_eur_rate: '0.920000',
    reason: 'Tetto di prova',
    created_by: target.user,
  })} returning id`;
  target.budget = budget?.id as string;
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 4 });
  db = connection.db;
  closeDb = connection.close;
  await setupOwner(sql, db, A, 'A');
  await setupOwner(sql, db, B, 'B');
});

afterAll(async () => {
  await sql?.end();
  await closeDb?.();
  await testDb?.drop();
});

beforeEach(async () => {
  T0 = new Date(T0.getTime() + 24 * 60 * MIN);
  await sql`update agent_reports set status = 'failed', outcome_code = 'QUEUE_EXPIRED', finished_at = coalesce(started_at, requested_at), lease_until = null
    where status in ('queued', 'running')`;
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

async function queuedReport(owner: Owner, taskKey = 'cto.system_report', agentId = owner.cto): Promise<string> {
  const [row] = await sql`insert into agent_reports ${sql({
    organization_id: owner.org,
    agent_id: agentId,
    task_key: taskKey,
    requested_by: owner.user,
    requested_at: at(-10),
  })} returning id`;
  return row?.id as string;
}

async function runningReport(owner: Owner, options: { instanceId?: string | null; taskKey?: string; agentId?: string } = {}): Promise<string> {
  const id = await queuedReport(owner, options.taskKey, options.agentId);
  await sql`update agent_reports set status = 'running', started_at = ${at(-9)}, lease_until = ${at(30)},
    input = '{"schemaVersion":1}'::jsonb, input_hash = ${'a'.repeat(64)}, worker_instance_id = ${options.instanceId ?? null}
    where id = ${id}`;
  return id;
}

interface CallOptions {
  reportId?: string | null;
  agentKey?: string;
  taskKey?: string;
  startedAt?: Date;
  status?: 'started' | 'failed' | 'completed' | 'denied';
  reservedEur?: string;
  costEur?: string;
}

/** Chiamata del CTO (di prova): nasce `started` con la prenotazione, poi si chiude se richiesto. */
async function call(owner: Owner, options: CallOptions = {}): Promise<string> {
  const agentKey = options.agentKey ?? 'cto';
  const agentId = agentKey === 'ceo' ? owner.ceo : owner.cto;
  const taskKey = options.taskKey ?? 'cto.system_report';
  const startedAt = options.startedAt ?? at(-5);
  if (options.status === 'denied') {
    const [row] = await sql`insert into model_calls ${sql({
      organization_id: owner.org,
      agent_key: agentKey,
      agent_id: agentId,
      task_key: taskKey,
      status: 'denied',
      deny_code: 'MODEL_NOT_ASSIGNED',
      started_at: startedAt,
      finished_at: startedAt,
      duration_ms: 0,
      agent_report_id: options.reportId ?? null,
    })} returning id`;
    return row?.id as string;
  }
  const [row] = await sql`insert into model_calls ${sql({
    organization_id: owner.org,
    budget_version_id: owner.budget,
    reserved_eur: options.reservedEur ?? '0',
    agent_key: agentKey,
    agent_id: agentId,
    task_key: taskKey,
    data_class: 'internal',
    assignment_id: agentKey === 'ceo' ? owner.ceoAssignment : owner.ctoAssignment,
    entry_id: owner.entry,
    route: 'openai_chatgpt',
    model_id: 'modello-prova',
    region: 'us',
    attempt: 1,
    status: 'started',
    started_at: startedAt,
    agent_report_id: options.reportId ?? null,
  })} returning id`;
  const id = row?.id as string;
  if (options.status === 'failed' || options.status === 'completed') {
    await sql`update model_calls set ${sql({
      status: 'failed',
      error_code: 'NETWORK',
      finished_at: new Date(startedAt.getTime() + 1000),
      duration_ms: 1000,
      cost_eur: options.costEur ?? '0',
    })} where id = ${id}`;
  }
  return id;
}

const callIds = async (reportId: string): Promise<string[]> => {
  const [row] = await sql`select model_call_ids from agent_reports where id = ${reportId}`;
  return row?.model_call_ids as string[];
};

describe('collegamento alla nascita (guardiano)', () => {
  it('il rapporto è in corso, dello stesso agente e compito, della stessa azienda', async () => {
    // un rapporto in coda non riceve chiamate
    const queued = await queuedReport(A);
    expect(await rejection(call(A, { reportId: queued }))).toMatch(/non è in corso \(queued\)/);
    await failQueuedAgentReport(db, { organizationId: A.org, reportId: queued, now: at(-9), outcomeCode: 'INPUT_TOO_LARGE' });

    const running = await runningReport(A);
    const linked = await call(A, { reportId: running });
    const [row] = await sql`select agent_report_id from model_calls where id = ${linked}`;
    expect(row?.agent_report_id).toBe(running);
    // anche una riga negata nasce collegata
    const denied = await call(A, { reportId: running, status: 'denied' });
    expect((await sql`select agent_report_id from model_calls where id = ${denied}`)[0]?.agent_report_id).toBe(running);
    // compito diverso, agente diverso
    expect(await rejection(call(A, { reportId: running, taskKey: 'cto.offer_estimate' }))).toMatch(/agente o compito diversi/);
    expect(await rejection(call(A, { reportId: running, agentKey: 'ceo', taskKey: 'cto.system_report' }))).toMatch(/agente o compito diversi/);
    // senza l'identificativo dell'agente (come `agent_reports_guard` per `model_call_ids`)
    expect(
      await rejection(sql`insert into model_calls ${sql({
        organization_id: A.org,
        agent_key: 'cto',
        task_key: 'cto.system_report',
        status: 'denied',
        deny_code: 'MODEL_NOT_ASSIGNED',
        started_at: at(-5),
        finished_at: at(-5),
        duration_ms: 0,
        agent_report_id: running,
      })}`),
    ).toMatch(/agente o compito diversi/);
    // rapporto di un'altra azienda: non esiste in questa
    const other = await runningReport(B);
    expect(await rejection(call(A, { reportId: other }))).toMatch(/rapporto inesistente in questa azienda/);
  });

  it('il collegamento non cambia: né aggiunto dopo, né tolto, né spostato', async () => {
    // Il guardiano delle chiamate ammette solo la chiusura: il collegamento si prova insieme a una chiusura valida.
    const close = { status: 'failed', error_code: 'NETWORK', finished_at: at(0), duration_ms: 10, cost_eur: '0' };
    const first = await runningReport(A);
    const linked = await call(A, { reportId: first });
    const loose = await call(A);
    expect(await rejection(sql`update model_calls set ${sql({ ...close, agent_report_id: first })} where id = ${loose}`)).toMatch(/non cambia/);
    expect(await rejection(sql`update model_calls set ${sql({ ...close, agent_report_id: null })} where id = ${linked}`)).toMatch(/non cambia/);
    const open = await call(A, { reportId: first });
    // chiudere la chiamata (esito) resta possibile mentre il rapporto è in corso
    await sql`update model_calls set ${sql(close)} where id = ${linked}`;
    expect((await sql`select status, agent_report_id from model_calls where id = ${linked}`)[0]).toMatchObject({ status: 'failed', agent_report_id: first });
    // chiuso il rapporto, la chiamata ancora aperta si chiude come interrotta (0084) e resta del suo rapporto
    await finishAgentReport(db, { organizationId: A.org, reportId: first, now: at(1), outcome: { status: 'failed', outcomeCode: 'UNKNOWN', modelCallIds: [] } });
    expect((await sql`select status, error_code, agent_report_id from model_calls where id = ${open}`)[0]).toMatchObject({
      status: 'failed',
      error_code: 'INTERRUPTED',
      agent_report_id: first,
    });
    const second = await runningReport(A);
    const moved = await call(A, { reportId: second });
    expect(await rejection(sql`update model_calls set ${sql({ ...close, agent_report_id: first })} where id = ${moved}`)).toMatch(/non cambia/);
    await finishAgentReport(db, { organizationId: A.org, reportId: second, now: at(1), outcome: { status: 'failed', outcomeCode: 'UNKNOWN', modelCallIds: [] } });
  });

  it('mai insieme a una riga di un confronto; chiave esterna composta sull\'azienda', async () => {
    const [check] = await sql`select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'model_calls_attribution_ck'`;
    expect(check?.def).toMatch(/agent_report_id IS NULL\) OR \(comparison_item_id IS NULL/);
    const [fk] = await sql`select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'model_calls_agent_report_id_fkey'`;
    expect(fk?.def).toBe('FOREIGN KEY (organization_id, agent_report_id) REFERENCES agent_reports(organization_id, id)');
  });

  it('un rapporto chiuso non riceve chiamate nuove (lease scaduto, worker perso)', async () => {
    const report = await runningReport(A);
    await expireStaleReports(db, { organizationId: A.org, now: at(60) });
    expect(await rejection(call(A, { reportId: report }))).toMatch(/non è in corso \(failed\)/);
  });
});

describe('chiusura coerente: model_call_ids dalle chiamate collegate', () => {
  it('eccezione della porta (runner, `modelCallIds: []`) ⇒ le chiamate collegate ci sono, in ordine di partenza', async () => {
    const report = await runningReport(A);
    const second = await call(A, { reportId: report, startedAt: at(-2), status: 'failed' });
    const first = await call(A, { reportId: report, startedAt: at(-4), status: 'failed' });
    await call(A); // senza padrone: non entra
    const closed = await finishAgentReport(db, { organizationId: A.org, reportId: report, now: at(0), outcome: { status: 'failed', outcomeCode: 'UNKNOWN', modelCallIds: [] } });
    expect(closed?.modelCallIds).toEqual([first, second]);
  });

  it('elenco già dato: resta nel suo ordine, si aggiungono le mancanti; una chiamata di un altro rapporto è rifiutata', async () => {
    const report = await runningReport(A);
    const a = await call(A, { reportId: report, startedAt: at(-4), status: 'failed' });
    const b = await call(A, { reportId: report, startedAt: at(-3), status: 'failed' });
    const c = await call(A, { reportId: report, startedAt: at(-2), status: 'failed' });
    const closed = await finishAgentReport(db, { organizationId: A.org, reportId: report, now: at(0), outcome: { status: 'denied', outcomeCode: 'BUDGET_DAY_EXCEEDED', modelCallIds: [c, a] } });
    expect(closed?.modelCallIds).toEqual([c, a, b]);

    const other = await runningReport(A);
    const foreign = await call(A, { reportId: other, status: 'failed' });
    await finishAgentReport(db, { organizationId: A.org, reportId: other, now: at(0), outcome: { status: 'failed', outcomeCode: 'UNKNOWN', modelCallIds: [] } });
    const mine = await runningReport(A);
    expect(
      await rejection(finishAgentReport(db, { organizationId: A.org, reportId: mine, now: at(0), outcome: { status: 'failed', outcomeCode: 'UNKNOWN', modelCallIds: [foreign] } })),
    ).toMatch(/collegata a un altro rapporto/);
  });

  it('completato: la chiamata collegata compare anche se chi chiude la dimentica', async () => {
    const report = await runningReport(A);
    const given = await call(A, { reportId: report, startedAt: at(-4), status: 'failed' });
    const forgotten = await call(A, { reportId: report, startedAt: at(-3), status: 'failed' });
    const closed = await finishAgentReport(db, {
      organizationId: A.org,
      reportId: report,
      now: at(0),
      outcome: {
        status: 'completed',
        output: { summary: 'x', status: 'ok', findings: [], suggestions: [] },
        modelCallIds: [given],
        modelEntryId: A.entry,
        region: 'us',
        forced: false,
        estimatedCost: '0',
        currency: 'USD',
      },
    });
    expect(closed?.modelCallIds).toEqual([given, forgotten]);
  });

  it('WORKER_STOPPED (arresto ordinato) e WORKER_LOST (istanza persa) ⇒ chiamate a metà dentro il rapporto, nessuna nuova chiamata', async () => {
    const stoppedInstance = (await registerWorkerInstance(db, { now: at(-20), codeVersion: '0067_prova', hostHash: '0123456789ab' })).id;
    const stopped = await runningReport(A, { instanceId: stoppedInstance });
    const inFlight = await call(A, { reportId: stopped, reservedEur: '0' }); // in volo: resta `started`
    const before = Number((await sql`select count(*)::int as n from model_calls where organization_id = ${A.org}`)[0]?.n);
    await stopWorkerInstance(db, { id: stoppedInstance, now: at(0) });
    const [stoppedRow] = await sql`select status, outcome_code, model_call_ids from agent_reports where id = ${stopped}`;
    expect(stoppedRow).toMatchObject({ status: 'failed', outcome_code: 'WORKER_STOPPED', model_call_ids: [inFlight] });
    // dalla 0084 la chiamata in volo si chiude come interrotta nella stessa transazione, senza una chiamata nuova
    const [callRow] = await sql`select status, error_code, agent_report_id from model_calls where id = ${inFlight}`;
    expect(callRow).toMatchObject({ status: 'failed', error_code: 'INTERRUPTED', agent_report_id: stopped });

    const lostInstance = (await registerWorkerInstance(db, { now: at(-20), codeVersion: '0067_prova', hostHash: '0123456789ab' })).id;
    const lost = await runningReport(A, { instanceId: lostInstance });
    const lostCall = await call(A, { reportId: lost, status: 'failed' });
    await closeLostWorkerExecutions(db, { now: at(10), lostAfterMs: 60_000 });
    expect((await sql`select outcome_code, model_call_ids from agent_reports where id = ${lost}`)[0]).toMatchObject({ outcome_code: 'WORKER_LOST', model_call_ids: [lostCall] });
    // le chiusure non scrivono chiamate
    expect(Number((await sql`select count(*)::int as n from model_calls where organization_id = ${A.org}`)[0]?.n)).toBe(before + 1);
  });

  it('LEASE_EXPIRED e QUEUE_EXPIRED dal controllo di scadenza; failQueued', async () => {
    const leased = await runningReport(A);
    const leasedCall = await call(A, { reportId: leased });
    const queued = await queuedReport(A, 'ceo.briefing', A.ceo);
    const expired = await expireStaleReports(db, { organizationId: A.org, now: at(24 * 60), queuedExpirySeconds: 60 });
    expect(expired.map((row) => row.outcomeCode).sort()).toEqual(['LEASE_EXPIRED', 'QUEUE_EXPIRED']);
    expect(await callIds(leased)).toEqual([leasedCall]);
    expect(await callIds(queued)).toEqual([]);
    const other = await queuedReport(A);
    await failQueuedAgentReport(db, { organizationId: A.org, reportId: other, now: at(0), outcomeCode: 'INPUT_TOO_LARGE' });
    expect(await callIds(other)).toEqual([]);
  });
});

describe('evidenza «Costi attribuiti»', () => {
  const evidence = async (owner: Owner, gate: 'G2' | 'G4', now: Date) => {
    const facts = await readGateFacts(db, { organizationId: owner.org, now });
    const result = evaluateGateEvidence(gate, facts).find((item) => item.code === 'COSTS_ATTRIBUTED');
    return { facts, result };
  };

  it('nessuna chiamata ⇒ non valutabile; attribuite ⇒ soddisfatta; una senza padrone ⇒ non soddisfatta; con un importo contata a parte', async () => {
    const C: Owner = { ...A };
    await setupOwner(sql, db, C, 'C');
    const now = at(0);
    expect((await evidence(C, 'G2', now)).result).toMatchObject({ outcome: 'not_assessable', reason: 'NO_DATA' });

    // negate prima di partire: non contano
    await call(C, { status: 'denied', startedAt: at(-10) });
    expect((await evidence(C, 'G4', now)).result).toMatchObject({ outcome: 'not_assessable' });

    const report = await runningReport(C);
    await call(C, { reportId: report, startedAt: at(-5), status: 'failed', costEur: '0.0100' });
    expect((await evidence(C, 'G2', now)).result).toMatchObject({ outcome: 'met', reason: null, counts: { days: 30, modelCalls: 1, toReport: 1, unattributed: 0 } });

    // senza padrone, senza importo
    await call(C, { startedAt: at(-4), status: 'failed', costEur: '0' });
    const unowned = await evidence(C, 'G2', now);
    expect(unowned.result).toMatchObject({ outcome: 'not_met', reason: 'UNATTRIBUTED_CALLS', counts: { modelCalls: 2, unattributed: 1, unattributedWithAmount: 0 } });
    // senza padrone con un costo, e una in corso con una prenotazione
    await call(C, { startedAt: at(-3), status: 'failed', costEur: '0.0200' });
    await call(C, { startedAt: at(-2), reservedEur: '0.0500' });
    const withAmount = await evidence(C, 'G4', now);
    expect(withAmount.facts).toMatchObject({
      modelCallsRecent: 4,
      modelCallsRecentToReport: 1,
      modelCallsRecentToComparison: 0,
      modelCallsRecentUnattributed: 3,
      modelCallsRecentUnattributedWithAmount: 2,
    });
    expect(withAmount.result).toMatchObject({ outcome: 'not_met', reason: 'UNATTRIBUTED_CALLS' });

    // fuori dalla finestra di 30 giorni: non contano più
    expect((await evidence(C, 'G2', new Date(now.getTime() + 31 * 24 * 60 * MIN))).result).toMatchObject({ outcome: 'not_assessable' });
    // un'altra azienda non vede queste chiamate
    expect((await evidence(B, 'G2', now)).facts.modelCallsRecentUnattributed).toBe(0);
  });
});

describe('riempimento delle righe di prima (dalla 0066 alla 0067)', () => {
  it('solo dagli elenchi salvati, stessa azienda, agente e compito; una chiamata elencata da due rapporti resta senza', async () => {
    const adminUrl = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? 'postgres://iconweave:iconweave@localhost:5432/iconweave';
    const name = `iconweave_test_${randomBytes(6).toString('hex')}`;
    const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
    const folder = mkdtempSync(join(tmpdir(), 'iw-migrazioni-'));
    let client: postgres.Sql | null = null;
    let data: postgres.Sql | null = null;
    let close: (() => Promise<void>) | null = null;
    try {
      // cartella delle migrazioni fino alla 0066
      const journal = JSON.parse(readFileSync(join(migrationsFolder, 'meta', '_journal.json'), 'utf8')) as { entries: Array<{ idx: number; tag: string }> };
      const before = { ...journal, entries: journal.entries.filter((entry) => entry.idx <= 66) };
      expect(before.entries.at(-1)?.tag).toBe('0066_indice_eventi_per_tipo');
      mkdirSync(join(folder, 'meta'));
      writeFileSync(join(folder, 'meta', '_journal.json'), JSON.stringify(before));
      for (const file of readdirSync(migrationsFolder).filter((item) => item.endsWith('.sql'))) copyFileSync(join(migrationsFolder, file), join(folder, file));

      await admin.unsafe(`create database ${name}`);
      const url = new URL(adminUrl);
      url.pathname = `/${name}`;
      client = postgres(url.toString(), { max: 1, onnotice: () => undefined });
      await migrate(drizzle(client), { migrationsFolder: folder });
      // drizzle cambia i serializzatori del client delle migrazioni: i dati passano da un client loro
      data = postgres(url.toString(), { max: 1, onnotice: () => undefined });
      const connection = createDatabase(url.toString(), { max: 2 });
      close = connection.close;
      const owner: Owner = { ...A };
      const c = data;
      await setupOwner(c, connection.db, owner, 'Prima');
      const other: Owner = { ...A };
      await setupOwner(c, connection.db, other, 'Altra');

      const insertCall = async (target: Owner, startedAt: Date, agentKey = 'cto', taskKey = 'cto.system_report') => {
        const [row] = await c`insert into model_calls ${c({
          organization_id: target.org,
          budget_version_id: target.budget,
          reserved_eur: '0',
          agent_key: agentKey,
          agent_id: agentKey === 'ceo' ? target.ceo : target.cto,
          task_key: taskKey,
          data_class: 'internal',
          assignment_id: agentKey === 'ceo' ? target.ceoAssignment : target.ctoAssignment,
          entry_id: target.entry,
          route: 'openai_chatgpt',
          model_id: 'modello-prova',
          region: 'us',
          attempt: 1,
          status: 'started',
          started_at: startedAt,
        })} returning id`;
        const id = row?.id as string;
        await c`update model_calls set ${c({ status: 'failed', error_code: 'NETWORK', finished_at: startedAt, duration_ms: 0, cost_eur: '0' })} where id = ${id}`;
        return id;
      };
      const failedReport = async (target: Owner, ids: string[], taskKey = 'cto.system_report') => {
        const [row] = await c`insert into agent_reports ${c({ organization_id: target.org, agent_id: target.cto, task_key: taskKey, requested_by: target.user, requested_at: at(-10) })} returning id`;
        const id = row?.id as string;
        await c`update agent_reports set status = 'running', started_at = ${at(-9)}, lease_until = ${at(30)}, input = '{"schemaVersion":1}'::jsonb, input_hash = ${'a'.repeat(64)} where id = ${id}`;
        await c`update agent_reports set status = 'failed', outcome_code = 'UNKNOWN', finished_at = ${at(0)}, lease_until = null, model_call_ids = ${ids}::uuid[] where id = ${id}`;
        return id;
      };

      const listed1 = await insertCall(owner, at(-6));
      const listed2 = await insertCall(owner, at(-5));
      const shared = await insertCall(owner, at(-4));
      const unlisted = await insertCall(owner, at(-3)); // rapporto interrotto: mai elencata
      const reportOne = await failedReport(owner, [listed1, listed2]);
      const reportTwo = await failedReport(owner, [shared]);
      const reportThree = await failedReport(owner, [shared]);
      const otherCall = await insertCall(other, at(-2));
      const otherReport = await failedReport(other, [otherCall]);

      // ora la 0067
      await migrate(drizzle(client), { migrationsFolder });
      const rows = await c`select id, agent_report_id from model_calls where id in ${c([listed1, listed2, shared, unlisted, otherCall])}`;
      const linked = Object.fromEntries(rows.map((row) => [row.id as string, row.agent_report_id as string | null]));
      expect(linked[listed1]).toBe(reportOne);
      expect(linked[listed2]).toBe(reportOne);
      expect(linked[shared]).toBeNull();
      expect(linked[unlisted]).toBeNull();
      expect(linked[otherCall]).toBe(otherReport);
      expect([reportTwo, reportThree]).toHaveLength(2);
      // gli elenchi dei rapporti finiti non cambiano e il guardiano delle chiamate è di nuovo acceso
      expect((await c`select model_call_ids from agent_reports where id = ${reportOne}`)[0]?.model_call_ids).toEqual([listed1, listed2]);
      const [trigger] = await c`select tgenabled from pg_trigger where tgname = 'model_calls_guard'`;
      expect(trigger?.tgenabled).toBe('O');
      expect(await rejection(c`update model_calls set task_key = 'altro' where id = ${listed1}`)).toMatch(/model_calls_guard/);
      // 91 tabelle dopo la 0067, 93 dopo la 0068, 95 dopo la 0069, 96 dopo la 0070, 97 dopo la 0071, 98 dopo la 0072
      const [tables] = await c`select count(*)::int as n from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`;
      expect(tables?.n).toBe(98);
    } finally {
      await close?.();
      await data?.end();
      await client?.end();
      await admin.unsafe(`drop database if exists ${name} with (force)`).catch(() => undefined);
      await admin.end();
      rmSync(folder, { recursive: true, force: true });
    }
  });
});
