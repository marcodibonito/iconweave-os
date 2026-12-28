import { AGENT_REPORT_MESSAGE_COUNT, AGENT_REPORT_TASKS, type AgentReportTaskKey } from '@iconweave/contracts';
import {
  type BudgetLimits,
  type BudgetSkipCode,
  decideModelCall,
  decideReportSpending,
  findModelTask,
  type MaxCostRequest,
  type ModelCallDecision,
} from '@iconweave/core';
import { readAgentBudgetCheck } from './agent-budget.js';
import type { Database } from './index.js';
import { MODEL_READ_TRANSACTION, type ModelCallFacts, readModelCallFacts } from './model-calls.js';
import { readModelBudgetUsage } from './model-budget.js';

// Spesa di un rapporto prima di crearlo (puntate 95 e 111): la domanda che farebbe la porta dei modelli, fatta un minuto
// prima. Serve ai rapporti pianificati e al battito dei compiti, che senza questo controllo nascerebbero per essere negati
// a ogni turno. Non prenota e non decide: la prenotazione resta alla porta, che ricontrolla tutto al momento della
// chiamata. La regola è una sola, pura: `decideReportSpending` di core.

export type ReportSpending =
  /** Almeno una voce ci sta: il rapporto può partire. */
  | { status: 'fits' }
  /** Nessuna voce ci sta: il motivo è quello della prima che la porta proverebbe. */
  | { status: 'blocked'; code: BudgetSkipCode }
  /** Nessuna voce è ammessa (modello mancante, regione, agente non attivo…): non è un motivo di spesa. */
  | { status: 'not_admitted' };

/** Fatti dei modelli di un compito di rapporto: la decisione della porta, le voci e la richiesta più grande ammessa. */
export interface ReportModelFacts {
  /** Fatti letti per l'agente (agente, assegnazione, voci, forzature). */
  facts: ModelCallFacts;
  /** Decisione della porta sui fatti di adesso; l'arresto di emergenza ha il suo motivo di salto, letto prima. */
  decision: ModelCallDecision;
  request: MaxCostRequest;
}

/**
 * Legge i fatti dei modelli dell'agente del compito e prende la decisione della porta (`decideModelCall`), arresto di
 * emergenza escluso. Null se il compito non è di nessun agente. Le voci si guardano come le ammette il catalogo: se la
 * strada non è configurata nel worker lo dice il rapporto, come prima.
 */
export async function readReportModelFacts(
  db: Parameters<typeof readModelCallFacts>[0],
  input: { organizationId: string; taskKey: AgentReportTaskKey; now: Date },
): Promise<ReportModelFacts | null> {
  const { organizationId, taskKey, now } = input;
  const agentKey = findModelTask(taskKey)?.agentKey;
  if (agentKey === undefined) return null;
  const facts = await readModelCallFacts(db, { organizationId, agentKey, now });
  const decision = decideModelCall({ ...facts, agentKey, taskKey, now, emergencyStopActive: false });
  const spec = AGENT_REPORT_TASKS[taskKey];
  return {
    facts,
    decision,
    request: { inputBytes: spec.maxInputBytes, messageCount: AGENT_REPORT_MESSAGE_COUNT, maxOutputTokens: spec.maxOutputTokens },
  };
}

/**
 * Il costo MASSIMO del rapporto (richiesta più grande ammessa, token d'uscita del compito) sta nei tetti di adesso? Si
 * provano le voci nell'ordine della porta dei modelli, principale e poi riserva (`decideReportSpending`), con i fatti
 * letti in un'unica fotografia. Se nessuna voce è ammessa si guarda solo se l'agente è fermo (tetto a zero o già
 * superato): il resto lo dirà il rapporto.
 */
export async function checkReportSpending(
  db: Database,
  input: { organizationId: string; taskKey: AgentReportTaskKey; limits: BudgetLimits; now: Date },
): Promise<ReportSpending> {
  const { organizationId, taskKey, limits, now } = input;
  return db.transaction(async (tx) => {
    const model = await readReportModelFacts(tx, { organizationId, taskKey, now });
    if (model === null) return { status: 'not_admitted' };
    const agentKey = findModelTask(taskKey)?.agentKey as string;
    const agent = await readAgentBudgetCheck(tx, { organizationId, agentKey, now });
    const usage = model.decision.allowed ? await readModelBudgetUsage(tx, { organizationId, now }) : null;
    const spending = decideReportSpending({
      decision: model.decision,
      entries: model.facts.entries,
      request: model.request,
      limits,
      committed: { month: usage?.month.committed ?? 0n, day: usage?.day.committed ?? 0n },
      agent,
    });
    if (spending.status === 'fits') return { status: 'fits' };
    if (spending.status === 'not_admitted') {
      // Agente fermo (tetto consumato) senza voci ammesse: per i rapporti pianificati vale come motivo di spesa.
      return spending.agentStopped ? { status: 'blocked', code: 'AGENT_BUDGET_REACHED' } : { status: 'not_admitted' };
    }
    // Senza tetto del compito il motivo è sempre di spesa.
    if (spending.code === 'TASK_BUDGET_REACHED') throw new Error('Tetto del compito senza compito delegato');
    return { status: 'blocked', code: spending.code };
  }, MODEL_READ_TRANSACTION);
}
