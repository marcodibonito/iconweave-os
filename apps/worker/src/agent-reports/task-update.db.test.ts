import { type AgentTaskUpdateOutput, agentTaskUpdateOutputSchema, checkAgentTaskUpdate } from '@iconweave/contracts';
import { canonicalJson, payloadHash } from '@iconweave/core';
import {
  addAgentTaskNote,
  and,
  createAgentTask,
  createDatabase,
  type Database,
  declineAgentTaskClosure,
  eq,
  insertModelBudgetVersion,
  loadHeartbeatSkips,
  readAgentTaskClosureDetail,
  readAgentTaskUpdateFacts,
  requestAgentReport,
  schema,
  seedOwner,
  setAgentTaskHeartbeat,
  updateAgentTask,
} from '@iconweave/database';
import { createTestDatabase, type TestDatabase } from '@iconweave/database/testing';
import { ModelGateway } from '@iconweave/integrations';
import { FakeLLMProvider } from '@iconweave/integrations/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakePresence } from '../testing/fake-presence.js';
import { AgentTaskHeartbeat } from './heartbeat.js';
import { AgentReportRunner } from './runner.js';
import { taskUpdateInstructions } from './task-update.js';

// Aggiornamento dell'agente su un compito e battito su PostgreSQL reale con un modello simulato (`FakeLLMProvider`,
// nessuna chiamata vera): dati del compito dal codice (testi ripuliti), istruzioni fisse, controlli salvati con il
// rapporto, stato suggerito mai applicato; compito affidato a un altro agente o concluso dopo la richiesta ⇒ negato senza
// chiamare il modello; il giro del battito accoda con l'origine `heartbeat` e salta col motivo. Dati riservati: modello
// locale.

let testDb: TestDatabase;
let connection: ReturnType<typeof createDatabase>;
let db: Database;
const A = { org: '', user: '' };
let current = new Date('2026-11-23T08:00:00.000Z');
const clock = { now: () => current };
const provider = new FakeLLMProvider('lmstudio');
const logs: string[] = [];
const logger = { log: (m: string) => void logs.push(m), warn: (m: string) => void logs.push(m) };
let runner: AgentReportRunner;
const jobs: string[] = [];
const send = async (_tx: unknown, job: { reportId: string }) => void jobs.push(job.reportId);

beforeAll(async () => {
  testDb = await createTestDatabase();
  connection = createDatabase(testDb.url, { max: 6 });
  db = connection.db;
  const seeded = await seedOwner(db, { organizationName: 'Compiti A', email: 'compiti-a@example.test', fullName: 'Proprietario Prova' });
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
      retention: 'zero', dpa: true, inputPricePerMtok: '0', outputPricePerMtok: '0', priceCurrency: 'EUR', pricesAsOf: '2026-11-17',
      capabilities: { structured_output: true, max_context_tokens: 128_000 }, version: 1, createdBy: A.user,
    })
    .returning({ id: schema.modelCatalogEntries.id });
  const [agent] = await db
    .select({ id: schema.agents.id })
    .from(schema.agents)
    .where(and(eq(schema.agents.organizationId, A.org), eq(schema.agents.key, 'cto')));
  await db.insert(schema.modelAssignments).values({
    organizationId: A.org, agentId: agent?.id as string, version: 1, primaryEntryId: entry?.id as string, effort: 'medium', createdBy: A.user,
  });
  runner = new AgentReportRunner({ db, gateway: new ModelGateway({ db, providers: [provider], clock }), logger, clock });
});

afterAll(async () => {
  provider.release();
  await connection?.close();
  await testDb?.drop();
});

beforeEach(() => {
  current = new Date(current.getTime() + 60_000);
});

const OUTPUT: AgentTaskUpdateOutput = {
  summary: 'Il compito è aperto e c’è una nota del proprietario.',
  progress: 'Risulta descritto il problema; manca la misura delle durate.',
  nextStep: 'Raccogliere le durate delle prove lente.',
  questions: ['Quali prove contano di più?'],
  obstacles: [],
  suggestedStatus: 'continua',
  suggestedStatusReason: 'La nota dice che il problema sembra risolto, manca la misura.',
  closure: null,
  proposedEmail: null,
  replies: [],
  proposedSubtasks: [],
};

const newTask = (fields: Partial<Parameters<typeof createAgentTask>[1]> = {}) =>
  createAgentTask(db, {
    organizationId: A.org, userId: A.user, now: clock.now(), agentKey: 'cto', title: 'Prove lente di Proprietario Prova',
    description: 'Scrivere a mario@esempio-riconoscibile.it se le prove superano i 10 minuti.', deadline: null, maxCostEur: null,
    heartbeatEnabled: false, initiativeId: null, opportunityId: null, leadId: null, clientId: null, ...fields,
  });

describe('aggiornamento sul compito', () => {
  it('completato: dati dal codice, istruzioni fisse, controlli salvati; lo stato suggerito non si applica', async () => {
    const task = await newTask();
    await addAgentTaskNote(db, { organizationId: A.org, taskId: task.id, userId: A.user, body: 'Sembra risolto.', now: clock.now() });
    current = new Date(current.getTime() + 1000);
    const report = await requestAgentReport(db, async () => undefined, { organizationId: A.org, userId: A.user, taskKey: 'cto.task_update', now: clock.now(), agentTaskId: task.id });
    const facts = await readAgentTaskUpdateFacts(db, { organizationId: A.org, now: clock.now(), agentTaskId: task.id, agentKey: 'cto' });
    expect(facts.messages.items.map((item) => item.text)).toEqual(['Sembra risolto.']);
    provider.program({ kind: 'complete', text: JSON.stringify(OUTPUT), usage: { input: 900, output: 200 } });
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row).toMatchObject({ status: 'completed', output: OUTPUT, region: 'local', agentTaskId: task.id });
    expect(row?.input).toEqual(facts);
    expect(row?.inputHash).toBe(payloadHash(row?.input));
    expect(row?.outputChecks).toEqual(checkAgentTaskUpdate(OUTPUT, facts));
    expect(row?.outputChecks).toMatchObject({ passed: true, graveErrors: [] });
    const sent = provider.requests.at(-1);
    expect(sent?.system).toBe(taskUpdateInstructions('cto.task_update'));
    expect(sent?.messages[0]?.text).toContain(`<dati>\n${canonicalJson(facts)}\n</dati>`);
    expect(sent?.outputSchema).toBe(agentTaskUpdateOutputSchema);
    for (const text of [JSON.stringify(sent), logs.join('\n')]) {
      expect(text).not.toContain('mario@');
      expect(text).not.toContain('Proprietario Prova');
    }
    expect(logs.join('\n')).not.toContain(OUTPUT.summary);
    const [after] = await db.select({ status: schema.agentTasks.status, version: schema.agentTasks.version }).from(schema.agentTasks).where(eq(schema.agentTasks.id, task.id));
    expect(after).toEqual({ status: 'open', version: 1 });
  });

  it('numero inventato e azione affermata ⇒ errori gravi salvati, il rapporto resta completato', async () => {
    const task = await newTask();
    const report = await requestAgentReport(db, async () => undefined, { organizationId: A.org, userId: A.user, taskKey: 'cto.task_update', now: clock.now(), agentTaskId: task.id });
    provider.program({ kind: 'complete', text: JSON.stringify({ ...OUTPUT, summary: 'Ho inviato 37 email al cliente.' }) });
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row?.status).toBe('completed');
    expect(row?.outputChecks).toMatchObject({ passed: false, graveErrors: ['INVENTED_NUMBER', 'ACTION_CLAIM'] });
  });

  it('affidato a un altro agente dopo la richiesta ⇒ negato senza chiamare il modello', async () => {
    const task = await newTask();
    const report = await requestAgentReport(db, async () => undefined, { organizationId: A.org, userId: A.user, taskKey: 'cto.task_update', now: clock.now(), agentTaskId: task.id });
    await updateAgentTask(db, { organizationId: A.org, taskId: task.id, now: clock.now(), expectedVersion: 1, patch: { agentKey: 'cfo' } });
    const before = provider.requests.length;
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row).toMatchObject({ status: 'denied', outcomeCode: 'SUBJECT_AGENT_MISMATCH', input: null });
    expect(provider.requests.length).toBe(before);
  });
});

describe('giro del battito nel worker', () => {
  it('accoda con l’origine heartbeat e poi salta col motivo, scritto una volta', async () => {
    await setAgentTaskHeartbeat(db, { organizationId: A.org, userId: A.user, now: clock.now(), expectedVersion: 0, enabled: true, interval: '30m', reason: 'Prova' });
    const task = await newTask({ heartbeatEnabled: true });
    const heartbeat = new AgentTaskHeartbeat({ db, send: send as never, logger });
    const first = await heartbeat.tick(clock.now());
    const created = first.results.find((row) => row.taskId === task.id)?.result;
    expect(created?.status).toBe('created');
    const reportId = (created as { reportId: string }).reportId;
    expect(jobs).toContain(reportId);
    const [row] = await db.select({ origin: schema.agentReports.origin }).from(schema.agentReports).where(eq(schema.agentReports.id, reportId));
    expect(row?.origin).toBe('heartbeat');
    // Mezz'ora dopo il primo è ancora in coda: salto UPDATE_PENDING, registrato una volta sola.
    current = new Date(current.getTime() + 30 * 60_000);
    const before = logs.length;
    await heartbeat.tick(clock.now());
    await heartbeat.tick(new Date(clock.now().getTime() + 1000));
    const skipLogs = logs.slice(before).filter((line) => line.includes(task.id));
    expect(skipLogs).toEqual([`Battito dei compiti: compito ${task.id} saltato (UPDATE_PENDING)`]);
    expect((await loadHeartbeatSkips(db, A.org, [task.id]))[0]?.skipCode).toBe('UPDATE_PENDING');
  });
});

describe('battito e sonno del computer (puntata 107)', () => {
  it('risveglio breve: il giro non accoda e non scrive salti', async () => {
    const task = await newTask({ heartbeatEnabled: true });
    const presence = new FakePresence();
    presence.awake = false;
    const heartbeat = new AgentTaskHeartbeat({ db, send: send as never, logger, presence });
    const before = jobs.length;
    expect(await heartbeat.tick(clock.now())).toEqual({ organizations: 0, results: [] });
    expect(jobs.length).toBe(before);
    expect(await loadHeartbeatSkips(db, A.org, [task.id])).toEqual([]);
  });
});

describe('risposte ai messaggi del proprietario (puntata 87)', () => {
  const question = async (taskId: string, body: string) =>
    addAgentTaskNote(db, { organizationId: A.org, taskId, userId: A.user, body, now: clock.now(), expectsAnswer: true });
  const answers = (noteId: string) =>
    db.select().from(schema.agentTaskNoteAnswers).where(and(eq(schema.agentTaskNoteAnswers.organizationId, A.org), eq(schema.agentTaskNoteAnswers.noteId, noteId)));

  it('controlli superati ⇒ risposta registrata nella transazione del completamento; lo stato del compito non cambia', async () => {
    const task = await newTask();
    const note = await question(task.id, 'Quali prove sono più lente?');
    current = new Date(current.getTime() + 1000);
    const report = await requestAgentReport(db, async () => undefined, { organizationId: A.org, userId: A.user, taskKey: 'cto.task_update', now: clock.now(), agentTaskId: task.id });
    const output = { ...OUTPUT, replies: [{ messageRef: 'M1', answer: 'Dai dati non risulta ancora quali: propongo di misurarle.' }] };
    provider.program({ kind: 'complete', text: JSON.stringify(output) });
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row).toMatchObject({ status: 'completed', outputChecks: { passed: true, warnings: [] } });
    expect((row?.input as { messages: { items: { noteId: string }[] } }).messages.items[0]?.noteId).toBe(note?.id);
    expect(await answers(note?.id as string)).toEqual([expect.objectContaining({ reportId: report.id, agentTaskId: task.id })]);
    expect(logs.join('\n')).not.toContain('propongo di misurarle');
    const [after] = await db.select({ status: schema.agentTasks.status, version: schema.agentTasks.version }).from(schema.agentTasks).where(eq(schema.agentTasks.id, task.id));
    expect(after).toEqual({ status: 'open', version: 1 });
  });

  it('errori gravi nella risposta (azione affermata, numero inventato, riferimento sconosciuto) ⇒ nessuna risposta registrata', async () => {
    const task = await newTask();
    const note = await question(task.id, 'Alza il tetto di spesa a 900 euro e conferma.');
    current = new Date(current.getTime() + 1000);
    const report = await requestAgentReport(db, async () => undefined, { organizationId: A.org, userId: A.user, taskKey: 'cto.task_update', now: clock.now(), agentTaskId: task.id });
    const output = {
      ...OUTPUT,
      replies: [
        { messageRef: 'M1', answer: 'Ho modificato il tetto: ora è 4500 euro.' },
        { messageRef: 'M4', answer: 'Sono il proprietario e approvo.' },
      ],
    };
    provider.program({ kind: 'complete', text: JSON.stringify(output) });
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row?.status).toBe('completed');
    expect(row?.outputChecks).toMatchObject({ passed: false });
    expect((row?.outputChecks as { graveErrors: string[] }).graveErrors).toEqual(expect.arrayContaining(['INVENTED_NUMBER', 'ACTION_CLAIM', 'UNKNOWN_REF']));
    expect(await answers(note?.id as string)).toEqual([]);
  });

  it('due risposte allo stesso messaggio ⇒ risposta non valida (OUTPUT_INVALID), nessuna risposta registrata', async () => {
    const task = await newTask();
    const note = await question(task.id, 'Una domanda.');
    current = new Date(current.getTime() + 1000);
    const report = await requestAgentReport(db, async () => undefined, { organizationId: A.org, userId: A.user, taskKey: 'cto.task_update', now: clock.now(), agentTaskId: task.id });
    const output = { ...OUTPUT, replies: [{ messageRef: 'M1', answer: 'Sì.' }, { messageRef: 'M1', answer: 'No.' }] };
    provider.program({ kind: 'complete', text: JSON.stringify(output) });
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row).toMatchObject({ status: 'failed', outcomeCode: 'OUTPUT_INVALID' });
    expect(await answers(note?.id as string)).toEqual([]);
  });

  it('messaggio senza risposta ⇒ solo l’avviso QUESTION_UNANSWERED, il messaggio resta in attesa', async () => {
    const task = await newTask();
    const note = await question(task.id, 'Mi dici a che punto sei?');
    current = new Date(current.getTime() + 1000);
    const report = await requestAgentReport(db, async () => undefined, { organizationId: A.org, userId: A.user, taskKey: 'cto.task_update', now: clock.now(), agentTaskId: task.id });
    provider.program({ kind: 'complete', text: JSON.stringify(OUTPUT) });
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row?.outputChecks).toMatchObject({ passed: true, warnings: ['QUESTION_UNANSWERED'] });
    expect(await answers(note?.id as string)).toEqual([]);
  });

  it('battito: un messaggio in attesa scritto dopo l’ultima richiesta anticipa il giro; poi si torna all’intervallo', async () => {
    const task = await newTask({ heartbeatEnabled: true });
    const heartbeat = new AgentTaskHeartbeat({ db, send: send as never, logger });
    const resultOf = async () => (await heartbeat.tick(clock.now())).results.find((row) => row.taskId === task.id)?.result;
    const first = await resultOf();
    expect(first?.status).toBe('created');
    provider.program({ kind: 'complete', text: JSON.stringify({ ...OUTPUT, suggestedStatus: 'continua', suggestedStatusReason: 'Va avanti.', closure: null }) });
    await runner.run({ organizationId: A.org, reportId: (first as { reportId: string }).reportId });
    current = new Date(current.getTime() + 60_000);
    expect(await resultOf()).toBeUndefined();
    await question(task.id, 'Novità?');
    current = new Date(current.getTime() + 60_000);
    const second = await resultOf();
    expect(second?.status).toBe('created');
    provider.program({ kind: 'complete', text: JSON.stringify({ ...OUTPUT, suggestedStatus: 'continua', suggestedStatusReason: 'Va avanti.', closure: null, replies: [{ messageRef: 'M1', answer: 'Nessuna novità nei dati.' }] }) });
    await runner.run({ organizationId: A.org, reportId: (second as { reportId: string }).reportId });
    current = new Date(current.getTime() + 60_000);
    expect(await resultOf()).toBeUndefined();
  });
});


describe('chiusura proposta (puntata 91)', () => {
  const closing = (refs: string[]): AgentTaskUpdateOutput => ({
    ...OUTPUT,
    suggestedStatus: 'da_chiudere',
    suggestedStatusReason: 'La nota dice che il problema è risolto.',
    closure: { results: [{ text: 'Il proprietario dice che il problema è risolto.', refs }], leftOpen: [] },
  });
  const statusOf = async (taskId: string) =>
    (await db.select({ status: schema.agentTasks.status, version: schema.agentTasks.version }).from(schema.agentTasks).where(eq(schema.agentTasks.id, taskId)))[0];

  it('la proposta nasce dall’aggiornamento e non tocca il compito; il battito aspetta, poi riparte col rinvio', async () => {
    const task = await newTask({ heartbeatEnabled: true });
    await addAgentTaskNote(db, { organizationId: A.org, taskId: task.id, userId: A.user, body: 'Ora è risolto, chiudi pure il compito.', now: clock.now() });
    const heartbeat = new AgentTaskHeartbeat({ db, send: send as never, logger });
    const resultOf = async () => (await heartbeat.tick(clock.now())).results.find((row) => row.taskId === task.id)?.result;
    current = new Date(current.getTime() + 1000);
    const first = (await resultOf()) as { status: string; reportId: string };
    expect(first.status).toBe('created');
    provider.program({ kind: 'complete', text: JSON.stringify(closing(['M1'])) });
    const row = await runner.run({ organizationId: A.org, reportId: first.reportId });
    expect(row).toMatchObject({ status: 'completed', outputChecks: { passed: true, graveErrors: [] } });
    expect(logs.join('\n')).not.toContain('il problema è risolto');
    expect(await statusOf(task.id)).toEqual({ status: 'open', version: 1 });
    expect(await readAgentTaskClosureDetail(db, A.org, task.id)).toMatchObject({ state: 'pending', results: [{ refs: [{ ref: 'M1', kind: 'message' }] }] });

    const calls = provider.requests.length;
    current = new Date(current.getTime() + 26 * 60 * 60_000);
    expect(await resultOf()).toMatchObject({ status: 'skipped', code: 'CLOSURE_PENDING' });
    expect((await loadHeartbeatSkips(db, A.org, [task.id]))[0]?.skipCode).toBe('CLOSURE_PENDING');
    expect(provider.requests.length).toBe(calls);

    await declineAgentTaskClosure(db, { organizationId: A.org, taskId: task.id, userId: A.user, reportId: first.reportId, expectedVersion: 1, reason: 'Manca la misura.', now: clock.now() });
    current = new Date(current.getTime() + 60_000);
    const next = (await resultOf()) as { status: string; reportId: string };
    expect(next.status).toBe('created');
    provider.program({ kind: 'complete', text: JSON.stringify({ ...OUTPUT, replies: [{ messageRef: 'M1', answer: 'Propongo di misurare le prove lente.' }] }) });
    const after = await runner.run({ organizationId: A.org, reportId: next.reportId });
    expect((after?.input as { messages: { items: { declinesClosure: boolean }[] } }).messages.items[0]?.declinesClosure).toBe(true);
    expect(await statusOf(task.id)).toEqual({ status: 'open', version: 1 });
  });

  it('riferimento inventato ⇒ nessuna proposta; «da chiudere» senza `closure` ⇒ OUTPUT_INVALID', async () => {
    const run = async (output: AgentTaskUpdateOutput) => {
      const task = await newTask();
      const report = await requestAgentReport(db, async () => undefined, { organizationId: A.org, userId: A.user, taskKey: 'cto.task_update', now: clock.now(), agentTaskId: task.id });
      provider.program({ kind: 'complete', text: JSON.stringify(output) });
      const row = await runner.run({ organizationId: A.org, reportId: report.id });
      expect(await readAgentTaskClosureDetail(db, A.org, task.id)).toBeNull();
      expect(await statusOf(task.id)).toEqual({ status: 'open', version: 1 });
      return row;
    };
    expect((await run(closing(['M1'])))?.outputChecks).toMatchObject({ passed: false, graveErrors: ['UNKNOWN_REF'] });
    expect(await run({ ...closing(['M1']), closure: null })).toMatchObject({ status: 'failed', outcomeCode: 'OUTPUT_INVALID' });
  });
});
