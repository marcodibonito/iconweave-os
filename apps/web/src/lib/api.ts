const apiUrl = process.env.API_URL ?? 'http://localhost:3001';

/** Chiama l'API NestJS dal server di Next.js. */
export function api(path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`${apiUrl}/api/v1${path}`, { ...init, cache: 'no-store' });
}
