'use server';

// Server Action della bozza d'offerta del CMO: inoltra all'API con il cookie del proprietario. Il compito è scritto qui;
// la trattativa è quella della scheda (legata sul server con `bind`) e l'API controlla che sia dell'azienda della
// sessione e ancora aperta. Si chiede soltanto di accodarla: la scrive il worker, chiamando il modello del CMO. Nessuna
// versione nasce da sola e lo stato della trattativa non cambia.
import type { AgentReportResponse } from '@iconweave/contracts';
import { reportTask } from '../../../lib/agent-report-labels';
import { apiSend } from '../../../lib/api-data';
import { type FormState, success } from '../../../lib/form-state';
import { OFFER_TASK } from '../../../lib/offer-draft-labels';
import { refreshPages } from '../../../lib/submit';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function requestOfferDraft(opportunityId: string): Promise<FormState> {
  if (!UUID.test(opportunityId)) return { status: 'error', formError: 'Trattativa non valida.', fieldErrors: {} };
  const result = await apiSend<AgentReportResponse>('/agent-reports', 'POST', { taskKey: OFFER_TASK, opportunityId }, { fields: [] });
  // Anche un rifiuto (per esempio una bozza già in corso) ricarica la pagina: la verifica preventiva lo mostra.
  refreshPages();
  if (!result.ok) return result.state;
  return success(reportTask(OFFER_TASK).queued);
}
