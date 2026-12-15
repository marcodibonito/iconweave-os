import { type AgentTaskProposedEmail, type AgentTaskUpdateOutput, MAIL_RESOURCE } from '@iconweave/contracts';
import {
  and,
  createAgentTask,
  createDatabase,
  type Database,
  eq,
  insertModelBudgetVersion,
  readAgentTaskActionProposals,
  requestAgentReport,
  schema,
  seedOwner,
  setAgentTaskHeartbeat,
  sql,
  transitionAgentTask,
  updateAgentTask,
} from '@iconweave/database';
import { createTestDatabase, type TestDatabase } from '@iconweave/database/testing';
import { changePolicy, currentPolicy, ModelGateway, setEmergencyStop } from '@iconweave/integrations';
import { FakeLLMProvider } from '@iconweave/integrations/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AgentTaskHeartbeat } from './heartbeat.js';
import { AgentReportRunner } from './runner.js';

// Email proposta dall'agente di un compito (puntata 85) su PostgreSQL reale, con il modello simulato e il Governor vero:
// creata come richiesta di consenso L2 sul testo esatto (nessuna riga nel registro, nulla parte), anche da un aggiornamento
// del battito; scartata col motivo in ogni altro caso, con il rapporto sempre completato: permesso spento (allora o
// durante la chiamata), riferimento sconosciuto, destinatari cambiati, controlli non superati, un'altra in attesa,
// compito non più attivo, capability mancante, arresto di emergenza; in coda col tetto giornaliero. Il testo non va nei log.

let testDb: TestDatabase;
let connection: ReturnType<typeof createDatabase>;
let db: Database;
const A = { org: '', user: '', lead: '', otherLead: '' };
let current = new Date('2026-12-11T08:00:00.000Z');
const clock = { now: () => current };
const provider = new FakeLLMProvider('lmstudio');
const logs: string[] = [];
const logger = { log: (m: string) => void logs.push(m), warn: (m: string) => void logs.push(m) };
let runner: AgentReportRunner;

const EMAIL: AgentTaskProposedEmail = {
  recipientRef: 'R1',
  subject: 'Una domanda sul vostro progetto',
  body: 'Buongiorno,\nci può dire quando è disponibile per una breve chiamata?\n\nIl team commerciale',
  reason: 'Serve sapere se il lead è ancora interessato.',
};
const OUTPUT = (email: AgentTaskProposedEmail | null = EMAIL): AgentTaskUpdateOutput => ({
  summary: 'Il compito è aperto.',
  progress: 'Manca una risposta del lead.',
  nextStep: 'Aspettare il tuo consenso sull’email.',
  questions: [],
  obstacles: [],
  suggestedStatus: 'continua',
  suggestedStatusReason: 'Va avanti.',
  closure: null,
  proposedEmail: email,
  replies: [],
  proposedSubtasks: [],
});

beforeAll(async () => {
  testDb = await createTestDatabase();
  connection = createDatabase(testDb.url, { max: 6 });
  db = connection.db;
  const seeded = await seedOwner(db, { organizationName: 'Azioni', email: 'azioni@example.test', fullName: 'Proprietario Prova' });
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
  for (const key of ['cmo', 'cfo']) {
    const [agent] = await db.select({ id: schema.agents.id }).from(schema.agents).where(and(eq(schema.agents.organizationId, A.org), eq(schema.agents.key, key)));
    await db.insert(schema.modelAssignments).values({
      organizationId: A.org, agentId: agent?.id as string, version: 1, primaryEntryId: entry?.id as string, effort: 'medium', createdBy: A.user,
    });
  }
  // Solo il CMO può chiedere l'invio (L2 sulla casella); il CFO no.
  const { version } = await currentPolicy(db, A.org);
  await changePolicy(db, {
    organizationId: A.org,
    actor: { kind: 'owner', userId: A.user },
    expectedVersion: version,
    command: {
      kind: 'grant',
      capability: { agentKey: 'cmo', operationType: 'mail.message.send', maxLevel: 'L2', allowedResources: [MAIL_RESOURCE], allowedRecipients: null, maxCostCentsPerAction: 0, expiresAt: null },
    },
    reason: 'Prova',
    evidence: 'Banco di prova',
    now: new Date('2026-12-01T00:00:00.000Z'),
  });
  const lead = await db.execute<{ id: string }>(sql`insert into leads (organization_id, source, received_at, legal_basis, email, company_name)
    values (${A.org}, 'manual', now(), 'prova', 'lead@nuovo.example', 'Nuovo') returning id`);
  A.lead = lead[0]?.id as string;
  const other = await db.execute<{ id: string }>(sql`insert into leads (organization_id, source, received_at, legal_basis, email)
    values (${A.org}, 'manual', now(), 'prova', 'secondo@lead.example') returning id`);
  A.otherLead = other[0]?.id as string;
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

const newTask = (fields: Partial<Parameters<typeof createAgentTask>[1]> = {}) =>
  createAgentTask(db, {
    organizationId: A.org, userId: A.user, now: clock.now(), agentKey: 'cmo', title: 'Ricontattare il lead',
    description: 'Capire se è ancora interessato.', deadline: null, maxCostEur: null, heartbeatEnabled: false, initiativeId: null,
    opportunityId: null, leadId: A.lead, clientId: null, mayProposeEmail: true, ...fields,
  });

/** Chiede un aggiornamento a mano e lo fa completare con la risposta indicata; `during` gira mentre il modello risponde. */
async function update(taskId: string, output: AgentTaskUpdateOutput, agentKey = 'cmo', during?: () => Promise<void>) {
  const report = await requestAgentReport(db, async () => undefined, {
    organizationId: A.org, userId: A.user, taskKey: `${agentKey}.task_update`, now: clock.now(), agentTaskId: taskId,
  });
  return runWith(report.id, output, during);
}

async function runWith(reportId: string, output: AgentTaskUpdateOutput, during?: () => Promise<void>) {
  if (!during) {
    provider.program({ kind: 'complete', text: JSON.stringify(output) });
    return runner.run({ organizationId: A.org, reportId });
  }
  const before = provider.requests.length;
  provider.program({ kind: 'hang', then: { kind: 'complete', text: JSON.stringify(output) } });
  const running = runner.run({ organizationId: A.org, reportId });
  for (let i = 0; i < 200 && provider.requests.length === before; i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
  await during();
  provider.release();
  return running;
}

async function proposalOf(reportId: string) {
  return (await readAgentTaskActionProposals(db, A.org, [reportId])).get(reportId) ?? null;
}

async function emailsOf(taskId: string) {
  return db.select().from(schema.outboundEmails).where(eq(schema.outboundEmails.agentTaskId, taskId));
}

describe('email proposta dall’agente', () => {
  it('creata come richiesta di consenso L2 sul testo esatto: nessuna riga nel registro, nulla parte, testo mai nei log', async () => {
    const task = await newTask();
    const row = await update(task.id, OUTPUT());
    expect(row?.status).toBe('completed');
    const proposal = await proposalOf(row?.id as string);
    expect(proposal).toMatchObject({ outcome: 'created', reasonCode: null, recipientRef: 'R1', approvalQueued: false });
    const [email] = await emailsOf(task.id);
    expect(email).toMatchObject({ origin: 'agent_task', agentKey: 'cmo', recipient: 'lead@nuovo.example', subject: EMAIL.subject, body: EMAIL.body, createdBy: A.user });
    const [approval] = await db.select().from(schema.approvals).where(eq(schema.approvals.id, email?.approvalId as string));
    expect(approval).toMatchObject({ status: 'PENDING', operationType: 'mail.message.send', riskLevel: 'L2', logicalActionId: `mail:send:${email?.id}` });
    expect(approval?.payload).toMatchObject({ to: ['lead@nuovo.example'], subject: EMAIL.subject, body: EMAIL.body });
    expect(await db.select().from(schema.externalActionLedger).where(eq(schema.externalActionLedger.organizationId, A.org))).toEqual([]);
    const [audit] = await db.select().from(schema.auditEvents).where(and(eq(schema.auditEvents.organizationId, A.org), eq(schema.auditEvents.kind, 'agent_action_proposed')));
    expect(audit).toMatchObject({ actorKind: 'agent', agentKey: 'cmo', ruleCode: 'EMAIL_CREATED' });
    // il modello non ha visto indirizzi; nei log né il testo né l'indirizzo
    expect(JSON.stringify(provider.requests.at(-1)?.messages)).not.toContain('lead@nuovo.example');
    expect(logs.join('\n')).not.toContain(EMAIL.body);
    expect(logs.join('\n')).not.toContain('lead@nuovo.example');
    const [after] = await db.select({ status: schema.agentTasks.status }).from(schema.agentTasks).where(eq(schema.agentTasks.id, task.id));
    expect(after?.status).toBe('open');
  });

  it('un’altra in attesa sullo stesso compito ⇒ scartata PENDING_EXISTS', async () => {
    const task = await newTask();
    await update(task.id, OUTPUT());
    const second = await update(task.id, OUTPUT());
    expect(second?.status).toBe('completed');
    expect(await proposalOf(second?.id as string)).toMatchObject({ outcome: 'discarded', reasonCode: 'PENDING_EXISTS' });
    expect(await emailsOf(task.id)).toHaveLength(1);
  });

  it('nessuna email proposta ⇒ nessun esito', async () => {
    const task = await newTask();
    const row = await update(task.id, OUTPUT(null));
    expect(await proposalOf(row?.id as string)).toBeNull();
  });

  it('permesso spento: senza destinatari nei dati, o spento durante la chiamata ⇒ PERMISSION_OFF', async () => {
    const off = await newTask({ mayProposeEmail: false });
    const row = await update(off.id, OUTPUT());
    expect((row?.input as { emailRecipients?: unknown })?.emailRecipients).toEqual({ fingerprint: null, items: [] });
    expect(await proposalOf(row?.id as string)).toMatchObject({ outcome: 'discarded', reasonCode: 'PERMISSION_OFF' });
    const on = await newTask();
    const during = await update(on.id, OUTPUT(), 'cmo', async () => {
      await updateAgentTask(db, { organizationId: A.org, taskId: on.id, now: clock.now(), expectedVersion: 1, patch: { mayProposeEmail: false } });
    });
    expect(await proposalOf(during?.id as string)).toMatchObject({ outcome: 'discarded', reasonCode: 'PERMISSION_OFF' });
    expect(await emailsOf(on.id)).toEqual([]);
  });

  it('riferimento sconosciuto, destinatari cambiati, controlli non superati ⇒ scartata col motivo', async () => {
    const unknown = await newTask();
    const r1 = await update(unknown.id, OUTPUT({ ...EMAIL, recipientRef: 'R9' }));
    expect(await proposalOf(r1?.id as string)).toMatchObject({ outcome: 'discarded', reasonCode: 'UNKNOWN_RECIPIENT', recipientRef: 'R9' });
    const moved = await newTask();
    const r2 = await update(moved.id, OUTPUT(), 'cmo', async () => {
      await updateAgentTask(db, { organizationId: A.org, taskId: moved.id, now: clock.now(), expectedVersion: 1, patch: { leadId: A.otherLead } });
    });
    expect(await proposalOf(r2?.id as string)).toMatchObject({ outcome: 'discarded', reasonCode: 'RECIPIENTS_CHANGED' });
    const priced = await newTask();
    const r3 = await update(priced.id, OUTPUT({ ...EMAIL, body: 'Le proponiamo un prezzo speciale con lo sconto del 20%.' }));
    expect(r3?.outputChecks).toMatchObject({ passed: false });
    expect(await proposalOf(r3?.id as string)).toMatchObject({ outcome: 'discarded', reasonCode: 'CHECKS_FAILED' });
    const address = await newTask();
    const r4 = await update(address.id, OUTPUT({ ...EMAIL, body: 'Risponda a commerciale@altro-dominio.example per favore.' }));
    expect(await proposalOf(r4?.id as string)).toMatchObject({ outcome: 'discarded', reasonCode: 'CHECKS_FAILED' });
    for (const t of [unknown, moved, priced, address]) expect(await emailsOf(t.id)).toEqual([]);
  });

  it('compito non più attivo durante la chiamata ⇒ TASK_NOT_ACTIVE', async () => {
    const task = await newTask();
    const row = await update(task.id, OUTPUT(), 'cmo', async () => {
      await transitionAgentTask(db, { organizationId: A.org, taskId: task.id, userId: A.user, now: clock.now(), to: 'blocked', expectedVersion: 1, reason: 'Fermo' });
    });
    expect(row?.status).toBe('completed');
    expect(await proposalOf(row?.id as string)).toMatchObject({ outcome: 'discarded', reasonCode: 'TASK_NOT_ACTIVE' });
  });

  it('senza capability d’invio per l’agente ⇒ CAPABILITY_DENIED col codice del Governor', async () => {
    const task = await newTask({ agentKey: 'cfo' });
    const row = await update(task.id, OUTPUT({ ...EMAIL, body: 'Buongiorno,\nci può dire quando è disponibile?\n\nL’amministrazione' }), 'cfo');
    expect(row?.status).toBe('completed');
    expect(await proposalOf(row?.id as string)).toMatchObject({ outcome: 'discarded', reasonCode: 'CAPABILITY_DENIED', ruleCode: 'CAPABILITY_MISSING' });
    expect(await emailsOf(task.id)).toEqual([]);
  });

  it('arresto di emergenza attivato durante la chiamata ⇒ EMERGENCY_STOP, nessuna richiesta', async () => {
    const task = await newTask();
    const row = await update(task.id, OUTPUT(), 'cmo', async () => {
      await setEmergencyStop(db, { organizationId: A.org, userId: A.user, active: true, reason: 'Prova', now: clock.now() });
    });
    await setEmergencyStop(db, { organizationId: A.org, userId: A.user, active: false, reason: 'Fine prova', now: clock.now() });
    expect(row?.status).toBe('completed');
    expect(await proposalOf(row?.id as string)).toMatchObject({ outcome: 'discarded', reasonCode: 'EMERGENCY_STOP', ruleCode: 'EMERGENCY_STOP' });
    expect(await emailsOf(task.id)).toEqual([]);
  });

  it('dal battito: stessa strada, a nome dell’autore del battito; con il tetto giornaliero raggiunto nasce in coda', async () => {
    const { version } = await currentPolicy(db, A.org);
    await changePolicy(db, {
      organizationId: A.org,
      actor: { kind: 'owner', userId: A.user },
      expectedVersion: version,
      command: { kind: 'set_daily_decision_cap', cap: 1 },
      reason: 'Una richiesta al giorno',
      evidence: 'Prova',
      now: clock.now(),
    });
    await setAgentTaskHeartbeat(db, { organizationId: A.org, userId: A.user, now: clock.now(), expectedVersion: 0, enabled: true, interval: '30m', reason: 'Prova' });
    const task = await newTask({ heartbeatEnabled: true });
    const heartbeat = new AgentTaskHeartbeat({ db, send: (async () => undefined) as never, logger });
    const tick = await heartbeat.tick(clock.now());
    const created = tick.results.find((r) => r.taskId === task.id)?.result as { status: string; reportId: string };
    expect(created.status).toBe('created');
    const row = await runWith(created.reportId, OUTPUT());
    expect(row?.origin).toBe('heartbeat');
    expect(await proposalOf(row?.id as string)).toMatchObject({ outcome: 'created', approvalQueued: true });
    const [email] = await emailsOf(task.id);
    const [approval] = await db.select().from(schema.approvals).where(eq(schema.approvals.id, email?.approvalId as string));
    expect(approval).toMatchObject({ status: 'PENDING', presentedAt: null });
  });
});
