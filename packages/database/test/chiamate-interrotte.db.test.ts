import type { BlindLabel } from '@iconweave/core';
import { MODEL_CALL_INTERRUPTED_CODE, MODEL_CALL_MAX_DURATION_MS, MODEL_CALL_ORPHAN_AFTER_MINUTES } from '@iconweave/core';
import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  cancelModelComparison,
  claimNextComparisonItem,
  closeInterruptedModelCalls,
  closeLostWorkerExecutions,
  createDatabase,
  createModelComparison,
  type Database,
  expireStaleComparisons,
  expireStaleReports,
  failQueuedAgentReport,
  finishAgentReport,
  finishComparisonItem,
  finishModelCall,
  readAgentCostsIn,
  registerWorkerInstance,
  stopWorkerInstance,
  tryFinishModelCall,
} from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Chiamate a un modello rimaste aperte (migrazione 0084, puntata 106) su PostgreSQL reale: chiusura come interrotta
// (`failed` `INTERRUPTED`, tutta la prenotazione, token nulli) nella stessa transazione che chiude il rapporto, da ogni
// strada, e la riga del confronto; giro periodico per le righe di prima e per le chiamate senza padrone oltre la soglia;
// guardiano che rifiuta le chiusure non ammesse e la riapertura; tetto generale e tetto dell'agente invariati; altra
// azienda intatta.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;

interface Owner {
  org: string;
  user: string;
  cto: string;
  entry: string;
  assignment: string;
  budget: string;
  benchEntries: string[];
}
const A: Owner = { org: '', user: '', cto: '', entry: '', assignment: '', budget: '', benchEntries: [] };
const B: Owner = { ...A, benchEntries: [] };

let T0 = new Date('2026-11-03T10:00:00.000Z');
const MIN = 60_000;
const at = (minutes: number) => new Date(T0.getTime() + minutes * MIN);

async function setupOwner(target: Owner, name: string): Promise<void> {
  const seeded = await seedOwner(db, { organizationName: `Interrotte ${name}`, email: `interrotte-${name.toLowerCase()}@example.test`, fullName: name });
  target.org = seeded.organizationId;
  target.user = seeded.userId;
  const [agent] = await sql`select id from agents where organization_id = ${target.org} and key = 'cto'`;
  target.cto = agent?.id as string;
  const [entry] = await sql`
    insert into model_catalog_entries (organization_id, key, label, route, model_id, route_config, retention, dpa,
      input_price_per_mtok, output_price_per_mtok, price_currency, prices_as_of, capabilities, active, version, created_by)
    values (${target.org}, 'voce-prova', 'Voce di prova', 'anthropic_api', 'modello-prova', '{}'::jsonb,
      'standard', true, '3', '15', 'USD', '2026-11-17', '{"structured_output": true, "max_context_tokens": 1000000}'::jsonb, true, 1, ${target.user})
    returning id`;
  target.entry = entry?.id as string;
  for (const key of ['uno', 'due']) {
    const [bench] = await sql`
      insert into model_catalog_entries (organization_id, key, label, route, model_id, route_config, retention, dpa,
        input_price_per_mtok, output_price_per_mtok, price_currency, prices_as_of, capabilities, active, version, created_by)
      values (${target.org}, ${`confronto-${key}`}, ${`Confronto ${key}`}, 'anthropic_api', ${`claude-${key}`}, '{}'::jsonb,
        'standard', true, '5', '25', 'USD', '2026-11-17', '{"structured_output": true, "max_context_tokens": 200000}'::jsonb, true, 1, ${target.user})
      returning id`;
    target.benchEntries.push(bench?.id as string);
  }
  const [assignment] = await sql`
    insert into model_assignments (organization_id, agent_id, version, primary_entry_id, effort, created_by)
    values (${target.org}, ${target.cto}, 1, ${target.entry}, 'medium', ${target.user}) returning id`;
  target.assignment = assignment?.id as string;
  const [budget] = await sql`insert into model_budget_versions ${sql({
    organization_id: target.org,
    version: 1,
    monthly_limit_eur: '10.00',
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
  await setupOwner(A, 'A');
  await setupOwner(B, 'B');
});

afterAll(async () => {
  await sql?.end();
  await closeDb?.();
  await testDb?.drop();
});

beforeEach(async () => {
  // Un giorno nuovo per prova: le somme del giorno non si sommano tra le prove.
  T0 = new Date(T0.getTime() + 24 * 60 * MIN);
  // Una prova fallita non lascia rapporti aperti alla successiva (un solo rapporto in corso per azienda e compito).
  await sql`update agent_reports set status = 'failed', outcome_code = 'QUEUE_EXPIRED', finished_at = coalesce(started_at, requested_at), lease_until = null
    where status in ('queued', 'running')`;
});

async function rejection(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    const inner = (error as { cause?: unknown }).cause ?? error;
    const { message } = inner as { message?: string };
    return message ?? '';
  }
  throw new Error('Nessun errore: era atteso un rifiuto');
}

async function queuedReport(owner: Owner): Promise<string> {
  const [row] = await sql`insert into agent_reports ${sql({
    organization_id: owner.org,
    agent_id: owner.cto,
    task_key: 'cto.system_report',
    requested_by: owner.user,
    requested_at: at(-10),
  })} returning id`;
  return row?.id as string;
}

async function runningReport(owner: Owner, instanceId: string | null = null): Promise<string> {
  const id = await queuedReport(owner);
  await sql`update agent_reports set status = 'running', started_at = ${at(-9)}, lease_until = ${at(30)},
    input = '{"schemaVersion":1}'::jsonb, input_hash = ${'a'.repeat(64)}, worker_instance_id = ${instanceId}
    where id = ${id}`;
  return id;
}

/** Chiamata del CTO che parte con la prenotazione indicata. */
async function startedCall(owner: Owner, options: { reportId?: string | null; startedAt?: Date; reservedEur?: string } = {}): Promise<string> {
  const [row] = await sql`insert into model_calls ${sql({
    organization_id: owner.org,
    budget_version_id: owner.budget,
    reserved_eur: options.reservedEur ?? '0.50',
    agent_key: 'cto',
    agent_id: owner.cto,
    task_key: 'cto.system_report',
    data_class: 'internal',
    assignment_id: owner.assignment,
    entry_id: owner.entry,
    route: 'anthropic_api',
    model_id: 'modello-prova',
    region: 'us',
    attempt: 1,
    status: 'started',
    started_at: options.startedAt ?? at(-5),
    agent_report_id: options.reportId ?? null,
  })} returning id`;
  return row?.id as string;
}

const callRow = async (id: string) =>
  (await sql`select status, error_code, cost_eur, reserved_eur, input_tokens, estimated_cost, currency, finished_at, duration_ms, started_at
    from model_calls where id = ${id}`)[0];

/** La chiamata è chiusa come interrotta, con tutta la prenotazione e l'ora indicata. */
async function expectInterrupted(id: string, endedAt?: Date): Promise<void> {
  const row = await callRow(id);
  expect(row).toMatchObject({ status: 'failed', error_code: MODEL_CALL_INTERRUPTED_CODE, input_tokens: null, estimated_cost: null, currency: null });
  expect(row?.cost_eur).toBe(row?.reserved_eur);
  const started = new Date(row?.started_at as Date).getTime();
  const finished = new Date(row?.finished_at as Date).getTime();
  expect(finished).toBeGreaterThanOrEqual(started);
  expect(row?.duration_ms).toBe(Math.min(finished - started, MODEL_CALL_MAX_DURATION_MS));
  if (endedAt) expect(finished).toBe(endedAt.getTime());
}

const SIMPLE_OUTPUT = { summary: 'x', status: 'ok' as const, findings: [], suggestions: [] };

describe('chiusura nella stessa transazione del rapporto, da ogni strada', () => {
  it('eccezione del runner (failed), rifiuto (denied) e completamento: chiamate aperte chiuse, quelle chiuse intatte', async () => {
    const failed = await runningReport(A);
    const open = await startedCall(A, { reportId: failed, reservedEur: '1.20' });
    const closed = await startedCall(A, { reportId: failed, startedAt: at(-6) });
    await finishModelCall(db, {
      organizationId: A.org,
      callId: closed,
      startedAt: at(-6),
      finishedAt: at(-5),
      outcome: { status: 'failed', errorCode: 'AUTH', usage: null },
      costEur: '0',
    });
    const report = await finishAgentReport(db, { organizationId: A.org, reportId: failed, now: at(0), outcome: { status: 'failed', outcomeCode: 'UNKNOWN', modelCallIds: [] } });
    expect(report?.modelCallIds).toEqual([closed, open]);
    await expectInterrupted(open, at(0));
    expect(await callRow(closed)).toMatchObject({ status: 'failed', error_code: 'AUTH', cost_eur: '0.0000' });

    const denied = await runningReport(A);
    const deniedCall = await startedCall(A, { reportId: denied });
    await finishAgentReport(db, { organizationId: A.org, reportId: denied, now: at(1), outcome: { status: 'denied', outcomeCode: 'BUDGET_DAY_EXCEEDED', modelCallIds: [] } });
    await expectInterrupted(deniedCall, at(1));

    const completed = await runningReport(A);
    const forgotten = await startedCall(A, { reportId: completed });
    await finishAgentReport(db, {
      organizationId: A.org,
      reportId: completed,
      now: at(2),
      outcome: { status: 'completed', output: SIMPLE_OUTPUT, modelCallIds: [], modelEntryId: A.entry, region: 'us', forced: false, estimatedCost: '0', currency: 'USD' },
    });
    await expectInterrupted(forgotten, at(2));
  });

  it('WORKER_STOPPED, WORKER_LOST, LEASE_EXPIRED; nessuna chiamata nuova scritta', async () => {
    const before = Number((await sql`select count(*)::int as n from model_calls where organization_id = ${A.org}`)[0]?.n);
    const stoppedInstance = (await registerWorkerInstance(db, { now: at(-20), codeVersion: '0084_prova', hostHash: '0123456789ab' })).id;
    const stopped = await runningReport(A, stoppedInstance);
    const inFlight = await startedCall(A, { reportId: stopped });
    await stopWorkerInstance(db, { id: stoppedInstance, now: at(0) });
    expect((await sql`select outcome_code from agent_reports where id = ${stopped}`)[0]?.outcome_code).toBe('WORKER_STOPPED');
    await expectInterrupted(inFlight);

    const lostInstance = (await registerWorkerInstance(db, { now: at(-20), codeVersion: '0084_prova', hostHash: '0123456789ab' })).id;
    const lost = await runningReport(A, lostInstance);
    const lostCall = await startedCall(A, { reportId: lost });
    await closeLostWorkerExecutions(db, { now: at(10), lostAfterMs: 60_000 });
    expect((await sql`select outcome_code from agent_reports where id = ${lost}`)[0]?.outcome_code).toBe('WORKER_LOST');
    await expectInterrupted(lostCall);

    const leased = await runningReport(A);
    const leasedCall = await startedCall(A, { reportId: leased });
    await expireStaleReports(db, { organizationId: A.org, now: at(24 * 60) });
    expect((await sql`select outcome_code from agent_reports where id = ${leased}`)[0]?.outcome_code).toBe('LEASE_EXPIRED');
    await expectInterrupted(leasedCall);
    expect(Number((await sql`select count(*)::int as n from model_calls where organization_id = ${A.org}`)[0]?.n)).toBe(before + 3);
  });

  it('qualunque altra chiusura (per esempio CHAIN_CANCELLED scritto da un\'altra strada) e la coda scaduta', async () => {
    const report = await runningReport(A);
    const id = await startedCall(A, { reportId: report });
    await sql`update agent_reports set status = 'failed', outcome_code = 'CHAIN_CANCELLED', finished_at = ${at(3)}, lease_until = null where id = ${report}`;
    await expectInterrupted(id, at(3));
    // un rapporto in coda non ha chiamate: chiuderlo non tocca nulla
    const queued = await queuedReport(A);
    await failQueuedAgentReport(db, { organizationId: A.org, reportId: queued, now: at(4), outcomeCode: 'QUEUE_EXPIRED' });
    expect((await sql`select model_call_ids from agent_reports where id = ${queued}`)[0]?.model_call_ids).toEqual([]);
  });

  it('la porta che torna dopo: compare-and-set, nessuna riscrittura', async () => {
    const report = await runningReport(A);
    const id = await startedCall(A, { reportId: report, reservedEur: '0.70' });
    await finishAgentReport(db, { organizationId: A.org, reportId: report, now: at(0), outcome: { status: 'failed', outcomeCode: 'WORKER_STOPPED', modelCallIds: [] } });
    const late = await tryFinishModelCall(db, {
      organizationId: A.org,
      callId: id,
      startedAt: at(-5),
      finishedAt: at(5),
      outcome: { status: 'completed', usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0, estimatedCost: '0.0001', currency: 'USD' } },
      costEur: '0.0001',
    });
    expect(late).toBe('already_closed');
    await expectInterrupted(id, at(0));
    expect((await callRow(id))?.cost_eur).toBe('0.7000');
  });
});

describe('riga del confronto finita', () => {
  async function claimedItem(owner: Owner, minutes: number) {
    const labels: BlindLabel[] = ['B', 'A'];
    const comparison = await createModelComparison(db, async () => undefined, {
      organizationId: owner.org,
      userId: owner.user,
      caseKeys: ['mail_triage'],
      capEur: '10.00',
      maxCostEur: '0.2000',
      suiteVersion: '2026-11-18.1',
      suiteHash: 'c'.repeat(64),
      effort: 'medium',
      entries: owner.benchEntries.map((entryId, index) => ({ entryId, entryVersion: 1, label: labels[index] as BlindLabel, maxCostEur: '0.1000' })),
      now: at(minutes),
      runOrder: 'label',
    });
    const claim = await claimNextComparisonItem(db, { organizationId: owner.org, comparisonId: comparison.id, now: at(minutes), leaseSeconds: 60 });
    if (claim.status !== 'claimed') throw new Error('riga attesa');
    const [entry] = await sql`select e.entry_id from model_comparison_entries e where e.id = ${claim.claimed.item.comparisonEntryId}`;
    const [call] = await sql`insert into model_calls ${sql({
      organization_id: owner.org,
      budget_version_id: owner.budget,
      reserved_eur: '0.10',
      agent_key: 'benchmark',
      task_key: 'benchmark.mail_triage',
      data_class: 'public',
      entry_id: entry?.entry_id as string,
      route: 'anthropic_api',
      model_id: 'claude-x',
      region: 'us',
      attempt: 1,
      status: 'started',
      started_at: at(minutes),
      comparison_item_id: claim.claimed.item.id,
    })} returning id`;
    return { comparison, item: claim.claimed.item, callId: call?.id as string };
  }

  it('esito della riga, lease scaduto, annullamento: la chiamata aperta si chiude; quella della riga viva no', async () => {
    const first = await claimedItem(A, 0);
    await finishComparisonItem(db, async () => undefined, { organizationId: A.org, itemId: first.item.id, now: at(2), outcome: { status: 'failed', outcomeCode: 'TIMEOUT' } });
    await expectInterrupted(first.callId, at(2));

    const leased = await claimedItem(A, 10);
    // la riga è viva: il guardiano rifiuta la chiusura a mano, il giro non la tocca
    expect(
      await rejection(sql`update model_calls set status = 'failed', error_code = 'INTERRUPTED', cost_eur = reserved_eur, finished_at = ${at(11)}, duration_ms = 60000
        where id = ${leased.callId}`),
    ).toMatch(/riga del confronto della chiamata è ancora in corso/);
    expect((await closeInterruptedModelCalls(db, { organizationId: A.org })).map((row) => row.callId)).not.toContain(leased.callId);
    await expireStaleComparisons(db, async () => undefined, { now: at(30), staleSeconds: 600 });
    expect((await sql`select status, outcome_code from model_comparison_items where id = ${leased.item.id}`)[0]).toEqual({ status: 'failed', outcome_code: 'LEASE_EXPIRED' });
    await expectInterrupted(leased.callId);

    const cancelled = await claimedItem(A, 40);
    await cancelModelComparison(db, { organizationId: A.org, comparisonId: cancelled.comparison.id, userId: A.user, now: at(41) });
    // la riga in corso finisce da sola: la sua chiamata resta aperta finché non finisce
    expect((await callRow(cancelled.callId))?.status).toBe('started');
    await finishComparisonItem(db, async () => undefined, { organizationId: A.org, itemId: cancelled.item.id, now: at(42), outcome: { status: 'failed', outcomeCode: 'WORKER_STOPPED' } });
    await expectInterrupted(cancelled.callId, at(42));
  });
});

describe('guardiano: solo le chiusure ammesse, mai la riapertura', () => {
  const interruptManually = (id: string, cost = sql`reserved_eur`) =>
    sql`update model_calls set status = 'failed', error_code = 'INTERRUPTED', cost_eur = ${cost}, finished_at = started_at, duration_ms = 0 where id = ${id}`;

  it('rapporto in corso o in coda, senza padrone sotto la soglia ⇒ rifiutata; costo diverso dalla prenotazione o token ⇒ rifiutata', async () => {
    const report = await runningReport(A);
    const linked = await startedCall(A, { reportId: report });
    expect(await rejection(interruptManually(linked))).toMatch(/rapporto della chiamata è ancora in corso/);

    const recent = await startedCall(A, { startedAt: new Date(Date.now() - (MODEL_CALL_ORPHAN_AFTER_MINUTES - 5) * MIN) });
    expect(await rejection(interruptManually(recent))).toMatch(new RegExp(`senza padrone partita da meno di ${MODEL_CALL_ORPHAN_AFTER_MINUTES} minuti`));

    const old = await startedCall(A, { startedAt: new Date(Date.now() - (MODEL_CALL_ORPHAN_AFTER_MINUTES + 5) * MIN), reservedEur: '0.30' });
    expect(await rejection(interruptManually(old, sql`0`))).toMatch(/tutta la prenotazione/);
    expect(
      await rejection(sql`update model_calls set status = 'failed', error_code = 'INTERRUPTED', cost_eur = reserved_eur, input_tokens = 1, output_tokens = 1,
        cache_read_tokens = 0, cache_write_tokens = 0, finished_at = started_at, duration_ms = 0 where id = ${old}`),
    ).toMatch(/non ha token/);
    // la chiusura ammessa, poi mai di nuovo e mai riaperta
    await interruptManually(old);
    expect((await callRow(old))?.cost_eur).toBe('0.3000');
    expect(await rejection(interruptManually(old))).toMatch(/già chiusa/);
    expect(await rejection(sql`update model_calls set status = 'started', error_code = null, finished_at = null, duration_ms = null where id = ${old}`)).toMatch(
      /già chiusa/,
    );
    await finishAgentReport(db, { organizationId: A.org, reportId: report, now: at(0), outcome: { status: 'failed', outcomeCode: 'UNKNOWN', modelCallIds: [] } });
  });

  it('la soglia del database è quella di core', async () => {
    const [row] = await sql`select model_call_orphan_after_minutes() as minutes`;
    expect(row?.minutes).toBe(MODEL_CALL_ORPHAN_AFTER_MINUTES);
  });
});

describe('giro periodico: righe di prima e chiamate senza padrone', () => {
  it('chiude le righe rimaste aperte con il rapporto già chiuso e le senza padrone oltre la soglia; non quelle vive né di altre aziende', async () => {
    // Righe di prima della 0084: il rapporto si chiudeva lasciando la chiamata aperta (si simula spegnendo il trigger).
    await sql`alter table agent_reports disable trigger agent_reports_close_interrupted_calls`;
    let legacy: string;
    let legacyB: string;
    let report: string;
    try {
      report = await runningReport(A);
      legacy = await startedCall(A, { reportId: report, reservedEur: '0.40' });
      await finishAgentReport(db, { organizationId: A.org, reportId: report, now: at(0), outcome: { status: 'failed', outcomeCode: 'WORKER_STOPPED', modelCallIds: [] } });
      const reportB = await runningReport(B);
      legacyB = await startedCall(B, { reportId: reportB });
      await finishAgentReport(db, { organizationId: B.org, reportId: reportB, now: at(0), outcome: { status: 'failed', outcomeCode: 'WORKER_STOPPED', modelCallIds: [] } });
    } finally {
      await sql`alter table agent_reports enable trigger agent_reports_close_interrupted_calls`;
    }
    expect((await callRow(legacy))?.status).toBe('started');
    const orphanOld = await startedCall(A, { startedAt: new Date(Date.now() - 30 * 24 * 60 * MIN), reservedEur: '0' });
    const orphanRecent = await startedCall(A, { startedAt: new Date(Date.now() - 10 * MIN) });
    const live = await runningReport(A);
    const liveCall = await startedCall(A, { reportId: live });

    const closed = await closeInterruptedModelCalls(db, { organizationId: A.org });
    expect(closed.map((row) => [row.callId, row.reason]).sort()).toEqual(
      [
        [legacy, 'report_closed'],
        [orphanOld, 'orphan_expired'],
      ].sort(),
    );
    await expectInterrupted(legacy, at(0));
    expect((await callRow(legacy))?.cost_eur).toBe('0.4000');
    await expectInterrupted(orphanOld);
    // trenta giorni: la durata si ferma al massimo di un intero a 32 bit
    expect((await callRow(orphanOld))?.duration_ms).toBe(MODEL_CALL_MAX_DURATION_MS);
    expect((await callRow(orphanRecent))?.status).toBe('started');
    expect((await callRow(liveCall))?.status).toBe('started');
    expect((await callRow(legacyB))?.status).toBe('started');
    // un secondo giro non trova più nulla
    expect(await closeInterruptedModelCalls(db, { organizationId: A.org })).toEqual([]);
    // l'altra azienda si chiude dal suo giro
    expect((await closeInterruptedModelCalls(db, { organizationId: B.org })).map((row) => row.callId)).toEqual([legacyB]);
    await finishAgentReport(db, { organizationId: A.org, reportId: live, now: at(1), outcome: { status: 'failed', outcomeCode: 'UNKNOWN', modelCallIds: [] } });
    await expectInterrupted(liveCall, at(1));
  });

  it('lotti: al più `limit` chiamate per volta', async () => {
    await closeInterruptedModelCalls(db, { organizationId: B.org });
    const ids = [];
    for (let i = 0; i < 3; i += 1) ids.push(await startedCall(B, { startedAt: new Date(Date.now() - (300 + i) * MIN), reservedEur: '0' }));
    const first = await closeInterruptedModelCalls(db, { organizationId: B.org, limit: 2 });
    expect(first).toHaveLength(2);
    const second = await closeInterruptedModelCalls(db, { organizationId: B.org, limit: 2 });
    expect(second).toHaveLength(1);
    expect([...first, ...second].map((row) => row.callId).sort()).toEqual([...ids].sort());
  });
});

describe('tetto di spesa e tetto dell\'agente: nulla si allarga, nulla si conta due volte', () => {
  it('speso più prenotato uguale prima e dopo la chiusura; il tetto dell\'agente rifiuta e ammette come prima', async () => {
    const C: Owner = { org: '', user: '', cto: '', entry: '', assignment: '', budget: '', benchEntries: [] };
    await setupOwner(C, 'C');
    await sql`insert into agent_budget_versions ${sql({ organization_id: C.org, agent_key: 'cto', version: 1, monthly_limit_eur: '3.00', reason: 'Tetto del CTO', created_by: C.user })}`;
    const used = async () =>
      (
        await sql`select coalesce(sum(case when status = 'started' then coalesce(reserved_eur, 0) else coalesce(cost_eur, 0) end), 0)::text as n
          from model_calls where organization_id = ${C.org}`
      )[0]?.n as string;
    const report = await runningReport(C);
    const call = await startedCall(C, { reportId: report, reservedEur: '2.00' });
    expect(await used()).toBe('2.0000');
    // il tetto dell'agente (3,00) non ammette 1,01 in più
    expect(await rejection(startedCall(C, { reservedEur: '1.01', startedAt: at(1) }))).toMatch(/tetto del mese dell'agente/);
    await finishAgentReport(db, { organizationId: C.org, reportId: report, now: at(2), outcome: { status: 'failed', outcomeCode: 'LEASE_EXPIRED', modelCallIds: [] } });
    await expectInterrupted(call);
    expect(await used()).toBe('2.0000');
    expect(await rejection(startedCall(C, { reservedEur: '1.01', startedAt: at(3) }))).toMatch(/tetto del mese dell'agente/);
    await startedCall(C, { reservedEur: '1.00', startedAt: at(3) });
    expect(await used()).toBe('3.0000');
  });

  it('costo degli agenti: la chiamata interrotta passa da «prenotato» ad «addebitato» e si conta a parte', async () => {
    const D: Owner = { org: '', user: '', cto: '', entry: '', assignment: '', budget: '', benchEntries: [] };
    await setupOwner(D, 'D');
    const report = await runningReport(D);
    const call = await startedCall(D, { reportId: report, reservedEur: '0.80' });
    const read = () =>
      db.transaction((tx) => readAgentCostsIn(tx, { organizationId: D.org, year: Number(at(0).toISOString().slice(0, 4)), now: at(10) }), {
        isolationLevel: 'repeatable read',
        accessMode: 'read only',
      });
    const open = (await read()).tasks.find((task) => task.taskKey === 'cto.system_report');
    expect(open).toMatchObject({ chargedEur: '0.0000', reservedEur: '0.0000', interruptedCalls: 0 });
    await finishAgentReport(db, { organizationId: D.org, reportId: report, now: at(1), outcome: { status: 'failed', outcomeCode: 'WORKER_STOPPED', modelCallIds: [] } });
    const after = await read();
    expect(after.tasks.find((task) => task.taskKey === 'cto.system_report')).toMatchObject({
      calls: 1,
      chargedEur: '0.8000',
      reservedEur: '0.0000',
      interruptedCalls: 1,
      interruptedEur: '0.8000',
    });
    expect(after.total).toMatchObject({ interruptedCalls: 1, interruptedEur: '0.8000' });
    expect((await callRow(call))?.status).toBe('failed');
  });
});
