import { BENCHMARK_CASE_KEYS, type BenchmarkCaseKey } from '@iconweave/contracts';
import type { BlindLabel } from '@iconweave/core';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  cancelModelComparison,
  claimNextComparisonItem,
  createDatabase,
  createModelComparison,
  type Database,
  expireStaleComparisons,
  finishComparisonItem,
  insertModelBudgetVersion,
  listModelComparisons,
  ModelComparisonError,
  type ModelCallTarget,
  readModelComparison,
  recordDeniedModelCall,
  recordStartedModelCall,
  reserveModelCall,
  revealModelComparison,
  voteComparisonItem,
} from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Confronto tra modelli (migrazione 0026) su PostgreSQL reale: completezza a fine transazione, voci ed etichette fisse,
// righe con transizioni solo in avanti e una sola in corso, voti a versioni solo sulle risposte, scoperta una volta
// sola con «prima dei voti» deciso dal database, chiamate del confronto attribuite a `benchmark` senza agente né
// assegnazione, al più una per riga ed entro il tetto del confronto. Poi le funzioni condivise da API e worker.
// Istanti sempre espliciti: nessun confronto tra l'orologio del processo e `now()` del database.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;
type Owner = { org: string; user: string; entries: string[] };
const A: Owner = { org: '', user: '', entries: [] };
const B: Owner = { org: '', user: '', entries: [] };
const T0 = new Date('2026-11-18T09:00:00.000Z');
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);
const HASH = 'a'.repeat(64);

async function catalogEntry(owner: Owner, key: string, fields: Record<string, unknown> = {}): Promise<string> {
  const [row] = await sql`insert into model_catalog_entries ${sql({
    organization_id: owner.org,
    key,
    label: `Modello ${key}`,
    route: 'anthropic_api',
    model_id: `claude-${key}`,
    route_config: sql.json({}),
    retention: 'standard',
    dpa: true,
    input_price_per_mtok: '5',
    output_price_per_mtok: '25',
    price_currency: 'USD',
    prices_as_of: '2026-11-17',
    capabilities: sql.json({ structured_output: true, max_context_tokens: 200000 }),
    version: 1,
    created_by: owner.user,
    ...fields,
  } as never)} returning id`;
  return row?.id as string;
}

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
    for (const key of ['uno', 'due', 'tre']) target.entries.push(await catalogEntry(target, key));
    await insertModelBudgetVersion(db, {
      organizationId: target.org,
      userId: target.user,
      version: 1,
      monthlyLimitEur: '1000.00',
      dailyLimitEur: '500.00',
      perCallLimitEur: '5.00',
      usdEurRate: '0.920000',
      alertThresholds: [50, 80],
      reason: 'Tetto delle prove',
      now: at(-60),
    });
  }
});

afterAll(async () => {
  await sql?.end();
  await closeDb?.();
  await testDb?.drop();
});

/** Messaggio dell'errore del database (anche avvolto da Drizzle) con il nome del vincolo. */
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

const sent: Array<{ organizationId: string; comparisonId: string }> = [];
const send = async (_tx: unknown, job: { organizationId: string; comparisonId: string }) => {
  sent.push(job);
};

async function create(
  owner: Owner = A,
  options: { caseKeys?: BenchmarkCaseKey[]; entries?: string[]; capEur?: string; costs?: string[]; minutes?: number } = {},
) {
  const entries = options.entries ?? owner.entries.slice(0, 2);
  const costs = options.costs ?? entries.map(() => '0.1000');
  // Etichette in ordine inverso rispetto alle voci: l'ordine cieco non segue quello della scelta
  const labels = (['A', 'B', 'C', 'D'] as BlindLabel[]).slice(0, entries.length).reverse();
  const total = costs.reduce((sum, cost) => sum + Math.round(Number(cost) * 10_000), 0);
  return createModelComparison(db, send, {
    organizationId: owner.org,
    userId: owner.user,
    caseKeys: options.caseKeys ?? ['mail_triage'],
    capEur: options.capEur ?? '10.00',
    maxCostEur: (total / 10_000).toFixed(4),
    suiteVersion: '2026-11-18.1',
    suiteHash: HASH,
    effort: 'medium',
    entries: entries.map((entryId, index) => ({ entryId, entryVersion: 1, label: labels[index] as BlindLabel, maxCostEur: costs[index] as string })),
    now: at(options.minutes ?? 0),
    runOrder: 'label',
  });
}

const items = async (comparisonId: string) =>
  sql`select id, status, case_key, input_key, position, comparison_entry_id from model_comparison_items where comparison_id = ${comparisonId} order by position`;

/** Bersaglio di una chiamata del confronto per la voce della riga. */
async function targetOf(itemId: string): Promise<ModelCallTarget> {
  const [row] = await sql`
    select e.entry_id, c.model_id from model_comparison_items i
    join model_comparison_entries e on e.id = i.comparison_entry_id
    join model_catalog_entries c on c.id = e.entry_id
    where i.id = ${itemId}`;
  return {
    agentId: null,
    assignmentId: null,
    dataClass: 'public',
    entryId: row?.entry_id as string,
    route: 'anthropic_api',
    modelId: row?.model_id as string,
    region: 'us',
    overrideId: null,
    attempt: 1,
    comparisonItemId: itemId,
  };
}

async function budgetVersionOf(owner: Owner): Promise<string> {
  const [row] = await sql`select id from model_budget_versions where organization_id = ${owner.org} order by version desc limit 1`;
  return row?.id as string;
}

describe('creazione e completezza', () => {
  it('ordine casuale predefinito: in ogni coppia caso–ingresso ogni etichetta una volta sola', async () => {
    const comparison = await createModelComparison(db, send, {
      organizationId: A.org,
      userId: A.user,
      caseKeys: ['mail_triage', 'lead_qualification'],
      capEur: '10.00',
      maxCostEur: '0.6000',
      suiteVersion: '2026-11-18.1',
      suiteHash: HASH,
      effort: 'medium',
      entries: A.entries.map((entryId, index) => ({ entryId, entryVersion: 1, label: (['A', 'B', 'C'] as BlindLabel[])[index] as BlindLabel, maxCostEur: '0.2000' })),
      now: at(0),
    });
    const rows = await sql`
      select i.case_key, i.input_key, e.label from model_comparison_items i join model_comparison_entries e on e.id = i.comparison_entry_id
      where i.comparison_id = ${comparison.id} order by i.position`;
    expect(rows).toHaveLength(12);
    for (let start = 0; start < rows.length; start += 3) {
      const group = rows.slice(start, start + 3);
      expect(new Set(group.map((row) => `${row.case_key}:${row.input_key}`)).size).toBe(1);
      expect(group.map((row) => row.label).sort()).toEqual(['A', 'B', 'C']);
    }
    await cancelModelComparison(db, { organizationId: A.org, comparisonId: comparison.id, userId: A.user, now: at(1) });
  });

  it('confronto, voci, righe in ordine (caso, ingresso, etichetta), audit senza etichette e lavoro nella stessa transazione', async () => {
    sent.length = 0;
    const comparison = await create(A, { caseKeys: ['mail_triage', 'lead_qualification'], entries: A.entries, costs: ['0.1000', '0.2000', '0.3000'] });
    expect(comparison).toMatchObject({ status: 'queued', capEur: '10.00', maxCostEur: '0.6000', revealedAt: null, revealedEarly: null });
    expect(sent).toEqual([{ organizationId: A.org, comparisonId: comparison.id }]);
    const rows = await items(comparison.id);
    expect(rows).toHaveLength(3 * 2 * 2);
    expect(rows.map((row) => `${row.case_key}:${row.input_key}`).slice(0, 4)).toEqual([
      'lead_qualification:a',
      'lead_qualification:a',
      'lead_qualification:a',
      'lead_qualification:b',
    ]);
    const labels = await sql`
      select e.label from model_comparison_items i join model_comparison_entries e on e.id = i.comparison_entry_id
      where i.comparison_id = ${comparison.id} order by i.position limit 3`;
    expect(labels.map((row) => row.label)).toEqual(['A', 'B', 'C']);
    const [audit] = await sql`select actor_kind, details from audit_events where kind = 'model_comparison_created' and details->>'comparisonId' = ${comparison.id}`;
    expect(audit?.actor_kind).toBe('owner');
    expect(audit?.details.entryIds).toEqual([...A.entries].sort());
    expect(JSON.stringify(audit?.details)).not.toMatch(/"label"|"A"|"B"/);
  });

  it('il controllo a fine transazione vuole da 2 a 4 voci, tutte le righe e il costo uguale alla somma', async () => {
    const insertComparison = (tx: postgres.TransactionSql, maxCost = '0.2000') =>
      tx`insert into model_comparisons ${tx({
        organization_id: A.org,
        case_keys: ['mail_triage'],
        cap_eur: '5.00',
        max_cost_eur: maxCost,
        suite_version: '2026-11-18.1',
        suite_hash: HASH,
        effort: 'medium',
        created_by: A.user,
        created_at: T0,
      } as never)} returning id`;
    const entry = (tx: postgres.TransactionSql, comparisonId: string, entryId: string, label: string) =>
      tx`insert into model_comparison_entries ${tx({
        organization_id: A.org,
        comparison_id: comparisonId,
        entry_id: entryId,
        label,
        entry_version: 1,
        max_cost_eur: '0.1000',
      } as never)} returning id`;
    const item = (tx: postgres.TransactionSql, comparisonId: string, entryRowId: string, inputKey: string, position: number) =>
      tx`insert into model_comparison_items ${tx({
        organization_id: A.org,
        comparison_id: comparisonId,
        comparison_entry_id: entryRowId,
        case_key: 'mail_triage',
        input_key: inputKey,
        position,
      } as never)}`;
    // Una voce sola
    expect(
      await rejection(
        sql.begin(async (tx) => {
          const [c] = await insertComparison(tx, '0.1000');
          const [e] = await entry(tx, c?.id as string, A.entries[0] as string, 'A');
          await item(tx, c?.id as string, e?.id as string, 'a', 0);
          await item(tx, c?.id as string, e?.id as string, 'b', 1);
        }),
      ),
    ).toMatch(/da 2 a 4 voci/);
    // Etichette con un buco (A e C)
    expect(
      await rejection(
        sql.begin(async (tx) => {
          const [c] = await insertComparison(tx);
          const [e1] = await entry(tx, c?.id as string, A.entries[0] as string, 'A');
          const [e2] = await entry(tx, c?.id as string, A.entries[1] as string, 'C');
          let p = 0;
          for (const e of [e1, e2]) for (const k of ['a', 'b']) await item(tx, c?.id as string, e?.id as string, k, p++);
        }),
      ),
    ).toMatch(/etichette in fila/);
    // Una riga mancante
    expect(
      await rejection(
        sql.begin(async (tx) => {
          const [c] = await insertComparison(tx);
          const [e1] = await entry(tx, c?.id as string, A.entries[0] as string, 'A');
          const [e2] = await entry(tx, c?.id as string, A.entries[1] as string, 'B');
          await item(tx, c?.id as string, e1?.id as string, 'a', 0);
          await item(tx, c?.id as string, e1?.id as string, 'b', 1);
          await item(tx, c?.id as string, e2?.id as string, 'a', 2);
        }),
      ),
    ).toMatch(/manca una riga/);
    // Costo massimo diverso dalla somma delle voci
    expect(
      await rejection(
        sql.begin(async (tx) => {
          const [c] = await insertComparison(tx, '0.3000');
          const [e1] = await entry(tx, c?.id as string, A.entries[0] as string, 'A');
          const [e2] = await entry(tx, c?.id as string, A.entries[1] as string, 'B');
          let p = 0;
          for (const e of [e1, e2]) for (const k of ['a', 'b']) await item(tx, c?.id as string, e?.id as string, k, p++);
        }),
      ),
    ).toMatch(/somma/);
  });

  it('casi ammessi nel database uguali al registro; tetto, raccolta e voci nella stessa azienda', async () => {
    const [row] = await sql`select pg_get_functiondef('model_comparison_case_keys_valid(text[])'::regprocedure) as def`;
    for (const key of BENCHMARK_CASE_KEYS) expect(row?.def).toContain(`'${key}'`);
    const base = { caseKeys: ['mail_triage'] as BenchmarkCaseKey[] };
    expect(await rejection(create(A, { ...base, capEur: '0.00' }))).toMatch(/model_comparisons_cap_ck/);
    expect(await rejection(create(A, { ...base, capEur: '10000.01' }))).toMatch(/model_comparisons_cap_ck/);
    expect(await rejection(create(A, { ...base, entries: [A.entries[0] as string, B.entries[0] as string] }))).toMatch(
      /model_comparison_entries_entry_id_fkey|non è attiva/,
    );
    const inactive = await catalogEntry(A, 'spenta', { active: false });
    expect(await rejection(create(A, { entries: [A.entries[0] as string, inactive] }))).toMatch(/non è attiva/);
    expect(await rejection(create(A, { entries: [A.entries[0] as string, A.entries[0] as string] }))).toMatch(/model_comparison_entries_entry_uq/);
  });

  it('voci e righe non si aggiungono dopo la creazione; voci immutabili; nulla si cancella', async () => {
    const comparison = await create();
    const [first] = await items(comparison.id);
    expect(
      await rejection(sql`insert into model_comparison_entries ${sql({
        organization_id: A.org,
        comparison_id: comparison.id,
        entry_id: A.entries[2] as string,
        label: 'C',
        entry_version: 1,
        max_cost_eur: '0',
      } as never)}`),
    ).toMatch(/model_comparisons_complete_check|solo alla creazione/);
    await claimNextComparisonItem(db, { organizationId: A.org, comparisonId: comparison.id, now: at(1) });
    expect(
      await rejection(sql`insert into model_comparison_items ${sql({
        organization_id: A.org,
        comparison_id: comparison.id,
        comparison_entry_id: first?.comparison_entry_id as string,
        case_key: 'lead_qualification',
        input_key: 'a',
        position: 99,
      } as never)}`),
    ).toMatch(/solo alla creazione/);
    expect(await rejection(sql`update model_comparison_entries set label = 'D' where comparison_id = ${comparison.id}`)).toMatch(/non cambiano/);
    expect(await rejection(sql`delete from model_comparison_entries where comparison_id = ${comparison.id}`)).toMatch(/non cambiano/);
    expect(await rejection(sql`delete from model_comparison_items where comparison_id = ${comparison.id}`)).toMatch(/non si cancella/);
    expect(await rejection(sql`delete from model_comparisons where id = ${comparison.id}`)).toMatch(/non si cancella/);
    expect(await rejection(sql`update model_comparisons set cap_eur = 99 where id = ${comparison.id}`)).toMatch(/non cambiano/);
  });
});

describe('righe e chiamate', () => {
  it('presa in carico una alla volta, chiamata attribuita a benchmark, esito, prossimo lavoro, fine del confronto', async () => {
    sent.length = 0;
    const comparison = await create(A, { minutes: 10 });
    sent.length = 0;
    const first = await claimNextComparisonItem(db, { organizationId: A.org, comparisonId: comparison.id, now: at(11) });
    expect(first.status).toBe('claimed');
    if (first.status !== 'claimed') return;
    expect(first.claimed.comparison.status).toBe('running');
    expect(first.claimed.item).toMatchObject({ status: 'running', position: 0 });
    expect((await claimNextComparisonItem(db, { organizationId: A.org, comparisonId: comparison.id, now: at(11) })).status).toBe('busy');
    // Una riga partita non torna indietro né salta a un esito senza codice
    expect(await rejection(sql`update model_comparison_items set status = 'pending', started_at = null, lease_until = null where id = ${first.claimed.item.id}`)).toMatch(
      /non ammessa/,
    );
    const target = await targetOf(first.claimed.item.id);
    const budgetVersionId = await budgetVersionOf(A);
    const callId = await recordStartedModelCall(db, {
      organizationId: A.org,
      agentKey: 'benchmark',
      taskKey: 'benchmark.mail_triage',
      target,
      now: at(11),
      reservation: { budgetVersionId, reservedEur: '0.10' },
    });
    // Al più una chiamata per riga: nessun nuovo tentativo
    expect(
      await rejection(
        recordStartedModelCall(db, {
          organizationId: A.org,
          agentKey: 'benchmark',
          taskKey: 'benchmark.mail_triage',
          target,
          now: at(11),
          reservation: { budgetVersionId, reservedEur: '0.10' },
        }),
      ),
    ).toMatch(/model_calls_comparison_item_uq/);
    const [call] = await sql`select agent_key, agent_id, assignment_id, task_key, comparison_item_id from model_calls where id = ${callId}`;
    expect(call).toEqual({ agent_key: 'benchmark', agent_id: null, assignment_id: null, task_key: 'benchmark.mail_triage', comparison_item_id: first.claimed.item.id });
    expect(await rejection(sql`update model_calls set comparison_item_id = null where id = ${callId}`)).toMatch(/non cambia|model_calls_benchmark_ck/);

    const done = await finishComparisonItem(db, send, {
      organizationId: A.org,
      itemId: first.claimed.item.id,
      now: at(12),
      outcome: { status: 'completed', output: { label: 'richiesta_offerta', confidence: 'alta', reason: 'Chiede un preventivo.' } },
    });
    expect(done).toMatchObject({ status: 'completed', outcomeCode: null });
    expect(sent).toEqual([{ organizationId: A.org, comparisonId: comparison.id }]);
    // Seconda chiusura dello stesso esito: scartata
    expect(
      await finishComparisonItem(db, send, { organizationId: A.org, itemId: first.claimed.item.id, now: at(12), outcome: { status: 'failed', outcomeCode: 'TIMEOUT' } }),
    ).toBeNull();
    expect(await rejection(sql`update model_comparison_items set output = '{}'::jsonb where id = ${first.claimed.item.id}`)).toMatch(/già finita/);

    // Le altre tre righe: rifiutata, negata, risposta troppo grande ⇒ failed OUTPUT_TOO_LARGE
    const outcomes = [
      { status: 'refused', outcomeCode: 'MODEL_REFUSED' } as const,
      { status: 'denied', outcomeCode: 'EMERGENCY_STOP' } as const,
      { status: 'completed', output: { reason: 'x'.repeat(70_000) } } as const,
    ];
    for (const [index, outcome] of outcomes.entries()) {
      const next = await claimNextComparisonItem(db, { organizationId: A.org, comparisonId: comparison.id, now: at(13 + index) });
      if (next.status !== 'claimed') throw new Error('riga attesa');
      await finishComparisonItem(db, send, { organizationId: A.org, itemId: next.claimed.item.id, now: at(13 + index), outcome });
    }
    const rows = await sql`select status, outcome_code from model_comparison_items where comparison_id = ${comparison.id} order by position`;
    expect(rows.map((row) => `${row.status}:${row.outcome_code ?? ''}`)).toEqual([
      'completed:',
      'refused:MODEL_REFUSED',
      'denied:EMERGENCY_STOP',
      'failed:OUTPUT_TOO_LARGE',
    ]);
    const [closed] = await sql`select status, finished_at from model_comparisons where id = ${comparison.id}`;
    expect(closed?.status).toBe('finished');
    expect((await claimNextComparisonItem(db, { organizationId: A.org, comparisonId: comparison.id, now: at(20) })).status).toBe('closed');
  });

  it('vincoli sulle chiamate del confronto: chiave e compito solo con la riga, nessun agente, riga in corso, stessa voce, tetto', async () => {
    const comparison = await create(A, { capEur: '0.25', minutes: 30 });
    const claim = await claimNextComparisonItem(db, { organizationId: A.org, comparisonId: comparison.id, now: at(31) });
    if (claim.status !== 'claimed') throw new Error('riga attesa');
    const target = await targetOf(claim.claimed.item.id);
    const budgetVersionId = await budgetVersionOf(A);
    const start = (fields: Partial<ModelCallTarget>, reservedEur = '0.10', agentKey = 'benchmark', taskKey = 'benchmark.mail_triage') =>
      recordStartedModelCall(db, {
        organizationId: A.org,
        agentKey,
        taskKey,
        target: { ...target, ...fields },
        now: at(31),
        reservation: { budgetVersionId, reservedEur },
      });
    const [cfo] = await sql`select id from agents where organization_id = ${A.org} and key = 'cfo'`;
    expect(await rejection(start({ agentId: cfo?.id as string }))).toMatch(/model_calls_benchmark_ck|model_calls_target_ck/);
    expect(await rejection(start({}, '0.10', 'cfo'))).toMatch(/model_calls_benchmark_ck/);
    expect(await rejection(start({}, '0.10', 'benchmark', 'benchmark.lead_qualification'))).toMatch(/caso o voce diversi/);
    expect(await rejection(start({ entryId: A.entries[2] as string }))).toMatch(/caso o voce diversi/);
    expect(await rejection(start({ attempt: 2 }))).toMatch(/model_calls_benchmark_ck/);
    expect(await rejection(start({ comparisonItemId: null }, '0.10', 'benchmark'))).toMatch(/model_calls_benchmark_ck|model_calls_target_ck/);
    // Oltre il tetto del confronto (0,25 €): rifiutata dal trigger
    expect(await rejection(start({}, '0.30'))).toMatch(/tetto del confronto/);
    const callId = await start({}, '0.20');
    await sql`update model_calls set status = 'completed', input_tokens = 10, output_tokens = 5, cache_read_tokens = 0, cache_write_tokens = 0,
      estimated_cost = 0.01, currency = 'USD', cost_eur = 0.20, finished_at = ${at(32)}, duration_ms = 60000 where id = ${callId}`;
    await finishComparisonItem(db, send, { organizationId: A.org, itemId: claim.claimed.item.id, now: at(32), outcome: { status: 'completed', output: { label: 'x' } } });
    // Riga non in corso: nessuna chiamata
    const [pending] = await sql`select id from model_comparison_items where comparison_id = ${comparison.id} and status = 'pending' limit 1`;
    expect(await rejection(start({ comparisonItemId: pending?.id as string }))).toMatch(/non è in corso/);
    // Prenotazione dalla porta dei modelli: speso 0,20 + 0,10 > 0,25 ⇒ saltata, nessuna riga
    const next = await claimNextComparisonItem(db, { organizationId: A.org, comparisonId: comparison.id, now: at(33) });
    if (next.status !== 'claimed') throw new Error('riga attesa');
    const before = await sql`select count(*)::int as n from model_calls where organization_id = ${A.org}`;
    const skipped = await reserveModelCall(db, {
      organizationId: A.org,
      agentKey: 'benchmark',
      taskKey: 'benchmark.mail_triage',
      target: await targetOf(next.claimed.item.id),
      now: at(33),
      cost: () => ({ ok: true, reservationEur: 1000n, inputTokens: 10, outputTokens: 10 }),
      comparison: { comparisonId: comparison.id, capEur: 2500n },
    });
    expect(skipped).toMatchObject({ status: 'skipped', callId: null, code: 'COMPARISON_CAP_REACHED', comparisonCommittedEur: 2000n });
    const after = await sql`select count(*)::int as n from model_calls where organization_id = ${A.org}`;
    expect(after[0]?.n).toBe(before[0]?.n);
    const fits = await reserveModelCall(db, {
      organizationId: A.org,
      agentKey: 'benchmark',
      taskKey: 'benchmark.mail_triage',
      target: await targetOf(next.claimed.item.id),
      now: at(33),
      cost: () => ({ ok: true, reservationEur: 500n, inputTokens: 10, outputTokens: 10 }),
      comparison: { comparisonId: comparison.id, capEur: 2500n },
    });
    expect(fits.status).toBe('reserved');
    // Una riga negata prima di scegliere la voce resta attribuita al confronto
    const other = await create(A, { minutes: 40 });
    const otherClaim = await claimNextComparisonItem(db, { organizationId: A.org, comparisonId: other.id, now: at(41) });
    if (otherClaim.status !== 'claimed') throw new Error('riga attesa');
    const deniedId = await recordDeniedModelCall(db, {
      organizationId: A.org,
      agentKey: 'benchmark',
      taskKey: 'benchmark.mail_triage',
      denyCode: 'EMERGENCY_STOP',
      dataClass: 'public',
      comparisonItemId: otherClaim.claimed.item.id,
      now: at(41),
    });
    const [denied] = await sql`select status, comparison_item_id from model_calls where id = ${deniedId}`;
    expect(denied).toEqual({ status: 'denied', comparison_item_id: otherClaim.claimed.item.id });
  });

  it('una sola riga in corso per confronto; risposta solo se completata e di al più 64 KiB; codici d’esito', async () => {
    const comparison = await create(A, { minutes: 50 });
    const rows = await items(comparison.id);
    await claimNextComparisonItem(db, { organizationId: A.org, comparisonId: comparison.id, now: at(51) });
    expect(
      await rejection(sql`update model_comparison_items set status = 'running', started_at = ${at(51)}, lease_until = ${at(55)} where id = ${rows[1]?.id as string}`),
    ).toMatch(/model_comparison_items_running_uq/);
    const [running] = await sql`select id from model_comparison_items where comparison_id = ${comparison.id} and status = 'running'`;
    const id = running?.id as string;
    expect(await rejection(sql`update model_comparison_items set status = 'failed', finished_at = ${at(52)}, lease_until = null where id = ${id}`)).toMatch(
      /model_comparison_items_outcome_ck/,
    );
    expect(
      await rejection(
        sql`update model_comparison_items set status = 'completed', finished_at = ${at(52)}, lease_until = null, output = ${sql.json({ a: 'x'.repeat(70_000) })} where id = ${id}`,
      ),
    ).toMatch(/model_comparison_items_output_ck/);
    expect(
      await rejection(sql`update model_comparison_items set status = 'completed', finished_at = ${at(52)}, lease_until = null, output = '[1]'::jsonb where id = ${id}`),
    ).toMatch(/model_comparison_items_output_ck/);
    expect(
      await rejection(sql`update model_comparisons set status = 'finished', finished_at = ${at(52)} where id = ${comparison.id}`),
    ).toMatch(/righe da fare o in corso/);
  });

  it('lease scaduto: riga failed LEASE_EXPIRED, esito tardivo scartato, confronto fermo ripreso con un nuovo lavoro', async () => {
    const comparison = await create(A, { minutes: 60 });
    const claim = await claimNextComparisonItem(db, { organizationId: A.org, comparisonId: comparison.id, now: at(61), leaseSeconds: 60 });
    if (claim.status !== 'claimed') throw new Error('riga attesa');
    sent.length = 0;
    const result = await expireStaleComparisons(db, send, { now: at(80), staleSeconds: 600 });
    expect(result.expiredItems).toBeGreaterThanOrEqual(1);
    const [row] = await sql`select status, outcome_code from model_comparison_items where id = ${claim.claimed.item.id}`;
    expect(row).toEqual({ status: 'failed', outcome_code: 'LEASE_EXPIRED' });
    expect(
      await finishComparisonItem(db, send, { organizationId: A.org, itemId: claim.claimed.item.id, now: at(81), outcome: { status: 'completed', output: { a: 1 } } }),
    ).toBeNull();
    // Ultima attività alle 61: alle 80 il confronto è fermo da più di 10 minuti ⇒ lavoro accodato di nuovo
    expect(sent.some((job) => job.comparisonId === comparison.id)).toBe(true);
  });
});

describe('annullamento, scoperta, voti', () => {
  it('annullamento: righe da fare annullate, la riga in corso finisce da sola, audit; poi non si annulla più', async () => {
    const comparison = await create(A, { minutes: 70 });
    const claim = await claimNextComparisonItem(db, { organizationId: A.org, comparisonId: comparison.id, now: at(71) });
    if (claim.status !== 'claimed') throw new Error('riga attesa');
    expect(await cancelModelComparison(db, { organizationId: B.org, comparisonId: comparison.id, userId: B.user, now: at(72) })).toBeNull();
    const result = await cancelModelComparison(db, { organizationId: A.org, comparisonId: comparison.id, userId: A.user, now: at(72) });
    expect(result).toMatchObject({ cancelledItems: 3, comparison: { status: 'cancelled', cancelledBy: A.user } });
    sent.length = 0;
    expect(
      await finishComparisonItem(db, send, { organizationId: A.org, itemId: claim.claimed.item.id, now: at(73), outcome: { status: 'completed', output: { label: 'spam' } } }),
    ).toMatchObject({ status: 'completed' });
    expect(sent).toEqual([]);
    await expect(cancelModelComparison(db, { organizationId: A.org, comparisonId: comparison.id, userId: A.user, now: at(74) })).rejects.toMatchObject({
      code: 'MODEL_COMPARISON_NOT_CANCELLABLE',
    });
    const [audit] = await sql`select actor_kind from audit_events where kind = 'model_comparison_cancelled' and details->>'comparisonId' = ${comparison.id}`;
    expect(audit?.actor_kind).toBe('owner');
  });

  it('voti: solo su una risposta, criteri del caso, versioni in fila; scoperta anticipata confermata e registrata', async () => {
    const comparison = await create(A, { minutes: 90 });
    const ids: string[] = [];
    for (let index = 0; index < 4; index += 1) {
      const claim = await claimNextComparisonItem(db, { organizationId: A.org, comparisonId: comparison.id, now: at(91 + index) });
      if (claim.status !== 'claimed') throw new Error('riga attesa');
      ids.push(claim.claimed.item.id);
      const outcome = index === 3 ? ({ status: 'failed', outcomeCode: 'TIMEOUT' } as const) : ({ status: 'completed', output: { label: 'spam' } } as const);
      await finishComparisonItem(db, send, { organizationId: A.org, itemId: claim.claimed.item.id, now: at(91 + index), outcome });
    }
    const vote = (itemId: string, scores: Record<string, number>, expectedVersion: number, minutes = 100) =>
      voteComparisonItem(db, { organizationId: A.org, comparisonId: comparison.id, itemId, userId: A.user, scores, note: null, expectedVersion, now: at(minutes) });
    await expect(vote(ids[3] as string, { motivazione: 3, prudenza: 3 }, 0)).rejects.toMatchObject({ code: 'MODEL_COMPARISON_NOT_VOTABLE' });
    await expect(vote(ids[0] as string, { motivazione: 3 }, 0)).rejects.toMatchObject({ code: 'MODEL_COMPARISON_VOTE_INVALID', field: 'scores.prudenza' });
    await expect(vote(ids[0] as string, { motivazione: 3, prudenza: 3, extra: 2 }, 0)).rejects.toMatchObject({ code: 'MODEL_COMPARISON_VOTE_INVALID' });
    const first = await vote(ids[0] as string, { motivazione: 4, prudenza: 5 }, 0);
    expect(first).toMatchObject({ version: 1, afterReveal: false });
    await expect(vote(ids[0] as string, { motivazione: 2, prudenza: 2 }, 0)).rejects.toMatchObject({ code: 'MODEL_COMPARISON_VOTE_VERSION_CONFLICT' });
    expect(await vote(ids[0] as string, { motivazione: 3, prudenza: 4 }, 1, 101)).toMatchObject({ version: 2, scores: { motivazione: 3, prudenza: 4 } });
    expect(await voteComparisonItem(db, { organizationId: B.org, comparisonId: comparison.id, itemId: ids[0] as string, userId: B.user, scores: {}, note: null, expectedVersion: 0, now: at(101) })).toBeNull();
    // Vincoli diretti
    expect(await rejection(sql`update model_comparison_votes set version = 5, updated_at = ${at(102)} where item_id = ${ids[0] as string}`)).toMatch(/versione nuova/);
    expect(await rejection(sql`delete from model_comparison_votes where item_id = ${ids[0] as string}`)).toMatch(/non si cancella/);
    expect(
      await rejection(sql`insert into model_comparison_votes ${sql({ organization_id: A.org, item_id: ids[1] as string, scores: sql.json({ motivazione: 6 }), version: 1, voted_by: A.user } as never)}`),
    ).toMatch(/model_comparison_votes_scores_ck/);
    expect(
      await rejection(sql`insert into model_comparison_votes ${sql({ organization_id: A.org, item_id: ids[1] as string, scores: sql.json({ motivazione: 2.5 }), version: 1, voted_by: A.user } as never)}`),
    ).toMatch(/model_comparison_votes_scores_ck/);

    // Due risposte senza voto: la scoperta vuole la conferma, poi resta scritta «prima dei voti»
    await expect(revealModelComparison(db, { organizationId: A.org, comparisonId: comparison.id, userId: A.user, confirmEarly: false, now: at(110) })).rejects.toMatchObject({
      code: 'MODEL_COMPARISON_REVEAL_NOT_CONFIRMED',
    });
    const revealed = await revealModelComparison(db, { organizationId: A.org, comparisonId: comparison.id, userId: A.user, confirmEarly: true, now: at(110) });
    expect(revealed).toMatchObject({ revealedEarly: true, revealedBy: A.user });
    await expect(revealModelComparison(db, { organizationId: A.org, comparisonId: comparison.id, userId: A.user, confirmEarly: true, now: at(111) })).rejects.toMatchObject({
      code: 'MODEL_COMPARISON_ALREADY_REVEALED',
    });
    expect(await rejection(sql`update model_comparisons set revealed_early = false where id = ${comparison.id}`)).toMatch(/una volta sola/);
    // Voto dopo la scoperta: segnato dal database
    expect(await vote(ids[1] as string, { motivazione: 2, prudenza: 3 }, 0, 112)).toMatchObject({ afterReveal: true });
    const [audit] = await sql`select details from audit_events where kind = 'model_comparison_revealed' and details->>'comparisonId' = ${comparison.id}`;
    expect(audit?.details.early).toBe(true);
  });

  it('scoperta a voti finiti: non anticipata, anche se chi scrive dice il contrario', async () => {
    const comparison = await create(A, { minutes: 120 });
    const ids: string[] = [];
    for (let index = 0; index < 4; index += 1) {
      const claim = await claimNextComparisonItem(db, { organizationId: A.org, comparisonId: comparison.id, now: at(121 + index) });
      if (claim.status !== 'claimed') throw new Error('riga attesa');
      ids.push(claim.claimed.item.id);
      await finishComparisonItem(db, send, { organizationId: A.org, itemId: claim.claimed.item.id, now: at(121 + index), outcome: { status: 'completed', output: { label: 'spam' } } });
    }
    for (const id of ids) {
      await voteComparisonItem(db, { organizationId: A.org, comparisonId: comparison.id, itemId: id, userId: A.user, scores: { motivazione: 3, prudenza: 4 }, note: 'ok', expectedVersion: 0, now: at(130) });
    }
    await sql`update model_comparisons set revealed_at = ${at(131)}, revealed_by = ${A.user}, revealed_early = true where id = ${comparison.id}`;
    const [row] = await sql`select revealed_early from model_comparisons where id = ${comparison.id}`;
    expect(row?.revealed_early).toBe(false);
  });

  it('letture: elenco a pagine con conteggi, voti e spesa; dettaglio con voci, righe, voti e chiamate; altra azienda ⇒ niente', async () => {
    const list = await listModelComparisons(db, { organizationId: A.org, limit: 3, offset: 0 });
    expect(list.total).toBeGreaterThan(3);
    expect(list.rows).toHaveLength(3);
    const finished = await listModelComparisons(db, { organizationId: A.org, limit: 100, offset: 0, status: 'finished' });
    expect(finished.rows.every((row) => row.comparison.status === 'finished')).toBe(true);
    const voted = finished.rows.find((row) => row.votes.voted === 4);
    expect(voted?.votes).toEqual({ voted: 4, missing: 0 });
    expect(voted?.catalog.map((entry) => entry.key)).toEqual(['due', 'uno']);
    const withCalls = (await listModelComparisons(db, { organizationId: A.org, limit: 100, offset: 0 })).rows.find((row) => row.spentEur !== '0.0000');
    // 0,20 della chiamata completata più 0,05 della prenotazione rimasta aperta: finita la sua riga, dalla 0084 la
    // chiamata si chiude come interrotta e si addebita tutta la prenotazione (puntata 106); nulla resta prenotato.
    expect(withCalls?.spentEur).toBe('0.2500');
    const detail = await readModelComparison(db, A.org, withCalls?.comparison.id as string);
    expect(detail?.entries.map((entry) => entry.label)).toEqual(['A', 'B']);
    expect(detail?.calls.length).toBeGreaterThanOrEqual(1);
    // il codice d'errore arriva con la chiamata: quella interrotta lo dice (puntata 110)
    expect(detail?.calls.map((call) => [call.status, call.errorCode, call.costEur]).sort()).toEqual([
      ['completed', null, '0.2000'],
      ['failed', 'INTERRUPTED', '0.0500'],
    ]);
    expect(detail?.reservedEur).toBe('0.0000');
    expect(await readModelComparison(db, B.org, withCalls?.comparison.id as string)).toBeNull();
    expect((await listModelComparisons(db, { organizationId: B.org, limit: 100, offset: 0 })).total).toBe(0);
  });

  it('audit del confronto solo del proprietario', async () => {
    for (const kind of ['model_comparison_created', 'model_comparison_revealed', 'model_comparison_cancelled']) {
      expect(
        await rejection(sql`insert into audit_events ${sql({ organization_id: A.org, kind, actor_kind: 'agent', agent_key: 'cfo', details: sql.json({}) } as never)}`),
      ).toMatch(/audit_events_model_comparison_ck/);
    }
  });

  it('errore di dominio con il codice', () => {
    expect(new ModelComparisonError('MODEL_COMPARISON_BLOCKED', 'x').code).toBe('MODEL_COMPARISON_BLOCKED');
  });
});
