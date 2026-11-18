'use server';

// Server Action dei rapporti degli agenti: inoltra all'API con il cookie del proprietario. Il rapporto lo scrive il
// worker, chiamando il modello dalla porta d'ingresso dei modelli: qui si chiede soltanto di accodarlo.
import type { AgentReportResponse } from '@iconweave/contracts';
import { apiSend } from '../../lib/api-data';
import { SYSTEM_REPORT_TASK } from '../../lib/agent-report-labels';
import { type FormState, success } from '../../lib/form-state';
import { refreshPages } from '../../lib/submit';

/** Il compito non arriva dal browser: oggi c'è un solo rapporto, quello tecnico del CTO. */
export async function requestSystemReport(): Promise<FormState> {
  const result = await apiSend<AgentReportResponse>('/agent-reports', 'POST', { taskKey: SYSTEM_REPORT_TASK }, { fields: [] });
  // Anche un rifiuto (per esempio un rapporto già in corso) ricarica la pagina: la verifica preventiva lo mostra.
  refreshPages();
  if (!result.ok) return result.state;
  return success('Rapporto in coda: lo scrive il worker, chiamando il modello del CTO. Lo stato si aggiorna da sé; se il worker non è avviato, resta in coda.');
}
