import type { AgentTaskActionKind, AgentTaskActionOutcome, AgentTaskActionProposalResponse, AgentTaskActionReasonCode } from '@iconweave/contracts';
import { sql } from 'drizzle-orm';
import type { Database } from './index.js';

// Esiti delle azioni proposte dagli agenti nei loro compiti (migrazione 0070): una lettura aggregata per pagina di
// rapporti. «In coda» vuol dire che la richiesta di consenso aspetta ancora di essere presentata (tetto giornaliero).

/** Esito per rapporto (al più uno ciascuno). */
export async function readAgentTaskActionProposals(
  executor: Pick<Database, 'execute'>,
  organizationId: string,
  reportIds: readonly string[],
): Promise<Map<string, AgentTaskActionProposalResponse>> {
  const ids = [...new Set(reportIds)];
  if (ids.length === 0) return new Map();
  const rows = await executor.execute<{
    id: string;
    report_id: string;
    kind: string;
    outcome: string;
    reason_code: string | null;
    rule_code: string | null;
    recipient_ref: string | null;
    outbound_email_id: string | null;
    approval_id: string | null;
    queued: boolean | null;
    created_at: string | Date;
  }>(sql`
    select p.id, p.report_id, p.kind, p.outcome, p.reason_code, p.rule_code, p.recipient_ref, p.outbound_email_id, p.approval_id,
      case when ap.id is null then null else (ap.status = 'PENDING' and ap.presented_at is null) end as queued, p.created_at
    from agent_task_action_proposals p
    left join approvals ap on ap.organization_id = p.organization_id and ap.id = p.approval_id
    where p.organization_id = ${organizationId} and p.report_id in (${sql.join(
      ids.map((id) => sql`${id}::uuid`),
      sql`, `,
    )})`);
  return new Map(
    [...rows].map((row) => [
      row.report_id,
      {
        id: row.id,
        kind: row.kind as AgentTaskActionKind,
        outcome: row.outcome as AgentTaskActionOutcome,
        reasonCode: row.reason_code as AgentTaskActionReasonCode | null,
        ruleCode: row.rule_code,
        recipientRef: row.recipient_ref,
        outboundEmailId: row.outbound_email_id,
        approvalId: row.approval_id,
        approvalQueued: row.queued,
        createdAt: new Date(row.created_at).toISOString(),
      },
    ]),
  );
}
