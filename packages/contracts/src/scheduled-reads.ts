import { CALENDAR_OUTCOME_CODES, type CalendarOutcomeCode } from './calendar.js';
import type { ConnectionKeyValue } from './connections.js';
import { IMPORT_OUTCOME_CODES, type ImportOutcomeCode } from './imports.js';
import { MAIL_OUTCOME_CODES, type MailOutcomeCode } from './mail.js';

// ---------------------------------------------------------------------------------------------------------------
// Letture pianificate (puntata 101)
// ---------------------------------------------------------------------------------------------------------------
// Un solo giro del worker, ogni minuto, guarda per ciascun servizio l'ultima ora prevista e accoda la lettura ancora
// dovuta. La regola è in `scheduled-read-rules` di core; qui la coda del giro e che cosa fare dopo ogni codice d'esito.

/** Coda del giro. `stately`: al più un giro in corso e uno in attesa; un giro perso lo recupera il successivo. */
export const SCHEDULED_READS_QUEUE = 'scheduled-reads-tick';
export const SCHEDULED_READS_CRON = '* * * * *';
export const SCHEDULED_READS_QUEUE_OPTIONS = { policy: 'stately', retryLimit: 0, expireInSeconds: 300 } as const;

/** Dopo un tentativo pianificato non riuscito: si riprova fra poco, oppure niente fino al turno dopo. */
export type ReadFailureEffect = 'retry' | 'stop';

// Classificazione esaustiva: un codice nuovo in uno degli elenchi non compila finché non si decide. `stop` nel dubbio.
const RUN_EFFECT = {
  // passano da soli: la rete al risveglio, il servizio, il worker riavviato
  NETWORK: 'retry',
  TIMEOUT: 'retry',
  SERVER_ERROR: 'retry',
  WORKER_STOPPED: 'retry',
  WORKER_LOST: 'retry',
  // Esecuzione abbandonata (il computer si è addormentato a metà) o errore imprevisto, per esempio il database. Il codice
  // non li distingue: le letture sono ripetibili e i tentativi pochi, quindi riprovare non fa danni.
  INTERNAL: 'retry',
  // aspettano il proprietario
  NOT_CONFIGURED: 'stop',
  DENIED: 'stop',
  UNAUTHORIZED: 'stop',
  FORBIDDEN: 'stop',
  REQUEST_REJECTED: 'stop',
  // il servizio ha chiesto di aspettare, e dentro l'esecuzione si è già aspettato
  RATE_LIMITED: 'stop',
  // la stessa risposta tornerebbe uguale
  RESPONSE_INVALID: 'stop',
  // un'altra lettura era già in corso
  ALREADY_RUNNING: 'stop',
} as const satisfies Record<string, ReadFailureEffect>;

export const IMPORT_FAILURE_EFFECT: Readonly<Record<ImportOutcomeCode, ReadFailureEffect>> = Object.freeze({ ...RUN_EFFECT });

export const MAIL_FAILURE_EFFECT: Readonly<Record<MailOutcomeCode, ReadFailureEffect>> = Object.freeze({
  ...RUN_EFFECT,
  MAILBOX_MISMATCH: 'stop',
});

export const CALENDAR_FAILURE_EFFECT: Readonly<Record<CalendarOutcomeCode, ReadFailureEffect>> = Object.freeze({
  ...RUN_EFFECT,
  CALENDAR_NOT_FOUND: 'stop',
  // scrittura dall'esito incerto: si chiarisce con la prova, non riprovando a raffica
  UNCERTAIN: 'stop',
});

const retryOf = <Code extends string>(codes: readonly Code[], effect: Readonly<Record<Code, ReadFailureEffect>>): readonly Code[] =>
  Object.freeze(codes.filter((code) => effect[code] === 'retry'));

/** Servizi con una lettura pianificata. */
export const SCHEDULED_READ_SERVICES = ['fatture_in_cloud', 'mail', 'calendar'] as const;
export type ScheduledReadService = (typeof SCHEDULED_READ_SERVICES)[number];

/** Codici dopo i quali si riprova, per servizio. Un codice che non c'è ferma il turno. */
export const READ_RETRY_CODES: Readonly<Record<ScheduledReadService, readonly string[]>> = Object.freeze({
  fatture_in_cloud: retryOf(IMPORT_OUTCOME_CODES, IMPORT_FAILURE_EFFECT),
  mail: retryOf(MAIL_OUTCOME_CODES, MAIL_FAILURE_EFFECT),
  calendar: retryOf(CALENDAR_OUTCOME_CODES, CALENDAR_FAILURE_EFFECT),
});

/** Letture di cui si dice l'età (copia di `DATA_READ_KEYS` di `@iconweave/core`, controllata da una prova). */
export const DATA_READ_KEY_VALUES = ['fatture_in_cloud', 'mail_leads', 'mail_f24', 'calendar'] as const;
export type DataReadKeyValue = (typeof DATA_READ_KEY_VALUES)[number];

/** Collegamento di ciascuna lettura: se è da rinnovare, lo dice già la sua fascia. */
export const DATA_READ_CONNECTION = {
  fatture_in_cloud: 'fatture_in_cloud',
  mail_leads: 'mail',
  mail_f24: 'mail',
  calendar: 'calendar',
} as const satisfies Record<DataReadKeyValue, ConnectionKeyValue>;
