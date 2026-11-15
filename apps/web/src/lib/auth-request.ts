// Invio dei passi di accesso dal browser: logica pura, provata in auth-request.test.ts.
import { DATABASE_UNAVAILABLE_CODE, DATABASE_UNAVAILABLE_LOGIN_MESSAGE, UNREACHABLE_CODE, UNREACHABLE_MESSAGE } from './unreachable';

export interface ApiError {
  code?: string;
  message?: string;
}

export type AuthResult = { ok: true } | { ok: false; error: ApiError };

const unreachable: AuthResult = { ok: false, error: { code: UNREACHABLE_CODE, message: UNREACHABLE_MESSAGE } };

/** L'errore come lo scrive l'API ({ code, message }); `null` se il corpo non viene dall'API. */
async function readApiError(response: Response): Promise<ApiError | null> {
  try {
    const body: unknown = await response.json();
    if (typeof body !== 'object' || body === null || !('message' in body) || typeof body.message !== 'string') return null;
    const code = 'code' in body && typeof body.code === 'string' ? body.code : undefined;
    return code === undefined ? { message: body.message } : { code, message: body.message };
  } catch {
    return null;
  }
}

/**
 * Invia all'API (tramite /api di Next.js) e restituisce l'errore da mostrare, se c'è.
 * Con l'API spenta il proxy di Next.js risponde 500 senza JSON: anche quello è "non raggiungibile".
 */
export async function postAuth(path: string, body: unknown, fetchFn: typeof fetch = (input, init) => fetch(input, init)): Promise<AuthResult> {
  let response: Response;
  try {
    response = await fetchFn(`/api/v1/auth/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    return unreachable;
  }
  if (response.ok) return { ok: true };
  const error = await readApiError(response);
  // database non raggiungibile: «Servizio non raggiungibile» in parole, il codice resta solo per la logica
  if (error?.code === DATABASE_UNAVAILABLE_CODE) {
    return { ok: false, error: { code: DATABASE_UNAVAILABLE_CODE, message: DATABASE_UNAVAILABLE_LOGIN_MESSAGE } };
  }
  if (error) return { ok: false, error };
  return response.status >= 500 ? unreachable : { ok: false, error: {} };
}
