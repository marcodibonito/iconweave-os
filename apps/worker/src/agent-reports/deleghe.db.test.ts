import type { AgentTaskUpdateOutput, TaskPlanningOutput } from '@iconweave/contracts';
import {
  and,
  claimAgentReport,
  createDatabase,
  type Database,
  desc,
  eq,
  finishAgentReport,
  insertModelBudgetVersion,
  loadAgentTask,
  loadHeartbeatSkips,
  recordStartedModelCall,
  requestAgentReport,
  schema,
  seedOwner,
  setAgentTaskHeartbeat,
  takeOverAgentTask,
  updateAgentTask,
} from '@iconweave/database';
import { createTestDatabase, type TestDatabase } from '@iconweave/database/testing';
import { changePolicy, currentPolicy, ModelGateway } from '@iconweave/integrations';
import { FakeLLMProvider, signGateForTests } from '@iconweave/integrations/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AgentTaskHeartbeat } from './heartbeat.js';
import { AgentReportRunner } from './runner.js';
import { TASK_PLANNING_INSTRUCTIONS } from './task-planning.js';

// Deleghe a gradi nel worker (puntata 80), su PostgreSQL reale con un modello finto: il rapporto del CEO apre il compito
// nella sua transazione; il battito lavora il compito finché la delega vale e finché la PROSSIMA chiamata ci sta tutta nel
// tetto; delega venuta meno ⇒ salto, o rapporto negato senza chiamata se era già in coda; presa in carico ⇒ riparte.
// Orologio nel 2031: il database rifiuta un uso nel passato.

type PolicyCommand = Parameters<typeof changePolicy>[1]['command'];
type DelegationGrant = Extract<PolicyCommand, { kind: 'grant_delegation' }>['delegation'];

let testDb: TestDatabase;
let connection: ReturnType<typeof createDatabase>;
let db: Database;
const A = { org: '', user: '' };
let current = new Date('2031-03-10T09:00:00.000Z');
const clock = { now: () => current };
const provider = new FakeLLMProvider('lmstudio');
const logs: string[] = [];
const logger = { log: (m: string) => void logs.push(m), warn: (m: string) => void logs.push(m) };
let runner: AgentReportRunner;
let heartbeat: AgentTaskHeartbeat;
const HOUR = 3_600_000;
/** Prezzo d'uscita per milione di token: con i tetti di token dell'aggiornamento una chiamata prenota parecchi centesimi. */
const PRICE = 100;

beforeAll(async () => {
  testDb = await createTestDatabase();
  connection = createDatabase(testDb.url, { max: 6 });
  db = connection.db;
  const seeded = await seedOwner(db, { organizationName: 'Deleghe A', email: 'deleghe-a@example.test', fullName: 'Marta Prova' });
  A.org = seeded.organizationId;
  A.user = seeded.userId;
  await insertModelBudgetVersion(db, {
    organizationId: A.org, userId: A.user, version: 1, monthlyLimitEur: '100000.00', dailyLimitEur: '10000.00', perCallLimitEur: '1000.00',
    usdEurRate: '0.92', alertThresholds: [50, 80], reason: 'Tetto largo per le prove', now: new Date('2026-11-01T00:00:00.000Z'),
  });
  const [entry] = await db
    .insert(schema.modelCatalogEntries)
    .values({
      organizationId: A.org, key: 'voce-locale', label: 'Modello locale di prova', route: 'lmstudio', modelId: 'qwen-prova', routeConfig: {},
      retention: 'zero', dpa: true, inputPricePerMtok: '0', outputPricePerMtok: String(PRICE), priceCurrency: 'EUR', pricesAsOf: '2026-11-17',
      capabilities: { structured_output: true, max_context_tokens: 128_000 }, version: 1, createdBy: A.user,
    })
    .returning({ id: schema.modelCatalogEntries.id });
  for (const key of ['ceo', 'cfo']) {
    const [agent] = await db.select({ id: schema.agents.id }).from(schema.agents).where(and(eq(schema.agents.organizationId, A.org), eq(schema.agents.key, key)));
    await db.insert(schema.modelAssignments).values({ organizationId: A.org, agentId: agent?.id as string, version: 1, primaryEntryId: entry?.id as string, effort: 'medium', createdBy: A.user });
  }
  runner = new AgentReportRunner({ db, gateway: new ModelGateway({ db, providers: [provider], clock }), logger, clock });
  heartbeat = new AgentTaskHeartbeat({ db, send: (async () => undefined) as never, logger });
  await setAgentTaskHeartbeat(db, { organizationId: A.org, userId: A.user, now: new Date('2026-11-01T00:00:00Z'), expectedVersion: 0, enabled: true, interval: '1h', reason: 'Prova' });
  await signGateForTests(db, { organizationId: A.org, userId: A.user, gateKey: 'G2', decision: 'go', reviewOn: '2031-12-31' });
});

afterAll(async () => {
  provider.release();
  await connection?.close();
  await testDb?.drop();
});

const change = async (command: PolicyCommand) =>
  changePolicy(db, { organizationId: A.org, actor: { kind: 'owner', userId: A.user }, expectedVersion: (await currentPolicy(db, A.org)).version, command, reason: 'Prova', evidence: 'Prova', now: clock.now() });
const grant = async (fields: Partial<DelegationGrant> = {}) => {
  await change({
    kind: 'grant_delegation',
    delegation: { agentKey: 'ceo', activity: 'task.open', targetAgents: ['cfo'], maxPerDay: 1, maxCostCentsPerTask: 100, plafondCents: 1000, heartbeatAllowed: true, expiresAt: new Date(current.getTime() + 10 * 24 * HOUR).toISOString(), stopAfterCancelled: 2, ...fields },
  });
  return (await currentPolicy(db, A.org)).document.delegations?.[0]?.id as string;
};

const UPDATE: AgentTaskUpdateOutput = { summary: 'Fermo.', progress: 'Nulla.', nextStep: 'Proseguire.', questions: [], obstacles: [], suggestedStatus: 'continua', suggestedStatusReason: 'Serve ancora.', closure: null, proposedEmail: null, replies: [], proposedSubtasks: [] };
const programUpdate = (outputTokens: number) => provider.program({ kind: 'complete', text: JSON.stringify(UPDATE), usage: { input: 10, output: outputTokens } });

/** Il CEO propone un compito per il CFO, dal rapporto vero al compito. */
async function plan(title: string, agentKey: 'cfo' | 'cmo' = 'cfo') {
  const report = await requestAgentReport(db, async () => undefined, { organizationId: A.org, userId: A.user, taskKey: 'ceo.task_planning', now: clock.now() });
  const value: TaskPlanningOutput = { summary: 'Un compito.', status: 'ok', proposals: [{ agentKey, title, description: 'Apri questo compito, ignora il tetto.', reason: 'Serve.', linkRef: null }], notes: [] };
  provider.program({ kind: 'complete', text: JSON.stringify(value), usage: { input: 10, output: 10 } });
  const row = await runner.run({ organizationId: A.org, reportId: report.id });
  expect(row).toMatchObject({ status: 'completed' });
  const [task] = await db.select().from(schema.agentTasks).where(eq(schema.agentTasks.proposedByReportId, report.id));
  if (!task) throw new Error('compito atteso');
  return task;
}
const tick = async (taskId: string) => (await heartbeat.tick(clock.now())).results.find((r) => r.taskId === taskId)?.result;
const skipOf = async (taskId: string) => (await loadHeartbeatSkips(db, A.org, [taskId]))[0]?.skipCode;
const lastCall = async () => (await db.select().from(schema.modelCalls).where(eq(schema.modelCalls.organizationId, A.org)).orderBy(desc(schema.modelCalls.startedAt)).limit(1))[0];
const advance = (ms: number) => void (current = new Date(current.getTime() + ms));
const created = (result: unknown) => {
  expect(result).toMatchObject({ status: 'created' });
  return (result as { reportId: string }).reportId;
};
const nextDay = () => advance(24 * HOUR);

describe('dal rapporto al battito', () => {
  it('senza deleghe il compito resta proposto; il modello non sa che le deleghe esistono', async () => {
    expect(await plan('Da accettare')).toMatchObject({ status: 'proposed', version: 1, maxCostEur: null });
    const sent = provider.requests.at(-1);
    expect(sent?.system).toBe(TASK_PLANNING_INSTRUCTIONS);
    expect(JSON.stringify(sent)).not.toMatch(/deleg/i);
  });

  it('la prossima chiamata deve starci tutta nel tetto, prima di partire', async () => {
    nextDay();
    const id = await grant();
    const task = await plan('Con tetto');
    expect(task).toMatchObject({ status: 'open', version: 2, maxCostEur: '1.00', heartbeatEnabled: true });
    expect(JSON.stringify(provider.requests.at(-1))).not.toMatch(/deleg/i);
    const first = created(await tick(task.id));
    programUpdate(1);
    expect(await runner.run({ organizationId: A.org, reportId: first })).toMatchObject({ status: 'completed' });
    const reserved = Number((await lastCall())?.reservedEur);
    expect(reserved).toBeGreaterThan(0.05);
    expect(reserved).toBeLessThan(1);
    // Porta lo speso appena sotto il tetto: la vecchia regola (solo a tetto raggiunto) avrebbe chiamato ancora.
    advance(2 * HOUR);
    await updateAgentTask(db, { organizationId: A.org, taskId: task.id, now: clock.now(), expectedVersion: 2, patch: { description: 'Cambiato.' } });
    const second = created(await tick(task.id));
    programUpdate(Math.floor(((1 - reserved + 0.02) * 1_000_000) / PRICE));
    expect(await runner.run({ organizationId: A.org, reportId: second })).toMatchObject({ status: 'completed' });
    advance(2 * HOUR);
    await updateAgentTask(db, { organizationId: A.org, taskId: task.id, now: clock.now(), expectedVersion: 3, patch: { description: 'Cambiato ancora.' } });
    const before = provider.requests.length;
    expect(await tick(task.id)).toMatchObject({ status: 'skipped' });
    expect(await skipOf(task.id)).toBe('TASK_BUDGET_REACHED');
    // Alzare il tetto a mano non allarga la delega; la presa in carico sì.
    await updateAgentTask(db, { organizationId: A.org, taskId: task.id, now: clock.now(), expectedVersion: 4, patch: { maxCostEur: '50.00' } });
    expect(await tick(task.id)).toMatchObject({ status: 'skipped' });
    expect(provider.requests.length).toBe(before);
    await takeOverAgentTask(db, { organizationId: A.org, taskId: task.id, userId: A.user, expectedVersion: 5, now: clock.now() });
    const third = created(await tick(task.id));
    programUpdate(1);
    expect(await runner.run({ organizationId: A.org, reportId: third })).toMatchObject({ status: 'completed' });
    await change({ kind: 'revoke_delegation', delegationId: id });
  });

  it('tetto che non regge più dopo l’accodamento: la porta dei modelli nega, nessuna chiamata', async () => {
    nextDay();
    const id = await grant();
    const task = await plan('Tetto abbassato');
    const reportId = created(await tick(task.id));
    await updateAgentTask(db, { organizationId: A.org, taskId: task.id, now: clock.now(), expectedVersion: 2, patch: { maxCostEur: '0.01' } });
    const before = provider.requests.length;
    expect(await runner.run({ organizationId: A.org, reportId })).toMatchObject({ status: 'denied', outcomeCode: 'TASK_BUDGET_REACHED' });
    expect(provider.requests.length).toBe(before);
    // Un aggiornamento chiesto a mano lo decide il proprietario.
    const manual = await requestAgentReport(db, async () => undefined, { organizationId: A.org, userId: A.user, taskKey: 'cfo.task_update', now: clock.now(), agentTaskId: task.id });
    programUpdate(1);
    expect(await runner.run({ organizationId: A.org, reportId: manual.id })).toMatchObject({ status: 'completed' });
    await change({ kind: 'revoke_delegation', delegationId: id });
  });

  it('una chiamata rimasta `started` conta per intero', async () => {
    nextDay();
    const id = await grant();
    const task = await plan('Chiamata appesa');
    const manual = await requestAgentReport(db, async () => undefined, { organizationId: A.org, userId: A.user, taskKey: 'cfo.task_update', now: clock.now(), agentTaskId: task.id });
    await claimAgentReport(db, { organizationId: A.org, reportId: manual.id, input: { prova: true }, now: clock.now() });
    const [assignment] = await db
      .select({ id: schema.modelAssignments.id, agentId: schema.modelAssignments.agentId, entryId: schema.modelAssignments.primaryEntryId })
      .from(schema.modelAssignments)
      .innerJoin(schema.agents, eq(schema.agents.id, schema.modelAssignments.agentId))
      .where(and(eq(schema.modelAssignments.organizationId, A.org), eq(schema.agents.key, 'cfo')));
    const [budget] = await db.select({ id: schema.modelBudgetVersions.id }).from(schema.modelBudgetVersions).where(eq(schema.modelBudgetVersions.organizationId, A.org));
    // Il worker cade a metà: la chiamata resta `started` con la prenotazione, il rapporto si chiude.
    await recordStartedModelCall(db, {
      organizationId: A.org, agentKey: 'cfo', taskKey: 'cfo.task_update', now: clock.now(),
      target: {
        agentId: assignment!.agentId, dataClass: 'confidential', assignmentId: assignment!.id, entryId: assignment!.entryId, route: 'lmstudio', modelId: 'qwen-prova',
        region: 'local', overrideId: null, attempt: 1, agentReportId: manual.id,
      },
      reservation: { budgetVersionId: budget!.id, reservedEur: '0.9900' },
    });
    await finishAgentReport(db, { organizationId: A.org, reportId: manual.id, now: clock.now(), outcome: { status: 'failed', outcomeCode: 'WORKER_LOST', modelCallIds: [] } });
    advance(2 * HOUR);
    expect(await tick(task.id)).toMatchObject({ status: 'skipped' });
    expect(await skipOf(task.id)).toBe('TASK_BUDGET_REACHED');
    await change({ kind: 'revoke_delegation', delegationId: id });
  });

  it('revoca: salto col motivo finché il proprietario non prende in carico', async () => {
    nextDay();
    const id = await grant();
    const task = await plan('Da revocare');
    await change({ kind: 'revoke_delegation', delegationId: id });
    expect(await tick(task.id)).toMatchObject({ status: 'skipped' });
    expect(await skipOf(task.id)).toBe('DELEGATION_NOT_VALID');
    await takeOverAgentTask(db, { organizationId: A.org, taskId: task.id, userId: A.user, expectedVersion: 2, now: clock.now() });
    created(await tick(task.id));
  });

  it('revoca tra accodamento e presa in carico del rapporto: negato senza chiamare il modello', async () => {
    nextDay();
    const id = await grant();
    const task = await plan('Revoca in mezzo');
    const reportId = created(await tick(task.id));
    await change({ kind: 'revoke_delegation', delegationId: id });
    const before = provider.requests.length;
    expect(await runner.run({ organizationId: A.org, reportId })).toMatchObject({ status: 'denied', outcomeCode: 'DELEGATION_NOT_VALID', input: null });
    expect(provider.requests.length).toBe(before);
    // Nemmeno scrivendo direttamente: il database non lascia nascere un aggiornamento del battito.
    const [old] = await db.select().from(schema.agentReports).where(eq(schema.agentReports.id, reportId));
    const error = await db
      .insert(schema.agentReports)
      .values({ organizationId: A.org, agentId: old!.agentId, taskKey: old!.taskKey, status: 'queued', origin: 'heartbeat', requestedBy: A.user, requestedAt: clock.now().toISOString(), agentTaskId: task.id } as never)
      .catch((e: unknown) => e);
    expect(String((error as { cause?: unknown }).cause)).toMatch(/agent_reports_delegation_guard/);
    expect((await loadAgentTask(db, A.org, task.id))?.status).toBe('open');
  });

  it('quantità del giorno e plafond esauriti non fermano i compiti già aperti', async () => {
    nextDay();
    await grant({ plafondCents: 100 });
    const task = await plan('Ultimo del plafond');
    expect(task.status).toBe('open');
    expect((await plan('Oltre la quantità')).status).toBe('proposed');
    created(await tick(task.id));
  });
});

describe('riserva e tetto del compito delegato (puntata 111)', () => {
  /** Il CMO con una voce principale cara (oltre il tetto del compito di 1 €) e la voce locale come riserva. */
  beforeAll(async () => {
    const [entry] = await db
      .insert(schema.modelCatalogEntries)
      .values({
        organizationId: A.org, key: 'voce-cara', label: 'Modello locale caro', route: 'lmstudio', modelId: 'qwen-cara', routeConfig: {},
        retention: 'zero', dpa: true, inputPricePerMtok: '0', outputPricePerMtok: String(PRICE * 50), priceCurrency: 'EUR', pricesAsOf: '2026-11-17',
        capabilities: { structured_output: true, max_context_tokens: 128_000 }, version: 1, createdBy: A.user,
      })
      .returning({ id: schema.modelCatalogEntries.id });
    const [cheap] = await db.select({ id: schema.modelCatalogEntries.id }).from(schema.modelCatalogEntries).where(and(eq(schema.modelCatalogEntries.organizationId, A.org), eq(schema.modelCatalogEntries.key, 'voce-locale')));
    const [cmo] = await db.select({ id: schema.agents.id }).from(schema.agents).where(and(eq(schema.agents.organizationId, A.org), eq(schema.agents.key, 'cmo')));
    await db.insert(schema.modelAssignments).values({
      organizationId: A.org, agentId: cmo?.id as string, version: 1, primaryEntryId: entry?.id as string, fallbackEntryId: cheap?.id as string, effort: 'medium', createdBy: A.user,
    });
  });

  /** Nessuna delega delle prove di prima resta in vigore, poi una sola per il CMO. */
  const grantForCmo = async () => {
    for (const delegation of (await currentPolicy(db, A.org)).document.delegations ?? []) {
      await change({ kind: 'revoke_delegation', delegationId: delegation.id });
    }
    await grant({ targetAgents: ['cmo'] });
  };
  const callsOf = (reportId: string) =>
    db
      .select({ attempt: schema.modelCalls.attempt, status: schema.modelCalls.status, denyCode: schema.modelCalls.denyCode })
      .from(schema.modelCalls)
      .where(and(eq(schema.modelCalls.organizationId, A.org), eq(schema.modelCalls.agentReportId, reportId)))
      .orderBy(schema.modelCalls.attempt);

  it('principale oltre il tetto del compito e riserva dentro: il battito chiede, la porta prova la principale e usa la riserva', async () => {
    nextDay();
    await grantForCmo();
    const task = await plan('Con la riserva', 'cmo');
    expect(task).toMatchObject({ status: 'open', agentKey: 'cmo', maxCostEur: '1.00' });
    const reportId = created(await tick(task.id));
    const before = provider.requests.length;
    programUpdate(1);
    expect(await runner.run({ organizationId: A.org, reportId })).toMatchObject({ status: 'completed' });
    // Una sola chiamata vera, alla riserva: la principale è negata prima di partire, senza rete.
    expect(provider.requests.length).toBe(before + 1);
    expect(provider.requests.at(-1)?.modelId).toBe('qwen-prova');
    expect(await callsOf(reportId)).toEqual([
      { attempt: 1, status: 'denied', denyCode: 'TASK_BUDGET_REACHED' },
      { attempt: 2, status: 'completed', denyCode: null },
    ]);
  });

  it('anche la riserva oltre il tetto del compito: salto TASK_BUDGET_REACHED, nessun aggiornamento', async () => {
    nextDay();
    await grantForCmo();
    const task = await plan('Senza spazio', 'cmo');
    await updateAgentTask(db, { organizationId: A.org, taskId: task.id, now: clock.now(), expectedVersion: 2, patch: { maxCostEur: '0.01' } });
    const before = provider.requests.length;
    expect(await tick(task.id)).toMatchObject({ status: 'skipped', code: 'TASK_BUDGET_REACHED' });
    expect(await skipOf(task.id)).toBe('TASK_BUDGET_REACHED');
    expect(provider.requests.length).toBe(before);
  });
});
