'use server';

// Server Actions delle provvigioni: inoltrano all'API con il cookie del proprietario, dopo il controllo con gli schemi
// di @iconweave/contracts. Calcoli, residui e controlli li fa l'API. Il sistema non paga nessuno: pagare un agente è
// L3 e lo fa il proprietario fuori dal sistema; qui si registra il pagamento già fatto, con la prova.
import type {
  CommissionAgreementDetailResponse,
  CommissionDetailResponse,
  CommissionPaymentResponse,
  CommissionRecalcResponse,
  CommissionReviewDetailResponse,
} from '@iconweave/contracts';
import { redirect } from 'next/navigation';
import { apiSend } from '../../lib/api-data';
import {
  agreementCreateSpec,
  agreementEndSpec,
  agreementUpdateSpec,
  agreementValidToSpec,
  paymentCreateSpec,
  paymentField,
  reviewCloseSpec,
} from '../../lib/commission-forms';
import { formatDate } from '../../lib/format';
import { type FormState, success } from '../../lib/form-state';
import { refreshPages, segment, submitForm } from '../../lib/submit';

export type RecalcResult = { ok: true; data: CommissionRecalcResponse } | { ok: false; message: string };

/** Ricalcolo del maturato dai fatti (accordi, fatture, rate, contratti): l'esito è quello restituito dall'API. */
export async function recalculateCommissions(): Promise<RecalcResult> {
  const result = await apiSend<CommissionRecalcResponse>('/commissions/recalculate', 'POST', {}, { fields: [] });
  if (!result.ok) return { ok: false, message: result.state.formError ?? 'Ricalcolo non riuscito.' };
  refreshPages();
  return { ok: true, data: result.data };
}

/** Solo il maturato sul valore del contratto: le altre righe diventano liquidabili da sole. */
export async function declarePayable(id: string): Promise<FormState> {
  const result = await apiSend<CommissionDetailResponse>(`/commissions/${segment(id)}/payable`, 'POST', {}, { fields: [] });
  if (!result.ok) return result.state;
  refreshPages();
  return success('Riga dichiarata liquidabile: ora si può coprire con un pagamento registrato.');
}

export async function createAgreement(form: FormData): Promise<FormState> {
  const result = await submitForm<CommissionAgreementDetailResponse>(agreementCreateSpec, form, '/commission-agreements', 'POST');
  if (!result.ok) return result.state;
  refreshPages();
  redirect(`/provvigioni/accordi/${segment(result.data.id)}?esito=creato`);
}

/** Modifica completa: solo prima della prima riga di maturato (dopo, l'API risponde 409). */
export async function updateAgreement(id: string, form: FormData): Promise<FormState> {
  const result = await submitForm<CommissionAgreementDetailResponse>(agreementUpdateSpec, form, `/commission-agreements/${segment(id)}`, 'PATCH');
  if (!result.ok) return result.state;
  refreshPages();
  redirect(`/provvigioni/accordi/${segment(id)}?esito=salvato`);
}

/** Dopo la prima riga di maturato si cambia solo la fine della validità. */
export async function updateAgreementValidTo(id: string, form: FormData): Promise<FormState> {
  const result = await submitForm<CommissionAgreementDetailResponse>(agreementValidToSpec, form, `/commission-agreements/${segment(id)}`, 'PATCH');
  if (!result.ok) return result.state;
  refreshPages();
  redirect(`/provvigioni/accordi/${segment(id)}?esito=salvato`);
}

export async function endAgreement(id: string, form: FormData): Promise<FormState> {
  const result = await submitForm<CommissionAgreementDetailResponse>(agreementEndSpec, form, `/commission-agreements/${segment(id)}/end`, 'POST');
  if (!result.ok) return result.state;
  refreshPages();
  return success(`Accordo chiuso: valido fino al ${formatDate(result.data.validTo, 'long')}. Non matura più nulla dopo questa data.`);
}

export async function closeReview(id: string, form: FormData): Promise<FormState> {
  const result = await submitForm<CommissionReviewDetailResponse>(reviewCloseSpec, form, `/commission-reviews/${segment(id)}/close`, 'POST');
  if (!result.ok) return result.state;
  refreshPages();
  redirect(`/provvigioni/esami/${segment(id)}?esito=${result.data.status === 'reversed' ? 'stornato' : 'senza-effetto'}`);
}

/** Registra un pagamento già eseguito dal proprietario: non paga nessuno. */
export async function createPayment(form: FormData): Promise<FormState> {
  const result = await submitForm<CommissionPaymentResponse>(paymentCreateSpec, form, '/commission-payments', 'POST', paymentField);
  if (!result.ok) return result.state;
  refreshPages();
  redirect(`/provvigioni/pagamenti/${segment(result.data.id)}?esito=registrato`);
}
