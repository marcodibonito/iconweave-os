'use server';

// Server Actions dei contratti: inoltrano all'API con il cookie del proprietario.
// Firmare, sospendere, disdire sono atti del proprietario fuori dal sistema: qui se ne registra l'esito.
import { CONTRACT_STATUSES, type ContractResponse } from '@iconweave/contracts';
import { redirect } from 'next/navigation';
import { contractCreateSpec, contractStatusSpec, contractUpdateSpec } from '../../lib/accounting-forms';
import { CONTRACT_STATUS } from '../../lib/accounting-labels';
import { type FormState, formError, success } from '../../lib/form-state';
import { text } from '../../lib/crm-forms';
import { refreshPages, segment, submitForm } from '../../lib/submit';

export async function createContract(form: FormData): Promise<FormState> {
  const result = await submitForm<ContractResponse>(contractCreateSpec, form, '/contracts', 'POST');
  if (!result.ok) return result.state;
  refreshPages();
  redirect(`/contratti/${segment(result.data.id)}?esito=creato`);
}

export async function updateContract(id: string, form: FormData): Promise<FormState> {
  const result = await submitForm<ContractResponse>(contractUpdateSpec, form, `/contracts/${segment(id)}`, 'PATCH');
  if (!result.ok) return result.state;
  refreshPages();
  redirect(`/contratti/${segment(id)}?esito=salvato`);
}

/** Cambio di stato: quali sono ammessi lo decide l'API secondo `CONTRACT_TRANSITIONS`. */
export async function setContractStatus(id: string, form: FormData): Promise<FormState> {
  const status = text(form, 'status');
  if (!(CONTRACT_STATUSES as readonly string[]).includes(status)) return formError('Stato del contratto non valido.');
  const result = await submitForm<ContractResponse>(contractStatusSpec, form, `/contracts/${segment(id)}/status`, 'POST');
  if (!result.ok) return result.state;
  refreshPages();
  return success(`Contratto registrato come ${CONTRACT_STATUS[result.data.status].label.toLowerCase()}.`);
}
