import { z } from 'zod';

// Eventi di dominio per gli aggiornamenti in tempo reale (puntata 63). Un evento è solo un segnale «qualcosa è cambiato
// qui»: argomento, tipo ed eventuale identificativo dell'entità, ora. Non porta contenuti: chi lo riceve rilegge i dati
// dall'API, che resta l'unica fonte. Li scrivono i trigger del database (migrazione 0061) nella stessa transazione del
// cambiamento; l'API li inoltra al browser con Server-Sent Events (`GET /api/v1/events/stream`).

/** Argomenti degli eventi: insieme chiuso, uguale al CHECK `domain_events_topic_ck` (una prova li confronta). */
export const DOMAIN_EVENT_TOPICS = [
  'approvals',
  'reports',
  'tasks',
  'ledger',
  'mail',
  'imports',
  'calendar',
  'notifications',
  'comparisons',
  'company',
  'initiatives',
  // backup e prove di ripristino (migrazione 0062)
  'backups',
  // pulizie e impostazioni della conservazione (migrazione 0064)
  'retention',
  // avvio e arresto ordinato del worker, uno per azienda (migrazione 0087)
  'worker',
] as const;
export type DomainEventTopic = (typeof DOMAIN_EVENT_TOPICS)[number];

export const domainEventTopicSchema = z.enum(DOMAIN_EVENT_TOPICS);

export function isDomainEventTopic(value: unknown): value is DomainEventTopic {
  return typeof value === 'string' && (DOMAIN_EVENT_TOPICS as readonly string[]).includes(value);
}

/** Forma del tipo dell'entità, uguale al CHECK `domain_events_entity_type_ck`. */
export const DOMAIN_EVENT_ENTITY_TYPE_PATTERN = /^[a-z_]{1,40}$/;

/** Evento inviato al browser (campo `data` dell'evento SSE `domain`). */
export const domainEventSchema = z
  .object({
    id: z.number().int().positive(),
    topic: domainEventTopicSchema,
    entityType: z.string().regex(DOMAIN_EVENT_ENTITY_TYPE_PATTERN),
    entityId: z.uuid().nullable(),
    occurredAt: z.string(),
  })
  .strict();
export type DomainEventResponse = z.infer<typeof domainEventSchema>;

/** Nome dell'evento SSE con un evento di dominio. */
export const EVENT_STREAM_DOMAIN_EVENT = 'domain';
/** Nome dell'evento SSE che chiede di rileggere la pagina intera (eventi persi oltre la ripresa, id non valido). */
export const EVENT_STREAM_RESET_EVENT = 'reset';

/** Canale di `pg_notify` dei trigger (il messaggio è il solo identificativo dell'evento, come testo). */
export const DOMAIN_EVENTS_CHANNEL = 'iconweave_domain_events';

/** Eventi persi che il flusso riprende con `Last-Event-ID`; oltre, un evento `reset`. */
export const EVENT_STREAM_REPLAY_MAX = 500;
/** Commento di mantenimento (`: keepalive`), perché proxy e browser non chiudano un flusso fermo. */
export const EVENT_STREAM_KEEPALIVE_MS = 25_000;
/** Flussi aperti al più per sessione (schede del browser); oltre ⇒ 429 `EVENT_STREAM_LIMIT`. Proposto. */
export const EVENT_STREAM_MAX_PER_SESSION = 6;
/** Ogni quanto il flusso ricontrolla la sessione: scaduta o chiusa con «Esci» ⇒ il flusso si chiude. */
export const EVENT_STREAM_SESSION_CHECK_MS = 60_000;
/** Attesa che il browser usa prima di riconnettersi (campo `retry:` iniziale). */
export const EVENT_STREAM_RETRY_MS = 5_000;

/** Codice d'errore del tetto dei flussi per sessione. */
export const EVENT_STREAM_LIMIT_CODE = 'EVENT_STREAM_LIMIT';

/**
 * Legge l'identificativo da cui riprendere (`Last-Event-ID` o `?lastEventId=`): intero positivo in cifre decimali,
 * senza zeri in testa, al più 16 cifre (sempre un intero sicuro). Assente ⇒ `null`; presente ma non
 * valido ⇒ `'invalid'` (il flusso manda `reset`).
 */
export function parseLastEventId(value: string | null | undefined): number | null | 'invalid' {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  if (trimmed === '') return null;
  if (!/^[1-9]\d{0,15}$/.test(trimmed)) return 'invalid';
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) ? parsed : 'invalid';
}
