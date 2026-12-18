import { CLOSURE_PENDING_TASK_STATUSES } from './agent-task-closure-rules.js';
import type { AgentTaskStatus } from './agent-task-rules.js';

// Domande di un agente rimaste senza risposta (puntata 92). Un aggiornamento può chiudersi con domande per il
// proprietario; restano aperte finché lui non scrive nel compito. Un «giro» comincia con la prima domanda fatta dopo
// l'ultimo messaggio del proprietario e finisce col suo messaggio successivo: un giro, un solo avviso, anche se nel
// frattempo il battito porta altri aggiornamenti con altre domande. Regola unica per l'avviso Telegram, per il segno e
// per il filtro in `/compiti`, per il riquadro della scheda e per il battito, che non richiede le stesse domande (puntata 98): calcolata alla lettura, mai salvata. Guarda solo conteggi e istanti, mai il testo delle
// domande (regole 1 e 11).

/** Stati del compito in cui una domanda può aspettare il proprietario: gli stessi della chiusura proposta. */
export const OPEN_QUESTIONS_TASK_STATUSES: readonly AgentTaskStatus[] = CLOSURE_PENDING_TASK_STATUSES;

/** Un aggiornamento VALIDO: completato e con i controlli superati (gli altri non si passano alla regola). */
export interface AgentTaskQuestionUpdate {
  reportId: string;
  requestedAt: Date;
  finishedAt: Date;
  questionCount: number;
}

export interface OpenAgentTaskQuestionsInput {
  taskStatus: AgentTaskStatus;
  /** Aggiornamenti validi del compito, in qualunque ordine. Bastano l'ultimo e il primo del giro con domande. */
  updates: readonly AgentTaskQuestionUpdate[];
  /** Ultimo messaggio del proprietario sul compito; null se non ha mai scritto. */
  latestOwnerNoteAt: Date | null;
  /** Una chiusura proposta aspetta già la decisione: vale quella, non le domande. */
  closurePending: boolean;
}

const byId = (a: AgentTaskQuestionUpdate, b: AgentTaskQuestionUpdate) => (a.reportId < b.reportId ? -1 : a.reportId > b.reportId ? 1 : 0);

/**
 * Domande aperte di un compito, oppure null: compito attivo, nessuna chiusura in attesa, l'ultimo aggiornamento valido ne
 * fa almeno una e il proprietario non ha scritto dalla sua richiesta in poi (un messaggio dello stesso istante non era nei
 * dati inviati, quindi vale come risposta, come per la chiusura proposta). `roundReportId` è il primo aggiornamento valido
 * con domande del giro: il soggetto dell'avviso, che non cambia finché il proprietario non scrive.
 */
export function openAgentTaskQuestions(input: OpenAgentTaskQuestionsInput): { roundReportId: string; latestReportId: string } | null {
  if (input.closurePending || !OPEN_QUESTIONS_TASK_STATUSES.includes(input.taskStatus)) return null;
  const latest = [...input.updates].sort((a, b) => b.finishedAt.getTime() - a.finishedAt.getTime() || byId(b, a))[0];
  const noteAt = input.latestOwnerNoteAt?.getTime() ?? Number.NEGATIVE_INFINITY;
  if (!latest || latest.questionCount <= 0 || latest.requestedAt.getTime() <= noteAt) return null;
  const round = input.updates
    .filter((update) => update.questionCount > 0 && update.requestedAt.getTime() > noteAt)
    .sort((a, b) => a.requestedAt.getTime() - b.requestedAt.getTime() || byId(a, b));
  return { roundReportId: (round[0] ?? latest).reportId, latestReportId: latest.reportId };
}

/**
 * Il battito aspetta le risposte (puntata 98, motivo `QUESTIONS_PENDING`): ci sono domande aperte e il compito è ancora quello
 * letto dall'aggiornamento che le fa. Chiedere di nuovo darebbe le stesse domande: si aspetta senza limite di tempo. Una
 * modifica del compito (versione nuova) può aver già risposto nei fatti e fa ripartire il battito, mentre le domande
 * restano segnalate. Una versione illeggibile nei dati salvati non ferma nulla.
 */
export function heartbeatWaitsForAnswers(open: { readTaskVersion: number | null; taskVersion: number } | null | undefined): boolean {
  return open != null && open.readTaskVersion === open.taskVersion;
}
