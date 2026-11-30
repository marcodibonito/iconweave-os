import { GATE_ACCEPTANCE_MIN_SAMPLE, GATE_RESTORE_RECENT_DAYS, type GateFacts } from '@iconweave/core';
import { sql } from 'drizzle-orm';
import type { Database } from './index.js';
import { readInterruptedWorkIn } from './interrupted-work.js';

// Fatti per le evidenze dei gate G1–G5 (baseline sezione 28): SOLO conteggi e booleani di UNA azienda, mai nomi, email,
// oggetti, testi, importi o identificativi. Tutte le letture filtrano su `organization_id` e avvengono in UNA transazione
// `repeatable read, read only` (`readGateFacts`): una sola fotografia, nessuna scrittura possibile. Il verbale li rilegge
// dentro la propria transazione con `readGateFactsIn`. Che cosa i numeri provano lo decide `evaluateGateEvidence` di
// core; che cosa vale per il rilascio lo decide il proprietario.

export type GateFactsExecutor = Pick<Database, 'execute'>;

/** Opzioni della transazione: una fotografia sola e nessuna scrittura possibile. */
export const GATE_FACTS_READ_TRANSACTION = { isolationLevel: 'repeatable read', accessMode: 'read only' } as const;

/** Oltre, un'azione incerta è «da oltre 24 ore» (come `UNCERTAIN_ESCALATION_HOURS`). */
export const GATE_UNCERTAIN_HOURS = 24;

/** Operazione d'invio delle email (registro delle operazioni di core). */
const MAIL_SEND_OPERATION = 'mail.message.send';

export interface GateFactsInput {
  organizationId: string;
  /** Istante di riferimento (orologio iniettabile): soglia delle 24 ore. */
  now: Date;
}

/** Legge i fatti in una transazione di sola lettura (`GATE_FACTS_READ_TRANSACTION`). */
export async function readGateFacts(db: Database, input: GateFactsInput): Promise<GateFacts> {
  return db.transaction((tx) => readGateFactsIn(tx, input), GATE_FACTS_READ_TRANSACTION);
}

const n = (value: number | string | null | undefined): number => {
  const parsed = typeof value === 'string' ? Number(value) : (value ?? 0);
  if (!Number.isInteger(parsed) || parsed < 0) throw new Error('Conteggio non valido nei fatti dei gate');
  return parsed;
};

/** Le letture, dentro una transazione già aperta dal chiamante. */
export async function readGateFactsIn(tx: GateFactsExecutor, input: GateFactsInput): Promise<GateFacts> {
  const { organizationId } = input;
  const uncertainLimit = new Date(input.now.getTime() - GATE_UNCERTAIN_HOURS * 3_600_000).toISOString();

  const [policy] = await tx.execute<{ versions: number; consumed: number }>(sql`
    select (select count(*) from policy_versions where organization_id = ${organizationId})::int as versions,
           (select count(*) from approvals where organization_id = ${organizationId} and status = 'CONSUMED')::int as consumed`);

  // Registro: incerta da quando l'audit l'ha registrata `UNKNOWN` (come il rapporto del CTO e la scheda del registro).
  const [ledger] = await tx.execute<{
    rows: number;
    uncertain: number;
    over24h: number;
    sends: number;
    duplicates: number;
  }>(sql`
    select count(*)::int as rows,
           count(*) filter (where status in ('UNKNOWN', 'RECONCILING'))::int as uncertain,
           count(*) filter (where status in ('UNKNOWN', 'RECONCILING') and coalesce(
             (select min(e.created_at) from audit_events e
               where e.organization_id = l.organization_id and e.ledger_id = l.id and e.kind = 'action_result'
                 and e.details ->> 'status' = 'UNKNOWN'),
             l.updated_at) < ${uncertainLimit}::timestamptz)::int as over24h,
           count(*) filter (where operation_type = ${MAIL_SEND_OPERATION} and status = 'COMPLETED')::int as sends,
           (select count(*) from (
              select remote_operation_id from external_action_ledger
              where organization_id = ${organizationId} and operation_type = ${MAIL_SEND_OPERATION}
                and status = 'COMPLETED' and remote_operation_id is not null
              group by remote_operation_id having count(*) > 1) d)::int as duplicates
    from external_action_ledger l
    where l.organization_id = ${organizationId}`);

  // Email d'offerta partite con il consenso: l'azione d'invio collegata al consenso dell'email è `COMPLETED` (anche se
  // chiusa a mano come avvenuta dopo la verifica).
  const [proposals] = await tx.execute<{ sent: number }>(sql`
    select count(*)::int as sent
    from outbound_emails o
    join external_action_ledger l on l.organization_id = o.organization_id and l.approval_id = o.approval_id
    where o.organization_id = ${organizationId} and o.origin = 'proposal' and l.status = 'COMPLETED'`);

  // Rapporti: vale l'ultimo giudizio di ciascun rapporto completato.
  const [reports] = await tx.execute<{ completed: number; judged: number; accepted: number; tasks: number; max_per_task: number }>(sql`
    with latest as (
      select distinct on (v.report_id) v.report_id, v.verdict
      from agent_report_verdicts v
      where v.organization_id = ${organizationId}
      order by v.report_id, v.version desc),
    judged as (
      select r.task_key, l.verdict
      from latest l
      join agent_reports r on r.organization_id = ${organizationId} and r.id = l.report_id and r.status = 'completed'),
    per_task as (select task_key, count(*)::int as judged from judged group by task_key)
    select (select count(*) from agent_reports where organization_id = ${organizationId} and status = 'completed')::int as completed,
           (select count(*) from judged)::int as judged,
           (select count(*) from judged where verdict = 'accepted')::int as accepted,
           (select count(*) from per_task where judged >= ${GATE_ACCEPTANCE_MIN_SAMPLE})::int as tasks,
           coalesce((select max(judged) from per_task), 0)::int as max_per_task`);

  const [models] = await tx.execute<{
    budget: boolean;
    costed: number;
    entries: number;
    routes: number;
    comparisons: number;
    assigned: number;
    without_fallback: number;
  }>(sql`
    with assignments as (
      select distinct on (a.agent_id) a.agent_id, a.fallback_entry_id
      from model_assignments a
      where a.organization_id = ${organizationId}
      order by a.agent_id, a.version desc)
    select exists (select 1 from model_budget_versions where organization_id = ${organizationId}) as budget,
           (select count(*) from model_calls where organization_id = ${organizationId} and cost_eur is not null)::int as costed,
           (select count(*) from model_catalog_entries where organization_id = ${organizationId} and active)::int as entries,
           (select count(distinct route) from model_catalog_entries where organization_id = ${organizationId} and active)::int as routes,
           (select count(*) from model_comparisons c
             where c.organization_id = ${organizationId} and c.revealed_at is not null
               and exists (
                 select 1 from model_comparison_votes v
                 join model_comparison_items i on i.organization_id = v.organization_id and i.id = v.item_id
                 where v.organization_id = c.organization_id and i.comparison_id = c.id))::int as comparisons,
           (select count(*) from assignments)::int as assigned,
           (select count(*) from assignments where fallback_entry_id is null)::int as without_fallback`);

  const [stop] = await tx.execute<{ activations: number; releases: number }>(sql`
    select count(*) filter (where kind = 'emergency_stop_activated')::int as activations,
           count(*) filter (where kind = 'emergency_stop_released')::int as releases
    from audit_events
    where organization_id = ${organizationId} and kind in ('emergency_stop_activated', 'emergency_stop_released')`);

  const [telegram] = await tx.execute<{ configured: boolean | null; reconfigure: boolean | null; sent: number }>(sql`
    select c.configured, c.reconfigure_code is not null as reconfigure,
           (select count(*) from notification_messages m where m.organization_id = ${organizationId} and m.status = 'sent')::int as sent
    from (select 1) as one
    left join notification_channel c on c.organization_id = ${organizationId}`);

  // Prove di ripristino riuscite (migrazione 0062): tutte, e quelle finite negli ultimi `GATE_RESTORE_RECENT_DAYS` giorni.
  const restoreLimit = new Date(input.now.getTime() - GATE_RESTORE_RECENT_DAYS * 86_400_000).toISOString();
  const [restore] = await tx.execute<{ passed: number; recent: number }>(sql`
    select count(*)::int as passed, count(*) filter (where finished_at >= ${restoreLimit}::timestamptz)::int as recent
    from backup_runs where organization_id = ${organizationId} and kind = 'restore_test' and status = 'completed'`);

  // Lavoro interrotto (migrazione 0063): la stessa lettura della vista «Ripresa», senza le azioni esterne incerte (le
  // misura già il registro).
  const interrupted = (await readInterruptedWorkIn(tx, { organizationId, now: input.now })).filter((item) => item.kind !== 'ledger');

  return {
    policyVersions: n(policy?.versions),
    approvalsConsumed: n(policy?.consumed),
    ledgerRows: n(ledger?.rows),
    ledgerUncertainOpen: n(ledger?.uncertain),
    ledgerUncertainOver24h: n(ledger?.over24h),
    proposalEmailsSent: n(proposals?.sent),
    reportsCompleted: n(reports?.completed),
    reportsJudged: n(reports?.judged),
    reportsAccepted: n(reports?.accepted),
    tasksWithAcceptanceRate: n(reports?.tasks),
    maxJudgedPerTask: n(reports?.max_per_task),
    budgetSet: models?.budget === true,
    costedModelCalls: n(models?.costed),
    activeCatalogEntries: n(models?.entries),
    activeCatalogRoutes: n(models?.routes),
    comparisonsRevealedWithVotes: n(models?.comparisons),
    assignedAgents: n(models?.assigned),
    assignedAgentsWithoutFallback: n(models?.without_fallback),
    mailSendsCompleted: n(ledger?.sends),
    duplicateRemoteSends: n(ledger?.duplicates),
    emergencyStopActivations: n(stop?.activations),
    emergencyStopReleases: n(stop?.releases),
    telegramConfigured: telegram?.configured === true,
    telegramReconfigureRequired: telegram?.reconfigure === true,
    telegramMessagesSent: n(telegram?.sent),
    restoreTestsPassed: n(restore?.passed),
    restoreTestsPassedRecent: n(restore?.recent),
    interruptedWorkRecent: interrupted.length,
    interruptedWorkOpenOver24h: interrupted.filter((item) => item.stale).length,
  };
}
