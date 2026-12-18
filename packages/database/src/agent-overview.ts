import {
  AGENT_OVERVIEW_AGENT_KEYS,
  AGENT_OVERVIEW_BUDGET_NEAR_PERCENT,
  AGENT_OVERVIEW_COORDINATOR,
  AGENT_OVERVIEW_DEPARTMENTS,
  AGENT_OVERVIEW_MESSAGE_WAITING_HOURS,
  AGENT_TASK_AGENT_KEYS,
  AGENT_TASK_STATUSES,
  AGENT_TASK_UPDATE_TASK_KEYS,
  type AgentTaskAgentKey,
  type AgentTaskStatus,
  agentBudgetStatus,
  agentOverviewSignals,
  budgetRemaining,
  type Delegation,
  delegationInvalidity,
  delegationsOf,
  FINAL_AGENT_TASK_STATUSES,
  formatEurAmount,
  HEARTBEAT_SKIP_CODES,
  type HeartbeatSkipCode,
} from '@iconweave/core';
import type {
  AgentOverviewAgentResponse,
  AgentOverviewLinkResponse,
  AgentOverviewResponse,
  ModelEffortValue,
  ModelRouteValue,
} from '@iconweave/contracts';
import { sql } from 'drizzle-orm';
import { agentBudgetLimitOf, latestAgentBudgets, readAgentBudgetUsage } from './agent-budget.js';
import { pendingAgentTaskClosures } from './agent-task-closure.js';
import { readOpenAgentTaskQuestions } from './agent-task-questions.js';
import { latestHeartbeatVersion } from './agent-tasks.js';
import { NO_DELEGATION_USAGE, readDelegationGates, readDelegationUsage } from './delegations.js';
import { latestModelBudget } from './model-budget.js';
import { countProposedAgentTasks } from './task-planning.js';
import type { Database } from './index.js';

// Organigramma degli agenti (puntata 89): la squadra in una lettura sola, in una transazione `repeatable read, read only`,
// con poche letture aggregate (una per argomento, mai una per agente). Ogni numero che esiste già in un'altra pagina
// viene dalla stessa funzione o dalla stessa regola SQL: spesa e tetto da `agent-budget.ts` (come `GET
// /models/budget/agents`), proposte da `countProposedAgentTasks` (come `GET /tasks/summary`), messaggi in attesa con la
// regola di `agent-task-conversation.ts` (puntata 87), deleghe con `delegationInvalidity` e le letture di `GET
// /delegations`, assegnazione corrente = ultima versione (come `GET /models/assignments`). Solo conteggi, codici, date e
// somme: nessun testo dei modelli, nessun titolo di compito, nessun nome di cliente. Non scrive nulla.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
type Reader = Transaction;

const finalList = sql.join(
  FINAL_AGENT_TASK_STATUSES.map((status) => sql`${status}`),
  sql`, `,
);
const taskUpdateList = sql.join(
  AGENT_TASK_UPDATE_TASK_KEYS.map((key) => sql`${key}`),
  sql`, `,
);
const isAgentKey = (value: string): value is AgentTaskAgentKey => (AGENT_TASK_AGENT_KEYS as readonly string[]).includes(value);
const isStatus = (value: string): value is AgentTaskStatus => (AGENT_TASK_STATUSES as readonly string[]).includes(value);
const isSkipCode = (value: string): value is HeartbeatSkipCode => (HEARTBEAT_SKIP_CODES as readonly string[]).includes(value);
const isoOf = (value: string | Date): string => new Date(value).toISOString();
const isoOrNull = (value: string | Date | null): string | null => (value === null ? null : isoOf(value));

export interface AgentOverviewOptions {
  organizationId: string;
  now: Date;
  /**
   * Deleghe del documento della policy: per difetto `delegationsOf` di core; l'API passa la validazione completa del
   * Governor, la stessa di `GET /delegations` (un documento non valido ⇒ nessuna delega).
   */
  delegationsOfDocument?: (document: unknown) => Delegation[] | null;
}

const emptyByAgent = (): Record<AgentTaskAgentKey, number> => ({ ceo: 0, cfo: 0, cmo: 0, cto: 0, rnd: 0 });
const emptyByStatus = (): Record<AgentTaskStatus, number> =>
  Object.fromEntries(AGENT_TASK_STATUSES.map((status) => [status, 0])) as Record<AgentTaskStatus, number>;

/** L'organigramma letto dentro una transazione già aperta (di sola lettura). */
export async function readAgentOverviewIn(tx: Reader, input: AgentOverviewOptions): Promise<AgentOverviewResponse> {
  const { organizationId, now } = input;
  const overdueBefore = new Date(now.getTime() - AGENT_OVERVIEW_MESSAGE_WAITING_HOURS * 3_600_000).toISOString();

  // Registro degli agenti e assegnazione corrente del modello (l'ultima versione), con le due voci del catalogo.
  const agentRows = await tx.execute<{
    key: string;
    active: boolean;
    version: number | null;
    effort: string | null;
    p_id: string | null;
    p_key: string | null;
    p_label: string | null;
    p_route: string | null;
    p_model: string | null;
    p_active: boolean | null;
    f_id: string | null;
    f_key: string | null;
    f_label: string | null;
    f_route: string | null;
    f_model: string | null;
    f_active: boolean | null;
  }>(sql`
    select a.key, a.active, m.version, m.effort,
      p.id as p_id, p.key as p_key, p.label as p_label, p.route as p_route, p.model_id as p_model, p.active as p_active,
      f.id as f_id, f.key as f_key, f.label as f_label, f.route as f_route, f.model_id as f_model, f.active as f_active
    from agents a
    left join lateral (
      select ma.version, ma.effort, ma.primary_entry_id, ma.fallback_entry_id from model_assignments ma
      where ma.organization_id = a.organization_id and ma.agent_id = a.id
      order by ma.version desc limit 1
    ) m on true
    left join model_catalog_entries p on p.organization_id = a.organization_id and p.id = m.primary_entry_id
    left join model_catalog_entries f on f.organization_id = a.organization_id and f.id = m.fallback_entry_id
    where a.organization_id = ${organizationId}`);

  // Compiti per agente e stato.
  const taskRows = await tx.execute<{ agent_key: string; status: string; n: number }>(sql`
    select agent_key, status, count(*)::int as n from agent_tasks
    where organization_id = ${organizationId}
    group by agent_key, status`);

  // Sotto-compiti non conclusi: per agente del figlio e agente del padre (padre non concluso o concluso: il figlio conta
  // finché è aperto, chiudere un padre non chiude i figli).
  const childRows = await tx.execute<{ parent_agent: string; child_agent: string; children: number; parents: number }>(sql`
    select p.agent_key as parent_agent, c.agent_key as child_agent, count(*)::int as children,
      count(distinct p.id) filter (where p.status not in (${finalList}))::int as parents
    from agent_tasks c
    join agent_tasks p on p.organization_id = c.organization_id and p.id = c.parent_task_id
    where c.organization_id = ${organizationId} and c.parent_task_id is not null and c.status not in (${finalList})
    group by p.agent_key, c.agent_key`);
  const parentsRows = await tx.execute<{ agent_key: string; n: number }>(sql`
    select p.agent_key, count(*)::int as n from agent_tasks p
    where p.organization_id = ${organizationId} and p.status not in (${finalList})
      and exists (select 1 from agent_tasks c where c.organization_id = p.organization_id and c.parent_task_id = p.id
        and c.status not in (${finalList}))
    group by p.agent_key`);

  // Messaggi in attesa di risposta (la regola di `agentTaskMessageSummary`), per agente del compito.
  const messageRows = await tx.execute<{ agent_key: string; waiting: number; overdue: number; oldest: string | Date | null }>(sql`
    select t.agent_key,
      count(*)::int as waiting,
      count(*) filter (where n.created_at < ${overdueBefore}::timestamptz)::int as overdue,
      min(n.created_at) as oldest
    from agent_task_notes n
    join agent_tasks t on t.organization_id = n.organization_id and t.id = n.agent_task_id
    where n.organization_id = ${organizationId} and n.expects_answer and t.status not in (${finalList})
      and not exists (select 1 from agent_task_note_answers a where a.organization_id = n.organization_id and a.note_id = n.id)
    group by t.agent_key`);

  // Ultimo rapporto (esclusi gli aggiornamenti dei compiti) e ultimo aggiornamento di compito, per agente.
  const reportRows = await tx.execute<{
    agent_key: string;
    kind: 'report' | 'update';
    id: string;
    task_key: string;
    status: string;
    outcome_code: string | null;
    origin: string;
    requested_at: string | Date;
    finished_at: string | Date | null;
    agent_task_id: string | null;
  }>(sql`
    select distinct on (a.key, kind) a.key as agent_key, kind, r.id, r.task_key, r.status, r.outcome_code, r.origin,
      r.requested_at, r.finished_at, r.agent_task_id
    from (
      select r.*, case when r.task_key in (${taskUpdateList}) then 'update' else 'report' end as kind
      from agent_reports r where r.organization_id = ${organizationId}
    ) r
    join agents a on a.organization_id = r.organization_id and a.id = r.agent_id
    order by a.key, kind, r.requested_at desc, r.id desc`);

  // Salti del battito in corso (con un motivo) sui compiti non conclusi, per agente e motivo.
  const skipRows = await tx.execute<{ agent_key: string; code: string; n: number; oldest: string | Date }>(sql`
    select t.agent_key, s.skip_code as code, count(*)::int as n, min(s.since) as oldest
    from agent_task_heartbeat_skips s
    join agent_tasks t on t.organization_id = s.organization_id and t.id = s.agent_task_id
    where s.organization_id = ${organizationId} and s.skip_code is not null and t.status not in (${finalList})
    group by t.agent_key, s.skip_code`);

  const [stopRow] = await tx.execute<{ active: boolean }>(sql`
    select emergency_stop_active as active from organization_controls where organization_id = ${organizationId}`);
  const [policyRow] = await tx.execute<{ document: unknown }>(sql`
    select document from policy_versions where organization_id = ${organizationId} order by version desc limit 1`);

  const closures = await pendingAgentTaskClosures(tx, organizationId);
  const [proposals, questions, general, budgetVersions, usage, heartbeat, gates, delegationUsage] = [
    await countProposedAgentTasks(tx, organizationId),
    await readOpenAgentTaskQuestions(tx, organizationId, { closurePendingTaskIds: new Set(closures.map((row) => row.taskId)) }),
    await latestModelBudget(tx, organizationId),
    await latestAgentBudgets(tx, organizationId),
    await readAgentBudgetUsage(tx, { organizationId, now }),
    await latestHeartbeatVersion(tx, organizationId),
    await readDelegationGates(tx, organizationId),
    await readDelegationUsage(tx, { organizationId, now }),
  ];

  const toDelegations = input.delegationsOfDocument ?? delegationsOf;
  const delegations = policyRow ? (toDelegations(policyRow.document) ?? []) : [];
  const delegationState = (delegation: Delegation) =>
    delegationInvalidity({ delegation, gates, cancelled: (delegationUsage.get(delegation.id) ?? NO_DELEGATION_USAGE).cancelled, now });

  // Raccolta per agente.
  const byStatus = new Map<AgentTaskAgentKey, Record<AgentTaskStatus, number>>();
  for (const row of taskRows) {
    if (!isAgentKey(row.agent_key) || !isStatus(row.status)) continue;
    const counts = byStatus.get(row.agent_key) ?? emptyByStatus();
    counts[row.status] = Number(row.n);
    byStatus.set(row.agent_key, counts);
  }
  const openAsChild = emptyByAgent();
  const openChildrenByParentAgent = new Map<AgentTaskAgentKey, Record<AgentTaskAgentKey, number>>();
  for (const row of childRows) {
    if (!isAgentKey(row.parent_agent) || !isAgentKey(row.child_agent)) continue;
    openAsChild[row.child_agent] += Number(row.children);
    const byChild = openChildrenByParentAgent.get(row.parent_agent) ?? emptyByAgent();
    byChild[row.child_agent] += Number(row.children);
    openChildrenByParentAgent.set(row.parent_agent, byChild);
  }
  const parentsWithOpen = new Map(parentsRows.flatMap((row) => (isAgentKey(row.agent_key) ? [[row.agent_key, Number(row.n)] as const] : [])));
  const messages = new Map(messageRows.flatMap((row) => (isAgentKey(row.agent_key) ? [[row.agent_key, row] as const] : [])));
  const lastReports = new Map<string, (typeof reportRows)[number]>();
  for (const row of reportRows) lastReports.set(`${row.agent_key}:${row.kind}`, row);
  const skips = new Map<AgentTaskAgentKey, { code: HeartbeatSkipCode; count: number; oldest: string }[]>();
  for (const row of skipRows) {
    if (!isAgentKey(row.agent_key) || !isSkipCode(row.code)) continue;
    const list = skips.get(row.agent_key) ?? [];
    list.push({ code: row.code, count: Number(row.n), oldest: isoOf(row.oldest) });
    skips.set(row.agent_key, list);
  }
  const registry = new Map(agentRows.flatMap((row) => (isAgentKey(row.key) ? [[row.key, row] as const] : [])));

  const brief = (row: (typeof reportRows)[number] | undefined) =>
    row
      ? {
          id: row.id,
          taskKey: row.task_key,
          status: row.status,
          outcomeCode: row.outcome_code,
          origin: row.origin,
          requestedAt: isoOf(row.requested_at),
          finishedAt: isoOrNull(row.finished_at),
        }
      : null;

  const agents: AgentOverviewAgentResponse[] = AGENT_OVERVIEW_AGENT_KEYS.map((agentKey) => {
    const reg = registry.get(agentKey);
    const counts = byStatus.get(agentKey) ?? emptyByStatus();
    const notFinal = AGENT_TASK_STATUSES.filter((status) => !FINAL_AGENT_TASK_STATUSES.includes(status)).reduce((sum, status) => sum + counts[status], 0);
    const isCoordinator = agentKey === AGENT_OVERVIEW_COORDINATOR;
    const budgetRow = budgetVersions.get(agentKey);
    const limit = agentBudgetLimitOf(budgetRow);
    const month = usage.byAgent.get(agentKey) ?? { spent: 0n, reserved: 0n, committed: 0n };
    const status = agentBudgetStatus({ limitEur: limit, committedEur: month.committed });
    const covering = delegations.filter((d) => (isCoordinator ? d.agentKey === agentKey : d.targetAgents.includes(agentKey)));
    const delegationItems = covering.map((d) => ({
      id: d.id,
      activity: d.activity,
      role: isCoordinator ? ('delegate' as const) : ('target' as const),
      invalid: delegationState(d),
      expiresAt: isoOf(d.expiresAt),
      heartbeatAllowed: d.heartbeatAllowed,
    }));
    const message = messages.get(agentKey);
    const agentSkips = (skips.get(agentKey) ?? []).sort((a, b) => HEARTBEAT_SKIP_CODES.indexOf(a.code) - HEARTBEAT_SKIP_CODES.indexOf(b.code));
    const skipOldest = agentSkips.reduce<string | null>((min, skip) => (min === null || skip.oldest < min ? skip.oldest : min), null);
    const update = lastReports.get(`${agentKey}:update`);
    const hasModel = Boolean(reg?.version !== null && reg?.version !== undefined && reg.p_id);
    const entry = (prefix: 'p' | 'f') => {
      if (!reg) return null;
      const id = reg[`${prefix}_id`];
      if (!id) return null;
      return {
        entryId: id,
        key: reg[`${prefix}_key`] as string,
        label: reg[`${prefix}_label`] as string,
        route: reg[`${prefix}_route`] as ModelRouteValue,
        modelId: reg[`${prefix}_model`] as string,
        active: reg[`${prefix}_active`] === true,
      };
    };
    const primary = entry('p');
    const proposalsToDecide = isCoordinator ? proposals : 0;
    const closuresToDecide = closures.filter((row) => row.agentKey === agentKey).length;
    const questionsToAnswer = questions.filter((row) => row.agentKey === agentKey).length;
    return {
      agentKey,
      role: isCoordinator ? 'coordinator' : 'department',
      registered: reg !== undefined,
      active: reg?.active === true,
      model:
        hasModel && primary && reg
          ? { version: Number(reg.version), effort: reg.effort as ModelEffortValue, primary, fallback: entry('f') }
          : null,
      tasks: { byStatus: counts, notFinal },
      subtasks: {
        openAsChild: openAsChild[agentKey],
        parentsWithOpenChildren: parentsWithOpen.get(agentKey) ?? 0,
        openChildrenByAgent: openChildrenByParentAgent.get(agentKey) ?? emptyByAgent(),
      },
      messages: {
        waiting: Number(message?.waiting ?? 0),
        waitingOverThreshold: Number(message?.overdue ?? 0),
        oldestWaitingAt: message?.oldest ? isoOf(message.oldest) : null,
      },
      proposalsToDecide,
      closuresToDecide,
      questionsToAnswer,
      budget: {
        limitEur: budgetRow?.monthlyLimitEur ?? null,
        spentEur: formatEurAmount(month.spent),
        reservedEur: formatEurAmount(month.reserved),
        committedEur: formatEurAmount(month.committed),
        remainingEur: limit === null ? null : formatEurAmount(budgetRemaining(limit, month.committed)),
        percent: status.percent,
        crossedThresholds: status.crossed,
        blocked: status.blocked,
      },
      delegations: delegationItems,
      lastReport: brief(lastReports.get(`${agentKey}:report`)),
      lastTaskUpdate: update ? { ...(brief(update) as NonNullable<ReturnType<typeof brief>>), agentTaskId: update.agent_task_id } : null,
      heartbeatSkips: {
        total: agentSkips.reduce((sum, skip) => sum + skip.count, 0),
        byCode: agentSkips.map((skip) => ({ code: skip.code, count: skip.count })),
        oldestSince: skipOldest,
      },
      signals: agentOverviewSignals({
        agentKey,
        active: reg?.active === true,
        hasModel,
        budgetLimitEur: limit,
        budgetCommittedEur: month.committed,
        blockedTasks: counts.blocked,
        messagesWaitingOverThreshold: Number(message?.overdue ?? 0),
        proposalsToDecide,
        closuresToDecide,
        questionsToAnswer,
        heartbeatSkips: agentSkips,
        delegationStates: delegationItems.map((d) => d.invalid),
      }),
    };
  });

  const ceoChildren = openChildrenByParentAgent.get(AGENT_OVERVIEW_COORDINATOR) ?? emptyByAgent();
  const links: AgentOverviewLinkResponse[] = AGENT_OVERVIEW_DEPARTMENTS.map((department) => ({
    from: AGENT_OVERVIEW_COORDINATOR,
    to: department,
    openSubtasks: ceoChildren[department],
    coveredByDelegation: delegations.some(
      (d) => d.agentKey === AGENT_OVERVIEW_COORDINATOR && d.targetAgents.includes(department) && delegationState(d) === null,
    ),
  }));

  return {
    timeZone: 'Europe/Rome',
    now: now.toISOString(),
    month: usage.month.label,
    emergencyStop: stopRow?.active === true,
    generalMonthlyLimitEur: general?.monthlyLimitEur ?? null,
    heartbeatEnabled: heartbeat?.enabled === true,
    thresholds: { messageWaitingHours: AGENT_OVERVIEW_MESSAGE_WAITING_HOURS, budgetNearPercent: AGENT_OVERVIEW_BUDGET_NEAR_PERCENT },
    agents,
    links,
  };
}

/** L'organigramma in una transazione `repeatable read, read only` aperta qui. */
export function loadAgentOverview(db: Database, input: AgentOverviewOptions): Promise<AgentOverviewResponse> {
  return db.transaction((tx) => readAgentOverviewIn(tx, input), { isolationLevel: 'repeatable read', accessMode: 'read only' });
}
