'use server';

// Server Action del dossier dell'iniziativa (agente R&D): inoltra all'API con il cookie del proprietario. Il compito è
// scritto qui; l'iniziativa è quella della scheda (legata sul server con `bind`) e l'API controlla che sia dell'azienda
// della sessione e non conclusa, respinta o annullata. Si chiede soltanto di accodarlo: lo scrive il worker, chiamando il
// modello dell'R&D. Il dossier non cambia l'iniziativa, non scrive nel diario e non decide nulla.
import type { AgentReportResponse } from '@iconweave/contracts';
import { reportTask } from '../../lib/agent-report-labels';
import { apiSend } from '../../lib/api-data';
import { type FormState, success } from '../../lib/form-state';
import { INITIATIVE_DOSSIER_TASK } from '../../lib/initiative-dossier-labels';
import { refreshPages } from '../../lib/submit';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function requestInitiativeDossier(initiativeId: string): Promise<FormState> {
  if (!UUID.test(initiativeId)) return { status: 'error', formError: 'Iniziativa non valida.', fieldErrors: {} };
  const result = await apiSend<AgentReportResponse>('/agent-reports', 'POST', { taskKey: INITIATIVE_DOSSIER_TASK, initiativeId }, { fields: [] });
  // Anche un rifiuto (un dossier già in corso, l'iniziativa chiusa nel frattempo) ricarica la pagina: la verifica preventiva lo mostra.
  refreshPages();
  if (!result.ok) return result.state;
  return success(reportTask(INITIATIVE_DOSSIER_TASK).queued);
}
