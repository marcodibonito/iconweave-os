'use server';

// «Chiedi di nuovo» un rapporto interrotto (puntata 65): inoltra all'API con il cookie del proprietario, dopo il controllo
// con lo schema dei contratti. Accoda soltanto: il rapporto nuovo lo prepara il worker. Un rifiuto che dipende dallo
// stato di adesso (già ripreso, uno uguale in corso, non interrotto) ricarica la pagina di provenienza e lo dice in
// parole, senza ritentare.
import type { AgentReportResumeResponse } from '@iconweave/contracts';
import { redirect } from 'next/navigation';
import { reportHref } from '../../../lib/agent-report-labels';
import type { FormState } from '../../../lib/form-state';
import { INTERRUPTED_WORK_HREF, resumeConflictOutcome } from '../../../lib/interrupted-work-labels';
import { agentReportResumeSpec } from '../../../lib/interrupted-work-forms';
import { refreshPages, segment, submitForm } from '../../../lib/submit';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `from`: pagina a cui tornare con l'esito di un rifiuto (la scheda Ripresa o quella del rapporto). */
export async function resumeReport(reportId: string, from: 'ripresa' | 'rapporto', form: FormData): Promise<FormState> {
  // La Server Action si può chiamare anche fuori dall'interfaccia: l'identificativo deve avere la forma giusta.
  if (!UUID.test(reportId)) return { status: 'error', formError: 'Rapporto non riconosciuto.', fieldErrors: {} };
  const result = await submitForm<AgentReportResumeResponse>(agentReportResumeSpec, form, `/agent-reports/${segment(reportId)}/resume`, 'POST');
  if (!result.ok) {
    const outcome = resumeConflictOutcome(result.code);
    if (outcome === null) return result.state;
    refreshPages();
    redirect(`${from === 'ripresa' ? INTERRUPTED_WORK_HREF : reportHref(reportId)}?esito=${outcome}`);
  }
  refreshPages();
  redirect(`${reportHref(result.data.reportId)}?esito=ripreso`);
}
