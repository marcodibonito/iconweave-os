'use server';

// Server Action del verbale di un gate: controlla il modulo con lo schema dei contratti e inoltra all'API con il cookie
// del proprietario (`POST /gates/{gate}/decisions`, compare-and-set su `expectedVersion`). Un conflitto di versione
// ricarica la pagina del gate e lo dice in parole, senza ritentare; gli altri errori tornano accanto al campo (le
// evidenze attestate accanto alla casella del loro codice). Dopo la firma apre il verbale.
import type { GateDecisionDetailResponse } from '@iconweave/contracts';
import { redirect } from 'next/navigation';
import { apiSend } from '../../../lib/api-data';
import { prepare } from '../../../lib/crm-forms';
import type { FormState } from '../../../lib/form-state';
import { gateDecisionSpec, gateFieldName } from '../../../lib/gate-forms';
import { gateDecisionHref, gateHref, readGateParam } from '../../../lib/gate-labels';
import { refreshPages } from '../../../lib/submit';

export async function saveGateDecision(gateParam: string, form: FormData): Promise<FormState> {
  const gate = readGateParam(gateParam);
  if (gate === null) return { status: 'error', formError: 'Gate sconosciuto.', fieldErrors: {} };
  const prepared = prepare(gateDecisionSpec, form);
  if (!prepared.ok) return prepared.state;
  const attested = prepared.input.attested ?? [];
  const result = await apiSend<GateDecisionDetailResponse>(`/gates/${gate}/decisions`, 'POST', prepared.input, {
    fields: gateDecisionSpec.fields,
    mapField: (field) => gateFieldName(field, attested),
  });
  if (!result.ok) {
    if (result.code !== 'GATE_DECISION_VERSION_CONFLICT') return result.state;
    refreshPages();
    redirect(`${gateHref(gate)}?esito=verbale-in-conflitto`);
  }
  refreshPages();
  redirect(`${gateDecisionHref(gate, result.data.id)}?esito=verbale-firmato`);
}
