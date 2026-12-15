import { AGENT_TASK_CLOSURE_STATE_VALUES, type AgentTaskUpdateOutput, checkAgentTaskUpdate } from '@iconweave/contracts';
import { AGENT_TASK_CLOSURE_STATES, payloadHash } from '@iconweave/core';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  acceptAgentTaskClosure,
  addAgentTaskNote,
  createAgentTask,
  createDatabase,
  type Database,
  declineAgentTaskClosure,
  finishModelCall,
  insertModelBudgetVersion,
  pendingAgentTaskClosures,
  loadAgentOverview,
  readAgentTaskClosureDetail,
  readAgentTaskClosures,
  readAgentTaskUpdateFacts,
  recordStartedModelCall,
  requestAgentReport,
  runAgentTaskHeartbeatTick,
  setAgentTaskHeartbeat,
  transitionAgentTask,
  updateAgentTask,
} from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Chiusura proposta dall'agente (migrazione 0074, puntata 91) su PostgreSQL reale: lo stato letto con la sola regola di
// core, l'accettazione (la transizione a `done` col rapporto della proposta) e il rinvio (un messaggio che aspetta una
// risposta), le regole ripetute nel database, le decisioni in corsa, il salto del battito, il conteggio in «Squadra» e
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
  const seeded = await seedOwner(db, { organizationName: `Chiusura ${name} ${counter}`, email: `chiusura-${counter}@example.test`, fullName: `Utente ${name}` });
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


/** Compito con un primo aggiornamento («U1») e un secondo che propone la chiusura; restituisce compito e rapporto. */
async function proposed(t: Org, over: Partial<AgentTaskUpdateOutput> = {}, fields: Parameters<typeof task>[1] = {}) {
  const row = await task(t, fields);
  await complete(t, await request(t, row.id, at(MIN)), at(2 * MIN));
  const reportId = await request(t, row.id, at(3 * MIN));
  const { checks } = await complete(t, reportId, at(4 * MIN), { ...CLOSING, ...over });
  return { task: row, reportId, checks };
}

const CLOSING: AgentTaskUpdateOutput = {
  ...OUTPUT,
  suggestedStatus: 'da_chiudere',
  suggestedStatusReason: 'Risulta concluso.',
  questions: [],
  closure: { results: [{ text: 'Le prove lente risultano descritte.', refs: ['U1'] }], leftOpen: ['Resta la misura delle durate.'] },
};
const stateOf = async (t: Org, taskId: string) => (await readAgentTaskClosures(db, t.org, [taskId])).get(taskId)?.state ?? null;
const accept = (t: Org, taskId: string, reportId: string, expectedVersion = 1, now = at(10 * MIN)) =>
  acceptAgentTaskClosure(db, { organizationId: t.org, taskId, userId: t.user, reportId, expectedVersion, now });
const decline = (t: Org, taskId: string, reportId: string, expectedVersion = 1, now = at(10 * MIN)) =>
  declineAgentTaskClosure(db, { organizationId: t.org, taskId, userId: t.user, reportId, expectedVersion, reason: 'Manca la misura delle durate.', now });

describe('stato letto dal database', () => {
  it('gli stati dei contratti sono quelli di core', () => {
    expect([...AGENT_TASK_CLOSURE_STATE_VALUES]).toEqual([...AGENT_TASK_CLOSURE_STATES]);
  });

  it('in attesa con riferimenti risolti; nulla si scrive per questo', async () => {
    const { task: row, reportId, checks } = await proposed(A);
    expect(checks.passed).toBe(true);
    expect(await stateOf(A, row.id)).toBe('pending');
    const detail = await readAgentTaskClosureDetail(db, A.org, row.id);
    expect(detail).toMatchObject({ reportId, state: 'pending', canAccept: true, warnings: [], leftOpen: ['Resta la misura delle durate.'], decidedAt: null, declineReason: null });
    const ref = detail?.results[0]?.refs[0];
    expect(ref).toMatchObject({ ref: 'U1', kind: 'update' });
    const [first] = await sql`select id from agent_reports where agent_task_id = ${row.id} order by requested_at limit 1`;
    expect(ref?.id).toBe(first?.id);
    expect((await sql`select status, version from agent_tasks where id = ${row.id}`)[0]).toEqual({ status: 'open', version: 1 });
    // L'altra azienda non la vede.
    expect((await readAgentTaskClosures(db, B.org, [row.id])).size).toBe(0);
    expect(await readAgentTaskClosureDetail(db, B.org, row.id)).toBeNull();
    expect((await readAgentTaskClosures(db, A.org, [])).size).toBe(0);
  });

  it('errori gravi, vecchio «da chiudere» senza `closure`, nessun aggiornamento ⇒ nessuna proposta', async () => {
    const wrong = await proposed(A, { closure: { results: [{ text: 'Risulta concluso.', refs: ['M9'] }], leftOpen: [] } });
    expect(wrong.checks.graveErrors).toEqual(['UNKNOWN_REF']);
    expect(await stateOf(A, wrong.task.id)).toBeNull();
    const old = await proposed(A, { closure: undefined as never });
    expect(await stateOf(A, old.task.id)).toBeNull();
    expect(await stateOf(A, (await task(A)).id)).toBeNull();
  });

  it('superata da un messaggio, da una modifica, da un cambio di stato e da un aggiornamento più recente', async () => {
    const byNote = await proposed(A);
    await note(A, byNote.task.id, 'Un momento.', at(5 * MIN));
    const byEdit = await proposed(A);
    await updateAgentTask(db, { organizationId: A.org, taskId: byEdit.task.id, now: at(5 * MIN), expectedVersion: 1, patch: { title: 'Titolo nuovo' } });
    const byStatus = await proposed(A);
    await transitionAgentTask(db, { organizationId: A.org, taskId: byStatus.task.id, userId: A.user, now: at(5 * MIN), to: 'in_progress', expectedVersion: 1, reason: null });
    const byUpdate = await proposed(A);
    await complete(A, await request(A, byUpdate.task.id, at(5 * MIN)), at(6 * MIN));
    for (const item of [byNote, byEdit, byStatus, byUpdate]) {
      expect(await stateOf(A, item.task.id)).toBe('superseded');
      await expect(accept(A, item.task.id, item.reportId)).rejects.toMatchObject({ code: 'AGENT_TASK_CLOSURE_NOT_PENDING', field: 'reportId' });
      await expect(decline(A, item.task.id, item.reportId)).rejects.toMatchObject({ code: 'AGENT_TASK_CLOSURE_NOT_PENDING' });
    }
    // Un aggiornamento solo in coda non la supera: conta l'ultimo completato.
    const queued = await proposed(A);
    await request(A, queued.task.id, at(5 * MIN));
    expect(await stateOf(A, queued.task.id)).toBe('pending');
  });
});

describe('decisione del proprietario', () => {
  it('accettata: compito concluso una volta, storia con la proposta', async () => {
    const { task: row, reportId } = await proposed(A);
    await expect(accept(A, row.id, reportId, 7)).rejects.toMatchObject({ code: 'AGENT_TASK_VERSION_CONFLICT' });
    expect(await accept(A, row.id, reportId)).toMatchObject({ status: 'done', version: 2 });
    const [last] = await sql`select to_status, closure_report_id, actor_user_id from agent_task_transitions where agent_task_id = ${row.id} order by version desc limit 1`;
    expect(last).toEqual({ to_status: 'done', closure_report_id: reportId, actor_user_id: A.user });
    expect(await readAgentTaskClosureDetail(db, A.org, row.id)).toMatchObject({ state: 'accepted', canAccept: false, decidedAt: at(10 * MIN).toISOString() });
    await expect(accept(A, row.id, reportId, 2)).rejects.toMatchObject({ code: 'AGENT_TASK_CLOSURE_NOT_PENDING' });
  });

  it('rimandata: un messaggio che aspetta una risposta, il compito non cambia; i dati dopo lo dicono', async () => {
    const { task: row, reportId } = await proposed(A);
    expect(await decline(A, row.id, reportId)).toMatchObject({ body: 'Manca la misura delle durate.', replyToReportId: reportId, expectsAnswer: true, declinesClosure: true });
    expect((await sql`select status, version from agent_tasks where id = ${row.id}`)[0]).toEqual({ status: 'open', version: 1 });
    expect(await readAgentTaskClosureDetail(db, A.org, row.id)).toMatchObject({ state: 'declined', declineReason: 'Manca la misura delle durate.', canAccept: false });
    await expect(accept(A, row.id, reportId)).rejects.toMatchObject({ code: 'AGENT_TASK_CLOSURE_NOT_PENDING' });
    const { facts } = await complete(A, await request(A, row.id, at(11 * MIN)), at(12 * MIN));
    expect(facts.messages.items[0]).toMatchObject({ ref: 'M1', declinesClosure: true, expectsAnswer: true, replyTo: 'U1' });
    expect(facts.updates.items[0]?.reportId).toBe(reportId);
    expect(await stateOf(A, row.id)).toBe('declined');
  });

  it('da un compito bloccato la proposta aspetta ma non si accetta; «non ancora» sì', async () => {
    const row = await task(A);
    await transitionAgentTask(db, { organizationId: A.org, taskId: row.id, userId: A.user, now: at(0), to: 'blocked', expectedVersion: 1, reason: 'Fermo' });
    await complete(A, await request(A, row.id, at(MIN)), at(2 * MIN));
    const reportId = await request(A, row.id, at(3 * MIN));
    await complete(A, reportId, at(4 * MIN), CLOSING);
    expect(await readAgentTaskClosureDetail(db, A.org, row.id)).toMatchObject({ state: 'pending', canAccept: false });
    await expect(accept(A, row.id, reportId, 2)).rejects.toMatchObject({ code: 'AGENT_TASK_TRANSITION_NOT_ALLOWED' });
    expect(await decline(A, row.id, reportId, 2)).toMatchObject({ declinesClosure: true });
  });

  it('decisioni in corsa: una sola vince', async () => {
    const { task: row, reportId } = await proposed(A);
    const results = await Promise.allSettled([accept(A, row.id, reportId), decline(A, row.id, reportId), accept(A, row.id, reportId), decline(A, row.id, reportId)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    for (const r of results) if (r.status === 'rejected') expect(r.reason).toMatchObject({ code: 'AGENT_TASK_CLOSURE_NOT_PENDING' });
  });

  it('compito di un’altra azienda ⇒ null; rapporto di un altro compito ⇒ non in attesa', async () => {
    const mine = await proposed(A);
    const other = await proposed(A);
    expect(await accept(B, mine.task.id, mine.reportId)).toBeNull();
    expect(await decline(B, mine.task.id, mine.reportId)).toBeNull();
    await expect(accept(A, mine.task.id, other.reportId)).rejects.toMatchObject({ code: 'AGENT_TASK_CLOSURE_NOT_PENDING' });
    const theirs = await proposed(B);
    await expect(accept(A, mine.task.id, theirs.reportId)).rejects.toMatchObject({ code: 'AGENT_TASK_CLOSURE_NOT_PENDING' });
  });
});

describe('regole nel database', () => {
  const closeBySql = (t: Org, taskId: string, closureReportId: string, to = 'done') =>
    sql.begin(async (tx) => {
      await tx`update agent_tasks set status = ${to}, version = version + 1, updated_at = now() where id = ${taskId}`;
      await tx`insert into agent_task_transitions ${tx({ organization_id: t.org, agent_task_id: taskId, version: 2, from_status: 'open', to_status: to, reason: to === 'done' ? null : 'x', actor_user_id: t.user, closure_report_id: closureReportId } as never)}`;
    });

  it('`closure_report_id` solo verso «done», solo una proposta valida dello stesso compito e della stessa azienda', async () => {
    const mine = await proposed(A);
    const other = await proposed(A);
    const theirs = await proposed(B);
    const wrong = await proposed(A, { closure: { results: [{ text: 'Risulta concluso.', refs: ['M9'] }], leftOpen: [] } });
    const [plain] = await sql`select id from agent_reports where agent_task_id = ${mine.task.id} order by requested_at limit 1`;
    expect(await rejection(closeBySql(A, mine.task.id, mine.reportId, 'cancelled'))).toMatch(/agent_task_transitions_closure_ck/);
    for (const [taskId, reportId] of [
      [mine.task.id, other.reportId],
      [mine.task.id, theirs.reportId],
      [mine.task.id, plain?.id as string],
      [wrong.task.id, wrong.reportId],
    ] as const) {
      expect(await rejection(closeBySql(A, taskId, reportId))).toMatch(/si accetta solo una chiusura proposta/);
    }
    await closeBySql(A, mine.task.id, mine.reportId);
    expect(await stateOf(A, mine.task.id)).toBe('accepted');
  });

  it('`declines_closure` solo come messaggio che risponde a una proposta valida e aspetta una risposta, una volta', async () => {
    const mine = await proposed(A);
    const other = await proposed(A);
    const [plain] = await sql`select id from agent_reports where agent_task_id = ${mine.task.id} order by requested_at limit 1`;
    const insert = (fields: Record<string, unknown>) =>
      sql`insert into agent_task_notes ${sql({ organization_id: A.org, agent_task_id: mine.task.id, body: 'Manca', created_by: A.user, expects_answer: true, declines_closure: true, reply_to_report_id: mine.reportId, ...fields } as never)}`;
    expect(await rejection(insert({ expects_answer: false }))).toMatch(/agent_task_notes_declines_closure_ck/);
    expect(await rejection(insert({ reply_to_report_id: null }))).toMatch(/agent_task_notes_declines_closure_ck|si rimanda solo/);
    expect(await rejection(insert({ reply_to_report_id: plain?.id }))).toMatch(/si rimanda solo una chiusura proposta/);
    expect(await rejection(insert({ reply_to_report_id: other.reportId }))).toMatch(/solo a un aggiornamento completato di questo compito/);
    await insert({});
    expect(await rejection(insert({}))).toMatch(/agent_task_notes_declines_closure_uq/);
  });
});

describe('battito e squadra', () => {
  it('con la proposta in attesa il giro salta `CLOSURE_PENDING`; un messaggio o il rinvio lo fanno ripartire', async () => {
    const t = await newOrg('Battito');
    await setAgentTaskHeartbeat(db, { organizationId: t.org, userId: t.user, now: T0, expectedVersion: 0, enabled: true, interval: '30m', reason: 'Prova' });
    const byNote = await proposed(t, {}, { heartbeatEnabled: true });
    const byDecline = await proposed(t, {}, { heartbeatEnabled: true });
    const resultOf = async (ms: number) => {
      const { results } = await runAgentTaskHeartbeatTick(db, noSend, { now: at(ms) });
      return new Map(results.filter((r) => r.organizationId === t.org).map((r) => [r.taskId, r.result]));
    };
    for (const ms of [HOUR, 30 * HOUR]) {
      const results = await resultOf(ms);
      for (const item of [byNote, byDecline]) expect(results.get(item.task.id)).toMatchObject({ status: 'skipped', code: 'CLOSURE_PENDING' });
    }
    // Squadra e riepilogo contano lo stesso insieme.
    const overview = await loadAgentOverview(db, { organizationId: t.org, now: at(30 * HOUR) });
    const cto = overview.agents.find((agent) => agent.agentKey === 'cto');
    expect(cto?.closuresToDecide).toBe(2);
    expect(cto?.signals).toContain('CLOSURES_TO_DECIDE');
    expect(cto?.signals).not.toContain('HEARTBEAT_SKIPPING');
    expect(overview.agents.filter((agent) => agent.agentKey !== 'cto').every((agent) => agent.closuresToDecide === 0)).toBe(true);
    expect((await pendingAgentTaskClosures(db, t.org)).map((row) => row.taskId).sort()).toEqual([byNote.task.id, byDecline.task.id].sort());

    await note(t, byNote.task.id, 'Continua pure.', at(30 * HOUR + MIN));
    await decline(t, byDecline.task.id, byDecline.reportId, 1, at(30 * HOUR + MIN));
    const after = await resultOf(30 * HOUR + 2 * MIN);
    for (const item of [byNote, byDecline]) expect(after.get(item.task.id)?.status).toBe('created');
    expect(await pendingAgentTaskClosures(db, t.org)).toEqual([]);
  });

  it('la richiesta a mano resta possibile con la proposta in attesa', async () => {
    const { task: row } = await proposed(A);
    expect(await request(A, row.id, at(20 * MIN))).toEqual(expect.any(String));
  });
});
