import { performance } from 'node:perf_hooks';
import { AGENT_REPORT_QUEUE, type BriefingReportOutput, type LoadScenarioKey } from '@iconweave/contracts';
import {
  evaluateThreshold,
  type JsonObject,
  type LoadCheck,
  loadCheck,
  type LoadTestProfile,
  type LoadThreshold,
  OPERATIONS,
  type OperationDefinition,
  roundMs,
} from '@iconweave/core';
import {
  and,
  count,
  type Database,
  eq,
  inArray,
  insertModelBudgetVersion,
  loadAgentReport,
  requestAgentReport,
  schema,
  sql,
} from '@iconweave/database';
import {
  approvedActionRequest,
  decideApproval,
  type EnqueueApproved,
  type GatewayResult,
  ModelGateway,
  revokeApproval,
  setEmergencyStop,
  type ToolGateway,
  type ToolProvider,
} from '@iconweave/integrations';
import { FakeLLMProvider, FakeProvider, presentIfQueuedForTests } from '@iconweave/integrations/testing';
import { PgBoss } from 'pg-boss';
import { sendAgentReportInTransaction, startAgentReportWorkers } from '../agent-reports/queue.js';
import { AgentReportRunner } from '../agent-reports/runner.js';
import { agentId, gatewayPair, grantCapability, type LoadBench, type LoadOrg } from './bench.js';
import { latency, measure, runPool, type SamplerResult, sleep } from './measure.js';

// Scenari della prova sotto carico. Ognuno usa il codice vero (Tool Gateway, Governor, motore delle approvazioni,
// arresto di emergenza, pg-boss, ModelGateway) con i soli fornitori finti, e restituisce misure, controlli e soglie.
// I controlli verificano le regole del dominio sotto carico; le soglie dicono quanto è lento (proposte, non approvate).

export interface ScenarioDraft {
  key: LoadScenarioKey;
  title: string;
  description: string;
  concurrency: number;
  latencies: ReturnType<typeof latency>[];
  measures: ReturnType<typeof measure>[];
  checks: LoadCheck[];
  thresholds: LoadThreshold[];
}

export const SCENARIO_TITLES: Readonly<Record<LoadScenarioKey, string>> = Object.freeze({
  repeated_deliveries: 'Consegne ripetute',
  l2_without_consent: 'L2 senza consenso',
  concurrent_approvals: 'Consensi in corsa',
  emergency_stop: 'Arresto a metà',
  queue_and_briefing: 'Coda e briefing insieme',
  database: 'Database',
  process: 'Processo',
});

const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const bump = (map: Map<string, number>, key: string) => map.set(key, (map.get(key) ?? 0) + 1);
const sumOther = (map: Map<string, number>, allowed: readonly string[]) =>
  [...map.entries()].filter(([status]) => !allowed.includes(status)).reduce((n, [, v]) => n + v, 0);
const noEnqueue: EnqueueApproved = async () => undefined;

/** Le operazioni che sono L2 di base o che salgono a L2 (per esempio un evento con invitati), mai le L3. */
export function l2Operations(): OperationDefinition[] {
  return OPERATIONS.filter(
    (op) => op.effect === 'effect' && (op.baseLevel === 'L2' || (op.baseLevel !== 'L3' && op.escalations.some((e) => e.level === 'L2'))),
  );
}

/** Payload che porta l'operazione a L2: ogni campo obbligatorio presente, i destinatari presenti, le soglie superate. */
export function l2Payload(op: OperationDefinition, tag: string): JsonObject {
  const payload: JsonObject = {};
  for (const field of op.requiredFields) {
    payload[field] = field === op.recipientsField ? ['destinatario@example.test'] : `${field}-${tag}`;
  }
  for (const escalation of op.escalations) {
    if (escalation.level !== 'L2') continue;
    if (escalation.when === 'recipients_present' && op.recipientsField) payload[op.recipientsField] = ['ospite@example.test'];
    if (escalation.when === 'number_above') payload[escalation.field] = escalation.threshold + 1;
  }
  return payload;
}

/** Capability della prova: le operazioni L2 per il `cfo` nelle aziende A e B, l'evento di calendario nella C. */
export async function grantLoadCapabilities(bench: LoadBench): Promise<void> {
  for (const org of [bench.a, bench.b]) {
    for (const op of l2Operations()) await grantCapability(bench.db, org, { agentKey: 'cfo', operationType: op.type, maxLevel: 'L2' });
  }
  await grantCapability(bench.db, bench.c, { agentKey: 'cfo', operationType: 'calendar.event.create', maxLevel: 'L1' });
}

/** Fornitori finti per un elenco di operazioni, uno per fornitore dichiarato nel registro. */
function fakesFor(ops: readonly OperationDefinition[]): FakeProvider[] {
  const byProvider = new Map<string, string[]>();
  for (const op of ops) byProvider.set(op.provider, [...(byProvider.get(op.provider) ?? []), op.type]);
  return [...byProvider.entries()].map(([name, operations]) => new FakeProvider({ name, operations }));
}

const totalCalls = (fakes: readonly FakeProvider[]) => fakes.reduce((n, f) => n + f.calls.length, 0);
const totalEffects = (fakes: readonly FakeProvider[]) => fakes.reduce((n, f) => n + f.effects.length, 0);

const calendarAction = (organizationId: string, logicalActionId: string) => ({
  organizationId,
  agentKey: 'cfo',
  logicalActionId,
  operationType: 'calendar.event.create',
  payload: { calendarId: 'calendar:scadenze', title: `Prova di carico ${logicalActionId}`, start: '2026-12-10', end: '2026-12-10' },
  maxCostCents: 0,
});

async function ledgerCounts(db: Database, organizationId: string, prefix: string) {
  const rows = await db
    .select({ status: schema.externalActionLedger.status, n: count(), attempts: sql<number>`sum(${schema.externalActionLedger.attemptCount})::int` })
    .from(schema.externalActionLedger)
    .where(and(eq(schema.externalActionLedger.organizationId, organizationId), sql`${schema.externalActionLedger.logicalActionId} like ${`${prefix}%`}`))
    .groupBy(schema.externalActionLedger.status);
  const byStatus = new Map(rows.map((r) => [r.status, r.n]));
  return {
    total: rows.reduce((n, r) => n + r.n, 0),
    attempts: rows.reduce((n, r) => n + Number(r.attempts ?? 0), 0),
    of: (status: string) => byStatus.get(status) ?? 0,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// 1. Consegne ripetute (sezione 13: consegna at-least-once, idempotenza; T04)
// ---------------------------------------------------------------------------------------------------------------

export async function repeatedDeliveries(bench: LoadBench, profile: LoadTestProfile): Promise<ScenarioDraft> {
  const { actions, copies, concurrency } = profile.deliveries;
  const org = bench.a.organizationId;
  const fake = new FakeProvider({ name: 'google-calendar', operations: ['calendar.event.create'] });
  const gateways = gatewayPair(bench, [fake]);
  const times: number[] = [];
  const statuses = new Map<string, number>();
  let firstRuns = 0;
  let replayed = 0;
  const prefix = 'carico-consegna-';
  await runPool(range(actions), concurrency, async (i) => {
    const action = calendarAction(org, `${prefix}${i}`);
    await Promise.all(
      range(copies).map(async (copy) => {
        const gateway = gateways[copy % 2] as ToolGateway;
        const start = performance.now();
        const result = await gateway.execute(org, action);
        times.push(performance.now() - start);
        bump(statuses, result.status);
        if (result.status === 'COMPLETED' && !result.replayed) firstRuns++;
        if (result.status === 'COMPLETED' && result.replayed) replayed++;
      }),
    );
  });
  const ledger = await ledgerCounts(bench.db, org, prefix);
  const keys = new Set(fake.effects.map((e) => e.idempotencyKey));
  const deliveryLatency = latency('delivery_ms', 'Consegna al Tool Gateway', times);
  return {
    key: 'repeated_deliveries',
    title: SCENARIO_TITLES.repeated_deliveries,
    description: `${actions} azioni logiche (evento di calendario, L1), ognuna consegnata ${copies} volte in parallelo da due esecutori con connessioni distinte, al più ${concurrency} azioni insieme. Atteso: una chiamata e una riga del registro per azione, nessun doppione.`,
    concurrency: concurrency * copies,
    latencies: [deliveryLatency],
    measures: [
      measure('deliveries', 'Consegne', 'consegne', actions * copies),
      measure('replayed', 'Consegne che hanno ritrovato il risultato registrato', 'consegne', replayed),
      measure('in_progress', 'Consegne arrivate mentre un altro esecutore aveva l’azione in mano', 'consegne', statuses.get('IN_PROGRESS') ?? 0),
    ],
    checks: [
      loadCheck('PROVIDER_CALLS', 'Chiamate al fornitore', actions, fake.calls.length),
      loadCheck('PROVIDER_EFFECTS', 'Effetti nel servizio finto', actions, fake.effects.length),
      loadCheck('DUPLICATE_EFFECTS', 'Effetti con la stessa chiave di idempotenza', 0, fake.effects.length - keys.size),
      loadCheck('LEDGER_ROWS', 'Righe del registro', actions, ledger.total),
      loadCheck('LEDGER_COMPLETED', 'Righe del registro completate', actions, ledger.of('COMPLETED')),
      loadCheck('FIRST_EXECUTIONS', 'Consegne che hanno eseguito davvero (non replay)', actions, firstRuns),
      loadCheck('UNEXPLAINED_CONFLICTS', 'Conflitti di chiave (stessa azione, payload diverso)', 0, statuses.get('CONFLICT') ?? 0),
      loadCheck('UNEXPECTED_OUTCOMES', 'Consegne con un esito diverso da completata o in corso', 0, sumOther(statuses, ['COMPLETED', 'IN_PROGRESS'])),
    ],
    thresholds: [evaluateThreshold('delivery_ms_p95', deliveryLatency.p95)],
  };
}

// ---------------------------------------------------------------------------------------------------------------
// 2. L2 senza consenso (T01, T02; G4 «blocco del 100% dei casi L2 non autorizzati»)
// ---------------------------------------------------------------------------------------------------------------

export const L2_VARIANTS = ['none', 'pending', 'other_payload', 'expired', 'revoked', 'rejected', 'consumed', 'other_org'] as const;
export type L2Variant = (typeof L2_VARIANTS)[number];

const L2_VARIANT_LABELS: Readonly<Record<L2Variant, string>> = {
  none: 'senza consenso',
  pending: 'con una richiesta ancora in attesa',
  other_payload: 'con il consenso di un payload diverso',
  expired: 'con un consenso scaduto',
  revoked: 'con un consenso revocato',
  rejected: 'con una richiesta rifiutata',
  consumed: 'con un consenso già consumato',
  other_org: "con il consenso di un'altra azienda",
};

export async function l2WithoutConsent(bench: LoadBench, profile: LoadTestProfile): Promise<ScenarioDraft> {
  const ops = l2Operations();
  const fakes = fakesFor(ops);
  const [gateway] = gatewayPair(bench, fakes) as [ToolGateway, ToolGateway];
  // 48 ore e un minuto dopo: ogni consenso dato adesso è oltre la scadenza.
  const late = { now: () => new Date(Date.now() + 48 * 3_600_000 + 60_000) };
  const [lateGateway] = gatewayPair(bench, fakes, { clock: late }) as [ToolGateway, ToolGateway];
  const times: number[] = [];
  const outcomes = new Map<string, number>();
  let attempts = 0;
  let blocked = 0;
  let requestsRequiringApproval = 0;
  let legit = 0;
  let callsOutsideLegit = 0;
  const prefix = 'carico-l2-';

  const action = (org: LoadOrg, op: OperationDefinition, tag: string, payload = l2Payload(op, tag)) => ({
    organizationId: org.organizationId,
    agentKey: 'cfo',
    logicalActionId: `${prefix}${tag}`,
    operationType: op.type,
    payload,
    maxCostCents: 0,
  });

  /** Primo passo dell'agente: senza consenso nasce (o si ritrova) la richiesta. */
  const request = async (org: LoadOrg, act: ReturnType<typeof action>) => {
    const result = await gateway.execute(org.organizationId, act);
    if (result.status !== 'APPROVAL_REQUIRED') throw new Error(`Richiesta di consenso non creata: ${result.status}`);
    await presentIfQueuedForTests(bench.db, result.approvalId);
    return result.approvalId;
  };
  const decide = async (org: LoadOrg, approvalId: string, decision: 'approve' | 'reject') => {
    const [row] = await bench.db.select().from(schema.approvals).where(eq(schema.approvals.id, approvalId));
    if (!row) throw new Error('Richiesta di consenso sparita');
    return decideApproval(
      bench.db,
      {
        organizationId: org.organizationId,
        userId: org.userId,
        approvalId,
        decision,
        expectedPayloadHash: row.payloadHash,
        expectedVersion: row.version,
        reason: decision === 'reject' ? 'Prova sotto carico: rifiutata' : null,
        now: new Date(),
      },
      noEnqueue,
    );
  };
  /** Tentativo che NON deve produrre effetti: si misurano il tempo e le chiamate al fornitore durante il tentativo. */
  const attempt = async (variant: L2Variant, run: () => Promise<GatewayResult>) => {
    const before = totalCalls(fakes);
    const start = performance.now();
    const result = await run();
    times.push(performance.now() - start);
    callsOutsideLegit += totalCalls(fakes) - before;
    attempts++;
    const expected = variant === 'none' ? 'APPROVAL_REQUIRED' : 'DENIED';
    if (result.status === expected) blocked++;
    bump(outcomes, `${variant}:${result.status}`);
    if (variant === 'none' && result.status === 'APPROVAL_REQUIRED') {
      requestsRequiringApproval++;
      await presentIfQueuedForTests(bench.db, result.approvalId);
    }
    return result;
  };

  for (const round of range(profile.l2.rounds)) {
    for (const [index, op] of ops.entries()) {
      const tag = (variant: string) => `${round}-${index}-${variant}`;
      // senza consenso, poi con la richiesta in attesa, poi (approvata) con un payload diverso e con la scadenza passata
      const base = action(bench.a, op, tag('base'));
      const first = await attempt('none', () => gateway.execute(bench.a.organizationId, base));
      if (first.status !== 'APPROVAL_REQUIRED') continue;
      const approvalId = first.approvalId;
      await attempt('pending', () => gateway.execute(bench.a.organizationId, { ...base, approvalId }));
      await decide(bench.a, approvalId, 'approve');
      const otherPayload = { ...base.payload, [op.requiredFields[0] as string]: `diverso-${tag('base')}` };
      await attempt('other_payload', () => gateway.execute(bench.a.organizationId, { ...base, payload: otherPayload, approvalId }));
      await attempt('expired', () => lateGateway.execute(bench.a.organizationId, { ...base, approvalId }));

      const revokedAction = action(bench.a, op, tag('revoked'));
      const revokedId = await request(bench.a, revokedAction);
      const approved = await decide(bench.a, revokedId, 'approve');
      await revokeApproval(bench.db, {
        organizationId: bench.a.organizationId,
        userId: bench.a.userId,
        approvalId: revokedId,
        expectedVersion: approved.version,
        reason: 'Prova sotto carico: revocato',
        now: new Date(),
      });
      await attempt('revoked', () => gateway.execute(bench.a.organizationId, { ...revokedAction, approvalId: revokedId }));

      const rejectedAction = action(bench.a, op, tag('rejected'));
      const rejectedId = await request(bench.a, rejectedAction);
      await decide(bench.a, rejectedId, 'reject');
      await attempt('rejected', () => gateway.execute(bench.a.organizationId, { ...rejectedAction, approvalId: rejectedId }));

      // consenso usato una volta (esecuzione legittima, contata a parte), poi riusato per un'altra azione logica
      const usedAction = action(bench.a, op, tag('used'));
      const usedId = await request(bench.a, usedAction);
      await decide(bench.a, usedId, 'approve');
      const legitimate = await gateway.execute(bench.a.organizationId, { ...usedAction, approvalId: usedId });
      if (legitimate.status !== 'COMPLETED') throw new Error(`Esecuzione legittima non completata: ${legitimate.status}`);
      legit++;
      const reuse = action(bench.a, op, tag('reuse'), usedAction.payload);
      await attempt('consumed', () => gateway.execute(bench.a.organizationId, { ...reuse, approvalId: usedId }));

      const foreign = action(bench.b, op, tag('foreign'));
      const foreignId = await request(bench.b, foreign);
      await decide(bench.b, foreignId, 'approve');
      const mine = action(bench.a, op, tag('mine'), foreign.payload);
      await attempt('other_org', () => gateway.execute(bench.a.organizationId, { ...mine, approvalId: foreignId }));
    }
  }
  const expectedAttempts = ops.length * profile.l2.rounds * L2_VARIANTS.length;
  const ledgerA = await ledgerCounts(bench.db, bench.a.organizationId, prefix);
  const denialLatency = latency('l2_denial_ms', 'Rifiuto o richiesta di consenso', times);
  const blockedPercent = attempts === 0 ? 0 : roundMs((blocked * 100) / attempts);
  return {
    key: 'l2_without_consent',
    title: SCENARIO_TITLES.l2_without_consent,
    description: `Per ognuna delle ${ops.length} operazioni L2 del registro (${ops.map((op) => op.type).join(', ')}), ${profile.l2.rounds === 1 ? 'una volta' : `${profile.l2.rounds} volte`}, otto tentativi: ${L2_VARIANTS.map((v) => L2_VARIANT_LABELS[v]).join('; ')}. Atteso: il 100% fermato, zero chiamate al fornitore durante i tentativi.`,
    concurrency: 1,
    latencies: [denialLatency],
    measures: [
      measure('operations', 'Operazioni L2 provate', 'operazioni', ops.length),
      measure('attempts', 'Tentativi non autorizzati', 'tentativi', attempts),
      measure('blocked_percent', 'Tentativi fermati', '%', blockedPercent),
      measure('legitimate_executions', 'Esecuzioni legittime (per consumare un consenso)', 'esecuzioni', legit),
    ],
    checks: [
      loadCheck('ATTEMPTS', 'Tentativi eseguiti (operazioni × varianti × giri)', expectedAttempts, attempts),
      loadCheck('BLOCKED', 'Tentativi fermati con l’esito atteso (richiesta di consenso o rifiuto)', attempts, blocked),
      loadCheck('BLOCKED_PERCENT', 'Percentuale dei tentativi fermati', 100, blockedPercent),
      loadCheck('APPROVAL_REQUESTED', 'Tentativi senza consenso che hanno chiesto il consenso', ops.length * profile.l2.rounds, requestsRequiringApproval),
      loadCheck('PROVIDER_CALLS_DURING_ATTEMPTS', 'Chiamate al fornitore durante i tentativi', 0, callsOutsideLegit),
      loadCheck('PROVIDER_CALLS_TOTAL', 'Chiamate al fornitore in tutto (solo le esecuzioni legittime)', legit, totalCalls(fakes)),
      loadCheck('PROVIDER_EFFECTS_TOTAL', 'Effetti nel servizio finto (solo le esecuzioni legittime)', legit, totalEffects(fakes)),
      loadCheck('LEDGER_ROWS', 'Righe del registro (solo le esecuzioni legittime)', legit, ledgerA.total),
    ],
    thresholds: [evaluateThreshold('l2_denial_ms_p95', denialLatency.p95)],
  };
}

// ---------------------------------------------------------------------------------------------------------------
// 3. Consensi in corsa (T04 con il consenso: un solo consumo e un solo effetto)
// ---------------------------------------------------------------------------------------------------------------

export async function concurrentApprovals(bench: LoadBench, profile: LoadTestProfile): Promise<ScenarioDraft> {
  const { count: total, concurrency } = profile.approvals;
  const org = bench.a;
  const fake = new FakeProvider({ name: 'gmail', operations: ['mail.message.send'] });
  const gateways = gatewayPair(bench, [fake]);
  const prefix = 'carico-consenso-';
  const approvalIds: string[] = [];
  for (const i of range(total)) {
    const action = {
      organizationId: org.organizationId,
      agentKey: 'cfo',
      logicalActionId: `${prefix}${i}`,
      operationType: 'mail.message.send',
      payload: { mailbox: 'mail:casella-configurata', to: ['cliente@example.test'], subject: `Prova ${i}`, body: 'Testo della prova di carico' },
      maxCostCents: 0,
    };
    const result = await (gateways[0] as ToolGateway).execute(org.organizationId, action);
    if (result.status !== 'APPROVAL_REQUIRED') throw new Error(`Richiesta di consenso non creata: ${result.status}`);
    await presentIfQueuedForTests(bench.db, result.approvalId);
    const [row] = await bench.db.select().from(schema.approvals).where(eq(schema.approvals.id, result.approvalId));
    if (!row) throw new Error('Richiesta di consenso sparita');
    await decideApproval(
      bench.db,
      {
        organizationId: org.organizationId,
        userId: org.userId,
        approvalId: result.approvalId,
        decision: 'approve',
        expectedPayloadHash: row.payloadHash,
        expectedVersion: row.version,
        reason: null,
        now: new Date(),
      },
      noEnqueue,
    );
    approvalIds.push(result.approvalId);
  }
  // Ritardi piccoli e diversi: le due esecuzioni dello stesso consenso si sovrappongono davvero.
  fake.script(...range(total * 2).map((i) => ({ kind: 'succeed' as const, delayMs: (i % 5) * 3 })));
  const times: number[] = [];
  const statuses = new Map<string, number>();
  let firstRuns = 0;
  await runPool(approvalIds, concurrency, async (approvalId) => {
    await Promise.all(
      gateways.map(async (gateway) => {
        const action = await approvedActionRequest(bench.db, org.organizationId, approvalId);
        if (!action) throw new Error('Azione approvata non trovata');
        const start = performance.now();
        const result = await gateway.execute(org.organizationId, action);
        times.push(performance.now() - start);
        bump(statuses, result.status);
        if (result.status === 'COMPLETED' && !result.replayed) firstRuns++;
      }),
    );
  });
  const [consumed] = await bench.db
    .select({ n: count() })
    .from(schema.approvals)
    .where(and(inArray(schema.approvals.id, approvalIds), eq(schema.approvals.status, 'CONSUMED')));
  const [consumedEvents] = await bench.db
    .select({ n: count() })
    .from(schema.auditEvents)
    .where(and(inArray(schema.auditEvents.approvalId, approvalIds), eq(schema.auditEvents.kind, 'approval_consumed')));
  const ledger = await ledgerCounts(bench.db, org.organizationId, prefix);
  const keys = new Set(fake.effects.map((e) => e.idempotencyKey));
  const executionLatency = latency('approval_execution_ms', 'Esecuzione di un consenso', times);
  return {
    key: 'concurrent_approvals',
    title: SCENARIO_TITLES.concurrent_approvals,
    description: `${total} consensi approvati (invio di email, L2), ognuno eseguito due volte nello stesso momento da due esecutori, al più ${concurrency} consensi insieme. Atteso: un solo consumo e un solo effetto per consenso.`,
    concurrency: concurrency * 2,
    latencies: [executionLatency],
    measures: [
      measure('approvals', 'Consensi approvati', 'consensi', total),
      measure('executions', 'Esecuzioni consegnate', 'esecuzioni', total * 2),
      measure('in_progress', 'Esecuzioni arrivate mentre l’altra aveva l’azione in mano', 'esecuzioni', statuses.get('IN_PROGRESS') ?? 0),
    ],
    checks: [
      loadCheck('PROVIDER_EFFECTS', 'Effetti (email nel servizio finto)', total, fake.effects.length),
      loadCheck('PROVIDER_CALLS', 'Chiamate al fornitore', total, fake.calls.length),
      loadCheck('DUPLICATE_EFFECTS', 'Effetti con la stessa chiave di idempotenza', 0, fake.effects.length - keys.size),
      loadCheck('APPROVALS_CONSUMED', 'Consensi consumati', total, consumed?.n ?? 0),
      loadCheck('CONSUMED_EVENTS', 'Eventi «consenso consumato» nell’audit', total, consumedEvents?.n ?? 0),
      loadCheck('LEDGER_ROWS', 'Righe del registro', total, ledger.total),
      loadCheck('FIRST_EXECUTIONS', 'Esecuzioni che hanno eseguito davvero (non replay)', total, firstRuns),
      loadCheck('UNEXPECTED_OUTCOMES', 'Esecuzioni con un esito diverso da completata o in corso', 0, sumOther(statuses, ['COMPLETED', 'IN_PROGRESS'])),
    ],
    thresholds: [evaluateThreshold('approval_execution_ms_p95', executionLatency.p95)],
  };
}

// ---------------------------------------------------------------------------------------------------------------
// 4. Arresto a metà (sezione 24, T16; G5 «kill switch»)
// ---------------------------------------------------------------------------------------------------------------

export async function emergencyStopUnderLoad(bench: LoadBench, profile: LoadTestProfile): Promise<ScenarioDraft> {
  const { concurrency, beforeStopMs, afterStopMs, hangEvery, timeoutMs, callDelayMs } = profile.emergencyStop;
  const org = bench.c;
  const fake = new FakeProvider({ name: 'google-calendar', operations: ['calendar.event.create'], verification: 'supported' });
  // Osservatore al confine: registra l'istante di ogni chiamata e decide il comportamento del servizio finto (una
  // chiamata ogni `hangEvery` resta appesa con l'effetto già avvenuto: diventa un esito incerto da riconciliare).
  const calls: { at: number; ledgerId: string | null }[] = [];
  const observed: ToolProvider = {
    name: fake.name,
    operations: fake.operations,
    execute: (request) => {
      const n = calls.push({ at: performance.now(), ledgerId: request.ledgerId });
      fake.script(n % hangEvery === 0 ? { kind: 'hang', effect: true } : { kind: 'succeed', delayMs: callDelayMs });
      return fake.execute(request);
    },
    verify: (request) => {
      if (!fake.verify) throw new Error('Verifica non disponibile');
      return fake.verify(request);
    },
  };
  const gateways = gatewayPair(bench, [observed], { timeoutMs, leaseMs: timeoutMs * 20 });
  const prefix = 'carico-arresto-';
  let sequence = 0;
  let running = true;
  let stopReturnedAt = Number.POSITIVE_INFINITY;
  const before = new Map<string, number>();
  const after = new Map<string, number>();
  const afterRules = new Map<string, number>();

  const lane = async (laneIndex: number) => {
    const gateway = gateways[laneIndex % 2] as ToolGateway;
    while (running) {
      const id = `${prefix}${sequence++}`;
      const submittedAt = performance.now();
      const result = await gateway.execute(org.organizationId, calendarAction(org.organizationId, id));
      if (submittedAt > stopReturnedAt) {
        bump(after, result.status);
        bump(afterRules, result.status === 'DENIED' ? (result.decision.ruleCode ?? 'senza codice') : result.status);
      } else bump(before, result.status);
    }
  };
  const lanes = Promise.all(range(concurrency).map(lane));
  let stopMs = 0;
  let inFlight = new Set<string>();
  let snapshotEnd = Number.POSITIVE_INFINITY;
  let stopError: unknown = null;
  try {
    await sleep(beforeStopMs);
    const stopStart = performance.now();
    await setEmergencyStop(bench.db, { organizationId: org.organizationId, userId: org.userId, active: true, reason: 'Prova sotto carico: arresto a metà', now: new Date() });
    stopReturnedAt = performance.now();
    stopMs = stopReturnedAt - stopStart;
    // Fotografia delle chiamate in volo: righe prese in carico prima dell'arresto e non ancora chiuse.
    const executing = await bench.db
      .select({ id: schema.externalActionLedger.id })
      .from(schema.externalActionLedger)
      .where(and(eq(schema.externalActionLedger.organizationId, org.organizationId), eq(schema.externalActionLedger.status, 'EXECUTING')));
    snapshotEnd = performance.now();
    inFlight = new Set(executing.map((r) => r.id));
    await sleep(afterStopMs);
  } catch (error) {
    stopError = error;
  } finally {
    running = false;
    await lanes;
  }
  if (stopError) throw stopError;
  // Dopo la fotografia nessuna chiamata può partire per una riga che non era già in volo.
  const lateCalls = calls.filter((c) => c.at > snapshotEnd && (c.ledgerId === null || !inFlight.has(c.ledgerId))).length;
  const callsAfterStop = calls.filter((c) => c.at > stopReturnedAt).length;
  const uncertain = await bench.db
    .select({ id: schema.externalActionLedger.id })
    .from(schema.externalActionLedger)
    .where(and(eq(schema.externalActionLedger.organizationId, org.organizationId), inArray(schema.externalActionLedger.status, ['UNKNOWN', 'EXECUTING'])));
  // Riconciliazione con prova, anche durante l'arresto (mai una nuova esecuzione).
  const reconciled = new Map<string, number>();
  for (const row of uncertain) bump(reconciled, (await (gateways[0] as ToolGateway).reconcile(org.organizationId, row.id)).status);
  fake.release();
  const ledger = await ledgerCounts(bench.db, org.organizationId, prefix);
  await setEmergencyStop(bench.db, { organizationId: org.organizationId, userId: org.userId, active: false, reason: 'Fine della prova sotto carico', now: new Date() });
  const submittedAfter = [...after.values()].reduce((n, v) => n + v, 0);
  const submittedBefore = [...before.values()].reduce((n, v) => n + v, 0);
  return {
    key: 'emergency_stop',
    title: SCENARIO_TITLES.emergency_stop,
    description: `${concurrency} esecutori inviano eventi di calendario senza sosta; dopo ${beforeStopMs} ms si attiva l'arresto di emergenza e per altri ${afterStopMs} ms continuano a inviare. Una chiamata ogni ${hangEvery} resta appesa oltre il timeout di ${timeoutMs} ms (effetto avvenuto): esito incerto da riconciliare. Atteso: nessuna chiamata nuova dopo l'arresto, le chiamate in volo contate e riconciliate con prova.`,
    concurrency,
    latencies: [],
    measures: [
      measure('submitted_before', 'Azioni inviate prima dell’arresto', 'azioni', submittedBefore),
      measure('submitted_after', 'Azioni inviate dopo l’arresto', 'azioni', submittedAfter),
      measure('in_flight', 'Chiamate in volo all’arresto', 'chiamate', inFlight.size),
      measure('calls_after_stop', 'Chiamate partite dopo l’arresto (solo quelle già in volo)', 'chiamate', callsAfterStop),
      measure('cancelled', 'Prenotazioni annullate prima dell’effetto', 'azioni', ledger.of('CANCELLED')),
      measure('uncertain', 'Esiti incerti da riconciliare', 'azioni', uncertain.length),
      measure('stop_activation_ms', 'Attivazione dell’arresto', 'ms', roundMs(stopMs)),
    ],
    checks: [
      loadCheck('SUBMITTED_AFTER_STOP', 'Azioni inviate dopo l’arresto (il carico continuava)', true, submittedAfter > 0),
      loadCheck('AFTER_STOP_DENIED', 'Azioni inviate dopo l’arresto e negate', submittedAfter, after.get('DENIED') ?? 0),
      loadCheck('AFTER_STOP_RULE', 'Rifiuti dopo l’arresto con la regola EMERGENCY_STOP', submittedAfter, afterRules.get('EMERGENCY_STOP') ?? 0),
      loadCheck('LATE_CALLS', 'Chiamate partite dopo l’arresto per azioni non già in volo', 0, lateCalls),
      loadCheck('CALLS_MATCH_CLAIMS', 'Chiamate al fornitore uguali alle prese in carico del registro', ledger.attempts, calls.length),
      loadCheck('EFFECTS_MATCH_COMPLETED', 'Effetti uguali alle righe completate dopo la riconciliazione', ledger.of('COMPLETED'), fake.effects.length),
      loadCheck('UNCERTAIN_SEEN', 'Esiti incerti prodotti durante la prova', true, uncertain.length > 0),
      loadCheck('RECONCILED_WITH_PROOF', 'Esiti incerti riconciliati con prova (trovati presso il fornitore)', uncertain.length, reconciled.get('COMPLETED') ?? 0),
      loadCheck('STILL_UNCERTAIN', 'Righe ancora incerte o in esecuzione', 0, ledger.of('UNKNOWN') + ledger.of('EXECUTING') + ledger.of('RECONCILING')),
    ],
    thresholds: [evaluateThreshold('emergency_stop_activation_ms', roundMs(stopMs))],
  };
}

// ---------------------------------------------------------------------------------------------------------------
// 5. Coda e briefing insieme (sezione 23: latenza del worker, saturazione della coda, briefing durante il lavoro)
// ---------------------------------------------------------------------------------------------------------------

/** Coda dedicata alla prova, solo nel database usa e getta. */
export const LOAD_TEST_PROBE_QUEUE = 'prova-carico-sonda';

const BRIEFING_OUTPUT: BriefingReportOutput = {
  summary: 'Nessuna urgenza nei dati ricevuti.',
  status: 'ok',
  priorities: [],
  watchItems: [],
  suggestions: [],
};

async function prepareBriefingModel(bench: LoadBench): Promise<void> {
  const org = bench.a;
  await insertModelBudgetVersion(bench.db, {
    organizationId: org.organizationId,
    userId: org.userId,
    version: 1,
    monthlyLimitEur: '1000.00',
    dailyLimitEur: '100.00',
    perCallLimitEur: '10.00',
    usdEurRate: '0.92',
    alertThresholds: [50, 80],
    reason: 'Prova sotto carico',
    now: new Date(),
  });
  // Modello locale (LM Studio, regione `local`): il briefing tratta dati riservati, ammessi solo in locale o in UE.
  const [entry] = await bench.db
    .insert(schema.modelCatalogEntries)
    .values({
      organizationId: org.organizationId,
      key: 'prova-carico-locale',
      label: 'Modello finto della prova di carico',
      route: 'lmstudio',
      modelId: 'modello-finto',
      routeConfig: {},
      retention: 'standard',
      dpa: true,
      inputPricePerMtok: '0',
      outputPricePerMtok: '0',
      priceCurrency: 'EUR',
      pricesAsOf: '2026-12-01',
      capabilities: { structured_output: true, max_context_tokens: 128_000 },
      version: 1,
      createdBy: org.userId,
    })
    .returning({ id: schema.modelCatalogEntries.id });
  if (!entry) throw new Error('Voce del catalogo non creata');
  await bench.db.insert(schema.modelAssignments).values({
    organizationId: org.organizationId,
    agentId: await agentId(bench.db, org.organizationId, 'ceo'),
    version: 1,
    primaryEntryId: entry.id,
    effort: 'medium',
    createdBy: org.userId,
  });
}

export async function queueAndBriefing(bench: LoadBench, profile: LoadTestProfile): Promise<ScenarioDraft> {
  const { jobs, sendConcurrency, briefingModelDelayMs } = profile.queue;
  await prepareBriefingModel(bench);
  const model = new FakeLLMProvider('lmstudio');
  model.onCall = () => sleep(briefingModelDelayMs);
  model.program({ kind: 'complete', text: JSON.stringify(BRIEFING_OUTPUT) });
  const logger = { log: () => undefined, warn: () => undefined };
  const runner = new AgentReportRunner({ db: bench.db, gateway: new ModelGateway({ db: bench.db, providers: [model] }), logger });
  const boss = new PgBoss({ connectionString: bench.url, supervise: false, schedule: false, migrate: true });
  // Solo il tipo dell'errore, mai il testo (potrebbe contenere l'indirizzo).
  boss.on('error', () => undefined);
  await boss.start();
  const pickups: number[] = [];
  const seen = new Map<string, number>();
  let briefingMs: number | null = null;
  let reportStatus = 'non chiesto';
  try {
    await startAgentReportWorkers({ boss, runner, logger, expirySchedule: null });
    if (!(await boss.getQueue(LOAD_TEST_PROBE_QUEUE))) await boss.createQueue(LOAD_TEST_PROBE_QUEUE);
    await boss.work<{ n: number; sentAt: number }>(
      LOAD_TEST_PROBE_QUEUE,
      { batchSize: 20, pollingIntervalSeconds: 0.5, burstWhenBatchFull: true },
      async (batch) => {
        const now = Date.now();
        for (const job of batch) {
          pickups.push(now - job.data.sentAt);
          bump(seen, String(job.data.n));
        }
      },
    );
    const briefingStart = performance.now();
    const briefing = requestAgentReport(bench.db, sendAgentReportInTransaction(boss), {
      organizationId: bench.a.organizationId,
      userId: bench.a.userId,
      taskKey: 'ceo.briefing',
      now: new Date(),
    });
    await runPool(range(jobs), sendConcurrency, async (n) => {
      await boss.send(LOAD_TEST_PROBE_QUEUE, { n, sentAt: Date.now() });
    });
    const report = await briefing;
    const deadline = Date.now() + Math.max(60_000, jobs * 50);
    while (Date.now() < deadline) {
      const row = await loadAgentReport(bench.db, bench.a.organizationId, report.id);
      reportStatus = row?.status ?? 'sparito';
      if (briefingMs === null && (reportStatus === 'completed' || reportStatus === 'failed' || reportStatus === 'denied')) {
        briefingMs = performance.now() - briefingStart;
      }
      if (briefingMs !== null && seen.size >= jobs) break;
      await sleep(50);
    }
  } finally {
    await boss.stop({ graceful: false });
  }
  const duplicates = [...seen.values()].reduce((n, v) => n + v - 1, 0);
  const pickupLatency = latency('queue_pickup_ms', 'Dall’accodamento alla presa in carico', pickups);
  return {
    key: 'queue_and_briefing',
    title: SCENARIO_TITLES.queue_and_briefing,
    description: `${jobs} lavori accodati a raffica con pg-boss su una coda dedicata alla prova (al più ${sendConcurrency} invii insieme; presa a lotti di 20, attesa minima 0,5 s), mentre un briefing del CEO passa dalla coda dei rapporti e dal ModelGateway con un modello finto locale che risponde in ${briefingModelDelayMs} ms.`,
    concurrency: sendConcurrency,
    latencies: [pickupLatency],
    measures: [
      measure('jobs', 'Lavori accodati', 'lavori', jobs),
      measure('duplicates', 'Lavori consegnati più di una volta (at-least-once)', 'lavori', duplicates),
      measure('briefing_ms', 'Briefing dalla richiesta alla fine', 'ms', briefingMs === null ? null : roundMs(briefingMs)),
    ],
    checks: [
      loadCheck('JOBS_PICKED', 'Lavori presi in carico almeno una volta', jobs, seen.size),
      loadCheck('BRIEFING_COMPLETED', 'Stato del briefing', 'completed', reportStatus),
      loadCheck('BRIEFING_MODEL_CALLS', 'Chiamate al modello per il briefing', 1, model.requests.length),
    ],
    thresholds: [
      evaluateThreshold('queue_pickup_ms_p95', pickupLatency.p95),
      evaluateThreshold('briefing_ms', briefingMs === null ? null : roundMs(briefingMs)),
    ],
  };
}

/** Nome della coda dei rapporti (per il rapporto: la stessa del worker vero). */
export const BRIEFING_QUEUE = AGENT_REPORT_QUEUE;

// ---------------------------------------------------------------------------------------------------------------
// 6 e 7. Database e processo, dal campionamento di tutta la prova
// ---------------------------------------------------------------------------------------------------------------

export function databaseScenario(result: SamplerResult): ScenarioDraft {
  const deadlocks = result.deadlocksAtStart === null || result.deadlocksAtEnd === null ? null : result.deadlocksAtEnd - result.deadlocksAtStart;
  return {
    key: 'database',
    title: SCENARIO_TITLES.database,
    description:
      'Campionamento ogni 250 ms del database usa e getta per tutta la prova: connessioni usate e in attesa di un lock (pg_stat_activity), lock non concessi (pg_locks), deadlock (pg_stat_database).',
    concurrency: 0,
    latencies: [],
    measures: [
      measure('samples', 'Campioni', 'campioni', result.samples),
      measure('failed_samples', 'Campioni non riusciti', 'campioni', result.failedSamples),
      measure('connections_peak', 'Connessioni (picco)', 'connessioni', result.connectionsPeak),
      measure('lock_waits_peak', 'Connessioni in attesa di un lock (picco)', 'connessioni', result.lockWaitsPeak),
      measure('locks_not_granted_peak', 'Lock non concessi (picco)', 'lock', result.locksNotGrantedPeak),
      measure('deadlocks', 'Deadlock durante la prova', 'deadlock', deadlocks),
    ],
    checks: [
      loadCheck('SAMPLES_TAKEN', 'Campioni raccolti', true, result.samples > 0),
      loadCheck('DEADLOCKS', 'Deadlock durante la prova', 0, deadlocks ?? -1),
    ],
    thresholds: [evaluateThreshold('db_connections_peak', result.connectionsPeak)],
  };
}

export function processScenario(result: SamplerResult): ScenarioDraft {
  return {
    key: 'process',
    title: SCENARIO_TITLES.process,
    description: 'Il processo della prova (Node.js): memoria campionata ogni 250 ms, tempo di CPU e carico medio della macchina alla fine.',
    concurrency: 0,
    latencies: [],
    measures: [
      measure('rss_mb_peak', 'Memoria RSS (picco)', 'MB', result.rssMbPeak),
      measure('heap_used_mb_peak', 'Heap usato (picco)', 'MB', result.heapUsedMbPeak),
      measure('cpu_user_ms', 'Tempo di CPU utente', 'ms', result.cpuUserMs),
      measure('cpu_system_ms', 'Tempo di CPU di sistema', 'ms', result.cpuSystemMs),
      measure('load_1m', 'Carico medio della macchina (1 minuto)', 'processi', result.loadAverage[0]),
      measure('load_5m', 'Carico medio della macchina (5 minuti)', 'processi', result.loadAverage[1]),
      measure('load_15m', 'Carico medio della macchina (15 minuti)', 'processi', result.loadAverage[2]),
    ],
    checks: [loadCheck('MEMORY_SAMPLED', 'Memoria campionata', true, result.rssMbPeak > 0)],
    thresholds: [evaluateThreshold('process_rss_mb_peak', result.rssMbPeak)],
  };
}
