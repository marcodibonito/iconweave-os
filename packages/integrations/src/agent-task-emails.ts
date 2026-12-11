import { randomUUID } from 'node:crypto';
import {
  type AgentTaskActionReasonCode,
  agentTaskUpdateFactsSchema,
  agentTaskUpdateStoredOutputSchema,
  OUTBOUND_MAIL_OPERATION,
  outboundLogicalActionId,
  outboundMailPayload,
  parseAgentTaskUpdateChecks,
} from '@iconweave/contracts';
import { canonicalBody, canonicalSubject, checkOutboundContent } from '@iconweave/core';
import { and, eq, readAgentTaskRecipients, schema, sql } from '@iconweave/database';
import { lockGovernance, type Transaction, writeAudit } from './store.js';
import { proposeApprovalAction } from './tool-gateway.js';

// Email proposta dall'agente di un compito (puntata 85): la prima azione che un agente chiede da solo. L'agente non chiama
// nessuna API: nella transazione che completa il suo aggiornamento (`<agente>.task_update`) il worker passa da qui la
// risposta del modello. In un savepoint: permesso del compito riletto col compito bloccato, compito aperto o in corso,
// riferimento del destinatario tra quelli dei dati inviati, destinatari del collegamento invariati (impronta), controlli
// della risposta superati, oggetto e testo nelle regole dell'invio, nessun'altra email del compito in attesa; poi la strada
// di ogni email (`proposeApprovalAction`: Governor, capability dell'agente su `mail:casella-configurata`, arresto di
// emergenza, tetto giornaliero dei consensi) e l'email `agent_task` con la richiesta di consenso L2 sul testo esatto.
// Qualunque cosa vada storta, il rapporto si completa comunque e resta l'esito «scartata» col motivo. Niente rete, niente
// invio: parte solo dopo l'approvazione del proprietario, dalla coda `approval-execution`. Lock nell'ordine della 0068:
// rapporto (già bloccato da chi completa), governo (condiviso), compito.

const { agentTasks, agentTaskActionProposals, outboundEmails } = schema;

export interface AgentTaskEmailInput {
  organizationId: string;
  now: Date;
  report: { id: string; agentTaskId: string; agentKey: string; requestedBy: string };
  /** Dati inviati al modello, come salvati sul rapporto. */
  facts: unknown;
  /** Risposta del modello, controllata con lo schema. */
  output: unknown;
  /** Controlli della risposta, come salvati sul rapporto. */
  outputChecks: unknown;
}

export type AgentTaskEmailOutcome =
  | { outcome: 'created'; proposalId: string; outboundEmailId: string; approvalId: string; queued: boolean }
  | { outcome: 'discarded'; proposalId: string; reasonCode: AgentTaskActionReasonCode; ruleCode: string | null };

class Discard extends Error {
  constructor(
    readonly reasonCode: AgentTaskActionReasonCode,
    readonly ruleCode: string | null = null,
  ) {
    super(reasonCode);
    this.name = 'Discard';
  }
}

const ACTIVE_STATUSES = new Set(['open', 'in_progress']);

/** Codice del Governor ⇒ motivo dello scarto. */
function deniedReason(ruleCode: string): AgentTaskActionReasonCode {
  if (ruleCode === 'EMERGENCY_STOP') return 'EMERGENCY_STOP';
  if (ruleCode.startsWith('CAPABILITY_') || ruleCode === 'AGENT_UNKNOWN' || ruleCode === 'AGENT_INACTIVE') return 'CAPABILITY_DENIED';
  return 'GOVERNOR_DENIED';
}

/**
 * Trasforma l'email proposta in una richiesta di consenso, o la scarta col motivo. Null se la risposta non propone
 * nessuna email (nessuna riga). Non lancia mai per un'email: un errore inatteso diventa `CREATE_FAILED`.
 */
export async function proposeAgentTaskEmailSafely(
  tx: Transaction,
  input: AgentTaskEmailInput,
  onError: (error: unknown) => void = () => {},
): Promise<AgentTaskEmailOutcome | null> {
  const parsed = agentTaskUpdateStoredOutputSchema.safeParse(input.output);
  const email = parsed.success ? parsed.data.proposedEmail : null;
  if (!email) return null;
  const recipientRef = /^R\d{1,2}$/.test(email.recipientRef) ? email.recipientRef : null;
  try {
    return await tx.transaction(async (savepoint) => proposeIn(savepoint, input, email, recipientRef));
  } catch (error) {
    if (!(error instanceof Discard)) onError(error);
    const reasonCode = error instanceof Discard ? error.reasonCode : 'CREATE_FAILED';
    const ruleCode = error instanceof Discard ? error.ruleCode : null;
    try {
      return await tx.transaction(async (savepoint) => recordDiscard(savepoint, input, recipientRef, reasonCode, ruleCode));
    } catch (second) {
      onError(second);
      return null;
    }
  }
}

async function proposeIn(
  tx: Transaction,
  input: AgentTaskEmailInput,
  email: { recipientRef: string; subject: string; body: string },
  recipientRef: string | null,
): Promise<AgentTaskEmailOutcome> {
  const { organizationId, report, now } = input;
  // Dai dati inviati: solo la versione 2 sa dei destinatari.
  const facts = agentTaskUpdateFactsSchema.safeParse(input.facts);
  if (!facts.success || !facts.data.task.mayProposeEmail) throw new Discard('PERMISSION_OFF');
  if (facts.data.emailRecipients.items.length === 0) throw new Discard('NO_RECIPIENTS');
  const sent = facts.data.emailRecipients.items.find((item) => item.ref === recipientRef);
  if (!sent) throw new Discard('UNKNOWN_RECIPIENT');
  if (parseAgentTaskUpdateChecks(input.outputChecks)?.passed !== true) throw new Discard('CHECKS_FAILED');
  const subject = canonicalSubject(email.subject);
  const body = canonicalBody(email.body);
  if (checkOutboundContent({ subject, body }).length > 0) throw new Discard('FORM_INVALID');

  await lockGovernance(tx, organizationId, 'shared');
  const [task] = await tx
    .select()
    .from(agentTasks)
    .where(and(eq(agentTasks.organizationId, organizationId), eq(agentTasks.id, report.agentTaskId)))
    .for('update')
    .limit(1);
  if (!task || !ACTIVE_STATUSES.has(task.status) || task.agentKey !== report.agentKey) throw new Discard('TASK_NOT_ACTIVE');
  if (!task.mayProposeEmail) throw new Discard('PERMISSION_OFF');
  const recipients = await readAgentTaskRecipients(tx, organizationId, task);
  if (recipients.fingerprint !== facts.data.emailRecipients.fingerprint) throw new Discard('RECIPIENTS_CHANGED');
  const recipient = recipients.items.find((item) => item.ref === sent.ref);
  if (!recipient || recipient.role !== sent.role) throw new Discard('RECIPIENTS_CHANGED');
  const pending = await tx.execute<{ n: number }>(sql`
    select count(*)::int as n from outbound_emails e
    join approvals ap on ap.organization_id = e.organization_id and ap.id = e.approval_id
    where e.organization_id = ${organizationId} and e.agent_task_id = ${task.id} and ap.status = 'PENDING'`);
  if ((pending[0]?.n ?? 0) > 0) throw new Discard('PENDING_EXISTS');

  const option = recipient.option;
  const emailId = randomUUID();
  const logicalActionId = outboundLogicalActionId(emailId);
  const proposal = await proposeApprovalAction(
    tx,
    organizationId,
    {
      organizationId,
      agentKey: task.agentKey,
      logicalActionId,
      operationType: OUTBOUND_MAIL_OPERATION,
      payload: outboundMailPayload({ to: option.address, subject, body }),
      maxCostCents: 0,
    },
    now,
  );
  if (proposal.status === 'DENIED') {
    // L'audit della decisione è già scritto: resta, con lo scarto (stesso savepoint, che si conferma).
    return recordDiscard(tx, input, recipientRef, deniedReason(proposal.decision.ruleCode), proposal.decision.ruleCode);
  }
  if (proposal.status !== 'APPROVAL_REQUIRED' || !proposal.created) throw new Error('Richiesta di consenso non creata per una email nuova');

  await tx.insert(outboundEmails).values({
    id: emailId,
    organizationId,
    origin: 'agent_task',
    agentKey: task.agentKey,
    counterpartyKind: option.counterpartyKind,
    clientId: option.counterpartyKind === 'lead' ? null : option.clientId,
    clientContactId: option.counterpartyKind === 'client_contact' ? option.counterpartyId : null,
    leadId: option.counterpartyKind === 'lead' ? option.counterpartyId : null,
    supplierId: null,
    recipient: option.address,
    subject,
    body,
    logicalActionId,
    approvalId: proposal.approval.id,
    payloadHash: proposal.approval.payloadHash,
    agentTaskId: task.id,
    createdBy: report.requestedBy,
  });
  const [row] = await tx
    .insert(agentTaskActionProposals)
    .values({
      organizationId,
      reportId: report.id,
      agentTaskId: task.id,
      agentKey: task.agentKey,
      kind: 'email',
      outcome: 'created',
      recipientRef,
      outboundEmailId: emailId,
      approvalId: proposal.approval.id,
      createdAt: now.toISOString(),
    })
    .returning({ id: agentTaskActionProposals.id });
  if (!row) throw new Error('Esito dell’azione proposta non registrato');
  const queued = proposal.approval.presentedAt === null;
  await writeAudit(tx, {
    organizationId,
    kind: 'agent_action_proposed',
    actorKind: 'agent',
    agentKey: task.agentKey,
    operationType: OUTBOUND_MAIL_OPERATION,
    ruleCode: 'EMAIL_CREATED',
    payloadHash: proposal.approval.payloadHash,
    details: { agentTaskId: task.id, reportId: report.id, proposalId: row.id, outcome: 'created', outboundEmailId: emailId, approvalId: proposal.approval.id, queued },
  });
  // Il controllo di fine transazione (l'email ha il suo esito) si fa adesso, dentro il savepoint.
  await tx.execute(sql`set constraints outbound_emails_agent_task_recorded immediate`);
  await tx.execute(sql`set constraints outbound_emails_agent_task_recorded deferred`);
  return { outcome: 'created', proposalId: row.id, outboundEmailId: emailId, approvalId: proposal.approval.id, queued };
}

async function recordDiscard(
  tx: Transaction,
  input: AgentTaskEmailInput,
  recipientRef: string | null,
  reasonCode: AgentTaskActionReasonCode,
  ruleCode: string | null,
): Promise<AgentTaskEmailOutcome> {
  const { organizationId, report, now } = input;
  const [row] = await tx
    .insert(agentTaskActionProposals)
    .values({
      organizationId,
      reportId: report.id,
      agentTaskId: report.agentTaskId,
      agentKey: report.agentKey,
      kind: 'email',
      outcome: 'discarded',
      reasonCode,
      ruleCode,
      recipientRef,
      createdAt: now.toISOString(),
    })
    .returning({ id: agentTaskActionProposals.id });
  if (!row) throw new Error('Esito dell’azione proposta non registrato');
  await writeAudit(tx, {
    organizationId,
    kind: 'agent_action_proposed',
    actorKind: 'agent',
    agentKey: report.agentKey,
    operationType: OUTBOUND_MAIL_OPERATION,
    ruleCode: reasonCode,
    details: { agentTaskId: report.agentTaskId, reportId: report.id, proposalId: row.id, outcome: 'discarded', governorRuleCode: ruleCode },
  });
  return { outcome: 'discarded', proposalId: row.id, reasonCode, ruleCode };
}
