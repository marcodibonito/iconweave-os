'use server';

// Server Actions dello smistamento della posta del CMO: inoltrano all'API con il cookie del proprietario. Il compito è
// scritto qui; il candidato è quello della scheda (legato sul server con `bind`) e l'API controlla che sia dell'azienda
// della sessione e ancora in attesa. Si chiede soltanto di accodare: lo scrive il worker, chiamando il modello del CMO.
// Lo stato del candidato non cambia: accettarlo o scartarlo resta una decisione del proprietario.
import type { AgentReportResponse, MailTriageBatchResponse } from '@iconweave/contracts';
import { reportTask } from '../../lib/agent-report-labels';
import { apiSend } from '../../lib/api-data';
import { type FormState, success } from '../../lib/form-state';
import { batchResultText, MAIL_TASK } from '../../lib/mail-triage-labels';
import { refreshPages } from '../../lib/submit';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Smistamento di un solo candidato, dalla sua scheda. */
export async function requestMailTriage(candidateId: string): Promise<FormState> {
  if (!UUID.test(candidateId)) return { status: 'error', formError: 'Candidato non valido.', fieldErrors: {} };
  const result = await apiSend<AgentReportResponse>('/agent-reports', 'POST', { taskKey: MAIL_TASK, mailCandidateId: candidateId }, { fields: [] });
  // Anche un rifiuto (per esempio uno smistamento già in corso) ricarica la pagina: la verifica preventiva lo mostra.
  refreshPages();
  if (!result.ok) return result.state;
  return success(reportTask(MAIL_TASK).queued);
}

/** «Smista con il CMO»: un lotto dei candidati in attesa ancora da smistare, dal più recente, al più 20. */
export async function requestMailTriageBatch(): Promise<FormState> {
  const result = await apiSend<MailTriageBatchResponse>('/agent-reports/mail-triage/batch', 'POST', {}, { fields: [] });
  refreshPages();
  if (!result.ok) return result.state;
  return success(batchResultText(result.data));
}
