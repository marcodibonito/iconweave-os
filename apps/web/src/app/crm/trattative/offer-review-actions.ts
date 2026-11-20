'use server';

// Server Action del parere del CFO sull'offerta di una trattativa: inoltra all'API con il cookie del proprietario. Il
// compito è scritto qui; la trattativa è quella della scheda (legata sul server con `bind`) e l'API controlla che sia
// dell'azienda della sessione, ancora aperta e con il margine dell'ultima versione calcolato. Si chiede soltanto di
// accodarlo: lo scrive il worker, chiamando il modello del CFO. Il parere non cambia l'offerta né la trattativa.
import type { AgentReportResponse } from '@iconweave/contracts';
import { reportTask } from '../../../lib/agent-report-labels';
import { apiSend } from '../../../lib/api-data';
import { type FormState, success } from '../../../lib/form-state';
import { REVIEW_TASK } from '../../../lib/offer-review-labels';
import { refreshPages } from '../../../lib/submit';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function requestOfferReview(opportunityId: string): Promise<FormState> {
  if (!UUID.test(opportunityId)) return { status: 'error', formError: 'Trattativa non valida.', fieldErrors: {} };
  const result = await apiSend<AgentReportResponse>('/agent-reports', 'POST', { taskKey: REVIEW_TASK, opportunityId }, { fields: [] });
  // Anche un rifiuto (un parere già in corso, il margine non calcolato) ricarica la pagina: la verifica preventiva lo mostra.
  refreshPages();
  if (!result.ok) return result.state;
  return success(reportTask(REVIEW_TASK).queued);
}
