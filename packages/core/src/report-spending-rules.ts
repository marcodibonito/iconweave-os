import {
  type AgentBudgetCheck,
  agentBudgetAllows,
  type BudgetCommitted,
  type BudgetLimits,
  budgetSkipCode,
  type BudgetSkipCode,
  decideBudget,
  maxCallCostEur,
  type MaxCostRequest,
  type PricedEntry,
} from './budget-rules.js';
import { delegatedTaskCallFits } from './delegation-rules.js';
import type { ModelCallDecision, ModelDenyCode } from './model-rules.js';

// Spesa di un rapporto prima di chiederlo (puntate 95 e 111): la domanda che farebbe la porta dei modelli, fatta un
// momento prima, con le sue stesse regole pure. Una sola regola per i turni pianificati (`checkReportSpending`) e per il
// battito dei compiti, che fino alla puntata 111 guardava la sola voce principale. Non prenota e non decide nulla: la
// prenotazione resta alla porta, che ricontrolla tutto al momento della chiamata, tentativo per tentativo.

export type ReportSpendingDecision =
  /** La prima voce, nell'ordine della porta, che ci sta: il rapporto può partire. */
  | { status: 'fits'; entryId: string; attempt: 1 | 2; reservationEur: bigint }
  /**
   * Nessuna voce ci sta: il motivo è quello della PRIMA che la porta proverebbe. `reservationEur` è il costo massimo
   * della prima voce (null se non si calcola): serve solo alla stima del mese, mai a decidere.
   */
  | { status: 'blocked'; code: BudgetSkipCode | 'TASK_BUDGET_REACHED'; reservationEur: bigint | null }
  /**
   * Nessuna voce è ammessa (agente non attivo, modello non assegnato, regione, capacità…): non è un motivo di spesa.
   * `agentStopped`: l'agente ha comunque un tetto proprio consumato; a chi chiama decidere se dirlo.
   */
  | { status: 'not_admitted'; code: ModelDenyCode | null; agentStopped: boolean };

export interface ReportSpendingInput {
  /** La decisione della porta (`decideModelCall`) sui fatti di adesso, arresto di emergenza escluso. */
  decision: ModelCallDecision;
  /** Le voci del catalogo lette con la decisione: quelle dei candidati si cercano qui per identificativo. */
  entries: readonly (PricedEntry & { id: string })[];
  /** Richiesta più grande ammessa per il compito (byte d'ingresso, messaggi, token d'uscita). */
  request: MaxCostRequest;
  limits: BudgetLimits;
  committed: BudgetCommitted;
  /** Tetto dell'agente (null = nessuna versione o confronti). */
  agent: AgentBudgetCheck | null;
  /**
   * Compito aperto con una delega (puntata 80): la chiamata deve stare tutta nel suo tetto, come nella porta
   * (`reserveModelCall`) e nel trigger `model_calls_task_cap_guard`. Assente o null ⇒ nessun tetto del compito.
   */
  taskCap?: { capEur: bigint; committedEur: bigint } | null;
}

/** Esito di una sola voce: ci sta, oppure il motivo di salto (con il costo massimo, null se non si calcola). */
export type EntrySpending =
  | { fits: true; reservationEur: bigint }
  | { fits: false; code: BudgetSkipCode | 'TASK_BUDGET_REACHED'; reservationEur: bigint | null };

/**
 * Una voce sola: costo massimo (`maxCallCostEur`), tetto dell'agente a zero (fermo per scelta del proprietario,
 * qualunque cosa dicano gli altri tetti), `decideBudget` con i tetti generali e poi quello dell'agente tradotto da
 * `budgetSkipCode`, infine il tetto del compito delegato. La stessa domanda che la porta fa a ogni tentativo.
 */
export function entrySpending(
  entry: PricedEntry,
  input: Omit<ReportSpendingInput, 'decision' | 'entries'>,
): EntrySpending {
  const { limits, committed, agent } = input;
  const cost = maxCallCostEur(entry, input.request, limits.usdEurRate);
  const reservationEur = cost.ok ? cost.reservationEur : null;
  if (agent !== null && agent.limitEur === 0n) return { fits: false, code: 'AGENT_BUDGET_REACHED', reservationEur };
  const budget = decideBudget({ limits, cost, committed, agent });
  if (!budget.allowed) {
    return {
      fits: false,
      code: budgetSkipCode({ code: budget.code, reservationEur: budget.reservationEur, agentLimitEur: agent?.limitEur ?? null }),
      reservationEur,
    };
  }
  if (input.taskCap && !delegatedTaskCallFits({ ...input.taskCap, reservationEur: budget.reservationEur })) {
    return { fits: false, code: 'TASK_BUDGET_REACHED', reservationEur };
  }
  return { fits: true, reservationEur: budget.reservationEur };
}

/**
 * Il costo MASSIMO del rapporto sta nei tetti di adesso? Le voci si provano nell'ordine della porta, principale e poi
 * riserva, ciascuna con `entrySpending`: basta una voce che ci sta. Nessuna ci sta ⇒ il motivo della prima (anche
 * `TASK_BUDGET_REACHED` se la prima stava nei tetti ma non nel tetto del compito). Tetto dell'agente a zero ⇒ sempre
 * `AGENT_BUDGET_REACHED`, anche senza voci ammesse.
 */
export function decideReportSpending(input: ReportSpendingInput): ReportSpendingDecision {
  const { decision, agent } = input;
  const agentStopped = agent !== null && !agentBudgetAllows(agent, 0n);
  if (!decision.allowed) {
    if (agent !== null && agent.limitEur === 0n) return { status: 'blocked', code: 'AGENT_BUDGET_REACHED', reservationEur: null };
    return { status: 'not_admitted', code: decision.code, agentStopped };
  }
  let first: { code: BudgetSkipCode | 'TASK_BUDGET_REACHED'; reservationEur: bigint | null } | null = null;
  for (const candidate of decision.candidates) {
    const entry = input.entries.find((row) => row.id === candidate.entryId);
    if (!entry) continue;
    const result = entrySpending(entry, input);
    if (result.fits) return { status: 'fits', entryId: candidate.entryId, attempt: candidate.attempt, reservationEur: result.reservationEur };
    first ??= { code: result.code, reservationEur: result.reservationEur };
  }
  return first === null ? { status: 'not_admitted', code: null, agentStopped } : { status: 'blocked', ...first };
}

/** Costo massimo della voce che si userebbe adesso (la prima che ci sta, altrimenti la prima provata): solo per le stime. */
export function reportSpendingCostEur(decision: ReportSpendingDecision): bigint | null {
  return decision.status === 'not_admitted' ? null : decision.reservationEur;
}
