'use server';

// Server Actions del listino dei servizi: inoltrano all'API con il cookie del proprietario, dopo il controllo con gli
// schemi dei contratti. Le voci non si cancellano: si disattivano.
import type { ServiceCatalogItemResponse } from '@iconweave/contracts';
import { redirect } from 'next/navigation';
import { apiSend } from '../../../lib/api-data';
import { type FormState, formError, success } from '../../../lib/form-state';
import { serviceItemCreateSpec, serviceItemUpdateSpec } from '../../../lib/service-catalog-forms';
import { refreshPages, segment, submitForm } from '../../../lib/submit';

export async function createServiceItem(form: FormData): Promise<FormState> {
  const result = await submitForm<ServiceCatalogItemResponse>(serviceItemCreateSpec, form, '/service-catalog', 'POST');
  if (!result.ok) return result.state;
  refreshPages();
  redirect(`/crm/listino/${segment(result.data.id)}?esito=creato`);
}

export async function updateServiceItem(id: string, form: FormData): Promise<FormState> {
  const result = await submitForm<ServiceCatalogItemResponse>(serviceItemUpdateSpec, form, `/service-catalog/${segment(id)}`, 'PATCH');
  if (!result.ok) return result.state;
  refreshPages();
  return success('Modifiche salvate.');
}

/** Disattivazione o riattivazione: lo stato arriva legato al pulsante, non dal modulo. */
export async function setServiceItemActive(id: string, active: boolean): Promise<FormState> {
  if (typeof active !== 'boolean') return formError('Stato non valido.');
  const result = await apiSend<ServiceCatalogItemResponse>(`/service-catalog/${segment(id)}`, 'PATCH', { active }, { fields: [] });
  if (!result.ok) return result.state;
  refreshPages();
  return success(active ? 'Voce riattivata.' : 'Voce disattivata.');
}
