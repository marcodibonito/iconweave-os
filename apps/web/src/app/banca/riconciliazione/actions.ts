'use server';

// Server Actions della riconciliazione (puntata 57): conferma di una proposta o di una scelta a mano, scarto,
// annullamento, inoltrati all'API con il cookie del proprietario. Nessuna regola qui: verso, valuta e residui li
// controlla l'API. Un 409 o un 404 ricaricano la pagina con l'esito; un 422 con i motivi li dice nel modulo.
import type { PaymentMatchDiscardResponse, PaymentMatchResponse } from '@iconweave/contracts';
import { redirect } from 'next/navigation';
import type { FormState } from '../../../lib/form-state';
import { chosenRates, paymentMatchCancelSpec, paymentMatchConfirmSpec, paymentMatchDiscardSpec, paymentMatchFieldName } from '../../../lib/payment-match-forms';
import { matchConflictEsito, matchInvalidText } from '../../../lib/payment-match-labels';
import { refreshPages, segment, submitForm } from '../../../lib/submit';

const BASE = '/banca/riconciliazione';

type Failure = { ok: false; state: FormState; status?: number; code?: string; body?: unknown };

const withEsito = (back: string, esito: string) => `${back}${back.includes('?') ? '&' : '?'}esito=${esito}`;

/** Errore dell'API: 409 o 404 ⇒ pagina ricaricata con l'esito; 422 con i motivi ⇒ i motivi in parole nel modulo. */
function failed(failure: Failure, back: string): FormState {
  const esito = matchConflictEsito(failure.status ?? 0, failure.code);
  if (esito) {
    refreshPages();
    redirect(withEsito(back, esito));
  }
  const reasons = failure.code === 'PAYMENT_MATCH_INVALID' ? matchInvalidText(failure.body) : null;
  return reasons ? { ...failure.state, status: 'error', formError: reasons } : failure.state;
}

async function confirm(form: FormData, back: string): Promise<FormState> {
  const rates = chosenRates(form);
  const result = await submitForm<PaymentMatchResponse>(paymentMatchConfirmSpec, form, '/payment-matches', 'POST', (field) => paymentMatchFieldName(field, rates));
  if (!result.ok) return failed(result, back);
  refreshPages();
  redirect(withEsito(back, 'abbinato'));
}

/** Conferma di una proposta dalla pagina della riconciliazione. */
export async function confirmPaymentMatch(form: FormData): Promise<FormState> {
  return confirm(form, BASE);
}

/** Abbinamento scelto a mano dalla scheda del movimento. */
export async function confirmManualPaymentMatch(transactionId: string, form: FormData): Promise<FormState> {
  return confirm(form, `/banca/movimenti/${segment(transactionId)}`);
}

export async function discardPaymentMatch(form: FormData): Promise<FormState> {
  const result = await submitForm<PaymentMatchDiscardResponse>(paymentMatchDiscardSpec, form, '/payment-matches/discard', 'POST');
  if (!result.ok) return failed(result, BASE);
  refreshPages();
  redirect(withEsito(BASE, 'scartato'));
}

/** Annulla un abbinamento confermato con il motivo; torna all'elenco degli abbinamenti. */
export async function cancelPaymentMatch(id: string, form: FormData): Promise<FormState> {
  const back = `${BASE}/abbinamenti`;
  const result = await submitForm<PaymentMatchResponse>(paymentMatchCancelSpec, form, `/payment-matches/${segment(id)}/cancel`, 'POST');
  if (!result.ok) return failed(result, back);
  refreshPages();
  redirect(withEsito(back, 'annullato'));
}
