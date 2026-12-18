import { type AgentTaskUpdateOutput, checkAgentTaskUpdate } from '@iconweave/contracts';
import { payloadHash } from '@iconweave/core';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addAgentTaskNote,
  agentTaskMessageSummary,
  AgentTaskError,
  countWaitingMessages,
  createAgentTask,
  createDatabase,
  type Database,
  describeAgentTaskNotes,
  finishModelCall,
  insertModelBudgetVersion,
  latestHeartbeatMessages,
  listAgentTaskNotes,
  listAgentTaskTimeline,
  readAgentTaskUpdateFacts,
  recordAgentTaskNoteAnswersSafely,
  recordStartedModelCall,
  requestAgentReport,
  runAgentTaskHeartbeatTick,
  setAgentTaskHeartbeat,
  transitionAgentTask,
  updateAgentTask,
} from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Conversazione nel compito (migrazione 0072, puntata 87) su PostgreSQL reale: il messaggio che risponde a un
// aggiornamento (chiave esterna composta, solo un aggiornamento completato dello stesso compito), «aspetto una risposta»,
// le risposte registrate in sola aggiunta (una per messaggio, solo da un aggiornamento completato dello stesso compito con
// i controlli superati, solo per un messaggio scritto prima della sua richiesta), l'evento di dominio, i dati v3 inviati
// al modello, lo stato calcolato, i conteggi, la cronologia, il battito anticipato da un messaggio in attesa e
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
  const seeded = await seedOwner(db, { organizationName: `Conversazione ${name} ${counter}`, email: `conv-${counter}@example.test`, fullName: `Utente ${name}` });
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

const record = (t: Org, report: { id: string; agentTaskId: string }, facts: unknown, output: unknown, checks: unknown) =>
  db.transaction((tx) =>
    recordAgentTaskNoteAnswersSafely(tx, { organizationId: t.org, now: at(HOUR), report, facts, output, outputChecks: checks }, (error) => {
      throw error;
    }),
  );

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

describe('schema', () => {
  it('colonne dei messaggi, tabella delle risposte con chiavi composte, unicità, evento di dominio', async () => {
    const columns = await sql`select column_name, data_type, is_nullable, column_default from information_schema.columns
      where table_name = 'agent_task_notes' and column_name in ('reply_to_report_id', 'expects_answer') order by column_name`;
    expect(columns.map((c) => [c.column_name, c.data_type, c.is_nullable, c.column_default])).toEqual([
      ['expects_answer', 'boolean', 'NO', 'false'],
      ['reply_to_report_id', 'uuid', 'YES', null],
    ]);
    const keys = await sql`select conname, pg_get_constraintdef(oid) as def from pg_constraint
      where conrelid = 'agent_task_note_answers'::regclass and contype in ('f', 'u') order by conname`;
    expect(keys.map((k) => [k.conname, k.def])).toEqual([
      ['agent_task_note_answers_note_fkey', 'FOREIGN KEY (organization_id, note_id) REFERENCES agent_task_notes(organization_id, id)'],
      ['agent_task_note_answers_note_uq', 'UNIQUE (organization_id, note_id)'],
      ['agent_task_note_answers_organization_id_fkey', 'FOREIGN KEY (organization_id) REFERENCES organizations(id)'],
      ['agent_task_note_answers_organization_id_id_uq', 'UNIQUE (organization_id, id)'],
      ['agent_task_note_answers_report_fkey', 'FOREIGN KEY (organization_id, report_id) REFERENCES agent_reports(organization_id, id)'],
      ['agent_task_note_answers_task_fkey', 'FOREIGN KEY (organization_id, agent_task_id) REFERENCES agent_tasks(organization_id, id)'],
    ]);
    const [fk] = await sql`select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'agent_task_notes_reply_to_fkey'`;
    expect(fk?.def).toBe('FOREIGN KEY (organization_id, reply_to_report_id) REFERENCES agent_reports(organization_id, id)');
    const triggers = await sql`select tgname from pg_trigger where tgrelid = 'agent_task_note_answers'::regclass and not tgisinternal order by tgname`;
    expect(triggers.map((t) => t.tgname)).toEqual(['agent_task_note_answers_domain_event', 'agent_task_note_answers_guard', 'agent_task_note_answers_no_truncate']);
  });
});

describe('messaggio che risponde a un aggiornamento', () => {
  it('solo un aggiornamento completato dello stesso compito; altrimenti AGENT_TASK_REPLY_NOT_ALLOWED sul campo', async () => {
    const t = await task(A);
    const other = await task(A, { title: 'Altro compito' });
    const queued = await request(A, t.id, at(MIN));
    await expect(note(A, t.id, 'Risposta', at(2 * MIN), { replyToReportId: queued })).rejects.toMatchObject({
      code: 'AGENT_TASK_REPLY_NOT_ALLOWED',
      field: 'replyToReportId',
    });
    await complete(A, queued, at(3 * MIN));
    const ok = await note(A, t.id, 'Rispondo alla domanda: le prove del worker.', at(4 * MIN), { replyToReportId: queued, expectsAnswer: true });
    expect(ok).toMatchObject({ replyToReportId: queued, expectsAnswer: true });
    // Aggiornamento di un altro compito: rifiutato dal codice e dal database.
    await expect(note(A, other.id, 'Risposta', at(5 * MIN), { replyToReportId: queued })).rejects.toBeInstanceOf(AgentTaskError);
    expect(
      await rejection(sql`insert into agent_task_notes ${sql({ organization_id: A.org, agent_task_id: other.id, body: 'x', created_by: A.user, reply_to_report_id: queued } as never)}`),
    ).toMatch(/solo a un aggiornamento completato di questo compito/);
    // Un rapporto che non è un aggiornamento (il briefing) non si risponde.
    const [briefing] = await sql`insert into agent_reports ${sql({ organization_id: A.org, agent_id: A.agents.ceo, task_key: 'ceo.briefing', requested_by: A.user } as never)} returning id`;
    expect(
      await rejection(sql`insert into agent_task_notes ${sql({ organization_id: A.org, agent_task_id: t.id, body: 'x', created_by: A.user, reply_to_report_id: briefing?.id } as never)}`),
    ).toMatch(/solo a un aggiornamento completato/);
    // Aggiornamento di un'altra azienda: la chiave composta non lo trova.
    const tb = await task(B);
    await expect(note(B, tb.id, 'Risposta', at(6 * MIN), { replyToReportId: queued })).rejects.toMatchObject({ code: 'AGENT_TASK_REPLY_NOT_ALLOWED' });
    expect(
      await rejection(sql`insert into agent_task_notes ${sql({ organization_id: B.org, agent_task_id: tb.id, body: 'x', created_by: B.user, reply_to_report_id: queued } as never)}`),
    ).toMatch(/inesistente in questa azienda/);
    // Le note restano in sola aggiunta.
    expect(await rejection(sql`update agent_task_notes set expects_answer = false where id = ${ok?.id as string}`)).toMatch(/non si modifica/);
    expect(await rejection(sql`delete from agent_task_notes where id = ${ok?.id as string}`)).toMatch(/non si modifica/);
  });
});

describe('dati v3 e risposte registrate', () => {
  it('solo i messaggi scritti prima della richiesta; si registrano le risposte ai messaggi inviati e ancora aperti', async () => {
    const t = await task(A);
    const first = await request(A, t.id, at(MIN));
    await complete(A, first, at(2 * MIN));
    const m1 = await note(A, t.id, 'Quali prove sono più lente?', at(3 * MIN), { replyToReportId: first, expectsAnswer: true });
    const m2 = await note(A, t.id, 'Parti dal worker.', at(4 * MIN));
    const second = await request(A, t.id, at(5 * MIN));
    const late = await note(A, t.id, 'Scritto dopo la richiesta.', at(6 * MIN), { expectsAnswer: true });

    const output: AgentTaskUpdateOutput = {
      ...OUTPUT,
      replies: [
        { messageRef: 'M2', answer: 'Secondo i dati non so ancora quali: serve misurarle.' },
        { messageRef: 'M1', answer: 'D’accordo, il prossimo passo parte dal worker.' },
      ],
    };
    const { facts, checks } = await complete(A, second, at(7 * MIN), output);
    expect(facts.schemaVersion).toBe(5);
    expect(facts.messages).toMatchObject({ total: 2, waiting: 1 });
    // Dal più recente; il messaggio scritto dopo la richiesta non c'è.
    expect(facts.messages.items.map((item) => [item.ref, item.noteId, item.replyTo, item.expectsAnswer, item.answered])).toEqual([
      ['M1', m2?.id, null, false, false],
      ['M2', m1?.id, 'U1', true, false],
    ]);
    expect(JSON.stringify(facts)).not.toContain('Scritto dopo la richiesta');
    expect(facts.updates.items[0]?.questions).toEqual(['Quali prove contano di più?']);
    expect(checks).toMatchObject({ passed: true, warnings: [] });

    const outcome = await record(A, { id: second, agentTaskId: t.id }, facts, output, checks);
    expect(outcome?.status).toBe('recorded');
    expect(outcome?.status === 'recorded' ? [...outcome.noteIds].sort() : []).toEqual([m1?.id, m2?.id].sort());
    // Di nuovo: già registrate, si ignorano.
    expect(await record(A, { id: second, agentTaskId: t.id }, facts, output, checks)).toEqual({ status: 'recorded', noteIds: [], ignored: 2 });

    const [domain] = await sql`select count(*)::int as n from domain_events where organization_id = ${A.org} and entity_type = 'agent_task_note_answer'`;
    expect(domain?.n).toBe(2);

    const { items } = await listAgentTaskNotes(db, { organizationId: A.org, taskId: t.id, limit: 50, offset: 0 });
    const described = await describeAgentTaskNotes(db, A.org, 'open', items);
    const byId = new Map(described.map((item) => [item.id, item]));
    expect(byId.get(m1?.id as string)).toMatchObject({ answerState: 'answered', answer: { reportId: second, text: 'Secondo i dati non so ancora quali: serve misurarle.' } });
    expect(byId.get(m2?.id as string)?.answerState).toBe('answered');
    expect(byId.get(late?.id as string)).toMatchObject({ answerState: 'waiting', answer: null });

    // Il messaggio scritto dopo la richiesta non si registra nemmeno a mano: il database lo rifiuta.
    expect(
      await rejection(sql`insert into agent_task_note_answers ${sql({ organization_id: A.org, agent_task_id: t.id, note_id: late?.id, report_id: second } as never)}`),
    ).toMatch(/scritto dopo la richiesta/);
    // Una seconda risposta allo stesso messaggio: l'unicità.
    const third = await request(A, t.id, at(8 * MIN));
    await complete(A, third, at(9 * MIN));
    expect(
      await rejection(sql`insert into agent_task_note_answers ${sql({ organization_id: A.org, agent_task_id: t.id, note_id: m1?.id, report_id: third } as never)}`),
    ).toMatch(/agent_task_note_answers_note_uq/);
    // Sola aggiunta.
    const [answer] = await sql`select id from agent_task_note_answers where note_id = ${m1?.id as string}`;
    expect(await rejection(sql`update agent_task_note_answers set answered_at = now() where id = ${answer?.id}`)).toMatch(/non si modifica/);
    expect(await rejection(sql`delete from agent_task_note_answers where id = ${answer?.id}`)).toMatch(/non si modifica/);
    expect(await rejection(sql`truncate agent_task_note_answers`)).toMatch(/sola aggiunta|append|non si/i);
  });

  it('controlli con errori gravi: nessuna risposta registrata, e il database la rifiuta', async () => {
    const t = await task(A);
    const m1 = await note(A, t.id, 'Quante prove ci sono?', at(MIN), { expectsAnswer: true });
    const report = await request(A, t.id, at(2 * MIN));
    const output: AgentTaskUpdateOutput = { ...OUTPUT, replies: [{ messageRef: 'M1', answer: 'Ho modificato la policy: le prove sono 4127.' }] };
    const { facts, checks } = await complete(A, report, at(3 * MIN), output);
    expect(checks.passed).toBe(false);
    expect(await record(A, { id: report, agentTaskId: t.id }, facts, output, checks)).toEqual({ status: 'checks_failed' });
    expect(
      await rejection(sql`insert into agent_task_note_answers ${sql({ organization_id: A.org, agent_task_id: t.id, note_id: m1?.id, report_id: report } as never)}`),
    ).toMatch(/errori gravi/);
    const [n] = await sql`select count(*)::int as n from agent_task_note_answers where note_id = ${m1?.id as string}`;
    expect(n?.n).toBe(0);
  });

  it('riferimento sconosciuto e messaggio di un altro compito: nulla si registra', async () => {
    const t = await task(A);
    const other = await task(A, { title: 'Altro' });
    const foreign = await note(A, other.id, 'Messaggio altrui', at(MIN), { expectsAnswer: true });
    await note(A, t.id, 'Domanda', at(MIN), { expectsAnswer: true });
    const report = await request(A, t.id, at(2 * MIN));
    const output: AgentTaskUpdateOutput = { ...OUTPUT, replies: [{ messageRef: 'M7', answer: 'Risposta.' }] };
    const { facts, checks } = await complete(A, report, at(3 * MIN), output);
    expect(checks.graveErrors).toContain('UNKNOWN_REF');
    expect(await record(A, { id: report, agentTaskId: t.id }, facts, output, checks)).toEqual({ status: 'checks_failed' });
    // Con i controlli superati ma senza riferimenti dei dati: nulla.
    expect(await record(A, { id: report, agentTaskId: t.id }, facts, output, { ...checks, graveErrors: [], passed: true })).toEqual({ status: 'none' });
    expect(
      await rejection(sql`insert into agent_task_note_answers ${sql({ organization_id: A.org, agent_task_id: t.id, note_id: foreign?.id, report_id: report } as never)}`),
    ).toMatch(/altro compito/);
    // Altra azienda: la chiave composta non trova il messaggio.
    const tb = await task(B);
    expect(
      await rejection(sql`insert into agent_task_note_answers ${sql({ organization_id: B.org, agent_task_id: tb.id, note_id: foreign?.id, report_id: report } as never)}`),
    ).toMatch(/inesistente in questa azienda|foreign key/);
  });

  it('al più 10 messaggi, quelli in attesa per primi', async () => {
    const t = await task(A);
    const waiting = await note(A, t.id, 'Domanda vecchia', at(MIN), { expectsAnswer: true });
    for (let i = 0; i < 12; i += 1) await note(A, t.id, `Nota ${i}`, at(2 * MIN + i * 1000));
    const facts = await readAgentTaskUpdateFacts(db, { organizationId: A.org, now: at(HOUR), agentTaskId: t.id, agentKey: 'cto' });
    expect(facts.messages.total).toBe(13);
    expect(facts.messages.waiting).toBe(1);
    expect(facts.messages.items).toHaveLength(10);
    expect(facts.messages.items.map((item) => item.noteId)).toContain(waiting?.id);
    expect(facts.messages.items[facts.messages.items.length - 1]?.noteId).toBe(waiting?.id);
  });
});

describe('conteggi, stato e cronologia', () => {
  it('in attesa per compito, riepilogo (oltre 24 ore, chiusi senza risposta negli ultimi 7 giorni), cronologia', async () => {
    const org = await newOrg('Conteggi');
    const t = await task(org);
    const closed = await task(org, { title: 'Da annullare' });
    await note(org, t.id, 'Domanda di ieri', at(HOUR), { expectsAnswer: true });
    await note(org, t.id, 'Domanda di oggi', at(30 * HOUR), { expectsAnswer: true });
    await note(org, t.id, 'Solo una nota', at(30 * HOUR));
    await note(org, closed.id, 'Domanda rimasta', at(29 * HOUR), { expectsAnswer: true });
    await transitionAgentTask(db, { organizationId: org.org, taskId: closed.id, userId: org.user, now: at(31 * HOUR), to: 'cancelled', expectedVersion: 1, reason: 'Non serve' });
    const counts = await countWaitingMessages(db, org.org, [t.id, closed.id]);
    expect(counts.get(t.id)).toBe(2);
    expect(counts.get(closed.id)).toBeUndefined();
    expect(await agentTaskMessageSummary(db, org.org, at(32 * HOUR))).toEqual({ waiting: 2, overdue: 1, closedRecent: 1 });
    expect(await agentTaskMessageSummary(db, org.org, at(31 * HOUR + 8 * 24 * HOUR))).toMatchObject({ closedRecent: 0 });
    const notes = await listAgentTaskNotes(db, { organizationId: org.org, taskId: closed.id, limit: 50, offset: 0 });
    expect((await describeAgentTaskNotes(db, org.org, 'cancelled', notes.items))[0]?.answerState).toBe('closed_without_answer');
    // Altra azienda: nulla.
    expect(await agentTaskMessageSummary(db, B.org, T0)).toEqual({ waiting: 0, overdue: 0, closedRecent: 0 });
    expect((await countWaitingMessages(db, B.org, [t.id])).size).toBe(0);

    const report = await request(org, t.id, at(33 * HOUR));
    await complete(org, report, at(34 * HOUR), { ...OUTPUT, replies: [{ messageRef: 'M1', answer: 'Rispondo alla domanda di oggi.' }] });
    const timeline = await listAgentTaskTimeline(db, { organizationId: org.org, taskId: t.id, taskStatus: 'open', limit: 2, offset: 0 });
    expect(timeline.total).toBe(4);
    expect(timeline.items.map((item) => item.kind)).toEqual(['update', 'message']);
    const update = timeline.items[0];
    expect(update?.kind === 'update' ? update.update.replies : null).toEqual([
      { messageRef: 'M1', noteId: expect.any(String), answer: 'Rispondo alla domanda di oggi.', recorded: false },
    ]);
    const page2 = await listAgentTaskTimeline(db, { organizationId: org.org, taskId: t.id, taskStatus: 'open', limit: 2, offset: 2 });
    expect(page2.items.map((item) => item.kind)).toEqual(['message', 'message']);
    expect((await listAgentTaskTimeline(db, { organizationId: B.org, taskId: t.id, taskStatus: 'open', limit: 10, offset: 0 })).total).toBe(0);
  });
});

describe('battito anticipato da un messaggio in attesa', () => {
  const tick = (now: Date) => runAgentTaskHeartbeatTick(db, noSend, { now, onError: (_, error) => { throw error; } });

  it('un messaggio dopo l’ultima richiesta parte al giro successivo, anche prima dell’intervallo; i salti restano', async () => {
    const org = await newOrg('Battito');
    await setAgentTaskHeartbeat(db, { organizationId: org.org, userId: org.user, now: T0, expectedVersion: 0, enabled: true, interval: '24h', reason: 'Acceso' });
    const t = await task(org, { heartbeatEnabled: true });
    const results = async (now: Date) => (await tick(now)).results.filter((row) => row.organizationId === org.org).map((row) => row.result);
    const first = await results(at(MIN));
    expect(first[0]?.status).toBe('created');
    const firstId = (first[0] as { reportId: string }).reportId;
    await complete(org, firstId, at(2 * MIN));
    // Intervallo di 24 ore non passato e nulla di nuovo: nessun giro.
    expect(await results(at(3 * MIN))).toEqual([]);
    // Una nota senza domanda non anticipa.
    await note(org, t.id, 'Solo per sapere', at(4 * MIN));
    expect(await results(at(5 * MIN))).toEqual([]);
    expect((await latestHeartbeatMessages(db, org.org, [t.id])).size).toBe(0);
    // Un messaggio in attesa di risposta: dovuto al giro successivo.
    await note(org, t.id, 'Mi rispondi?', at(6 * MIN), { expectsAnswer: true });
    expect((await latestHeartbeatMessages(db, org.org, [t.id])).get(t.id)).toEqual(at(6 * MIN));
    // Arresto di emergenza: il salto resta.
    await sql`insert into organization_controls ${sql({ organization_id: org.org, emergency_stop_active: true, last_change_reason: 'Prova', changed_by: org.user })}`;
    expect(await results(at(7 * MIN))).toEqual([{ status: 'skipped', code: 'EMERGENCY_STOP', changed: true }]);
    await sql`update organization_controls set emergency_stop_active = false where organization_id = ${org.org}`;
    const second = await results(at(8 * MIN));
    expect(second[0]?.status).toBe('created');
    // Già visto da questo aggiornamento (scritto prima della sua richiesta): non si anticipa di nuovo, anche senza risposta.
    await complete(org, (second[0] as { reportId: string }).reportId, at(9 * MIN));
    expect(await results(at(10 * MIN))).toEqual([]);
    // Battito spento sul compito: si aspetta la richiesta a mano.
    await note(org, t.id, 'Ancora una domanda', at(11 * MIN), { expectsAnswer: true });
    const [current] = await sql`select version from agent_tasks where id = ${t.id}`;
    await updateAgentTask(db, { organizationId: org.org, taskId: t.id, now: at(11 * MIN), expectedVersion: current?.version as number, patch: { heartbeatEnabled: false } });
    expect(await results(at(12 * MIN))).toEqual([]);
    const manual = await request(org, t.id, at(13 * MIN));
    expect(manual).toEqual(expect.any(String));
  });
});
