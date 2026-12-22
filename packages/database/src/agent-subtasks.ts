import {
  AGENT_TASK_AGENT_KEYS,
  AGENT_TASK_STATUSES,
  AGENT_TASK_SUBTASK_INPUT_LIMITS,
  type AgentTaskAgentKey,
  type AgentTaskChildCounts,
  type AgentTaskStatus,
  type AgentTaskSubtaskProposal,
  type AgentTaskUpdateFacts,
  agentTaskUpdateStoredOutputSchema,
  isAgentTaskFinal,
  normalizeTaskTitle,
  parseAgentTaskUpdateChecks,
  planSubtaskProposals,
} from '@iconweave/contracts';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { agentReports, agents, agentTaskProposals, agentTasks, agentTaskTransitions } from './generated/schema.js';
import { safeErrorLabel } from './database-failure.js';
import type { Database } from './index.js';
import {
  type AgentTaskProposalRow,
  openTasksByAgent,
  proposalContentCheck,
  readTaskProposalCap,
  type TaskDelegationStep,
  taskProposalCapLockKey,
} from './task-planning.js';
import { cleanReportText } from './weekly-review-facts.js';

// Sotto-compiti (migrazione 0073, puntata 88). Un compito ha al più un padre, fissato alla nascita, e un solo livello; il
// padre e i figli vanno ad agenti diversi. Tre parti:
// - letture calcolate alla lettura e mai salvate: figli per stato, figli di un compito;
// - i dati dei sotto-compiti per l'aggiornamento dell'agente (`readSubtaskFactsIn`): per un padre i figli «S1»… con la
//   sintesi del loro ultimo aggiornamento affidabile (come dato), per un figlio il padre; testi ripuliti e troncati;
// - le proposte del CEO (`applySubtaskProposals`), nella transazione che completa un suo `ceo.task_update`: stesso tetto
//   giornaliero e stesso lock delle proposte della pianificazione, poi le deleghe `task.open` di sempre.
// Nessun agente cambia lo stato di un compito: il codice crea proposte, il proprietario (o una delega valida) le apre.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
type Reader = Pick<Transaction, 'select' | 'execute'>;

const SL = AGENT_TASK_SUBTASK_INPUT_LIMITS;
const OPEN_STATUSES = AGENT_TASK_STATUSES.filter((status) => !isAgentTaskFinal(status));

const emptyCounts = (): AgentTaskChildCounts => ({
  total: 0,
  open: 0,
  byStatus: Object.fromEntries(AGENT_TASK_STATUSES.map((status) => [status, 0])) as Record<AgentTaskStatus, number>,
});

/** Figli per stato dei compiti indicati (zero per chi non ne ha). */
export async function countAgentTaskChildren(
  db: Pick<Transaction, 'select'>,
  organizationId: string,
  taskIds: readonly string[],
): Promise<Map<string, AgentTaskChildCounts>> {
  const map = new Map<string, AgentTaskChildCounts>(taskIds.map((id) => [id, emptyCounts()]));
  if (taskIds.length === 0) return map;
  const rows = await db
    .select({ parentId: agentTasks.parentTaskId, status: agentTasks.status, n: sql<number>`count(*)::int` })
    .from(agentTasks)
    .where(and(eq(agentTasks.organizationId, organizationId), inArray(agentTasks.parentTaskId, [...taskIds])))
    .groupBy(agentTasks.parentTaskId, agentTasks.status);
  for (const row of rows) {
    if (row.parentId === null) continue;
    const counts = map.get(row.parentId) ?? emptyCounts();
    const status = row.status as AgentTaskStatus;
    const n = Number(row.n);
    counts.byStatus[status] = (counts.byStatus[status] ?? 0) + n;
    counts.total += n;
    if (!isAgentTaskFinal(status)) counts.open += n;
    map.set(row.parentId, counts);
  }
  return map;
}

/** Figli di un compito, dal più vecchio. */
export async function listAgentTaskChildren(
  db: Pick<Transaction, 'select'>,
  organizationId: string,
  parentTaskId: string,
): Promise<(typeof agentTasks.$inferSelect)[]> {
  return db
    .select()
    .from(agentTasks)
    .where(and(eq(agentTasks.organizationId, organizationId), eq(agentTasks.parentTaskId, parentTaskId)))
    .orderBy(asc(agentTasks.createdAt), asc(agentTasks.id));
}

/**
 * Sintesi dell'ultimo aggiornamento completato con i controlli superati di ogni compito indicato (scritta da un modello:
 * è un dato). Un aggiornamento con errori gravi non conta.
 */
export async function lastReliableUpdates(
  db: Pick<Transaction, 'select'>,
  organizationId: string,
  taskIds: readonly string[],
): Promise<Map<string, { at: string; summary: string; suggestedStatus: 'continua' | 'bloccato' | 'da_chiudere' }>> {
  const map = new Map<string, { at: string; summary: string; suggestedStatus: 'continua' | 'bloccato' | 'da_chiudere' }>();
  if (taskIds.length === 0) return map;
  const rows = await db
    .select({ taskId: agentReports.agentTaskId, output: agentReports.output, outputChecks: agentReports.outputChecks, finishedAt: agentReports.finishedAt })
    .from(agentReports)
    .where(and(eq(agentReports.organizationId, organizationId), inArray(agentReports.agentTaskId, [...taskIds]), eq(agentReports.status, 'completed')))
    .orderBy(desc(agentReports.finishedAt), desc(agentReports.id));
  for (const row of rows) {
    if (row.taskId === null || map.has(row.taskId) || row.finishedAt === null) continue;
    const parsed = agentTaskUpdateStoredOutputSchema.safeParse(row.output);
    if (!parsed.success || parseAgentTaskUpdateChecks(row.outputChecks)?.passed !== true) continue;
    map.set(row.taskId, { at: new Date(row.finishedAt).toISOString(), summary: parsed.data.summary, suggestedStatus: parsed.data.suggestedStatus });
  }
  return map;
}

/**
 * Blocco `subtasks` dei dati dell'aggiornamento (puntata 88), nella transazione di lettura dei dati. Per un padre i figli
 * (al più 10, dal più vecchio, gli altri contati) con agente, stato, titolo ripulito e la sintesi del loro ultimo
 * aggiornamento affidabile; per un figlio il titolo e la descrizione del padre ripuliti. Propone solo il CEO su un compito
 * principale; allora anche quante proposte del CEO possono ancora nascere oggi.
 */
export async function readSubtaskFactsIn(
  tx: Reader,
  input: {
    organizationId: string;
    now: Date;
    task: Pick<typeof agentTasks.$inferSelect, 'id' | 'agentKey' | 'parentTaskId'>;
    names: readonly string[];
  },
): Promise<AgentTaskUpdateFacts['subtasks']> {
  const { organizationId, task, names } = input;
  const clean = (value: string, max: number) => cleanReportText(value, max, [...names]).text ?? '';
  if (task.parentTaskId !== null) {
    const [parent] = await tx
      .select({ agentKey: agentTasks.agentKey, status: agentTasks.status, title: agentTasks.title, description: agentTasks.description })
      .from(agentTasks)
      .where(and(eq(agentTasks.organizationId, organizationId), eq(agentTasks.id, task.parentTaskId)))
      .limit(1);
    return {
      canPropose: false,
      proposalsRemainingToday: null,
      parent: parent
        ? {
            agentKey: parent.agentKey as AgentTaskAgentKey,
            status: parent.status as AgentTaskStatus,
            title: clean(parent.title, SL.title),
            description: clean(parent.description, SL.description),
          }
        : null,
      children: { total: 0, items: [] },
    };
  }
  const children = await listAgentTaskChildren(tx, organizationId, task.id);
  const sent = children.slice(0, SL.children);
  const updates = await lastReliableUpdates(
    tx,
    organizationId,
    sent.map((child) => child.id),
  );
  const canPropose = task.agentKey === 'ceo';
  const cap = canPropose ? await readTaskProposalCap(tx, organizationId, input.now) : null;
  return {
    canPropose,
    proposalsRemainingToday: cap === null ? null : cap.remainingToday,
    parent: null,
    children: {
      total: children.length,
      items: sent.map((child, index) => {
        const update = updates.get(child.id);
        return {
          ref: `S${index + 1}`,
          taskId: child.id,
          agentKey: child.agentKey as AgentTaskAgentKey,
          status: child.status as AgentTaskStatus,
          title: clean(child.title, SL.title),
          lastUpdate: update ? { at: update.at, summary: clean(update.summary, SL.summary), suggestedStatus: update.suggestedStatus } : null,
        };
      }),
    },
  };
}

/**
 * Scrive le proposte di sotto-compiti di un `ceo.task_update` appena completato, nella sua transazione. Ordine dei lock
 * della 0068: tetto delle proposte (consultivo), poi la riga del padre (`for share`), poi, nelle deleghe, governo, verbali
 * e usi. Padre, tetto, agenti attivi e figli aperti si leggono adesso; `planSubtaskProposals` decide l'esito; ogni figlio
 * nasce `proposed` con origine `ceo`, il padre e la sua riga di storia, a nome dell'agente `ceo`. Ogni proposta si salva
 * con l'esito. Le deleghe si valutano in un savepoint: un errore annulla solo quel passo.
 */
export async function applySubtaskProposals(
  tx: Transaction,
  input: {
    organizationId: string;
    reportId: string;
    now: Date;
    parentTaskId: string;
    proposals: readonly AgentTaskSubtaskProposal[];
    checksPassed: boolean;
  },
  options: { delegate?: TaskDelegationStep; onDelegationError?: (label: string) => void } = {},
): Promise<AgentTaskProposalRow[]> {
  const { organizationId, reportId, now, parentTaskId } = input;
  if (input.proposals.length === 0) return [];
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${taskProposalCapLockKey(organizationId)}, 0))`);
  const cap = await readTaskProposalCap(tx, organizationId, now);
  const [parent] = await tx
    .select({ status: agentTasks.status, agentKey: agentTasks.agentKey, parentTaskId: agentTasks.parentTaskId })
    .from(agentTasks)
    .where(and(eq(agentTasks.organizationId, organizationId), eq(agentTasks.id, parentTaskId)))
    .for('share')
    .limit(1);
  const parentOpen = parent !== undefined && parent.agentKey === 'ceo' && parent.parentTaskId === null && !isAgentTaskFinal(parent.status as AgentTaskStatus);
  const agentRows = await tx
    .select({ key: agents.key })
    .from(agents)
    .where(and(eq(agents.organizationId, organizationId), eq(agents.active, true), inArray(agents.key, [...AGENT_TASK_AGENT_KEYS])));
  const childRows = await tx
    .select({ title: agentTasks.title })
    .from(agentTasks)
    .where(and(eq(agentTasks.organizationId, organizationId), eq(agentTasks.parentTaskId, parentTaskId), inArray(agentTasks.status, [...OPEN_STATUSES])));
  const plan = planSubtaskProposals({
    proposals: input.proposals,
    checksPassed: input.checksPassed,
    parentOpen,
    parentAgentKey: (parent?.agentKey ?? 'ceo') as AgentTaskAgentKey,
    activeAgents: new Set(agentRows.map((row) => row.key)),
    openChildTitles: new Set(childRows.map((row) => normalizeTaskTitle(row.title)).filter((title) => title !== '')),
    remainingToday: cap.remainingToday,
    // Stesse regole del contenuto delle proposte della pianificazione (puntata 105), prima della delega.
    contentIssues: proposalContentCheck(await openTasksByAgent(tx, organizationId)),
  });
  const nowIso = now.toISOString();
  const saved: AgentTaskProposalRow[] = [];
  for (const [index, proposal] of input.proposals.entries()) {
    const decision = plan[index];
    if (!decision) continue;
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
          initiativeId: null,
          opportunityId: null,
          leadId: null,
          clientId: null,
          heartbeatEnabled: false,
          status: 'proposed',
          version: 1,
          createdBy: null,
          proposedByReportId: reportId,
          parentTaskId,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .returning({ id: agentTasks.id });
      if (!task) throw new Error('Sotto-compito proposto non creato');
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
        linkRef: null,
        initiativeId: null,
        opportunityId: null,
        leadId: null,
        outcome: decision.outcome,
        discardReason: decision.outcome === 'discarded' ? decision.reason : null,
        agentTaskId,
        parentTaskId,
        createdAt: nowIso,
      })
      .returning();
    if (row) saved.push(row);
  }
  const tasks = saved.flatMap((row) => (row.agentTaskId === null ? [] : [{ id: row.agentTaskId, agentKey: row.agentKey }]));
  const { delegate } = options;
  if (delegate && tasks.length > 0) {
    try {
      await tx.transaction((savepoint) => delegate(savepoint, { organizationId, reportId, now, checksPassed: input.checksPassed, tasks }));
    } catch (error) {
      options.onDelegationError?.(safeErrorLabel(error));
    }
  }
  return saved;
}
