'use server';

// Server Actions degli abbonamenti: inoltrano all'API con il cookie del proprietario.
// Rinnovare, sospendere e disdire sono decisioni del proprietario prese fuori dal sistema: qui si registrano.
import type { SubscriptionResponse } from '@iconweave/contracts';
import { redirect } from 'next/navigation';
import {
  subscriptionCancelSpec,
  subscriptionCreateSpec,
  subscriptionRenewSpec,
  subscriptionUpdateSpec,
} from '../../lib/accounting-forms';
import { apiSend } from '../../lib/api-data';
import { formatDate } from '../../lib/format';
import { type FormState, success } from '../../lib/form-state';
import { refreshPages, segment, submitForm } from '../../lib/submit';

/** Campo dell'API ⇒ campo del modulo: per un venduto cliente e contratto stanno nella stessa scelta. */
const createField = (field: string): string => (field === 'clientId' ? 'contractId' : field);

export async function createSubscription(form: FormData): Promise<FormState> {
  const result = await submitForm<SubscriptionResponse>(subscriptionCreateSpec, form, '/subscriptions', 'POST', createField);
  if (!result.ok) return result.state;
  refreshPages();
  redirect(`/abbonamenti/${segment(result.data.id)}?esito=creato`);
}

export async function updateSubscription(id: string, form: FormData): Promise<FormState> {
  const result = await submitForm<SubscriptionResponse>(subscriptionUpdateSpec, form, `/subscriptions/${segment(id)}`, 'PATCH');
  if (!result.ok) return result.state;
  refreshPages();
  redirect(`/abbonamenti/${segment(id)}?esito=salvato`);
}

/** Rinnovo registrato: la scheda riaperta mostra il prossimo rinnovo calcolato dall'API. */
export async function renewSubscription(id: string, form: FormData): Promise<FormState> {
  const result = await submitForm<SubscriptionResponse>(subscriptionRenewSpec, form, `/subscriptions/${segment(id)}/renew`, 'POST');
  if (!result.ok) return result.state;
  refreshPages();
  redirect(`/abbonamenti/${segment(id)}?esito=rinnovato`);
}

export async function suspendSubscription(id: string): Promise<FormState> {
  const result = await apiSend<SubscriptionResponse>(`/subscriptions/${segment(id)}/suspend`, 'POST', {}, { fields: [] });
  if (!result.ok) return result.state;
  refreshPages();
  return success('Sospensione registrata.');
}

export async function resumeSubscription(id: string): Promise<FormState> {
  const result = await apiSend<SubscriptionResponse>(`/subscriptions/${segment(id)}/resume`, 'POST', {}, { fields: [] });
  if (!result.ok) return result.state;
  refreshPages();
  return success('Ripresa registrata.');
}

export async function cancelSubscription(id: string, form: FormData): Promise<FormState> {
  const result = await submitForm<SubscriptionResponse>(subscriptionCancelSpec, form, `/subscriptions/${segment(id)}/cancel`, 'POST');
  if (!result.ok) return result.state;
  refreshPages();
  return success(`Disdetta registrata dal ${formatDate(result.data.cancelledOn, 'long')}.`);
}
