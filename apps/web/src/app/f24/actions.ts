'use server';

// Server Actions degli F24: inoltrano all'API con il cookie del proprietario.
// Il sistema non paga e non calcola: registra l'importo comunicato dal commercialista e il pagamento già eseguito.
import type { TaxPaymentResponse } from '@iconweave/contracts';
import { redirect } from 'next/navigation';
import { taxPaymentCreateSpec, taxPaymentDraftUpdateSpec, taxPaymentPaySpec, taxPaymentUpdateSpec } from '../../lib/accounting-forms';
import { apiSend } from '../../lib/api-data';
import { type FormState, success } from '../../lib/form-state';
import { refreshPages, segment, submitForm } from '../../lib/submit';

export async function createTaxPayment(form: FormData): Promise<FormState> {
  const result = await submitForm<TaxPaymentResponse>(taxPaymentCreateSpec, form, '/tax-payments', 'POST');
  if (!result.ok) return result.state;
  refreshPages();
  redirect(`/f24/${segment(result.data.id)}?esito=creato`);
}

/**
 * Modifica; per una bozza importo e scadenza vuoti restano da compilare (non si inviano). L'API resta l'autorità:
 * sulla conferma li richiede comunque.
 */
export async function updateTaxPayment(id: string, draft: boolean, form: FormData): Promise<FormState> {
  const spec = draft ? taxPaymentDraftUpdateSpec : taxPaymentUpdateSpec;
  const result = await submitForm<TaxPaymentResponse>(spec, form, `/tax-payments/${segment(id)}`, 'PATCH');
  if (!result.ok) return result.state;
  refreshPages();
  redirect(`/f24/${segment(id)}?esito=salvato`);
}

/** Pagamento già eseguito dal proprietario: data e quietanza. La scadenza si chiude nella stessa operazione. */
export async function payTaxPayment(id: string, form: FormData): Promise<FormState> {
  const result = await submitForm<TaxPaymentResponse>(taxPaymentPaySpec, form, `/tax-payments/${segment(id)}/pay`, 'POST');
  if (!result.ok) return result.state;
  refreshPages();
  redirect(`/f24/${segment(id)}?esito=pagato`);
}

export async function cancelTaxPayment(id: string): Promise<FormState> {
  const result = await apiSend<TaxPaymentResponse>(`/tax-payments/${segment(id)}/cancel`, 'POST', {}, { fields: [] });
  if (!result.ok) return result.state;
  refreshPages();
  return success('F24 annullato.');
}

/**
 * Conferma di una bozza (arrivata per email): diventa da pagare ed entra nello scadenzario. Se mancano importo o
 * scadenza l'API risponde 422 con il campo: l'errore compare accanto al dato nella finestra di conferma.
 */
export async function confirmTaxPayment(id: string): Promise<FormState> {
  const result = await apiSend<TaxPaymentResponse>(`/tax-payments/${segment(id)}/confirm`, 'POST', {}, { fields: ['amount', 'dueOn'] });
  if (!result.ok) return result.state;
  refreshPages();
  return success('Bozza confermata: l\'F24 è da pagare.');
}
