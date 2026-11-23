'use server';

// Server Actions dell'area Banca (puntata 55): inoltrano all'API con il cookie del proprietario. Nessuna regola di
// dominio: il file dell'estratto lo legge e lo controlla l'API; qui solo il tetto, per non mandare un file troppo grande.
import { BANK_STATEMENT_CONTENT_TYPE, BANK_STATEMENT_FILE_NAME_HEADER, type BankAccountResponse, type BankStatementUploadResponse } from '@iconweave/contracts';
import { redirect } from 'next/navigation';
import { apiWithSession } from '../../lib/api';
import { bankAccountCreateSpec, bankAccountUpdateSpec } from '../../lib/bank-forms';
import { BANK_FILE_FIELD, uploadErrorState, uploadPrecheck, uploadSuccessState } from '../../lib/bank-labels';
import type { FormState } from '../../lib/form-state';
import { DATABASE_UNAVAILABLE_FORM_MESSAGE, isDatabaseUnavailable, UNREACHABLE_MESSAGE } from '../../lib/unreachable';
import { refreshPages, segment, submitForm } from '../../lib/submit';

/** Un caricamento grande (fino a 20 000 movimenti) richiede più dei 5 secondi delle letture. */
const UPLOAD_TIMEOUT_MS = 120_000;

export async function createBankAccount(form: FormData): Promise<FormState> {
  const result = await submitForm<BankAccountResponse>(bankAccountCreateSpec, form, '/bank-accounts', 'POST');
  if (!result.ok) return result.state;
  refreshPages();
  redirect(`/banca/conti/${segment(result.data.id)}?esito=creato`);
}

export async function updateBankAccount(id: string, form: FormData): Promise<FormState> {
  const result = await submitForm<BankAccountResponse>(bankAccountUpdateSpec, form, `/bank-accounts/${segment(id)}`, 'PATCH');
  if (!result.ok) return result.state;
  refreshPages();
  redirect(`/banca/conti/${segment(id)}?esito=salvato`);
}

export async function uploadBankStatement(form: FormData): Promise<FormState> {
  const value = form.get(BANK_FILE_FIELD);
  const file = value instanceof File ? value : null;
  const precheck = uploadPrecheck(file);
  if (precheck || !file) return precheck ?? { status: 'error', fieldErrors: {} };
  let response: Response;
  try {
    response = await apiWithSession('/bank-statements', {
      method: 'POST',
      headers: {
        'content-type': BANK_STATEMENT_CONTENT_TYPE,
        [BANK_STATEMENT_FILE_NAME_HEADER]: encodeURIComponent(file.name.slice(0, 255)),
      },
      body: new Uint8Array(await file.arrayBuffer()),
      signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
    });
  } catch {
    return { status: 'error', formError: UNREACHABLE_MESSAGE, fieldErrors: {} };
  }
  if (response.status === 401) redirect('/login');
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = undefined;
  }
  if (response.status === 201 && body !== undefined) {
    refreshPages();
    return uploadSuccessState(body as BankStatementUploadResponse);
  }
  if (isDatabaseUnavailable(response.status, body)) return { status: 'error', formError: DATABASE_UNAVAILABLE_FORM_MESSAGE, fieldErrors: {} };
  if (body === undefined || response.status >= 500) return { status: 'error', formError: UNREACHABLE_MESSAGE, fieldErrors: {} };
  return uploadErrorState(response.status, body);
}
