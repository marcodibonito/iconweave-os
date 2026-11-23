'use server';

// Server Action dei pareri sull'iniziativa (CMO, CTO, CFO) e della raccomandazione del CEO: inoltra all'API con il cookie
// del proprietario. Il compito è uno dei quattro ammessi (controllato qui e di nuovo dall'API); l'iniziativa è quella della
// scheda (legata sul server con `bind`) e l'API controlla che sia dell'azienda della sessione e non conclusa, respinta o
// annullata. Si chiede soltanto di accodarlo: lo scrive il worker, chiamando il modello dell'agente. Nessun parere cambia
// l'iniziativa, scrive nel diario o decide qualcosa.
import { type AgentReportResponse, isInitiativeOpinionTaskKey } from '@iconweave/contracts';
import { reportTask } from '../../lib/agent-report-labels';
import { apiSend } from '../../lib/api-data';
import { type FormState, success } from '../../lib/form-state';
import { refreshPages } from '../../lib/submit';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function requestInitiativeOpinion(taskKey: string, initiativeId: string): Promise<FormState> {
  if (!isInitiativeOpinionTaskKey(taskKey)) return { status: 'error', formError: 'Parere non valido.', fieldErrors: {} };
  if (!UUID.test(initiativeId)) return { status: 'error', formError: 'Iniziativa non valida.', fieldErrors: {} };
  const result = await apiSend<AgentReportResponse>('/agent-reports', 'POST', { taskKey, initiativeId }, { fields: [] });
  // Anche un rifiuto (un parere già in corso, l'iniziativa chiusa nel frattempo) ricarica la pagina: la verifica preventiva lo mostra.
  refreshPages();
  if (!result.ok) return result.state;
  return success(reportTask(taskKey).queued);
}
