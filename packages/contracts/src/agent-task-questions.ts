// Risposte del proprietario alle domande di un agente (puntata 98): richiesta dell'API e composizione del messaggio. Le
// domande le rilegge il server dall'aggiornamento salvato, mai dal client; qui una funzione pura e deterministica mette in
// fila numero, domanda e risposta. Il risultato è un messaggio del proprietario come gli altri: un dato, non un comando.
import { z } from 'zod';
import { AGENT_TASK_TEXT_LIMITS } from './agent-tasks.js';
import { freeText, idSchema, optionalField, requiredText } from './common.js';

/**
 * Tetto del messaggio composto, domande comprese: quello di ogni messaggio del compito. Entro questo tetto nessuna risposta
 * si perde per strada: all'agente il messaggio arriva intero (`AGENT_TASK_UPDATE_INPUT_LIMITS.answersNote`).
 */
export const AGENT_TASK_ANSWERS_MAX_LENGTH = AGENT_TASK_TEXT_LIMITS.note;

/**
 * Risposte a una o più domande dell'aggiornamento `reportId`; `index` è la posizione della domanda, da 0. Qui solo la forma:
 * che l'aggiornamento abbia ancora domande aperte, che gli indici esistano e che il testo ci stia lo dice il server.
 */
export const agentTaskQuestionsAnswerSchema = z.strictObject({
  reportId: idSchema,
  answers: z
    .array(
      z.strictObject({
        index: z.number('Domanda non valida').int('Domanda non valida').min(0, 'Domanda non valida'),
        text: requiredText(AGENT_TASK_TEXT_LIMITS.note),
      }),
    )
    .max(50, 'Troppe risposte'),
  note: optionalField(freeText(AGENT_TASK_TEXT_LIMITS.note)),
});
export type AgentTaskQuestionsAnswerRequest = z.output<typeof agentTaskQuestionsAnswerSchema>;
export type AgentTaskQuestionsAnswerInput = z.input<typeof agentTaskQuestionsAnswerSchema>;

export type AgentTaskAnswersIssue = 'NO_ANSWERS' | 'INDEX_UNKNOWN' | 'INDEX_REPEATED' | 'TOO_LONG';

export type ComposedAgentTaskAnswers =
  | { ok: true; body: string }
  /** `field` è il campo della richiesta da correggere. */
  | { ok: false; issue: AgentTaskAnswersIssue; field: string; message: string };

export const ANSWERS_HEADING = 'Risposte alle tue domande.';
export const NOT_ANSWERED = 'Senza risposta.';

const oneLine = (value: string): string => value.replace(/\s+/gu, ' ').trim();
const cleanText = (value: string): string => value.replace(/\r\n?/gu, '\n').trim();

/** Il messaggio che porta le risposte: ogni domanda col suo numero e la sua risposta, o «Senza risposta», poi la nota. */
export function composeAgentTaskAnswers(input: {
  questions: readonly string[];
  answers: readonly { index: number; text: string }[];
  note?: string | null | undefined;
}): ComposedAgentTaskAnswers {
  const { questions, answers } = input;
  if (answers.length === 0) return { ok: false, issue: 'NO_ANSWERS', field: 'answers', message: 'Rispondi ad almeno una domanda.' };
  const byIndex = new Map<number, string>();
  for (const [position, answer] of answers.entries()) {
    const field = `answers.${position}.index`;
    if (!Number.isInteger(answer.index) || answer.index < 0 || answer.index >= questions.length) {
      return { ok: false, issue: 'INDEX_UNKNOWN', field, message: 'L’aggiornamento non ha questa domanda.' };
    }
    if (byIndex.has(answer.index)) return { ok: false, issue: 'INDEX_REPEATED', field, message: 'Una sola risposta per domanda.' };
    byIndex.set(answer.index, cleanText(answer.text));
  }
  const note = input.note == null ? '' : cleanText(input.note);
  const blocks = questions.map((question, index) => {
    const answer = byIndex.get(index);
    return [`${index + 1}. Domanda: ${oneLine(question)}`, answer === undefined ? NOT_ANSWERED : `Risposta: ${answer}`].join('\n');
  });
  const body = [ANSWERS_HEADING, ...blocks, ...(note === '' ? [] : [`Nota: ${note}`])].join('\n\n');
  if (body.length > AGENT_TASK_ANSWERS_MAX_LENGTH) {
    // Il campo da accorciare è il testo più lungo fra le risposte e la nota.
    const longest = answers.reduce((best, answer, position) => (answer.text.length > best.length ? { field: `answers.${position}.text`, length: answer.text.length } : best), {
      field: 'note',
      length: note.length,
    });
    const over = body.length - AGENT_TASK_ANSWERS_MAX_LENGTH;
    return {
      ok: false,
      issue: 'TOO_LONG',
      field: longest.field,
      message: `Con le domande il messaggio supera di ${over} ${over === 1 ? 'carattere' : 'caratteri'} il massimo di ${AGENT_TASK_ANSWERS_MAX_LENGTH}: accorcia questo testo.`,
    };
  }
  return { ok: true, body };
}

/** Le domande di un compito che aspettano il proprietario, dall'ultimo aggiornamento. I testi li ha scritti un modello. */
export interface AgentTaskOpenQuestionsResponse {
  reportId: string;
  askedAt: string;
  questions: string[];
}
