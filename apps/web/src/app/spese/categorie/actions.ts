'use server';

// Server Action dell'aliquota presunta di una categoria delle spese (puntata 60): inoltra all'API con il cookie del
// proprietario. Nessuna regola qui. Un 409 (versione cambiata) o un 404 ricaricano la pagina con l'esito.
import type { CategoryVatRateResponse } from '@iconweave/contracts';
import { redirect } from 'next/navigation';
import type { FormState } from '../../../lib/form-state';
import { categoryVatRateSpec } from '../../../lib/management-accounts-forms';
import { refreshPages, segment, submitForm } from '../../../lib/submit';

const BACK = '/spese/categorie';

export async function saveCategoryVatRate(categoryId: string, form: FormData): Promise<FormState> {
  const result = await submitForm<CategoryVatRateResponse>(categoryVatRateSpec, form, `/expenses/categories/${segment(categoryId)}/vat-rate`, 'PUT');
  if (!result.ok) {
    if (result.status === 409 || result.status === 404) {
      refreshPages();
      redirect(`${BACK}?esito=aliquota-in-conflitto#categoria-${segment(categoryId)}`);
    }
    return result.state;
  }
  refreshPages();
  redirect(`${BACK}?esito=aliquota-salvata#categoria-${segment(categoryId)}`);
}
