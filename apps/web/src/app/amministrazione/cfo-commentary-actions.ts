'use server';

// Server Action del commento del CFO ai numeri del cruscotto: inoltra all'API con il cookie del proprietario. Il compito è
// scritto qui; l'anno è quello del cruscotto aperto (legato sul server con `bind`) e l'API lo ricontrolla (2000–2099).
// Si chiede soltanto di accodarlo: lo scrive il worker, chiamando il modello del CFO. Il commento non cambia nulla.
import type { AgentReportResponse } from '@iconweave/contracts';
import { CFO_COMMENTARY_MAX_YEAR, CFO_COMMENTARY_MIN_YEAR } from '@iconweave/contracts';
import { reportTask } from '../../lib/agent-report-labels';
import { apiSend } from '../../lib/api-data';
import { COMMENTARY_TASK } from '../../lib/cfo-commentary-labels';
import { type FormState, success } from '../../lib/form-state';
import { refreshPages } from '../../lib/submit';

export async function requestCfoCommentary(year: number): Promise<FormState> {
  if (!Number.isInteger(year) || year < CFO_COMMENTARY_MIN_YEAR || year > CFO_COMMENTARY_MAX_YEAR) {
    return { status: 'error', formError: 'Anno non valido.', fieldErrors: {} };
  }
  const result = await apiSend<AgentReportResponse>('/agent-reports', 'POST', { taskKey: COMMENTARY_TASK, year }, { fields: [] });
  // Anche un rifiuto (un commento già in corso, il tetto di spesa) ricarica la pagina: la verifica preventiva lo mostra.
  refreshPages();
  if (!result.ok) return result.state;
  return success(reportTask(COMMENTARY_TASK).queued);
}
