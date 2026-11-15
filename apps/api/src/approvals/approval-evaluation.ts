import type { ApprovalEvaluation, DecisionOutcome } from '@iconweave/contracts';
import { type Database, sql } from '@iconweave/database';

/** Ciò che dell'audit serve a dire, per ogni consenso, che cosa è successo dopo l'ultima approvazione. */
export interface AfterApproval {
  lastEvaluation: ApprovalEvaluation | null;
  lastRequeuedAt: string | null;
}

export const NOTHING_AFTER: AfterApproval = { lastEvaluation: null, lastRequeuedAt: null };

/**
 * Dall'audit già scritto, in una sola lettura per tutta la pagina (nessuna lettura per riga): l'ultima decisione del
 * Governor dopo l'ultima approvazione (con il fornitore mancante o la condizione del dominio non soddisfatta, se
 * l'esito l'ha registrato subito dopo) e l'ultimo rilancio. «Dopo» si misura sull'ora dell'audit
 * (`clock_timestamp()` del database), non sull'orologio dell'API.
 */
export async function readAfterApproval(
  db: Pick<Database, 'execute'>,
  organizationId: string,
  ids: readonly string[],
): Promise<Map<string, AfterApproval>> {
  const result = new Map<string, AfterApproval>();
  if (ids.length === 0) return result;
  const rows = await db.execute<{
    approval_id: string;
    outcome: string | null;
    rule_code: string | null;
    evaluated_at: string | Date | null;
    provider_missing: boolean | null;
    blocked_code: string | null;
    blocked_reason: string | null;
    requeued_at: string | Date | null;
  }>(sql`
    select a.id as approval_id, d.outcome, d.rule_code, d.created_at as evaluated_at, d.provider_missing,
      b.details->>'code' as blocked_code, b.details->>'reason' as blocked_reason, q.requeued_at
    from approvals a
    left join lateral (
      select max(e.created_at) as approved_at from audit_events e
      where e.organization_id = a.organization_id and e.approval_id = a.id and e.kind = 'approval_approved'
    ) ap on true
    left join lateral (
      select e.id, e.outcome, e.rule_code, e.created_at,
        exists (
          select 1 from audit_events r
          where r.organization_id = e.organization_id and r.approval_id = e.approval_id and r.kind = 'action_result'
            and r.details->>'status' = 'PROVIDER_NOT_REGISTERED' and r.created_at >= e.created_at
        ) as provider_missing
      from audit_events e
      where e.organization_id = a.organization_id and e.approval_id = a.id and e.kind = 'governor_decision'
        and e.created_at > ap.approved_at
      order by e.created_at desc, e.id desc
      limit 1
    ) d on true
    left join lateral (
      select r.details from audit_events r
      where r.organization_id = a.organization_id and r.approval_id = a.id and r.kind = 'action_result'
        and r.details->>'status' = 'PRECONDITION_FAILED' and r.created_at >= d.created_at
      order by r.created_at desc, r.id desc
      limit 1
    ) b on true
    left join lateral (
      select max(e.created_at) as requeued_at from audit_events e
      where e.organization_id = a.organization_id and e.approval_id = a.id and e.kind = 'approval_requeued'
    ) q on true
    where a.organization_id = ${organizationId} and a.id in (${sql.join(
      ids.map((id) => sql`${id}::uuid`),
      sql`, `,
    )})
  `);
  for (const row of rows) {
    result.set(row.approval_id, {
      lastEvaluation:
        row.outcome !== null && row.evaluated_at !== null
          ? {
              outcome: row.outcome as DecisionOutcome,
              ruleCode: row.rule_code,
              at: new Date(row.evaluated_at).toISOString(),
              providerNotRegistered: row.provider_missing === true,
              blockedBy: row.blocked_code !== null ? { code: row.blocked_code, reason: row.blocked_reason ?? '' } : null,
            }
          : null,
      lastRequeuedAt: row.requeued_at === null ? null : new Date(row.requeued_at).toISOString(),
    });
  }
  return result;
}
