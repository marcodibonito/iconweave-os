import { z } from 'zod';
import { idSchema, listQueryShape } from './common.js';

// ---------------------------------------------------------------------------------------------------------------
// Importazioni da servizi esterni (oggi solo Fatture in Cloud, in sola lettura)
// ---------------------------------------------------------------------------------------------------------------

export const IMPORT_SOURCES = ['fatture_in_cloud'] as const;
export type ImportSource = (typeof IMPORT_SOURCES)[number];

/** Chi l'ha avviata: il proprietario dalla dashboard o la pianificazione del worker. */
export const IMPORT_TRIGGERS = ['manual', 'schedule'] as const;
export type ImportTrigger = (typeof IMPORT_TRIGGERS)[number];

/**
 * - `queued`: accodata, il worker non l'ha ancora presa;
 * - `running`: in corso (una sola per azienda alla volta);
 * - `completed`: tutta la finestra letta (eventuali avvisi nell'elenco);
 * - `failed`: non completata (permesso mancante, collegamento non configurato, errore del servizio, …): ciò che è
 *   stato scritto prima resta valido, perché ogni documento si scrive in una transazione a sé;
 * - `skipped`: non eseguita perché un'altra importazione della stessa azienda era già in corso.
 */
export const IMPORT_STATUSES = ['queued', 'running', 'completed', 'failed', 'skipped'] as const;
export type ImportStatus = (typeof IMPORT_STATUSES)[number];

/** Esito di un'importazione non completata o saltata. Il messaggio spiega in italiano. */
export const IMPORT_OUTCOME_CODES = [
  /** Il worker non trova `FIC_ACCESS_TOKEN` o `FIC_COMPANY_ID`. */
  'NOT_CONFIGURED',
  /** Il Governor ha negato la lettura (codice della regola in `ruleCode`): permesso mancante, arresto di emergenza, … */
  'DENIED',
  /** 401: token non valido, scaduto o revocato, oppure azienda errata. */
  'UNAUTHORIZED',
  /** 403 senza attesa indicata: al token mancano i permessi di lettura, o la licenza è scaduta. */
  'FORBIDDEN',
  /** 429 o 403 con attesa: limiti del servizio, attesa oltre il tetto o tentativi finiti. */
  'RATE_LIMITED',
  /** Richiesta mai partita (connessione mai aperta, puntata 112): esito certo, nessun effetto. Passeggero. */
  'NOT_SENT',
  'NETWORK',
  'TIMEOUT',
  'SERVER_ERROR',
  'RESPONSE_INVALID',
  'REQUEST_REJECTED',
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
export type ImportOutcomeCode = (typeof IMPORT_OUTCOME_CODES)[number];

/** Avvisi dell'importazione: non la bloccano, vanno guardati. */
export const IMPORT_WARNING_CODES = [
  /** Documento non importato: importo non rappresentabile, rata senza identificativo, dati mancanti, … */
  'DOCUMENT_SKIPPED',
  /** La somma delle rate non coincide con il totale (né con il netto a pagare). */
  'PAYMENTS_TOTAL_MISMATCH',
  /** Documento già importato che il servizio non restituisce più nella finestra: non cancellato. */
  'DOCUMENT_MISSING',
  /** Cliente o fornitore creato dall'importazione. */
  'ENTITY_CREATED',
  /** Controparte senza identificativo né partita IVA: anagrafica dedicata al documento. */
  'ENTITY_WITHOUT_IDENTIFIER',
  /** Stessa partita IVA, identificativo di Fatture in Cloud diverso da quello già collegato. */
  'ENTITY_VAT_CONFLICT',
  /** Rata tornata da pagare dopo una chiusura: la scadenza chiusa resta chiusa. */
  'PAYMENT_REOPENED',
  /** L'elenco è cambiato durante la lettura: i documenti mancanti non sono stati verificati. */
  'LIST_CHANGED',
  /** Troppi avvisi: gli altri sono solo contati. */
  'WARNINGS_TRUNCATED',
  /** Conti di pagamento non letti (permesso mancante o errore): i documenti sono importati, i conti restano quelli di prima. */
  'PAYMENT_ACCOUNTS_NOT_READ',
  /** Categorie delle spese non lette (permesso mancante o errore): i documenti sono importati, le categorie restano quelle di prima. */
  'EXPENSE_CATEGORIES_NOT_READ',
  /** Indirizzi dei clienti non letti (permesso mancante o errore): i documenti sono importati, l'anagrafica resta com'è. */
  'CLIENT_EMAILS_NOT_READ',
  /** Indirizzi dei fornitori non letti (permesso mancante o errore): i documenti sono importati, l'anagrafica resta com'è. */
  'SUPPLIER_EMAILS_NOT_READ',
  /** Quante anagrafiche restano senza email perché il testo in Fatture in Cloud non è un indirizzo. */
  'CONTACT_EMAIL_INVALID',
  /** Quante restano senza email perché in Fatture in Cloud ce n'è più di una nello stesso campo. */
  'CONTACT_EMAIL_MULTIPLE',
  /** Quante restano senza email perché in Fatture in Cloud c'è solo la PEC, che non si usa per scrivere. */
  'CONTACT_EMAIL_ONLY_CERTIFIED',
] as const;
export type ImportWarningCode = (typeof IMPORT_WARNING_CODES)[number];

export interface ImportWarning {
  code: ImportWarningCode;
  message: string;
  /** Documento coinvolto: `issued:<id>` o `received:<id>` di Fatture in Cloud. */
  documentRef: string | null;
}

export interface ImportCounts {
  documentsRead: number;
  documentsCreated: number;
  documentsUpdated: number;
  documentsUnchanged: number;
  documentsSkipped: number;
  documentsMissing: number;
  paymentsRemoved: number;
  entitiesCreated: number;
  deadlinesCreated: number;
  deadlinesClosed: number;
  deadlinesCancelled: number;
  /** Email di clienti e fornitori riempite dall'anagrafica di Fatture in Cloud (solo dove mancavano). */
  emailsFilled: number;
}

export interface ImportRunResponse {
  id: string;
  source: ImportSource;
  trigger: ImportTrigger;
  /** Proprietario che l'ha chiesta; null per la pianificazione. */
  requestedBy: string | null;
  status: ImportStatus;
  outcomeCode: ImportOutcomeCode | null;
  /** Codice della regola del Governor, se ha negato. */
  ruleCode: string | null;
  /** Spiegazione dell'esito (mai credenziali). */
  message: string | null;
  /** Finestra importata: documenti con data da `windowFrom` a `windowTo` (giorno dell'esecuzione). */
  windowFrom: string | null;
  windowTo: string | null;
  requestedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  counts: ImportCounts;
  /** Vero se ha letto per intero l'elenco dei clienti di Fatture in Cloud con i loro indirizzi (falso prima della puntata 102). */
  clientEmailsRead: boolean;
  warnings: ImportWarning[];
}

export const importListQuerySchema = z.strictObject({
  limit: listQueryShape.limit,
  offset: listQueryShape.offset,
  status: z.enum(IMPORT_STATUSES, 'Stato non valido: queued, running, completed, failed o skipped').optional(),
  source: z.enum(IMPORT_SOURCES, 'Origine non valida').optional(),
});
export type ImportListQuery = z.output<typeof importListQuerySchema>;

/** Risposta alla richiesta di importazione: l'esecuzione accodata, o quella già attiva. */
export interface ImportEnqueueResponse {
  run: ImportRunResponse;
  /** Vero se c'era già un'importazione accodata o in corso: non se ne accoda un'altra. */
  alreadyActive: boolean;
}

/** Esito della valutazione del Governor (senza eseguire nulla) per una delle letture dell'importazione. */
export interface ImportPermissionCheck {
  operationType: string;
  allowed: boolean;
  ruleCode: string;
  reason: string;
}

/**
 * Stato del collegamento a Fatture in Cloud. L'API non conosce le credenziali: «configurato» si ricava dall'esito
 * dell'ultima importazione che ha raggiunto il worker (`unknown` finché non ce n'è una).
 */
export interface FicConnectionResponse {
  /** Risorsa che la capability deve ammettere (l'azienda configurata nel worker, senza il suo identificativo). */
  resource: string;
  agentKey: string;
  permission: { allowed: boolean; checks: ImportPermissionCheck[] };
  /** Letture facoltative dell'anagrafica (email di clienti e fornitori): se mancano, le fatture si importano lo stesso. */
  optionalChecks: ImportPermissionCheck[];
  configured: 'yes' | 'no' | 'unknown';
  lastRun: ImportRunResponse | null;
  activeRun: ImportRunResponse | null;
}

// ---------------------------------------------------------------------------------------------------------------
// Coda dei lavori (pg-boss), condivisa tra API (accoda) e worker (esegue)
// ---------------------------------------------------------------------------------------------------------------

/** Coda delle importazioni da Fatture in Cloud. */
export const FIC_IMPORT_QUEUE = 'fatture-in-cloud-import';

/**
 * Opzioni delle code (uguali in API e worker). Un lavoro fallito con un'eccezione si riprova dopo 5 minuti: oltre
 * il tempo in cui un'esecuzione senza segni di vita si considera abbandonata, così la ripresa la può rilevare.
 */
export const FIC_IMPORT_QUEUE_OPTIONS = {
  retryLimit: 2,
  retryDelay: 300,
  expireInSeconds: 3600,
} as const;

/** Dati del lavoro: solo identificativi. Nessuna credenziale passa dalla coda. */
export const ficImportJobSchema = z.strictObject({ organizationId: idSchema, runId: idSchema });
export type FicImportJob = z.output<typeof ficImportJobSchema>;

/**
 * Risorsa delle letture nel payload valutato dal Governor: un nome per «l'azienda configurata nel worker».
 * L'identificativo vero (`FIC_COMPANY_ID`) resta nel worker e non entra in payload, audit o risposte.
 */
export const FIC_RESOURCE = 'fic:azienda-configurata';
/** Agente di sistema a nome del quale il worker legge. */
export const FIC_AGENT_KEY = 'cfo';
/** Letture usate dall'importazione: le capability da concedere. */
export const FIC_IMPORT_OPERATIONS = ['fic.issued_invoices.list', 'fic.received_invoices.list'] as const;
/** Letture facoltative dell'anagrafica (puntata 102): riempiono le email che mancano, dopo i documenti. */
export const FIC_CONTACT_OPERATIONS = { clients: 'fic.clients.list', suppliers: 'fic.suppliers.list' } as const;
/** Permesso che ciascuna chiede al token di Fatture in Cloud. */
export const FIC_CONTACT_SCOPES = { 'fic.clients.list': 'entity.clients:r', 'fic.suppliers.list': 'entity.suppliers:r' } as const;

/**
 * Un'esecuzione in corso senza segni di vita da questo tempo si considera abbandonata (worker fermato): il nuovo
 * tentativo dello stesso lavoro la riprende, un'altra importazione la chiude come non completata. Deve superare
 * l'attesa massima chiesta dal servizio più il tempo di una richiesta, e restare sotto `retryDelay`.
 */
export const FIC_RUN_STALE_SECONDS = 240;
/** Un'esecuzione accodata da più di così non è più stata presa in carico (coda persa o tentativi finiti). */
export const FIC_QUEUED_EXPIRY_SECONDS = 6 * 3600;
