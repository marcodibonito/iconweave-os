'use server';

// Server Action della valutazione del CEO sull'offerta di una trattativa: inoltra all'API con il cookie del proprietario.
// Il compito è scritto qui; la trattativa è quella della scheda (legata sul server con `bind`) e l'API controlla che sia
// dell'azienda della sessione, ancora aperta e con il margine dell'ultima versione calcolato. Si chiede soltanto di
// accodarla: la scrive il worker, chiamando il modello del CEO. La valutazione non cambia l'offerta né la trattativa e
// non approva nulla.
import type { AgentReportResponse } from '@iconweave/contracts';
import { reportTask } from '../../../lib/agent-report-labels';
import { apiSend } from '../../../lib/api-data';
import { type FormState, success } from '../../../lib/form-state';
import { ASSESSMENT_TASK } from '../../../lib/offer-assessment-labels';
import { refreshPages } from '../../../lib/submit';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function requestOfferAssessment(opportunityId: string): Promise<FormState> {
  if (!UUID.test(opportunityId)) return { status: 'error', formError: 'Trattativa non valida.', fieldErrors: {} };
  const result = await apiSend<AgentReportResponse>('/agent-reports', 'POST', { taskKey: ASSESSMENT_TASK, opportunityId }, { fields: [] });
  // Anche un rifiuto (una valutazione già in corso, il margine non calcolato) ricarica la pagina: la verifica preventiva lo mostra.
  refreshPages();
  if (!result.ok) return result.state;
  return success(reportTask(ASSESSMENT_TASK).queued);
}
