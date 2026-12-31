import { z } from 'zod';
import { idSchema, listQueryShape } from './common.js';
import type { DeadlineKind, DeadlineStatus } from './deadlines.js';
import type { ImportPermissionCheck } from './imports.js';

// ---------------------------------------------------------------------------------------------------------------
// Calendario delle scadenze (Google Calendar): sincronizzazione dallo scadenzario al calendario dedicato
// ---------------------------------------------------------------------------------------------------------------

/**
 * Risorsa nel payload valutato dal Governor: un nome per «il calendario dedicato configurato nel worker».
 * L'identificativo vero (`GCAL_CALENDAR_ID`) resta nel worker e non entra in payload, audit, registro o risposte.
 */
export const CALENDAR_RESOURCE = 'calendar:scadenze';

/** Agente di sistema a nome del quale il worker legge e scrive (delega L1 del proprietario, decisione C08). */
export const CALENDAR_AGENT_KEY = 'cfo';

/** Letture (L0): il solo calendario dedicato, per confrontarlo con lo scadenzario. */
export const CALENDAR_READ_OPERATIONS = ['calendar.events.list', 'calendar.event.get'] as const;
/** Scritture (L1 senza invitati; con invitati sarebbero L2 e non partono). */
export const CALENDAR_WRITE_OPERATIONS = ['calendar.event.create', 'calendar.event.update', 'calendar.event.cancel'] as const;
/** Tutte le operazioni della sincronizzazione: le capability da concedere all'agente. */
export const CALENDAR_OPERATIONS = [...CALENDAR_READ_OPERATIONS, ...CALENDAR_WRITE_OPERATIONS] as const;

/** Eventi per pagina di lettura: una pagina è una sola azione (sotto i 100 resta L0). */
export const CALENDAR_LIST_PAGE_SIZE = 100;

/** Origine della sincronizzazione: proprietario, pianificazione, dopo un'importazione, ripresa dopo il tetto. */
export const CALENDAR_SYNC_TRIGGERS = ['manual', 'schedule', 'import', 'resume'] as const;
export type CalendarSyncTrigger = (typeof CALENDAR_SYNC_TRIGGERS)[number];

export const CALENDAR_SYNC_STATUSES = ['queued', 'running', 'completed', 'failed', 'skipped'] as const;
export type CalendarSyncStatus = (typeof CALENDAR_SYNC_STATUSES)[number];

/** Esito di una sincronizzazione non completata o saltata. Il messaggio spiega in italiano, senza credenziali. */
export const CALENDAR_OUTCOME_CODES = [
  /** Nel `.env` del worker manca una tra GCAL_CLIENT_ID, GCAL_CLIENT_SECRET, GCAL_REFRESH_TOKEN, GCAL_CALENDAR_ID. */
  'NOT_CONFIGURED',
  /** Il Governor ha negato (codice della regola in `ruleCode`): permesso mancante, arresto di emergenza, … */
  'DENIED',
  /** Google ha rifiutato le credenziali: token di aggiornamento scaduto o revocato, client errato. */
  'UNAUTHORIZED',
  /** 403 senza limite: permesso diverso da calendar.app.created o app bloccata. */
  'FORBIDDEN',
  /** Il calendario dedicato non esiste più o non è stato creato da questa app. */
  'CALENDAR_NOT_FOUND',
  'RATE_LIMITED',
  /** Richiesta mai partita (connessione mai aperta, puntata 112): esito certo, nessun effetto. Passeggero. */
  'NOT_SENT',
  'NETWORK',
  'TIMEOUT',
  'SERVER_ERROR',
  'RESPONSE_INVALID',
  'REQUEST_REJECTED',
  /** Una scrittura ha esito incerto: sincronizzazione fermata, si chiarisce alla prossima leggendo l'evento. */
  'UNCERTAIN',
  'ALREADY_RUNNING',
  'INTERNAL',
  /** Chiusa dal worker al suo arresto ordinato (puntata 65). Se era pianificata si riprova (`READ_RETRY_CODES`). */
  'WORKER_STOPPED',
  /** L'istanza del worker che la eseguiva non dà più segni di vita (crash). Se era pianificata si riprova. */
  'WORKER_LOST',
  /**
   * Interrotta dal sonno del computer (puntata 107): l'esito sarebbe stato un errore passeggero e durante l'esecuzione il
   * computer ha dormito. Non conta tra i tentativi del turno, non avvisa e si riprova appena il computer è sveglio.
   */
  'SYSTEM_SLEPT',
] as const;
export type CalendarOutcomeCode = (typeof CALENDAR_OUTCOME_CODES)[number];

/** Avvisi della sincronizzazione: non la bloccano, vanno guardati. */
export const CALENDAR_WARNING_CODES = [
  /** Tetto di scritture per esecuzione raggiunto: le altre alla prossima (ripresa accodata). */
  'LIMIT_REACHED',
  /** Evento modificato, spostato o cancellato a mano: ripristinato com'è nello scadenzario. */
  'MANUAL_CHANGE_RESTORED',
  /** Esito incerto di una scrittura (UNKNOWN): nessuna nuova scrittura su quella scadenza finché non si chiarisce. */
  'ACTION_UNCERTAIN',
  /** Riconciliazione eseguita: l'esito incerto è stato chiarito con la lettura dell'evento (la prova è nel registro). */
  'ACTION_RECONCILED',
  /** La lettura dell'evento non ha chiarito l'esito: resta incerto. */
  'RECONCILIATION_INCONCLUSIVE',
  /** Un'altra esecuzione ha in mano la scrittura di questa scadenza. */
  'ACTION_IN_PROGRESS',
  /** L'identificativo dell'evento è occupato da un evento che non è di questa scadenza: nessuna scrittura. */
  'EVENT_ID_CONFLICT',
  /** Scrittura rifiutata con certezza dal calendario (nessun effetto). */
  'WRITE_FAILED',
  'WARNINGS_TRUNCATED',
] as const;
export type CalendarWarningCode = (typeof CALENDAR_WARNING_CODES)[number];

export interface CalendarWarning {
  code: CalendarWarningCode;
  message: string;
  /** Scadenza coinvolta, se c'è. */
  deadlineId: string | null;
}

export interface CalendarSyncCounts {
  /** Scadenze confrontate con il calendario (aperte, più quelle chiuse o annullate con un evento). */
  deadlinesExamined: number;
  eventsCreated: number;
  eventsUpdated: number;
  eventsCancelled: number;
  /** Già com'erano: nessuna scrittura. */
  eventsUnchanged: number;
  /** Modifiche manuali ripristinate (comprese nei creati o aggiornati o annullati). */
  manualChangesRestored: number;
  /** Esiti incerti chiariti con la lettura dell'evento. */
  actionsReconciled: number;
  /** Scadenze ferme per un esito incerto. */
  actionsUncertain: number;
  writeErrors: number;
  /** Scritture rimandate alla prossima esecuzione (tetto raggiunto). */
  writesDeferred: number;
}

export interface CalendarSyncRunResponse {
  id: string;
  agentKey: string;
  trigger: CalendarSyncTrigger;
  requestedBy: string | null;
  status: CalendarSyncStatus;
  outcomeCode: CalendarOutcomeCode | null;
  ruleCode: string | null;
  message: string | null;
  requestedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  counts: CalendarSyncCounts;
  warnings: CalendarWarning[];
}

export const calendarSyncListQuerySchema = z.strictObject({
  limit: listQueryShape.limit,
  offset: listQueryShape.offset,
  status: z.enum(CALENDAR_SYNC_STATUSES, 'Stato non valido: queued, running, completed, failed o skipped').optional(),
});
export type CalendarSyncListQuery = z.output<typeof calendarSyncListQuerySchema>;

/** Richiesta di sincronizzazione: nessun parametro (il perimetro lo decide lo scadenzario). */
export const calendarSyncEnqueueSchema = z
  .strictObject({})
  .optional()
  .transform(() => ({}));
export type CalendarSyncEnqueue = z.output<typeof calendarSyncEnqueueSchema>;

export interface CalendarSyncEnqueueResponse {
  run: CalendarSyncRunResponse;
  /** Vero se ce n'era già una accodata o in corso: è quella. */
  alreadyActive: boolean;
}

/**
 * Stato di una scadenza rispetto al calendario:
 * - `synced`: l'evento è com'è nello scadenzario (presente se aperta, annullato se chiusa o annullata);
 * - `to_write`: da scrivere (mai scritta, cambiata dopo l'ultima scrittura, scrittura in corso);
 * - `uncertain`: l'ultima scrittura ha esito incerto, si chiarisce leggendo l'evento; nessuna nuova scrittura intanto;
 * - `restored`: allineata dopo aver ripristinato una modifica fatta a mano sul calendario;
 * - `error`: scrittura rifiutata o identificativo occupato da un altro evento.
 */
export const CALENDAR_EVENT_STATES = ['synced', 'to_write', 'uncertain', 'restored', 'error'] as const;
export type CalendarEventState = (typeof CALENDAR_EVENT_STATES)[number];

/** Modifica fatta a mano sul calendario, ripristinata: spostato, modificato, cancellato, ricomparso dopo l'annullamento. */
export const CALENDAR_MANUAL_CHANGES = ['moved', 'modified', 'deleted', 'reappeared'] as const;
export type CalendarManualChangeKind = (typeof CALENDAR_MANUAL_CHANGES)[number];

export interface CalendarDeadlineStatusResponse {
  deadlineId: string;
  title: string;
  kind: DeadlineKind;
  dueOn: string;
  deadlineStatus: DeadlineStatus;
  /** Vero se la scadenza è aperta: il suo evento deve esserci; falso: deve essere annullato. */
  eventExpected: boolean;
  state: CalendarEventState;
  /** Identificativo dell'evento (derivato dalla scadenza), sul solo calendario dedicato. */
  eventId: string;
  /** Ultimo stato scritto con esito certo: `present`, `absent` (annullato) o null se mai scritto. */
  writtenState: 'present' | 'absent' | null;
  writtenAt: string | null;
  /** Ultima azione nel registro (`/ledger/{id}`), se c'è. */
  ledgerId: string | null;
  ledgerStatus: string | null;
  lastRunId: string | null;
  manualChange: { kind: CalendarManualChangeKind; detectedAt: string } | null;
  error: { code: string; message: string | null } | null;
}

export const calendarDeadlineListQuerySchema = z.strictObject({
  limit: listQueryShape.limit,
  offset: listQueryShape.offset,
  state: z.enum(CALENDAR_EVENT_STATES, 'Stato non valido: synced, to_write, uncertain, restored o error').optional(),
});
export type CalendarDeadlineListQuery = z.output<typeof calendarDeadlineListQuerySchema>;

/**
 * Stato del collegamento al calendario. L'API non conosce le credenziali né l'identificativo del calendario:
 * «configurato» si ricava dall'esito dell'ultima sincronizzazione arrivata al worker (`unknown` finché non ce n'è una).
 */
export interface CalendarConnectionResponse {
  resource: string;
  agentKey: string;
  configured: 'yes' | 'no' | 'unknown';
  /** Permessi dell'agente per ciascuna operazione (valutazione del Governor, senza eseguire). */
  permission: { allowed: boolean; checks: ImportPermissionCheck[] };
  lastRun: CalendarSyncRunResponse | null;
  activeRun: CalendarSyncRunResponse | null;
  /** Scadenze per stato rispetto al calendario. */
  summary: Record<CalendarEventState, number>;
}

// ---------------------------------------------------------------------------------------------------------------
// Coda dei lavori (pg-boss), condivisa tra API e worker
// ---------------------------------------------------------------------------------------------------------------

export const CALENDAR_SYNC_QUEUE = 'calendar-sync';
export const CALENDAR_SYNC_QUEUE_OPTIONS = { retryLimit: 2, retryDelay: 300, expireInSeconds: 3600 } as const;

/** Dati del lavoro: solo identificativi. Nessuna credenziale passa dalla coda. */
export const calendarSyncJobSchema = z.strictObject({ organizationId: idSchema, runId: idSchema });
export type CalendarSyncJob = z.output<typeof calendarSyncJobSchema>;

/** Oltre, una sincronizzazione in corso senza segni di vita si considera abbandonata. */
export const CALENDAR_RUN_STALE_SECONDS = 240;
export const CALENDAR_QUEUED_EXPIRY_SECONDS = 6 * 3600;
