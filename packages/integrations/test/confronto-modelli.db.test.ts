import { buildBenchmarkRequest } from '@iconweave/contracts';
import { parseEurAmount } from '@iconweave/core';
import {
  and,
  claimNextComparisonItem,
  createModelComparison,
  eq,
  insertModelBudgetVersion,
  schema,
  sql,
} from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GovernanceError, ModelGateway, setEmergencyStop } from '../src/index.js';
import { FakeLLMProvider } from '../src/testing/index.js';
import { type Bench, startBench } from './setup.js';

// Porta dei modelli per il confronto tra modelli (scheda D03, regola 10), su PostgreSQL reale con fornitori finti: la
// voce scelta e solo quella, nessuna riserva né secondo tentativo, riga del registro attribuita a `benchmark` e alla
// riga del confronto, arresto di emergenza che nega, strada non configurata, tetto di spesa generale e tetto del
// confronto (saltata, nessuna riga), nessuna transazione aperta durante la chiamata, nessun testo nel registro.

let bench: Bench;
const { modelCalls, modelCatalogEntries } = schema;
const assignmentsTable = schema.modelAssignments;
let sequence = 0;

beforeAll(async () => {
  bench = await startBench();
  await insertModelBudgetVersion(bench.db, {
    organizationId: bench.orgA,
    userId: bench.userA,
    version: 1,
    monthlyLimitEur: '1000.00',
    dailyLimitEur: '500.00',
    perCallLimitEur: '5.00',
    usdEurRate: '0.92',
    alertThresholds: [50, 80],
    reason: 'Tetto delle prove',
    now: new Date(bench.clock.now().getTime() - 60_000),
  });
});

afterAll(async () => {
  await bench?.close();
});

async function entry(fields: Partial<typeof modelCatalogEntries.$inferInsert> = {}) {
  const [row] = await bench.db
    .insert(modelCatalogEntries)
    .values({
      organizationId: bench.orgA,
      key: `voce-${++sequence}`,
      label: 'Modello di prova',
      route: 'anthropic_api',
      modelId: 'claude-opus-5-5',
      routeConfig: {},
      retention: 'standard',
      dpa: true,
      inputPricePerMtok: '3',
      outputPricePerMtok: '15',
      priceCurrency: 'USD',
      pricesAsOf: '2026-11-17',
      capabilities: { structured_output: true, max_context_tokens: 1_000_000 },
      version: 1,
      createdBy: bench.userA,
      ...fields,
    })
    .returning({ id: modelCatalogEntries.id });
  return row?.id as string;
}

/** Confronto di due voci sul caso dello smistamento, con la prima riga presa in carico. */
async function claimed(capEur = '10.00', entries?: [string, string]) {
  const [first, second] = entries ?? [await entry(), await entry()];
  const now = bench.clock.now();
  const comparison = await createModelComparison(bench.db, async () => undefined, {
    organizationId: bench.orgA,
    userId: bench.userA,
    caseKeys: ['mail_triage'],
    capEur,
    maxCostEur: '0.0000',
    suiteVersion: '2026-11-18.1',
    suiteHash: 'b'.repeat(64),
    effort: 'medium',
    entries: [
      { entryId: first, entryVersion: 1, label: 'A', maxCostEur: '0.0000' },
      { entryId: second, entryVersion: 1, label: 'B', maxCostEur: '0.0000' },
    ],
    now,
    // Ordine per etichetta: la prima riga presa in carico è della voce A (`first`). Con l'ordine casuale predefinito
    // sarebbe di `first` una volta su due, e le prove che chiamano proprio `first` urterebbero (giustamente) il trigger.
    runOrder: 'label',
  });
  const claim =await claimNextComparisonItem(bench.db, { organizationId: bench.orgA, comparisonId: comparison.id, now });
  if (claim.status !== 'claimed') throw new Error('riga attesa');
  const [row] = await bench.db
    .select({ entryId: schema.modelComparisonEntries.entryId })
    .from(schema.modelComparisonEntries)
    .where(eq(schema.modelComparisonEntries.id, claim.claimed.item.comparisonEntryId));
  return { comparison, item: claim.claimed.item, entryId: row?.entryId as string };
}

const gateway = (...providers: FakeLLMProvider[]) => new ModelGateway({ db: bench.db, providers, clock: bench.clock });
const answer = JSON.stringify({ label: 'richiesta_offerta', confidence: 'alta', reason: 'Chiede un preventivo.' });

async function callRow(id: string) {
  const [row] = await bench.db.select().from(modelCalls).where(eq(modelCalls.id, id));
  return row;
}

describe('chiamata di una riga del confronto', () => {
  it('voce scelta, ragionamento fisso, riga del registro attribuita a benchmark e alla riga; nessuna assegnazione toccata', async () => {
    const assignmentsBefore = await bench.db.select().from(assignmentsTable).where(eq(assignmentsTable.organizationId, bench.orgA));
    const { comparison, item, entryId } = await claimed();
    const api = new FakeLLMProvider().program({ kind: 'complete', text: answer, usage: { input: 1000, output: 200, cacheRead: 0, cacheWrite: 0 } });
    let openTransactions = -1;
    api.onCall = async () => {
      const [open] = await bench.db2.execute<{ n: number }>(sql`
        select count(*)::int as n from pg_stat_activity
        where datname = current_database() and pid <> pg_backend_pid() and state like 'idle in transaction%'`);
      openTransactions = open?.n ?? -1;
    };
    const request = buildBenchmarkRequest('mail_triage', item.inputKey);
    const result = await gateway(api).runComparisonCall({
      organizationId: bench.orgA,
      comparisonId: comparison.id,
      itemId: item.id,
      entryId,
      caseKey: 'mail_triage',
      capEur: parseEurAmount(comparison.capEur),
      request,
    });
    expect(result).toMatchObject({ status: 'completed', currency: 'USD', estimatedCost: '0.0060' });
    if (result.status !== 'completed') return;
    expect(result.parsed).toEqual(JSON.parse(answer));
    expect(openTransactions).toBe(0);
    expect(api.requests).toHaveLength(1);
    expect(api.requests[0]).toMatchObject({ modelId: 'claude-opus-5-5', effort: 'medium', maxTokens: request.maxTokens });
    const row = await callRow(result.callId);
    expect(row).toMatchObject({
      agentKey: 'benchmark',
      agentId: null,
      assignmentId: null,
      overrideId: null,
      taskKey: 'benchmark.mail_triage',
      dataClass: 'public',
      attempt: 1,
      entryId,
      status: 'completed',
      comparisonItemId: item.id,
    });
    expect(row?.reservedEur).not.toBeNull();
    expect(row?.costEur).not.toBeNull();
    // Nessun testo nel registro
    expect(JSON.stringify(row)).not.toContain('preventivo');
    expect(await bench.db.select().from(assignmentsTable).where(eq(assignmentsTable.organizationId, bench.orgA))).toEqual(assignmentsBefore);
  });

  it('riga finita durante la chiamata (puntata 106): chiamata chiusa come interrotta, esito tardivo non scritto', async () => {
    const { comparison, item, entryId } = await claimed();
    const api = new FakeLLMProvider().program({ kind: 'complete', text: answer });
    api.onCall = async () => {
      // Il worker si ferma durante la chiamata: la riga del confronto si chiude WORKER_STOPPED.
      await bench.db.execute(sql`update model_comparison_items set status = 'failed', outcome_code = 'WORKER_STOPPED',
        finished_at = ${bench.clock.now().toISOString()}, lease_until = null where id = ${item.id}`);
    };
    const warnings: string[] = [];
    const gw = new ModelGateway({ db: bench.db, providers: [api], clock: bench.clock, logger: { warn: (message) => warnings.push(message) } });
    const result = await gw.runComparisonCall({
      organizationId: bench.orgA,
      comparisonId: comparison.id,
      itemId: item.id,
      entryId,
      caseKey: 'mail_triage',
      capEur: parseEurAmount(comparison.capEur),
      request: buildBenchmarkRequest('mail_triage', item.inputKey),
    });
    expect(result).toMatchObject({ status: 'failed', code: 'UNKNOWN' });
    if (result.status !== 'failed') return;
    const row = await callRow(result.callId);
    expect(row).toMatchObject({ status: 'failed', errorCode: 'INTERRUPTED', inputTokens: null, comparisonItemId: item.id });
    expect(row?.costEur).toBe(row?.reservedEur);
    expect(result.costEur).toBe(row?.reservedEur);
    expect(warnings).toEqual([expect.stringContaining(result.callId)]);
  });

  it('nessuna riserva e nessun secondo tentativo: un errore transitorio resta l’esito della riga', async () => {
    const { comparison, item, entryId } = await claimed();
    const api = new FakeLLMProvider().program({ kind: 'fail', code: 'OVERLOADED' });
    const result = await gateway(api).runComparisonCall({
      organizationId: bench.orgA,
      comparisonId: comparison.id,
      itemId: item.id,
      entryId,
      caseKey: 'mail_triage',
      capEur: parseEurAmount(comparison.capEur),
      request: buildBenchmarkRequest('mail_triage', item.inputKey),
    });
    expect(result).toMatchObject({ status: 'failed', code: 'OVERLOADED' });
    expect(api.requests).toHaveLength(1);
    const rows = await bench.db.select().from(modelCalls).where(eq(modelCalls.comparisonItemId, item.id));
    expect(rows).toHaveLength(1);
  });

  it('risposta fuori schema ⇒ failed OUTPUT_INVALID; rifiuto ⇒ refused', async () => {
    const first = await claimed();
    const api = new FakeLLMProvider().program({ kind: 'complete', text: '{"label":"urgente"}' }, { kind: 'refuse', category: 'policy' });
    const invalid = await gateway(api).runComparisonCall({
      organizationId: bench.orgA,
      comparisonId: first.comparison.id,
      itemId: first.item.id,
      entryId: first.entryId,
      caseKey: 'mail_triage',
      capEur: 100_000n,
      request: buildBenchmarkRequest('mail_triage', 'a'),
    });
    expect(invalid).toMatchObject({ status: 'failed', code: 'OUTPUT_INVALID' });
    const second = await claimed();
    const refused = await gateway(api).runComparisonCall({
      organizationId: bench.orgA,
      comparisonId: second.comparison.id,
      itemId: second.item.id,
      entryId: second.entryId,
      caseKey: 'mail_triage',
      capEur: 100_000n,
      request: buildBenchmarkRequest('mail_triage', 'a'),
    });
    expect(refused).toMatchObject({ status: 'refused', category: 'policy' });
  });

  it('arresto di emergenza ⇒ negata con la riga denied, nessuna chiamata', async () => {
    const { comparison, item, entryId } = await claimed();
    await setEmergencyStop(bench.db, { organizationId: bench.orgA, active: true, userId: bench.userA, reason: 'Prova del confronto', now: bench.clock.now() });
    try {
      const api = new FakeLLMProvider();
      const result = await gateway(api).runComparisonCall({
        organizationId: bench.orgA,
        comparisonId: comparison.id,
        itemId: item.id,
        entryId,
        caseKey: 'mail_triage',
        capEur: 100_000n,
        request: buildBenchmarkRequest('mail_triage', 'a'),
      });
      expect(result).toMatchObject({ status: 'denied', code: 'EMERGENCY_STOP' });
      expect(api.requests).toHaveLength(0);
      if (result.status !== 'denied') return;
      expect(await callRow(result.callId)).toMatchObject({ status: 'denied', denyCode: 'EMERGENCY_STOP', agentKey: 'benchmark', comparisonItemId: item.id });
    } finally {
      await setEmergencyStop(bench.db, { organizationId: bench.orgA, active: false, userId: bench.userA, reason: 'Fine prova', now: bench.clock.now() });
    }
  });

  it('voce disattivata o senza risposta strutturata, strada non configurata ⇒ negata', async () => {
    const plain = await entry({ capabilities: { structured_output: false, max_context_tokens: 1000 } });
    const bedrock = await entry({ route: 'anthropic_bedrock', modelId: 'anthropic.claude-opus-5-5', routeConfig: { awsRegion: 'eu-central-1' } });
    const other = await entry();
    const api = new FakeLLMProvider();
    for (const [entryId, code] of [
      [plain, 'MODEL_CAPABILITY_MISSING'],
      [bedrock, 'PROVIDER_NOT_CONFIGURED'],
    ] as const) {
      const { comparison, item } = await claimed('10.00', [entryId, other]);
      const result = await gateway(api).runComparisonCall({
        organizationId: bench.orgA,
        comparisonId: comparison.id,
        itemId: item.id,
        entryId,
        caseKey: 'mail_triage',
        capEur: 100_000n,
        request: buildBenchmarkRequest('mail_triage', 'a'),
      });
      expect(result).toMatchObject({ status: 'denied', code });
    }
    expect(api.requests).toHaveLength(0);
  });

  it('tetto del confronto raggiunto ⇒ saltata: nessuna riga nel registro, nessuna chiamata', async () => {
    const { comparison, item, entryId } = await claimed('0.01');
    const api = new FakeLLMProvider();
    const before = await bench.db.select({ n: sql<number>`count(*)::int` }).from(modelCalls).where(eq(modelCalls.organizationId, bench.orgA));
    const result = await gateway(api).runComparisonCall({
      organizationId: bench.orgA,
      comparisonId: comparison.id,
      itemId: item.id,
      entryId,
      caseKey: 'mail_triage',
      capEur: parseEurAmount(comparison.capEur),
      request: buildBenchmarkRequest('mail_triage', 'a'),
    });
    expect(result).toMatchObject({ status: 'skipped', code: 'COMPARISON_CAP_REACHED' });
    expect(api.requests).toHaveLength(0);
    const after = await bench.db.select({ n: sql<number>`count(*)::int` }).from(modelCalls).where(eq(modelCalls.organizationId, bench.orgA));
    expect(after[0]?.n).toBe(before[0]?.n);
  });

  it('tetto di spesa generale: oltre il tetto per chiamata ⇒ negata BUDGET_CALL_EXCEEDED', async () => {
    const pricey = await entry({ inputPricePerMtok: '100000', outputPricePerMtok: '100000' });
    const { comparison, item } = await claimed('10.00', [pricey, await entry()]);
    const result = await gateway(new FakeLLMProvider()).runComparisonCall({
      organizationId: bench.orgA,
      comparisonId: comparison.id,
      itemId: item.id,
      entryId: pricey,
      caseKey: 'mail_triage',
      capEur: 100_000_000n,
      request: buildBenchmarkRequest('mail_triage', 'a'),
    });
    expect(result).toMatchObject({ status: 'denied', code: 'BUDGET_CALL_EXCEEDED' });
  });

  it('identificativi non validi ⇒ errore, nessuna riga', async () => {
    await expect(
      gateway().runComparisonCall({
        organizationId: bench.orgA,
        comparisonId: 'x',
        itemId: 'y',
        entryId: 'z',
        caseKey: 'mail_triage',
        capEur: 1n,
        request: buildBenchmarkRequest('mail_triage', 'a'),
      }),
    ).rejects.toBeInstanceOf(GovernanceError);
    const rows = await bench.db.select().from(modelCalls).where(and(eq(modelCalls.organizationId, bench.orgA), eq(modelCalls.taskKey, 'benchmark.x')));
    expect(rows).toHaveLength(0);
  });
});
