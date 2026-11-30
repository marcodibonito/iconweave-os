import { DOMAIN_EVENTS_CHANNEL, type DomainEventTopic, isDomainEventTopic } from '@iconweave/contracts';
import { and, asc, eq, gt, max } from 'drizzle-orm';
import postgres from 'postgres';
import { domainEvents } from './generated/schema.js';
import type { Database } from './index.js';

// Eventi di dominio (migrazione 0061): letture per il distributore dell'API e ascolto delle notifiche. Gli eventi li
// scrivono solo i trigger del database; qui si leggono e basta. Nessun contenuto: argomento, tipo ed eventuale
// identificativo dell'entità, ora.

export interface DomainEventRow {
  id: number;
  organizationId: string;
  topic: DomainEventTopic;
  entityType: string;
  entityId: string | null;
  /** ISO 8601. */
  occurredAt: string;
}

type Reader = Pick<Database, 'select'>;

const columns = {
  id: domainEvents.id,
  organizationId: domainEvents.organizationId,
  topic: domainEvents.topic,
  entityType: domainEvents.entityType,
  entityId: domainEvents.entityId,
  occurredAt: domainEvents.occurredAt,
};

function toRow(row: {
  id: number;
  organizationId: string;
  topic: string;
  entityType: string;
  entityId: string | null;
  occurredAt: string;
}): DomainEventRow | null {
  // L'argomento lo impone il CHECK del database; un valore sconosciuto (database più nuovo del codice) si scarta.
  if (!isDomainEventTopic(row.topic)) return null;
  return {
    id: Number(row.id),
    organizationId: row.organizationId,
    topic: row.topic,
    entityType: row.entityType,
    entityId: row.entityId,
    occurredAt: new Date(row.occurredAt).toISOString(),
  };
}

/** Un evento per identificativo (qualunque azienda: chi lo usa lo smista per azienda). */
export async function readDomainEventById(db: Reader, id: number): Promise<DomainEventRow | null> {
  const [row] = await db.select(columns).from(domainEvents).where(eq(domainEvents.id, id)).limit(1);
  return row ? toRow(row) : null;
}

/**
 * Eventi dopo un identificativo, in ordine crescente, al più `limit`. Con `organizationId` solo quelli dell'azienda
 * (ripresa di un flusso), senza tutti (recupero del distributore dopo un'interruzione dell'ascolto).
 */
export async function readDomainEventsAfter(
  db: Reader,
  input: { afterId: number; limit: number; organizationId?: string },
): Promise<DomainEventRow[]> {
  const where =
    input.organizationId === undefined
      ? gt(domainEvents.id, input.afterId)
      : and(eq(domainEvents.organizationId, input.organizationId), gt(domainEvents.id, input.afterId));
  const rows = await db.select(columns).from(domainEvents).where(where).orderBy(asc(domainEvents.id)).limit(input.limit);
  return rows.map(toRow).filter((row): row is DomainEventRow => row !== null);
}

/** Identificativo più alto, di tutte le aziende o di una sola; 0 se non ce ne sono. */
export async function readLastDomainEventId(db: Reader, organizationId?: string): Promise<number> {
  const query = db.select({ last: max(domainEvents.id) }).from(domainEvents);
  const [row] = await (organizationId === undefined ? query : query.where(eq(domainEvents.organizationId, organizationId)));
  return row?.last === null || row?.last === undefined ? 0 : Number(row.last);
}

export interface DomainEventListener {
  /** Chiude la connessione dell'ascolto. */
  close: () => Promise<void>;
}

export interface DomainEventListenerOptions {
  /** Chiamata con l'identificativo di ogni evento notificato (solo dopo il commit della transazione che l'ha scritto). */
  onEventId: (id: number) => void;
  /**
   * Chiamata quando l'ascolto è attivo: la prima volta e dopo ogni ritorno della connessione. Chi ascolta recupera qui
   * gli eventi persi mentre l'ascolto era fermo.
   */
  onListen: () => void;
  /** Secondi massimi per aprire la connessione. */
  connectTimeoutSeconds?: number;
  /** Attesa (secondi) prima del tentativo numero `retries` dopo un errore di connessione. */
  backoff?: (retries: number) => number;
}

/**
 * Apre l'ascolto `LISTEN iconweave_domain_events` su una connessione dedicata. Dopo un'interruzione il driver rifà da
 * solo l'ascolto e richiama `onListen`. Se il primo ascolto non riesce (database non raggiungibile) la promessa
 * rifiuta: chi chiama riprova.
 */
export async function listenDomainEvents(url: string, options: DomainEventListenerOptions): Promise<DomainEventListener> {
  const client = postgres(url, {
    max: 1,
    onnotice: () => undefined,
    ...(options.connectTimeoutSeconds === undefined ? {} : { connect_timeout: options.connectTimeoutSeconds }),
    ...(options.backoff === undefined ? {} : { backoff: options.backoff }),
  });
  try {
    await client.listen(
      DOMAIN_EVENTS_CHANNEL,
      (payload) => {
        const id = Number(payload);
        if (Number.isSafeInteger(id) && id > 0) options.onEventId(id);
      },
      options.onListen,
    );
  } catch (error) {
    await client.end({ timeout: 0 }).catch(() => undefined);
    throw error;
  }
  return { close: () => client.end({ timeout: 0 }) };
}
