import { BENCHMARK_PREAMBLE, benchmarkCase, checkBenchmarkAnswer, MODEL_COMPARISON_QUEUE } from '@iconweave/contracts';
import {
  createDatabase,
  createModelComparison,
  type Database,
  eq,
  type ModelComparisonSend,
  insertModelBudgetVersion,
  readModelComparison,
  schema,
  seedOwner,
  sql,
} from '@iconweave/database';
import { createTestDatabase, type TestDatabase } from '@iconweave/database/testing';
import { ModelGateway } from '@iconweave/integrations';
import { FakeLLMProvider } from '@iconweave/integrations/testing';
import { fromDrizzle, PgBoss } from 'pg-boss';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startModelComparisonWorkers } from './queue.js';
import { ModelComparisonRunner } from './runner.js';

// Confronto tra modelli su PostgreSQL reale con modelli simulati (`FakeLLMProvider`: nessuna chiamata vera). Porta dei
// modelli, regole pure e database veri: si sostituiscono solo il fornitore e l'orologio.

let testDb: TestDatabase;
let connection: ReturnType<typeof createDatabase>;
let db: Database;
const A = { org: '', user: '' };
let current = new Date('2026-11-18T09:00:00.000Z');
const clock = { now: () => current };
const provider = new FakeLLMProvider('anthropic_api');
const logs: string[] = [];
const logger = { log: (m: string) => void logs.push(m), warn: (m: string) => void logs.push(m) };
const jobs: Array<{ organizationId: string; comparisonId: string }> = [];
const send = async (_tx: unknown, job: { organizationId: string; comparisonId: string }) => {
  jobs.push(job);
};
let runner: ModelComparisonRunner;
const entries: string[] = [];
const SECRET = 'Testo riconoscibile della risposta';

beforeAll(async () => {
  testDb = await createTestDatabase();
  connection = createDatabase(testDb.url, { max: 6 });
  db = connection.db;
  const seeded = await seedOwner(db, { organizationName: 'Confronto A', email: 'confronto@example.test', fullName: 'A' });
  A.org = seeded.organizationId;
  A.user = seeded.userId;
  await insertModelBudgetVersion(db, {
    organizationId: A.org,
    userId: A.user,
    version: 1,
    monthlyLimitEur: '1000.00',
    dailyLimitEur: '500.00',
    perCallLimitEur: '5.00',
    usdEurRate: '0.92',
    alertThresholds: [50, 80],
    reason: 'Tetto delle prove',
    now: new Date('2026-11-01T00:00:00.000Z'),
  });
  for (const key of ['uno', 'due']) {
    const [row] = await db
      .insert(schema.modelCatalogEntries)
      .values({
        organizationId: A.org,
        key,
        label: `Modello ${key}`,
        route: 'anthropic_api',
        modelId: `claude-${key}`,
        routeConfig: {},
        retention: 'standard',
        dpa: true,
        inputPricePerMtok: '3',
        outputPricePerMtok: '15',
        priceCurrency: 'USD',
        pricesAsOf: '2026-11-17',
        capabilities: { structured_output: true, max_context_tokens: 1_000_000 },
        version: 1,
        createdBy: A.user,
      })
      .returning({ id: schema.modelCatalogEntries.id });
    entries.push(row?.id as string);
  }
  runner = new ModelComparisonRunner({ db, gateway: new ModelGateway({ db, providers: [provider], clock }), send, logger, clock });
});

afterAll(async () => {
  provider.release();
  await connection?.close();
  await testDb?.drop();
});

beforeEach(() => {
  current = new Date(current.getTime() + 60_000);
  jobs.length = 0;
  logs.length = 0;
});

async function create(capEur = '10.00', sender: ModelComparisonSend = send) {
  return createModelComparison(db, sender, {
    organizationId: A.org,
    userId: A.user,
    caseKeys: ['mail_triage'],
    capEur,
    maxCostEur: '0.2000',
    suiteVersion: '2026-11-18.1',
    suiteHash: 'c'.repeat(64),
    effort: 'medium',
    entries: [
      { entryId: entries[0] as string, entryVersion: 1, label: 'B', maxCostEur: '0.1000' },
      { entryId: entries[1] as string, entryVersion: 1, label: 'A', maxCostEur: '0.1000' },
    ],
    now: clock.now(),
    runOrder: 'label',
  });
}

/** Esegue i lavori accodati finché ce ne sono (come farebbe pg-boss), con un tetto. */
async function drain() {
  for (let i = 0; i < 20 && jobs.length > 0; i++) {
    const job = jobs.shift();
    if (job) await runner.run(job);
    current = new Date(current.getTime() + 1000);
  }
}

describe('esecuzione', () => {
  it('quattro righe, una chiamata ciascuna, risposte salvate e controllate, confronto chiuso; log senza testo', async () => {
    const triage = (label: string) => ({ kind: 'complete' as const, text: JSON.stringify({ label, confidence: 'alta', reason: SECRET }) });
    provider.program(triage('richiesta_offerta'), triage('richiesta_offerta'), triage('amministrazione'), { kind: 'fail', code: 'TIMEOUT' });
    const before = provider.requests.length;
    const comparison = await create();
    await drain();
    expect(provider.requests.length - before).toBe(4);
    const sent = provider.requests.slice(before);
    // Stesso ingresso per le due voci, istruzioni fisse con il preambolo, ragionamento uguale per tutte
    expect(sent[0]?.messages).toEqual(sent[1]?.messages);
    expect(sent[0]?.system.startsWith(BENCHMARK_PREAMBLE)).toBe(true);
    expect(sent.map((request) => request.effort)).toEqual(['medium', 'medium', 'medium', 'medium']);
    expect(sent.map((request) => request.maxTokens)).toEqual(Array(4).fill(benchmarkCase('mail_triage').maxOutputTokens));
    // Ordine: per riga, prima A poi B (A è la seconda voce scelta)
    expect(sent.map((request) => request.modelId)).toEqual(['claude-due', 'claude-uno', 'claude-due', 'claude-uno']);

    const detail = await readModelComparison(db, A.org, comparison.id);
    expect(detail?.comparison.status).toBe('finished');
    expect(detail?.items.map((item) => `${item.status}:${item.outcomeCode ?? ''}`)).toEqual(['completed:', 'completed:', 'completed:', 'failed:TIMEOUT']);
    const checks = detail?.items.map((item) =>
      checkBenchmarkAnswer({ caseKey: 'mail_triage', inputKey: item.inputKey, output: item.output, outcomeCode: item.outcomeCode }),
    );
    expect(checks?.map((check) => check.passed)).toEqual([true, true, true, false]);
    expect(detail?.calls).toHaveLength(4);
    const calls = await db.select().from(schema.modelCalls).where(eq(schema.modelCalls.organizationId, A.org));
    expect(calls.every((call) => call.agentKey === 'benchmark' && call.agentId === null && call.assignmentId === null)).toBe(true);
    expect(logs.join('\n')).not.toContain(SECRET);
    // Un lavoro in più (consegna doppia) non chiama nulla
    const count = provider.requests.length;
    await runner.run({ organizationId: A.org, comparisonId: comparison.id });
    expect(provider.requests.length).toBe(count);
  });

  it('consegna doppia durante una chiamata: la seconda trova la riga in corso e non chiama', async () => {
    provider.program({ kind: 'hang', then: { kind: 'complete', text: JSON.stringify({ label: 'spam', confidence: 'bassa', reason: 'x' }) } });
    const comparison = await create();
    jobs.length = 0;
    const before = provider.requests.length;
    const first = runner.run({ organizationId: A.org, comparisonId: comparison.id });
    for (let i = 0; i < 100 && provider.requests.length === before; i++) await new Promise((resolve) => setTimeout(resolve, 10));
    expect(await runner.run({ organizationId: A.org, comparisonId: comparison.id })).toBeNull();
    provider.release();
    expect(await first).toMatchObject({ status: 'completed' });
    expect(provider.requests.length - before).toBe(1);
    expect(jobs).toEqual([{ organizationId: A.org, comparisonId: comparison.id }]);
  });

  it('tetto del confronto: le righe che non ci stanno restano «saltate», senza chiamate', async () => {
    const before = provider.requests.length;
    const comparison = await create('0.01');
    await drain();
    expect(provider.requests.length).toBe(before);
    const detail = await readModelComparison(db, A.org, comparison.id);
    expect(detail?.items.map((item) => `${item.status}:${item.outcomeCode}`)).toEqual(Array(4).fill('skipped:COMPARISON_CAP_REACHED'));
    expect(detail?.comparison.status).toBe('finished');
    expect(detail?.calls).toHaveLength(0);
  });

  it('coda pg-boss: senza ritentativi, accodata alla creazione, eseguita fino alla fine', async () => {
    const boss = new PgBoss({ connectionString: testDb.url, supervise: false, schedule: false, migrate: true });
    boss.on('error', () => undefined);
    await boss.start();
    try {
      const bossSend: ModelComparisonSend = async (tx, job) => {
        await boss.send(MODEL_COMPARISON_QUEUE, job, { db: fromDrizzle(tx, sql) });
      };
      const bossRunner = new ModelComparisonRunner({ db, gateway: new ModelGateway({ db, providers: [provider] }), send: bossSend, logger });
      await startModelComparisonWorkers({ boss, runner: bossRunner, logger, expirySchedule: null });
      expect(await boss.getQueue(MODEL_COMPARISON_QUEUE)).toMatchObject({ name: MODEL_COMPARISON_QUEUE, retryLimit: 0 });
      const comparison = await create('10.00', bossSend);
      let status = comparison.status;
      for (let i = 0; i < 400 && status !== 'finished'; i++) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        status = (await readModelComparison(db, A.org, comparison.id))?.comparison.status ?? 'queued';
      }
      expect(status).toBe('finished');
      // Accodamento fallito ⇒ nessun confronto
      const [{ n: beforeCount } = { n: 0 }] = await db.execute<{ n: number }>(sql`select count(*)::int as n from model_comparisons`);
      await expect(
        create('10.00', async () => {
          throw new Error('coda');
        }),
      ).rejects.toThrow('coda');
      const [{ n: afterCount } = { n: 0 }] = await db.execute<{ n: number }>(sql`select count(*)::int as n from model_comparisons`);
      expect(afterCount).toBe(beforeCount);
    } finally {
      await boss.stop({ graceful: false });
    }
  });
});
