import { randomUUID } from 'node:crypto';
import {
  type AgentReportResponse,
  type AgentTaskDetailResponse,
  type AgentTaskUpdateOutput,
  type ApprovalDetailResponse,
  checkAgentTaskUpdate,
  type ErrorResponse,
  type ListResponse,
  MAIL_RESOURCE,
  type OutboundEmailDetailResponse,
  type OutboundEmailResponse,
} from '@iconweave/contracts';
import { payloadHash } from '@iconweave/core';
import { and, eq, readAgentTaskUpdateFacts, schema, sql } from '@iconweave/database';
import { changePolicy, currentPolicy, proposeAgentTaskEmailSafely } from '@iconweave/integrations';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, NOW, startHarness } from '../testing/crm-harness.js';

// Email proposta dall'agente di un compito (puntata 85) via HTTP, su PostgreSQL reale: il permesso nel compito, l'esito
// dell'azione proposta nei rapporti di aggiornamento, l'origine `agent_task` con il compito nelle email in uscita e nel
// filtro, il consenso L2 della richiesta; isolamento tra aziende. Il rapporto completato si scrive come lo scrive il
// worker (dati letti dal codice, controlli), poi l'esito nasce dalla stessa funzione del worker.

let h: Harness;
let api: Api;
let lead = '';
type Reply<T> = T & ErrorResponse;

const EMAIL = {
  recipientRef: 'R1',
  subject: 'Una domanda',
  body: 'Buongiorno,\nci può dire quando è disponibile per una breve chiamata?\n\nIl team commerciale',
  reason: 'Serve sapere se è ancora interessato.',
};
const OUTPUT = (proposedEmail: AgentTaskUpdateOutput['proposedEmail']): AgentTaskUpdateOutput => ({
  summary: 'Il compito è aperto.',
  progress: 'Manca una risposta.',
  nextStep: 'Aspettare il consenso.',
  questions: [],
  obstacles: [],
  suggestedStatus: 'continua',
  suggestedStatusReason: 'Va avanti.',
  closure: null,
  proposedEmail,
  replies: [],
  proposedSubtasks: [],
});

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
  const { version } = await currentPolicy(h.db, h.organizationA);
  await changePolicy(h.db, {
    organizationId: h.organizationA,
    actor: { kind: 'owner', userId: h.userA },
    expectedVersion: version,
    command: {
      kind: 'grant',
      capability: { agentKey: 'cmo', operationType: 'mail.message.send', maxLevel: 'L2', allowedResources: [MAIL_RESOURCE], allowedRecipients: null, maxCostCentsPerAction: 0, expiresAt: null },
    },
    reason: 'Prova',
    evidence: 'Banco di prova',
    now: new Date(NOW),
  });
  const rows = await h.db.execute<{ id: string }>(sql`insert into leads (organization_id, source, received_at, legal_basis, email)
    values (${h.organizationA}, 'manual', now(), 'prova', 'lead@nuovo.example') returning id`);
  lead = rows[0]?.id as string;
});

afterAll(async () => {
  await h?.close();
});

/** Aggiornamento completato del compito, scritto come lo scrive il worker, e l'esito dell'email proposta. */
async function completedUpdate(taskId: string, output: AgentTaskUpdateOutput): Promise<string> {
  const now = new Date(NOW);
  const facts = await readAgentTaskUpdateFacts(h.db, { organizationId: h.organizationA, now, agentTaskId: taskId, agentKey: 'cmo' });
  const checks = checkAgentTaskUpdate(output, facts);
  const [agent] = await h.db.select({ id: schema.agents.id }).from(schema.agents).where(and(eq(schema.agents.organizationId, h.organizationA), eq(schema.agents.key, 'cmo')));
  return h.db.transaction(async (tx) => {
    await tx.execute(sql`set local session_replication_role = replica`);
    const rows = await tx.execute<{ id: string }>(sql`
      insert into agent_reports (organization_id, agent_id, task_key, status, requested_by, requested_at, started_at, finished_at, input, input_hash,
        output, output_checks, model_entry_id, model_call_ids, region, forced, estimated_cost, currency, agent_task_id)
      values (${h.organizationA}, ${agent?.id as string}, 'cmo.task_update', 'completed', ${h.userA}, ${NOW}::timestamptz, ${NOW}::timestamptz, ${NOW}::timestamptz,
        ${JSON.stringify(facts)}::jsonb, ${payloadHash(facts as never)}, ${JSON.stringify(output)}::jsonb, ${JSON.stringify(checks)}::jsonb,
        ${randomUUID()}::uuid, array[gen_random_uuid()], 'local', false, 0, 'EUR', ${taskId}) returning id`);
    await tx.execute(sql`set local session_replication_role = origin`);
    const id = rows[0]?.id as string;
    await proposeAgentTaskEmailSafely(tx, {
      organizationId: h.organizationA,
      now,
      report: { id, agentTaskId: taskId, agentKey: 'cmo', requestedBy: h.userA },
      facts,
      output,
      outputChecks: checks,
    });
    return id;
  });
}

async function newTask(body: Record<string, unknown> = {}): Promise<AgentTaskDetailResponse> {
  const reply = await api<AgentTaskDetailResponse>('/tasks', {
    body: { agentKey: 'cmo', title: 'Ricontattare il lead', description: 'Capire se è interessato', leadId: lead, mayProposeEmail: true, ...body },
  });
  expect(reply.status, JSON.stringify(reply.body)).toBe(201);
  return reply.body;
}

describe('email proposta dall’agente via HTTP', () => {
  it('creata: esito nel rapporto, email con origine agent_task e compito, consenso L2 in attesa; filtro per compito', async () => {
    const task = await newTask();
    const reportId = await completedUpdate(task.id, OUTPUT(EMAIL));
    const report = await api<Reply<AgentReportResponse>>(`/agent-reports/${reportId}`);
    expect(report.status).toBe(200);
    expect(report.body.actionProposal).toMatchObject({ kind: 'email', outcome: 'created', reasonCode: null, recipientRef: 'R1', approvalQueued: false });
    const emailId = report.body.actionProposal?.outboundEmailId as string;
    const listed = await api<ListResponse<OutboundEmailResponse>>(`/outbound-emails?agentTaskId=${task.id}`);
    expect(listed.body.total).toBe(1);
    expect(listed.body.items[0]).toMatchObject({
      id: emailId,
      origin: 'agent_task',
      agentKey: 'cmo',
      to: 'lead@nuovo.example',
      agentTask: { agentTaskId: task.id, title: 'Ricontattare il lead', agentKey: 'cmo', reportId },
    });
    const byOrigin = await api<ListResponse<OutboundEmailResponse>>('/outbound-emails?origin=agent_task');
    expect(byOrigin.body.items.map((item) => item.id)).toContain(emailId);
    const detail = await api<OutboundEmailDetailResponse>(`/outbound-emails/${emailId}`);
    expect(detail.status).toBe(200);
    const approval = await api<ApprovalDetailResponse>(`/approvals/${report.body.actionProposal?.approvalId}`);
    expect(approval.body).toMatchObject({ status: 'PENDING', operationType: 'mail.message.send', riskLevel: 'L2' });
    // nell'elenco dei rapporti del compito c'è lo stesso esito
    const reports = await api<ListResponse<AgentReportResponse>>(`/agent-reports?agentTaskId=${task.id}`);
    expect(reports.body.items[0]?.actionProposal).toMatchObject({ outcome: 'created', outboundEmailId: emailId });
    // altra azienda: nulla
    expect((await api(`/outbound-emails/${emailId}`, { session: h.sessionB })).status).toBe(404);
    expect((await api<ListResponse<OutboundEmailResponse>>(`/outbound-emails?agentTaskId=${task.id}`, { session: h.sessionB })).body.total).toBe(0);
    expect((await api(`/agent-reports/${reportId}`, { session: h.sessionB })).status).toBe(404);
  });

  it('scartata: col motivo e senza email; senza email proposta nessun esito', async () => {
    const task = await newTask();
    const priced = await completedUpdate(task.id, OUTPUT({ ...EMAIL, body: 'Il prezzo è di 1.200 euro, scontato.' }));
    expect((await api<AgentReportResponse>(`/agent-reports/${priced}`)).body.actionProposal).toMatchObject({
      outcome: 'discarded',
      reasonCode: 'CHECKS_FAILED',
      outboundEmailId: null,
      approvalId: null,
    });
    const nothing = await completedUpdate(task.id, OUTPUT(null));
    expect((await api<AgentReportResponse>(`/agent-reports/${nothing}`)).body.actionProposal).toBeNull();
    expect((await api<ListResponse<OutboundEmailResponse>>(`/outbound-emails?agentTaskId=${task.id}`)).body.total).toBe(0);
  });

  it('filtro con un identificativo non valido ⇒ 400; origine sconosciuta ⇒ 400', async () => {
    expect((await api('/outbound-emails?agentTaskId=non-valido')).status).toBe(400);
    expect((await api('/outbound-emails?origin=agente')).status).toBe(400);
  });
});
