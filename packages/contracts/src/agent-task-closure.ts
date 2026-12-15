// Chiusura proposta dall'agente (puntata 91): stati della proposta e forma della risposta dell'API. Lo stato lo calcola la
// regola pura di core (`agentTaskClosureState`), alla lettura; questa è la copia dell'elenco chiuso, controllata da una prova.
import type { AgentTaskUpdateWarning } from './agent-tasks.js';

export const AGENT_TASK_CLOSURE_STATE_VALUES = ['pending', 'accepted', 'declined', 'superseded'] as const;
export type AgentTaskClosureStateValue = (typeof AGENT_TASK_CLOSURE_STATE_VALUES)[number];

/** A che cosa punta un riferimento della proposta, risolto dai dati inviati. */
export interface AgentTaskClosureRefResponse {
  /** Com'è scritto nella risposta: «M1», «S2», «U1». */
  ref: string;
  /** Messaggio del proprietario, sotto-compito, aggiornamento precedente; `unknown` se i dati non lo hanno. */
  kind: 'message' | 'subtask' | 'update' | 'unknown';
  /** Identificativo del messaggio, del sotto-compito o del rapporto; null se non si risolve. */
  id: string | null;
}

/** La proposta di chiusura più recente di un compito. I testi li ha scritti un modello: sono dati, testo semplice. */
export interface AgentTaskClosureResponse {
  reportId: string;
  state: AgentTaskClosureStateValue;
  requestedAt: string;
  finishedAt: string | null;
  results: { text: string; refs: AgentTaskClosureRefResponse[] }[];
  leftOpen: string[];
  /** Avvisi dei controlli di allora sulla chiusura (sotto-compiti aperti, messaggi senza risposta). */
  warnings: AgentTaskUpdateWarning[];
  /** Si può accettare adesso: in attesa, e dallo stato del compito si passa a concluso (da bloccato no). */
  canAccept: boolean;
  /** Quando il proprietario l'ha accettata o rimandata; null altrimenti. */
  decidedAt: string | null;
  /** Che cosa manca, scritto dal proprietario rimandandola. */
  declineReason: string | null;
}
