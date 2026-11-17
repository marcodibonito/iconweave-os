import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ServiceUnavailableCard } from '../app/service-unavailable';
import { postAuth } from './auth-request';
import { fromApiError } from './form-state';
import { readOwner, readSessionStatus } from './session-state';
import {
  DATABASE_RETRY_HINT,
  DATABASE_UNAVAILABLE_FORM_MESSAGE,
  DATABASE_UNAVAILABLE_LOGIN_MESSAGE,
  DATABASE_UNAVAILABLE_MESSAGE,
  isDatabaseUnavailable,
  UNREACHABLE_MESSAGE,
} from './unreachable';

// Difetto del 15/11/2026: con il database spento l'API risponde 503 DATABASE_UNAVAILABLE. L'interfaccia dice
// «Servizio non raggiungibile» in parole, senza codici né dettagli tecnici, e non fa uscire il proprietario.

const BODY = { statusCode: 503, code: 'DATABASE_UNAVAILABLE', message: 'Servizio non disponibile: database non raggiungibile.' };
const databaseDown = () => Promise.resolve(Response.json(BODY, { status: 503 }));

describe('riconoscimento della risposta', () => {
  it('solo il 503 con il codice del database', () => {
    expect(isDatabaseUnavailable(503, BODY)).toBe(true);
    expect(isDatabaseUnavailable(500, BODY)).toBe(false);
    expect(isDatabaseUnavailable(503, { code: 'AUTH_NOT_CONFIGURED' })).toBe(false);
    expect(isDatabaseUnavailable(503, 'Service Unavailable')).toBe(false);
    expect(isDatabaseUnavailable(503, null)).toBe(false);
  });
});

describe('pagina di accesso', () => {
  it.each(['login', 'verify'] as const)('passo %s: «Servizio non raggiungibile» in parole, nessun codice nel messaggio', async (step) => {
    const result = await postAuth(step, step === 'login' ? { token: 'x' } : { code: '123456' }, () => databaseDown());
    expect(result).toEqual({ ok: false, error: { code: 'DATABASE_UNAVAILABLE', message: DATABASE_UNAVAILABLE_LOGIN_MESSAGE } });
    if (!result.ok) {
      expect(result.error.message).toMatch(/^Servizio non raggiungibile/);
      expect(result.error.message).toMatch(/riprova/i);
      expect(result.error.message).not.toContain('DATABASE_UNAVAILABLE');
      expect(result.error.message).not.toMatch(/database/i);
    }
  });

  it('stato della sessione: non raggiungibile e causa annotata, mai «nessuna sessione»', async () => {
    let noted = 0;
    await expect(readSessionStatus(databaseDown, () => noted++)).resolves.toBe('unreachable');
    expect(noted).toBe(1);
    // l'API spenta non annota la causa del database
    await expect(readSessionStatus(() => Promise.reject(new TypeError('fetch failed')), () => noted++)).resolves.toBe('unreachable');
    expect(noted).toBe(1);
  });
});

describe('pagine riservate', () => {
  it('profilo: non raggiungibile con causa database, mai «fuori sessione» (nessun ritorno a /login)', async () => {
    await expect(readOwner(databaseDown)).resolves.toEqual({ kind: 'unreachable', cause: 'database' });
  });

  it('messaggio della pagina: «Servizio non raggiungibile», riga che invita a riprovare, nessun dettaglio tecnico', () => {
    const html = renderToStaticMarkup(<ServiceUnavailableCard retryHref="/clienti" cause="database" />);
    expect(html).toContain('Servizio non raggiungibile');
    expect(html).toContain(DATABASE_UNAVAILABLE_MESSAGE);
    expect(html).toContain(DATABASE_RETRY_HINT.replace("'", '&#x27;'));
    expect(html).toContain('href="/clienti"');
    for (const technical of ['DATABASE_UNAVAILABLE', '503', 'API_URL', 'PostgreSQL', 'database']) expect(html, technical).not.toContain(technical);
  });

  it("con l'API spenta resta il messaggio di sempre", () => {
    const html = renderToStaticMarkup(<ServiceUnavailableCard retryHref="/" cause="api" />);
    expect(html).toContain(UNREACHABLE_MESSAGE.replace("'", '&#x27;'));
    expect(html).toContain('API_URL');
  });

  it('senza causa indicata (fuori da una richiesta di Next.js) vale quella dell\'API', () => {
    expect(renderToStaticMarkup(<ServiceUnavailableCard retryHref="/" />)).toContain('API_URL');
  });
});

describe('moduli (Server Actions)', () => {
  it('503 del database ⇒ messaggio in cima al modulo, nessun errore di campo, nessun codice', () => {
    const state = fromApiError(503, BODY, { fields: ['name', 'vatNumber'] });
    expect(state).toEqual({ status: 'error', formError: DATABASE_UNAVAILABLE_FORM_MESSAGE, fieldErrors: {} });
    expect(state.formError).toMatch(/^Servizio non raggiungibile/);
    expect(state.formError).toMatch(/resta qui/);
    expect(state.errorCode).toBeUndefined();
  });

  it('gli altri 503 dell\'API restano come prima', () => {
    const state = fromApiError(503, { statusCode: 503, code: 'AUTH_NOT_CONFIGURED', message: 'Accesso non disponibile.' }, { fields: [] });
    expect(state.formError).toBe('Accesso non disponibile.');
  });
});
