// Inoltro del flusso degli eventi in tempo reale dal browser all'API (puntata 63), come i PDF dell'offerta
// (lib/pdf-proxy.ts): la route `/eventi` è un tramite e basta. Nessuna logica di dominio, nessuna cache, solo GET;
// inoltra il cookie di sessione e `Last-Event-ID` e restituisce il corpo dell'API in streaming, senza leggerlo né
// trattenerlo. Qui le parti pure: quali intestazioni inoltrare, come aprire la richiesta e come tradurne la risposta.

/** Indirizzo del flusso nell'API (sotto `/api/v1`). */
export const EVENT_STREAM_API_PATH = '/events/stream';

/** Tempo massimo per avere le intestazioni dall'API; dopo, il flusso resta aperto senza limite. */
export const EVENT_STREAM_CONNECT_TIMEOUT_MS = 5000;

/** `Last-Event-ID` del browser: inoltrato solo se breve e di caratteri visibili (lo controlla poi l'API). */
const LAST_EVENT_ID = /^[\x21-\x7e]{1,40}$/;

/** Intestazioni per l'API: solo `Last-Event-ID` (il cookie lo aggiunge `apiWithSession`) e il tipo atteso. */
export function eventStreamHeaders(incoming: Headers): Headers {
  const headers = new Headers({ accept: 'text/event-stream' });
  const lastEventId = incoming.get('last-event-id')?.trim();
  if (lastEventId && LAST_EVENT_ID.test(lastEventId)) headers.set('last-event-id', lastEventId);
  return headers;
}

export type EventStreamFetcher = (path: string, init: RequestInit) => Promise<Response>;

/**
 * Apre la richiesta all'API. Il segnale si interrompe quando il browser chiude (così l'API chiude il suo flusso) o se
 * le intestazioni non arrivano entro il tempo massimo; il tempo massimo non vale più una volta aperto il flusso.
 * Errore di rete o tempo scaduto ⇒ null.
 */
export async function openEventStream(
  request: Pick<Request, 'headers' | 'signal'>,
  fetcher: EventStreamFetcher,
  connectTimeoutMs: number = EVENT_STREAM_CONNECT_TIMEOUT_MS,
): Promise<Response | null> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (request.signal.aborted) return null;
  request.signal.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, connectTimeoutMs);
  try {
    return await fetcher(EVENT_STREAM_API_PATH, { method: 'GET', headers: eventStreamHeaders(request.headers), signal: controller.signal });
  } catch {
    request.signal.removeEventListener('abort', abort);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const NO_CACHE = { 'Cache-Control': 'no-cache, no-transform', 'X-Content-Type-Options': 'nosniff' } as const;

function textResponse(status: number, text: string): Response {
  return new Response(text, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', ...NO_CACHE } });
}

const UNAVAILABLE = 'Aggiornamenti in tempo reale non disponibili in questo momento.';

/**
 * Risposta per il browser. 200 con un flusso SSE ⇒ il corpo dell'API così com'è, mai in cache né compresso
 * (`no-transform`), senza buffer dei proxy (`X-Accel-Buffering: no`). 401 ⇒ 401 (niente rinvio all'accesso: un
 * `EventSource` non lo seguirebbe; l'interfaccia passa alla riserva e la pagina dirà della sessione). 429 ⇒ 429.
 * API non raggiungibile o altro ⇒ 503. In ogni caso diverso da 200 il browser non riprova da solo.
 */
export function eventProxyResponse(upstream: Response | null): Response {
  if (upstream === null) return textResponse(503, UNAVAILABLE);
  const type = upstream.headers.get('content-type') ?? '';
  const passes = upstream.status === 200 && type.startsWith('text/event-stream') && upstream.body !== null;
  // un corpo che non si inoltra si chiude subito: la connessione verso l'API non resta appesa
  if (!passes) void upstream.body?.cancel().catch(() => undefined);
  if (upstream.status === 401) return textResponse(401, 'Sessione assente o scaduta.');
  if (upstream.status === 429) return textResponse(429, 'Troppi aggiornamenti in tempo reale aperti: chiudi qualche scheda.');
  if (!passes) return textResponse(503, UNAVAILABLE);
  return new Response(upstream.body, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'X-Accel-Buffering': 'no', ...NO_CACHE },
  });
}
