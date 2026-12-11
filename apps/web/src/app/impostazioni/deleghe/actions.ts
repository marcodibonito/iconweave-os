'use server';

// Server Actions delle deleghe a gradi: ogni cambio è una modifica della policy con la versione letta dalla pagina; regole,
// gate ed evidenze li applica il Governor. Un rifiuto che dipende dallo stato di adesso (versione cambiata, delega già
// concessa o non più in vigore) ricarica la pagina e lo dice, senza ritentare.
import type { PolicyChangeInput, PolicyVersionResponse } from '@iconweave/contracts';
import { redirect } from 'next/navigation';
import { apiSend } from '../../../lib/api-data';
import { type FormSpec, prepare } from '../../../lib/crm-forms';
import {
  DELEGATION_CODE_FIELDS,
  delegationGrantSpec,
  delegationReactivateSpec,
  delegationRevokeSpec,
  delegationSuspendSpec,
  delegationUpdateSpec,
} from '../../../lib/delegation-forms';
import { delegationConflictOutcome, type DelegationOutcome, DELEGATIONS_HREF } from '../../../lib/delegation-labels';
import type { FormState } from '../../../lib/form-state';
import { refreshPages } from '../../../lib/submit';

async function change(spec: FormSpec<PolicyChangeInput>, form: FormData, done: DelegationOutcome): Promise<FormState> {
  const prepared = prepare(spec, form);
  if (!prepared.ok) return prepared.state;
  const result = await apiSend<PolicyVersionResponse>('/policy/changes', 'POST', prepared.input, { fields: spec.fields, codeFields: DELEGATION_CODE_FIELDS });
  const outcome = result.ok ? done : delegationConflictOutcome(result.code);
  if (!result.ok && outcome === null) return result.state;
  refreshPages();
  redirect(`${DELEGATIONS_HREF}?esito=${outcome}`);
}

export async function grantDelegation(form: FormData): Promise<FormState> {
  return change(delegationGrantSpec, form, 'concessa');
}

export async function updateDelegation(form: FormData): Promise<FormState> {
  return change(delegationUpdateSpec, form, 'cambiata');
}

export async function suspendDelegation(form: FormData): Promise<FormState> {
  return change(delegationSuspendSpec, form, 'sospesa');
}

export async function reactivateDelegation(form: FormData): Promise<FormState> {
  return change(delegationReactivateSpec, form, 'riattivata');
}

export async function revokeDelegation(form: FormData): Promise<FormState> {
  return change(delegationRevokeSpec, form, 'revocata');
}
