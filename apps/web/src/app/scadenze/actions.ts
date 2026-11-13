'use server';

// Server Actions dello scadenzario: inoltrano all'API con il cookie del proprietario.
// Le scadenze derivate si chiudono soltanto; modifica e annullamento valgono per le manuali (lo decide l'API).
import type { DeadlineResponse } from '@iconweave/contracts';
import { deadlineCloseSpec, deadlineCreateSpec, deadlineUpdateSpec } from '../../lib/accounting-forms';
import { apiSend } from '../../lib/api-data';
import { type FormState, success } from '../../lib/form-state';
import { refreshPages, segment, submitForm } from '../../lib/submit';

export async function createDeadline(form: FormData): Promise<FormState> {
  const result = await submitForm<DeadlineResponse>(deadlineCreateSpec, form, '/deadlines', 'POST');
  if (!result.ok) return result.state;
  refreshPages();
  return success(`Scadenza "${result.data.title}" registrata.`);
}

export async function updateDeadline(id: string, form: FormData): Promise<FormState> {
  const result = await submitForm<DeadlineResponse>(deadlineUpdateSpec, form, `/deadlines/${segment(id)}`, 'PATCH');
  if (!result.ok) return result.state;
  refreshPages();
  return success('Scadenza aggiornata.');
}

/** Chiusura con evidenza: vale per ogni scadenza aperta, anche quelle generate dai record. */
export async function closeDeadline(id: string, form: FormData): Promise<FormState> {
  const result = await submitForm<DeadlineResponse>(deadlineCloseSpec, form, `/deadlines/${segment(id)}/close`, 'POST');
  if (!result.ok) return result.state;
  refreshPages();
  return success(`Scadenza "${result.data.title}" chiusa.`);
}

/** Annullamento di una scadenza manuale. */
export async function cancelDeadline(id: string): Promise<FormState> {
  const result = await apiSend<DeadlineResponse>(`/deadlines/${segment(id)}/cancel`, 'POST', {}, { fields: [] });
  if (!result.ok) return result.state;
  refreshPages();
  return success(`Scadenza "${result.data.title}" annullata.`);
}
