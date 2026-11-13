import { cookies } from 'next/headers';

const apiUrl = process.env.API_URL ?? 'http://localhost:3001';

/** Nome del cookie di sessione impostato dall'API. */
export const SESSION_COOKIE = 'iw_session';

/** Oltre questo tempo l'API è considerata non raggiungibile. */
const API_TIMEOUT_MS = 5000;

/** Chiama l'API NestJS dal server di Next.js. */
export function api(path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`${apiUrl}/api/v1${path}`, {
    ...init,
    cache: 'no-store',
    signal: init.signal ?? AbortSignal.timeout(API_TIMEOUT_MS),
  });
}

/** Chiama l'API inoltrando il cookie di sessione del browser: l'interfaccia non decide nulla da sola. */
export async function apiWithSession(path: string, init: RequestInit = {}): Promise<Response> {
  const session = (await cookies()).get(SESSION_COOKIE)?.value;
  const headers = new Headers(init.headers);
  if (session) headers.set('cookie', `${SESSION_COOKIE}=${session}`);
  return api(path, { ...init, headers });
}
