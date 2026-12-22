import { formatEurAmount, maxCallCostEur, OVERRIDE_TTL_MS, parseEurAmount, parseUsdEurRate, usageCostEur } from '@iconweave/core';
import { and, eq, insertAgentBudgetVersion, insertModelBudgetVersion, readModelBudgetUsage, schema, sql } from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { GovernanceError, type ModelRequest, ModelGateway, modelRequestInputBytes, setEmergencyStop } from '../src/index.js';
import { FakeLLMProvider } from '../src/testing/index.js';
import { type Bench, startBench } from './setup.js';

// Porta d'ingresso delle chiamate ai modelli su PostgreSQL reale, con fornitori finti (regola 10): negazioni con la
// riga `denied`, arresto di emergenza, forzature valide, scadute e revocate, riserva usata e non usata, fornitore non
// configurato, nessuna transazione aperta durante la chiamata, costo stimato esatto; tetto di spesa (scheda D06):
// prenotazione del costo massimo, rifiuti BUDGET_* con riga denied e riserva, costo in euro alla chiusura, concorrenza.

let bench: Bench;
const { modelCalls, modelCatalogEntries, modelAssignments, modelDataClassOverrides, agents } = schema;

beforeAll(async () => {
  bench = await startBench();
  // Tetto largo per l'azienda A: le prove che non riguardano il tetto non devono incontrarlo. L'azienda B resta senza
  // tetto fino alle prove del tetto.
  await insertModelBudgetVersion(bench.db, {
    organizationId: bench.orgA,
    userId: bench.userA,
    version: 1,
    monthlyLimitEur: '100000.00',
    dailyLimitEur: '10000.00',
    perCallLimitEur: '1000.00',
    usdEurRate: '0.92',
    alertThresholds: [50, 80],
    reason: 'Tetto largo per le prove',
    now: bench.clock.now(),
  });
});

afterAll(async () => {
  await bench?.close();
});

let sequence = 0;

async function agentId(organizationId: string, key: string): Promise<string> {
  const [row] = await bench.db
    .select({ id: agents.id })
    .from(agents)
    .where(and(eq(agents.organizationId, organizationId), eq(agents.key, key)));
  return row?.id as string;
}

async function entry(fields: Partial<typeof modelCatalogEntries.$inferInsert> = {}, organizationId = bench.orgA, userId = bench.userA) {
  const [row] = await bench.db
    .insert(modelCatalogEntries)
    .values({
      organizationId,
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
      createdBy: userId,
      ...fields,
    })
    .returning({ id: modelCatalogEntries.id });
  return row?.id as string;
}

const euEntry = () =>
  entry({ route: 'anthropic_bedrock', modelId: 'anthropic.claude-opus-5-5', routeConfig: { awsRegion: 'eu-central-1' } });

async function assign(agentKey: string, primary: string, fallback: string | null = null, effort = 'high', organizationId = bench.orgA) {
  const id = await agentId(organizationId, agentKey);
  const [latest] = await bench.db.execute<{ v: number }>(
    sql`select coalesce(max(version), 0)::int as v from model_assignments where organization_id = ${organizationId} and agent_id = ${id}`,
  );
  const [row] = await bench.db
    .insert(modelAssignments)
    .values({
      organizationId,
      agentId: id,
      version: (latest?.v ?? 0) + 1,
      primaryEntryId: primary,
      fallbackEntryId: fallback,
      effort,
      createdBy: organizationId === bench.orgA ? bench.userA : bench.userB,
    })
    .returning({ id: modelAssignments.id });
  return row?.id as string;
}

async function forceOverride(agentKey: string, taskKey: string, entryId: string, assignmentId: string, createdAt = bench.clock.now()) {
  const [row] = await bench.db
    .insert(modelDataClassOverrides)
    .values({
      organizationId: bench.orgA,
      agentId: await agentId(bench.orgA, agentKey),
      taskKey,
      entryId,
      assignmentId,
      reason: 'Non bloccare il lavoro in attesa del DPA',
      createdBy: bench.userA,
      createdAt: createdAt.toISOString(),
      expiresAt: new Date(createdAt.getTime() + OVERRIDE_TTL_MS).toISOString(),
    })
    .returning({ id: modelDataClassOverrides.id });
  return row?.id as string;
}

const request = <T>(fields: Partial<ModelRequest<T>> = {}): ModelRequest<T> => ({
  system: 'Sei un assistente.',
  messages: [{ role: 'user', text: 'Riassumi le fonti pubbliche.' }],
  maxTokens: 2048,
  timeoutMs: 5_000,
  ...fields,
});

function gateway(...providers: FakeLLMProvider[]) {
  return new ModelGateway({ db: bench.db, providers, clock: bench.clock });
}

const callRows = (ids: string[]) =>
  Promise.all(
    ids.map(async (id) => {
      const [row] = await bench.db.select().from(modelCalls).where(eq(modelCalls.id, id));
      return row;
    }),
  );

describe('negazioni: riga denied nel registro, nessuna chiamata', () => {
  it('agente sconosciuto ⇒ AGENT_INACTIVE', async () => {
    const api = new FakeLLMProvider();
    const result = await gateway(api).run({ agentReportId: null, organizationId: bench.orgA, agentKey: 'fantasma', taskKey: 'rnd.research', request: request() });
    expect(result).toMatchObject({ status: 'denied', code: 'AGENT_INACTIVE' });
    const [row] = await callRows(result.callIds);
    expect(row).toMatchObject({ status: 'denied', denyCode: 'AGENT_INACTIVE', agentKey: 'fantasma', agentId: null, entryId: null });
    expect(api.requests).toHaveLength(0);
  });

  it('compito sconosciuto, di un altro agente, nessuna assegnazione', async () => {
    const api = new FakeLLMProvider();
    const gw = gateway(api);
    const cases: Array<[string, string, string]> = [
      ['rnd', 'rnd.inventato', 'TASK_UNKNOWN'],
      ['rnd', 'cmo.drafting', 'TASK_NOT_OF_AGENT'],
      ['ceo', 'ceo.briefing', 'MODEL_NOT_ASSIGNED'],
    ];
    for (const [agentKey, taskKey, code] of cases) {
      const result = await gw.run({ agentReportId: null, organizationId: bench.orgA, agentKey, taskKey, request: request() });
      expect(result).toMatchObject({ status: 'denied', code });
      const [row] = await callRows(result.callIds);
      expect(row).toMatchObject({ status: 'denied', denyCode: code, taskKey });
      expect(row?.agentId).toBe(await agentId(bench.orgA, agentKey));
    }
    expect(api.requests).toHaveLength(0);
  });

  it('dati personali verso gli Stati Uniti senza forzatura ⇒ MODEL_DATA_CLASS_DENIED con la classe nel registro', async () => {
    const api = new FakeLLMProvider();
    await assign('cmo', await entry());
    const result = await gateway(api).run({ agentReportId: null, organizationId: bench.orgA, agentKey: 'cmo', taskKey: 'cmo.drafting', request: request() });
    expect(result).toMatchObject({ status: 'denied', code: 'MODEL_DATA_CLASS_DENIED' });
    const [row] = await callRows(result.callIds);
    expect(row).toMatchObject({ denyCode: 'MODEL_DATA_CLASS_DENIED', dataClass: 'personal' });
    expect(api.requests).toHaveLength(0);
  });

  it('azienda non valida ⇒ errore, nessuna riga', async () => {
    await expect(
      gateway().run({ agentReportId: null, organizationId: 'non-un-uuid', agentKey: 'rnd', taskKey: 'rnd.research', request: request() }),
    ).rejects.toBeInstanceOf(GovernanceError);
  });

  it('due fornitori per la stessa strada ⇒ configurazione rifiutata', () => {
    expect(() => gateway(new FakeLLMProvider(), new FakeLLMProvider())).toThrow(/stessa strada/);
  });
});

describe('chiamata ammessa', () => {
  it('passa modello, configurazione e livello dell’assegnazione; chiude la riga con token, costo esatto e durata', async () => {
    const api = new FakeLLMProvider().program({
      kind: 'complete',
      text: 'Tre fonti utili.',
      usage: { input: 1000, output: 2000, cacheRead: 10_000, cacheWrite: 4000 },
    });
    const primary = await entry();
    await assign('rnd', primary, null, 'xhigh');
    api.onCall = () => bench.clock.advance(1500);
    const result = await gateway(api).run({ agentReportId: null, organizationId: bench.orgA, agentKey: 'rnd', taskKey: 'rnd.research', request: request() });
    // (1000×3 + 2000×15 + 10000×0,3 + 4000×3,75) / 1e6 = 0,051
    expect(result).toMatchObject({
      status: 'completed',
      text: 'Tre fonti utili.',
      forced: false,
      effort: 'xhigh',
      estimatedCost: '0.0510',
      currency: 'USD',
      candidate: { entryId: primary, role: 'primary', attempt: 1, region: 'us', forcedBy: null },
    });
    expect(api.requests[0]).toMatchObject({ modelId: 'claude-opus-5-5', routeConfig: {}, effort: 'xhigh', maxTokens: 2048 });
    const [row] = await callRows(result.callIds);
    expect(row).toMatchObject({
      status: 'completed',
      agentKey: 'rnd',
      taskKey: 'rnd.research',
      dataClass: 'public',
      entryId: primary,
      route: 'anthropic_api',
      modelId: 'claude-opus-5-5',
      region: 'us',
      attempt: 1,
      overrideId: null,
      inputTokens: 1000,
      outputTokens: 2000,
      cacheReadTokens: 10_000,
      cacheWriteTokens: 4000,
      estimatedCost: '0.0510',
      currency: 'USD',
      durationMs: 1500,
    });
  });

  it('nessuna transazione aperta durante la chiamata; la riga started è già visibile da fuori', async () => {
    const api = new FakeLLMProvider();
    await assign('cto', await entry());
    let observed: { openTransactions: number; startedVisible: number } | null = null;
    api.onCall = async () => {
      const [open] = await bench.db2.execute<{ n: number }>(sql`
        select count(*)::int as n from pg_stat_activity
        where datname = current_database() and pid <> pg_backend_pid() and state like 'idle in transaction%'`);
      const [started] = await bench.db2.execute<{ n: number }>(sql`
        select count(*)::int as n from model_calls where organization_id = ${bench.orgA} and task_key = 'cto.coding' and status = 'started'`);
      observed = { openTransactions: open?.n ?? -1, startedVisible: started?.n ?? -1 };
    };
    const result = await gateway(api).run({ agentReportId: null, organizationId: bench.orgA, agentKey: 'cto', taskKey: 'cto.coding', request: request() });
    expect(result.status).toBe('completed');
    expect(observed).toEqual({ openTransactions: 0, startedVisible: 1 });
  });

  it('risposta strutturata fuori schema ⇒ failed OUTPUT_INVALID, nessuna riserva, token e costo registrati', async () => {
    const api = new FakeLLMProvider('anthropic_api');
    const bedrock = new FakeLLMProvider('anthropic_bedrock').program({ kind: 'complete', text: '{"altro":true}' });
    await assign('cmo', await euEntry(), await euEntryWithKey());
    const schema = z.object({ categoria: z.string() });
    const result = await gateway(api, bedrock)
      .run({ agentReportId: null, organizationId: bench.orgA, agentKey: 'cmo', taskKey: 'cmo.mail_triage', request: request({ outputSchema: schema }) });
    expect(result).toMatchObject({ status: 'failed', code: 'OUTPUT_INVALID' });
    expect(result.callIds).toHaveLength(1);
    expect(bedrock.requests).toHaveLength(1);
    const [row] = await callRows(result.callIds);
    expect(row).toMatchObject({ status: 'failed', errorCode: 'OUTPUT_INVALID', inputTokens: 100, estimatedCost: '0.0011' });
    expect(api.requests).toHaveLength(0);
  });

  it('il fornitore che lancia ⇒ failed UNKNOWN, mai un’eccezione verso chi chiama', async () => {
    const api = new FakeLLMProvider().program({ kind: 'throw' });
    await assign('rnd', await entry());
    const result = await gateway(api).run({ agentReportId: null, organizationId: bench.orgA, agentKey: 'rnd', taskKey: 'rnd.research', request: request() });
    expect(result).toMatchObject({ status: 'failed', code: 'UNKNOWN' });
    const [row] = await callRows(result.callIds);
    expect(row).toMatchObject({ status: 'failed', errorCode: 'UNKNOWN', inputTokens: null, estimatedCost: null });
  });
});

/** Seconda voce europea (la riserva deve essere diversa dalla principale). */
const euEntryWithKey = () =>
  entry({ route: 'anthropic_bedrock', modelId: 'anthropic.claude-sonnet-5-5', routeConfig: { awsRegion: 'eu-west-1' } });

describe('arresto di emergenza', () => {
  it('nega tutto, anche con una forzatura valida; riga denied', async () => {
    const api = new FakeLLMProvider();
    const primary = await entry();
    const assignment = await assign('cmo', primary);
    await forceOverride('cmo', 'cmo.drafting', primary, assignment);
    await setEmergencyStop(bench.db, { organizationId: bench.orgA, userId: bench.userA, active: true, reason: 'Prova', now: bench.clock.now() });
    try {
      const result = await gateway(api).run({ agentReportId: null, organizationId: bench.orgA, agentKey: 'cmo', taskKey: 'cmo.drafting', request: request() });
      expect(result).toMatchObject({ status: 'denied', code: 'EMERGENCY_STOP' });
      const [row] = await callRows(result.callIds);
      expect(row).toMatchObject({ status: 'denied', denyCode: 'EMERGENCY_STOP' });
      expect(api.requests).toHaveLength(0);
    } finally {
      await setEmergencyStop(bench.db, { organizationId: bench.orgA, userId: bench.userA, active: false, reason: 'Fine', now: bench.clock.now() });
    }
  });

  it('T16: la chiamata in volo finisce con il suo esito vero; nulla di nuovo parte, nemmeno la riserva', async () => {
    const api = new FakeLLMProvider();
    const primary = await entry();
    await assign('rnd', primary);
    api.program({ kind: 'hang', then: { kind: 'complete', text: 'Arrivata dopo l’arresto' } });
    const gw = gateway(api);
    const inFlight = gw.run({ agentReportId: null, organizationId: bench.orgA, agentKey: 'rnd', taskKey: 'rnd.research', request: request() });
    for (let i = 0; i < 200 && api.requests.length === 0; i++) await new Promise((resolve) => setTimeout(resolve, 10));
    expect(api.requests).toHaveLength(1);
    await setEmergencyStop(bench.db, { organizationId: bench.orgA, userId: bench.userA, active: true, reason: 'Prova T16', now: bench.clock.now() });
    try {
      // una chiamata nuova è negata subito, senza rete
      const fresh = await gw.run({ agentReportId: null, organizationId: bench.orgA, agentKey: 'rnd', taskKey: 'rnd.research', request: request() });
      expect(fresh).toMatchObject({ status: 'denied', code: 'EMERGENCY_STOP' });
      expect(api.requests).toHaveLength(1);
      // quella in volo non è annullata: chiude con il suo esito vero e il costo
      api.release();
      const result = await inFlight;
      expect(result.status).toBe('completed');
      const [row] = await callRows(result.callIds);
      expect(row?.status).toBe('completed');
      expect(api.requests).toHaveLength(1);
    } finally {
      api.release();
      await setEmergencyStop(bench.db, { organizationId: bench.orgA, userId: bench.userA, active: false, reason: 'Fine prova T16', now: bench.clock.now() });
    }
  });
});

describe('forzatura del proprietario', () => {
  it('valida ⇒ chiamata eseguita e segnata come forzata nel registro', async () => {
    const api = new FakeLLMProvider();
    const primary = await entry();
    const assignment = await assign('cmo', primary);
    const forced = await forceOverride('cmo', 'cmo.drafting', primary, assignment);
    const result = await gateway(api).run({ agentReportId: null, organizationId: bench.orgA, agentKey: 'cmo', taskKey: 'cmo.drafting', request: request() });
    expect(result).toMatchObject({ status: 'completed', forced: true, candidate: { forcedBy: forced } });
    const [row] = await callRows(result.callIds);
    expect(row).toMatchObject({ status: 'completed', overrideId: forced, dataClass: 'personal', region: 'us' });
  });

  it('vale solo per il suo compito', async () => {
    const api = new FakeLLMProvider();
    const primary = await entry();
    const assignment = await assign('cmo', primary);
    await forceOverride('cmo', 'cmo.drafting', primary, assignment);
    const result = await gateway(api).run({ agentReportId: null, organizationId: bench.orgA, agentKey: 'cmo', taskKey: 'cmo.mail_triage', request: request() });
    expect(result).toMatchObject({ status: 'denied', code: 'MODEL_DATA_CLASS_DENIED' });
  });

  it('scaduta ⇒ di nuovo negata', async () => {
    const api = new FakeLLMProvider();
    const primary = await entry();
    const assignment = await assign('cmo', primary);
    await forceOverride('cmo', 'cmo.drafting', primary, assignment, new Date(bench.clock.now().getTime() - OVERRIDE_TTL_MS));
    const result = await gateway(api).run({ agentReportId: null, organizationId: bench.orgA, agentKey: 'cmo', taskKey: 'cmo.drafting', request: request() });
    expect(result).toMatchObject({ status: 'denied', code: 'MODEL_DATA_CLASS_DENIED' });
    expect(api.requests).toHaveLength(0);
  });

  it('revocata ⇒ negata', async () => {
    const api = new FakeLLMProvider();
    const primary = await entry();
    const assignment = await assign('cmo', primary);
    const forced = await forceOverride('cmo', 'cmo.drafting', primary, assignment);
    await bench.db
      .update(modelDataClassOverrides)
      .set({ revokedAt: bench.clock.now().toISOString(), revokedBy: bench.userA })
      .where(eq(modelDataClassOverrides.id, forced));
    const result = await gateway(api).run({ agentReportId: null, organizationId: bench.orgA, agentKey: 'cmo', taskKey: 'cmo.drafting', request: request() });
    expect(result).toMatchObject({ status: 'denied', code: 'MODEL_DATA_CLASS_DENIED' });
  });
});

describe('riserva', () => {
  for (const [label, behaviour] of [
    ['sovraccarico', { kind: 'fail', code: 'OVERLOADED' }],
    ['limite di frequenza', { kind: 'fail', code: 'RATE_LIMITED', retryAfterMs: 30_000 }],
    ['tempo scaduto', { kind: 'fail', code: 'TIMEOUT' }],
    ['rete', { kind: 'fail', code: 'NETWORK' }],
    ['rifiuto del modello', { kind: 'refuse', category: 'cyber' }],
  ] as const) {
    it(`usata dopo ${label}: due righe, tentativo 1 e 2`, async () => {
      const api = new FakeLLMProvider('anthropic_api').program(behaviour);
      const bedrock = new FakeLLMProvider('anthropic_bedrock').program({ kind: 'complete', text: 'Dalla riserva' });
      const primary = await entry();
      const fallback = await euEntry();
      await assign('rnd', primary, fallback);
      const result = await gateway(api, bedrock).run({ agentReportId: null, organizationId: bench.orgA, agentKey: 'rnd', taskKey: 'rnd.research', request: request() });
      expect(result).toMatchObject({ status: 'completed', text: 'Dalla riserva', candidate: { role: 'fallback', attempt: 2, region: 'eu' } });
      expect(result.attempts.map((a) => [a.candidate.role, a.outcome])).toEqual([
        ['primary', behaviour.kind === 'refuse' ? 'refused' : 'failed'],
        ['fallback', 'completed'],
      ]);
      const rows = await callRows(result.callIds);
      expect(rows.map((r) => [r?.attempt, r?.status, r?.entryId])).toEqual([
        [1, behaviour.kind === 'refuse' ? 'refused' : 'failed', primary],
        [2, 'completed', fallback],
      ]);
      if (behaviour.kind === 'refuse') expect(rows[0]?.refusalCategory).toBe('cyber');
      expect(bedrock.requests[0]).toMatchObject({ modelId: 'anthropic.claude-opus-5-5', routeConfig: { awsRegion: 'eu-central-1' } });
    });
  }

  for (const code of ['INVALID_REQUEST', 'AUTH', 'CONTEXT_TOO_LONG', 'UNKNOWN'] as const) {
    it(`non usata dopo ${code}`, async () => {
      const api = new FakeLLMProvider('anthropic_api').program({ kind: 'fail', code });
      const bedrock = new FakeLLMProvider('anthropic_bedrock');
      await assign('rnd', await entry(), await euEntry());
      const result = await gateway(api, bedrock).run({ agentReportId: null, organizationId: bench.orgA, agentKey: 'rnd', taskKey: 'rnd.research', request: request() });
      expect(result).toMatchObject({ status: 'failed', code, candidate: { role: 'primary' } });
      expect(result.callIds).toHaveLength(1);
      expect(bedrock.requests).toHaveLength(0);
    });
  }

  it('entrambe in errore transitorio ⇒ l’ultimo errore con l’attesa suggerita', async () => {
    const api = new FakeLLMProvider('anthropic_api').program({ kind: 'fail', code: 'OVERLOADED' });
    const bedrock = new FakeLLMProvider('anthropic_bedrock').program({ kind: 'fail', code: 'RATE_LIMITED', retryAfterMs: 2000 });
    await assign('rnd', await entry(), await euEntry());
    const result = await gateway(api, bedrock).run({ agentReportId: null, organizationId: bench.orgA, agentKey: 'rnd', taskKey: 'rnd.research', request: request() });
    expect(result).toMatchObject({ status: 'failed', code: 'RATE_LIMITED', retryAfterMs: 2000, candidate: { role: 'fallback' } });
    expect(result.callIds).toHaveLength(2);
  });

  it('riserva che la classe dei dati non ammette ⇒ mai chiamata, anche se la principale cade', async () => {
    const bedrock = new FakeLLMProvider('anthropic_bedrock').program({ kind: 'fail', code: 'OVERLOADED' });
    const api = new FakeLLMProvider('anthropic_api');
    await assign('cmo', await euEntry(), await entry());
    const result = await gateway(api, bedrock).run({ agentReportId: null, organizationId: bench.orgA, agentKey: 'cmo', taskKey: 'cmo.drafting', request: request() });
    expect(result).toMatchObject({ status: 'failed', code: 'OVERLOADED', candidate: { role: 'primary', region: 'eu' } });
    expect(api.requests).toHaveLength(0);
    expect(result.callIds).toHaveLength(1);
  });

  it('principale senza fornitore configurato ⇒ riga denied PROVIDER_NOT_CONFIGURED e riserva', async () => {
    const api = new FakeLLMProvider('anthropic_api');
    const primary = await euEntry();
    await assign('rnd', primary, await entry());
    const result = await gateway(api).run({ agentReportId: null, organizationId: bench.orgA, agentKey: 'rnd', taskKey: 'rnd.research', request: request() });
    expect(result).toMatchObject({ status: 'completed', candidate: { role: 'fallback' } });
    const rows = await callRows(result.callIds);
    expect(rows.map((r) => [r?.status, r?.denyCode, r?.entryId === primary, r?.attempt])).toEqual([
      ['denied', 'PROVIDER_NOT_CONFIGURED', true, 1],
      ['completed', null, false, 2],
    ]);
  });

  it('nessun fornitore configurato ⇒ denied PROVIDER_NOT_CONFIGURED', async () => {
    await assign('rnd', await entry());
    const result = await gateway().run({ agentReportId: null, organizationId: bench.orgA, agentKey: 'rnd', taskKey: 'rnd.research', request: request() });
    expect(result).toMatchObject({ status: 'denied', code: 'PROVIDER_NOT_CONFIGURED' });
    expect(result.callIds).toHaveLength(1);
  });

  it('annullata da chi chiama dopo la principale ⇒ la riserva non parte', async () => {
    const controller = new AbortController();
    const api = new FakeLLMProvider('anthropic_api').program({ kind: 'fail', code: 'TIMEOUT' });
    api.onCall = () => controller.abort();
    const bedrock = new FakeLLMProvider('anthropic_bedrock');
    await assign('rnd', await entry(), await euEntry());
    const result = await gateway(api, bedrock).run({
      agentReportId: null,
      organizationId: bench.orgA,
      agentKey: 'rnd',
      taskKey: 'rnd.research',
      request: request({ signal: controller.signal }),
    });
    expect(result).toMatchObject({ status: 'failed', code: 'TIMEOUT' });
    expect(bedrock.requests).toHaveLength(0);
  });
});

describe('rapporto della chiamata (migrazione 0067)', () => {
  /** Rapporto in corso dell'agente R&D sul compito delle prove. */
  async function runningReport(taskKey = 'rnd.research'): Promise<string> {
    const [row] = await bench.db.execute<{ id: string }>(sql`
      insert into agent_reports (organization_id, agent_id, task_key, requested_by, requested_at)
      values (${bench.orgA}, ${await agentId(bench.orgA, 'rnd')}, ${taskKey}, ${bench.userA}, ${bench.clock.now().toISOString()})
      returning id`);
    const id = row?.id as string;
    await bench.db.execute(sql`update agent_reports set status = 'running', started_at = ${bench.clock.now().toISOString()},
      lease_until = ${new Date(bench.clock.now().getTime() + 600_000).toISOString()}, input = '{"schemaVersion":1}'::jsonb,
      input_hash = ${'a'.repeat(64)} where id = ${id}`);
    return id;
  }
  const closeReport = (id: string) =>
    bench.db.execute(sql`update agent_reports set status = 'failed', outcome_code = 'UNKNOWN', finished_at = ${bench.clock.now().toISOString()},
      lease_until = null where id = ${id}`);

  it('ogni riga scritta dall’esecuzione, negata e riserva comprese, nasce col rapporto', async () => {
    const report = await runningReport();
    try {
      const api = new FakeLLMProvider('anthropic_api');
      await assign('rnd', await euEntry(), await entry());
      const result = await gateway(api).run({ agentReportId: report, organizationId: bench.orgA, agentKey: 'rnd', taskKey: 'rnd.research', request: request() });
      expect(result).toMatchObject({ status: 'completed', candidate: { role: 'fallback' } });
      const rows = await callRows(result.callIds);
      expect(rows.map((r) => [r?.status, r?.agentReportId])).toEqual([
        ['denied', report],
        ['completed', report],
      ]);
      // il fornitore che lancia: la riga resta del rapporto
      api.program({ kind: 'throw' });
      await assign('rnd', await entry());
      const thrown = await gateway(api).run({ agentReportId: report, organizationId: bench.orgA, agentKey: 'rnd', taskKey: 'rnd.research', request: request() });
      expect(thrown).toMatchObject({ status: 'failed', code: 'UNKNOWN' });
      expect((await callRows(thrown.callIds)).map((r) => r?.agentReportId)).toEqual([report]);
    } finally {
      await closeReport(report);
    }
  });

  it('rapporto di un altro compito o non valido ⇒ nessuna chiamata al fornitore', async () => {
    const report = await runningReport('rnd.weekly_review');
    try {
      const api = new FakeLLMProvider('anthropic_api');
      await assign('rnd', await entry());
      const before = api.requests.length;
      await expect(
        gateway(api).run({ agentReportId: report, organizationId: bench.orgA, agentKey: 'rnd', taskKey: 'rnd.research', request: request() }),
      ).rejects.toThrow();
      await expect(
        gateway(api).run({ agentReportId: 'non-un-uuid', organizationId: bench.orgA, agentKey: 'rnd', taskKey: 'rnd.research', request: request() }),
      ).rejects.toThrow(GovernanceError);
      expect(api.requests.length).toBe(before);
    } finally {
      await closeReport(report);
    }
  });
});

describe('chiamata che torna dopo la chiusura del rapporto (puntata 106)', () => {
  async function runningReport(): Promise<string> {
    const [row] = await bench.db.execute<{ id: string }>(sql`
      insert into agent_reports (organization_id, agent_id, task_key, requested_by, requested_at)
      values (${bench.orgA}, ${await agentId(bench.orgA, 'rnd')}, 'rnd.research', ${bench.userA}, ${bench.clock.now().toISOString()})
      returning id`);
    const id = row?.id as string;
    await bench.db.execute(sql`update agent_reports set status = 'running', started_at = ${bench.clock.now().toISOString()},
      lease_until = ${new Date(bench.clock.now().getTime() + 600_000).toISOString()}, input = '{"schemaVersion":1}'::jsonb,
      input_hash = ${'a'.repeat(64)} where id = ${id}`);
    return id;
  }
  /** Il worker si ferma durante la chiamata: il rapporto si chiude `WORKER_STOPPED` mentre il fornitore lavora. */
  const stopReport = (id: string) =>
    bench.db.execute(sql`update agent_reports set status = 'failed', outcome_code = 'WORKER_STOPPED',
      finished_at = ${bench.clock.now().toISOString()}, lease_until = null where id = ${id}`);

  for (const [label, behaviour] of [
    ['risposta completa', { kind: 'complete', text: 'Arrivata tardi' }],
    ['errore transitorio (niente riserva)', { kind: 'fail', code: 'OVERLOADED' }],
  ] as const) {
    it(`${label}: nessuna eccezione, riga non riscritta, esito incerto, riga di registro senza dati`, async () => {
      const report = await runningReport();
      const api = new FakeLLMProvider('anthropic_api').program(behaviour);
      const bedrock = new FakeLLMProvider('anthropic_bedrock');
      api.onCall = async () => {
        await stopReport(report);
      };
      await assign('rnd', await entry(), await euEntry());
      const warnings: string[] = [];
      const gw = new ModelGateway({ db: bench.db, providers: [api, bedrock], clock: bench.clock, logger: { warn: (message) => warnings.push(message) } });
      const result = await gw.run({ agentReportId: report, organizationId: bench.orgA, agentKey: 'rnd', taskKey: 'rnd.research', request: request() });
      expect(result).toMatchObject({ status: 'failed', code: 'UNKNOWN', candidate: { role: 'primary' } });
      // nessuna riserva: il lavoro è già chiuso
      expect(bedrock.requests).toHaveLength(0);
      expect(result.callIds).toHaveLength(1);
      const [row] = await callRows(result.callIds);
      expect(row).toMatchObject({ status: 'failed', errorCode: 'INTERRUPTED', inputTokens: null, estimatedCost: null, agentReportId: report });
      expect(row?.costEur).toBe(row?.reservedEur);
      expect(result.attempts[0]).toMatchObject({ outcome: 'failed', code: 'UNKNOWN', costEur: row?.reservedEur });
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain(result.callIds[0]);
      expect(warnings[0]).toContain('MODEL_CALL_ALREADY_CLOSED');
      expect(warnings[0]).not.toContain('Arrivata tardi');
      // il rapporto chiuso ha la chiamata nel suo elenco
      const [closed] = await bench.db.execute<{ ids: string[] }>(sql`select model_call_ids as ids from agent_reports where id = ${report}`);
      expect(closed?.ids).toEqual(result.callIds);
    });
  }
});

describe('strade compatibili OpenAI (fornitori finti)', () => {
  const openrouter = (endpoint: 'global' | 'eu') =>
    entry({ route: 'openrouter', modelId: 'qwen/qwen3-32b', routeConfig: { endpoint }, inputPricePerMtok: '2', outputPricePerMtok: '6' });
  const lmstudio = () =>
    entry({ route: 'lmstudio', modelId: 'qwen3-32b@q4_k_m', routeConfig: {}, inputPricePerMtok: '0', outputPricePerMtok: '0' });

  it('dati personali: openrouter global negato, openrouter eu ammesso, lmstudio ammesso', async () => {
    const router = new FakeLLMProvider('openrouter');
    const local = new FakeLLMProvider('lmstudio');
    const gw = gateway(router, local);
    const run = () => gw.run({ agentReportId: null, organizationId: bench.orgA, agentKey: 'cmo', taskKey: 'cmo.drafting', request: request() });

    await assign('cmo', await openrouter('global'));
    const denied = await run();
    expect(denied).toMatchObject({ status: 'denied', code: 'MODEL_DATA_CLASS_DENIED' });
    expect((await callRows(denied.callIds))[0]).toMatchObject({ denyCode: 'MODEL_DATA_CLASS_DENIED', dataClass: 'personal' });
    expect(router.requests).toHaveLength(0);

    const eu = await openrouter('eu');
    await assign('cmo', eu);
    const allowed = await run();
    expect(allowed).toMatchObject({ status: 'completed', forced: false, candidate: { entryId: eu, route: 'openrouter', region: 'eu' } });
    expect(router.requests[0]).toMatchObject({ modelId: 'qwen/qwen3-32b', routeConfig: { endpoint: 'eu' } });
    // OpenRouter: lettura della cache a prezzo pieno, scrittura 1,25× (100×2 + 50×6) / 1e6 = 0,0005
    expect((await callRows(allowed.callIds))[0]).toMatchObject({
      status: 'completed',
      route: 'openrouter',
      region: 'eu',
      estimatedCost: '0.0005',
    });

    await assign('cmo', await lmstudio());
    const localRun = await run();
    expect(localRun).toMatchObject({ status: 'completed', candidate: { route: 'lmstudio', region: 'local' }, estimatedCost: '0.0000' });
    expect((await callRows(localRun.callIds))[0]).toMatchObject({ route: 'lmstudio', region: 'local', estimatedCost: '0.0000' });
  });

  it('openai: la cache letta costa come l’ingresso, la scritta 1,25×', async () => {
    const api = new FakeLLMProvider('openai').program({
      kind: 'complete',
      text: 'Fatto.',
      usage: { input: 1000, output: 2000, cacheRead: 10_000, cacheWrite: 4000 },
    });
    await assign('rnd', await entry({ route: 'openai', modelId: 'gpt-5.1', routeConfig: { endpoint: 'global' } }));
    const result = await gateway(api).run({ agentReportId: null, organizationId: bench.orgA, agentKey: 'rnd', taskKey: 'rnd.research', request: request() });
    // (1000×3 + 2000×15 + 10000×3 + 4000×3,75) / 1e6 = 0,078
    expect(result).toMatchObject({ status: 'completed', estimatedCost: '0.0780', candidate: { region: 'us' } });
  });

  it('openai eu senza la chiave europea ⇒ PROVIDER_NOT_CONFIGURED e riserva, mai la chiave globale', async () => {
    const onlyGlobal = new FakeLLMProvider('openai', {
      supportsRouteConfig: (config) => 'endpoint' in config && config.endpoint === 'global',
    });
    const local = new FakeLLMProvider('lmstudio');
    const primary = await entry({ route: 'openai', modelId: 'gpt-5.1', routeConfig: { endpoint: 'eu' } });
    await assign('cmo', primary, await lmstudio());
    const result = await gateway(onlyGlobal, local).run({ agentReportId: null, organizationId: bench.orgA, agentKey: 'cmo', taskKey: 'cmo.drafting', request: request() });
    expect(result).toMatchObject({ status: 'completed', candidate: { role: 'fallback', route: 'lmstudio' } });
    expect(onlyGlobal.requests).toHaveLength(0);
    const rows = await callRows(result.callIds);
    expect(rows.map((r) => [r?.status, r?.denyCode, r?.route, r?.region, r?.attempt])).toEqual([
      ['denied', 'PROVIDER_NOT_CONFIGURED', 'openai', 'eu', 1],
      ['completed', null, 'lmstudio', 'local', 2],
    ]);
  });
});

describe('isolamento tra aziende', () => {
  it('l’assegnazione di un’altra azienda non vale', async () => {
    const api = new FakeLLMProvider();
    await assign('ceo', await entry({}, bench.orgB, bench.userB), null, 'low', bench.orgB);
    // in A il CEO non ha ancora un'assegnazione propria in questo file
    const [mine] = await bench.db.execute<{ n: number }>(sql`
      select count(*)::int as n from model_assignments m join agents a on a.id = m.agent_id
      where m.organization_id = ${bench.orgA} and a.key = 'ceo'`);
    expect(mine?.n).toBe(0);
    const result = await gateway(api).run({ agentReportId: null, organizationId: bench.orgA, agentKey: 'ceo', taskKey: 'ceo.briefing', request: request() });
    expect(result).toMatchObject({ status: 'denied', code: 'MODEL_NOT_ASSIGNED' });
  });
});

describe('tetto di spesa (azienda B)', () => {
  let version = 0;
  const cap = async (monthly: string, daily: string, perCall: string, rate = '1') =>
    insertModelBudgetVersion(bench.db, {
      organizationId: bench.orgB,
      userId: bench.userB,
      version: ++version,
      monthlyLimitEur: monthly,
      dailyLimitEur: daily,
      perCallLimitEur: perCall,
      usdEurRate: rate,
      alertThresholds: [50, 80],
      reason: `Versione ${version} per le prove`,
      now: bench.clock.now(),
    });
  const run = (gw: ModelGateway, req: ModelRequest<unknown> = request()) =>
    gw.run({ agentReportId: null, organizationId: bench.orgB, agentKey: 'rnd', taskKey: 'rnd.research', request: req });
  const prices = { route: 'anthropic_api', inputPricePerMTok: '3', outputPricePerMTok: '15', priceCurrency: 'USD' };
  /** Prenotazione attesa per la richiesta standard, dalla regola pura. */
  const expectedReservation = (rate = '1') => {
    const req = request();
    const result = maxCallCostEur(
      prices,
      { inputBytes: modelRequestInputBytes(req), messageCount: req.messages.length, maxOutputTokens: req.maxTokens },
      parseUsdEurRate(rate),
    );
    if (!result.ok) throw new Error('costo non limitato');
    return result.reservationEur;
  };
  const bEntry = (fields: Partial<typeof modelCatalogEntries.$inferInsert> = {}) => entry(fields, bench.orgB, bench.userB);

  it('senza tetto ⇒ BUDGET_NOT_SET, riga denied senza versione, nessuna chiamata', async () => {
    const api = new FakeLLMProvider();
    await assign('rnd', await bEntry(), null, 'high', bench.orgB);
    const result = await run(gateway(api));
    expect(result).toMatchObject({ status: 'denied', code: 'BUDGET_NOT_SET' });
    const [row] = await callRows(result.callIds);
    expect(row).toMatchObject({ status: 'denied', denyCode: 'BUDGET_NOT_SET', budgetVersionId: null, reservedEur: null });
    expect(api.requests).toHaveLength(0);
  });

  it('la prenotazione è il costo massimo arrotondato al centesimo superiore (0,04 € per la richiesta standard)', () => {
    expect(formatEurAmount(expectedReservation())).toBe('0.0400');
  });

  it('oltre il tetto per chiamata ⇒ BUDGET_CALL_EXCEEDED, nessuna chiamata, poi la riserva a prezzo zero parte', async () => {
    const v = await cap('1.00', '0.50', '0.03');
    const api = new FakeLLMProvider('anthropic_api');
    const local = new FakeLLMProvider('lmstudio');
    const primary = await bEntry();
    const fallback = await bEntry({ route: 'lmstudio', modelId: 'qwen3-32b', routeConfig: {}, inputPricePerMtok: '0', outputPricePerMtok: '0' });
    await assign('rnd', primary, fallback, 'high', bench.orgB);
    const result = await run(gateway(api, local));
    expect(result).toMatchObject({ status: 'completed', candidate: { role: 'fallback', route: 'lmstudio' }, costEur: '0.0000' });
    expect(result.attempts.map((a) => [a.outcome, a.code, a.reservedEur])).toEqual([
      ['budget_denied', 'BUDGET_CALL_EXCEEDED', null],
      ['completed', null, '0.0000'],
    ]);
    expect(api.requests).toHaveLength(0);
    const rows = await callRows(result.callIds);
    expect(rows.map((r) => [r?.status, r?.denyCode, r?.budgetVersionId, r?.reservedEur === null ? null : Number(r?.reservedEur), r?.costEur === null ? null : Number(r?.costEur)])).toEqual([
      ['denied', 'BUDGET_CALL_EXCEEDED', v.id, null, null],
      ['completed', null, v.id, 0, 0],
    ]);
  });

  it('ammessa: prenota, chiama senza transazioni aperte e chiude con il costo in euro dai token al cambio della versione', async () => {
    const v = await cap('1.00', '0.50', '0.05', '0.9');
    const api = new FakeLLMProvider().program({ kind: 'complete', text: 'Fatto.', usage: { input: 1000, output: 2000 } });
    await assign('rnd', await bEntry(), null, 'high', bench.orgB);
    let seen: { reserved: string | null; open: number } | null = null;
    api.onCall = async () => {
      const [row] = await bench.db2.execute<{ reserved: string | null }>(sql`
        select reserved_eur::text as reserved from model_calls where organization_id = ${bench.orgB} and status = 'started'`);
      const [open] = await bench.db2.execute<{ n: number }>(sql`
        select count(*)::int as n from pg_stat_activity
        where datname = current_database() and pid <> pg_backend_pid() and state like 'idle in transaction%'`);
      seen = { reserved: row?.reserved ?? null, open: open?.n ?? -1 };
    };
    const result = await run(gateway(api));
    const reservation = expectedReservation('0.9');
    expect(seen).toEqual({ reserved: formatEurAmount(reservation), open: 0 });
    // (1000×3 + 2000×15) / 1e6 = 0,033 $ × 0,9 = 0,0297 €
    const cost = usageCostEur({ inputTokens: 1000, outputTokens: 2000, cacheReadTokens: 0, cacheWriteTokens: 0 }, prices, parseUsdEurRate('0.9'));
    expect(cost).toBe(parseEurAmount('0.0297'));
    expect(result).toMatchObject({ status: 'completed', costEur: '0.0297', estimatedCost: '0.0330', currency: 'USD' });
    const [row] = await callRows(result.callIds);
    expect(row).toMatchObject({ status: 'completed', budgetVersionId: v.id });
    expect(parseEurAmount(row?.reservedEur ?? '')).toBe(reservation);
    expect(parseEurAmount(row?.costEur ?? '')).toBe(parseEurAmount('0.0297'));
  });

  it('errore incerto senza token (TIMEOUT) ⇒ a carico l’intera prenotazione; errore certo (AUTH) ⇒ zero', async () => {
    await cap('1.00', '0.50', '0.05');
    await assign('rnd', await bEntry(), null, 'high', bench.orgB);
    const timeout = await run(gateway(new FakeLLMProvider().program({ kind: 'fail', code: 'TIMEOUT' })));
    expect(timeout).toMatchObject({ status: 'failed', code: 'TIMEOUT' });
    expect(timeout.attempts[0]).toMatchObject({ reservedEur: '0.0400', costEur: '0.0400' });
    const auth = await run(gateway(new FakeLLMProvider().program({ kind: 'fail', code: 'AUTH' })));
    expect(auth.attempts[0]).toMatchObject({ reservedEur: '0.0400', costEur: '0.0000' });
    const rows = await callRows([...timeout.callIds, ...auth.callIds]);
    expect(rows.map((r) => Number(r?.costEur))).toEqual([0.04, 0]);
  });

  it('ChatGPT con prezzo d’uscita: nessun tetto ai token d’uscita ⇒ BUDGET_COST_UNBOUNDED, nessuna chiamata', async () => {
    await cap('1.00', '0.50', '0.05');
    const chatgpt = new FakeLLMProvider('openai_chatgpt');
    await assign('rnd', await bEntry({ route: 'openai_chatgpt', modelId: 'gpt-5.1', routeConfig: {} }), null, 'high', bench.orgB);
    const result = await run(gateway(chatgpt));
    expect(result).toMatchObject({ status: 'denied', code: 'BUDGET_COST_UNBOUNDED' });
    expect(chatgpt.requests).toHaveLength(0);
  });

  it('due chiamate concorrenti con posto per una sola ⇒ una parte, l’altra BUDGET_DAY_EXCEEDED (lock consultivo)', async () => {
    // Giorno nuovo a Roma: l'impegnato del giorno riparte da zero (istanti espliciti, nessun confronto con now()).
    bench.clock.advance(24 * 60 * 60 * 1000);
    const usage = await readModelBudgetUsage(bench.db, { organizationId: bench.orgB, now: bench.clock.now() });
    expect(usage.day.committed).toBe(0n);
    const monthly = formatEurAmount(usage.month.committed + parseEurAmount('1.00')).replace(/\d\d$/, '');
    await cap(monthly, '0.06', '0.05');
    await assign('rnd', await bEntry(), null, 'high', bench.orgB);
    const api = new FakeLLMProvider();
    // La prima chiamata resta in volo finché la seconda non è stata decisa: la prenotazione aperta conta.
    api.onCall = async () => {
      for (let i = 0; i < 100; i++) {
        const [n] = await bench.db2.execute<{ n: number }>(sql`
          select count(*)::int as n from model_calls where organization_id = ${bench.orgB} and deny_code = 'BUDGET_DAY_EXCEEDED'`);
        if ((n?.n ?? 0) > 0) return;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    };
    const gw = gateway(api);
    const results = await Promise.all([run(gw), run(gw)]);
    expect(results.map((r) => r.status).sort()).toEqual(['completed', 'denied']);
    expect(results.find((r) => r.status === 'denied')).toMatchObject({ code: 'BUDGET_DAY_EXCEEDED' });
    expect(api.requests).toHaveLength(1);
  });

  it('impegnato del mese oltre il tetto ⇒ BUDGET_MONTH_EXCEEDED', async () => {
    bench.clock.advance(24 * 60 * 60 * 1000);
    const usage = await readModelBudgetUsage(bench.db, { organizationId: bench.orgB, now: bench.clock.now() });
    // Resta tra 0,03 e 0,0399 € nel mese: la prenotazione da 0,04 € non entra.
    const cent = parseEurAmount('0.01');
    const committedCents = ((usage.month.committed + cent - 1n) / cent) * cent;
    const cents = formatEurAmount(committedCents + parseEurAmount('0.03')).replace(/\d\d$/, '');
    await cap(cents, cents, '0.05');
    const api = new FakeLLMProvider();
    await assign('rnd', await bEntry(), null, 'high', bench.orgB);
    const result = await run(gateway(api));
    expect(result).toMatchObject({ status: 'denied', code: 'BUDGET_MONTH_EXCEEDED' });
    expect(api.requests).toHaveLength(0);
  });
});

describe('tetto mensile dell’agente (azienda A, puntata 86)', () => {
  const versions: Record<string, number> = {};
  const agentCap = (agentKey: 'cto' | 'rnd', monthlyLimitEur: string | null) =>
    insertAgentBudgetVersion(bench.db, {
      organizationId: bench.orgA,
      agentKey,
      userId: bench.userA,
      version: (versions[agentKey] = (versions[agentKey] ?? 0) + 1),
      monthlyLimitEur,
      reason: 'Prova del tetto dell’agente',
      now: bench.clock.now(),
    });
  const runCto = (gw: ModelGateway) => gw.run({ agentReportId: null, organizationId: bench.orgA, agentKey: 'cto', taskKey: 'cto.system_report', request: request() });

  it('oltre il tetto dell’agente ⇒ riga denied BUDGET_AGENT_MONTH_EXCEEDED, nessuna rete, poi la riserva a prezzo zero con le stesse regole', async () => {
    const api = new FakeLLMProvider('anthropic_api');
    const local = new FakeLLMProvider('lmstudio');
    const fallback = await entry({ route: 'lmstudio', modelId: 'qwen3-32b', routeConfig: {}, inputPricePerMtok: '0', outputPricePerMtok: '0' });
    await assign('cto', await entry(), fallback);
    await agentCap('cto', '0.01');
    const result = await runCto(gateway(api, local));
    expect(result).toMatchObject({ status: 'completed', candidate: { role: 'fallback', route: 'lmstudio' } });
    expect(result.attempts.map((a) => [a.outcome, a.code])).toEqual([
      ['budget_denied', 'BUDGET_AGENT_MONTH_EXCEEDED'],
      ['completed', null],
    ]);
    expect(api.requests).toHaveLength(0);
    const rows = await callRows(result.callIds);
    expect(rows.map((r) => [r?.status, r?.denyCode, r?.reservedEur])).toEqual([
      ['denied', 'BUDGET_AGENT_MONTH_EXCEEDED', null],
      ['completed', null, '0.0000'],
    ]);
  });

  it('tetto zero ⇒ l’agente è fermo anche sulla riserva gratuita; gli altri agenti continuano', async () => {
    const api = new FakeLLMProvider('anthropic_api');
    const local = new FakeLLMProvider('lmstudio');
    await agentCap('cto', '0');
    const stopped = await runCto(gateway(api, local));
    expect(stopped).toMatchObject({ status: 'denied', code: 'BUDGET_AGENT_MONTH_EXCEEDED' });
    expect(stopped.attempts.map((a) => a.code)).toEqual(['BUDGET_AGENT_MONTH_EXCEEDED', 'BUDGET_AGENT_MONTH_EXCEEDED']);
    expect(api.requests).toHaveLength(0);
    expect(local.requests).toHaveLength(0);
    await assign('rnd', await entry());
    await agentCap('rnd', '50.00');
    const other = await gateway(new FakeLLMProvider('anthropic_api')).run({
      agentReportId: null,
      organizationId: bench.orgA,
      agentKey: 'rnd',
      taskKey: 'rnd.research',
      request: request(),
    });
    expect(other.status).toBe('completed');
  });

  it('nessun tetto proprio ⇒ decide solo quello generale', async () => {
    await agentCap('cto', null);
    const api = new FakeLLMProvider('anthropic_api');
    const result = await runCto(gateway(api, new FakeLLMProvider('lmstudio')));
    expect(result).toMatchObject({ status: 'completed', candidate: { role: 'primary' } });
    expect(api.requests).toHaveLength(1);
  });
});
