import { type DomainEventResponse, EVENT_STREAM_DOMAIN_EVENT, EVENT_STREAM_RESET_EVENT } from '@iconweave/contracts';
import type { DomainEventRow } from '@iconweave/database';

// Righe del protocollo Server-Sent Events (WHATWG HTML, «Server-sent events»). Funzioni pure: il controller le scrive
// sulla risposta così come sono. Ogni blocco finisce con una riga vuota.

/** Evento inviato al browser: mai l'azienda (la sa già), solo argomento, tipo, entità e ora. */
export function toDomainEventResponse(row: DomainEventRow): DomainEventResponse {
  return { id: row.id, topic: row.topic, entityType: row.entityType, entityId: row.entityId, occurredAt: row.occurredAt };
}

/** Un evento di dominio: `id` (ripresa con `Last-Event-ID`), `event: domain`, JSON su una riga. */
export function sseDomainEvent(row: DomainEventRow): string {
  return `id: ${row.id}\nevent: ${EVENT_STREAM_DOMAIN_EVENT}\ndata: ${JSON.stringify(toDomainEventResponse(row))}\n\n`;
}

/**
 * Identificativo da cui ripartire: `id: N`; con 0 (nessun evento) `id:` vuoto, che per il protocollo azzera l'ultimo
 * identificativo del browser (così la riconnessione non manda un `Last-Event-ID` non valido).
 */
const idLine = (id: number) => (id > 0 ? `id: ${id}` : 'id:');

/** Flusso pronto: porta l'identificativo da cui una riconnessione riprenderà, anche se non è arrivato nessun evento. */
export function sseReady(lastId: number): string {
  return `${idLine(lastId)}\nevent: ready\ndata: {}\n\n`;
}

/** La pagina va riletta per intero (eventi persi oltre la ripresa, identificativo non valido). */
export function sseReset(lastId: number): string {
  return `${idLine(lastId)}\nevent: ${EVENT_STREAM_RESET_EVENT}\ndata: {}\n\n`;
}

/** Attesa del browser prima di riconnettersi. */
export function sseRetry(ms: number): string {
  return `retry: ${Math.max(0, Math.trunc(ms))}\n\n`;
}

/** Commento di mantenimento: il browser lo ignora, proxy e connessione restano attivi. */
export const SSE_KEEPALIVE = ': keepalive\n\n';
