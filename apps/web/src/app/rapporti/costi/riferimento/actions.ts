'use server';

// Server Action del riferimento manuale di un compito: il compito arriva legato dalla pagina e si ricontrolla qui; il
// modulo passa dallo schema dei contratti e va all'API con il cookie (`PUT /agent-reports/manual-baselines/{compito}`,
// compare-and-set su `expectedVersion`). Un conflitto di versione ricarica la pagina e lo dice; gli altri errori tornano
// accanto al campo.
import { isAgentReportTaskKey, MANUAL_BASELINE_VERSION_CONFLICT, type ManualBaselineState } from '@iconweave/contracts';
import { redirect } from 'next/navigation';
import { MANUAL_BASELINE_FIELDS, manualBaselineSpec } from '../../../../lib/agent-cost-forms';
import { MANUAL_BASELINE_HREF } from '../../../../lib/agent-cost-labels';
import { apiSend } from '../../../../lib/api-data';
import { prepare } from '../../../../lib/crm-forms';
import { type FormState, formError } from '../../../../lib/form-state';
import { refreshPages } from '../../../../lib/submit';

export async function saveManualBaseline(taskKey: string, form: FormData): Promise<FormState> {
  if (!isAgentReportTaskKey(taskKey)) return formError('Compito non riconosciuto: ricarica la pagina.');
  const prepared = prepare(manualBaselineSpec, form);
  if (!prepared.ok) return prepared.state;
  const result = await apiSend<ManualBaselineState>(`/agent-reports/manual-baselines/${encodeURIComponent(taskKey)}`, 'PUT', prepared.input, {
    fields: MANUAL_BASELINE_FIELDS,
  });
  const anchor = `#riferimento-${taskKey.replace('.', '-')}`;
  const back = `${MANUAL_BASELINE_HREF}?compito=${encodeURIComponent(taskKey)}`;
  if (!result.ok) {
    if (result.code !== MANUAL_BASELINE_VERSION_CONFLICT) return result.state;
    refreshPages();
    redirect(`${back}&esito=riferimento-in-conflitto${anchor}`);
  }
  refreshPages();
  redirect(`${back}&esito=riferimento-salvato${anchor}`);
}
