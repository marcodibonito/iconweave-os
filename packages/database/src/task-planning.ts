import {
  AGENT_TASK_AGENT_KEYS,
  type AgentTaskAgentKey,
  checkTaskPlanning,
  DAILY_TASK_PROPOSAL_CAP_MAX,
  DAILY_TASK_PROPOSAL_CAP_MIN,
  normalizeTaskTitle,
  OPEN_LEAD_STATUSES,
  planTaskProposals,
  PROPOSED_DAILY_TASK_PROPOSAL_CAP,
  TASK_PLANNING_FACTS_SCHEMA_VERSION,
  TASK_PLANNING_INPUT_LIMITS,
  TASK_PLANNING_TASK_STATUSES,
  type TaskPlanningChecks,
  type TaskPlanningFacts,
  taskPlanningFactsSchema,
  taskPlanningLinkables,
  type TaskPlanningOutput,
  type TaskProposalContentReason,
  type TaskProposalDiscardReason,
  type TaskProposalIssueResponse,
  type TaskProposalResponse,
} from '@iconweave/contracts';
import { daysBetween, romeDate, taskProposalIssues } from '@iconweave/core';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { readBriefingFactsIn } from './briefing-facts.js';
import { agents, agentTaskProposals, agentTasks, agentTaskTransitions, delegationUses } from './generated/schema.js';
import { safeErrorLabel } from './database-failure.js';
import type { Database } from './index.js';
import { capInUse, cleanReportText } from './weekly-review-facts.js';

// Proposte di compito del CEO (`ceo.task_planning`, migrazione 0060, puntata 62, Prompt 2). Due metà:
// - i dati inviati al modello (`readTaskPlanningFacts`): i numeri del briefing che servono a proporre, i compiti non
//   conclusi come conteggi e titoli ripuliti con un riferimento «T…», gli oggetti collegabili (iniziative, trattative, lead)
//   solo con il riferimento e il titolo ripulito, il tetto giornaliero in uso; una fotografia sola, in sola lettura;
// - le scritture (`applyTaskProposals`), nella transazione che completa il rapporto: sotto il lock consultivo del tetto
//   (`iconweave:task-proposal-cap:<azienda>`, lo stesso del database) ogni proposta valida diventa un compito `proposed`
//   con origine `ceo`, le altre si scartano col motivo; ogni proposta si salva in `agent_task_proposals` con il suo esito.
// Il collegamento lo traduce il codice dal riferimento ricevuto; il modello non vede mai un identificativo.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
type Timestamp = string | Date | null;

export const TASK_PLANNING_READ_TRANSACTION = { isolationLevel: 'repeatable read', accessMode: 'read only' } as const;

/** Chiave del lock consultivo del tetto (la stessa della funzione `agent_tasks_lock_proposal_cap` del database). */
export const taskProposalCapLockKey = (organizationId: string): string => `iconweave:task-proposal-cap:${organizationId}`;

const OPEN_INITIATIVE_STATUSES = ['DRAFT', 'PROPOSED', 'EVALUATING', 'AUTHORIZED', 'IN_PROGRESS', 'UNDER_REVIEW', 'BLOCKED'] as const;
const OPEN_OPPORTUNITY_STAGES = ['open', 'proposal'] as const;

/** Tetto in uso e compiti con origine `ceo` creati nel giorno di Roma di `now`. */
export async function readTaskProposalCap(
  tx: Pick<Transaction, 'execute'>,
  organizationId: string,
  now: Date,
): Promise<{ cap: number; capIsProposed: boolean; createdToday: number; remainingToday: number }> {
  const [policy] = await tx.execute<{ document: unknown }>(sql`
    select document from policy_versions where organization_id = ${organizationId} order by version desc limit 1`);
  const limits = ((policy?.document ?? null) as { limits?: Record<string, unknown> } | null)?.limits ?? {};
  const cap = capInUse(limits['dailyTaskProposalCap'], DAILY_TASK_PROPOSAL_CAP_MIN, DAILY_TASK_PROPOSAL_CAP_MAX, PROPOSED_DAILY_TASK_PROPOSAL_CAP);
  const day = romeDate(now);
  const [row] = await tx.execute<{ n: number }>(sql`
    select count(*)::int as n from agent_tasks
    where organization_id = ${organizationId} and origin = 'ceo'
      and created_at >= (${day}::date::timestamp at time zone 'Europe/Rome')
      and created_at < ((${day}::date + 1)::timestamp at time zone 'Europe/Rome')`);
  const createdToday = row?.n ?? 0;
  return { cap: cap.limit, capIsProposed: cap.proposed, createdToday, remainingToday: Math.max(0, cap.limit - createdToday) };
}

export interface TaskPlanningFactsInput {
  organizationId: string;
  now: Date;
}

export async function readTaskPlanningFacts(db: Database, input: TaskPlanningFactsInput): Promise<TaskPlanningFacts> {
  return db.transaction((tx) => readTaskPlanningFactsIn(tx, input), TASK_PLANNING_READ_TRANSACTION);
}

export async function readTaskPlanningFactsIn(tx: Transaction, input: TaskPlanningFactsInput): Promise<TaskPlanningFacts> {
  const { organizationId, now } = input;
  const L = TASK_PLANNING_INPUT_LIMITS;
  const today = romeDate(now);
  const briefing = await readBriefingFactsIn(tx, input);

  const userRows = await tx.execute<{ full_name: string }>(sql`select full_name from users where organization_id = ${organizationId}`);
  const names = [...userRows].map((row) => row.full_name);
  const clean = (value: string, max: number) => cleanReportText(value, max, names).text ?? '';

  // --- compiti non conclusi: conteggi per agente e stato, poi i più recenti con il riferimento ---
  const countRows = await tx.execute<{ agent_key: string; status: string; n: number }>(sql`
    select agent_key, status, count(*)::int as n from agent_tasks
    where organization_id = ${organizationId} and status in ('proposed', 'open', 'in_progress', 'blocked')
    group by 1, 2`);
  const byAgentStatus = AGENT_TASK_AGENT_KEYS.flatMap((agentKey) =>
    TASK_PLANNING_TASK_STATUSES.flatMap((status) => {
      const n = [...countRows].find((row) => row.agent_key === agentKey && row.status === status)?.n ?? 0;
      return n > 0 ? [{ agentKey, status, count: n }] : [];
    }),
  );
  const total = byAgentStatus.reduce((sum, item) => sum + item.count, 0);
  const taskRows = await tx.execute<{ id: string; agent_key: string; status: string; origin: string; title: string; deadline: string | null }>(sql`
    select id, agent_key, status, origin, title, deadline::text as deadline from agent_tasks
    where organization_id = ${organizationId} and status in ('proposed', 'open', 'in_progress', 'blocked')
    order by updated_at desc, id desc limit ${L.tasks}`);
  const items = [...taskRows].map((row, index) => ({
    ref: `T${index + 1}`,
    id: row.id,
    agentKey: row.agent_key as AgentTaskAgentKey,
    status: row.status as (typeof TASK_PLANNING_TASK_STATUSES)[number],
    origin: row.origin as 'owner' | 'ceo',
    title: clean(row.title, L.taskTitle),
    deadline: row.deadline,
    daysToDeadline: row.deadline === null ? null : daysBetween(today, row.deadline),
  }));

  // --- collegabili: iniziative non concluse, trattative aperte, lead aperti con un'azienda ---
  const initiativeRows = await tx.execute<{ id: string; kind: string; status: string; title: string; total: number }>(sql`
    select id, kind, status, title, count(*) over ()::int as total from initiatives
    where organization_id = ${organizationId} and status in ${sql.raw(`('${OPEN_INITIATIVE_STATUSES.join("', '")}')`)}
    order by updated_at desc, id desc limit ${L.initiatives}`);
  const opportunityRows = await tx.execute<{ id: string; stage: string; title: string; total: number }>(sql`
    select id, stage, title, count(*) over ()::int as total from opportunities
    where organization_id = ${organizationId} and stage in ${sql.raw(`('${OPEN_OPPORTUNITY_STAGES.join("', '")}')`)}
    order by updated_at desc, id desc limit ${L.opportunities}`);
  const leadRows = await tx.execute<{ id: string; status: string; company_name: string; total: number }>(sql`
    select id, status, company_name, count(*) over ()::int as total from leads
    where organization_id = ${organizationId} and status in ${sql.raw(`('${OPEN_LEAD_STATUSES.join("', '")}')`)}
      and company_name is not null and btrim(company_name) <> ''
    order by updated_at desc, id desc limit ${L.leads}`);
  const omittedOf = (rows: readonly { total: number }[]) => Math.max(0, (rows[0]?.total ?? 0) - rows.length);
  const initiativeList = [...initiativeRows];
  const opportunityList = [...opportunityRows];
  const leadList = [...leadRows];

  const cap = await readTaskProposalCap(tx, organizationId, now);
  const facts: TaskPlanningFacts = {
    schemaVersion: TASK_PLANNING_FACTS_SCHEMA_VERSION,
    today,
    company: {
      emergencyStop: briefing.emergencyStop,
      deadlines: briefing.deadlines,
      signals: briefing.signals,
      sales: briefing.sales,
      mail: briefing.mail,
      taxPayments: briefing.taxPayments,
      // Consensi del briefing v2 (puntata 73), letti nella stessa transazione con la stessa regola
      // (`readApprovalQueueFacts`): da decidere solo le presentate, la coda del tetto giornaliero contata a parte.
      approvals: briefing.approvals,
      actions: briefing.actions,
    },
    tasks: { byAgentStatus, items, omitted: Math.max(0, total - items.length) },
    linkables: {
      initiatives: {
        items: initiativeList.map((row, index) => ({
          ref: `I${index + 1}`,
          id: row.id,
          kind: row.kind as 'strategic' | 'research',
          status: row.status as (typeof OPEN_INITIATIVE_STATUSES)[number],
          title: clean(row.title, L.linkTitle),
        })),
        omitted: omittedOf(initiativeList),
      },
      opportunities: {
        items: opportunityList.map((row, index) => ({
          ref: `O${index + 1}`,
          id: row.id,
          stage: row.stage as 'open' | 'proposal',
          title: clean(row.title, L.linkTitle),
        })),
        omitted: omittedOf(opportunityList),
      },
      leads: {
        items: leadList.map((row, index) => ({
          ref: `L${index + 1}`,
          id: row.id,
          status: row.status as (typeof OPEN_LEAD_STATUSES)[number],
          title: clean(row.company_name, L.linkTitle),
        })),
        omitted: omittedOf(leadList),
      },
    },
    proposals: cap,
  };
  return taskPlanningFactsSchema.parse(facts);
}

/** Titoli normalizzati dei compiti non conclusi dell'azienda (per i doppioni, letti di nuovo alla scrittura). */
export async function openTaskTitles(tx: Pick<Transaction, 'execute'>, organizationId: string): Promise<Set<string>> {
  const rows = await tx.execute<{ title: string }>(sql`
    select title from agent_tasks
    where organization_id = ${organizationId} and status in ('proposed', 'open', 'in_progress', 'blocked')`);
  return new Set([...rows].map((row) => normalizeTaskTitle(row.title)).filter((title) => title !== ''));
}

/** Compito non concluso, per il confronto dei titoli simili (puntata 105). */
export interface OpenTaskTitle {
  id: string;
  title: string;
}

/**
 * Compiti non conclusi dell'azienda per agente (proposti, aperti, in corso, bloccati), letti adesso: i titoli con cui si
 * riconosce una proposta simile (`SIMILAR_TASK`). Con `agentKeys` solo quegli agenti.
 */
export async function openTasksByAgent(
  tx: Pick<Transaction, 'execute'>,
  organizationId: string,
  agentKeys?: readonly string[],
): Promise<Map<string, OpenTaskTitle[]>> {
  const map = new Map<string, OpenTaskTitle[]>();
  if (agentKeys !== undefined && agentKeys.length === 0) return map;
  const rows = await tx.execute<{ id: string; agent_key: string; title: string }>(sql`
    select id, agent_key, title from agent_tasks
    where organization_id = ${organizationId} and status in ('proposed', 'open', 'in_progress', 'blocked')
    order by created_at asc, id asc`);
  const wanted = agentKeys === undefined ? null : new Set(agentKeys);
  for (const row of rows) {
    if (wanted !== null && !wanted.has(row.agent_key)) continue;
    const list = map.get(row.agent_key) ?? [];
    list.push({ id: row.id, title: row.title });
    map.set(row.agent_key, list);
  }
  return map;
}

/**
 * Regola del contenuto delle proposte (puntata 105) per `planTaskProposals` e `planSubtaskProposals`: le regole pure di
 * core (`taskProposalIssues`) sui compiti non conclusi dello stesso agente letti adesso e sulle proposte precedenti della
 * stessa risposta nate come compiti. Solo i codici: frasi e titoli restano qui.
 */
export function proposalContentCheck(openByAgent: ReadonlyMap<string, readonly OpenTaskTitle[]>) {
  return <P extends { agentKey: string; title: string; description: string; reason: string }>(
    proposal: P,
    earlierSameAgent: readonly P[],
  ): TaskProposalContentReason[] =>
    taskProposalIssues(proposal, {
      sameAgentOpenTitles: (openByAgent.get(proposal.agentKey) ?? []).map((task) => task.title),
      earlierSameAgentTitles: earlierSameAgent.map((earlier) => earlier.title),
    }).map((issue) => issue.code);
}

/**
 * Problemi delle proposte del CEO ancora in attesa (puntata 105), calcolati alla lettura con la stessa regola che scarta le
 * proposte nuove e mai salvati: solo per i compiti `proposed` d'origine `ceo` (gli altri non compaiono). Il compito simile
 * si cerca tra i compiti non conclusi dello stesso agente, esclusa la riga stessa; il motivo della proposta conta come
 * titolo e descrizione.
 */
export async function proposalIssuesOfTasks(
  tx: Pick<Transaction, 'execute'>,
  organizationId: string,
  rows: readonly { id: string; origin: string; status: string; agentKey: string; title: string; description: string }[],
  reasons: ReadonlyMap<string, { reason: string }>,
): Promise<Map<string, TaskProposalIssueResponse[]>> {
  const map = new Map<string, TaskProposalIssueResponse[]>();
  const pending = rows.filter((row) => row.origin === 'ceo' && row.status === 'proposed');
  if (pending.length === 0) return map;
  const open = await openTasksByAgent(tx, organizationId, [...new Set(pending.map((row) => row.agentKey))]);
  for (const row of pending) {
    const others = (open.get(row.agentKey) ?? []).filter((task) => task.id !== row.id);
    const issues = taskProposalIssues(
      { title: row.title, description: row.description, reason: reasons.get(row.id)?.reason ?? null },
      { sameAgentOpenTitles: others.map((task) => task.title), earlierSameAgentTitles: [] },
    );
    map.set(
      row.id,
      issues.flatMap((issue): TaskProposalIssueResponse[] => {
        if (issue.code === 'OWNER_ONLY_ACTION') return [{ code: issue.code, phrases: issue.phrases }];
        if (issue.code === 'REDACTED_TEXT') return [{ code: issue.code, placeholders: issue.placeholders }];
        const similar = others[issue.index];
        return similar ? [{ code: issue.code, taskId: similar.id, title: similar.title }] : [];
      }),
    );
  }
  return map;
}

/**
 * Uso delle deleghe sui compiti appena nati da un rapporto (puntata 80): lo passa il worker (`useTaskDelegation` di
 * `@iconweave/integrations`). Riceve solo campi chiusi: mai titolo, descrizione o motivo scritti dal modello.
 */
export type TaskDelegationStep = (
  tx: Transaction,
  input: { organizationId: string; reportId: string; now: Date; checksPassed: boolean; tasks: readonly { id: string; agentKey: string }[] },
) => Promise<unknown>;

export type AgentTaskProposalRow = typeof agentTaskProposals.$inferSelect;

/**
 * Scrive le proposte del rapporto appena completato, nella sua transazione: lock del tetto, tetto e conteggio di oggi,
 * agenti attivi e titoli dei compiti non conclusi letti adesso; poi `planTaskProposals` decide l'esito di ognuna (con un
 * errore grave dei controlli nessun compito nasce). Ogni compito nasce `proposed` con la sua riga di storia, a nome
 * dell'agente `ceo`. Restituisce le proposte salvate, nell'ordine.
 * Con `delegate`, dopo la nascita dei compiti si valutano le deleghe in un savepoint: un errore annulla solo quel passo
 * (i compiti restano `proposed`, il rapporto si completa) e arriva a `onDelegationError` come etichetta senza dati.
 */
export async function applyTaskProposals(
  tx: Transaction,
  input: { organizationId: string; reportId: string; now: Date; facts: unknown; output: TaskPlanningOutput; checks: TaskPlanningChecks },
  options: { delegate?: TaskDelegationStep; onDelegationError?: (label: string) => void } = {},
): Promise<AgentTaskProposalRow[]> {
  const { organizationId, reportId, now } = input;
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${taskProposalCapLockKey(organizationId)}, 0))`);
  const cap = await readTaskProposalCap(tx, organizationId, now);
  const agentRows = await tx
    .select({ key: agents.key })
    .from(agents)
    .where(and(eq(agents.organizationId, organizationId), eq(agents.active, true), inArray(agents.key, [...AGENT_TASK_AGENT_KEYS])));
  const activeAgents = new Set(agentRows.map((row) => row.key));
  const titles = await openTaskTitles(tx, organizationId);
  // I doppioni con i compiti dell'azienda di adesso (anche quelli nati dopo la lettura dei dati), più quelli già trovati.
  const current = checkTaskPlanning(input.output, input.facts, titles);
  const duplicateProposals = [...new Set([...input.checks.duplicateProposals, ...current.duplicateProposals])].sort((a, b) => a - b);
  // Contenuto delle proposte (puntata 105): azioni del solo proprietario, dati ripuliti, compiti simili dello stesso
  // agente letti adesso. Prima della delega: una proposta scartata non nasce, non usa la delega e non consuma il tetto.
  const plan = planTaskProposals({
    proposals: input.output.proposals,
    checks: { ...input.checks, duplicateProposals },
    activeAgents,
    remainingToday: cap.remainingToday,
    contentIssues: proposalContentCheck(await openTasksByAgent(tx, organizationId)),
  });
  const linkables = taskPlanningLinkables(input.facts);
  const nowIso = now.toISOString();
  const saved: AgentTaskProposalRow[] = [];
  for (const [index, proposal] of input.output.proposals.entries()) {
    const decision = plan[index];
    if (!decision) continue;
    const ref = proposal.linkRef?.trim() ?? null;
    const link = ref === null ? null : (linkables.get(ref) ?? null);
    const linkIds = {
      initiativeId: link?.kind === 'initiative' ? link.id : null,
      opportunityId: link?.kind === 'opportunity' ? link.id : null,
      leadId: link?.kind === 'lead' ? link.id : null,
    };
    let agentTaskId: string | null = null;
    if (decision.outcome === 'created') {
      const [task] = await tx
        .insert(agentTasks)
        .values({
          organizationId,
          origin: 'ceo',
          agentKey: proposal.agentKey,
          title: proposal.title,
          description: proposal.description,
          deadline: null,
          maxCostEur: null,
          ...linkIds,
          clientId: null,
          heartbeatEnabled: false,
          status: 'proposed',
          version: 1,
          createdBy: null,
          proposedByReportId: reportId,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .returning({ id: agentTasks.id });
      if (!task) throw new Error('Compito proposto non creato');
      agentTaskId = task.id;
      await tx.insert(agentTaskTransitions).values({
        organizationId,
        agentTaskId: task.id,
        version: 1,
        fromStatus: null,
        toStatus: 'proposed',
        actorAgentKey: 'ceo',
        createdAt: nowIso,
      });
    }
    const [row] = await tx
      .insert(agentTaskProposals)
      .values({
        organizationId,
        reportId,
        position: index + 1,
        agentKey: proposal.agentKey,
        title: proposal.title,
        description: proposal.description,
        reason: proposal.reason,
        linkRef: ref,
        ...linkIds,
        outcome: decision.outcome,
        discardReason: decision.outcome === 'discarded' ? decision.reason : null,
        agentTaskId,
        createdAt: nowIso,
      })
      .returning();
    if (row) saved.push(row);
  }
  const tasks = saved.flatMap((row) => (row.agentTaskId === null ? [] : [{ id: row.agentTaskId, agentKey: row.agentKey }]));
  const { delegate } = options;
  if (delegate && tasks.length > 0) {
    try {
      await tx.transaction((savepoint) => delegate(savepoint, { organizationId, reportId, now, checksPassed: input.checks.passed === true, tasks }));
    } catch (error) {
      options.onDelegationError?.(safeErrorLabel(error));
    }
  }
  return saved;
}

/** Proposte di un rapporto, nell'ordine. */
export async function listTaskProposals(
  db: Pick<Transaction, 'select'>,
  organizationId: string,
  reportId: string,
): Promise<AgentTaskProposalRow[]> {
  return db
    .select()
    .from(agentTaskProposals)
    .where(and(eq(agentTaskProposals.organizationId, organizationId), eq(agentTaskProposals.reportId, reportId)))
    .orderBy(asc(agentTaskProposals.position));
}

/** Per i compiti indicati, la proposta da cui sono nati (rapporto, posizione, motivo). */
export async function proposalsOfTasks(
  db: Pick<Transaction, 'select'>,
  organizationId: string,
  taskIds: readonly string[],
): Promise<Map<string, { reportId: string; position: number; reason: string }>> {
  const map = new Map<string, { reportId: string; position: number; reason: string }>();
  if (taskIds.length === 0) return map;
  const rows = await db
    .select({
      agentTaskId: agentTaskProposals.agentTaskId,
      reportId: agentTaskProposals.reportId,
      position: agentTaskProposals.position,
      reason: agentTaskProposals.reason,
    })
    .from(agentTaskProposals)
    .where(and(eq(agentTaskProposals.organizationId, organizationId), inArray(agentTaskProposals.agentTaskId, [...taskIds])));
  for (const row of rows) {
    if (row.agentTaskId !== null) map.set(row.agentTaskId, { reportId: row.reportId, position: row.position, reason: row.reason });
  }
  return map;
}

const iso = (value: Timestamp): string => new Date(value ?? 0).toISOString();

/**
 * Per i compiti indicati, se una delega li ha aperti (uso ammesso) o è stata valutata e negata; un compito senza uso
 * valutato non compare.
 */
export async function delegationOutcomesOfTasks(
  db: Pick<Transaction, 'select'>,
  organizationId: string,
  taskIds: readonly string[],
): Promise<Map<string, boolean>> {
  const map = new Map<string, boolean>();
  if (taskIds.length === 0) return map;
  const rows = await db
    .select({ agentTaskId: delegationUses.agentTaskId, outcome: delegationUses.outcome })
    .from(delegationUses)
    .where(and(eq(delegationUses.organizationId, organizationId), inArray(delegationUses.agentTaskId, [...taskIds])));
  for (const row of rows) map.set(row.agentTaskId, (map.get(row.agentTaskId) ?? false) || row.outcome === 'allowed');
  return map;
}

/** Proposte di un rapporto nella forma della risposta, con l'esito della delega sui compiti nati. */
export async function taskProposalResponses(
  db: Pick<Transaction, 'select'>,
  organizationId: string,
  reportId: string,
): Promise<TaskProposalResponse[]> {
  const rows = await listTaskProposals(db, organizationId, reportId);
  const delegated = await delegationOutcomesOfTasks(
    db,
    organizationId,
    rows.flatMap((row) => (row.agentTaskId === null ? [] : [row.agentTaskId])),
  );
  return rows.map((row) => taskProposalResponse(row, row.agentTaskId === null ? null : (delegated.get(row.agentTaskId) ?? false)));
}

/** Proposta salvata nella forma della risposta dell'API. */
export function taskProposalResponse(row: AgentTaskProposalRow, openedByDelegation: boolean | null = null): TaskProposalResponse {
  const link =
    row.initiativeId !== null
      ? { kind: 'initiative' as const, id: row.initiativeId }
      : row.opportunityId !== null
        ? { kind: 'opportunity' as const, id: row.opportunityId }
        : row.leadId !== null
          ? { kind: 'lead' as const, id: row.leadId }
          : null;
  return {
    id: row.id,
    position: row.position,
    agentKey: row.agentKey as AgentTaskAgentKey,
    title: row.title,
    description: row.description,
    reason: row.reason,
    linkRef: row.linkRef,
    link,
    outcome: row.outcome as 'created' | 'discarded',
    discardReason: row.discardReason as TaskProposalDiscardReason | null,
    agentTaskId: row.agentTaskId,
    parentTaskId: row.parentTaskId,
    openedByDelegation,
    createdAt: iso(row.createdAt),
  };
}

/** Compiti proposti dal CEO in attesa della decisione del proprietario (per la voce «Compiti» e la Home). */
export async function countProposedAgentTasks(db: Pick<Transaction, 'select'>, organizationId: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(agentTasks)
    .where(and(eq(agentTasks.organizationId, organizationId), eq(agentTasks.status, 'proposed')));
  return row?.n ?? 0;
}
