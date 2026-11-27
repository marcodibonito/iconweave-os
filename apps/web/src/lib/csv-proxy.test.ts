import { describe, expect, it } from 'vitest';
import { csvProxyResponse, managementCsvRequest, safeCsvFilename } from './csv-proxy';

// Tramite del CSV del bilancio gestionale (puntata 60): quale richiesta all'API e la risposta per il browser, senza cache,
// con i byte così come arrivano (BOM compreso). Nessuna logica di dominio.

const LOGIN = new URL('http://localhost:3000/login');
const BYTES = [0xef, 0xbb, 0xbf, 0x22, 0x41, 0x22, 0x3b, 0x31];
const csv = (headers: Record<string, string> = {}) =>
  new Response(new Uint8Array(BYTES), {
    status: 200,
    headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="bilancio-gestionale-2026.csv"', ...headers },
  });

describe('richiesta all’API', () => {
  it('anno di quattro cifre inoltrato; altrimenti l’anno lo sceglie l’API', () => {
    expect(managementCsvRequest(new URLSearchParams('anno=2025'))).toBe('/management-accounts/export.csv?year=2025');
    expect(managementCsvRequest(new URLSearchParams())).toBe('/management-accounts/export.csv');
    expect(managementCsvRequest(new URLSearchParams('anno=2025&x=1;y'))).toBe('/management-accounts/export.csv?year=2025');
    expect(managementCsvRequest(new URLSearchParams('anno=../ledger'))).toBe('/management-accounts/export.csv');
  });
});

describe('risposta per il browser', () => {
  it('CSV: byte invariati, scaricamento, mai in cache', async () => {
    const response = await csvProxyResponse(csv(), LOGIN);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(response.headers.get('content-disposition')).toBe('attachment; filename="bilancio-gestionale-2026.csv"');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect([...new Uint8Array(await response.arrayBuffer())]).toEqual(BYTES);
  });

  it('nome del file solo nella forma ammessa', () => {
    expect(safeCsvFilename('attachment; filename="bilancio-gestionale-2026.csv"')).toBe('bilancio-gestionale-2026.csv');
    expect(safeCsvFilename('attachment; filename="../x.csv"')).toBe('bilancio-gestionale.csv');
    expect(safeCsvFilename(null)).toBe('bilancio-gestionale.csv');
  });

  it('senza sessione ⇒ all’accesso; anno non valido ⇒ 400; API giù o risposta strana ⇒ 503', async () => {
    const login = await csvProxyResponse(new Response(null, { status: 401 }), LOGIN);
    expect(login.status).toBe(303);
    expect(login.headers.get('location')).toBe(LOGIN.toString());
    expect((await csvProxyResponse(new Response('{}', { status: 400 }), LOGIN)).status).toBe(400);
    expect((await csvProxyResponse(null, LOGIN)).status).toBe(503);
    expect((await csvProxyResponse(new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } }), LOGIN)).status).toBe(503);
    expect((await csvProxyResponse(new Response('x', { status: 500 }), LOGIN)).headers.get('cache-control')).toBe('no-store');
  });
});
