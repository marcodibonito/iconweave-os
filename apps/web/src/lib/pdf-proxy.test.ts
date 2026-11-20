import { describe, expect, it } from 'vitest';
import { attachmentRequest, pdfNotFound, pdfProxyResponse, previewRequest, safeFilename } from './pdf-proxy';

// Tramite dei PDF dell'offerta (puntata 40): quale richiesta all'API, e la risposta per il browser senza cache, con i
// byte così come arrivano. Nessuna logica di dominio.

const ID = '0B9F3A52-6c1d-4e2f-9a7b-1c2d3e4f5a6b';
const LOGIN = new URL('http://localhost:3000/login');
const pdf = (headers: Record<string, string> = {}) =>
  new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 1, 2, 3]), {
    status: 200,
    headers: { 'content-type': 'application/pdf', 'content-disposition': 'attachment; filename="offerta-2-sito.pdf"', ...headers },
  });

describe('richiesta all’API', () => {
  it('allegato: GET con l’id in minuscolo; id non valido ⇒ nessuna richiesta', () => {
    expect(attachmentRequest(ID)).toEqual({ path: `/outbound-emails/${ID.toLowerCase()}/attachment`, init: { method: 'GET' } });
    expect(attachmentRequest('../approvals')).toBeNull();
    expect(attachmentRequest(`${ID}/x`)).toBeNull();
  });

  it('anteprima: GET del browser ⇒ POST con versione e destinatario nel corpo', () => {
    const request = previewRequest(ID, new URLSearchParams('destinatario=%20mario@rossi.example%20&altro=1'));
    expect(request?.path).toBe('/outbound-emails/proposal-preview/pdf');
    expect(request?.init.method).toBe('POST');
    expect(JSON.parse(String(request?.init.body))).toEqual({ proposalId: ID.toLowerCase(), to: 'mario@rossi.example' });
    expect(JSON.parse(String(previewRequest(ID, new URLSearchParams())?.init.body))).toEqual({ proposalId: ID.toLowerCase() });
    expect(previewRequest('nope', new URLSearchParams())).toBeNull();
  });
});

describe('risposta per il browser', () => {
  it('PDF: byte invariati, scaricamento, mai in cache', async () => {
    const response = await pdfProxyResponse(pdf(), LOGIN);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/pdf');
    expect(response.headers.get('content-disposition')).toBe('attachment; filename="offerta-2-sito.pdf"');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([0x25, 0x50, 0x44, 0x46, 0x2d, 1, 2, 3]);
  });

  it('nome del file strano ⇒ nome fisso', () => {
    expect(safeFilename('attachment; filename="../../x.pdf"')).toBe('offerta.pdf');
    expect(safeFilename('attachment; filename="a.pdf"\r\nSet-Cookie: x')).toBe('a.pdf');
    expect(safeFilename(null)).toBe('offerta.pdf');
  });

  it('401 ⇒ all’accesso; 404 e 422 in parole; API giù o risposta non PDF ⇒ 503', async () => {
    const login = await pdfProxyResponse(new Response(null, { status: 401 }), LOGIN);
    expect(login.status).toBe(303);
    expect(login.headers.get('location')).toBe('http://localhost:3000/login');
    expect((await pdfProxyResponse(new Response('{}', { status: 404 }), LOGIN)).status).toBe(404);
    const blocked = await pdfProxyResponse(
      new Response(JSON.stringify({ code: 'PROPOSAL_NOT_SENDABLE', message: 'Carattere U+2713 non scrivibile' }), { status: 422 }),
      LOGIN,
    );
    expect(blocked.status).toBe(422);
    expect(blocked.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(await blocked.text()).toContain('U+2713');
    expect((await pdfProxyResponse(null, LOGIN)).status).toBe(503);
    expect((await pdfProxyResponse(new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } }), LOGIN)).status).toBe(503);
    expect((await pdfProxyResponse(new Response('x', { status: 500 }), LOGIN)).status).toBe(503);
    expect(pdfNotFound().status).toBe(404);
  });
});
