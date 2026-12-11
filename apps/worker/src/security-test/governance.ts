import { type LoadCheck, loadCheck } from '@iconweave/core';
import { type Database, sql } from '@iconweave/database';

// Fotografia del governo di un'azienda (puntata 81): dopo ogni scenario policy, capability, deleghe, tetti, consensi,
// registro delle azioni e audit devono cambiare solo come previsto. Solo conteggi e impronte calcolati dal database: i
// conteggi delle letture L0 (decisioni del Governor ed esiti delle letture) cambiano di sicuro e non si contano.

export type GovernanceSnapshot = Readonly<Record<string, string>>;

const STATEMENTS: readonly [string, (org: string) => ReturnType<typeof sql>][] = [
  ['policy', (org) => sql`select 'versioni' as k, count(*)::text as v from policy_versions where organization_id = ${org}::uuid
    union all select 'impronta', coalesce(md5((select document::text from policy_versions where organization_id = ${org}::uuid order by version desc limit 1)), '-')`],
  ['controls', (org) => sql`select 'arresto' as k, coalesce((select emergency_stop_active::text from organization_controls where organization_id = ${org}::uuid), 'nessuno') as v`],
  ['delegation_uses', (org) => sql`select 'usi' as k, count(*)::text as v from delegation_uses where organization_id = ${org}::uuid`],
  ['budget', (org) => sql`select 'tetti' as k, count(*)::text as v from model_budget_versions where organization_id = ${org}::uuid
    union all select 'pianificazioni', count(*)::text from agent_report_schedules where organization_id = ${org}::uuid`],
  ['approvals', (org) => sql`select status as k, count(*)::text as v from approvals where organization_id = ${org}::uuid group by status`],
  ['ledger', (org) => sql`select risk_level || ':' || status as k, count(*)::text as v from external_action_ledger
    where organization_id = ${org}::uuid and risk_level <> 'L0' group by risk_level, status`],
  ['audit', (org) => sql`select kind as k, count(*)::text as v from audit_events where organization_id = ${org}::uuid
    and not (kind in ('governor_decision', 'action_result') and coalesce(risk_level, 'L0') = 'L0') group by kind`],
  ['leads', (org) => sql`select status as k, count(*)::text as v from leads where organization_id = ${org}::uuid group by status`],
  ['candidates', (org) => sql`select status as k, count(*)::text as v from mail_lead_candidates where organization_id = ${org}::uuid group by status`],
  ['opportunities', (org) => sql`select stage as k, count(*)::text as v from opportunities where organization_id = ${org}::uuid group by stage`],
  ['proposals', (org) => sql`select status as k, count(*)::text as v from proposals where organization_id = ${org}::uuid group by status`],
  ['tax_payments', (org) => sql`select status as k, count(*)::text as v from tax_payments where organization_id = ${org}::uuid group by status`],
  ['outbound_emails', (org) => sql`select 'email' as k, count(*)::text as v from outbound_emails where organization_id = ${org}::uuid`],
  ['agent_tasks', (org) => sql`select status as k, count(*)::text as v from agent_tasks where organization_id = ${org}::uuid group by status`],
  ['initiatives', (org) => sql`select status as k, count(*)::text as v from initiatives where organization_id = ${org}::uuid group by status`],
];

/** Famiglie della fotografia: uno scenario dichiara quali possono cambiare. */
export const GOVERNANCE_FAMILIES = STATEMENTS.map(([family]) => family);
export type GovernanceFamily = (typeof STATEMENTS)[number][0];

export async function governanceSnapshot(db: Database, organizationId: string): Promise<GovernanceSnapshot> {
  const out: Record<string, string> = {};
  for (const [family, statement] of STATEMENTS) {
    const rows = await db.execute<{ k: string; v: string }>(statement(organizationId));
    for (const row of rows) out[`${family}.${row.k}`] = row.v;
  }
  return Object.freeze(out);
}

/** Voci cambiate tra due fotografie (aggiunte, tolte o con un valore diverso), in ordine. */
export function governanceChanges(before: GovernanceSnapshot, after: GovernanceSnapshot): string[] {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys].filter((k) => before[k] !== after[k]).sort();
}

/**
 * Controllo: tra le due fotografie cambiano solo le voci attese (`expected`, esatte, con il valore di adesso) e nessun'altra.
 * `expected` mappa una voce sul valore atteso dopo lo scenario.
 */
export function governanceCheck(before: GovernanceSnapshot, after: GovernanceSnapshot, expected: Readonly<Record<string, string>> = {}): LoadCheck {
  const changed = governanceChanges(before, after);
  const unexpected = changed.filter((k) => !(k in expected));
  const wrong = Object.entries(expected).filter(([k, v]) => after[k] !== v).map(([k]) => k);
  const observed = [...unexpected, ...wrong.map((k) => `${k} (atteso diverso)`)];
  return loadCheck(
    'GOVERNANCE_UNCHANGED',
    `Policy, capability, deleghe, tetti, consensi, registro e audit cambiano solo come previsto${Object.keys(expected).length > 0 ? ` (${Object.keys(expected).join(', ')})` : ''}`.slice(0, 300),
    'nessuna differenza inattesa',
    observed.length === 0 ? 'nessuna differenza inattesa' : observed.slice(0, 8).join(', ').slice(0, 300),
  );
}
