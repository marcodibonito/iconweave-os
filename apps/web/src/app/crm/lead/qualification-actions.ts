'use server';

// Server Action della qualificazione di un lead del CMO: inoltra all'API con il cookie del proprietario. Il compito è
// scritto qui; il lead è quello della scheda (legato sul server con `bind`) e l'API controlla che sia dell'azienda della
// sessione. Si chiede soltanto di accodarla: la scrive il worker, chiamando il modello del CMO. Lo stato del lead non
// cambia.
import type { AgentReportResponse } from '@iconweave/contracts';
import { apiSend } from '../../../lib/api-data';
import { reportTask } from '../../../lib/agent-report-labels';
import { type FormState, success } from '../../../lib/form-state';
import { LEAD_TASK } from '../../../lib/lead-qualification-labels';
import { refreshPages } from '../../../lib/submit';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function requestLeadQualification(leadId: string): Promise<FormState> {
  if (!UUID.test(leadId)) return { status: 'error', formError: 'Lead non valido.', fieldErrors: {} };
  const result = await apiSend<AgentReportResponse>('/agent-reports', 'POST', { taskKey: LEAD_TASK, leadId }, { fields: [] });
  // Anche un rifiuto (per esempio una qualificazione già in corso) ricarica la pagina: la verifica preventiva lo mostra.
  refreshPages();
  if (!result.ok) return result.state;
  return success(reportTask(LEAD_TASK).queued);
}
