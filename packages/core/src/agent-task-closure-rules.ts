import type { AgentTaskStatus } from './agent-task-rules.js';

// Chiusura proposta dall'agente (puntata 91). Quando un aggiornamento suggerisce «da chiudere» porta anche la proposta di
// chiusura: che cosa risulta fatto, con i riferimenti ai dati ricevuti, e che cosa resta aperto. La decisione è solo del
// proprietario (regola 9): accettarla porta il compito a concluso, «non ancora» la rimanda con un messaggio che aspetta
// risposta. Lo stato della proposta si calcola alla lettura con questa sola funzione, mai salvato: la usano la scheda,
// l'elenco, il riepilogo, il battito e la pagina «Squadra». Nessun framework, database, rete o LLM (regola 1).

/**
 * - `pending`: aspetta la decisione del proprietario;
 * - `accepted`: il proprietario ha chiuso il compito da questa proposta;
 * - `declined`: il proprietario ha risposto «non ancora»;
 * - `superseded`: il lavoro è andato avanti prima della decisione (aggiornamento più recente, compito cambiato o concluso
 *   in altro modo, messaggio del proprietario).
 */
export const AGENT_TASK_CLOSURE_STATES = ['pending', 'accepted', 'declined', 'superseded'] as const;
export type AgentTaskClosureState = (typeof AGENT_TASK_CLOSURE_STATES)[number];

/** Stati del compito in cui una proposta di chiusura può aspettare il proprietario. */
export const CLOSURE_PENDING_TASK_STATUSES: readonly AgentTaskStatus[] = ['open', 'in_progress', 'blocked'];

export interface AgentTaskClosureStateInput {
  /** L'aggiornamento: completato, con i controlli superati e con la proposta nella risposta. */
  update: {
    completed: boolean;
    checksPassed: boolean;
    hasClosure: boolean;
    requestedAt: Date;
    /** Versione del compito nei dati inviati (null se non si legge: la proposta non può più aspettare). */
    taskVersion: number | null;
  };
  task: { status: AgentTaskStatus; version: number; updatedAt: Date };
  /** Esiste un aggiornamento completato più recente dello stesso compito (qualunque esito dei controlli). */
  newerCompletedUpdate: boolean;
  /** Il compito è stato chiuso da questa proposta. */
  accepted: boolean;
  /** Il proprietario ha risposto «non ancora» a questa proposta. */
  declined: boolean;
  /** Ultima nota del proprietario sul compito; null se non ce ne sono. */
  latestOwnerNoteAt: Date | null;
}

/**
 * Stato della proposta; null se l'aggiornamento non è una proposta di chiusura (non completato, controlli non superati o
 * senza `closure`, come un vecchio «da chiudere»). Una nota scritta nello stesso istante della richiesta non è nei dati
 * inviati (entrano solo quelle scritte prima), quindi supera la proposta; un compito aggiornato nello stesso istante no,
 * perché lì decide la versione letta.
 */
export function agentTaskClosureState(input: AgentTaskClosureStateInput): AgentTaskClosureState | null {
  const { update, task } = input;
  if (!update.completed || !update.checksPassed || !update.hasClosure) return null;
  if (input.accepted) return 'accepted';
  if (input.declined) return 'declined';
  const requestedAt = update.requestedAt.getTime();
  const pending =
    !input.newerCompletedUpdate &&
    CLOSURE_PENDING_TASK_STATUSES.includes(task.status) &&
    update.taskVersion === task.version &&
    task.updatedAt.getTime() <= requestedAt &&
    (input.latestOwnerNoteAt === null || input.latestOwnerNoteAt.getTime() < requestedAt);
  return pending ? 'pending' : 'superseded';
}
