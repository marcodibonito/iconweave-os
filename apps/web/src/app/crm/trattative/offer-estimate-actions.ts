'use server';

// Server Action della stima del CTO su una trattativa: inoltra all'API con il cookie del proprietario. Il compito è
// scritto qui; la trattativa è quella della scheda (legata sul server con `bind`) e l'API controlla che sia dell'azienda
// della sessione e ancora aperta. Si chiede soltanto di accodarla: la scrive il worker, chiamando il modello del CTO.
// Il costo e il margine non li scrive il modello: li calcola l'API dal costo giornaliero dichiarato.
import type { AgentReportResponse } from '@iconweave/contracts';
import { reportTask } from '../../../lib/agent-report-labels';
import { apiSend } from '../../../lib/api-data';
import { type FormState, success } from '../../../lib/form-state';
import { ESTIMATE_TASK } from '../../../lib/offer-estimate-labels';
import { refreshPages } from '../../../lib/submit';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function requestOfferEstimate(opportunityId: string): Promise<FormState> {
  if (!UUID.test(opportunityId)) return { status: 'error', formError: 'Trattativa non valida.', fieldErrors: {} };
  const result = await apiSend<AgentReportResponse>('/agent-reports', 'POST', { taskKey: ESTIMATE_TASK, opportunityId }, { fields: [] });
  // Anche un rifiuto (per esempio una stima già in corso) ricarica la pagina: la verifica preventiva lo mostra.
  refreshPages();
  if (!result.ok) return result.state;
  return success(reportTask(ESTIMATE_TASK).queued);
}
