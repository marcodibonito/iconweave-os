import { createHash, randomBytes } from 'node:crypto';
import { type AgentTaskUpdateOutput, checkAgentTaskUpdate } from '@iconweave/contracts';
import { payloadHash } from '@iconweave/core';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  agentTaskRecipientsOf,
  AgentTaskError,
  checkOutboundEmailSend,
  createAgentTask,
  createDatabase,
  type Database,
  finishModelCall,
  insertModelBudgetVersion,
  readAgentTaskActionProposals,
  readAgentTaskRecipients,
  readAgentTaskUpdateFacts,
  readOutboundRecipients,
  recordStartedModelCall,
  requestAgentReport,
  transitionAgentTask,
  updateAgentTask,
} from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Azioni proposte dagli agenti (migrazione 0070, puntata 85) su PostgreSQL reale: il permesso del compito (spento per
// difetto, mai acceso su un compito del CEO alla nascita, fermo nei cambi di stato, spento su un compito aperto con una
// delega finché il proprietario non lo prende in carico), l'email con origine `agent_task` (compito obbligatorio e solo
// per questa origine, agente del compito, compito aperto o in corso col permesso acceso, destinatario del collegamento,
// una sola in attesa per compito, sempre con il suo esito), gli esiti in sola aggiunta (uno per rapporto, solo di un
// aggiornamento completato dello stesso compito e agente, motivi chiusi), il tipo d'audit, l'evento di dominio,
// i destinatari ammessi e il controllo all'invio; isolamento tra aziende.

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
  client: string;
  contact: string;
  otherContact: string;
  lead: string;
  otherLead: string;
  supplier: string;
  otherClient: string;
}

const T0 = new Date('2026-12-11T09:00:00.000Z');
const HOUR = 3_600_000;
const noSend = async () => undefined;
const hex = () => createHash('sha256').update(randomBytes(16)).digest('hex');
const MAILBOX = 'mail:casella-configurata';
let counter = 0;

const OUTPUT: AgentTaskUpdateOutput = {
  summary: 'Il compito è avviato.',
  progress: 'Manca una risposta del lead.',
  nextStep: 'Chiedere al lead quando è disponibile.',
  questions: [],
  obstacles: [],
  suggestedStatus: 'continua',
  suggestedStatusReason: 'Va avanti.',
  closure: null,
  proposedEmail: null,
  replies: [],
  proposedSubtasks: [],
};

async function one(query: Promise<postgres.RowList<postgres.Row[]>>): Promise<string> {
  const rows = await query;
  return rows[0]?.id as string;
}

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
  const seeded = await seedOwner(db, { organizationName: `Azioni ${name} ${counter}`, email: `azioni-${counter}@example.test`, fullName: `Utente ${name}` });
  const o = seeded.organizationId;
  const agents: Record<string, string> = {};
  for (const row of await sql`select key, id from agents where organization_id = ${o}`) agents[row.key as string] = row.id as string;
  const [latest] = await sql`select coalesce(max(version), 0)::int as v from model_budget_versions where organization_id = ${o}`;
  const budget = await insertModelBudgetVersion(db, {
    organizationId: o,
    userId: seeded.userId,
    version: (latest?.v as number) + 1,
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
  for (const key of ['cmo', 'cfo']) {
    await sql`insert into model_assignments (organization_id, agent_id, version, primary_entry_id, effort, created_by)
      values (${o}, ${agents[key] as string}, 1, ${entry?.id as string}, 'medium', ${seeded.userId})`;
  }
  const client = await one(sql`insert into clients (organization_id, kind, name, email) values (${o}, 'company', 'Rossi', 'amm@rossi.example') returning id`);
  const otherClient = await one(sql`insert into clients (organization_id, kind, name, email) values (${o}, 'company', 'Bianchi', 'info@bianchi.example') returning id`);
  const contact = await one(sql`insert into client_contacts (organization_id, client_id, full_name, email, is_primary)
    values (${o}, ${client}, 'Referente', 'ref@rossi.example', true) returning id`);
  const otherContact = await one(sql`insert into client_contacts (organization_id, client_id, full_name, email)
    values (${o}, ${client}, 'Altro', 'altro@rossi.example') returning id`);
  const lead = await one(sql`insert into leads (organization_id, source, received_at, legal_basis, email, company_name)
    values (${o}, 'manual', now(), 'prova', 'lead@nuovo.example', 'Nuovo') returning id`);
  const otherLead = await one(sql`insert into leads (organization_id, source, received_at, legal_basis, email)
    values (${o}, 'manual', now(), 'prova', 'altro@lead.example') returning id`);
  const supplier = await one(sql`insert into suppliers (organization_id, kind, name, email) values (${o}, 'supplier', 'Fornitore', 'f@fornitore.example') returning id`);
  return {
    org: o,
    user: seeded.userId,
    agents,
    budget: budget.id,
    entry: entry?.id as string,
    client,
    contact,
    otherContact,
    lead,
    otherLead,
    supplier,
    otherClient,
  };
}

let A: Org;
let B: Org;

async function task(t: Org, fields: Partial<Parameters<typeof createAgentTask>[1]> = {}) {
  return createAgentTask(db, {
    organizationId: t.org,
    userId: t.user,
    now: T0,
    agentKey: 'cmo',
    title: 'Ricontattare il lead',
    description: 'Capire se è ancora interessato.',
    deadline: null,
    maxCostEur: null,
    heartbeatEnabled: false,
    initiativeId: null,
    opportunityId: null,
    leadId: t.lead,
    clientId: null,
    mayProposeEmail: true,
    ...fields,
  });
}

/** Aggiornamento completato del compito, con i dati letti adesso. */
async function completedUpdate(t: Org, taskId: string, agentKey = 'cmo'): Promise<string> {
  const report = await requestAgentReport(db, noSend, { organizationId: t.org, taskKey: `${agentKey}.task_update`, now: T0, userId: t.user, agentTaskId: taskId });
  const facts = await readAgentTaskUpdateFacts(db, { organizationId: t.org, now: T0, agentTaskId: taskId, agentKey: agentKey as 'cmo' });
  const startedAt = new Date(T0.getTime() + 1000);
  const finishedAt = new Date(T0.getTime() + 2000);
  await sql`update agent_reports set ${sql({
    status: 'running',
    started_at: startedAt,
    lease_until: new Date(finishedAt.getTime() + HOUR),
    input: sql.json(facts as never),
    input_hash: payloadHash(facts as never),
  } as never)} where id = ${report.id}`;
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
  await sql`update agent_reports set ${sql({
    status: 'completed',
    finished_at: finishedAt,
    lease_until: null,
    output: sql.json(OUTPUT as never),
    output_checks: sql.json(checkAgentTaskUpdate(OUTPUT, facts) as never),
    model_call_ids: [callId],
    model_entry_id: t.entry,
    region: 'eu',
    forced: false,
    estimated_cost: '0.0100',
    currency: 'USD',
  } as never)} where id = ${report.id}`;
  return report.id;
}

interface EmailFields {
  agentKey?: string;
  kind?: 'client' | 'client_contact' | 'lead' | 'supplier';
  clientId?: string | null;
  contactId?: string | null;
  leadId?: string | null;
  supplierId?: string | null;
  to?: string;
  origin?: string;
  agentTaskId?: string | null;
  approvalStatus?: string;
}

/**
 * Email `agent_task` con il consenso in attesa e l'esito «creata», nella stessa transazione (senza esito con
 * `withProposal: false`). Restituisce gli identificativi.
 */
async function email(t: Org, taskId: string | null, reportId: string | null, fields: EmailFields = {}, withProposal = true) {
  const agentKey = fields.agentKey ?? 'cmo';
  const to = fields.to ?? 'lead@nuovo.example';
  const kind = fields.kind ?? 'lead';
  return sql.begin(async (tx) => {
    const logical = `mail:send:${randomBytes(6).toString('hex')}`;
    const hash = hex();
    const [approval] = await tx`insert into approvals ${tx({
      organization_id: t.org,
      logical_action_id: logical,
      idempotency_key: hex(),
      operation_type: 'mail.message.send',
      provider: 'gmail',
      agent_id: t.agents[agentKey] as string,
      payload: tx.json({ mailbox: MAILBOX, to: [to], subject: 'Una domanda', body: 'Testo' }),
      payload_hash: hash,
      risk_level: 'L2',
      policy_version: 1,
      max_cost_cents: 0,
      presented_at: new Date(Date.now() + 60_000),
      presentation: 'urgent',
    })} returning id`;
    const emailId = await one(tx`insert into outbound_emails ${tx({
      organization_id: t.org,
      origin: fields.origin ?? 'agent_task',
      agent_key: agentKey,
      counterparty_kind: kind,
      client_id: fields.clientId ?? null,
      client_contact_id: fields.contactId ?? null,
      lead_id: kind === 'lead' ? (fields.leadId ?? t.lead) : (fields.leadId ?? null),
      supplier_id: fields.supplierId ?? null,
      recipient: to,
      subject: 'Una domanda',
      body: 'Testo',
      logical_action_id: logical,
      approval_id: approval?.id as string,
      payload_hash: hash,
      agent_task_id: fields.agentTaskId === undefined ? taskId : fields.agentTaskId,
      created_by: t.user,
    })} returning id`);
    if (withProposal && reportId && taskId) {
      await tx`insert into agent_task_action_proposals ${tx({
        organization_id: t.org,
        report_id: reportId,
        agent_task_id: taskId,
        agent_key: agentKey,
        kind: 'email',
        outcome: 'created',
        recipient_ref: 'R1',
        outbound_email_id: emailId,
        approval_id: approval?.id as string,
      })}`;
    }
    if (fields.approvalStatus) {
      await tx`update approvals set status = ${fields.approvalStatus}, decided_at = now(), decided_by = ${t.user}, version = version + 1,
        decision_reason = 'prova' where id = ${approval?.id as string}`;
    }
    return { emailId, approvalId: approval?.id as string, logical };
  });
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 2, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 4 });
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

describe('permesso del compito', () => {
  it('spento per difetto; il proprietario lo accende alla creazione e dalla modifica', async () => {
    const off = await task(A, { mayProposeEmail: undefined });
    expect(off.mayProposeEmail).toBe(false);
    const on = await updateAgentTask(db, { organizationId: A.org, taskId: off.id, now: T0, expectedVersion: 1, patch: { mayProposeEmail: true } });
    expect(on?.mayProposeEmail).toBe(true);
    expect(on?.version).toBe(2);
  });

  it('un compito del CEO nasce spento; accettandolo si accende, un altro cambio di stato non lo cambia', async () => {
    const proposed = await one(sql`insert into agent_tasks (organization_id, origin, agent_key, title, description, status, version, may_propose_email)
      values (${A.org}, 'ceo', 'cmo', 'Proposto', 'Dal CEO', 'proposed', 1, true) returning id`).catch((error: unknown) => error);
    expect(String((proposed as { message?: string }).message ?? proposed)).toMatch(/agent_tasks_email_permission_guard|proposed_by/);
    const planned = await task(A);
    // fermo nei cambi di stato diversi dall'accettazione
    expect(
      await rejection(sql`update agent_tasks set status = 'blocked', may_propose_email = false, version = version + 1 where id = ${planned.id}`),
    ).toMatch(/agent_tasks_email_permission_guard/);
    await expect(
      transitionAgentTask(db, { organizationId: A.org, taskId: planned.id, userId: A.user, now: T0, to: 'blocked', expectedVersion: 1, reason: 'Aspetto', mayProposeEmail: false }),
    ).rejects.toBeInstanceOf(AgentTaskError);
  });

  it('su un compito aperto con una delega resta spento finché non lo prendi in carico', async () => {
    const opened = await task(A, { mayProposeEmail: false });
    await sql.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`insert into delegation_uses (organization_id, delegation_id, activity, agent_key, target_agent_key, report_id, agent_task_id, outcome,
        code, committed_cents, used_at, policy_version) values (${A.org}, gen_random_uuid(), 'task.open', 'ceo', 'cmo', gen_random_uuid(), ${opened.id},
        'allowed', 'DELEGATION_ALLOWED', 100, now(), 1)`;
    });
    expect(await rejection(sql`update agent_tasks set may_propose_email = true, version = version + 1 where id = ${opened.id}`)).toMatch(
      /agent_tasks_email_permission_guard/,
    );
    await expect(
      updateAgentTask(db, { organizationId: A.org, taskId: opened.id, now: T0, expectedVersion: 1, patch: { mayProposeEmail: true } }),
    ).rejects.toMatchObject({ code: 'AGENT_TASK_EMAIL_CHOICE_NOT_ALLOWED', field: 'mayProposeEmail' });
    await sql.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`insert into agent_task_takeovers (organization_id, agent_task_id, delegation_use_id, task_version, taken_by, taken_at)
        select ${A.org}, ${opened.id}, id, 1, ${A.user}, now() from delegation_uses where agent_task_id = ${opened.id}`;
    });
    const taken = await updateAgentTask(db, { organizationId: A.org, taskId: opened.id, now: T0, expectedVersion: 1, patch: { mayProposeEmail: true } });
    expect(taken?.mayProposeEmail).toBe(true);
  });
});

describe('destinatari ammessi', () => {
  it('una sola regola: lead, cliente coi referenti, trattativa; riferimenti stabili e impronta senza indirizzi', async () => {
    const lead = await readOutboundRecipients(db, A.org, { leadId: A.lead });
    expect(lead?.options.map((o) => o.address)).toEqual(['lead@nuovo.example']);
    const client = await readAgentTaskRecipients(db, A.org, { leadId: null, clientId: A.client, opportunityId: null });
    expect(client.items.map((item) => item.role)).toEqual(['email del cliente', 'referente principale', 'altro referente']);
    expect(client.items.map((item) => item.ref)).toEqual(['R1', 'R2', 'R3']);
    expect(client.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(client.fingerprint).not.toContain('rossi');
    // stessa impronta a ogni lettura; un fornitore non è mai destinatario di un compito
    expect((await readAgentTaskRecipients(db, A.org, { leadId: null, clientId: A.client, opportunityId: null })).fingerprint).toBe(client.fingerprint);
    expect(agentTaskRecipientsOf((await readOutboundRecipients(db, A.org, { supplierId: A.supplier }))?.options ?? []).items).toEqual([]);
    expect(await readOutboundRecipients(db, B.org, { leadId: A.lead })).toBeNull();
    expect((await readAgentTaskRecipients(db, A.org, { leadId: null, clientId: null, opportunityId: null })).items).toEqual([]);
  });

  it('i dati del compito: destinatari solo col permesso, mai indirizzi né nomi', async () => {
    const on = await task(A);
    const facts = await readAgentTaskUpdateFacts(db, { organizationId: A.org, now: T0, agentTaskId: on.id, agentKey: 'cmo' });
    expect(facts.schemaVersion).toBe(5);
    expect(facts.emailRecipients.items).toEqual([{ ref: 'R1', role: 'email del lead' }]);
    expect(JSON.stringify(facts)).not.toMatch(/@|nuovo\.example/);
    const off = await task(A, { mayProposeEmail: false });
    const none = await readAgentTaskUpdateFacts(db, { organizationId: A.org, now: T0, agentTaskId: off.id, agentKey: 'cmo' });
    expect(none.emailRecipients).toEqual({ fingerprint: null, items: [] });
  });
});

describe('email con origine agent_task', () => {
  it('nasce col compito aperto, il permesso, lo stesso agente, un destinatario del collegamento e il suo esito', async () => {
    const t = await task(A);
    const report = await completedUpdate(A, t.id);
    const created = await email(A, t.id, report);
    const proposals = await readAgentTaskActionProposals(db, A.org, [report]);
    expect(proposals.get(report)).toMatchObject({ outcome: 'created', outboundEmailId: created.emailId, approvalId: created.approvalId, approvalQueued: false });
    const [event] = await sql`select topic from domain_events where organization_id = ${A.org} and entity_type = 'agent_task_action_proposal'`;
    expect(event?.topic).toBe('tasks');
  });

  it('compito obbligatorio solo per questa origine; mai un fornitore', async () => {
    const t = await task(A);
    expect(await rejection(email(A, t.id, null, { agentTaskId: null }, false))).toMatch(/outbound_emails_agent_task_ck/);
    expect(await rejection(email(A, t.id, null, { origin: 'manual', agentKey: 'cmo' }, false))).toMatch(/outbound_emails_agent_task_ck/);
    expect(
      await rejection(email(A, t.id, null, { kind: 'supplier', supplierId: A.supplier, leadId: null, to: 'f@fornitore.example' }, false)),
    ).toMatch(/outbound_emails_agent_task_ck/);
  });

  it('compito chiuso, permesso spento, altro agente o destinatario fuori dal collegamento ⇒ rifiutata', async () => {
    const t = await task(A);
    await transitionAgentTask(db, { organizationId: A.org, taskId: t.id, userId: A.user, now: T0, to: 'cancelled', expectedVersion: 1, reason: 'Basta' });
    expect(await rejection(email(A, t.id, null, {}, false))).toMatch(/non aperto né in corso/);
    const off = await task(A, { mayProposeEmail: false });
    expect(await rejection(email(A, off.id, null, {}, false))).toMatch(/permesso di proporre email/);
    const on = await task(A);
    expect(await rejection(email(A, on.id, null, { agentKey: 'cfo' }, false))).toMatch(/a nome di cfo/);
    expect(await rejection(email(A, on.id, null, { leadId: A.otherLead, to: 'altro@lead.example' }, false))).toMatch(/collegamento del compito/);
    const forClient = await task(A, { leadId: null, clientId: A.client });
    expect(
      await rejection(email(A, forClient.id, null, { kind: 'client', clientId: A.otherClient, leadId: null, to: 'info@bianchi.example' }, false)),
    ).toMatch(/collegamento del compito/);
  });

  it('senza il suo esito «creata» l’email non resta (controllo a fine transazione)', async () => {
    const t = await task(A);
    expect(await rejection(email(A, t.id, null, {}, false))).toMatch(/outbound_emails_agent_task_recorded/);
  });

  it('al più una in attesa di consenso per compito; decisa la prima, ne nasce un’altra', async () => {
    const t = await task(A);
    const first = await completedUpdate(A, t.id);
    await email(A, t.id, first);
    const second = await completedUpdate(A, t.id);
    expect(await rejection(email(A, t.id, second))).toMatch(/outbound_emails_pending_agent_task_uq/);
    await sql`update approvals set status = 'REJECTED', decided_at = now(), decided_by = ${A.user}, version = version + 1, decision_reason = 'no'
      where id = (select approval_id from outbound_emails where agent_task_id = ${t.id})`;
    await expect(email(A, t.id, second)).resolves.toMatchObject({ emailId: expect.any(String) });
  });
});

describe('esiti delle azioni proposte', () => {
  it('scartata col motivo chiuso; uno per rapporto; solo di un aggiornamento completato dello stesso compito e agente', async () => {
    const t = await task(A);
    const report = await completedUpdate(A, t.id);
    const discard = (fields: Record<string, unknown> = {}) =>
      sql`insert into agent_task_action_proposals ${sql({
        organization_id: A.org,
        report_id: report,
        agent_task_id: t.id,
        agent_key: 'cmo',
        kind: 'email',
        outcome: 'discarded',
        reason_code: 'CHECKS_FAILED',
        ...fields,
      })}`;
    expect(await rejection(discard({ reason_code: 'ALTRO' }))).toMatch(/agent_task_action_proposals_outcome_ck/);
    expect(await rejection(discard({ reason_code: null }))).toMatch(/agent_task_action_proposals_outcome_ck/);
    expect(await rejection(discard({ reason_code: 'CAPABILITY_DENIED' }))).toMatch(/agent_task_action_proposals_rule_code_ck/);
    expect(await rejection(discard({ rule_code: 'CAPABILITY_MISSING' }))).toMatch(/agent_task_action_proposals_rule_code_ck/);
    expect(await rejection(discard({ recipient_ref: 'mario@x.it' }))).toMatch(/agent_task_action_proposals_recipient_ref_ck/);
    expect(await rejection(discard({ agent_key: 'cfo' }))).toMatch(/agent_task_action_proposals_guard/);
    const other = await task(A);
    expect(await rejection(discard({ agent_task_id: other.id }))).toMatch(/agent_task_action_proposals_guard/);
    await discard({ reason_code: 'CAPABILITY_DENIED', rule_code: 'CAPABILITY_MISSING' });
    expect(await rejection(discard())).toMatch(/agent_task_action_proposals_report_uq/);
    expect((await readAgentTaskActionProposals(db, A.org, [report])).get(report)).toMatchObject({
      outcome: 'discarded',
      reasonCode: 'CAPABILITY_DENIED',
      ruleCode: 'CAPABILITY_MISSING',
      outboundEmailId: null,
    });
    expect(await rejection(sql`update agent_task_action_proposals set reason_code = 'CREATE_FAILED' where report_id = ${report}`)).toMatch(
      /non si modifica né si cancella/,
    );
    expect(await rejection(sql`delete from agent_task_action_proposals where report_id = ${report}`)).toMatch(/non si modifica né si cancella/);
    expect(await rejection(sql`truncate agent_task_action_proposals`)).toMatch(/append_only/);
    // un rapporto in corso non ha esiti
    const pendingReport = await requestAgentReport(db, noSend, { organizationId: A.org, taskKey: 'cmo.task_update', now: T0, userId: A.user, agentTaskId: other.id });
    expect(
      await rejection(discard({ report_id: pendingReport.id, agent_task_id: other.id })),
    ).toMatch(/agent_task_action_proposals_guard/);
    // altra azienda: le chiavi esterne composte rifiutano
    expect(await rejection(discard({ organization_id: B.org }))).toMatch(/fkey|inesistente/);
  });

  it('un’email creata è quella del compito, dell’agente e del consenso indicati', async () => {
    const t = await task(A);
    const report = await completedUpdate(A, t.id);
    const created = await email(A, t.id, report);
    const t2 = await task(A);
    const report2 = await completedUpdate(A, t2.id);
    expect(
      await rejection(
        sql`insert into agent_task_action_proposals ${sql({
          organization_id: A.org,
          report_id: report2,
          agent_task_id: t2.id,
          agent_key: 'cmo',
          kind: 'email',
          outcome: 'created',
          outbound_email_id: created.emailId,
          approval_id: created.approvalId,
        })}`,
      ),
    ).toMatch(/agent_task_action_proposals_email_uq|non è quella del compito/);
  });

  it('audit: tipo dell’agente con il codice dell’esito', async () => {
    expect(
      await rejection(sql`insert into audit_events (organization_id, kind, actor_kind, rule_code) values (${A.org}, 'agent_action_proposed', 'system', 'X')`),
    ).toMatch(/audit_events_agent_action_ck/);
    expect(
      await rejection(sql`insert into audit_events (organization_id, kind, actor_kind, agent_key) values (${A.org}, 'agent_action_proposed', 'agent', 'cmo')`),
    ).toMatch(/audit_events_agent_action_ck/);
    await sql`insert into audit_events (organization_id, kind, actor_kind, agent_key, rule_code) values (${A.org}, 'agent_action_proposed', 'agent', 'cmo', 'EMAIL_CREATED')`;
  });
});

describe('controllo all’invio', () => {
  it('compito ancora attivo, permesso ancora acceso e destinatario ancora del collegamento', async () => {
    const t = await task(A);
    const report = await completedUpdate(A, t.id);
    const created = await email(A, t.id, report);
    const payload = { mailbox: MAILBOX, to: ['lead@nuovo.example'], subject: 'Una domanda', body: 'Testo' };
    expect(await checkOutboundEmailSend(db, A.org, created.logical, payload)).toEqual({ ok: true });
    // il collegamento cambia: il destinatario non è più del compito
    await updateAgentTask(db, { organizationId: A.org, taskId: t.id, now: T0, expectedVersion: 1, patch: { leadId: A.otherLead } });
    expect(await checkOutboundEmailSend(db, A.org, created.logical, payload)).toMatchObject({ ok: false, code: 'RECIPIENT_NOT_IN_TASK' });
    await updateAgentTask(db, { organizationId: A.org, taskId: t.id, now: T0, expectedVersion: 2, patch: { leadId: A.lead, mayProposeEmail: false } });
    expect(await checkOutboundEmailSend(db, A.org, created.logical, payload)).toMatchObject({ ok: false, code: 'AGENT_TASK_PERMISSION_OFF' });
    await updateAgentTask(db, { organizationId: A.org, taskId: t.id, now: T0, expectedVersion: 3, patch: { mayProposeEmail: true } });
    await transitionAgentTask(db, { organizationId: A.org, taskId: t.id, userId: A.user, now: T0, to: 'blocked', expectedVersion: 4, reason: 'Fermo' });
    expect(await checkOutboundEmailSend(db, A.org, created.logical, payload)).toMatchObject({ ok: false, code: 'AGENT_TASK_NOT_ACTIVE' });
  });
});
