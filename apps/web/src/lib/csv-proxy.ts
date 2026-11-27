// Inoltro del CSV del bilancio gestionale dal browser all'API (puntata 60), come i PDF dell'offerta (lib/pdf-proxy.ts):
// la route `/bilancio/csv` è un tramite e basta. Nessuna logica di dominio, nessuna cache, solo GET; inoltra il cookie di
// sessione e restituisce i byte dell'API così come arrivano. Qui le parti pure: quale richiesta fare e come tradurne la
// risposta.

/** `GET /management-accounts/export.csv`, con l'anno dell'indirizzo (`?anno=AAAA`) se ha quattro cifre. */
export function managementCsvRequest(searchParams: URLSearchParams): string {
  const year = searchParams.get('anno')?.trim() ?? '';
  return /^\d{4}$/.test(year) ? `/management-accounts/export.csv?year=${year}` : '/management-accounts/export.csv';
}

const NO_STORE = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } as const;
const FILENAME = /^bilancio-gestionale-\d{4}\.csv$/;

function textResponse(status: number, text: string): Response {
  return new Response(text, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', ...NO_STORE } });
}

/** Nome del file dalla `Content-Disposition` dell'API, solo se nella forma ammessa; altrimenti un nome fisso. */
export function safeCsvFilename(disposition: string | null): string {
  const name = disposition ? /filename="([^"]*)"/.exec(disposition)?.[1] : undefined;
  return name && FILENAME.test(name) ? name : 'bilancio-gestionale.csv';
}

const UNAVAILABLE = 'Servizio non raggiungibile: il CSV non è disponibile in questo momento. Riprova tra poco.';

/** Risposta per il browser: 200 con un CSV ⇒ i byte come sono, `attachment`, mai in cache; 401 ⇒ all'accesso; 400 ⇒ anno. */
export async function csvProxyResponse(upstream: Response | null, loginUrl: URL): Promise<Response> {
  if (upstream === null) return textResponse(503, UNAVAILABLE);
  if (upstream.status === 401) return Response.redirect(loginUrl, 303);
  if (upstream.status === 400) return textResponse(400, 'Anno non valido: dal 2000 al 2099.');
  const type = upstream.headers.get('content-type') ?? '';
  if (upstream.status !== 200 || !type.startsWith('text/csv') || upstream.body === null) return textResponse(503, UNAVAILABLE);
  const filename = safeCsvFilename(upstream.headers.get('content-disposition'));
  return new Response(upstream.body, {
    status: 200,
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${filename}"`, ...NO_STORE },
  });
}
