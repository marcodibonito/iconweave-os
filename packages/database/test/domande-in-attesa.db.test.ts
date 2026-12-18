import { AGENT_TASK_UPDATE_LIMITS, type AgentTaskUpdateOutput, agentTaskUpdateFactsSchema, checkAgentTaskUpdate } from '@iconweave/contracts';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addAgentTaskNote,
  AGENT_TASK_UPDATE_FACTS_MAX_BYTES,
  AgentTaskError,
  answerAgentTaskQuestions,
  claimAgentReport,
  createAgentTask,
  createDatabase,
  type Database,
  finishAgentReport,
  finishModelCall,
  insertModelBudgetVersion,
  listAgentTaskNotes,
  readAgentTaskNotices,
  readAgentTaskUpdateFacts,
  readOpenAgentTaskQuestions,
  recordStartedModelCall,
  requestAgentReport,
  runAgentTaskHeartbeatTick,
  setAgentTaskHeartbeat,
  updateAgentTask,
} from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Il compito che aspetta il proprietario (migrazione 0080, puntata 98) su PostgreSQL reale. Il caso vero: lo stesso
// aggiornamento, con le stesse cinque domande, chiesto quattro volte in sei giorni senza nessuna risposta.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;

const T0 = new Date('2026-12-12T09:00:00.000Z');
const BEFORE = new Date('2026-12-01T09:00:00.000Z');
const MIN = 60_000;
const HOUR = 60 * MIN;
const at = (ms: number) => new Date(T0.getTime() + ms);
const noSend = async () => undefined;
let counter = 0;

const QUESTIONS = ['Quale zona guardiamo?', 'Quale fascia di prezzo?', 'Quanti concorrenti?', 'Entro quando serve?', 'Chi legge il risultato?'];
const OUTPUT: AgentTaskUpdateOutput = {
  summary: 'Il compito è in corso.',
  progress: 'Risulta descritto il problema.',
  nextStep: 'Raccogliere le fonti.',
  questions: QUESTIONS,
  obstacles: [],
  suggestedStatus: 'continua',
  suggestedStatusReason: 'Il lavoro va avanti.',
  closure: null,
  proposedEmail: null,
  replies: [],
  proposedSubtasks: [],
};
const QUIET: AgentTaskUpdateOutput = { ...OUTPUT, questions: [] };

/** Azienda con il battito ogni ora e un compito dell'R&D con la scadenza già passata, come quello vero. */
async function setup(name: string) {
  counter += 1;
  const { organizationId: org, userId: user } = await seedOwner(db, { organizationName: `Domande ${name} ${counter}`, email: `domande-${counter}@example.test`, fullName: `Utente ${name}` });
  const [agent] = await sql`select id from agents where organization_id = ${org} and key = 'rnd'`;
  const budget = await insertModelBudgetVersion(db, {
    organizationId: org, userId: user, version: 1, monthlyLimitEur: '100.00', dailyLimitEur: '50.00', perCallLimitEur: '10.00', usdEurRate: '0.92', alertThresholds: [],
    reason: 'Tetto di prova', now: BEFORE,
  });
  const [entry] = await sql`
    insert into model_catalog_entries (organization_id, key, label, route, model_id, route_config, retention, dpa, input_price_per_mtok, output_price_per_mtok,
      price_currency, prices_as_of, capabilities, version, created_by, created_at, updated_at)
    values (${org}, 'voce', 'Modello', 'lmstudio', 'locale', '{}'::jsonb, 'zero', true, '0', '0', 'EUR', '2026-11-17',
      '{"structured_output": true, "max_context_tokens": 128000}'::jsonb, 1, ${user}, ${BEFORE}, ${BEFORE}) returning id`;
  const [assignment] = await sql`insert into model_assignments (organization_id, agent_id, version, primary_entry_id, effort, created_by, created_at)
    values (${org}, ${agent?.id}, 1, ${entry?.id}, 'medium', ${user}, ${BEFORE}) returning id`;
  await setAgentTaskHeartbeat(db, { organizationId: org, userId: user, now: BEFORE, expectedVersion: 0, enabled: true, interval: '1h', reason: 'Prova' });
  const task = await createAgentTask(db, {
    organizationId: org, userId: user, now: BEFORE, agentKey: 'rnd', title: 'Analisi di mercato', description: 'Guardare il mercato.', deadline: '2026-12-01', maxCostEur: null,
    heartbeatEnabled: true, initiativeId: null, opportunityId: null, leadId: null, clientId: null, mayProposeEmail: false,
  });

  /** Presa in carico e completamento un minuto dopo la richiesta. */
  const complete = async (reportId: string, output: AgentTaskUpdateOutput, checks?: { passed: boolean }) => {
    const [row] = await sql`select agent_task_id, requested_at from agent_reports where id = ${reportId}`;
    const requestedAt = new Date(row?.requested_at as string);
    const finishedAt = new Date(requestedAt.getTime() + MIN);
    const facts = await readAgentTaskUpdateFacts(db, { organizationId: org, now: finishedAt, agentTaskId: task.id, agentKey: 'rnd', requestedAt });
    await claimAgentReport(db, { organizationId: org, reportId, input: facts as never, now: requestedAt });
    const callId = await recordStartedModelCall(db, {
      organizationId: org, agentKey: 'rnd', taskKey: 'rnd.task_update', now: requestedAt, reservation: { budgetVersionId: budget.id, reservedEur: '0.0000' },
      target: {
        agentId: agent?.id as string, dataClass: 'confidential', assignmentId: assignment?.id as string, entryId: entry?.id as string, route: 'lmstudio', modelId: 'locale',
        region: 'local', overrideId: null, attempt: 1,
      },
    });
    await finishModelCall(db, {
      organizationId: org, callId, startedAt: requestedAt, finishedAt, costEur: '0.0000',
      outcome: { status: 'completed', usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0, estimatedCost: '0.0000', currency: 'EUR' } },
    });
    await finishAgentReport(db, {
      organizationId: org, reportId, now: finishedAt,
      outcome: {
        status: 'completed', output, modelCallIds: [callId], modelEntryId: entry?.id as string, region: 'local', forced: false, estimatedCost: '0.0000', currency: 'EUR',
        outputChecks: { ...checkAgentTaskUpdate(output, facts), ...checks } as never,
      },
    });
  };
  const manual = async (when: Date, output: AgentTaskUpdateOutput = OUTPUT, checks?: { passed: boolean }) => {
    const report = await requestAgentReport(db, noSend, { organizationId: org, taskKey: 'rnd.task_update', now: when, userId: user, agentTaskId: task.id });
    await complete(report.id, output, checks);
    return report.id;
  };
  /** Un giro del battito; l'aggiornamento creato si completa subito. */
  const tick = async (when: Date, output: AgentTaskUpdateOutput = OUTPUT) => {
    const { results } = await runAgentTaskHeartbeatTick(db, noSend, { now: when, onError: (_, error) => { throw error; } });
    const result = results.find((row) => row.organizationId === org && row.taskId === task.id)?.result;
    if (result?.status === 'created') await complete(result.reportId, output);
    return result?.status === 'skipped' ? result.code : (result?.status ?? 'non dovuto');
  };
  const note = (when: Date, body: string, replyToReportId: string | null = null, expectsAnswer = false) =>
    addAgentTaskNote(db, { organizationId: org, taskId: task.id, userId: user, body, now: when, replyToReportId, expectsAnswer });
  const edit = (when: Date, expectedVersion: number) =>
    updateAgentTask(db, { organizationId: org, taskId: task.id, now: when, expectedVersion, patch: { deadline: '2026-12-31' } });
  const skipRow = async () => (await sql`select skip_code, since from agent_task_heartbeat_skips where agent_task_id = ${task.id}`)[0];
  const requested = async () => Number((await sql`select count(*) as n from agent_reports where agent_task_id = ${task.id}`)[0]?.n);
  const answer = (when: Date, reportId: string, answers: { index: number; text: string }[], text: string | null = null) =>
    answerAgentTaskQuestions(db, { organizationId: org, taskId: task.id, userId: user, reportId, answers, note: text, now: when });
  const open = async () => (await readOpenAgentTaskQuestions(db, org, { taskIds: [task.id] }))[0] ?? null;
  /** Domande chieste alle 09:00 e battito fermo un'ora dopo. */
  const stop = async () => {
    const reportId = await manual(T0);
    expect(await tick(at(HOUR))).toBe('QUESTIONS_PENDING');
    return reportId;
  };
  return { org, user, task, manual, tick, note, edit, skipRow, requested, complete, answer, open, stop };
}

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
  it('cinque domande senza risposta: in sei giorni un aggiornamento solo, e il motivo resta scritto', async () => {
    const b = await setup('Vero');
    const codes: string[] = [];
    // un giro ogni dieci minuti, per sei giorni
    for (let minute = 0; minute <= 6 * 24 * 60; minute += 10) {
      const outcome = await b.tick(at(minute * MIN));
      if (outcome !== codes.at(-1)) codes.push(outcome);
    }
    expect(await b.requested()).toBe(1);
    expect(codes).toEqual(['created', 'non dovuto', 'QUESTIONS_PENDING']);
    expect(await b.skipRow()).toMatchObject({ skip_code: 'QUESTIONS_PENDING', since: at(HOUR) });
  }, 60_000);
});

describe('il battito riparte', () => {
  it('con le risposte dal riquadro: al giro dopo, una volta sola; con domande nuove si ferma di nuovo', async () => {
    const b = await setup('Risposte');
    const reportId = await b.stop();
    const note = await b.answer(at(HOUR + 5 * MIN), reportId, [{ index: 0, text: 'La provincia.' }]);
    expect(note).toMatchObject({ replyToReportId: reportId, expectsAnswer: false, declinesClosure: false });
    expect(await b.open()).toBeNull();
    // Il motivo scritto sparisce e l'aggiornamento parte al giro dopo, senza aspettare l'intervallo.
    expect(await b.tick(at(HOUR + 6 * MIN), { ...OUTPUT, questions: ['Quale quartiere?'] })).toBe('created');
    expect(await b.skipRow()).toMatchObject({ skip_code: null });
    expect(await b.tick(at(HOUR + 8 * MIN))).toBe('non dovuto');
    expect(await b.tick(at(3 * HOUR))).toBe('QUESTIONS_PENDING');
    expect(await b.tick(at(72 * HOUR))).toBe('QUESTIONS_PENDING');
    expect(await b.requested()).toBe(2);
    // Il compito non è cambiato: né stato né versione.
    expect((await sql`select status, version from agent_tasks where id = ${b.task.id}`)[0]).toEqual({ status: 'open', version: 1 });
  });

  it('con «Rispondi»: un messaggio che risponde all’aggiornamento con domande vale lo stesso', async () => {
    const b = await setup('Rispondi');
    const reportId = await b.stop();
    await b.note(at(HOUR + 5 * MIN), 'La provincia, entro gennaio.', reportId);
    expect(await b.tick(at(HOUR + 6 * MIN), QUIET)).toBe('created');
    expect(await b.tick(at(HOUR + 8 * MIN))).toBe('non dovuto');
  });

  it('una nota qualsiasi chiude le domande, ma non anticipa il giro; una risposta a un aggiornamento senza domande nemmeno', async () => {
    const b = await setup('Nota');
    await b.stop();
    await b.note(at(HOUR + 5 * MIN), 'Ci penso.');
    // L'intervallo era già passato: il battito non aspetta più e riparte.
    const quiet = await b.tick(at(HOUR + 6 * MIN), QUIET);
    expect(quiet).toBe('created');
    const [last] = await sql`select id from agent_reports where agent_task_id = ${b.task.id} order by requested_at desc limit 1`;
    await b.note(at(HOUR + 10 * MIN), 'Bene così.', last?.id as string);
    await b.note(at(HOUR + 11 * MIN), 'Solo per sapere.');
    expect(await b.tick(at(HOUR + 12 * MIN))).toBe('non dovuto');
  });

  it('con una modifica del compito: riparte, e le domande restano segnalate finché non si risponde', async () => {
    const b = await setup('Modifica');
    await b.stop();
    await b.edit(at(2 * HOUR), 1);
    expect(await b.open()).toMatchObject({ readTaskVersion: 1, taskVersion: 2 });
    expect(await b.tick(at(2 * HOUR + MIN))).toBe('created');
    // Stesse domande sul compito nuovo: si ferma di nuovo.
    expect(await b.open()).toMatchObject({ readTaskVersion: 2, taskVersion: 2 });
    expect(await b.tick(at(4 * HOUR))).toBe('QUESTIONS_PENDING');
    expect(await b.tick(at(100 * HOUR))).toBe('QUESTIONS_PENDING');
    expect(await b.requested()).toBe(2);
  });

  it('con un aggiornamento a mano, sempre ammesso: senza domande il motivo sparisce al giro dopo', async () => {
    const b = await setup('Mano');
    await b.stop();
    await b.manual(at(2 * HOUR), QUIET);
    expect(await b.skipRow()).toMatchObject({ skip_code: 'QUESTIONS_PENDING' });
    expect(await b.tick(at(2 * HOUR + 2 * MIN))).toBe('non dovuto');
    expect(await b.skipRow()).toMatchObject({ skip_code: null });
  });

  it('domande con i controlli non superati non fermano nulla', async () => {
    const b = await setup('Controlli');
    await b.manual(T0, OUTPUT, { passed: false });
    expect(await b.tick(at(25 * HOUR), QUIET)).toBe('created');
  });
});

describe('sotto il lock e negli avvisi', () => {
  it('un giro che ha letto prima delle domande non chiede: il controllo si rifà sotto il lock', async () => {
    const b = await setup('Corsa');
    await b.manual(T0);
    const [heartbeat] = await sql`select id from agent_task_heartbeat_versions where organization_id = ${b.org}`;
    const request = (when: Date) =>
      requestAgentReport(db, noSend, {
        organizationId: b.org, taskKey: 'rnd.task_update', now: when, origin: 'heartbeat', agentTaskId: b.task.id, heartbeatVersionId: heartbeat?.id as string, interval: '1h',
      });
    await expect(request(at(30 * HOUR))).rejects.toMatchObject({ code: 'AGENT_REPORT_HEARTBEAT_NOT_DUE' });
    expect(await b.requested()).toBe(1);
  });

  it('due giri insieme dopo la risposta ⇒ un solo aggiornamento', async () => {
    const b = await setup('Giri');
    const reportId = await b.stop();
    await b.answer(at(HOUR + 5 * MIN), reportId, [{ index: 1, text: 'Media.' }]);
    await Promise.all([1, 2].map(() => runAgentTaskHeartbeatTick(db, noSend, { now: at(HOUR + 6 * MIN), onError: (_, error) => { throw error; } })));
    expect(await b.requested()).toBe(2);
  });

  it('l’avviso resta quello delle domande, mai quello del battito fermo', async () => {
    const b = await setup('Avvisi');
    const reportId = await b.stop();
    const notices = await readAgentTaskNotices(db, { organizationId: b.org, now: at(10 * HOUR) });
    expect(notices.questionReportIds).toEqual([reportId]);
    expect(notices.stoppedHeartbeats).toEqual([]);
  });
});

describe('risposte', () => {
  it('le domande vengono dal rapporto salvato, in fila, con «Senza risposta» per le altre', async () => {
    const b = await setup('Testo');
    const reportId = await b.manual(T0);
    const note = await b.answer(at(2 * MIN), reportId, [{ index: 4, text: 'Io.' }, { index: 1, text: 'Media.' }], 'Grazie.');
    expect(note?.body).toBe(
      [
        'Risposte alle tue domande.',
        ...QUESTIONS.map((question, index) => `${index + 1}. Domanda: ${question}\n${index === 1 ? 'Risposta: Media.' : index === 4 ? 'Risposta: Io.' : 'Senza risposta.'}`),
        'Nota: Grazie.',
      ].join('\n\n'),
    );
  });

  it('rifiutate: aggiornamento senza domande aperte, risposte sbagliate, compito concluso o di un’altra azienda', async () => {
    const b = await setup('Rifiuti');
    const other = await setup('Altra');
    const first = await b.manual(T0);
    const second = await b.manual(at(5 * MIN));
    const one = [{ index: 0, text: 'Sì' }];
    const code = (promise: Promise<unknown>) => promise.then(() => 'ok', (error: unknown) => (error instanceof AgentTaskError ? `${error.code}:${error.field}` : String(error)));
    expect(await code(b.answer(at(7 * MIN), first, one))).toBe('AGENT_TASK_QUESTIONS_NOT_OPEN:reportId');
    expect(await code(b.answer(at(7 * MIN), second, [{ index: 5, text: 'Sì' }]))).toBe('AGENT_TASK_ANSWERS_INVALID:answers.0.index');
    expect(await code(b.answer(at(7 * MIN), second, []))).toBe('AGENT_TASK_ANSWERS_INVALID:answers');
    expect(await answerAgentTaskQuestions(db, { organizationId: other.org, taskId: b.task.id, userId: other.user, reportId: second, answers: one, now: at(7 * MIN) })).toBeNull();
    expect((await listAgentTaskNotes(db, { organizationId: b.org, taskId: b.task.id, limit: 10, offset: 0 })).total).toBe(0);
    expect(await code(b.answer(at(7 * MIN), second, one))).toBe('ok');
    expect(await code(b.answer(at(8 * MIN), second, one))).toBe('AGENT_TASK_QUESTIONS_NOT_OPEN:reportId');
  });

  it('in corsa ne vince una', async () => {
    const b = await setup('Insieme');
    const reportId = await b.manual(T0);
    const outcomes = await Promise.allSettled([1, 2, 3, 4].map((n) => b.answer(at(2 * MIN), reportId, [{ index: 0, text: `Risposta ${n}` }])));
    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
    for (const outcome of outcomes) if (outcome.status === 'rejected') expect(outcome.reason).toMatchObject({ code: 'AGENT_TASK_QUESTIONS_NOT_OPEN' });
    expect((await listAgentTaskNotes(db, { organizationId: b.org, taskId: b.task.id, limit: 10, offset: 0 })).total).toBe(1);
  });
});

describe('le risposte arrivano intere all’agente', () => {
  const facts = async (b: Awaited<ReturnType<typeof setup>>, now: Date) =>
    readAgentTaskUpdateFacts(db, { organizationId: b.org, now, agentTaskId: b.task.id, agentKey: 'rnd', requestedAt: now });

  it('cinque risposte lunghe oltre il tetto di un messaggio qualsiasi: nessuna si perde', async () => {
    const b = await setup('Intere');
    const reportId = await b.manual(T0);
    const marks = QUESTIONS.map((_, index) => ({ index, text: `${'parola '.repeat(90)}FINE${index}` }));
    await b.note(at(2 * MIN), 'x'.repeat(1500));
    const again = await b.manual(at(3 * MIN));
    expect(again).not.toBe(reportId);
    await b.answer(at(5 * MIN), again, marks);
    const data = await facts(b, at(6 * MIN));
    expect(agentTaskUpdateFactsSchema.safeParse(data).success).toBe(true);
    const [answers, plain] = data.messages.items;
    for (const index of marks.keys()) expect(answers?.text).toContain(`FINE${index}`);
    expect(answers).toMatchObject({ replyTo: 'U1', expectsAnswer: false });
    // Un messaggio qualsiasi resta al tetto di sempre.
    expect(plain?.text.length).toBeLessThanOrEqual(800);
  });

  it('caso peggiore: testi al massimo, segnaposto che allungano, dieci messaggi in attesa ⇒ le ultime risposte intere e i byte sotto il tetto', async () => {
    const b = await setup('Peggiore');
    const wide = { ...OUTPUT, summary: '漢'.repeat(AGENT_TASK_UPDATE_LIMITS.summary), nextStep: '漢'.repeat(AGENT_TASK_UPDATE_LIMITS.nextStep), questions: QUESTIONS.map((question) => `${question}${'漢'.repeat(200)}`) };
    let minute = 0;
    let last = '';
    for (let n = 0; n < 6; n += 1) {
      last = await b.manual(at((minute += 2) * MIN), wide);
      if (n < 5) await b.answer(at((minute += 2) * MIN), last, QUESTIONS.map((_, index) => ({ index, text: '漢'.repeat(400) })));
    }
    const money = QUESTIONS.map((_, index) => ({ index, text: `${'1€'.repeat(240)} FINE${index}` }));
    await b.answer(at((minute += 2) * MIN), last, money);
    for (let n = 0; n < 10; n += 1) await b.note(at((minute += 1) * MIN), '漢'.repeat(1000), null, true);
    const data = await facts(b, at((minute += 1) * MIN));
    expect(agentTaskUpdateFactsSchema.safeParse(data).success).toBe(true);
    const answers = data.messages.items.find((item) => item.text.startsWith('Risposte alle tue domande.') && item.text.includes('FINE4'));
    for (const index of money.keys()) expect(answers?.text).toContain(`FINE${index}`);
    expect(answers?.text.length).toBeGreaterThan(4000);
    expect(new TextEncoder().encode(JSON.stringify(data)).length).toBeLessThanOrEqual(AGENT_TASK_UPDATE_FACTS_MAX_BYTES);
    // I totali dicono quanti messaggi e aggiornamenti ci sono davvero.
    expect(data.messages).toMatchObject({ total: 16, waiting: 10 });
    expect(data.updates.total).toBe(6);
  });
});
