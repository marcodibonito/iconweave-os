'use server';

// Server Actions dell'area Banca (puntate 55 e 56): inoltrano all'API con il cookie del proprietario. Nessuna regola di
// dominio: il file dell'estratto lo legge e lo controlla l'API; qui solo il tetto, per non mandare un file troppo grande.
import {
  BANK_FILE_CONTENT_TYPES,
  BANK_STATEMENT_ERROR_REASONS,
  BANK_PREVIEW_PROFILE_HEADER,
  BANK_STATEMENT_ACCOUNT_HEADER,
  BANK_STATEMENT_CLOSING_HEADER,
  BANK_STATEMENT_CONTENT_TYPE,
  BANK_STATEMENT_FILE_NAME_HEADER,
  BANK_STATEMENT_OPENING_HEADER,
  type BankAccountResponse,
  type BankFileFormat,
  type BankStatementErrorReason,
  type BankStatementPreviewResponse,
  type BankStatementUploadResponse,
} from '@iconweave/contracts';
import { redirect } from 'next/navigation';
import { apiWithSession } from '../../lib/api';
import { bankAccountCreateSpec, bankAccountUpdateSpec } from '../../lib/bank-forms';
import {
  BANK_ACCOUNT_FIELD,
  BANK_CLOSING_FIELD,
  BANK_FILE_FIELD,
  BANK_FORMAT_FIELD,
  BANK_OPENING_FIELD,
  bankProfileHref,
  statementErrorText,
  uploadErrorState,
  uploadPrecheck,
  uploadSuccessState,
} from '../../lib/bank-labels';
import { profileFieldOfApi, profileFromForm } from '../../lib/bank-profile-forms';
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

const text = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === 'string' ? value.trim() : '';
};

const fileFormatOf = (value: string): BankFileFormat | null => (value === 'csv' || value === 'xlsx' ? value : null);

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

/**
 * Caricamento di un estratto: CAMT.053 come prima; CSV ed Excel con il conto scelto (il file non lo dice) e i saldi
 * facoltativi, letti dall'API con il profilo del conto.
 */
export async function uploadBankStatement(form: FormData): Promise<FormState> {
  const value = form.get(BANK_FILE_FIELD);
  const file = value instanceof File ? value : null;
  const precheck = uploadPrecheck(file);
  if (precheck || !file) return precheck ?? { status: 'error', fieldErrors: {} };
  const format = fileFormatOf(text(form, BANK_FORMAT_FIELD));
  const headers: Record<string, string> = {
    'content-type': format ? BANK_FILE_CONTENT_TYPES[format] : BANK_STATEMENT_CONTENT_TYPE,
    [BANK_STATEMENT_FILE_NAME_HEADER]: encodeURIComponent(file.name.slice(0, 255)),
  };
  if (format) {
    const accountId = text(form, BANK_ACCOUNT_FIELD);
    if (accountId === '') return { status: 'error', fieldErrors: { [BANK_ACCOUNT_FIELD]: 'Scegli il conto dell’estratto: un file CSV o Excel non lo dice.' } };
    headers[BANK_STATEMENT_ACCOUNT_HEADER] = accountId;
    const opening = text(form, BANK_OPENING_FIELD);
    const closing = text(form, BANK_CLOSING_FIELD);
    if (opening !== '') headers[BANK_STATEMENT_OPENING_HEADER] = opening;
    if (closing !== '') headers[BANK_STATEMENT_CLOSING_HEADER] = closing;
  }
  let response: Response;
  try {
    response = await apiWithSession('/bank-statements', {
      method: 'POST',
      headers,
      body: new Uint8Array(await file.arrayBuffer()),
      signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
    });
  } catch {
    return { status: 'error', formError: UNREACHABLE_MESSAGE, fieldErrors: {} };
  }
  if (response.status === 401) redirect('/login');
  const body = await readJson(response);
  if (response.status === 201 && body !== undefined) {
    refreshPages();
    return uploadSuccessState(body as BankStatementUploadResponse);
  }
  if (isDatabaseUnavailable(response.status, body)) return { status: 'error', formError: DATABASE_UNAVAILABLE_FORM_MESSAGE, fieldErrors: {} };
  if (body === undefined || response.status >= 500) return { status: 'error', formError: UNREACHABLE_MESSAGE, fieldErrors: {} };
  return uploadErrorState(response.status, body);
}

/** Esito dell'anteprima di un file CSV o Excel: le righe (e i movimenti letti) o il motivo in parole. Nulla si salva. */
export type BankPreviewOutcome =
  | { status: 'ok'; preview: BankStatementPreviewResponse; profileErrors: Record<string, string> | null }
  | { status: 'error'; message: string; fieldErrors: Record<string, string>; sheets: string[] | null };

const isReason = (value: unknown): value is BankStatementErrorReason =>
  typeof value === 'string' && (BANK_STATEMENT_ERROR_REASONS as readonly string[]).includes(value);

/**
 * Anteprima del file di prova con il profilo scritto nel modulo (non salvato). Profilo incompleto ⇒ le sole righe del
 * file, con gli errori del profilo accanto ai campi: così si vedono le colonne prima di sceglierle.
 */
export async function previewBankStatement(format: BankFileFormat, form: FormData): Promise<BankPreviewOutcome> {
  const value = form.get(BANK_FILE_FIELD);
  const file = value instanceof File ? value : null;
  const precheck = uploadPrecheck(file);
  if (precheck || !file) {
    return { status: 'error', message: 'Scegli un file di prova.', fieldErrors: precheck?.fieldErrors ?? {}, sheets: null };
  }
  const profile = profileFromForm(form, format);
  const headers: Record<string, string> = { 'content-type': BANK_FILE_CONTENT_TYPES[format] };
  if (profile.ok) headers[BANK_PREVIEW_PROFILE_HEADER] = encodeURIComponent(JSON.stringify(profile.config));
  let response: Response;
  try {
    response = await apiWithSession('/bank-statements/preview', {
      method: 'POST',
      headers,
      body: new Uint8Array(await file.arrayBuffer()),
      signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
    });
  } catch {
    return { status: 'error', message: UNREACHABLE_MESSAGE, fieldErrors: {}, sheets: null };
  }
  if (response.status === 401) redirect('/login');
  const body = await readJson(response);
  if (response.status === 200 && body !== undefined) {
    return { status: 'ok', preview: body as BankStatementPreviewResponse, profileErrors: profile.ok ? null : profile.fieldErrors };
  }
  if (isDatabaseUnavailable(response.status, body)) return { status: 'error', message: DATABASE_UNAVAILABLE_FORM_MESSAGE, fieldErrors: {}, sheets: null };
  const data = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
  if (data.code === 'BANK_STATEMENT_INVALID' && isReason(data.reason)) {
    const details = typeof data.details === 'object' && data.details !== null ? (data.details as Record<string, unknown>) : {};
    const sheets = Array.isArray(data.sheets) ? data.sheets.filter((sheet): sheet is string => typeof sheet === 'string').slice(0, 255) : null;
    return {
      status: 'error',
      message: statementErrorText(data.reason, details),
      fieldErrors: data.reason === 'SHEET_NOT_FOUND' ? { sheetIndex: 'Il file non ha questo foglio.', sheetName: 'Il file non ha questo foglio.' } : {},
      sheets,
    };
  }
  if (response.status === 400 && typeof data.field === 'string') {
    const message = typeof data.message === 'string' ? data.message : 'Valore non valido.';
    return { status: 'error', message: 'Il profilo non è completo.', fieldErrors: { [profileFieldOfApi(data.field)]: message }, sheets: null };
  }
  if (response.status === 415) return { status: 'error', message: 'Questo tipo di file non si legge: scegli un CSV o un Excel .xlsx senza macro.', fieldErrors: {}, sheets: null };
  return { status: 'error', message: UNREACHABLE_MESSAGE, fieldErrors: {}, sheets: null };
}

/** Salva il profilo come versione nuova (compare-and-set sull'ultima vista); poi torna alla pagina del profilo. */
export async function saveBankImportProfile(accountId: string, format: BankFileFormat, expectedVersion: number, form: FormData): Promise<FormState> {
  const profile = profileFromForm(form, format);
  if (!profile.ok) return { status: 'error', formError: 'Il profilo non è completo: correggi i campi segnati.', fieldErrors: profile.fieldErrors };
  let response: Response;
  try {
    response = await apiWithSession(`/bank-accounts/${segment(accountId)}/import-profiles/${format}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ expectedVersion, config: profile.config }),
    });
  } catch {
    return { status: 'error', formError: UNREACHABLE_MESSAGE, fieldErrors: {} };
  }
  if (response.status === 401) redirect('/login');
  const body = await readJson(response);
  if (response.status === 200) {
    refreshPages();
    redirect(`${bankProfileHref(accountId, format)}&esito=profilo-salvato`);
  }
  if (isDatabaseUnavailable(response.status, body)) return { status: 'error', formError: DATABASE_UNAVAILABLE_FORM_MESSAGE, fieldErrors: {} };
  const data = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
  if (data.code === 'BANK_PROFILE_VERSION_CONFLICT') {
    redirect(`${bankProfileHref(accountId, format)}&esito=profilo-in-conflitto`);
  }
  const message = typeof data.message === 'string' ? data.message : 'Il profilo non si salva: riprova.';
  if ((response.status === 400 || response.status === 422) && typeof data.field === 'string') {
    return { status: 'error', formError: 'Il profilo non si salva: correggi il campo segnato.', fieldErrors: { [profileFieldOfApi(data.field)]: message } };
  }
  if (response.status === 404) return { status: 'error', formError: 'Il conto non c’è più.', fieldErrors: {} };
  if (body === undefined || response.status >= 500) return { status: 'error', formError: UNREACHABLE_MESSAGE, fieldErrors: {} };
  return { status: 'error', formError: message, fieldErrors: {} };
}
