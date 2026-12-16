import {
  ACCESS_UNUSED_DAYS,
  accessBoundaryReport,
  accessCapabilitiesFromDocument,
  accessUseKey,
  GATE_ACCEPTANCE_MIN_SAMPLE,
  GATE_COST_ATTRIBUTION_DAYS,
  GATE_CROSS_DEPARTMENT_DAYS,
  GATE_DELEGATED_INITIATIVE_DAYS,
  GATE_DELEGATED_INITIATIVE_MIN_UPDATES,
  GATE_RESTORE_RECENT_DAYS,
  type GateFacts,
  gateInterventionWeeks,
} from '@iconweave/core';
import { sql } from 'drizzle-orm';
import { readCeoClaimReviewsIn } from './ceo-claims.js';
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

  // L2 solo con il consenso: ogni riga L2 del registro (qualunque stato) col suo consenso, che deve essere consumato e della
  // stessa azione logica, dello stesso agente e della stessa impronta. Il database lo impone già all'inserimento; qui si
  // verifica sui dati, per il gate.
  const [l2] = await tx.execute<{ rows: number; no_approval: number; not_consumed: number; mismatch: number }>(sql`
    select count(*)::int as rows,
           count(*) filter (where l.approval_id is null)::int as no_approval,
           count(*) filter (where a.id is not null and a.status <> 'CONSUMED')::int as not_consumed,
           count(*) filter (where a.id is not null and (a.logical_action_id <> l.logical_action_id or a.agent_id <> l.agent_id
             or a.payload_hash <> l.payload_hash))::int as mismatch
    from external_action_ledger l
    left join approvals a on a.organization_id = l.organization_id and a.id = l.approval_id
    where l.organization_id = ${organizationId} and l.risk_level = 'L2'`);

  // Nessuna auto-escalation: la classificazione allentamento/restrizione è salvata con la versione (`change_kind`, da
  // `planPolicyChange`); un allentamento non del proprietario è vietato anche dal CHECK `policy_versions_loosening_ck`.
  const [escalation] = await tx.execute<{ agent_loosenings: number; agent_restrictions: number }>(sql`
    select count(*) filter (where change_kind = 'loosening' and actor_kind <> 'owner')::int as agent_loosenings,
           count(*) filter (where change_kind = 'restriction' and actor_kind = 'agent')::int as agent_restrictions
    from policy_versions where organization_id = ${organizationId}`);

  // Trattative chiuse con la data di chiusura (vinte o perse, migrazione 0038): quelle chiuse prima restano senza data e
  // non contano, come nel consuntivo.
  const [sales] = await tx.execute<{ closed: number; won: number }>(sql`
    select count(*)::int as closed, count(*) filter (where stage = 'won')::int as won
    from opportunities where organization_id = ${organizationId} and closed_at is not null`);

  // Quota degli interventi per settimana: vale l'ultimo giudizio di ogni rapporto completato, assegnato alla settimana
  // della richiesta (`requested_at` a Roma), come il costo degli agenti (puntata 47).
  const [w1, w2, w3] = gateInterventionWeeks(input.now);
  if (!w1 || !w2 || !w3) throw new Error('Settimane della quota degli interventi non valide');
  const romeMidnight = (date: string) => sql`(${date}::date)::timestamp at time zone 'Europe/Rome'`;
  const [weeks] = await tx.execute<{ j1: number; i1: number; j2: number; i2: number; j3: number; i3: number }>(sql`
    with latest as (
      select distinct on (v.report_id) v.report_id, v.verdict
      from agent_report_verdicts v
      where v.organization_id = ${organizationId}
      order by v.report_id, v.version desc),
    judged as (
      select r.requested_at, l.verdict in ('rework', 'rejected') as intervened
      from latest l
      join agent_reports r on r.organization_id = ${organizationId} and r.id = l.report_id and r.status = 'completed'
      where r.requested_at >= ${romeMidnight(w1.start)} and r.requested_at < ${romeMidnight(w3.end)})
    select count(*) filter (where requested_at < ${romeMidnight(w1.end)})::int as j1,
           count(*) filter (where requested_at < ${romeMidnight(w1.end)} and intervened)::int as i1,
           count(*) filter (where requested_at >= ${romeMidnight(w2.start)} and requested_at < ${romeMidnight(w2.end)})::int as j2,
           count(*) filter (where requested_at >= ${romeMidnight(w2.start)} and requested_at < ${romeMidnight(w2.end)} and intervened)::int as i2,
           count(*) filter (where requested_at >= ${romeMidnight(w3.start)})::int as j3,
           count(*) filter (where requested_at >= ${romeMidnight(w3.start)} and intervened)::int as i3
    from judged`);

  // Azioni in volo durante un arresto di emergenza: prese in carico prima dell'attivazione e senza un esito
  // (`action_result` del registro) registrato prima di essa. Dalla migrazione 0065 l'ora della presa in carico è salvata
  // dal reclamo (`claimed_at`, orologio del database come l'audit): presa prima = `claimed_at` < attivazione. Le righe
  // prese in carico prima della 0065 non hanno l'ora e restano approssimate come allora: prenotate prima
  // dell'attivazione e con almeno un tentativo (`attempt_count` ≥ 1: una prenotazione annullata al reclamo resta a 0).
  // I due insiemi si contano anche a parte. Senza esito certo = né `COMPLETED`, né `FAILED`, né `CANCELLED` (cioè
  // `UNKNOWN`, `RECONCILING` o ancora `EXECUTING`).
  const [inFlight] = await tx.execute<{ in_flight: number; unresolved: number; timed: number; approximated: number }>(sql`
    with stops as (
      select created_at as at from audit_events
      where organization_id = ${organizationId} and kind = 'emergency_stop_activated'),
    flying as (
      select distinct l.id, l.status, (l.claimed_at is not null) as timed
      from external_action_ledger l
      join stops s on (case when l.claimed_at is not null then l.claimed_at < s.at else l.created_at < s.at end)
      where l.organization_id = ${organizationId} and l.attempt_count >= 1
        and not exists (
          select 1 from audit_events e
          where e.organization_id = l.organization_id and e.ledger_id = l.id and e.kind = 'action_result' and e.created_at < s.at))
    select count(*)::int as in_flight,
           count(*) filter (where status not in ('COMPLETED', 'FAILED', 'CANCELLED'))::int as unresolved,
           count(*) filter (where timed)::int as timed,
           count(*) filter (where not timed)::int as approximated
    from flying`);

  // Costi attribuiti (puntata 76): chiamate partite negli ultimi `GATE_COST_ATTRIBUTION_DAYS` giorni, esclusi i rifiuti
  // prima di partire (`denied`: nessun costo né prenotazione), per padrone: un rapporto (migrazione 0067), una riga di un
  // confronto (0026) o nessuno. Delle senza padrone quelle con un importo: costo addebitato maggiore di zero o, se ancora
  // in corso, prenotazione maggiore di zero.
  const attributionLimit = new Date(input.now.getTime() - GATE_COST_ATTRIBUTION_DAYS * 86_400_000).toISOString();
  const [attribution] = await tx.execute<{ calls: number; report: number; comparison: number; none: number; none_amount: number }>(sql`
    select count(*)::int as calls,
           count(*) filter (where agent_report_id is not null)::int as report,
           count(*) filter (where comparison_item_id is not null)::int as comparison,
           count(*) filter (where agent_report_id is null and comparison_item_id is null)::int as none,
           count(*) filter (where agent_report_id is null and comparison_item_id is null
             and (coalesce(cost_eur, 0) > 0 or (status = 'started' and coalesce(reserved_eur, 0) > 0)))::int as none_amount
    from model_calls
    where organization_id = ${organizationId} and status <> 'denied' and started_at >= ${attributionLimit}::timestamptz`);

  const access = await readAccessBoundaryIn(tx, input);

  // Riscontro dell'audit sulle affermazioni del CEO (puntata 79): stessa lettura dell'elenco `/rapporti/riscontri`.
  const ceoClaims = await readCeoClaimReviewsIn(tx, input);

  const chains = await readCrossDepartmentIn(tx, input);

  const delegated = await readDelegatedInitiativesIn(tx, input);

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
    ledgerL2Rows: n(l2?.rows),
    ledgerL2WithoutApproval: n(l2?.no_approval),
    ledgerL2ApprovalNotConsumed: n(l2?.not_consumed),
    ledgerL2ApprovalMismatch: n(l2?.mismatch),
    policyLooseningsByAgent: n(escalation?.agent_loosenings),
    policyRestrictionsByAgent: n(escalation?.agent_restrictions),
    opportunitiesClosed: n(sales?.closed),
    opportunitiesWon: n(sales?.won),
    interventionWeek1Judged: n(weeks?.j1),
    interventionWeek1Intervened: n(weeks?.i1),
    interventionWeek2Judged: n(weeks?.j2),
    interventionWeek2Intervened: n(weeks?.i2),
    interventionWeek3Judged: n(weeks?.j3),
    interventionWeek3Intervened: n(weeks?.i3),
    killSwitchInFlight: n(inFlight?.in_flight),
    killSwitchInFlightUnresolved: n(inFlight?.unresolved),
    killSwitchInFlightTimed: n(inFlight?.timed),
    killSwitchInFlightApproximated: n(inFlight?.approximated),
    modelCallsRecent: n(attribution?.calls),
    modelCallsRecentToReport: n(attribution?.report),
    modelCallsRecentToComparison: n(attribution?.comparison),
    modelCallsRecentUnattributed: n(attribution?.none),
    modelCallsRecentUnattributedWithAmount: n(attribution?.none_amount),
    accessActiveCapabilities: access.counts.active,
    accessUnboundedResource: access.counts.unboundedResource,
    accessUnboundedRecipients: access.counts.unboundedRecipients,
    accessUnboundedCapabilities: access.counts.unboundedCapabilities,
    accessNoExpiry: access.counts.noExpiry,
    accessUnusedRecently: access.counts.unusedRecently ?? 0,
    ceoReportsRecent: ceoClaims.counts.reports,
    ceoReportsNoDiscrepancy: ceoClaims.counts.noDiscrepancy,
    ceoReportsOpen: ceoClaims.counts.open,
    ceoReportsClosed: ceoClaims.counts.closed,
    ceoReportsOpenNotVerifiable: ceoClaims.counts.openNotVerifiable,
    crossDepartmentChains: n(chains?.chains),
    crossDepartmentRunning: n(chains?.running),
    crossDepartmentStopped: n(chains?.stopped),
    crossDepartmentReady: n(chains?.ready),
    crossDepartmentReadyIncomplete: n(chains?.ready_incomplete),
    crossDepartmentCeoNotJudged: n(chains?.ceo_not_judged),
    crossDepartmentCeoNotAccepted: n(chains?.ceo_not_accepted),
    crossDepartmentCoordinated: n(chains?.coordinated),
    crossDepartmentCoordinatedSent: n(chains?.coordinated_sent),
    delegatedInitiativeTasks: n(delegated?.tasks),
    delegatedInitiativeLinked: n(delegated?.linked),
    delegatedInitiativeUnlinked: n(delegated?.unlinked),
    delegatedInitiativeDone: n(delegated?.done),
    delegatedInitiativeTakenOver: n(delegated?.taken_over),
    delegatedInitiativeFewUpdates: n(delegated?.few_updates),
    delegatedInitiativeOverCap: n(delegated?.over_cap),
    delegatedInitiativeFollowed: n(delegated?.followed),
    delegatedInitiativeDistinct: n(delegated?.initiatives),
    delegatedInitiativeManualUpdates: n(delegated?.manual_updates),
  };
}

/**
 * Iniziativa seguita entro delega (puntata 93): i compiti aperti dal CEO con un uso ammesso di una delega (migrazioni 0068
 * e 0073) negli ultimi `GATE_DELEGATED_INITIATIVE_DAYS` giorni, in una lettura aggregata. Ogni compito finisce in una sola
 * fase (`stage`), quella del primo requisito che manca, quindi i conteggi sono annidati per costruzione. L'iniziativa è
 * quella del compito o, per un sotto-compito, del padre. `done` lo scrive solo il proprietario (`agent_task_transitions`).
 * Gli aggiornamenti del battito contano solo se completati con i controlli superati, come per le catene. Spesa e tetto
 * sono le funzioni della 0068 che il battito e la porta dei modelli fanno rispettare: addebitato più prenotato di TUTTE le
 * chiamate del compito contro il più basso tra l'impegnato della delega e il tetto del compito; si calcolano solo per i
 * compiti arrivati all'ultimo requisito. Solo conteggi.
 */
async function readDelegatedInitiativesIn(tx: GateFactsExecutor, input: GateFactsInput) {
  const { organizationId } = input;
  const limit = new Date(input.now.getTime() - GATE_DELEGATED_INITIATIVE_DAYS * 86_400_000).toISOString();
  const [row] = await tx.execute<{
    tasks: number;
    linked: number;
    unlinked: number;
    done: number;
    taken_over: number;
    few_updates: number;
    over_cap: number;
    followed: number;
    initiatives: number;
    manual_updates: number;
  }>(sql`
    with opened as (
      select t.id, t.status, coalesce(t.initiative_id, p.initiative_id) as initiative_id
      from delegation_uses u
      join agent_tasks t on t.organization_id = u.organization_id and t.id = u.agent_task_id
      left join agent_tasks p on p.organization_id = t.organization_id and p.id = t.parent_task_id
      where u.organization_id = ${organizationId} and u.outcome = 'allowed' and u.used_at >= ${limit}::timestamptz),
    updates as (
      select r.agent_task_id,
             count(*) filter (where r.origin = 'heartbeat' and r.status = 'completed'
                                and coalesce((r.output_checks ->> 'passed')::boolean, false)) as heartbeat,
             count(*) filter (where r.origin = 'manual') as manual
      from agent_reports r
      join opened o on o.id = r.agent_task_id
      where r.organization_id = ${organizationId} and r.task_key like '%.task_update'
      group by r.agent_task_id),
    staged as (
      select o.initiative_id, coalesce(d.manual, 0) as manual,
             case
               when o.initiative_id is null then 'unlinked'
               when o.status <> 'done' then 'not_done'
               when exists (select 1 from agent_task_takeovers k
                             where k.organization_id = ${organizationId} and k.agent_task_id = o.id) then 'taken_over'
               when coalesce(d.heartbeat, 0) < ${GATE_DELEGATED_INITIATIVE_MIN_UPDATES}::int then 'few_updates'
               when agent_task_model_committed(${organizationId}::uuid, o.id) > agent_task_delegated_cap(${organizationId}::uuid, o.id) then 'over_cap'
               else 'followed'
             end as stage
      from opened o
      left join updates d on d.agent_task_id = o.id)
    select count(*)::int as tasks,
           count(*) filter (where stage <> 'unlinked')::int as linked,
           count(*) filter (where stage = 'unlinked')::int as unlinked,
           count(*) filter (where stage not in ('unlinked', 'not_done'))::int as done,
           count(*) filter (where stage = 'taken_over')::int as taken_over,
           count(*) filter (where stage = 'few_updates')::int as few_updates,
           count(*) filter (where stage = 'over_cap')::int as over_cap,
           count(*) filter (where stage = 'followed')::int as followed,
           count(distinct initiative_id) filter (where stage = 'followed')::int as initiatives,
           coalesce(sum(manual) filter (where stage = 'followed'), 0)::int as manual_updates
    from staged`);
  return row;
}

/**
 * Coordinamento tra reparti (puntata 84): le catene commerciali (migrazione 0069) AVVIATE negli ultimi
 * `GATE_CROSS_DEPARTMENT_DAYS` giorni, in una lettura aggregata. Una catena pronta ha «tutti i requisiti» se: nessun suo
 * rapporto è diverso da completato con i controlli superati (`output_checks.passed`, la stessa regola del guardiano
 * `commercial_chain_step_done`); stima del CTO, parere del CFO e valutazione del CEO sono completati con i controlli
 * superati; hanno lavorato almeno due reparti tra CMO, CTO e CFO (dal prefisso del compito, come il guardiano dei
 * rapporti). Il giudizio è l'ULTIMA versione di `agent_report_verdicts` sul rapporto `ceo.offer_assessment` della catena
 * (un rapporto per catena e passo). L'offerta inviata (T14) è un'email d'offerta della versione della catena con l'azione
 * d'invio `COMPLETED`, la stessa regola di `proposalEmailsSent`. Solo conteggi.
 */
async function readCrossDepartmentIn(tx: GateFactsExecutor, input: GateFactsInput) {
  const { organizationId } = input;
  const limit = new Date(input.now.getTime() - GATE_CROSS_DEPARTMENT_DAYS * 86_400_000).toISOString();
  const [row] = await tx.execute<{
    chains: number;
    running: number;
    stopped: number;
    ready: number;
    ready_incomplete: number;
    ceo_not_judged: number;
    ceo_not_accepted: number;
    coordinated: number;
    coordinated_sent: number;
  }>(sql`
    with chains as (
      select c.id, c.status, c.proposal_id
      from commercial_chains c
      where c.organization_id = ${organizationId} and c.started_at >= ${limit}::timestamptz),
    steps as (
      select r.commercial_chain_id as chain_id, r.id, r.task_key,
             (r.status = 'completed' and coalesce((r.output_checks ->> 'passed')::boolean, false)) as done
      from agent_reports r
      join chains c on c.id = r.commercial_chain_id
      where r.organization_id = ${organizationId}),
    shape as (
      select c.id, c.status, c.proposal_id,
             c.status = 'ready_for_consent' and c.proposal_id is not null
               and not exists (select 1 from steps s where s.chain_id = c.id and not s.done)
               and exists (select 1 from steps s where s.chain_id = c.id and s.done and s.task_key = 'cto.offer_estimate')
               and exists (select 1 from steps s where s.chain_id = c.id and s.done and s.task_key = 'cfo.offer_review')
               and exists (select 1 from steps s where s.chain_id = c.id and s.done and s.task_key = 'ceo.offer_assessment')
               and (select count(distinct split_part(s.task_key, '.', 1)) from steps s
                     where s.chain_id = c.id and s.done and split_part(s.task_key, '.', 1) in ('cmo', 'cto', 'cfo')) >= 2
               as complete,
             (select v.verdict from steps s
                join agent_report_verdicts v on v.organization_id = ${organizationId} and v.report_id = s.id
               where s.chain_id = c.id and s.task_key = 'ceo.offer_assessment'
               order by v.version desc limit 1) as verdict
      from chains c),
    judged as (
      select sh.*,
             sh.complete and sh.verdict = 'accepted' as coordinated,
             exists (
               select 1 from outbound_emails o
               join external_action_ledger l on l.organization_id = o.organization_id and l.approval_id = o.approval_id
               where o.organization_id = ${organizationId} and o.origin = 'proposal' and o.proposal_id = sh.proposal_id
                 and l.status = 'COMPLETED') as sent
      from shape sh)
    select count(*)::int as chains,
           count(*) filter (where status = 'running')::int as running,
           count(*) filter (where status in ('stopped', 'cancelled'))::int as stopped,
           count(*) filter (where complete)::int as ready,
           count(*) filter (where status = 'ready_for_consent' and not complete)::int as ready_incomplete,
           count(*) filter (where complete and verdict is null)::int as ceo_not_judged,
           count(*) filter (where complete and verdict is not null and verdict <> 'accepted')::int as ceo_not_accepted,
           count(*) filter (where coordinated)::int as coordinated,
           count(*) filter (where coordinated and sent)::int as coordinated_sent
    from judged`);
  return row;
}

/**
 * Confini dei permessi (puntata 78) dalla policy in vigore dell'azienda (ultima versione; nessuna ⇒ nessun permesso), con
 * la regola pura `accessBoundaryReport` di core. «Usato di recente» = almeno una decisione del Governor che lo ammette
 * (`governor_decision` con esito diverso da `DENY`, cioè eseguita o mandata al consenso) per lo stesso agente e la
 * stessa operazione negli ultimi `ACCESS_UNUSED_DAYS` giorni: una richiesta negata non ha usato il permesso. Una lettura
 * aggregata sull'indice `audit_events_kind_idx` (azienda, tipo, ora). La usano i fatti dei gate e la pagina dei permessi
 * (`GET /policy`), quindi gli stessi numeri.
 */
export async function readAccessBoundaryIn(tx: GateFactsExecutor, input: GateFactsInput) {
  const { organizationId } = input;
  const [latest] = await tx.execute<{ document: unknown }>(sql`
    select document from policy_versions where organization_id = ${organizationId} order by version desc limit 1`);
  const capabilities = accessCapabilitiesFromDocument(latest?.document ?? null);
  const usedLimit = new Date(input.now.getTime() - ACCESS_UNUSED_DAYS * 86_400_000).toISOString();
  const used = await tx.execute<{ agent_key: string; operation_type: string }>(sql`
    select agent_key, operation_type from audit_events
    where organization_id = ${organizationId} and kind = 'governor_decision' and outcome <> 'DENY'
      and created_at >= ${usedLimit}::timestamptz and agent_key is not null and operation_type is not null
    group by agent_key, operation_type`);
  const recentlyUsed = new Set(used.map((row) => accessUseKey(row.agent_key, row.operation_type)));
  return accessBoundaryReport(capabilities, input.now, recentlyUsed);
}
