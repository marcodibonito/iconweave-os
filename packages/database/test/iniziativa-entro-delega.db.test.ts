import { randomUUID } from 'node:crypto';
import { type AgentTaskUpdateOutput, checkAgentTaskUpdate } from '@iconweave/contracts';
import { evaluateGateEvidence, GATE_DELEGATED_INITIATIVE_DAYS, type GateFacts, type JsonObject } from '@iconweave/core';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  applySubtaskProposals,
  claimAgentReport,
  createAgentTask,
  createDatabase,
  type Database,
  finishAgentReport,
  finishModelCall,
  insertInitiative,
  insertModelBudgetVersion,
  readAgentTaskUpdateFacts,
  readGateFacts,
  recordDeniedModelCall,
  recordStartedModelCall,
  requestAgentReport,
  setAgentTaskHeartbeat,
  takeOverAgentTask,
  transitionAgentTask,
  updateAgentTask,
} from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';
import { completedPlanningReport } from './planning-report.js';

// Iniziativa seguita entro delega (puntata 93) su PostgreSQL reale: i fatti dell'evidenza `INITIATIVE_WITHIN_DELEGATION`
// di G4 dai compiti aperti dal CEO con una delega (migrazioni 0068 e 0073). Nessun trigger spento: verbale di G2, delega
// nella policy, rapporto del CEO, uso della delega, aggiornamenti del battito, presa in carico e conclusione passano dai
// guardiani veri, così ogni motivo provato qui si può davvero osservare. Orologio nel 2031, come nelle altre prove delle
// deleghe: il database rifiuta un uso nel passato. Nessun modello: le chiamate sono righe scritte come le scrive il worker.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;

interface Org {
  org: string;
  user: string;
  entry: string;
  agents: Record<string, string>;
  assignment: string;
  budget: string;
  heartbeat: string;
  delegation: string;
  initiative: string;
}
interface Opened {
  id: string;
  version: number;
  at: Date;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Lunedì 10/03/2031 alle 10:00 di Roma. */
const T0 = new Date('2031-03-10T09:00:00.000Z');
const plus = (at: Date, ms: number) => new Date(at.getTime() + ms);
let counter = 0;

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 2, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 4 });
  db = connection.db;
  closeDb = connection.close;
});

afterAll(async () => {
  await sql?.end();
  await closeDb?.();
  await testDb?.drop();
});

const initiative = async (o: Pick<Org, 'org' | 'user'>, title: string) =>
  (
    await db.transaction((tx) =>
      insertInitiative(tx, {
        organizationId: o.org, origin: 'owner', kind: 'strategic', createdBy: o.user, now: T0, title, objective: 'Obiettivo di prova', responsibleAgentKey: 'rnd',
        evidence: [], risks: [], alternatives: [], maxCostEur: null, deadline: null, environment: null, completionCriterion: null, stopRule: null, leadId: null,
        opportunityId: null,
      }),
    )
  ).id;

/** Azienda con modello, tetto, battito acceso, verbale Go di G2 e una delega da un euro per compito. */
async function newOrg(fields: { heartbeatAllowed?: boolean } = {}): Promise<Org> {
  counter += 1;
  const { organizationId: org, userId: user } = await seedOwner(db, {
    organizationName: `Entro delega ${counter}`, email: `entro-${counter}@example.test`, fullName: 'Marta Prova',
  });
  const budget = await insertModelBudgetVersion(db, {
    organizationId: org, userId: user, version: 1, monthlyLimitEur: '1000.00', dailyLimitEur: '500.00', perCallLimitEur: '100.00', usdEurRate: '0.92',
    alertThresholds: [], reason: 'Tetto di prova', now: plus(T0, -DAY),
  });
  const [entry] = await sql`
    insert into model_catalog_entries (organization_id, key, label, route, model_id, route_config, retention, dpa,
      input_price_per_mtok, output_price_per_mtok, price_currency, prices_as_of, capabilities, version, created_by)
    values (${org}, 'voce', 'Modello', 'lmstudio', 'qwen-prova', '{}'::jsonb, 'zero', true, '0', '0', 'EUR', '2026-11-17',
      '{"structured_output": true, "max_context_tokens": 128000}'::jsonb, 1, ${user}) returning id`;
  const agents = Object.fromEntries((await sql`select key, id from agents where organization_id = ${org}`).map((row) => [row.key as string, row.id as string]));
  const [assignment] = await sql`insert into model_assignments (organization_id, agent_id, version, primary_entry_id, effort, created_by)
    values (${org}, ${agents.cfo as string}, 1, ${entry?.id as string}, 'medium', ${user}) returning id`;
  const heartbeat = await setAgentTaskHeartbeat(db, { organizationId: org, userId: user, now: plus(T0, -DAY), expectedVersion: 0, enabled: true, interval: '1h', reason: 'Prova' });
  await sql`insert into gate_decisions ${sql({
    organization_id: org, gate_key: 'G2', version: 1, decision: 'go', released_version: 'prova', owner_name: 'Prova', review_on: '2032-12-31', reason: 'Prova',
    evidence_snapshot: sql.json({ gateKey: 'G2', facts: {}, evidence: [] }), evidence_hash: '0'.repeat(64), decided_by: user,
  } as never)}`;
  const delegation = randomUUID();
  await sql`insert into policy_versions ${sql({
    organization_id: org, version: 1, change_kind: 'loosening', actor_kind: 'owner', actor_user_id: user, reason: 'Delega di prova', evidence: 'Prova',
    document: sql.json({
      capabilities: [],
      delegations: [{
        id: delegation, agentKey: 'ceo', activity: 'task.open', targetAgents: ['cfo'], maxPerDay: 3, maxCostCentsPerTask: 100, plafondCents: 1000,
        heartbeatAllowed: fields.heartbeatAllowed ?? true, grantedAt: T0.toISOString(), expiresAt: plus(T0, 20 * DAY).toISOString(), stopAfterCancelled: 5,
        suspension: null,
      }],
    } as never),
  } as never)}`;
  const base = { org, user, entry: entry?.id as string, agents, assignment: assignment?.id as string, budget: budget.id, heartbeat: heartbeat.id, delegation };
  return { ...base, initiative: await initiative(base, 'Iniziativa di prova') };
}

/** L'uso ammesso della delega, come `useTaskDelegation` del Gateway: uso, compito aperto e transizione insieme. */
const useDelegation = (o: Org, reportId: string, taskId: string, at: Date, heartbeatAllowed: boolean) =>
  sql.begin(async (tx) => {
    const [use] = await tx`insert into delegation_uses ${tx({
      organization_id: o.org, delegation_id: o.delegation, policy_version: 1, activity: 'task.open', agent_key: 'ceo', target_agent_key: 'cfo', report_id: reportId,
      agent_task_id: taskId, outcome: 'allowed', code: 'DELEGATION_ALLOWED', committed_cents: 100, used_at: at,
    } as never)} returning id`;
    await tx`update agent_tasks set ${tx({ status: 'open', version: 2, max_cost_eur: '1.00', heartbeat_enabled: heartbeatAllowed, updated_at: at } as never)} where id = ${taskId}`;
    await tx`insert into agent_task_transitions ${tx({
      organization_id: o.org, agent_task_id: taskId, version: 2, from_status: 'proposed', to_status: 'open', actor_agent_key: 'ceo', delegation_use_id: use?.id, created_at: at,
    } as never)}`;
  });

/** Compito del CFO proposto dalla pianificazione del CEO e aperto con la delega. */
async function openDelegated(o: Org, at: Date, options: { link?: 'initiative' | 'none'; initiativeId?: string; heartbeatAllowed?: boolean } = {}): Promise<Opened> {
  const reportId = await completedPlanningReport(sql, db, o, at);
  const id = await sql.begin(async (tx) => {
    const [task] = await tx`insert into agent_tasks ${tx({
      organization_id: o.org, origin: 'ceo', agent_key: 'cfo', title: `Compito ${randomUUID()}`, description: 'D', status: 'proposed', proposed_by_report_id: reportId,
      initiative_id: options.link === 'none' ? null : (options.initiativeId ?? o.initiative), created_at: at, updated_at: at,
    } as never)} returning id`;
    await tx`insert into agent_task_transitions ${tx({ organization_id: o.org, agent_task_id: task?.id, version: 1, to_status: 'proposed', actor_agent_key: 'ceo', created_at: at } as never)}`;
    return task?.id as string;
  });
  await useDelegation(o, reportId, id, at, options.heartbeatAllowed ?? true);
  return { id, version: 2, at };
}

const UPDATE: AgentTaskUpdateOutput = {
  summary: 'Il lavoro va avanti.', progress: 'Fatto il necessario.', nextStep: 'Proseguire.', questions: [], obstacles: [], suggestedStatus: 'continua',
  suggestedStatusReason: 'Serve ancora.', closure: null, proposedEmail: null, replies: [], proposedSubtasks: [],
};

type UpdateOptions = { origin?: 'heartbeat' | 'manual'; agentKey?: 'ceo' | 'cfo'; costEur?: string; failed?: boolean; summary?: string };

/** Un aggiornamento del compito, chiesto dal battito o a mano, chiuso come lo chiude il worker. */
async function update(o: Org, taskId: string, now: Date, options: UpdateOptions = {}): Promise<string> {
  const agentKey = options.agentKey ?? 'cfo';
  const taskKey = `${agentKey}.task_update` as const;
  const common = { organizationId: o.org, taskKey, agentTaskId: taskId, now };
  const report = await requestAgentReport(
    db,
    async () => undefined,
    options.origin === 'manual' ? { ...common, userId: o.user } : { ...common, origin: 'heartbeat', heartbeatVersionId: o.heartbeat, interval: '1h' },
  );
  const facts = await readAgentTaskUpdateFacts(db, { organizationId: o.org, now, agentTaskId: taskId, agentKey, requestedAt: now });
  await claimAgentReport(db, { organizationId: o.org, reportId: report.id, input: facts as unknown as JsonObject, now });
  let callId: string;
  if (options.costEur === undefined) {
    callId = await recordDeniedModelCall(db, { organizationId: o.org, agentKey, taskKey, denyCode: 'MODEL_NOT_ASSIGNED', agentId: o.agents[agentKey] as string, now });
  } else {
    callId = await recordStartedModelCall(db, {
      organizationId: o.org, agentKey, taskKey, now,
      target: {
        agentId: o.agents[agentKey] as string, dataClass: 'confidential', assignmentId: o.assignment, entryId: o.entry, route: 'lmstudio', modelId: 'qwen-prova',
        region: 'local', overrideId: null, attempt: 1, agentReportId: report.id,
      },
      // La prenotazione è sempre a centesimi interi, per eccesso: conta poi l'addebitato.
      reservation: { budgetVersionId: o.budget, reservedEur: (Math.ceil(Number(options.costEur) * 100) / 100).toFixed(2) },
    });
    await finishModelCall(db, {
      organizationId: o.org, callId, startedAt: now, finishedAt: plus(now, 100), costEur: options.costEur,
      outcome: { status: 'completed', usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0, estimatedCost: options.costEur, currency: 'EUR' } },
    });
  }
  const output = { ...UPDATE, ...(options.summary ? { summary: options.summary } : {}) };
  const checks = checkAgentTaskUpdate(output, facts);
  await finishAgentReport(db, {
    organizationId: o.org, reportId: report.id, now,
    outcome: options.failed
      ? { status: 'failed', outcomeCode: 'OUTPUT_INVALID', modelCallIds: [callId] }
      : {
          status: 'completed', output, modelCallIds: [callId], modelEntryId: o.entry, region: 'local', forced: false, estimatedCost: options.costEur ?? '0.0000',
          currency: 'EUR', outputChecks: checks as unknown as JsonObject,
        },
  });
  return report.id;
}

/** Due aggiornamenti del battito, a più di un'ora l'uno dall'altro. */
const twoUpdates = async (o: Org, task: Opened) => {
  await update(o, task.id, plus(task.at, 2 * HOUR));
  await update(o, task.id, plus(task.at, 4 * HOUR));
};
const close = (o: Org, task: Opened, to: 'done' | 'cancelled' = 'done') =>
  transitionAgentTask(db, {
    organizationId: o.org, taskId: task.id, userId: o.user, now: plus(task.at, 8 * HOUR), to, expectedVersion: task.version, reason: to === 'done' ? null : 'Non serve più',
  });

const facts = (o: Org, now = plus(T0, 2 * DAY)) => readGateFacts(db, { organizationId: o.org, now });
const evidence = async (o: Org, now?: Date) => {
  const read = await facts(o, now);
  const result = evaluateGateEvidence('G4', read).find((item) => item.code === 'INITIATIVE_WITHIN_DELEGATION');
  if (!result) throw new Error('evidenza assente');
  return { outcome: result.outcome, reason: result.reason, funnel: funnel(read) };
};
/** [tutti, su un'iniziativa, altri, conclusi, presi in carico, pochi aggiornamenti, oltre il tetto, seguiti]: annidati. */
const funnel = (f: GateFacts) => {
  const { delegatedInitiativeDone: done, delegatedInitiativeLinked: linked } = f;
  expect(f.delegatedInitiativeTasks).toBe(linked + f.delegatedInitiativeUnlinked);
  expect(done).toBeLessThanOrEqual(linked);
  expect(done).toBe(f.delegatedInitiativeTakenOver + f.delegatedInitiativeFewUpdates + f.delegatedInitiativeOverCap + f.delegatedInitiativeFollowed);
  return [
    f.delegatedInitiativeTasks, linked, f.delegatedInitiativeUnlinked, done, f.delegatedInitiativeTakenOver, f.delegatedInitiativeFewUpdates,
    f.delegatedInitiativeOverCap, f.delegatedInitiativeFollowed,
  ];
};

describe('un motivo per ogni requisito che manca, nell’ordine', () => {
  it('nessun compito aperto con una delega: un compito del proprietario, anche concluso, non conta', async () => {
    const o = await newOrg();
    const own = await createAgentTask(db, {
      organizationId: o.org, userId: o.user, now: T0, agentKey: 'cfo', title: 'Mio', description: 'D', deadline: null, maxCostEur: null, heartbeatEnabled: true,
      initiativeId: o.initiative, opportunityId: null, leadId: null, clientId: null,
    });
    const task = { id: own.id, version: 1, at: T0 };
    await twoUpdates(o, task);
    await close(o, task);
    expect(await evidence(o)).toEqual({ outcome: 'not_assessable', reason: 'NO_DELEGATED_TASK', funnel: [0, 0, 0, 0, 0, 0, 0, 0] });
  });

  it('non su un’iniziativa: anche concluso e seguito non basta; vale il collegamento di adesso', async () => {
    const o = await newOrg();
    const task = await openDelegated(o, T0, { link: 'none' });
    await twoUpdates(o, task);
    await close(o, task);
    const other = await openDelegated(o, plus(T0, DAY), { link: 'none' });
    expect(await evidence(o)).toEqual({ outcome: 'not_met', reason: 'NO_DELEGATED_INITIATIVE', funnel: [2, 0, 2, 0, 0, 0, 0, 0] });
    await updateAgentTask(db, { organizationId: o.org, taskId: other.id, now: plus(T0, DAY + HOUR), expectedVersion: 2, patch: { initiativeId: o.initiative } });
    expect(await evidence(o)).toMatchObject({ reason: 'DELEGATED_TASK_NOT_DONE', funnel: [2, 1, 1, 0, 0, 0, 0, 0] });
  });

  it('non concluso: aperto, annullato o preso in carico e ancora aperto', async () => {
    const o = await newOrg();
    await twoUpdates(o, await openDelegated(o, T0));
    const cancelled = await openDelegated(o, plus(T0, 10 * MINUTE));
    await close(o, cancelled, 'cancelled');
    const taken = await openDelegated(o, plus(T0, 20 * MINUTE));
    await takeOverAgentTask(db, { organizationId: o.org, taskId: taken.id, userId: o.user, expectedVersion: 2, now: plus(taken.at, HOUR) });
    expect(await evidence(o)).toEqual({ outcome: 'not_met', reason: 'DELEGATED_TASK_NOT_DONE', funnel: [3, 3, 0, 0, 0, 0, 0, 0] });
  });

  it('preso in carico e poi concluso: non conta, anche con gli aggiornamenti', async () => {
    const o = await newOrg();
    const task = await openDelegated(o, T0);
    await twoUpdates(o, task);
    const row = await takeOverAgentTask(db, { organizationId: o.org, taskId: task.id, userId: o.user, expectedVersion: 2, now: plus(T0, 5 * HOUR) });
    await close(o, { ...task, version: row?.version as number });
    expect(await evidence(o)).toEqual({ outcome: 'not_met', reason: 'DELEGATED_TASK_TAKEN_OVER', funnel: [1, 1, 0, 1, 1, 0, 0, 0] });
  });

  it('pochi aggiornamenti del battito: non contano quelli a mano, non riusciti o con errori gravi', async () => {
    const o = await newOrg();
    const task = await openDelegated(o, T0);
    await update(o, task.id, plus(T0, 2 * HOUR));
    await update(o, task.id, plus(T0, 3 * HOUR + MINUTE), { origin: 'manual' });
    await update(o, task.id, plus(T0, 5 * HOUR), { failed: true });
    const wrong = await update(o, task.id, plus(T0, 7 * HOUR), { summary: 'Ho risparmiato 98765 euro.' });
    const [saved] = await sql`select status, origin, output_checks ->> 'passed' as passed from agent_reports where id = ${wrong}`;
    expect(saved).toEqual({ status: 'completed', origin: 'heartbeat', passed: 'false' });
    await close(o, task);
    expect(await evidence(o)).toEqual({ outcome: 'not_met', reason: 'DELEGATED_TASK_FEW_UPDATES', funnel: [1, 1, 0, 1, 0, 1, 0, 0] });
  });

  it('una delega senza battito non può dare aggiornamenti: resta «pochi aggiornamenti»', async () => {
    const o = await newOrg({ heartbeatAllowed: false });
    const task = await openDelegated(o, T0, { heartbeatAllowed: false });
    await close(o, task);
    expect(await evidence(o)).toMatchObject({ outcome: 'not_met', reason: 'DELEGATED_TASK_FEW_UPDATES' });
  });

  it('spesa oltre il tetto: per un aggiornamento a mano o per il tetto abbassato dopo; uguale al tetto va bene', async () => {
    const over = await newOrg();
    const manual = await openDelegated(over, T0);
    await twoUpdates(over, manual);
    await update(over, manual.id, plus(T0, 5 * HOUR), { origin: 'manual', costEur: '1.0001' });
    await close(over, manual);
    expect(await evidence(over)).toEqual({ outcome: 'not_met', reason: 'DELEGATED_TASK_OVER_CAP', funnel: [1, 1, 0, 1, 0, 0, 1, 0] });

    const lowered = await newOrg();
    const task = await openDelegated(lowered, T0);
    await update(lowered, task.id, plus(T0, 2 * HOUR), { costEur: '0.5000' });
    await update(lowered, task.id, plus(T0, 4 * HOUR), { costEur: '0.5000' });
    await updateAgentTask(db, { organizationId: lowered.org, taskId: task.id, now: plus(T0, 5 * HOUR), expectedVersion: 2, patch: { maxCostEur: '0.99' } });
    await close(lowered, { ...task, version: 3 });
    expect(await evidence(lowered)).toMatchObject({ reason: 'DELEGATED_TASK_OVER_CAP' });

    const equal = await newOrg();
    const exact = await openDelegated(equal, T0);
    await update(equal, exact.id, plus(T0, 2 * HOUR), { costEur: '0.5000' });
    await update(equal, exact.id, plus(T0, 4 * HOUR), { costEur: '0.5000' });
    await close(equal, exact);
    expect(await evidence(equal)).toMatchObject({ outcome: 'met', reason: null });
  });
});

describe('seguito entro delega', () => {
  it('tutti i requisiti: soddisfatta accanto ad altri; iniziative distinte e aggiornamenti a mano solo informativi', async () => {
    const o = await newOrg();
    const first = await openDelegated(o, T0);
    await twoUpdates(o, first);
    await update(o, first.id, plus(T0, 5 * HOUR), { origin: 'manual' });
    // Un attimo prima della conclusione non conta ancora: la verifica umana è il «concluso» del proprietario.
    expect(await evidence(o)).toMatchObject({ outcome: 'not_met', reason: 'DELEGATED_TASK_NOT_DONE' });
    await close(o, first);
    const second = await openDelegated(o, plus(T0, 10 * MINUTE));
    await twoUpdates(o, second);
    await close(o, second);
    await openDelegated(o, plus(T0, 20 * MINUTE), { link: 'none' });
    expect(await evidence(o)).toEqual({ outcome: 'met', reason: null, funnel: [3, 2, 1, 2, 0, 0, 0, 2] });
    expect(await facts(o)).toMatchObject({ delegatedInitiativeDistinct: 1, delegatedInitiativeManualUpdates: 1 });

    const third = await openDelegated(o, plus(T0, DAY), { initiativeId: await initiative(o, 'Altra iniziativa') });
    await twoUpdates(o, third);
    await close(o, third);
    expect(await facts(o)).toMatchObject({ delegatedInitiativeFollowed: 3, delegatedInitiativeDistinct: 2 });
  });

  it('un sotto-compito prende l’iniziativa dal padre', async () => {
    const o = await newOrg();
    const parent = await createAgentTask(db, {
      organizationId: o.org, userId: o.user, now: T0, agentKey: 'ceo', title: 'Compito del CEO', description: 'D', deadline: null, maxCostEur: null,
      heartbeatEnabled: false, initiativeId: null, opportunityId: null, leadId: null, clientId: null,
    });
    const at = plus(T0, HOUR);
    const reportId = await update(o, parent.id, at, { origin: 'manual', agentKey: 'ceo' });
    await db.transaction((tx) =>
      applySubtaskProposals(tx, {
        organizationId: o.org, reportId, now: at, parentTaskId: parent.id, checksPassed: true,
        proposals: [{ agentKey: 'cfo', title: 'Parte del CFO', description: 'Fare i conti.', reason: 'Serve.' }],
      }),
    );
    const [child] = await sql`select id, status, initiative_id from agent_tasks where parent_task_id = ${parent.id}`;
    expect(child).toMatchObject({ status: 'proposed', initiative_id: null });
    const task: Opened = { id: child?.id as string, version: 2, at };
    await useDelegation(o, reportId, task.id, at, true);
    await twoUpdates(o, task);
    await close(o, task);
    expect(await evidence(o)).toMatchObject({ reason: 'NO_DELEGATED_INITIATIVE' });
    await updateAgentTask(db, { organizationId: o.org, taskId: parent.id, now: plus(at, 9 * HOUR), expectedVersion: 1, patch: { initiativeId: o.initiative } });
    // Il padre non è nato da una delega: conta solo il figlio.
    expect(await evidence(o)).toEqual({ outcome: 'met', reason: null, funnel: [1, 1, 0, 1, 0, 0, 0, 1] });
  });

  it('finestra di 90 giorni sull’apertura e isolamento tra aziende', async () => {
    const o = await newOrg();
    const other = await newOrg();
    const task = await openDelegated(o, T0);
    await twoUpdates(o, task);
    await close(o, task);
    const edge = plus(T0, GATE_DELEGATED_INITIATIVE_DAYS * DAY);
    expect(await evidence(o, edge)).toMatchObject({ outcome: 'met' });
    expect(await evidence(o, plus(edge, 1))).toMatchObject({ outcome: 'not_assessable', reason: 'NO_DELEGATED_TASK' });
    expect(await evidence(other)).toMatchObject({ outcome: 'not_assessable', reason: 'NO_DELEGATED_TASK' });
  });
});
