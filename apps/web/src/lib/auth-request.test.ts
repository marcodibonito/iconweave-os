import { describe, expect, it } from 'vitest';
import { postAuth } from './auth-request';

// Difetto 2, lato browser: l'invio del modulo di accesso con l'API irraggiungibile deve dare un messaggio chiaro.

const unreachable = { code: 'SERVICE_UNREACHABLE', message: "Servizio non raggiungibile: l'API non risponde." };

function fakeFetch(answer: () => Promise<Response>): typeof fetch {
  return () => answer();
}

describe('invio dei passi di accesso', () => {
  it('errore di rete ⇒ messaggio "non raggiungibile"', async () => {
    const result = await postAuth('login', { token: 'x' }, fakeFetch(() => Promise.reject(new TypeError('Failed to fetch'))));
    expect(result).toEqual({ ok: false, error: unreachable });
  });

  it('500 del proxy di Next.js con l\'API spenta (corpo non JSON) ⇒ messaggio "non raggiungibile"', async () => {
    const result = await postAuth('login', { token: 'x' }, fakeFetch(() => Promise.resolve(new Response('Internal Server Error', { status: 500 }))));
    expect(result).toEqual({ ok: false, error: unreachable });
  });

  it('502 senza corpo ⇒ messaggio "non raggiungibile"', async () => {
    const result = await postAuth('verify', { code: '123456' }, fakeFetch(() => Promise.resolve(new Response(null, { status: 502 }))));
    expect(result).toEqual({ ok: false, error: unreachable });
  });

  it("errore dell'API con codice e messaggio ⇒ li riporta così come sono", async () => {
    const body = { statusCode: 401, code: 'AUTH_DENIED', message: 'Accesso negato.' };
    const result = await postAuth('login', { token: 'x' }, fakeFetch(() => Promise.resolve(Response.json(body, { status: 401 }))));
    expect(result).toEqual({ ok: false, error: { code: 'AUTH_DENIED', message: 'Accesso negato.' } });
  });

  it("503 dell'API (accesso non configurato) ⇒ il messaggio dell'API, non quello di rete", async () => {
    const body = { statusCode: 503, code: 'AUTH_NOT_CONFIGURED', message: 'Accesso non disponibile: configurazione del proprietario incompleta.' };
    const result = await postAuth('login', { token: 'x' }, fakeFetch(() => Promise.resolve(Response.json(body, { status: 503 }))));
    expect(result).toEqual({ ok: false, error: { code: 'AUTH_NOT_CONFIGURED', message: body.message } });
  });

  it('risposta positiva ⇒ ok', async () => {
    const result = await postAuth('login', { token: 'x' }, fakeFetch(() => Promise.resolve(Response.json({ status: 'pending' }))));
    expect(result).toEqual({ ok: true });
  });
});
