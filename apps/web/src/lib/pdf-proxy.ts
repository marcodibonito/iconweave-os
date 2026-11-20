// Inoltro dei PDF dell'offerta dal browser all'API (puntata 40). Le due route (`/posta/inviate/<id>/allegato` e
// `/crm/trattative/<id>/offerta/<versione>/invio/anteprima-pdf`) sono un tramite e basta: nessuna logica di dominio,
// nessuna cache, solo GET; inoltrano il cookie di sessione e restituiscono i byte dell'API così come arrivano. Qui ci
// sono le parti pure: quale richiesta fare all'API e come tradurne la risposta.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface PdfUpstreamRequest {
  path: string;
  init: RequestInit;
}

/** PDF allegato a un'email in uscita: `GET /outbound-emails/{id}/attachment`. Id non valido ⇒ null (404 qui). */
export function attachmentRequest(emailId: string): PdfUpstreamRequest | null {
  if (!UUID.test(emailId)) return null;
  return { path: `/outbound-emails/${emailId.toLowerCase()}/attachment`, init: { method: 'GET' } };
}

/**
 * Anteprima del PDF di una versione: `POST /outbound-emails/proposal-preview/pdf` con la versione (dal percorso) e,
 * se indicato, il destinatario (parametro d'indirizzo `destinatario`) nel corpo. Non salva nulla.
 */
export function previewRequest(proposalId: string, searchParams: URLSearchParams): PdfUpstreamRequest | null {
  if (!UUID.test(proposalId)) return null;
  const to = searchParams.get('destinatario')?.trim();
  const body = { proposalId: proposalId.toLowerCase(), ...(to ? { to } : {}) };
  return {
    path: '/outbound-emails/proposal-preview/pdf',
    init: { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
  };
}

const NO_STORE = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } as const;
const FILENAME = /^[a-z0-9]+(?:-[a-z0-9]+)*\.pdf$/;

function textResponse(status: number, text: string): Response {
  return new Response(text, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', ...NO_STORE } });
}

/** Nome del file dalla `Content-Disposition` dell'API, solo se nella forma ammessa; altrimenti un nome fisso. */
export function safeFilename(disposition: string | null): string {
  const name = disposition ? /filename="([^"]*)"/.exec(disposition)?.[1] : undefined;
  return name && name.length <= 80 && FILENAME.test(name) ? name : 'offerta.pdf';
}

async function apiMessage(upstream: Response): Promise<string | null> {
  try {
    const body = (await upstream.json()) as { message?: unknown };
    return typeof body.message === 'string' && body.message.trim() !== '' ? body.message : null;
  } catch {
    return null;
  }
}

/**
 * Risposta per il browser. 200 con un PDF ⇒ i byte così come sono, `attachment`, mai in cache. 401 ⇒ all'accesso.
 * 404 ⇒ «non trovato». 422 ⇒ il motivo dell'API come testo semplice. API non raggiungibile o altro ⇒ 503 in parole.
 */
export async function pdfProxyResponse(upstream: Response | null, loginUrl: URL): Promise<Response> {
  if (upstream === null) return textResponse(503, 'Servizio non raggiungibile: il PDF non è disponibile in questo momento. Riprova tra poco.');
  if (upstream.status === 401) return Response.redirect(loginUrl, 303);
  if (upstream.status === 404) return textResponse(404, 'PDF non trovato.');
  if (upstream.status === 422) {
    const message = await apiMessage(upstream);
    return textResponse(422, `Il PDF non si può generare${message ? `: ${message}` : '.'}`);
  }
  const type = upstream.headers.get('content-type') ?? '';
  if (upstream.status !== 200 || !type.startsWith('application/pdf') || upstream.body === null) {
    return textResponse(503, 'Servizio non raggiungibile: il PDF non è disponibile in questo momento. Riprova tra poco.');
  }
  const filename = safeFilename(upstream.headers.get('content-disposition'));
  return new Response(upstream.body, {
    status: 200,
    headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${filename}"`, ...NO_STORE },
  });
}

/** 404 per un percorso con un identificativo non valido, senza chiamare l'API. */
export const pdfNotFound = (): Response => textResponse(404, 'PDF non trovato.');
