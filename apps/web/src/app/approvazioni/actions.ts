'use server';

// Server Actions dei consensi (decisione, revoca, rilancio dell'esecuzione, «Guarda adesso» di una richiesta in coda): inoltrano all'API con il cookie del proprietario, dopo il controllo con gli schemi dei
// contratti. Impronta e versione sono quelle che la scheda ha mostrato: se nel frattempo sono cambiate l'API risponde
// 409, la scheda si ricarica con i dati nuovi e dice in parole che cosa è successo. Nessun nuovo tentativo automatico.
import type { ApprovalDetailResponse } from '@iconweave/contracts';
import { redirect } from 'next/navigation';
import { apiSend } from '../../lib/api-data';
import {
  APPROVAL_CODE_FIELDS,
  approvalApproveSpec,
  approvalPresentSpec,
  approvalRejectSpec,
  approvalRequeueSpec,
  approvalRevokeSpec,
} from '../../lib/approval-forms';
import { type ApprovalOutcome, conflictOutcome } from '../../lib/approval-labels';
import type { FormSpec } from '../../lib/crm-forms';
import { prepare } from '../../lib/crm-forms';
import type { FormState } from '../../lib/form-state';
import { refreshPages, segment } from '../../lib/submit';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function send(id: string, path: 'decision' | 'revoke' | 'requeue' | 'present', spec: FormSpec<unknown>, form: FormData, done: ApprovalOutcome): Promise<FormState> {
  // La Server Action si può chiamare anche fuori dall'interfaccia: l'identificativo deve avere la forma giusta.
  if (!UUID.test(id)) return { status: 'error', formError: 'Richiesta di consenso non riconosciuta.', fieldErrors: {} };
  const prepared = prepare(spec, form);
  if (!prepared.ok) return prepared.state;
  const result = await apiSend<ApprovalDetailResponse>(`/approvals/${segment(id)}/${path}`, 'POST', prepared.input, {
    fields: spec.fields,
    codeFields: APPROVAL_CODE_FIELDS,
  });
  const base = `/approvazioni/${segment(id)}`;
  if (!result.ok) {
    const outcome = result.status === 409 ? conflictOutcome(result.code) : null;
    if (outcome === null) return result.state;
    refreshPages();
    redirect(`${base}?esito=${outcome}`);
  }
  refreshPages();
  redirect(`${base}?esito=${done}`);
}

/** Consenso sul contenuto esatto mostrato: non esegue, accoda (lo fa l'API). */
export async function approveApproval(id: string, form: FormData): Promise<FormState> {
  return send(id, 'decision', approvalApproveSpec, form, 'approvata');
}

/** Rifiuto con motivo: definitivo. */
export async function rejectApproval(id: string, form: FormData): Promise<FormState> {
  return send(id, 'decision', approvalRejectSpec, form, 'rifiutata');
}

/** Revoca di un consenso dato e non ancora usato, con motivo. */
export async function revokeApproval(id: string, form: FormData): Promise<FormState> {
  return send(id, 'revoke', approvalRevokeSpec, form, 'revocata');
}

/** Rilancio dell'esecuzione di un consenso dato: riaccoda il lavoro, il Governor rivaluta (lo fa l'API). */
export async function requeueApproval(id: string, form: FormData): Promise<FormState> {
  return send(id, 'requeue', approvalRequeueSpec, form, 'rilanciata');
}

/**
 * «Guarda adesso»: presenta subito una richiesta in coda per il tetto giornaliero, sulla versione letta. Non decide e
 * non consuma il tetto del giorno (lo fa l'API, con l'audit del proprietario).
 */
export async function presentApproval(id: string, form: FormData): Promise<FormState> {
  return send(id, 'present', approvalPresentSpec, form, 'presentata');
}
