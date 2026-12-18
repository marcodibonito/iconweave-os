// Organigramma degli agenti (puntata 89): la squadra in una pagina, in sola lettura. Qui la regola pura dei segnali: che
// cosa chiede l'attenzione del proprietario su ciascun agente, in un insieme chiuso di codici e in un ordine fisso. Sono
// fatti (un tetto raggiunto, un compito bloccato, un messaggio senza risposta), mai giudizi sulla bravura dell'agente.
// I numeri arrivano dalle stesse letture delle pagine che li mostrano già (compiti, spesa, deleghe, battito).

import { AGENT_TASK_AGENT_KEYS, type AgentTaskAgentKey, type HeartbeatSkipCode } from './agent-task-rules.js';
import { agentBudgetStatus } from './budget-rules.js';
import type { DelegationInvalidCode } from './delegation-rules.js';

/** Agenti dell'organigramma, nell'ordine della pagina: il CEO in cima, poi i quattro reparti. */
export const AGENT_OVERVIEW_AGENT_KEYS: readonly AgentTaskAgentKey[] = AGENT_TASK_AGENT_KEYS;
/** Il CEO coordina; gli altri sono reparti. */
export const AGENT_OVERVIEW_COORDINATOR = 'ceo' as const;
export const AGENT_OVERVIEW_DEPARTMENTS = ['cfo', 'cmo', 'cto', 'rnd'] as const satisfies readonly AgentTaskAgentKey[];
export type AgentOverviewDepartment = (typeof AGENT_OVERVIEW_DEPARTMENTS)[number];

/**
 * Segnali, in ordine fisso (lo stesso della pagina): agente disattivato, senza modello, fermo per il tetto, vicino al tetto,
 * compiti bloccati, messaggi in attesa da oltre la soglia, proposte del CEO da decidere, chiusure proposte da decidere,
 * domande a cui rispondere, battito che salta, delega sospesa, delega scaduta.
 */
export const AGENT_OVERVIEW_SIGNALS = [
  'AGENT_INACTIVE',
  'NO_MODEL',
  'BUDGET_STOPPED',
  'BUDGET_NEAR',
  'TASKS_BLOCKED',
  'MESSAGES_WAITING_24H',
  'PROPOSALS_TO_DECIDE',
  'CLOSURES_TO_DECIDE',
  'QUESTIONS_TO_ANSWER',
  'HEARTBEAT_SKIPPING',
  'DELEGATION_SUSPENDED',
  'DELEGATION_EXPIRED',
] as const;
export type AgentOverviewSignal = (typeof AGENT_OVERVIEW_SIGNALS)[number];

/** Ore dopo le quali un messaggio senza risposta è un segnale (proposta, la stessa soglia della Home, puntata 87). */
export const AGENT_OVERVIEW_MESSAGE_WAITING_HOURS = 24;
/** Percentuale del tetto dell'agente da cui scatta «vicino al tetto» (la soglia d'avviso della puntata 86). */
export const AGENT_OVERVIEW_BUDGET_NEAR_PERCENT = 80;

/**
 * Motivi di salto del battito che non chiedono nulla al proprietario: «nulla di nuovo» (il compito è fermo e l'agente
 * ha già risposto da poco), «aggiornamento già in corso», «chiusura da decidere» e «domande senza risposta», che hanno già il loro segnale. Gli altri motivi (arresto, tetti, modello, delega) sì.
 */
export const AGENT_OVERVIEW_QUIET_SKIP_CODES: readonly HeartbeatSkipCode[] = ['NOTHING_NEW', 'UPDATE_PENDING', 'CLOSURE_PENDING', 'QUESTIONS_PENDING'];

/** Fatti di un agente che bastano per i segnali. */
export interface AgentOverviewSignalFacts {
  agentKey: AgentTaskAgentKey;
  /** Riga dell'agente presente e attiva nel registro. */
  active: boolean;
  /** Ha un'assegnazione del modello (principale). */
  hasModel: boolean;
  /** Tetto mensile proprio in decimillesimi (null = nessun tetto proprio) e impegnato del mese. */
  budgetLimitEur: bigint | null;
  budgetCommittedEur: bigint;
  /** Compiti dell'agente nello stato `blocked`. */
  blockedTasks: number;
  /** Messaggi in attesa di risposta scritti da oltre la soglia. */
  messagesWaitingOverThreshold: number;
  /** Compiti proposti dal CEO da accettare o rifiutare (contano solo sulla scheda del CEO). */
  proposalsToDecide: number;
  /** Chiusure proposte dall'agente sui suoi compiti, in attesa del proprietario (puntata 91). */
  closuresToDecide: number;
  /** Compiti dell'agente con domande a cui il proprietario non ha ancora risposto (puntata 98). */
  questionsToAnswer: number;
  /** Salti del battito in corso sui compiti dell'agente, per motivo. */
  heartbeatSkips: readonly { code: string; count: number }[];
  /** Stato delle deleghe che riguardano l'agente: null = in regola, altrimenti il motivo. */
  delegationStates: readonly (DelegationInvalidCode | null)[];
}

/** Segnali di un agente, nell'ordine di `AGENT_OVERVIEW_SIGNALS`, senza ripetizioni. */
export function agentOverviewSignals(facts: AgentOverviewSignalFacts): AgentOverviewSignal[] {
  const found = new Set<AgentOverviewSignal>();
  if (!facts.active) found.add('AGENT_INACTIVE');
  if (!facts.hasModel) found.add('NO_MODEL');
  const budget = agentBudgetStatus({ limitEur: facts.budgetLimitEur, committedEur: facts.budgetCommittedEur });
  if (budget.blocked) found.add('BUDGET_STOPPED');
  else if (budget.crossed.includes(AGENT_OVERVIEW_BUDGET_NEAR_PERCENT)) found.add('BUDGET_NEAR');
  if (facts.blockedTasks > 0) found.add('TASKS_BLOCKED');
  if (facts.messagesWaitingOverThreshold > 0) found.add('MESSAGES_WAITING_24H');
  if (facts.agentKey === AGENT_OVERVIEW_COORDINATOR && facts.proposalsToDecide > 0) found.add('PROPOSALS_TO_DECIDE');
  if (facts.closuresToDecide > 0) found.add('CLOSURES_TO_DECIDE');
  if (facts.questionsToAnswer > 0) found.add('QUESTIONS_TO_ANSWER');
  if (facts.heartbeatSkips.some((skip) => skip.count > 0 && !(AGENT_OVERVIEW_QUIET_SKIP_CODES as readonly string[]).includes(skip.code))) {
    found.add('HEARTBEAT_SKIPPING');
  }
  if (facts.delegationStates.includes('DELEGATION_SUSPENDED')) found.add('DELEGATION_SUSPENDED');
  if (facts.delegationStates.includes('DELEGATION_EXPIRED')) found.add('DELEGATION_EXPIRED');
  return AGENT_OVERVIEW_SIGNALS.filter((signal) => found.has(signal));
}
