// Letture e scritture verso l'API dal server di Next.js (pagine e Server Actions), con il cookie del browser.
// Regole: 401 ⇒ ritorno a /login; rete, timeout, risposta che non viene dall'API o 503 del database ⇒ "non raggiungibile",
// mai un'eccezione e mai una pagina d'errore 500.
import { redirect } from 'next/navigation';
import { apiWithSession } from './api';
import { type ApiErrorOptions, type FormState, fromApiError, unreachableState } from './form-state';
import { noteDatabaseUnavailable } from './unavailable-cause';
import { isDatabaseUnavailable } from './unreachable';

export type ApiRead<T> =
  | { kind: 'ok'; data: T }
  | { kind: 'not-found' }
  | { kind: 'unreachable' }
  | { kind: 'error'; message: string };

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

/** Lettura per una pagina. Il corpo è quello dei contratti: l'API è nostra e la sua risposta fa fede. */
export async function apiGet<T>(path: string): Promise<ApiRead<T>> {
  let response: Response;
  try {
    response = await apiWithSession(path);
  } catch {
    return { kind: 'unreachable' };
  }
  if (response.status === 401) redirect('/login');
  const body = await readJson(response);
  if (response.ok && body !== undefined) return { kind: 'ok', data: body as T };
  // database non raggiungibile: la pagina dice «Servizio non raggiungibile» con le parole giuste, la sessione resta
  if (isDatabaseUnavailable(response.status, body)) noteDatabaseUnavailable();
  if (response.status === 404 && body !== undefined) return { kind: 'not-found' };
  const message = typeof body === 'object' && body !== null && 'message' in body && typeof body.message === 'string' ? body.message : null;
  if (message === null || response.status >= 500) return { kind: 'unreachable' };
  return { kind: 'error', message };
}

/** Esito di una scrittura; in caso d'errore anche lo stato HTTP e il codice dell'API, se c'è. */
export type ApiWrite<T> =
  | { ok: true; data: T }
  | { ok: false; state: FormState; status?: number; code?: string; ruleCode?: string; body?: unknown };

/** Regola del Governor nel corpo d'errore: solo un codice in maiuscolo (nessun testo arriva da qui). */
function ruleCodeOf(data: unknown): string | undefined {
  if (typeof data !== 'object' || data === null || !('ruleCode' in data)) return undefined;
  const value = (data as { ruleCode: unknown }).ruleCode;
  return typeof value === 'string' && /^[A-Z][A-Z0-9_]{0,59}$/.test(value) ? value : undefined;
}

/** Scrittura da una Server Action: errore dell'API ⇒ stato del modulo con gli errori di campo. */
export async function apiSend<T>(
  path: string,
  method: 'POST' | 'PATCH' | 'PUT',
  body: unknown,
  options: ApiErrorOptions,
): Promise<ApiWrite<T>> {
  let response: Response;
  try {
    response = await apiWithSession(path, {
      method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    return { ok: false, state: unreachableState() };
  }
  if (response.status === 401) redirect('/login');
  const data = await readJson(response);
  if (response.ok && data !== undefined) return { ok: true, data: data as T };
  const code =
    typeof data === 'object' && data !== null && 'code' in data && typeof data.code === 'string' ? data.code : undefined;
  const state = fromApiError(response.status, data, options);
  const ruleCode = ruleCodeOf(data);
  // Il corpo resta a disposizione della Server Action che deve leggerne una parte in più (per esempio l'elenco delle
  // violazioni della classe dei dati): non va mai restituito al browser così com'è.
  const failure: { ok: false; state: FormState; status: number; code?: string; ruleCode?: string; body?: unknown } = {
    ok: false,
    state,
    status: response.status,
    body: data,
  };
  if (code !== undefined) failure.code = code;
  if (ruleCode !== undefined) failure.ruleCode = ruleCode;
  return failure;
}
