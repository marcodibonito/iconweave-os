'use server';

// Server Action dei rapporti degli agenti: inoltra all'API con il cookie del proprietario. Il rapporto lo scrive il
// worker, chiamando il modello dalla porta d'ingresso dei modelli: qui si chiede soltanto di accodarlo.
import type { AgentReportResponse, AgentReportTaskKey } from '@iconweave/contracts';
import { apiSend } from '../../lib/api-data';
import { BRIEFING_TASK, reportTask, SYSTEM_REPORT_TASK } from '../../lib/agent-report-labels';
import { type FormState, success } from '../../lib/form-state';
import { refreshPages } from '../../lib/submit';

/** Il compito non arriva dal browser: ogni compito ha la sua azione, con il compito scritto qui. */
async function requestReport(taskKey: AgentReportTaskKey): Promise<FormState> {
  const result = await apiSend<AgentReportResponse>('/agent-reports', 'POST', { taskKey }, { fields: [] });
  // Anche un rifiuto (per esempio un rapporto già in corso) ricarica la pagina: la verifica preventiva lo mostra.
  refreshPages();
  if (!result.ok) return result.state;
  return success(reportTask(taskKey).queued);
}

/** Briefing del mattino del CEO, chiesto a mano. */
export async function requestBriefing(): Promise<FormState> {
  return requestReport(BRIEFING_TASK);
}

/** Rapporto tecnico del CTO. */
export async function requestSystemReport(): Promise<FormState> {
  return requestReport(SYSTEM_REPORT_TASK);
}
