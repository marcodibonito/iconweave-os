'use server';

// Server Action della verifica presso il fornitore dalla scheda di un'azione logica. Inoltra all'API con il cookie del
// proprietario, dopo il controllo con lo schema dei contratti. Se nel frattempo l'azione è cambiata (409) la scheda si
// ricarica con lo stato vero e dice in parole che cosa è successo, senza ritentare.
import { type ActionDetailResponse, LOGICAL_ACTION_ID_PATTERN } from '@iconweave/contracts';
import { redirect } from 'next/navigation';
import { actionReconcileSpec } from '../../../lib/action-forms';
import { actionReconcileConflict } from '../../../lib/action-labels';
import { apiSend } from '../../../lib/api-data';
import { prepare } from '../../../lib/crm-forms';
import type { FormState } from '../../../lib/form-state';
import { refreshPages, segment } from '../../../lib/submit';

export async function requestActionVerification(logicalActionId: string, form: FormData): Promise<FormState> {
  // La Server Action si può chiamare anche fuori dall'interfaccia: l'azione logica deve avere la forma giusta.
  if (!LOGICAL_ACTION_ID_PATTERN.test(logicalActionId)) return { status: 'error', formError: 'Azione non riconosciuta.', fieldErrors: {} };
  const prepared = prepare(actionReconcileSpec, form);
  if (!prepared.ok) return prepared.state;
  const base = `/impostazioni/azioni/${segment(logicalActionId)}`;
  const result = await apiSend<ActionDetailResponse>(`/actions/${segment(logicalActionId)}/reconcile`, 'POST', prepared.input, {
    fields: actionReconcileSpec.fields,
  });
  if (!result.ok) {
    const outcome = result.status === 409 ? actionReconcileConflict(result.code) : null;
    if (outcome === null) return result.state;
    refreshPages();
    redirect(`${base}?esito=${outcome}`);
  }
  refreshPages();
  redirect(`${base}?esito=verifica-accodata`);
}
