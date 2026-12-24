import { agentTaskUpdateTaskKey } from '@iconweave/contracts';
import {
  type AgentBudgetCheck,
  type AgentTaskAgentKey,
  type BudgetCommitted,
  type BudgetLimits,
  decideReportSpending,
  entrySpending,
  heartbeatDueForMessage,
  heartbeatDueNow,
  type HeartbeatInterval,
  heartbeatNothingNew,
  heartbeatSkipStillValid,
  heartbeatStoppedByFailures,
  type HeartbeatSkipCode,
  heartbeatWaitsForAnswers,
  isHeartbeatInterval,
  parseEurAmount,
  type ReportSpendingDecision,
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
import { agentReports, organizationControls } from './generated/schema.js';
import type { Database } from './index.js';
import { MODEL_READ_TRANSACTION } from './model-calls.js';
import { type ReportModelFacts, readReportModelFacts } from './agent-report-spending.js';
import { agentBudgetLimitOf, latestAgentBudgets, readAgentBudgetCheck, readAgentBudgetUsage } from './agent-budget.js';
import { budgetLimitsFromRow, latestModelBudget, readModelBudgetUsage } from './model-budget.js';

// Battito dei compiti (migrazione 0060), un giro del worker ogni minuto. Per ogni azienda con l'ultima versione del
// battito ACCESA guarda i compiti aperti o in corso con il battito acceso e, per quelli il cui intervallo è passato
// dall'ultima richiesta di aggiornamento (a mano o del battito), chiede un aggiornamento all'agente responsabile con
// `requestAgentReport` (stessa funzione, stessa transazione e stessa coda dei rapporti chiesti a mano). Prima controlla,
// nell'ordine di `HEARTBEAT_SKIP_CODES`: arresto di emergenza, delega del compito non più valida (puntata 80), tetto di spesa assente, costo massimo che non si
// calcola o che supera il tetto per chiamata, tetto del mese o del giorno che non lo regge, tetto mensile dell'agente troppo basso o consumato (`budgetSkipCode`, puntate 86 e 94), agente assente o non attivo, modello non assegnato, tetto di spesa del compito raggiunto;
// la spesa si guarda come la porta dei modelli, prima sulla voce principale e poi sulla riserva: basta una che ci sta, e il motivo è quello della prima (`decideReportSpending`, puntata 111);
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

/**
 * Spesa di un aggiornamento dell'agente come la vedrebbe la porta dei modelli (puntata 111): voci nell'ordine di
 * `decideModelCall`, principale e poi riserva, costo massimo di `<agente>.task_update` e `decideBudget` con i tetti
 * generali e quello dell'agente (`decideReportSpending`, la stessa regola dei turni pianificati), poi il tetto del compito
 * delegato sulla voce che ci sta. Quando nessuna voce è ammessa valgono i motivi di prima: `agent_missing`,
 * `not_assigned`, e per gli altri rifiuti la sola principale (`entrySpending`).
 */
export type AgentUpdateSpending =
  | { state: 'agent_missing' }
  | { state: 'not_assigned' }
  | { state: 'checked'; spending: ReportSpendingDecision };

/** Dai fatti dei modelli dell'agente e dai tetti alla spesa di un aggiornamento (puro, nessuna lettura). */
export function agentUpdateSpendingOf(
  model: ReportModelFacts,
  input: {
    limits: BudgetLimits;
    committed: BudgetCommitted;
    agent: AgentBudgetCheck | null;
    taskCap?: { capEur: bigint; committedEur: bigint } | null;
  },
): AgentUpdateSpending {
  const { decision, facts } = model;
  if (!decision.allowed) {
    // Nessuna voce ammessa: i motivi di prima (puntata 94). Agente non attivo o senza modello, prima di qualunque tetto
    // (anche dell'agente a zero); per gli altri rifiuti (regione, capacità, voce disattivata) la sola principale, come
    // prima: il rapporto, se nasce, lo negherà la porta con il suo motivo.
    if (decision.code === 'AGENT_INACTIVE') return { state: 'agent_missing' };
    if (decision.code === 'MODEL_NOT_ASSIGNED' || facts.assignment === null) return { state: 'not_assigned' };
    const primaryId = facts.assignment.primaryEntryId;
    const primary = facts.entries.find((row) => row.id === primaryId);
    if (!primary) return { state: 'checked', spending: { status: 'not_admitted', code: decision.code, agentStopped: false } };
    const result = entrySpending(primary, { request: model.request, ...input });
    return {
      state: 'checked',
      spending: result.fits
        ? { status: 'fits', entryId: primary.id, attempt: 1, reservationEur: result.reservationEur }
        : { status: 'blocked', code: result.code, reservationEur: result.reservationEur },
    };
  }
  return { state: 'checked', spending: decideReportSpending({ decision, entries: facts.entries, request: model.request, ...input }) };
}

/**
 * La stessa spesa letta da sola (fatti dei modelli, tetto dell'agente, speso e prenotato del mese e del giorno): per la
 * stima del mese del battito e per chi guarda un agente alla volta. Senza tetto generale nulla si calcola (null).
 */
export async function agentUpdateSpending(
  db: Database,
  input: { organizationId: string; agentKey: AgentTaskAgentKey; limits: BudgetLimits | null; now: Date },
): Promise<AgentUpdateSpending | null> {
  const { organizationId, agentKey, limits, now } = input;
  if (!limits) return null;
  return db.transaction(async (tx) => {
    const model = await readReportModelFacts(tx, { organizationId, taskKey: agentTaskUpdateTaskKey(agentKey), now });
    if (model === null) return { state: 'agent_missing' };
    const [agent, usage] = await Promise.all([
      readAgentBudgetCheck(tx, { organizationId, agentKey, now }),
      readModelBudgetUsage(tx, { organizationId, now }),
    ]);
    return agentUpdateSpendingOf(model, { limits, committed: { month: usage.month.committed, day: usage.day.committed }, agent });
  }, MODEL_READ_TRANSACTION);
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
  const models = new Map<AgentTaskAgentKey, ReportModelFacts | null>();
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
    if (result === null && limits) {
      // Fatti dei modelli una volta per agente nel giro; la decisione per compito, perché il tetto di un compito
      // delegato cambia da compito a compito.
      let model = models.get(agentKey);
      if (model === undefined) {
        model = await readReportModelFacts(db, { organizationId, taskKey: agentTaskUpdateTaskKey(agentKey), now });
        models.set(agentKey, model);
      }
      // Tetto mensile dell'agente (puntata 86), dopo quelli generali: con una versione dell'agente, il suo impegnato del mese.
      const agentRow = agentBudgets.get(agentKey);
      const agent = agentRow ? { limitEur: agentBudgetLimitOf(agentRow), committedEur: agentUsage.byAgent.get(agentKey)?.committed ?? 0n } : null;
      // Compito aperto con una delega: speso, prenotato e costo massimo della prossima chiamata entro il suo tetto, sulla
      // voce che ci sta (come la porta, che lo controlla a ogni tentativo, riserva compresa).
      const taskBudget = taskBudgets.get(task.id) ?? null;
      const outcome: AgentUpdateSpending =
        model === null
          ? { state: 'agent_missing' }
          : agentUpdateSpendingOf(model, { limits, committed: { month: usage.month.committed, day: usage.day.committed }, agent, taskCap: taskBudget });
      if (outcome.state === 'agent_missing') result = await skip(task, 'AGENT_MISSING');
      else if (outcome.state === 'not_assigned') result = await skip(task, 'MODEL_NOT_ASSIGNED');
      else if (outcome.spending.status === 'blocked') result = await skip(task, outcome.spending.code);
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
