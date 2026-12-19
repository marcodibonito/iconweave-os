'use server';

// Server Actions dei giroconti (puntata 56): conferma, scarto e annullamento, inoltrati all'API con il cookie del
// proprietario. Nessuna regola qui: la coppia la controlla l'API. Un 409 o un 404 ricaricano la pagina con l'esito.
import type { InternalTransferBatchResponse, InternalTransferResponse } from '@iconweave/contracts';
import { redirect } from 'next/navigation';
import { internalTransferBatchSpec, internalTransferCancelSpec, internalTransferConfirmSpec, internalTransferDiscardSpec } from '../../../lib/internal-transfer-forms';
import { batchTransferState, invalidReasonsText, transferConflictEsito } from '../../../lib/internal-transfer-labels';
import type { FormState } from '../../../lib/form-state';
import { refreshPages, segment, submitForm } from '../../../lib/submit';

const BASE = '/banca/giroconti';

type Failure = { ok: false; state: FormState; status?: number; code?: string; body?: unknown };

/** Errore dell'API: 409 o 404 ⇒ pagina ricaricata con l'esito; 422 con i motivi ⇒ i motivi in parole nel modulo. */
function failed(failure: Failure, back: string): FormState {
  const esito = transferConflictEsito(failure.status ?? 0, failure.code);
  if (esito) {
    refreshPages();
    redirect(`${back}${back.includes('?') ? '&' : '?'}esito=${esito}`);
  }
  const reasons = failure.code === 'INTERNAL_TRANSFER_INVALID' ? invalidReasonsText(failure.body) : null;
  return reasons ? { ...failure.state, status: 'error', formError: reasons } : failure.state;
}

export async function confirmInternalTransfer(form: FormData): Promise<FormState> {
  const result = await submitForm<InternalTransferResponse>(internalTransferConfirmSpec, form, '/internal-transfers', 'POST');
  if (!result.ok) return failed(result, BASE);
  refreshPages();
  redirect(`${BASE}?esito=confermato`);
}

/**
 * Conferma in blocco delle coppie scelte (puntata 99): l'API conferma ognuna nella sua transazione e l'esito resta nel
 * modulo, riga per riga. Le etichette arrivano dal browser: solo testi brevi, mostrati come testo semplice.
 */
export async function confirmInternalTransferBatch(labels: Readonly<Record<string, string>>, form: FormData): Promise<FormState> {
  const result = await submitForm<InternalTransferBatchResponse>(internalTransferBatchSpec, form, '/internal-transfers/batch', 'POST');
  refreshPages();
  if (!result.ok) return result.state;
  const safe = Object.fromEntries(Object.entries(labels).filter(([, value]) => typeof value === 'string').map(([key, value]) => [key, value.slice(0, 300)]));
  return batchTransferState(result.data, safe);
}

export async function discardInternalTransfer(form: FormData): Promise<FormState> {
  const result = await submitForm<InternalTransferResponse>(internalTransferDiscardSpec, form, '/internal-transfers/discard', 'POST');
  if (!result.ok) return failed(result, BASE);
  refreshPages();
  redirect(`${BASE}?esito=scartato`);
}

export async function cancelInternalTransfer(id: string, form: FormData): Promise<FormState> {
  const back = `${BASE}/elenco`;
  const result = await submitForm<InternalTransferResponse>(internalTransferCancelSpec, form, `/internal-transfers/${segment(id)}/cancel`, 'POST');
  if (!result.ok) return failed(result, back);
  refreshPages();
  redirect(`${back}?esito=annullato`);
}
