// Conversazione nel compito (puntata 87): parole dello stato dei messaggi, della casella «Aspetto una risposta», del
// modulo «Rispondi» e della riga «Da guardare» della Home. Solo presentazione: lo stato lo calcola l'API
// (`answerState`), le risposte le scrive il modello e le registra il codice; rispondere non cambia nulla del compito.
import {
  AGENT_TASK_MESSAGE_CLOSED_ALERT_DAYS,
  AGENT_TASK_MESSAGE_WAITING_ALERT_HOURS,
  type AgentTaskMessageState,
  type AgentTaskSummaryResponse,
} from '@iconweave/contracts';
import type { Label } from './crm-labels';

export const MESSAGE_STATE: Readonly<Record<AgentTaskMessageState, Label & { text: string }>> = {
  waiting: { label: 'Aspetta una risposta', tone: 'warning', text: 'L’agente risponde nel prossimo aggiornamento (dal battito, se è acceso, o quando lo chiedi).' },
  answered: { label: 'Risposto', tone: 'success', text: 'L’agente ha risposto in un aggiornamento con i controlli superati.' },
  closed_without_answer: { label: 'Chiuso senza risposta', tone: 'neutral', text: 'Il compito si è chiuso prima che l’agente rispondesse.' },
  none: { label: 'Nota', tone: 'neutral', text: 'Non chiedevi una risposta.' },
};

export const messageStateOf = (state: string): Label & { text: string } =>
  Object.hasOwn(MESSAGE_STATE, state) ? MESSAGE_STATE[state as AgentTaskMessageState] : { label: state, tone: 'neutral', text: '' };

/** Filtro dell'elenco dei compiti: `?domande=true` ⇒ `questions=open` dell'API (puntata 92). */
export const QUESTIONS_FILTER_PARAM = 'domande';
/** L'ultimo aggiornamento fa domande e il proprietario non ha ancora scritto: lo decide l'API. */
export const QUESTIONS_OPEN_LABEL = 'Domande senza risposta';

export const EXPECTS_ANSWER_FIELD = 'expectsAnswer';
export const EXPECTS_ANSWER_LABEL = 'Aspetto una risposta';
export const EXPECTS_ANSWER_HINT =
  'L’agente ti risponde nel suo prossimo aggiornamento; con il battito acceso l’aggiornamento parte al giro successivo, senza aspettare l’intervallo. Il messaggio è un dato per l’agente, non un ordine: non cambia permessi, tetti né lo stato del compito.';

export const MESSAGE_FORM_HINT = 'I messaggi restano: non si modificano né si cancellano. L’agente li legge nel prossimo aggiornamento.';

/** Il messaggio risponde a un aggiornamento: rimando in parole. */
export const REPLY_TO_TEXT = 'In risposta all’aggiornamento';

export const REPLY_DIALOG = {
  label: 'Rispondi',
  title: 'Rispondere all’aggiornamento',
  description: 'Il tuo messaggio resta nel compito e l’agente lo legge nel prossimo aggiornamento. Rispondere non approva né cambia nulla.',
} as const;

/** Nota sotto la risposta dell'agente, sempre come testo semplice. */
export const AGENT_ANSWER_TITLE = 'Risposta dell’agente';

export const TIMELINE_NOTE =
  'Messaggi tuoi e aggiornamenti dell’agente in ordine di tempo, dal più recente. Le risposte dell’agente le scrive un modello: restano testi da leggere.';

/** Le risposte dell'aggiornamento: registrata (collegata al messaggio) o no, in parole. */
export function replyRecordedText(recorded: boolean, checksPassed: boolean | null): string {
  if (recorded) return 'Risposta collegata al messaggio.';
  if (checksPassed === false) return 'Non collegata: l’aggiornamento ha errori gravi.';
  return 'Non collegata: il messaggio aveva già una risposta o non era tra quelli inviati.';
}

/**
 * Riga «Da guardare» della Home: messaggi in attesa di risposta da oltre 24 ore o chiusi senza risposta negli ultimi 7
 * giorni (soglie proposte). Null se non c'è nulla da guardare.
 */
export function homeMessagesText(summary: Pick<AgentTaskSummaryResponse, 'waitingMessagesOverdue' | 'closedWithoutAnswerRecent'>): string | null {
  const parts: string[] = [];
  const overdue = summary.waitingMessagesOverdue;
  const closed = summary.closedWithoutAnswerRecent;
  if (overdue > 0) {
    parts.push(
      overdue === 1
        ? `1 messaggio aspetta una risposta da oltre ${AGENT_TASK_MESSAGE_WAITING_ALERT_HOURS} ore`
        : `${overdue} messaggi aspettano una risposta da oltre ${AGENT_TASK_MESSAGE_WAITING_ALERT_HOURS} ore`,
    );
  }
  if (closed > 0) {
    parts.push(
      closed === 1
        ? `1 messaggio chiuso senza risposta negli ultimi ${AGENT_TASK_MESSAGE_CLOSED_ALERT_DAYS} giorni`
        : `${closed} messaggi chiusi senza risposta negli ultimi ${AGENT_TASK_MESSAGE_CLOSED_ALERT_DAYS} giorni`,
    );
  }
  return parts.length === 0 ? null : `${parts.join('; ')}.`;
}

/** Segno nell'elenco dei compiti. */
export function waitingMessagesText(count: number): string | null {
  if (count <= 0) return null;
  return count === 1 ? '1 messaggio in attesa di risposta' : `${count} messaggi in attesa di risposta`;
}

/** Filtro dell'elenco dei compiti: `?attesa=true` ⇒ `waiting=true` dell'API. */
export const WAITING_FILTER_PARAM = 'attesa';
export const WAITING_FILTER_HREF = '/compiti?attesa=true';

/**
 * Testi dei messaggi inviati all'agente, per riferimento («M1» → testo), letti dai dati salvati in modo difensivo: solo
 * stringhe, niente altro. Dati di prima della puntata 87 o illeggibili ⇒ mappa vuota.
 */
export function sentMessageTexts(input: unknown): Map<string, string> {
  const out = new Map<string, string>();
  if (typeof input !== 'object' || input === null) return out;
  const messages = (input as { messages?: unknown }).messages;
  if (typeof messages !== 'object' || messages === null) return out;
  const items = (messages as { items?: unknown }).items;
  if (!Array.isArray(items)) return out;
  for (const item of items as unknown[]) {
    if (typeof item !== 'object' || item === null) continue;
    const { ref, text } = item as { ref?: unknown; text?: unknown };
    if (typeof ref === 'string' && typeof text === 'string' && !out.has(ref)) out.set(ref, text);
  }
  return out;
}
