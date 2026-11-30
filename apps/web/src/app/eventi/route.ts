// Flusso degli eventi in tempo reale (puntata 63): tramite verso `GET /api/v1/events/stream`, con il cookie di sessione
// e `Last-Event-ID` inoltrati. Nessuna logica di dominio, nessuna cache, solo GET; il corpo passa in streaming così come
// arriva (regole in lib/event-proxy.ts). Il proxy chiede la sessione come per ogni pagina riservata; l'API la verifica,
// la ricontrolla mentre il flusso è aperto e manda solo gli eventi dell'azienda della sessione.
import { apiWithSession } from '../../lib/api';
import { eventProxyResponse, openEventStream } from '../../lib/event-proxy';

export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<Response> {
  const upstream = await openEventStream(request, apiWithSession);
  return eventProxyResponse(upstream);
}
