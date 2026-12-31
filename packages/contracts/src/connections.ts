import { z } from 'zod';
import { CALENDAR_OUTCOME_CODES, type CalendarOutcomeCode } from './calendar.js';
import { IMPORT_OUTCOME_CODES, type ImportOutcomeCode } from './imports.js';
import { MAIL_OUTCOME_CODES, type MailOutcomeCode } from './mail.js';
import { DATA_READ_KEY_VALUES } from './scheduled-reads.js';

// ---------------------------------------------------------------------------------------------------------------
// Collegamenti da rinnovare (puntata 97)
// ---------------------------------------------------------------------------------------------------------------
// Un servizio può rifiutare le credenziali salvate nel worker: da quel momento ogni tentativo fallisce finché il
// proprietario non rifà il consenso o cambia il token. Qui si dice quali codici vogliono dire questo. Lo stato si calcola
// alla lettura dagli esiti già registrati (`connectionHealth` di core): nessuna chiamata di prova, nulla di salvato.

/** Collegamenti (copia di `CONNECTION_KEYS` di `@iconweave/core`, controllata da una prova). */
export const CONNECTION_KEY_VALUES = ['calendar', 'mail', 'fatture_in_cloud', 'mail_send', 'fic_write'] as const;
export type ConnectionKeyValue = (typeof CONNECTION_KEY_VALUES)[number];

/** Effetto di un codice d'errore sulle credenziali: le rifiuta, oppure non dice nulla. */
export type ConnectionFailureEffect = 'refused' | 'neutral';

/** Codici con cui il fornitore d'invio di Gmail chiude un'azione (all'inizio di `last_error` nel registro). */
export const MAIL_SEND_ERROR_CODES = [
  'NOT_CONFIGURED',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'MAILBOX_MISMATCH',
  'RATE_LIMITED',
  'NOT_SENT',
  'NETWORK',
  'TIMEOUT',
  'SERVER_ERROR',
  'RESPONSE_INVALID',
  'REQUEST_REJECTED',
  'ATTACHMENT_UNAVAILABLE',
] as const;
export type MailSendErrorCode = (typeof MAIL_SEND_ERROR_CODES)[number];

/** Codici con cui il fornitore di scrittura di Fatture in Cloud chiude un'azione. */
export const FIC_WRITE_ERROR_CODES = [
  'NOT_CONFIGURED',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'DOCUMENT_NOT_FOUND',
  'FIC_DOCUMENT_CHANGED',
  'RATE_LIMITED',
  'NOT_SENT',
  'NETWORK',
  'TIMEOUT',
  'SERVER_ERROR',
  'READ_FAILED',
  'RESPONSE_INVALID',
  'REQUEST_REJECTED',
  'WRITE_NOT_CONFIRMED',
] as const;
export type FicWriteErrorCode = (typeof FIC_WRITE_ERROR_CODES)[number];

// Classificazione esaustiva: un codice nuovo in uno degli elenchi non compila finché non si decide. `neutral` nel dubbio:
// rete, limiti (anche quello contato qui, prima di chiamare), errori del servizio, interruzioni del worker, permesso
// negato dal Governor e configurazione mancante non dicono se le credenziali salvate sono ancora buone.
const COMMON_NEUTRAL = {
  NOT_CONFIGURED: 'neutral',
  RATE_LIMITED: 'neutral',
  // richiesta mai partita (puntata 112): la rete, non le credenziali
  NOT_SENT: 'neutral',
  NETWORK: 'neutral',
  TIMEOUT: 'neutral',
  SERVER_ERROR: 'neutral',
  RESPONSE_INVALID: 'neutral',
  REQUEST_REJECTED: 'neutral',
} as const satisfies Record<string, ConnectionFailureEffect>;

const RUN_NEUTRAL = {
  ...COMMON_NEUTRAL,
  DENIED: 'neutral',
  ALREADY_RUNNING: 'neutral',
  INTERNAL: 'neutral',
  WORKER_STOPPED: 'neutral',
  WORKER_LOST: 'neutral',
  // interrotta dal sonno del computer (puntata 107): non dice nulla sulle credenziali
  SYSTEM_SLEPT: 'neutral',
} as const satisfies Record<string, ConnectionFailureEffect>;

export const CALENDAR_OUTCOME_EFFECT: Readonly<Record<CalendarOutcomeCode, ConnectionFailureEffect>> = Object.freeze({
  ...RUN_NEUTRAL,
  UNAUTHORIZED: 'refused',
  FORBIDDEN: 'refused',
  CALENDAR_NOT_FOUND: 'refused',
  UNCERTAIN: 'neutral',
});

export const MAIL_OUTCOME_EFFECT: Readonly<Record<MailOutcomeCode, ConnectionFailureEffect>> = Object.freeze({
  ...RUN_NEUTRAL,
  UNAUTHORIZED: 'refused',
  FORBIDDEN: 'refused',
  MAILBOX_MISMATCH: 'refused',
});

export const IMPORT_OUTCOME_EFFECT: Readonly<Record<ImportOutcomeCode, ConnectionFailureEffect>> = Object.freeze({
  ...RUN_NEUTRAL,
  UNAUTHORIZED: 'refused',
  FORBIDDEN: 'refused',
});

/** Invio: il 403 di Gmail riguarda il permesso o l'app intera, mai una sola email (i limiti hanno il loro codice). */
export const MAIL_SEND_ERROR_EFFECT: Readonly<Record<MailSendErrorCode, ConnectionFailureEffect>> = Object.freeze({
  ...COMMON_NEUTRAL,
  UNAUTHORIZED: 'refused',
  FORBIDDEN: 'refused',
  MAILBOX_MISMATCH: 'refused',
  ATTACHMENT_UNAVAILABLE: 'neutral',
});

/**
 * Scrittura su Fatture in Cloud: solo il 401. Il 403 dipende dal tipo di documento (permessi distinti per fatture, note di
 * credito e documenti ricevuti), quindi un solo documento rifiutato non vuol dire che il token vada rifatto.
 */
export const FIC_WRITE_ERROR_EFFECT: Readonly<Record<FicWriteErrorCode, ConnectionFailureEffect>> = Object.freeze({
  ...COMMON_NEUTRAL,
  UNAUTHORIZED: 'refused',
  FORBIDDEN: 'neutral',
  DOCUMENT_NOT_FOUND: 'neutral',
  FIC_DOCUMENT_CHANGED: 'neutral',
  READ_FAILED: 'neutral',
  WRITE_NOT_CONFIRMED: 'neutral',
});

const refusedOf = <Code extends string>(codes: readonly Code[], effect: Readonly<Record<Code, ConnectionFailureEffect>>): readonly Code[] =>
  Object.freeze(codes.filter((code) => effect[code] === 'refused'));

/** Codici che vogliono dire «credenziali rifiutate», per collegamento. Un codice che non c'è non dice nulla. */
export const CONNECTION_REFUSED_CODES: Readonly<Record<ConnectionKeyValue, readonly string[]>> = Object.freeze({
  calendar: refusedOf(CALENDAR_OUTCOME_CODES, CALENDAR_OUTCOME_EFFECT),
  mail: refusedOf(MAIL_OUTCOME_CODES, MAIL_OUTCOME_EFFECT),
  fatture_in_cloud: refusedOf(IMPORT_OUTCOME_CODES, IMPORT_OUTCOME_EFFECT),
  mail_send: refusedOf(MAIL_SEND_ERROR_CODES, MAIL_SEND_ERROR_EFFECT),
  fic_write: refusedOf(FIC_WRITE_ERROR_CODES, FIC_WRITE_ERROR_EFFECT),
});

/**
 * Stato di un collegamento: da rinnovare (l'ultimo esito utile è un rifiuto), funzionante (l'ultimo è riuscito), non noto
 * (nessun esito dice qualcosa delle credenziali).
 */
export const CONNECTION_STATES = ['to_renew', 'working', 'unknown'] as const;
export type ConnectionState = (typeof CONNECTION_STATES)[number];

const instant = z.iso.datetime();

export const connectionHealthResponseSchema = z.strictObject({
  connection: z.enum(CONNECTION_KEY_VALUES),
  state: z.enum(CONNECTION_STATES),
  /** Primo rifiuto della serie in corso; null se non è da rinnovare. */
  since: instant.nullable(),
  /** Ultimo rifiuto della serie in corso. */
  lastRefusedAt: instant.nullable(),
  /** Tentativi rifiutati di fila nella serie in corso; 0 se non è da rinnovare. */
  attempts: z.int().nonnegative(),
  /** Codice dell'ultimo rifiuto della serie in corso. */
  lastCode: z.string().nullable(),
  /** Ultimo esito riuscito, se c'è mai stato. */
  lastWorkedAt: instant.nullable(),
});
export type ConnectionHealthResponse = z.infer<typeof connectionHealthResponseSchema>;

/**
 * Età di una lettura (puntata 101): `stale` oltre `DATA_STALE_HOURS` di core dall'ultima riuscita, `never` se non ce n'è
 * stata nessuna. Non è lo stato delle credenziali: con le credenziali buone i dati invecchiano lo stesso a worker spento.
 */
export const DATA_AGE_STATES = ['never', 'fresh', 'stale'] as const;
export const dataReadResponseSchema = z.strictObject({
  read: z.enum(DATA_READ_KEY_VALUES),
  state: z.enum(DATA_AGE_STATES),
  /** Fine dell'ultima lettura riuscita; null se mai. */
  lastSucceededAt: instant.nullable(),
  /** Giorni di calendario a Roma da allora; null se mai. */
  days: z.int().nonnegative().nullable(),
});
export type DataReadResponse = z.infer<typeof dataReadResponseSchema>;

/** `GET /connections`: tutti i collegamenti, nell'ordine di `CONNECTION_KEY_VALUES`, e l'età dei dati letti. */
export const connectionsResponseSchema = z.strictObject({
  now: instant,
  toRenew: z.int().nonnegative(),
  connections: z.array(connectionHealthResponseSchema),
  /** Nell'ordine di `DATA_READ_KEY_VALUES`. */
  reads: z.array(dataReadResponseSchema),
});
export type ConnectionsResponse = z.infer<typeof connectionsResponseSchema>;
