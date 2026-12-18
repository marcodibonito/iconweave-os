import { type AgentTaskUpdateOutput, checkAgentTaskUpdate } from '@iconweave/contracts';
import { HEARTBEAT_FAILURES_STOP } from '@iconweave/core';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addAgentTaskNote,
  claimAgentReport,
  createAgentTask,
  createDatabase,
  type Database,
  failQueuedAgentReport,
  finishAgentReport,
  finishModelCall,
  insertModelBudgetVersion,
  readAgentTaskNotices,
  readAgentTaskUpdateFacts,
  readAgentTaskUpdateFailures,
  recordStartedModelCall,
  requestAgentReport,
  runAgentTaskHeartbeatTick,
  setAgentTaskHeartbeat,
  transitionAgentTask,
  updateAgentTask,
} from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Freno agli errori ripetuti del battito (migrazione 0078, puntata 96) su PostgreSQL reale. Il caso vero: undici
// aggiornamenti scaduti di fila sullo stesso compito, chiesti uno all'ora senza che nulla fermasse il battito.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;

const T0 = new Date('2026-12-13T09:00:00.000Z');
const BEFORE = new Date('2026-12-01T09:00:00.000Z');
const MIN = 60_000;
const HOUR = 60 * MIN;
const at = (ms: number) => new Date(T0.getTime() + ms);
const noSend = async () => undefined;
let counter = 0;

const OUTPUT: AgentTaskUpdateOutput = {
  summary: 'Il compito è in corso.',
  progress: 'Risulta descritto il problema.',
  nextStep: 'Raccogliere le fonti.',
  questions: [],
  obstacles: [],
  suggestedStatus: 'continua',
  suggestedStatusReason: 'Il lavoro va avanti.',
  closure: null,
  proposedEmail: null,
  replies: [],
  proposedSubtasks: [],
};

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => {
      throw new Error('Nessun errore: era atteso un rifiuto');
    },
    (error: unknown) => error,
  );
}

/** Azienda con il battito ogni ora e un compito dell'R&D; ogni fatto di partenza è di dodici giorni prima. */
async function setup(name: string) {
  counter += 1;
  const seeded = await seedOwner(db, { organizationName: `Freno ${name} ${counter}`, email: `freno-${counter}@example.test`, fullName: `Utente ${name}` });
  const org = seeded.organizationId;
  const user = seeded.userId;
  const agents: Record<string, string> = {};
  for (const row of await sql`select key, id from agents where organization_id = ${org}`) agents[row.key as string] = row.id as string;
  const budget = await insertModelBudgetVersion(db, {
    organizationId: org, userId: user, version: 1, monthlyLimitEur: '100.00', dailyLimitEur: '50.00', perCallLimitEur: '10.00', usdEurRate: '0.92', alertThresholds: [],
    reason: 'Tetto di prova', now: BEFORE,
  });
  const addEntry = async (key: string) => {
    const [entry] = await sql`
      insert into model_catalog_entries (organization_id, key, label, route, model_id, route_config, retention, dpa, input_price_per_mtok, output_price_per_mtok,
        price_currency, prices_as_of, capabilities, version, created_by, created_at, updated_at)
      values (${org}, ${key}, 'Modello', 'lmstudio', 'locale', '{}'::jsonb, 'zero', true, '0', '0', 'EUR', '2026-11-17',
        '{"structured_output": true, "max_context_tokens": 128000}'::jsonb, 1, ${user}, ${BEFORE}, ${BEFORE}) returning id`;
    return entry?.id as string;
  };
  const entry = await addEntry('voce');
  let assignmentVersion = 0;
  const assign = async (entryId: string, when: Date, agentKey = 'rnd') => {
    assignmentVersion += agentKey === 'rnd' ? 1 : 0;
    const [row] = await sql`insert into model_assignments (organization_id, agent_id, version, primary_entry_id, effort, created_by, created_at)
      values (${org}, ${agents[agentKey] as string}, ${agentKey === 'rnd' ? assignmentVersion : 1}, ${entryId}, 'medium', ${user}, ${when}) returning id`;
    return row?.id as string;
  };
  let assignment = await assign(entry, BEFORE);
  await setAgentTaskHeartbeat(db, { organizationId: org, userId: user, now: BEFORE, expectedVersion: 0, enabled: true, interval: '1h', reason: 'Prova' });
  const newTask = (fields: Partial<Parameters<typeof createAgentTask>[1]> = {}) =>
    createAgentTask(db, {
      organizationId: org, userId: user, now: BEFORE, agentKey: 'rnd', title: 'Confrontare due fonti', description: 'Guardare le fonti.', deadline: null, maxCostEur: null,
      heartbeatEnabled: true, initiativeId: null, opportunityId: null, leadId: null, clientId: null, mayProposeEmail: false, ...fields,
    });
  const task = await newTask();

  /** Presa in carico e chiusura un minuto dopo la richiesta, con l'esito indicato (`null` = completato). */
  const finish = async (reportId: string, code: string | null, status: 'failed' | 'denied' = 'failed') => {
    const [row] = await sql`select agent_task_id, requested_at from agent_reports where id = ${reportId}`;
    const requestedAt = new Date(row?.requested_at as string);
    const finishedAt = new Date(requestedAt.getTime() + MIN);
    if (code === 'QUEUE_EXPIRED') return void (await failQueuedAgentReport(db, { organizationId: org, reportId, now: finishedAt, outcomeCode: code }));
    const facts = await readAgentTaskUpdateFacts(db, { organizationId: org, now: finishedAt, agentTaskId: row?.agent_task_id as string, agentKey: 'rnd', requestedAt });
    await claimAgentReport(db, { organizationId: org, reportId, input: facts as never, now: requestedAt });
    if (code !== null) {
      await finishAgentReport(db, { organizationId: org, reportId, now: finishedAt, outcome: { status, outcomeCode: code, modelCallIds: [] } });
      return;
    }
    const callId = await recordStartedModelCall(db, {
      organizationId: org, agentKey: 'rnd', taskKey: 'rnd.task_update', now: requestedAt, reservation: { budgetVersionId: budget.id, reservedEur: '0.0000' },
      target: {
        agentId: agents.rnd as string, dataClass: 'confidential', assignmentId: assignment, entryId: entry, route: 'lmstudio', modelId: 'locale', region: 'local', overrideId: null, attempt: 1,
      },
    });
    await finishModelCall(db, {
      organizationId: org, callId, startedAt: requestedAt, finishedAt, costEur: '0.0000',
      outcome: { status: 'completed', usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0, estimatedCost: '0.0000', currency: 'EUR' } },
    });
    await finishAgentReport(db, {
      organizationId: org, reportId, now: finishedAt,
      outcome: {
        status: 'completed', output: OUTPUT, modelCallIds: [callId], modelEntryId: entry, region: 'local', forced: false, estimatedCost: '0.0000', currency: 'EUR',
        outputChecks: checkAgentTaskUpdate(OUTPUT, facts) as never,
      },
    });
  };
  const manual = async (when: Date, code: string | null, taskId = task.id, status: 'failed' | 'denied' = 'failed') => {
    const report = await requestAgentReport(db, noSend, { organizationId: org, taskKey: 'rnd.task_update', now: when, userId: user, agentTaskId: taskId });
    await finish(report.id, code, status);
    return report.id;
  };
  /** Un giro del battito su questo compito; l'aggiornamento creato si chiude subito con l'esito indicato. */
  const tick = async (when: Date, code: string | null = 'TIMEOUT', taskId = task.id) => {
    const { results } = await runAgentTaskHeartbeatTick(db, noSend, { now: when, onError: (_, error) => { throw error; } });
    const result = results.find((row) => row.organizationId === org && row.taskId === taskId)?.result;
    if (result?.status === 'created') await finish(result.reportId, code);
    return result?.status === 'skipped' ? result.code : (result?.status ?? 'non dovuto');
  };
  const failures = async (taskId = task.id) => (await readAgentTaskUpdateFailures(db, org, [taskId])).get(taskId);
  const skipRow = async () => (await sql`select id, skip_code, since from agent_task_heartbeat_skips where agent_task_id = ${task.id}`)[0];
  const stopped = async (when: Date) => (await readAgentTaskNotices(db, { organizationId: org, now: when })).stoppedHeartbeats;
  const requested = async () => (await sql`select requested_at from agent_reports where agent_task_id = ${task.id} and origin = 'heartbeat' order by requested_at`).map((row) => (new Date(row.requested_at as string).getTime() - T0.getTime()) / HOUR);
  /** Tre errori di fila chiesti a mano, e il battito fermo al giro dopo. */
  const stop = async () => {
    for (let n = 0; n < HEARTBEAT_FAILURES_STOP; n += 1) await manual(at(n * 2 * MIN), 'TIMEOUT');
    expect(await tick(at(6 * MIN))).toBe('UPDATES_FAILING');
  };
  return {
    org, user, agents, entry, task, newTask, manual, tick, failures, skipRow, stopped, requested, stop, addEntry,
    assign: async (entryId: string, when: Date, agentKey = 'rnd') => {
      const id = await assign(entryId, when, agentKey);
      if (agentKey === 'rnd') assignment = id;
    },
  };
}
type Bench = Awaited<ReturnType<typeof setup>>;

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 2, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 8 });
  db = connection.db;
  closeDb = connection.close;
});

afterAll(async () => {
  await sql?.end();
  await closeDb?.();
  await testDb?.drop();
});

describe('il caso vero', () => {
  it('in tredici ore di timeout il battito chiede tre volte, aspetta il doppio dopo la seconda e poi si ferma', async () => {
    const b = await setup('Vero');
    const codes: string[] = [];
    // un giro al minuto, come il worker
    for (let minute = 0; minute <= 13 * 60; minute += 1) {
      const outcome = await b.tick(at(minute * MIN));
      if (outcome !== codes.at(-1)) codes.push(outcome);
    }
    expect(await b.requested()).toEqual([0, 1, 3]);
    expect(codes).toEqual(['created', 'non dovuto', 'created', 'non dovuto', 'created', 'UPDATES_FAILING']);
    expect(await b.failures()).toMatchObject({ count: 3, lastOutcomeCode: 'TIMEOUT', lastAt: at(3 * HOUR + MIN) });
    // il motivo è scritto al giro dopo il terzo errore, non dopo un altro intervallo, e una volta sola
    expect(await b.skipRow()).toMatchObject({ skip_code: 'UPDATES_FAILING', since: at(3 * HOUR + MIN) });
  }, 60_000);

  it('un avviso solo dopo un’ora; smette appena il conto si azzera, anche prima del giro; ne può nascere un altro solo se si rifà', async () => {
    const b = await setup('Avviso');
    await b.stop();
    const row = await b.skipRow();
    const id = row?.id as string;
    expect(await b.stopped(at(66 * MIN - 1))).toEqual([]);
    expect(await b.stopped(at(66 * MIN))).toEqual([{ skipId: id, since: at(6 * MIN) }]);
    // giorni dopo è ancora lo stesso episodio, quindi la stessa chiave: nessun secondo avviso
    expect(await b.tick(at(72 * HOUR))).toBe('UPDATES_FAILING');
    expect(await b.stopped(at(72 * HOUR))).toEqual([{ skipId: id, since: at(6 * MIN) }]);
    // il guardiano 0078 ammette l'avviso
    const key = `task-heartbeat:${id}:${at(6 * MIN).getTime()}`;
    const due = at(66 * MIN);
    const insert = () => sql`insert into notifications ${sql({ organization_id: b.org, kind: 'task_heartbeat_stopped', key, subject_id: id, status: 'pending', matured_at: due, due_at: due })}`;
    await insert();
    expect(String(await rejection(insert()))).toMatch(/notifications_key/);

    await addAgentTaskNote(db, { organizationId: b.org, taskId: b.task.id, userId: b.user, body: 'Ho riacceso il modello.', now: at(73 * HOUR) });
    expect(await b.stopped(at(73 * HOUR))).toEqual([]);
  });
});

describe('che cosa conta', () => {
  it('le interruzioni del worker e i rifiuti già segnalati non contano e non nascondono gli errori intorno', async () => {
    const b = await setup('Neutri');
    for (const [n, code] of ['WORKER_STOPPED', 'WORKER_LOST', 'QUEUE_EXPIRED', 'LEASE_EXPIRED', 'WORKER_LOST'].entries()) await b.manual(at(n * 2 * MIN), code);
    expect(await b.failures()).toBeUndefined();
    await b.manual(at(20 * MIN), 'TIMEOUT');
    // sessanta neutri, più del tetto di lettura, fra un errore e l'altro
    for (let n = 0; n < 60; n += 1) await b.manual(at(30 * MIN + n * 2 * MIN), n % 2 === 0 ? 'BUDGET_DAY_EXCEEDED' : 'QUEUE_EXPIRED', b.task.id, 'denied');
    await b.manual(at(5 * HOUR), 'OUTPUT_INVALID');
    expect(await b.failures()).toMatchObject({ count: 2, lastOutcomeCode: 'OUTPUT_INVALID' });
    await b.manual(at(5 * HOUR + 3 * MIN), 'CODICE_DI_DOMANI');
    expect(await b.failures()).toMatchObject({ count: 3, lastOutcomeCode: 'CODICE_DI_DOMANI' });
    expect(await b.tick(at(5 * HOUR + 5 * MIN))).toBe('UPDATES_FAILING');
  });

  it('un altro compito e un’altra azienda non c’entrano', async () => {
    const b = await setup('Isolato');
    const other = await b.newTask({ title: 'Altro compito' });
    const second = await setup('Vicina');
    await b.stop();
    expect(await b.failures(other.id)).toBeUndefined();
    expect((await b.tick(at(7 * MIN), null, other.id))).toBe('non dovuto'); // già chiesto al giro di `stop`
    const [row] = await sql`select count(*)::int as n from agent_reports where agent_task_id = ${other.id}`;
    expect(row?.n).toBe(1);
    expect((await readAgentTaskUpdateFailures(db, second.org, [b.task.id])).size).toBe(0);
    expect((await readAgentTaskUpdateFailures(db, b.org, [])).size).toBe(0);
    expect(await second.failures()).toBeUndefined();
  });
});

describe('come riparte', () => {
  const cases: Array<[string, (b: Bench, when: Date) => Promise<unknown>]> = [
    ['messaggio del proprietario', (b, now) => addAgentTaskNote(db, { organizationId: b.org, taskId: b.task.id, userId: b.user, body: 'Riprova.', now })],
    ['modifica del compito', (b, now) => updateAgentTask(db, { organizationId: b.org, taskId: b.task.id, now, expectedVersion: 1, patch: { description: 'Solo due fonti.' } })],
    ['cambio di stato', (b, now) => transitionAgentTask(db, { organizationId: b.org, taskId: b.task.id, userId: b.user, now, to: 'in_progress', expectedVersion: 1, reason: null })],
    ['modello nuovo per l’agente', async (b, now) => b.assign(await b.addEntry('nuova'), now)],
    ['voce del catalogo corretta', (b, now) => sql`update model_catalog_entries set label = 'Corretto', version = version + 1, updated_at = ${now} where id = ${b.entry}`],
    ['versione nuova del battito', (b, now) => setAgentTaskHeartbeat(db, { organizationId: b.org, userId: b.user, now, expectedVersion: 1, enabled: true, interval: '1h', reason: 'Riprovo' })],
    ['aggiornamento a mano riuscito', (b, now) => b.manual(now, null)],
  ];
  it.each(cases)('%s', async (_, act) => {
    const b = await setup('Riparte');
    await b.stop();
    expect(await b.tick(at(5 * HOUR))).toBe('UPDATES_FAILING');
    await act(b, at(5 * HOUR + MIN));
    expect(await b.failures()).toBeUndefined();
    // il motivo vecchio sparisce al giro successivo
    await b.tick(at(5 * HOUR + 3 * MIN));
    expect((await b.skipRow())?.skip_code ?? null).toBeNull();
    // e all'intervallo il battito chiede di nuovo (dopo un completato, quando scade «nulla di nuovo»)
    const [last] = await sql`select max(requested_at) as at from agent_reports where agent_task_id = ${b.task.id}`;
    const outcome = await b.tick(new Date(new Date(last?.at as string).getTime() + 25 * HOUR));
    expect(outcome).toBe('created');
  });

  it('il modello di un altro agente non c’entra', async () => {
    const b = await setup('Altro agente');
    await b.stop();
    await b.assign(b.entry, at(5 * HOUR), 'cto');
    expect(await b.tick(at(5 * HOUR + MIN))).toBe('UPDATES_FAILING');
  });

  it('un aggiornamento a mano è sempre ammesso; se fallisce resta fermo', async () => {
    const b = await setup('A mano');
    await b.stop();
    await b.manual(at(5 * HOUR), 'NETWORK');
    expect(await b.failures()).toMatchObject({ count: 4, lastOutcomeCode: 'NETWORK' });
    expect(await b.tick(at(5 * HOUR + 2 * MIN))).toBe('UPDATES_FAILING');
    expect(await b.tick(at(30 * HOUR))).toBe('UPDATES_FAILING');
    expect(await b.requested()).toEqual([]);
  });

  it('un aggiornamento completato in mezzo azzera il conto', async () => {
    const b = await setup('In mezzo');
    await b.manual(at(0), 'TIMEOUT');
    await b.manual(at(2 * MIN), 'TIMEOUT');
    await b.manual(at(4 * MIN), null);
    await b.manual(at(6 * MIN), 'TIMEOUT');
    expect(await b.failures()).toMatchObject({ count: 1 });
  });
});

describe('sotto lock e ordine dei motivi', () => {
  it('la richiesta del battito ricontrolla con la stessa regola: fermo o in attesa ⇒ rifiutata', async () => {
    const b = await setup('Lock');
    const [version] = await sql`select id from agent_task_heartbeat_versions where organization_id = ${b.org}`;
    const ask = (now: Date) =>
      requestAgentReport(db, noSend, {
        organizationId: b.org, taskKey: 'rnd.task_update', now, origin: 'heartbeat', heartbeatVersionId: version?.id as string, interval: '1h', agentTaskId: b.task.id,
      } as never);
    await b.manual(at(0), 'TIMEOUT');
    await b.manual(at(2 * MIN), 'TIMEOUT');
    expect(await rejection(ask(at(2 * HOUR + MIN)))).toMatchObject({ code: 'AGENT_REPORT_HEARTBEAT_NOT_DUE' });
    await b.manual(at(2 * HOUR), 'TIMEOUT');
    expect(await rejection(ask(at(72 * HOUR)))).toMatchObject({ code: 'AGENT_REPORT_HEARTBEAT_NOT_DUE' });
  });

  it('due giri insieme: una sola richiesta, e fermo una volta sola', async () => {
    const b = await setup('Insieme');
    const pair = (now: Date) => Promise.all([0, 1].map(() => runAgentTaskHeartbeatTick(db, noSend, { now })));
    const of = (runs: Awaited<ReturnType<typeof pair>>) => runs.flatMap((run) => run.results.filter((row) => row.taskId === b.task.id).map((row) => row.result.status));
    expect(of(await pair(at(0))).filter((status) => status === 'created')).toHaveLength(1);
    const c = await setup('Insieme fermo');
    await c.stop();
    const before = await c.skipRow();
    await pair(at(3 * HOUR));
    expect(await c.skipRow()).toEqual(before);
    expect(await c.requested()).toEqual([]);
  });

  it('un motivo più importante vince (arresto di emergenza), un aggiornamento in corso pure; poi torna fermo', async () => {
    const b = await setup('Ordine');
    await b.stop();
    const report = await requestAgentReport(db, noSend, { organizationId: b.org, taskKey: 'rnd.task_update', now: at(HOUR), userId: b.user, agentTaskId: b.task.id });
    expect(await b.tick(at(HOUR + MIN))).toBe('UPDATE_PENDING');
    await failQueuedAgentReport(db, { organizationId: b.org, reportId: report.id, now: at(HOUR + 2 * MIN), outcomeCode: 'QUEUE_EXPIRED' });
    expect(await b.tick(at(HOUR + 3 * MIN))).toBe('UPDATES_FAILING');
    await sql`insert into organization_controls (organization_id, emergency_stop_active, last_change_reason, changed_by) values (${b.org}, true, 'Prova', ${b.user})
      on conflict (organization_id) do update set emergency_stop_active = true`;
    expect(await b.tick(at(2 * HOUR))).toBe('EMERGENCY_STOP');
  });

  it('`UPDATE_PENDING` sparisce appena l’aggiornamento finisce, senza aspettare l’attesa allungata', async () => {
    const b = await setup('Stantio');
    await b.manual(at(0), 'TIMEOUT');
    const report = await requestAgentReport(db, noSend, { organizationId: b.org, taskKey: 'rnd.task_update', now: at(2 * MIN), userId: b.user, agentTaskId: b.task.id });
    expect(await b.tick(at(63 * MIN))).toBe('UPDATE_PENDING');
    await claimAgentReport(db, { organizationId: b.org, reportId: report.id, input: { prova: true }, now: at(64 * MIN) });
    await finishAgentReport(db, { organizationId: b.org, reportId: report.id, now: at(65 * MIN), outcome: { status: 'failed', outcomeCode: 'TIMEOUT', modelCallIds: [] } });
    expect(await b.tick(at(66 * MIN))).toBe('non dovuto');
    expect((await b.skipRow())?.skip_code).toBeNull();
    expect(await b.tick(at(2 * HOUR + 2 * MIN))).toBe('created');
  });
});
