// Errori di fila degli aggiornamenti di un compito (puntata 96) in parole: quanti, l'ultimo motivo e che cosa fa adesso il
// battito. Solo dai dati dell'API; il motivo usa le stesse parole degli esiti dei rapporti. Sta in un file suo perché
// `agent-report-labels.ts` importa già `agent-task-labels.ts`.
import { type AgentTaskAgentKey, type AgentTaskUpdateFailures, HEARTBEAT_FAILURES_READ_MAX } from '@iconweave/contracts';
import { outcomeExplanation, reportHref } from './agent-report-labels';

export interface UpdateFailuresText {
  /** «3 aggiornamenti di fila non riusciti». */
  count: string;
  /** «Tempo scaduto: il modello non ha risposto…». */
  reason: string;
  reportHref: string;
}

export function updateFailuresText(failures: AgentTaskUpdateFailures, agentKey: AgentTaskAgentKey): UpdateFailuresText {
  const { count } = failures;
  const explanation = outcomeExplanation(failures.lastOutcomeCode, null, `${agentKey}.task_update`);
  return {
    count:
      count === 1
        ? 'L’ultimo aggiornamento non è riuscito'
        : `${count >= HEARTBEAT_FAILURES_READ_MAX ? `Almeno ${HEARTBEAT_FAILURES_READ_MAX}` : count} aggiornamenti di fila non riusciti`,
    reason: explanation ? `${explanation.title}: ${explanation.text}` : 'Motivo non registrato.',
    reportHref: reportHref(failures.lastReportId),
  };
}

/** Che cosa fa il battito con questi errori, quando non è ancora fermo. */
export const failuresWaitText = (count: number): string =>
  count === 1
    ? 'Il battito riprova al giro previsto; dopo un secondo errore aspetta di più, dopo il terzo si ferma.'
    : 'Il battito aspetta più del solito prima di riprovare; con un altro errore si ferma e aspetta te.';
