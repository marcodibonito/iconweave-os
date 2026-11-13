import { describe, expect, it } from 'vitest';
import { readOwner, readSessionStatus } from './session-state';

// Difetto 2 (prima prova del proprietario): con l'API spenta o un programma estraneo sulla sua porta,
// le pagine andavano in errore 500. Ora ogni guasto diventa lo stato "non raggiungibile".

const owner = { email: 'proprietario@example.com', fullName: 'Proprietario', organization: 'Azienda di prova' };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

/** Gli errori che fetch solleva davvero nei casi visti: connessione rifiutata, chiusa, timeout. */
const networkFailures: Array<[string, () => Promise<Response>]> = [
  ['connessione rifiutata', () => Promise.reject(new TypeError('fetch failed', { cause: new Error('ECONNREFUSED') }))],
  ['connessione chiusa dall\'altra parte', () => Promise.reject(new TypeError('fetch failed', { cause: new Error('other side closed') }))],
  ['timeout', () => Promise.reject(new DOMException('The operation was aborted due to timeout', 'TimeoutError'))],
];

/** Risposte che non vengono dall'API o che non si possono interpretare. */
const invalidAnswers: Array<[string, () => Promise<Response>]> = [
  ['pagina HTML con 200', () => Promise.resolve(new Response('<html>altro programma</html>', { status: 200 }))],
  ['errore 500', () => Promise.resolve(new Response('Internal Server Error', { status: 500 }))],
  ['errore 502 del proxy', () => Promise.resolve(new Response('Bad Gateway', { status: 502 }))],
];

describe('stato della sessione (/login)', () => {
  it.each([...networkFailures, ...invalidAnswers])('%s ⇒ non raggiungibile, senza eccezioni', async (_caso, call) => {
    await expect(readSessionStatus(call)).resolves.toBe('unreachable');
  });

  it('JSON con uno stato sconosciuto ⇒ non raggiungibile', async () => {
    await expect(readSessionStatus(() => Promise.resolve(json({ status: 'admin' })))).resolves.toBe('unreachable');
  });

  it.each(['none', 'pending', 'active'] as const)('risposta valida "%s" ⇒ quello stato', async (status) => {
    await expect(readSessionStatus(() => Promise.resolve(json({ status })))).resolves.toBe(status);
  });
});

describe('proprietario entrato (pagina iniziale)', () => {
  it.each([...networkFailures, ...invalidAnswers])('%s ⇒ non raggiungibile, mai il contenuto riservato', async (_caso, call) => {
    await expect(readOwner(call)).resolves.toEqual({ kind: 'unreachable' });
  });

  it('200 con un corpo che non è il profilo ⇒ non raggiungibile', async () => {
    await expect(readOwner(() => Promise.resolve(json({ ok: true })))).resolves.toEqual({ kind: 'unreachable' });
  });

  it('401 ⇒ fuori sessione (si torna a /login)', async () => {
    const call = () => Promise.resolve(json({ code: 'AUTH_SESSION_REQUIRED', message: 'Sessione assente' }, 401));
    await expect(readOwner(call)).resolves.toEqual({ kind: 'signed-out' });
  });

  it('200 con il profilo ⇒ il proprietario', async () => {
    await expect(readOwner(() => Promise.resolve(json(owner)))).resolves.toEqual({ kind: 'owner', owner });
  });
});
