// Chiusura proposta dall'agente (puntata 91): parole dello stato, degli avvisi, dei riferimenti e delle due decisioni del
// proprietario. Solo presentazione: lo stato lo calcola l'API con la regola di core, il testo della proposta lo scrive un
// modello e resta un dato. Nessun agente chiude un compito.
import type { AgentTaskClosureRefResponse, AgentTaskClosureResponse, AgentTaskClosureStateValue, AgentTaskUpdateWarning } from '@iconweave/contracts';
import { reportHref } from './agent-report-labels';
import { agentTaskHref } from './agent-task-labels';
import type { Label } from './crm-labels';

/** Ancora del riquadro nella scheda del compito. */
export const CLOSURE_ANCHOR = 'chiusura';
/** Filtro dell'elenco dei compiti: `?chiusura=true` ⇒ `closure=pending` dell'API. */
export const CLOSURE_FILTER_PARAM = 'chiusura';
export const CLOSURE_FILTER_HREF = '/compiti?chiusura=true';
export const CLOSURE_PENDING_LABEL = 'Chiusura proposta';

export const CLOSURE_STATE: Readonly<Record<AgentTaskClosureStateValue, Label & { text: string }>> = {
  pending: { label: 'Aspetta la tua decisione', tone: 'accent', text: 'Secondo l’agente il compito è finito. Decidi tu: l’agente non chiude nulla. Finché non decidi, il battito non chiede altri aggiornamenti su questo compito.' },
  accepted: { label: 'Accettata', tone: 'success', text: 'Hai accettato la proposta e il compito è concluso.' },
  declined: { label: 'Rimandata', tone: 'warning', text: 'Hai risposto «non ancora»: l’agente legge che cosa manca nel prossimo aggiornamento.' },
  superseded: { label: 'Non vale più', tone: 'neutral', text: 'Dopo la proposta il compito è andato avanti: è cambiato, hai scritto un messaggio o l’agente ha dato un altro aggiornamento.' },
};

export const closureStateOf = (state: string): Label & { text: string } =>
  Object.hasOwn(CLOSURE_STATE, state) ? CLOSURE_STATE[state as AgentTaskClosureStateValue] : { label: state, tone: 'neutral', text: '' };

const WARNING_TEXT: Partial<Record<AgentTaskUpdateWarning, string>> = {
  CLOSURE_WITH_OPEN_SUBTASKS: 'Quando l’agente ha proposto la chiusura c’erano sotto-compiti ancora aperti: chiudere questo compito non li chiude.',
  CLOSURE_WITH_WAITING_MESSAGES: 'Quando l’agente ha proposto la chiusura c’erano tuoi messaggi che aspettavano una risposta: chiudendo il compito restano senza risposta.',
};
export const closureWarningText = (warning: AgentTaskUpdateWarning): string => WARNING_TEXT[warning] ?? warning;

export const CLOSURE_BLOCKED_TEXT =
  'Il compito è segnato come bloccato e da lì non si chiude: sbloccalo, poi chiudilo con «Segna fatto». Sbloccandolo questa proposta non vale più.';

export const CLOSURE_ACCEPT = {
  label: 'Chiudi il compito',
  title: 'Chiudere il compito?',
  description: 'Il compito passa a «Fatto» e nella storia resta quale proposta hai accettato. Non cambia più: niente messaggi né aggiornamenti.',
} as const;

export const CLOSURE_DECLINE = {
  label: 'Non ancora',
  title: 'Che cosa manca?',
  description: 'Il compito resta com’è. Quello che scrivi diventa un messaggio nella conversazione e l’agente ti risponde nel prossimo aggiornamento.',
} as const;

/** In che cosa consiste il dato citato e dove si legge; il messaggio può stare in un'altra pagina della conversazione. */
export function closureRefLink(ref: AgentTaskClosureRefResponse, taskId: string): { label: string; href: string | null } {
  if (ref.id !== null) {
    if (ref.kind === 'message') return { label: `${ref.ref}, tuo messaggio`, href: `${agentTaskHref(taskId)}?perPaginaNote=tutti#${messageAnchor(ref.id)}` };
    if (ref.kind === 'subtask') return { label: `${ref.ref}, sotto-compito`, href: agentTaskHref(ref.id) };
    if (ref.kind === 'update') return { label: `${ref.ref}, aggiornamento precedente`, href: reportHref(ref.id) };
  }
  return { label: ref.ref, href: null };
}

/** Ancora di un messaggio nella conversazione. */
export const messageAnchor = (noteId: string): string => `messaggio-${noteId}`;

/** La proposta si mostra per intero finché dice qualcosa sullo stato di adesso; una che non vale più resta in una riga. */
export const closureInFull = (closure: Pick<AgentTaskClosureResponse, 'state'>): boolean => closure.state !== 'superseded';

/** Riga «Da guardare» della Home; null se nessuna proposta aspetta. */
export function homeClosuresText(count: number): string | null {
  if (count <= 0) return null;
  return count === 1 ? '1 compito che l’agente propone di chiudere' : `${count} compiti che gli agenti propongono di chiudere`;
}

/** Riga nella scheda di un agente in «Squadra». */
export function agentClosuresText(count: number): string | null {
  if (count <= 0) return null;
  return count === 1 ? 'Propone di chiudere 1 compito: aspetta la tua decisione.' : `Propone di chiudere ${count} compiti: aspettano la tua decisione.`;
}

export const CLOSURE_HISTORY_TEXT = 'Chiusura proposta dall’agente e accettata da te';
export const CLOSURE_DECLINED_MESSAGE_TEXT = 'Hai risposto «non ancora» alla chiusura proposta';
