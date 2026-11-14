'use server';

// Server Actions della riconciliazione di un'azione incerta: verifica presso il fornitore e chiusura a mano con la
// prova. Inoltrano all'API con il cookie del proprietario, dopo il controllo con gli schemi dei contratti. Se nel
// frattempo l'azione è cambiata (409) la scheda si ricarica con lo stato vero e dice in parole che cosa è successo.
import type { LedgerEntryDetailResponse } from '@iconweave/contracts';
import { redirect } from 'next/navigation';
import { apiSend } from '../../../lib/api-data';
import { type FormSpec, prepare } from '../../../lib/crm-forms';
import type { FormState } from '../../../lib/form-state';
import { ledgerVerificationSpec, manualReconciliationSpec, RECONCILIATION_CODE_FIELDS } from '../../../lib/reconciliation-forms';
import { type ReconciliationOutcome, reconciliationConflict } from '../../../lib/reconciliation-labels';
import { refreshPages, segment } from '../../../lib/submit';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function send(
  id: string,
  path: 'verification' | 'manual-reconciliation',
  spec: FormSpec<unknown>,
  form: FormData,
  done: (entry: LedgerEntryDetailResponse) => ReconciliationOutcome,
): Promise<FormState> {
  // La Server Action si può chiamare anche fuori dall'interfaccia: l'identificativo deve avere la forma giusta.
  if (!UUID.test(id)) return { status: 'error', formError: 'Azione del registro non riconosciuta.', fieldErrors: {} };
  const prepared = prepare(spec, form);
  if (!prepared.ok) return prepared.state;
  const result = await apiSend<LedgerEntryDetailResponse>(`/ledger/${segment(id)}/${path}`, 'POST', prepared.input, {
    fields: spec.fields,
    codeFields: RECONCILIATION_CODE_FIELDS,
  });
  const base = `/impostazioni/registro/${segment(id)}`;
  if (!result.ok) {
    const outcome = result.status === 409 ? reconciliationConflict(result.code) : null;
    if (outcome === null) return result.state;
    refreshPages();
    redirect(`${base}?esito=${outcome}`);
  }
  refreshPages();
  redirect(`${base}?esito=${done(result.data)}`);
}

/** Verifica presso il fornitore: la accoda l'API, la esegue il worker tramite il Tool Gateway. */
export async function requestLedgerVerification(id: string, form: FormData): Promise<FormState> {
  return send(id, 'verification', ledgerVerificationSpec, form, () => 'verifica-accodata');
}

/** Chiusura a mano con la prova: «avvenuto» ⇒ completata, «non avvenuto» ⇒ fallita. Non si annulla. */
export async function closeLedgerEntryManually(id: string, form: FormData): Promise<FormState> {
  return send(id, 'manual-reconciliation', manualReconciliationSpec, form, (entry) =>
    entry.status === 'FAILED' ? 'chiusa-non-avvenuta' : 'chiusa-avvenuta',
  );
}
