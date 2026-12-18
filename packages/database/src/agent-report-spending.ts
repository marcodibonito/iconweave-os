import { AGENT_REPORT_MESSAGE_COUNT, AGENT_REPORT_TASKS, type AgentReportTaskKey } from '@iconweave/contracts';
import {
  agentBudgetAllows,
  type BudgetLimits,
  budgetSkipCode,
  type BudgetSkipCode,
  decideBudget,
  decideModelCall,
  findModelTask,
  maxCallCostEur,
} from '@iconweave/core';
import { readAgentBudgetCheck } from './agent-budget.js';
import type { Database } from './index.js';
import { MODEL_READ_TRANSACTION, readModelCallFacts } from './model-calls.js';
import { readModelBudgetUsage } from './model-budget.js';

// Spesa di un rapporto prima di crearlo (puntata 95): la domanda che farebbe la porta dei modelli, fatta un minuto prima.
// Serve ai rapporti pianificati, che senza questo controllo nascerebbero per essere negati a ogni turno. Non prenota e non
// decide: la prenotazione resta alla porta, che ricontrolla tutto al momento della chiamata.

export type ReportSpending =
  /** Almeno una voce ci sta: il rapporto può partire. */
  | { status: 'fits' }
  /** Nessuna voce ci sta: il motivo è quello della prima che la porta proverebbe. */
  | { status: 'blocked'; code: BudgetSkipCode }
  /** Nessuna voce è ammessa (modello mancante, regione, agente non attivo…): non è un motivo di spesa. */
  | { status: 'not_admitted' };

/**
 * Il costo MASSIMO del rapporto (richiesta più grande ammessa, token d'uscita del compito) sta nei tetti di adesso? Si
 * provano le voci nell'ordine della porta dei modelli, principale e poi riserva, con le sue stesse regole pure
 * (`decideModelCall`, `maxCallCostEur`, `decideBudget`) e con i fatti letti in un'unica fotografia. Se nessuna voce è
 * ammessa si guarda solo se l'agente è fermo (tetto a zero o già superato): il resto lo dirà il rapporto. Le voci si
 * guardano come le ammette il catalogo: se la strada non è configurata nel worker lo dice il rapporto, come prima.
 */
export async function checkReportSpending(
  db: Database,
  input: { organizationId: string; taskKey: AgentReportTaskKey; limits: BudgetLimits; now: Date },
): Promise<ReportSpending> {
  const { organizationId, taskKey, limits, now } = input;
  const agentKey = findModelTask(taskKey)?.agentKey;
  if (agentKey === undefined) return { status: 'not_admitted' };
  return db.transaction(async (tx) => {
    const facts = await readModelCallFacts(tx, { organizationId, agentKey, now });
    const agentBudget = await readAgentBudgetCheck(tx, { organizationId, agentKey, now });
    // L'arresto di emergenza ha il suo motivo di salto, letto prima: qui si guarda solo la spesa.
    const decision = decideModelCall({ ...facts, agentKey, taskKey, now, emergencyStopActive: false });
    const agentStopped = agentBudget !== null && !agentBudgetAllows(agentBudget, 0n);
    // Tetto dell'agente a zero: è fermo per scelta del proprietario, qualunque cosa dicano gli altri tetti.
    if (agentStopped && (!decision.allowed || agentBudget.limitEur === 0n)) return { status: 'blocked', code: 'AGENT_BUDGET_REACHED' };
    if (!decision.allowed) return { status: 'not_admitted' };
    const usage = await readModelBudgetUsage(tx, { organizationId, now });
    const committed = { month: usage.month.committed, day: usage.day.committed };
    const spec = AGENT_REPORT_TASKS[taskKey];
    let first: BudgetSkipCode | null = null;
    for (const candidate of decision.candidates) {
      const entry = facts.entries.find((row) => row.id === candidate.entryId);
      if (!entry) continue;
      const cost = maxCallCostEur(
        entry,
        { inputBytes: spec.maxInputBytes, messageCount: AGENT_REPORT_MESSAGE_COUNT, maxOutputTokens: spec.maxOutputTokens },
        limits.usdEurRate,
      );
      const budget = decideBudget({ limits, cost, committed, agent: agentBudget });
      if (budget.allowed) return { status: 'fits' };
      first ??= budgetSkipCode({ code: budget.code, reservationEur: budget.reservationEur, agentLimitEur: agentBudget?.limitEur ?? null });
    }
    return first === null ? { status: 'not_admitted' } : { status: 'blocked', code: first };
  }, MODEL_READ_TRANSACTION);
}
