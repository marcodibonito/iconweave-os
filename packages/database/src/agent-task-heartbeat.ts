import { AGENT_REPORT_MESSAGE_COUNT, AGENT_REPORT_TASKS, type AgentReportTaskKey, agentTaskUpdateTaskKey } from '@iconweave/contracts';
import {
  type AgentTaskAgentKey,
  type BudgetLimits,
  budgetSkipCode,
  decideBudget,
  delegatedTaskCallFits,
  heartbeatDueForMessage,
  heartbeatDueNow,
  type HeartbeatInterval,
  heartbeatNothingNew,
  heartbeatSkipStillValid,
  heartbeatStoppedByFailures,
  type HeartbeatSkipCode,
  heartbeatWaitsForAnswers,
  isHeartbeatInterval,
  maxCallCostEur,
  parseEurAmount,
} from '@iconweave/core';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { AgentReportError, type AgentReportSend, requestAgentReport } from './agent-reports.js';
import {
  type AgentTaskHeartbeatVersionRow,
  type AgentTaskRow,
  clearStaleHeartbeatSkips,
  countAgentTaskNotes,
  heartbeatTasks,
  lastAgentTaskUpdates,
  readAgentTaskSpending,
  writeHeartbeatSkip,
} from './agent-tasks.js';
import { pendingAgentTaskClosures } from './agent-task-closure.js';
import { latestHeartbeatMessages } from './agent-task-conversation.js';
import { readAgentTaskUpdateFailures } from './agent-task-failures.js';
import { readOpenAgentTaskQuestions } from './agent-task-questions.js';
import { readAgentTaskDelegations, readDelegatedTaskBudgets } from './delegations.js';
import { agentReports, agents, modelCatalogEntries, organizationControls } from './generated/schema.js';
import type { Database } from './index.js';
import { currentModelAssignment } from './model-calls.js';
import { agentBudgetLimitOf, latestAgentBudgets, readAgentBudgetUsage } from './agent-budget.js';
import { budgetLimitsFromRow, latestModelBudget, readModelBudgetUsage } from './model-budget.js';

// Battito dei compiti (migrazione 0060), un giro del worker ogni minuto. Per ogni azienda con l'ultima versione del
// battito ACCESA guarda i compiti aperti o in corso con il battito acceso e, per quelli il cui intervallo è passato
// dall'ultima richiesta di aggiornamento (a mano o del battito), chiede un aggiornamento all'agente responsabile con
// `requestAgentReport` (stessa funzione, stessa transazione e stessa coda dei rapporti chiesti a mano). Prima controlla,
// nell'ordine di `HEARTBEAT_SKIP_CODES`: arresto di emergenza, delega del compito non più valida (puntata 80), tetto di spesa assente, costo massimo che non si
// calcola o che supera il tetto per chiamata, tetto del mese o del giorno che non lo regge, tetto mensile dell'agente troppo basso o consumato (`budgetSkipCode`, puntate 86 e 94), agente assente o non attivo, modello non assegnato, tetto di spesa del compito raggiunto,
// aggiornamento già in coda o in corso, chiusura proposta dall'agente in attesa del proprietario (puntata 91), domande dell'agente senza una risposta sullo stesso compito (puntata 98), troppi errori di fila (puntata 96), nulla di nuovo (mai per un messaggio in attesa di risposta o che risponde alle domande, puntate 87 e 98); il salto si scrive una volta per compito e per motivo (la riga si
// riscrive solo se il motivo cambia). Ripetibile e sicuro con due giri in corsa: la richiesta rilegge, sotto il lock del
// compito, che l'aggiornamento sia ancora dovuto, e l'indice unico tiene al più un aggiornamento in corso per compito.
// Nessuna chiamata di rete: il modello lo chiama il lavoro `agent-report`.
//
// Freno agli errori (puntata 96): dopo il secondo errore di fila l'attesa raddoppia, dal terzo il compito è fermo
// (`UPDATES_FAILING`) e il giro non chiede più nulla finché il conto non si azzera (`readAgentTaskUpdateFailures`). Un
// compito fermo si guarda a ogni giro, così il motivo si scrive subito e non dopo un altro intervallo.

export type HeartbeatTaskResult =
  | { status: 'created'; reportId: string }
  /** `changed`: la riga del salto è stata scritta adesso (motivo nuovo). */
  | { status: 'skipped'; code: HeartbeatSkipCode; changed: boolean }
  /** Un altro giro (o una richiesta a mano) è arrivato prima: niente da fare. */
  | { status: 'already' }
  /** Il battito o il compito è cambiato sotto il giro: si rilegge al prossimo. */
  | { status: 'changed' };

export interface HeartbeatTickResult {
  organizations: number;
  results: { organizationId: string; taskId: string; result: HeartbeatTaskResult }[];
}

/** Ultime versioni ACCESE del battito di tutte le aziende: una lettura. */
export async function enabledHeartbeatVersions(db: Pick<Database, 'execute'>): Promise<{ id: string; organizationId: string; interval: HeartbeatInterval; createdBy: string }[]> {
  const rows = await db.execute<{ id: string; organization_id: string; interval_code: string | null; created_by: string }>(sql`
    select id, organization_id, interval_code, created_by from (
      select distinct on (organization_id) id, organization_id, enabled, interval_code, created_by
      from agent_task_heartbeat_versions
      order by organization_id, version desc
    ) latest where enabled`);
  return [...rows].flatMap((row) =>
    row.interval_code !== null && isHeartbeatInterval(row.interval_code)
      ? [{ id: row.id, organizationId: row.organization_id, interval: row.interval_code, createdBy: row.created_by }]
      : [],
  );
}

/** Costo massimo di un aggiornamento dell'agente sulla voce principale assegnata, o perché non si calcola. */
export type AgentUpdateCost =
  | { state: 'agent_missing' }
  | { state: 'not_assigned' }
  | { state: 'ok'; cost: ReturnType<typeof maxCallCostEur> | null };

export async function agentUpdateMaxCost(
  db: Pick<Database, 'select'>,
  input: { organizationId: string; agentKey: AgentTaskAgentKey; limits: BudgetLimits | null },
): Promise<AgentUpdateCost> {
  return agentReportMaxCost(db, { ...input, taskKey: agentTaskUpdateTaskKey(input.agentKey) });
}

/**
 * Costo massimo di un rapporto dell'agente (richiesta più grande ammessa dal worker, token d'uscita del compito) sulla
 * voce principale assegnata, o perché non si calcola. Lo usa solo il battito dei compiti, che guarda la sola principale; i
 * turni pianificati guardano anche la riserva con `checkReportSpending`.
 */
export async function agentReportMaxCost(
  db: Pick<Database, 'select'>,
  input: { organizationId: string; agentKey: AgentTaskAgentKey; taskKey: AgentReportTaskKey; limits: BudgetLimits | null },
): Promise<AgentUpdateCost> {
  const [agent] = await db
    .select({ id: agents.id, active: agents.active })
    .from(agents)
    .where(and(eq(agents.organizationId, input.organizationId), eq(agents.key, input.agentKey)))
    .limit(1);
  if (!agent?.active) return { state: 'agent_missing' };
  const assignment = await currentModelAssignment(db as Parameters<typeof currentModelAssignment>[0], input.organizationId, agent.id);
  if (!assignment) return { state: 'not_assigned' };
  const [entry] = await db
    .select()
    .from(modelCatalogEntries)
    .where(and(eq(modelCatalogEntries.organizationId, input.organizationId), eq(modelCatalogEntries.id, assignment.primaryEntryId)))
    .limit(1);
  if (!entry || !input.limits) return { state: 'ok', cost: null };
  const spec = AGENT_REPORT_TASKS[input.taskKey];
  return {
    state: 'ok',
    cost: maxCallCostEur(
      { route: entry.route, inputPricePerMTok: entry.inputPricePerMtok, outputPricePerMTok: entry.outputPricePerMtok, priceCurrency: entry.priceCurrency },
      { inputBytes: spec.maxInputBytes, messageCount: AGENT_REPORT_MESSAGE_COUNT, maxOutputTokens: spec.maxOutputTokens },
      input.limits.usdEurRate,
    ),
  };
}

/** Ultimo aggiornamento completato per compito: quando è finito e la versione e le note che ha letto (dai dati salvati). */
async function lastCompletedUpdates(
  db: Pick<Database, 'selectDistinctOn'>,
  organizationId: string,
  taskIds: readonly string[],
): Promise<Map<string, { finishedAt: Date; taskVersion: number; noteCount: number }>> {
  const result = new Map<string, { finishedAt: Date; taskVersion: number; noteCount: number }>();
  if (taskIds.length === 0) return result;
  const rows = await db
    .selectDistinctOn([agentReports.agentTaskId], { taskId: agentReports.agentTaskId, input: agentReports.input, finishedAt: agentReports.finishedAt })
    .from(agentReports)
    .where(
      and(eq(agentReports.organizationId, organizationId), inArray(agentReports.agentTaskId, [...taskIds]), eq(agentReports.status, 'completed')),
    )
    .orderBy(agentReports.agentTaskId, desc(agentReports.finishedAt), desc(agentReports.id));
  for (const row of rows) {
    // Versioni 1 e 2 dei dati: `notes.total`; versione 3 (puntata 87): `messages.total`.
    const input = row.input as { task?: { version?: unknown }; notes?: { total?: unknown }; messages?: { total?: unknown } } | null;
    const version = input?.task?.version;
    const notes = input?.messages?.total ?? input?.notes?.total;
    if (row.taskId === null || row.finishedAt === null || typeof version !== 'number' || typeof notes !== 'number') continue;
    result.set(row.taskId, { finishedAt: new Date(row.finishedAt), taskVersion: version, noteCount: notes });
  }
  return result;
}

/** Un giro del battito per un'azienda (la versione accesa letta dal giro). */
export async function runHeartbeatForOrganization(
  db: Database,
  send: AgentReportSend,
  input: { heartbeat: { id: string; organizationId: string; interval: HeartbeatInterval }; now: Date },
): Promise<{ taskId: string; result: HeartbeatTaskResult }[]> {
  const { heartbeat, now } = input;
  const { organizationId, interval } = heartbeat;
  const tasks = await heartbeatTasks(db, organizationId);
  if (tasks.length === 0) return [];
  const taskIds = tasks.map((task) => task.id);
  const [lastRequested, messages, failures, openQuestions] = await Promise.all([
    lastAgentTaskUpdates(db, organizationId, taskIds),
    latestHeartbeatMessages(db, organizationId, taskIds),
    readAgentTaskUpdateFailures(db, organizationId, taskIds),
    readOpenAgentTaskQuestions(db, organizationId, { taskIds }),
  ]);
  const waitsForAnswers = new Set(openQuestions.filter(heartbeatWaitsForAnswers).map((row) => row.taskId));
  const failuresOf = (taskId: string): number => failures.get(taskId)?.count ?? 0;
  const isPending = (taskId: string): boolean => ['queued', 'running'].includes(lastRequested.get(taskId)?.status ?? '');
  // Un motivo che non vale più non resta scritto finché non passa un altro intervallo: il conto degli errori si è
  // azzerato, il proprietario ha risposto alle domande o ha cambiato il compito, l'aggiornamento che era in corso è finito.
  await clearStaleHeartbeatSkips(db, {
    organizationId,
    heartbeatVersionId: heartbeat.id,
    now,
    stale: {
      UPDATES_FAILING: taskIds.filter((id) => !heartbeatSkipStillValid('UPDATES_FAILING', { failures: failuresOf(id), waitsForAnswers: false })),
      QUESTIONS_PENDING: taskIds.filter((id) => !waitsForAnswers.has(id)),
      UPDATE_PENDING: taskIds.filter((id) => !isPending(id)),
    },
  });
  // Dovuto: intervallo passato, oppure un messaggio del proprietario in attesa di risposta, o che risponde alle domande,
  // scritto dopo l'ultima richiesta (puntate 87 e 98): parte al giro successivo, sempre dentro tutti i salti qui sotto. Un compito fermo per gli errori
  // passa di qui a ogni giro, solo per dirne il motivo.
  const messageDue = new Set<string>();
  const due = tasks.filter((task) => {
    const last = lastRequested.get(task.id);
    const lastAt = last ? new Date(last.requestedAt) : null;
    const messageAt = messages.get(task.id) ?? null;
    if (heartbeatDueForMessage(lastAt, messageAt)) messageDue.add(task.id);
    return heartbeatDueNow(now, lastAt, interval, messageAt, failuresOf(task.id));
  });
  if (due.length === 0) return [];
  const dueIds = due.map((task) => task.id);

  const [[control], budgetRow, usage, spending, noteCounts, completed, delegations, taskBudgets, agentBudgets, agentUsage, closures] = await Promise.all([
    db
      .select({ active: organizationControls.emergencyStopActive })
      .from(organizationControls)
      .where(eq(organizationControls.organizationId, organizationId))
      .limit(1),
    latestModelBudget(db, organizationId),
    readModelBudgetUsage(db, { organizationId, now }),
    readAgentTaskSpending(db, organizationId, dueIds),
    countAgentTaskNotes(db, organizationId, dueIds),
    lastCompletedUpdates(db, organizationId, dueIds),
    readAgentTaskDelegations(db, { organizationId, taskIds: dueIds, now }),
    readDelegatedTaskBudgets(db, organizationId, dueIds),
    latestAgentBudgets(db, organizationId),
    readAgentBudgetUsage(db, { organizationId, now }),
    pendingAgentTaskClosures(db, organizationId, dueIds),
  ]);
  const closurePending = new Set(closures.map((row) => row.taskId));
  const limits = budgetRow ? budgetLimitsFromRow(budgetRow) : null;
  const costs = new Map<AgentTaskAgentKey, AgentUpdateCost>();
  const results: { taskId: string; result: HeartbeatTaskResult }[] = [];

  const skip = async (task: AgentTaskRow, code: HeartbeatSkipCode): Promise<HeartbeatTaskResult> => {
    const changed = await writeHeartbeatSkip(db, { organizationId, taskId: task.id, code, heartbeatVersionId: heartbeat.id, now });
    return { status: 'skipped', code, changed };
  };

  for (const task of due) {
    const agentKey = task.agentKey as AgentTaskAgentKey;
    let result: HeartbeatTaskResult | null = null;
    if (control?.active) result = await skip(task, 'EMERGENCY_STOP');
    else if ((delegations.get(task.id)?.hold ?? null) !== null) result = await skip(task, 'DELEGATION_NOT_VALID');
    else if (!limits) result = await skip(task, 'BUDGET_NOT_SET');
    if (result === null) {
      let cost = costs.get(agentKey);
      if (!cost) {
        cost = await agentUpdateMaxCost(db, { organizationId, agentKey, limits });
        costs.set(agentKey, cost);
      }
      if (cost.state === 'ok') {
        // Tetto mensile dell'agente (puntata 86), dopo quelli generali: con una versione dell'agente, il suo impegnato del mese.
        const agentRow = agentBudgets.get(agentKey);
        const agent = agentRow ? { limitEur: agentBudgetLimitOf(agentRow), committedEur: agentUsage.byAgent.get(agentKey)?.committed ?? 0n } : null;
        const decision = decideBudget({ limits, cost: cost.cost, committed: { month: usage.month.committed, day: usage.day.committed }, agent });
        // Compito aperto con una delega: speso, prenotato e costo massimo della prossima chiamata entro il suo tetto.
        const taskBudget = taskBudgets.get(task.id);
        if (!decision.allowed) {
          result = await skip(task, budgetSkipCode({ code: decision.code, reservationEur: decision.reservationEur, agentLimitEur: agent?.limitEur ?? null }));
        } else if (taskBudget && !delegatedTaskCallFits({ ...taskBudget, reservationEur: decision.reservationEur })) {
          result = await skip(task, 'TASK_BUDGET_REACHED');
        }
      } else if (cost.state === 'agent_missing') {
        result = await skip(task, 'AGENT_MISSING');
      } else {
        result = await skip(task, 'MODEL_NOT_ASSIGNED');
      }
    }
    if (result === null && task.maxCostEur !== null) {
      const spent = spending.get(task.id);
      const used = spent ? parseEurAmount(spent.chargedEur) + parseEurAmount(spent.reservedEur) : 0n;
      if (used >= parseEurAmount(task.maxCostEur)) result = await skip(task, 'TASK_BUDGET_REACHED');
    }
    if (result === null && isPending(task.id)) result = await skip(task, 'UPDATE_PENDING');
    // Una chiusura proposta aspetta il proprietario: un suo messaggio o un cambio del compito la supera, e si riparte.
    if (result === null && closurePending.has(task.id)) result = await skip(task, 'CLOSURE_PENDING');
    // Domande senza risposta sullo stesso compito: chiedere di nuovo darebbe le stesse domande, si aspetta senza limite.
    if (result === null && waitsForAnswers.has(task.id)) result = await skip(task, 'QUESTIONS_PENDING');
    // Troppi errori di fila: fermo finché il proprietario non fa qualcosa o un aggiornamento chiesto a mano non riesce.
    if (result === null && heartbeatStoppedByFailures(failuresOf(task.id))) result = await skip(task, 'UPDATES_FAILING');
    if (
      result === null &&
      !messageDue.has(task.id) &&
      heartbeatNothingNew({ now, lastCompleted: completed.get(task.id) ?? null, taskVersion: task.version, noteCount: noteCounts.get(task.id) ?? 0 })
    ) {
      result = await skip(task, 'NOTHING_NEW');
    }
    if (result === null) result = await requestHeartbeatUpdate(db, send, { task, heartbeat, now, skip });
    results.push({ taskId: task.id, result });
  }
  return results;
}

async function requestHeartbeatUpdate(
  db: Database,
  send: AgentReportSend,
  input: {
    task: AgentTaskRow;
    heartbeat: { id: string; organizationId: string; interval: HeartbeatInterval };
    now: Date;
    skip: (task: AgentTaskRow, code: HeartbeatSkipCode) => Promise<HeartbeatTaskResult>;
  },
): Promise<HeartbeatTaskResult> {
  const { task, heartbeat, now } = input;
  try {
    const row = await requestAgentReport(db, send, {
      organizationId: heartbeat.organizationId,
      taskKey: agentTaskUpdateTaskKey(task.agentKey as AgentTaskAgentKey),
      now,
      origin: 'heartbeat',
      agentTaskId: task.id,
      heartbeatVersionId: heartbeat.id,
      interval: heartbeat.interval,
    });
    return { status: 'created', reportId: row.id };
  } catch (error) {
    if (!(error instanceof AgentReportError)) throw error;
    switch (error.code) {
      // Un altro giro (o una richiesta a mano) l'ha appena chiesto: non è un salto da registrare.
      case 'AGENT_REPORT_PENDING':
      case 'AGENT_REPORT_HEARTBEAT_NOT_DUE':
        return { status: 'already' };
      case 'AGENT_REPORT_HEARTBEAT_OFF':
      case 'AGENT_REPORT_SUBJECT_CLOSED':
      case 'AGENT_REPORT_SUBJECT_NOT_OPEN':
      case 'AGENT_REPORT_SUBJECT_NOT_FOUND':
      case 'AGENT_REPORT_SUBJECT_AGENT_MISMATCH':
        return { status: 'changed' };
      case 'AGENT_REPORT_AGENT_MISSING':
        return input.skip(task, 'AGENT_MISSING');
      case 'AGENT_REPORT_DELEGATION_NOT_VALID':
        return input.skip(task, 'DELEGATION_NOT_VALID');
      default:
        throw error;
    }
  }
}

/** Giro completo: tutte le aziende con il battito acceso. Un'azienda che fallisce non ferma le altre. */
export async function runAgentTaskHeartbeatTick(
  db: Database,
  send: AgentReportSend,
  input: { now: Date; onError?: (organizationId: string, error: unknown) => void },
): Promise<HeartbeatTickResult> {
  const versions = await enabledHeartbeatVersions(db);
  const results: HeartbeatTickResult['results'] = [];
  for (const heartbeat of versions) {
    try {
      const rows = await runHeartbeatForOrganization(db, send, { heartbeat, now: input.now });
      for (const row of rows) results.push({ organizationId: heartbeat.organizationId, ...row });
    } catch (error) {
      input.onError?.(heartbeat.organizationId, error);
    }
  }
  return { organizations: versions.length, results };
}

export type { AgentTaskHeartbeatVersionRow };
