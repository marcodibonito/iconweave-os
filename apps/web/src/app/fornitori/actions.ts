'use server';

// Server Actions dei fornitori (e degli agenti umani di vendita): inoltrano all'API con il cookie del proprietario.
import type { SupplierResponse } from '@iconweave/contracts';
import { redirect } from 'next/navigation';
import { supplierCreateSpec, supplierStatusSpec, supplierUpdateSpec } from '../../lib/crm-forms';
import { type FormState, success } from '../../lib/form-state';
import { refreshPages, segment, submitForm } from '../../lib/submit';

export async function createSupplier(form: FormData): Promise<FormState> {
  const result = await submitForm<SupplierResponse>(supplierCreateSpec, form, '/suppliers', 'POST');
  if (!result.ok) return result.state;
  refreshPages();
  redirect(`/fornitori/${segment(result.data.id)}?esito=creato`);
}

export async function updateSupplier(id: string, form: FormData): Promise<FormState> {
  const result = await submitForm<SupplierResponse>(supplierUpdateSpec, form, `/suppliers/${segment(id)}`, 'PATCH');
  if (!result.ok) return result.state;
  refreshPages();
  redirect(`/fornitori/${segment(id)}?esito=salvato`);
}

export async function setSupplierStatus(id: string, form: FormData): Promise<FormState> {
  const result = await submitForm<SupplierResponse>(supplierStatusSpec, form, `/suppliers/${segment(id)}`, 'PATCH');
  if (!result.ok) return result.state;
  refreshPages();
  return success('Stato del fornitore aggiornato.');
}
