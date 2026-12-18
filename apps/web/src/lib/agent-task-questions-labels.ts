// Compiti che aspettano il proprietario (puntata 98): parole e rimandi delle domande senza risposta e della scadenza
// passata. Solo presentazione: quali domande sono aperte, se il battito aspetta e se un compito è scaduto lo dice l'API.
// Le domande le scrive un modello e restano testo; la risposta è un messaggio, non cambia il compito.
import { AGENT_TASK_BASE } from './agent-task-labels';
import { QUESTIONS_FILTER_PARAM } from './agent-task-conversation-labels';

/** Ancora del riquadro in cima alla scheda del compito. */
export const QUESTIONS_ANCHOR = 'domande';
export const QUESTIONS_FILTER_HREF = `${AGENT_TASK_BASE}?${QUESTIONS_FILTER_PARAM}=true`;

/** Nome del campo della risposta alla domanda `index` (da 0). */
export const ANSWER_FIELD_PREFIX = 'answer.';
export const answerField = (index: number): string => `${ANSWER_FIELD_PREFIX}${index}`;

export const QUESTIONS_INTRO =
  'L’agente ti fa queste domande e non hai ancora risposto. Rispondi a quelle che vuoi: le risposte diventano un solo messaggio nella conversazione, con accanto la domanda. Non cambiano il compito e non approvano nulla.';

/** Che cosa fa il battito con le domande aperte. */
export function questionsHeartbeatText(heartbeat: { active: boolean; waitsForAnswers: boolean }): string {
  if (!heartbeat.active) return 'Il battito non guarda questo compito: l’agente leggerà le risposte nel prossimo aggiornamento che chiedi tu.';
  if (heartbeat.waitsForAnswers) {
    return 'Il battito aspetta te: finché non rispondi non chiede altri aggiornamenti su questo compito. Riparte al giro successivo quando rispondi, o se modifichi il compito.';
  }
  return 'Il compito è cambiato dopo queste domande: il battito va avanti. Se rispondi, l’agente legge le risposte al giro successivo.';
}

export const ANSWER_LABEL = (position: number): string => `La tua risposta alla domanda ${position}`;
export const ANSWER_HINT = 'Facoltativa: se la lasci vuota l’agente legge «Senza risposta».';

/** Riga «Da guardare» della Home; null se nessun compito aspetta una risposta. */
export function homeQuestionsText(count: number): string | null {
  if (count <= 0) return null;
  return count === 1 ? '1 compito con domande a cui non hai risposto' : `${count} compiti con domande a cui non hai risposto`;
}

/** Riga nella scheda di un agente in «Squadra». */
export function agentQuestionsText(count: number): string | null {
  if (count <= 0) return null;
  return count === 1 ? 'Aspetta le tue risposte in 1 compito.' : `Aspetta le tue risposte in ${count} compiti.`;
}

/** Filtro dell'elenco dei compiti: `?scaduti=true` ⇒ `overdue=true` dell'API. */
export const OVERDUE_FILTER_PARAM = 'scaduti';
export const OVERDUE_FILTER_HREF = `${AGENT_TASK_BASE}?${OVERDUE_FILTER_PARAM}=true`;
export const OVERDUE_LABEL = 'Scadenza passata';
/** Ancora dei comandi del compito, dove c'è «Modifica». */
export const COMMANDS_ANCHOR = 'comandi';

export const OVERDUE_NOTE = 'Il compito è ancora aperto. La scadenza non ferma il battito né chiude nulla: sposta la data, oppure chiudi o annulla il compito.';

export function homeOverdueText(count: number): string | null {
  if (count <= 0) return null;
  return count === 1 ? '1 compito ancora aperto con la scadenza passata' : `${count} compiti ancora aperti con la scadenza passata`;
}
