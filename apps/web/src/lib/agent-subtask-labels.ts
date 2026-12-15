// Sotto-compiti tra agenti (puntata 88): parole e rimandi della sezione «Sotto-compiti», della conferma di chiusura di un
// padre con figli aperti, del filtro dell'elenco e dell'esito delle proposte di sotto-compiti del CEO. Funzioni pure: i
// numeri arrivano dall'API (conteggi e spesa della famiglia), qui non si calcola nulla.
import type { AgentTaskChildCounts, AgentTaskChildResponse, AgentTaskStatus, TaskProposalResponse } from '@iconweave/contracts';
import type { Label } from './crm-labels';
import { AGENT_TASK_BASE, agentTaskHref } from './agent-task-labels';
import { DISCARD_REASON_TEXT } from './task-planning-labels';

export const SUBTASKS_ANCHOR = 'sotto-compiti';

/** Parametro dell'indirizzo del nuovo compito con il padre fisso. */
export const PARENT_PARAM = 'padre';

/** Filtro dell'elenco: i soli compiti principali (senza padre). */
export const TOP_LEVEL_PARAM = 'principali';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Identificativo del padre letto dall'indirizzo, solo se ha la forma giusta (altrimenti null). */
export function parentParam(value: string | string[] | undefined): string | null {
  const text = Array.isArray(value) ? value[0] : value;
  return text !== undefined && UUID.test(text) ? text.toLowerCase() : null;
}

export const newSubtaskHref = (parentId: string): string => `${AGENT_TASK_BASE}/nuovo?${PARENT_PARAM}=${encodeURIComponent(parentId)}`;

export const childrenListHref = (parentId: string): string => `${AGENT_TASK_BASE}?${PARENT_PARAM}=${encodeURIComponent(parentId)}`;

export const parentHref = (parentId: string): string => `${agentTaskHref(parentId)}#${SUBTASKS_ANCHOR}`;

export const SUBTASKS_NOTE =
  'Un sotto-compito è un pezzo del lavoro affidato a un altro reparto. Lo scrivi tu, oppure lo propone il CEO aggiornando questo compito: una sua proposta nasce «proposta» e la accetti tu, salvo una tua delega. Nessun agente apre, chiude o cambia lo stato di un compito; chiudere questo compito non chiude i sotto-compiti.';

export const CHILD_NOTE =
  'Il compito principale è contesto per l’agente, non un ordine: lo stato di questo sotto-compito lo decidi tu, come per ogni compito.';

export const SUBTASK_FORM_NOTE =
  'Il sotto-compito va a un agente diverso da quello del compito principale. Il compito principale resta fisso e non si cambia dopo.';

export const FAMILY_SPENDING_NOTE =
  'Somma esatta della spesa dei modelli di questo compito e dei suoi sotto-compiti, dalle stesse chiamate della spesa di ogni compito. Il tetto di ciascun compito resta suo.';

const FINAL: readonly AgentTaskStatus[] = ['done', 'rejected', 'cancelled'];

export const isOpenChild = (child: Pick<AgentTaskChildResponse, 'status'>): boolean => !FINAL.includes(child.status);

/** «3 sotto-compiti, 2 aperti» oppure null senza figli. */
export function childCountsText(counts: AgentTaskChildCounts): string | null {
  if (counts.total === 0) return null;
  const total = counts.total === 1 ? '1 sotto-compito' : `${counts.total} sotto-compiti`;
  const open = counts.open === 0 ? 'nessuno aperto' : counts.open === 1 ? '1 aperto' : `${counts.open} aperti`;
  return `${total}, ${open}`;
}

/**
 * Avviso nella conferma di chiusura o annullamento di un padre: i figli aperti restano aperti. Null senza figli aperti o
 * per un cambio di stato che non chiude.
 */
export function closeWithOpenChildrenText(to: AgentTaskStatus, openChildren: number): string | null {
  if (openChildren === 0 || (to !== 'done' && to !== 'cancelled')) return null;
  const which = openChildren === 1 ? 'Questo sotto-compito resta aperto' : `Questi ${openChildren} sotto-compiti restano aperti`;
  const rest =
    openChildren === 1
      ? 'non lo chiude e non lo ferma. Se non serve più, chiudilo dalla sua scheda.'
      : 'non li chiude e non li ferma. Se non servono più, chiudili uno per uno dalla loro scheda.';
  return `${which}: chiudere il compito principale ${rest}`;
}

/** Esito di una proposta di sotto-compito del CEO, in parole. */
export function subtaskProposalOutcome(proposal: Pick<TaskProposalResponse, 'outcome' | 'discardReason' | 'openedByDelegation'>): Label & { text: string } {
  if (proposal.outcome === 'created') {
    return proposal.openedByDelegation === true
      ? { label: 'Aperto con una delega', tone: 'accent', text: 'È nato e una tua delega l’ha aperto: l’agente può lavorarci.' }
      : { label: 'Creato, da accettare', tone: 'success', text: 'È nato «proposto»: finché non lo accetti, l’agente non ci lavora.' };
  }
  const reason = proposal.discardReason === null ? null : DISCARD_REASON_TEXT[proposal.discardReason];
  return { label: reason ? `Scartato: ${reason.label.toLowerCase()}` : 'Scartato', tone: 'neutral', text: reason?.text ?? 'La proposta non è nata.' };
}
