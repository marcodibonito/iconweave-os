import { type AgentTaskUpdateOutput, checkAgentTaskUpdate } from '@iconweave/contracts';
import { formatEurAmount, HEARTBEAT_SKIP_CODES, HEARTBEAT_STOPPED_CODES, payloadHash, reportSpendingCostEur } from '@iconweave/core';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addAgentTaskNote,
  agentUpdateSpending,
  budgetLimitsFromRow,
  createAgentTask,
  createDatabase,
  type Database,
  finishModelCall,
  insertAgentBudgetVersion,
  insertModelBudgetVersion,
  latestModelBudget,
  loadNotificationSettings,
  readAgentTaskNotices,
  readAgentTaskUpdateFacts,
  readOpenAgentTaskQuestions,
  recordStartedModelCall,
  requestAgentReport,
  runAgentTaskHeartbeatTick,
  setAgentTaskHeartbeat,
  transitionAgentTask,
  writeHeartbeatSkip,
} from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Avvisi dei compiti degli agenti (migrazione 0075, puntata 92) su PostgreSQL reale: che cosa aspetta il proprietario
// (proposte, chiusure, domande, battito fermo) letto dalle regole di core, il guardiano e i vincoli degli avvisi,
// l'isolamento tra aziende.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;

interface Org {
  org: string;
  user: string;
  agents: Record<string, string>;
  budget: string;
  entry: string;
}

const T0 = new Date('2026-12-12T09:00:00.000Z');
const MIN = 60_000;
const HOUR = 60 * MIN;
const at = (ms: number) => new Date(T0.getTime() + ms);
const noSend = async () => undefined;
let counter = 0;

const OUTPUT: AgentTaskUpdateOutput = {
  summary: 'Il compito è in corso.',
  progress: 'Risulta descritto il problema.',
  nextStep: 'Misurare le durate delle prove.',
  questions: ['Quali prove contano di più?'],
  obstacles: [],
  suggestedStatus: 'continua',
  suggestedStatusReason: 'Il lavoro va avanti.',
  closure: null,
  proposedEmail: null,
  replies: [],
  proposedSubtasks: [],
};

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

async function newOrg(name: string): Promise<Org> {
  counter += 1;
  const seeded = await seedOwner(db, { organizationName: `Avvisi ${name} ${counter}`, email: `avvisi-${counter}@example.test`, fullName: `Utente ${name}` });
  const o = seeded.organizationId;
  const agents: Record<string, string> = {};
  for (const row of await sql`select key, id from agents where organization_id = ${o}`) agents[row.key as string] = row.id as string;
  const budget = await insertModelBudgetVersion(db, {
    organizationId: o,
    userId: seeded.userId,
    version: 1,
    monthlyLimitEur: '100.00',
    dailyLimitEur: '50.00',
    perCallLimitEur: '10.00',
    usdEurRate: '0.92',
    alertThresholds: [],
    reason: 'Tetto di prova',
    now: new Date(T0.getTime() - 30 * 24 * HOUR),
  });
  const [entry] = await sql`
    insert into model_catalog_entries (organization_id, key, label, route, model_id, route_config, retention, dpa,
      input_price_per_mtok, output_price_per_mtok, price_currency, prices_as_of, capabilities, version, created_by)
    values (${o}, 'voce', 'Modello', 'anthropic_bedrock', 'eu.anthropic.claude-opus-5-5', '{"awsRegion": "eu-west-1"}'::jsonb,
      'standard', true, '5', '25', 'USD', '2026-11-17', '{"structured_output": true, "max_context_tokens": 1000000}'::jsonb, 1, ${seeded.userId})
    returning id`;
  for (const key of ['cto', 'cmo']) {
    await sql`insert into model_assignments (organization_id, agent_id, version, primary_entry_id, effort, created_by)
      values (${o}, ${agents[key] as string}, 1, ${entry?.id as string}, 'medium', ${seeded.userId})`;
  }
  return { org: o, user: seeded.userId, agents, budget: budget.id, entry: entry?.id as string };
}

let A: Org;
let B: Org;

function task(t: Org, fields: Partial<Parameters<typeof createAgentTask>[1]> = {}) {
  return createAgentTask(db, {
    organizationId: t.org,
    userId: t.user,
    now: T0,
    agentKey: 'cto',
    title: 'Ridurre i tempi delle prove',
    description: 'Le prove sul database durano troppo.',
    deadline: null,
    maxCostEur: null,
    heartbeatEnabled: false,
    initiativeId: null,
    opportunityId: null,
    leadId: null,
    clientId: null,
    mayProposeEmail: false,
    ...fields,
  });
}

/** Chiede un aggiornamento all'istante `requestedAt` (a mano). */
async function request(t: Org, taskId: string, requestedAt: Date, agentKey = 'cto'): Promise<string> {
  const report = await requestAgentReport(db, noSend, { organizationId: t.org, taskKey: `${agentKey}.task_update`, now: requestedAt, userId: t.user, agentTaskId: taskId });
  return report.id;
}

/**
 * Prende in carico e completa un aggiornamento con i dati letti come fa il worker (solo i messaggi scritti prima della
 * richiesta) e la risposta indicata; restituisce i dati inviati e i controlli.
 */
async function complete(t: Org, reportId: string, finishedAt: Date, output: AgentTaskUpdateOutput = OUTPUT, agentKey = 'cto') {
  const [row] = await sql`select agent_task_id, requested_at from agent_reports where id = ${reportId}`;
  const facts = await readAgentTaskUpdateFacts(db, {
    organizationId: t.org,
    now: finishedAt,
    agentTaskId: row?.agent_task_id as string,
    agentKey: agentKey as 'cto',
    requestedAt: new Date(row?.requested_at as string),
  });
  const startedAt = new Date(finishedAt.getTime() - 1000);
  await sql`update agent_reports set ${sql({
    status: 'running',
    started_at: startedAt,
    lease_until: new Date(finishedAt.getTime() + HOUR),
    input: sql.json(facts as never),
    input_hash: payloadHash(facts as never),
  } as never)} where id = ${reportId}`;
  const [assignment] = await sql`select id from model_assignments where organization_id = ${t.org} and agent_id = ${t.agents[agentKey] as string}`;
  const callId = await recordStartedModelCall(db, {
    organizationId: t.org,
    agentKey,
    taskKey: `${agentKey}.task_update`,
    target: {
      agentId: t.agents[agentKey] as string,
      dataClass: 'confidential',
      assignmentId: assignment?.id as string,
      entryId: t.entry,
      route: 'anthropic_bedrock',
      modelId: 'eu.anthropic.claude-opus-5-5',
      region: 'eu',
      overrideId: null,
      attempt: 1,
    },
    now: startedAt,
    reservation: { budgetVersionId: t.budget, reservedEur: '0.0100' },
  });
  await finishModelCall(db, {
    organizationId: t.org,
    callId,
    startedAt,
    finishedAt,
    outcome: { status: 'completed', usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0, estimatedCost: '0.0100', currency: 'USD' } },
    costEur: '0.0100',
  });
  const checks = checkAgentTaskUpdate(output, facts);
  await sql`update agent_reports set ${sql({
    status: 'completed',
    finished_at: finishedAt,
    lease_until: null,
    output: sql.json(output as never),
    output_checks: sql.json(checks as never),
    model_call_ids: [callId],
    model_entry_id: t.entry,
    region: 'eu',
    forced: false,
    estimated_cost: '0.0100',
    currency: 'USD',
  } as never)} where id = ${reportId}`;
  return { facts, checks };
}

const note = (t: Org, taskId: string, body: string, when: Date, fields: { replyToReportId?: string | null; expectsAnswer?: boolean } = {}) =>
  addAgentTaskNote(db, { organizationId: t.org, taskId, userId: t.user, body, now: when, ...fields });

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 2, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 8 });
  db = connection.db;
  closeDb = connection.close;
  A = await newOrg('A');
  B = await newOrg('B');
});

afterAll(async () => {
  await sql?.end();
  await closeDb?.();
  await testDb?.drop();
});

const CLOSING: AgentTaskUpdateOutput = {
  ...OUTPUT,
  suggestedStatus: 'da_chiudere',
  suggestedStatusReason: 'Risulta concluso.',
  closure: { results: [{ text: 'Le prove lente risultano descritte.', refs: ['U1'] }], leftOpen: [] },
};
const QUIET: AgentTaskUpdateOutput = { ...OUTPUT, questions: [] };

/** Aggiornamento chiesto al minuto `minute` e completato trenta secondi dopo. */
async function update(t: Org, taskId: string, minute: number, output: AgentTaskUpdateOutput = OUTPUT) {
  const reportId = await request(t, taskId, at(minute * MIN));
  const { checks } = await complete(t, reportId, at(minute * MIN + 30_000), output);
  return { reportId, checks };
}
const openOf = async (t: Org, taskId: string) => (await readOpenAgentTaskQuestions(db, t.org, { taskIds: [taskId] }))[0] ?? null;

/** Compito proposto dal CEO: la riga come la lascia la pianificazione (i guardiani della nascita hanno le loro prove). */
async function proposedTask(t: Org, status = 'proposed'): Promise<string> {
  return sql.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    const [row] = await tx`insert into agent_tasks (organization_id, origin, agent_key, title, description, status, proposed_by_report_id)
      values (${t.org}, 'ceo', 'cto', 'Titolo <b>ostile</b>', 'Descrizione', ${status}, gen_random_uuid()) returning id`;
    return row?.id as string;
  });
}

describe('domande senza risposta', () => {
  it('il giro comincia dalla prima domanda e finisce col messaggio del proprietario', async () => {
    const row = await task(A);
    await update(A, row.id, 1, QUIET);
    expect(await openOf(A, row.id)).toBeNull();
    const first = await update(A, row.id, 2);
    expect(await openOf(A, row.id)).toMatchObject({ taskId: row.id, roundReportId: first.reportId, latestReportId: first.reportId });
    const second = await update(A, row.id, 3);
    expect(await openOf(A, row.id)).toMatchObject({ taskId: row.id, roundReportId: first.reportId, latestReportId: second.reportId });
    await note(A, row.id, 'Contano le prove del database.', at(4 * MIN));
    expect(await openOf(A, row.id)).toBeNull();
    const third = await update(A, row.id, 5);
    expect(await openOf(A, row.id)).toMatchObject({ taskId: row.id, roundReportId: third.reportId, latestReportId: third.reportId });
    // Un aggiornamento senza domande le chiude; l'altra azienda non vede nulla.
    expect(await readOpenAgentTaskQuestions(db, B.org, { taskIds: [row.id] })).toEqual([]);
    await update(A, row.id, 6, QUIET);
    expect(await openOf(A, row.id)).toBeNull();
    expect(await readOpenAgentTaskQuestions(db, A.org, { taskIds: [] })).toEqual([]);
  });

  it('un aggiornamento con errori gravi non conta; un compito concluso o con una chiusura in attesa nemmeno', async () => {
    const wrong = await task(A);
    const { checks } = await update(A, wrong.id, 1, { ...OUTPUT, progress: 'Ho approvato la spesa di 987654 euro.' });
    expect(checks.passed).toBe(false);
    expect(await openOf(A, wrong.id)).toBeNull();

    const done = await task(A);
    await update(A, done.id, 1);
    await transitionAgentTask(db, { organizationId: A.org, taskId: done.id, userId: A.user, now: at(2 * MIN), to: 'cancelled', expectedVersion: 1, reason: 'Non serve più' });
    expect(await openOf(A, done.id)).toBeNull();

    const closing = await task(A);
    await update(A, closing.id, 1);
    const { reportId } = await update(A, closing.id, 2, CLOSING);
    expect(await openOf(A, closing.id)).toBeNull();
    const notices = await readAgentTaskNotices(db, { organizationId: A.org, now: at(3 * MIN) });
    expect(notices.closureReportIds).toContain(reportId);
  });
});

describe('che cosa aspetta il proprietario', () => {
  it('proposte solo finché sono `proposed`; niente dell’altra azienda', async () => {
    const t = await newOrg('Proposte');
    const waiting = await proposedTask(t);
    await proposedTask(t, 'open'); // aperto da una delega o già accettato
    await proposedTask(t, 'rejected');
    expect(await readAgentTaskNotices(db, { organizationId: t.org, now: T0 })).toEqual({
      proposedTaskIds: [waiting], closureReportIds: [], questionReportIds: [], stoppedHeartbeats: [],
    });
    expect((await readAgentTaskNotices(db, { organizationId: B.org, now: T0 })).proposedTaskIds).toEqual([]);
  });

  it('battito fermo: dopo un’ora intera, solo per i motivi del proprietario, solo finché è davvero fermo', async () => {
    const t = await newOrg('Battito');
    await setAgentTaskHeartbeat(db, { organizationId: t.org, userId: t.user, now: T0, expectedVersion: 0, enabled: true, interval: '30m', reason: 'Prova' });
    // Il CFO non ha un modello assegnato.
    const row = await task(t, { heartbeatEnabled: true, agentKey: 'cfo' });
    const tick = (ms: number) => runAgentTaskHeartbeatTick(db, noSend, { now: at(ms) });
    const stopped = async (ms: number) => (await readAgentTaskNotices(db, { organizationId: t.org, now: at(ms) })).stoppedHeartbeats;
    await tick(MIN);
    const [skip] = await sql`select id, skip_code, since from agent_task_heartbeat_skips where agent_task_id = ${row.id}`;
    expect(skip).toMatchObject({ skip_code: 'MODEL_NOT_ASSIGNED', since: at(MIN) });
    expect(await stopped(61 * MIN - 1)).toEqual([]);
    expect(await stopped(61 * MIN)).toEqual([{ skipId: skip?.id, since: at(MIN) }]);
    // Lo stesso motivo non sposta «da quando»; altri motivi contano solo se sono nell'elenco.
    await tick(90 * MIN);
    expect(await stopped(91 * MIN)).toEqual([{ skipId: skip?.id, since: at(MIN) }]);
    for (const code of ['EMERGENCY_STOP', 'BUDGET_EXHAUSTED', 'AGENT_BUDGET_REACHED', 'UPDATE_PENDING', 'CLOSURE_PENDING', 'NOTHING_NEW', null]) {
      await sql`update agent_task_heartbeat_skips set skip_code = ${code} where id = ${skip?.id as string}`;
      expect(await stopped(92 * MIN), String(code)).toEqual([]);
    }
    for (const code of HEARTBEAT_STOPPED_CODES) {
      await sql`update agent_task_heartbeat_skips set skip_code = ${code} where id = ${skip?.id as string}`;
      // `UPDATES_FAILING` vale solo finché gli errori di fila ci sono davvero: qui non ce n'è nessuno (puntata 96).
      expect(await stopped(92 * MIN), code).toHaveLength(code === 'UPDATES_FAILING' ? 0 : 1);
    }
    // Un aggiornamento chiesto a mano: il battito non è più dovuto, la riga vecchia non dice nulla.
    await sql`insert into model_assignments (organization_id, agent_id, version, primary_entry_id, effort, created_by)
      values (${t.org}, ${t.agents.cfo as string}, 1, ${t.entry}, 'medium', ${t.user})`;
    await request(t, row.id, at(93 * MIN), 'cfo');
    expect(await stopped(94 * MIN)).toEqual([]);
  });

  it('battito spento, o riacceso da meno di un’ora ⇒ nessun fermo', async () => {
    const t = await newOrg('Riacceso');
    const set = (version: number, ms: number, enabled: boolean) =>
      setAgentTaskHeartbeat(db, { organizationId: t.org, userId: t.user, now: at(ms), expectedVersion: version, enabled, interval: enabled ? '30m' : null, reason: 'Prova' });
    await set(0, 0, true);
    await task(t, { heartbeatEnabled: true, agentKey: 'cfo' });
    await runAgentTaskHeartbeatTick(db, noSend, { now: at(MIN) });
    const stopped = async (ms: number) => (await readAgentTaskNotices(db, { organizationId: t.org, now: at(ms) })).stoppedHeartbeats.length;
    expect(await stopped(2 * HOUR)).toBe(1);
    await set(1, 2 * HOUR, false);
    expect(await stopped(3 * HOUR)).toBe(0);
    await set(2, 24 * HOUR, true);
    expect(await stopped(24 * HOUR + 59 * MIN)).toBe(0);
    expect(await stopped(25 * HOUR)).toBe(1);
  });
});

describe('battito fermo per la spesa (puntata 94)', () => {
  type Caps = { monthly: string; daily: string; perCall: string };
  const WIDE: Caps = { monthly: '100.00', daily: '50.00', perCall: '10.00' };

  /** Azienda con il battito acceso ogni 30 minuti, un compito del CTO e il costo massimo esatto di un suo aggiornamento. */
  async function setup(name: string) {
    const t = await newOrg(name);
    await setAgentTaskHeartbeat(db, { organizationId: t.org, userId: t.user, now: T0, expectedVersion: 0, enabled: true, interval: '30m', reason: 'Prova' });
    const row = await task(t, { heartbeatEnabled: true });
    const budget = await latestModelBudget(db, t.org);
    const max = await agentUpdateSpending(db, { organizationId: t.org, agentKey: 'cto', limits: budget ? budgetLimitsFromRow(budget) : null, now: T0 });
    const cost = max?.state === 'checked' ? reportSpendingCostEur(max.spending) : null;
    if (cost === null) throw new Error('Costo massimo non calcolato');
    /** Costo massimo più `cents` centesimi, in euro. */
    const price = (cents = 0) => formatEurAmount(cost + BigInt(cents) * 100n).slice(0, -2);
    let version = 1;
    const caps = async (fields: Partial<Caps>) => {
      version += 1;
      const values = { ...WIDE, ...fields };
      const next = await insertModelBudgetVersion(db, {
        organizationId: t.org, userId: t.user, version, monthlyLimitEur: values.monthly, dailyLimitEur: values.daily, perCallLimitEur: values.perCall,
        usdEurRate: '0.92', alertThresholds: [], reason: 'Prova', now: T0,
      });
      t.budget = next.id;
    };
    let agentVersion = 0;
    const agentCap = async (monthlyLimitEur: string | null) => {
      agentVersion += 1;
      await insertAgentBudgetVersion(db, { organizationId: t.org, agentKey: 'cto', userId: t.user, version: agentVersion, monthlyLimitEur, reason: 'Prova', now: T0 });
    };
    /** Chiamata del CTO ancora aperta, con un centesimo prenotato. */
    const spend = async (now: Date) => {
      const [assignment] = await sql`select id from model_assignments where organization_id = ${t.org} and agent_id = ${t.agents.cto as string} order by version desc limit 1`;
      await recordStartedModelCall(db, {
        organizationId: t.org, agentKey: 'cto', taskKey: 'cto.task_update', now, reservation: { budgetVersionId: t.budget, reservedEur: '0.0100' },
        target: {
          agentId: t.agents.cto as string, dataClass: 'confidential', assignmentId: assignment?.id as string, entryId: t.entry, route: 'anthropic_bedrock',
          modelId: 'eu.anthropic.claude-opus-5-5', region: 'eu', overrideId: null, attempt: 1,
        },
      });
    };
    const tick = async (now: Date) => {
      const { results } = await runAgentTaskHeartbeatTick(db, noSend, { now, onError: (_, error) => { throw error; } });
      return results.find((item) => item.organizationId === t.org)?.result;
    };
    const stopped = async (now: Date) => (await readAgentTaskNotices(db, { organizationId: t.org, now })).stoppedHeartbeats;
    return { t, row, price, caps, agentCap, spend, tick, stopped };
  }
  type Bench = Awaited<ReturnType<typeof setup>>;

  /** Voce su ChatGPT (nessun limite alla risposta) con un prezzo d'uscita: costo massimo non calcolabile. */
  async function unboundedModel({ t }: Bench) {
    const [entry] = await sql`
      insert into model_catalog_entries (organization_id, key, label, route, model_id, route_config, retention, dpa,
        input_price_per_mtok, output_price_per_mtok, price_currency, prices_as_of, capabilities, version, created_by)
      values (${t.org}, 'piano', 'Piano', 'openai_chatgpt', 'gpt-prova', '{}'::jsonb, 'standard', false, '1', '10', 'USD', '2026-11-17',
        '{"structured_output": true, "max_context_tokens": 1000000}'::jsonb, 1, ${t.user}) returning id`;
    await sql`insert into model_assignments (organization_id, agent_id, version, primary_entry_id, effort, created_by)
      values (${t.org}, ${t.agents.cto as string}, 2, ${entry?.id as string}, 'medium', ${t.user})`;
  }

  it.each([
    ['CALL_BUDGET_EXCEEDED', (b: Bench) => b.caps({ perCall: b.price(-1) })],
    ['COST_NOT_COMPUTABLE', unboundedModel],
    ['AGENT_BUDGET_TOO_LOW', (b: Bench) => b.agentCap(b.price(-1))],
  ] as const)('%s dal giro vero: avvisa dopo 60 minuti, anche il mese dopo, e il guardiano ammette l’avviso', async (code, arrange) => {
    const b = await setup(code);
    await arrange(b);
    expect(await b.tick(at(MIN))).toEqual({ status: 'skipped', code, changed: true });
    const [skip] = await sql`select id from agent_task_heartbeat_skips where agent_task_id = ${b.row.id}`;
    const id = skip?.id as string;
    expect(await b.stopped(at(61 * MIN - 1))).toEqual([]);
    expect(await b.stopped(at(61 * MIN))).toEqual([{ skipId: id, since: at(MIN) }]);
    await sql`insert into notifications ${sql({
      organization_id: b.t.org, kind: 'task_heartbeat_stopped', key: `task-heartbeat:${id}:${at(MIN).getTime()}`, subject_id: id, status: 'pending', matured_at: at(61 * MIN), due_at: at(61 * MIN),
    })}`;
    const [saved] = await sql`select kind from notifications where organization_id = ${b.t.org}`;
    expect(saved).toEqual({ kind: 'task_heartbeat_stopped' });
    // Aspettare non basta: il mese dopo è ancora lo stesso motivo e lo stesso episodio.
    expect(await b.tick(at(31 * 24 * HOUR))).toEqual({ status: 'skipped', code, changed: false });
  });

  it.each([
    ['tetto per chiamata', (b: Bench) => b.caps({ perCall: b.price() })],
    ['tetto dell’agente', (b: Bench) => b.agentCap(b.price())],
  ] as const)('%s uguale al costo massimo: l’aggiornamento parte', async (_, arrange) => {
    const b = await setup('Confine');
    await arrange(b);
    expect((await b.tick(at(MIN)))?.status).toBe('created');
  });

  it.each([
    ['giorno', 'BUDGET_EXHAUSTED', (b: Bench) => b.caps({ daily: b.price(), perCall: b.price() }), at(24 * HOUR)],
    ['mese', 'BUDGET_EXHAUSTED', (b: Bench) => b.caps({ monthly: b.price(), daily: b.price(), perCall: b.price() }), at(31 * 24 * HOUR)],
    ['tetto dell’agente consumato', 'AGENT_BUDGET_REACHED', (b: Bench) => b.agentCap(b.price()), at(31 * 24 * HOUR)],
  ] as const)('%s: %s, nessun avviso, e riparte da solo', async (_, code, arrange, restart) => {
    const b = await setup(`Silenzio ${code}`);
    await arrange(b);
    await b.spend(T0);
    expect(await b.tick(at(MIN))).toEqual({ status: 'skipped', code, changed: true });
    expect(await b.stopped(at(3 * HOUR))).toEqual([]);
    expect((await b.tick(restart))?.status).toBe('created');
  });

  it('tetto dell’agente a zero: scelta del proprietario, nessun avviso nemmeno il mese dopo', async () => {
    const b = await setup('Zero');
    await b.agentCap('0');
    expect(await b.tick(at(MIN))).toEqual({ status: 'skipped', code: 'AGENT_BUDGET_REACHED', changed: true });
    expect(await b.tick(at(31 * 24 * HOUR))).toEqual({ status: 'skipped', code: 'AGENT_BUDGET_REACHED', changed: false });
    expect(await b.stopped(at(32 * 24 * HOUR))).toEqual([]);
  });

  it('una riga BUDGET_EXHAUSTED di prima prende il motivo giusto al giro dopo, e l’ora riparte da lì', async () => {
    const b = await setup('Vecchia');
    await b.caps({ perCall: b.price(-1) });
    const heartbeat = (await sql`select id from agent_task_heartbeat_versions where organization_id = ${b.t.org}`)[0]?.id as string;
    await writeHeartbeatSkip(db, { organizationId: b.t.org, taskId: b.row.id, code: 'BUDGET_EXHAUSTED', heartbeatVersionId: heartbeat, now: at(MIN) });
    expect(await b.stopped(at(5 * HOUR))).toEqual([]);
    expect(await b.tick(at(5 * HOUR))).toEqual({ status: 'skipped', code: 'CALL_BUDGET_EXCEEDED', changed: true });
    const rows = await sql`select skip_code, since from agent_task_heartbeat_skips where agent_task_id = ${b.row.id}`;
    expect([...rows]).toEqual([{ skip_code: 'CALL_BUDGET_EXCEEDED', since: at(5 * HOUR) }]);
    expect(await b.stopped(at(6 * HOUR - 1))).toEqual([]);
    expect(await b.stopped(at(6 * HOUR))).toHaveLength(1);
  });

  it('il database impone mese ≥ giorno ≥ chiamata: una chiamata entro il suo tetto sta sempre in un giorno intero', async () => {
    const b = await setup('Ordine');
    expect(await rejection(b.caps({ daily: '9.99', perCall: '10.00' }))).toMatch(/model_budget_versions_limits_ck/);
    const c = await setup('Ordine bis');
    expect(await rejection(c.caps({ monthly: '49.99' }))).toMatch(/model_budget_versions_limits_ck/);
  });
});

describe('regole degli avvisi nel database', () => {
  const notice = (t: Org, kind: string, subject: string, key: string) => ({ organization_id: t.org, kind, key, subject_id: subject, status: 'pending', matured_at: T0, due_at: T0 });
  const insert = (row: ReturnType<typeof notice>) => sql`insert into notifications ${sql(row)}`;

  it('gruppo acceso per difetto', async () => {
    const [column] = await sql`select column_default, is_nullable from information_schema.columns
      where table_name = 'notification_settings' and column_name = 'agent_tasks_enabled'`;
    expect(column).toMatchObject({ column_default: 'true', is_nullable: 'NO' });
    expect((await loadNotificationSettings(db, A.org)).settings.enabled.agent_tasks).toBe(true);
  });

  it('il soggetto esiste nella stessa azienda ed è del tipo giusto; chiave esatta e unica', async () => {
    const t = await newOrg('Guardiano');
    const proposal = await proposedTask(t);
    const plain = await task(t);
    const asked = (await update(t, plain.id, 1)).reportId;
    const quiet = (await update(t, plain.id, 2, QUIET)).reportId;
    const closing = (await update(t, plain.id, 3, { ...CLOSING, questions: [] })).reportId;
    const running = await request(t, plain.id, at(4 * MIN));
    const guard = /notifications_agent_task_guard/;

    for (const [kind, prefix, good, bad] of [
      ['task_proposal_pending', 'task-proposal', proposal, [plain.id, asked]],
      ['task_closure_pending', 'task-closure', closing, [asked, quiet, running, plain.id]],
      ['task_questions_open', 'task-questions', asked, [quiet, closing, running, plain.id]],
    ] as const) {
      for (const subject of bad) expect(await rejection(insert(notice(t, kind, subject, `${prefix}:${subject}`))), kind).toMatch(guard);
      expect(await rejection(insert(notice(B, kind, good, `${prefix}:${good}`)))).toMatch(guard);
      expect(await rejection(insert(notice(t, kind, good, `${prefix}:${good}:1`)))).toMatch(/notifications_key_ck/);
      expect(await rejection(insert(notice(t, kind, good, `approval:${good}`)))).toMatch(/notifications_key_ck/);
      await insert(notice(t, kind, good, `${prefix}:${good}`));
      expect(await rejection(insert(notice(t, kind, good, `${prefix}:${good}`)))).toMatch(/notifications_key/);
    }
  });

  it('battito fermo: riga dell’azienda, motivo dell’elenco, istante dell’episodio nella chiave', async () => {
    const t = await newOrg('Salto');
    await setAgentTaskHeartbeat(db, { organizationId: t.org, userId: t.user, now: T0, expectedVersion: 0, enabled: true, interval: '30m', reason: 'Prova' });
    await task(t, { heartbeatEnabled: true, agentKey: 'cfo' });
    await runAgentTaskHeartbeatTick(db, noSend, { now: at(MIN) });
    const [skip] = await sql`select id from agent_task_heartbeat_skips where organization_id = ${t.org}`;
    const id = skip?.id as string;
    const since = at(MIN).getTime();
    const key = (ms: number | string) => `task-heartbeat:${id}:${ms}`;
    const kind = 'task_heartbeat_stopped';
    for (const bad of [key(since + 1), key('ieri'), `task-heartbeat:${id}`]) expect(await rejection(insert(notice(t, kind, id, bad))), bad).toMatch(/notifications_agent_task_guard/);
    expect(await rejection(insert(notice(B, kind, id, key(since))))).toMatch(/notifications_agent_task_guard/);
    expect(await rejection(insert(notice(t, kind, id, `approval:${since}`)))).toMatch(/notifications_agent_task_guard|notifications_key_ck/);
    await insert(notice(t, kind, id, key(since)));
    // Un motivo che non è del proprietario non avvisa; tutti quelli dell'elenco sì (le due copie dell'elenco coincidono).
    const allowed: string[] = [];
    const codes = await sql`select (regexp_matches(pg_get_constraintdef(oid), '''([A-Z_]+)''::text', 'g'))[1] as code
      from pg_constraint where conname = 'agent_task_heartbeat_skips_code_ck'`;
    // Il CHECK dei salti ammette esattamente i motivi di core.
    expect(codes.map((row) => row.code as string).sort()).toEqual([...HEARTBEAT_SKIP_CODES].sort());
    let n = 0;
    for (const { code } of codes) {
      n += 1;
      const when = at(MIN + n * 1000);
      await sql`update agent_task_heartbeat_skips set skip_code = ${code as string}, since = ${when}, updated_at = ${when} where id = ${id}`;
      const outcome = await rejection(insert(notice(t, kind, id, key(when.getTime())))).catch(() => 'ok');
      if (outcome === 'ok') allowed.push(code as string);
    }
    expect(allowed.sort()).toEqual([...HEARTBEAT_STOPPED_CODES].sort());
    // Riga riscritta tra la lettura del giro e l'inserimento: l'avviso nasce (e il giro dopo lo supera), il giro non fallisce.
    await insert(notice(t, kind, id, key(since + 500)));
  });
});
