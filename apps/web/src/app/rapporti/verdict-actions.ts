'use server';

// Server Action del giudizio del proprietario su un rapporto completato: controlla il modulo con lo schema dei contratti
// e inoltra all'API con il cookie (`PUT /agent-reports/{id}/verdict`, compare-and-set su `expectedVersion`). Un conflitto
// di versione ricarica la scheda e lo dice in parole, senza ritentare; gli altri errori tornano accanto al campo.
import { AGENT_REPORT_VERDICT_VERSION_CONFLICT, type AgentReportResponse } from '@iconweave/contracts';
import { redirect } from 'next/navigation';
import { reportHref } from '../../lib/agent-report-labels';
import { VERDICT_FIELDS, verdictSpec } from '../../lib/agent-cost-forms';
import { apiSend } from '../../lib/api-data';
import { prepare } from '../../lib/crm-forms';
import type { FormState } from '../../lib/form-state';
import { refreshPages, segment } from '../../lib/submit';

export async function saveReportVerdict(reportId: string, form: FormData): Promise<FormState> {
  const prepared = prepare(verdictSpec, form);
  if (!prepared.ok) return prepared.state;
  const result = await apiSend<AgentReportResponse>(`/agent-reports/${segment(reportId)}/verdict`, 'PUT', prepared.input, { fields: VERDICT_FIELDS });
  if (!result.ok) {
    if (result.code !== AGENT_REPORT_VERDICT_VERSION_CONFLICT) return result.state;
    refreshPages();
    redirect(`${reportHref(reportId)}?esito=giudizio-in-conflitto#giudizio`);
  }
  refreshPages();
  redirect(`${reportHref(reportId)}?esito=giudizio-salvato#giudizio`);
}
