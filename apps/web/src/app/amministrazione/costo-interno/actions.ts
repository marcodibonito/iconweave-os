'use server';

// Server Action del costo giornaliero interno: controlla il modulo con lo schema dei contratti e inoltra all'API con il
// cookie del proprietario (`PUT /finance/internal-cost`, compare-and-set su `expectedVersion`). Un conflitto di versione
// ricarica la pagina e lo dice in parole, senza ritentare; gli altri errori tornano accanto al campo.
import { INTERNAL_COST_VERSION_CONFLICT, type InternalCostResponse } from '@iconweave/contracts';
import { redirect } from 'next/navigation';
import { apiSend } from '../../../lib/api-data';
import { prepare } from '../../../lib/crm-forms';
import type { FormState } from '../../../lib/form-state';
import { internalCostSpec } from '../../../lib/internal-cost-forms';
import { INTERNAL_COST_HREF } from '../../../lib/margin-labels';
import { refreshPages } from '../../../lib/submit';

export async function saveInternalCost(form: FormData): Promise<FormState> {
  const prepared = prepare(internalCostSpec, form);
  if (!prepared.ok) return prepared.state;
  const result = await apiSend<InternalCostResponse>('/finance/internal-cost', 'PUT', prepared.input, { fields: internalCostSpec.fields });
  if (!result.ok) {
    if (result.code !== INTERNAL_COST_VERSION_CONFLICT) return result.state;
    refreshPages();
    redirect(`${INTERNAL_COST_HREF}?esito=costo-in-conflitto`);
  }
  refreshPages();
  redirect(`${INTERNAL_COST_HREF}?esito=costo-salvato`);
}
