import { z } from 'zod';
import { freeText, idSchema, listQueryShape, optionalField } from './common.js';
import type { ImportPermissionCheck, ImportTrigger } from './imports.js';
import type { LeadResponse } from './leads.js';
import type { MailCandidateTriage } from './mail-triage.js';
import { MAIL_TRIAGE_FILTERS } from './mail-triage-sets.js';

// ---------------------------------------------------------------------------------------------------------------
// Posta in sola lettura (Gmail): letture della casella, candidati lead, bozze di F24
// ---------------------------------------------------------------------------------------------------------------

/**
 * Scopo di una lettura. Due letture distinte, ognuna con il suo agente di sistema e le sue capability:
 * - `leads`: lettura commerciale (agente `cmo`) della posta in arrivo, per i candidati lead;
 * - `f24`: lettura amministrativa (agente `cfo`) dei messaggi con un PDF «f24», per le bozze di F24.
 */
export const MAIL_PURPOSES = ['leads', 'f24'] as const;
export type MailPurpose = (typeof MAIL_PURPOSES)[number];

/**
 * Risorsa delle letture nel payload valutato dal Governor: un nome per «la casella configurata nel worker».
 * L'indirizzo vero (`GMAIL_MAILBOX`) resta nel worker e non entra in payload, audit o risposte.
 */
export const MAIL_RESOURCE = 'mail:casella-configurata';

/** Agente di sistema a nome del quale il worker legge, per scopo. */
export const MAIL_AGENT_KEYS: Readonly<Record<MailPurpose, string>> = { leads: 'cmo', f24: 'cfo' };

/** Operazioni usate da ciascuna lettura: le capability da concedere all'agente. */
export const MAIL_OPERATIONS: Readonly<Record<MailPurpose, readonly string[]>> = {
  leads: ['mail.messages.list'],
  f24: ['mail.messages.list', 'mail.attachment.get'],
};

/** Messaggi per pagina di lettura: una pagina è una sola azione (sotto i 100 documenti resta L0). */
export const MAIL_PAGE_SIZE = 50;

/** Payload di una pagina di lettura (`mail.messages.list`): la ricerca la costruisce il fornitore dallo scopo. */
export interface MailListPayload {
  [key: string]: string | number | null;
  mailbox: string;
  purpose: MailPurpose;
  /** Messaggi arrivati dopo questo istante (secondi dal 1970). */
  after: number;
  /** … e prima di questo. */
  before: number;
  /** Pagina successiva (dal servizio), null per la prima. */
  pageToken: string | null;
  limit: number;
}

export function mailListPayload(input: {
  purpose: MailPurpose;
  after: number;
  before: number;
  pageToken: string | null;
  limit: number;
}): MailListPayload {
  return {
    mailbox: MAIL_RESOURCE,
    purpose: input.purpose,
    after: input.after,
    before: input.before,
    pageToken: input.pageToken,
    limit: input.limit,
  };
}

/** Payload della lettura di un allegato (`mail.attachment.get`). */
export interface MailAttachmentPayload {
  [key: string]: string;
  mailbox: string;
  messageId: string;
  attachmentId: string;
}

/** Chi l'ha avviata, come per le importazioni. */
export type MailTrigger = ImportTrigger;

/** Stati di una lettura: come le importazioni (`skipped` se un'altra dello stesso scopo era già in corso). */
export const MAIL_RUN_STATUSES = ['queued', 'running', 'completed', 'failed', 'skipped'] as const;
export type MailRunStatus = (typeof MAIL_RUN_STATUSES)[number];

/** Esito di una lettura non completata o saltata. Il messaggio spiega in italiano, senza credenziali. */
export const MAIL_OUTCOME_CODES = [
  /** Nel `.env` del worker manca una tra GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN, GMAIL_MAILBOX. */
  'NOT_CONFIGURED',
  /** Il Governor ha negato (codice della regola in `ruleCode`): permesso mancante, arresto di emergenza, … */
  'DENIED',
  /** Google ha rifiutato le credenziali: token di aggiornamento scaduto o revocato, client errato. */
  'UNAUTHORIZED',
  /** 403 senza limite: permesso Gmail mancante o app bloccata dall'amministratore del dominio. */
  'FORBIDDEN',
  /** Il token autorizza una casella diversa da GMAIL_MAILBOX. */
  'MAILBOX_MISMATCH',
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
export type MailOutcomeCode = (typeof MAIL_OUTCOME_CODES)[number];

/** Avvisi della lettura: non la bloccano, vanno guardati. */
export const MAIL_WARNING_CODES = [
  /** Tetto di messaggi per esecuzione raggiunto: i più vecchi si leggono alla prossima. */
  'LIMIT_REACHED',
  /** Messaggio non valutato (dati mancanti o rifiutati dal database). */
  'MESSAGE_SKIPPED',
  /**
   * Informativo, non un problema: messaggi scartati dalle regole dei lead, contati per motivo (solo numeri, nel testo).
   * Al massimo uno per lettura, solo se almeno un messaggio è stato scartato.
   */
  'IGNORED_BY_REASON',
  /** Bozza di F24 creata senza importo o scadenza (o senza entrambi): da compilare. */
  'F24_INCOMPLETE',
  /** Il PDF non ha i segni del modello F24: bozza da compilare. */
  'F24_NOT_RECOGNIZED',
  /** PDF oltre il tetto di dimensione o di pagine: non analizzato. */
  'F24_TOO_LARGE',
  /** PDF illeggibile, danneggiato o analisi oltre il tempo massimo. */
  'F24_UNREADABLE',
  /** PDF protetto da password. */
  'F24_ENCRYPTED',
  /** Allegato senza identificativo scaricabile. */
  'F24_NOT_DOWNLOADABLE',
  'WARNINGS_TRUNCATED',
] as const;
export type MailWarningCode = (typeof MAIL_WARNING_CODES)[number];

export interface MailWarning {
  code: MailWarningCode;
  message: string;
  /** Messaggio coinvolto: `gmail:<id>`. */
  messageRef: string | null;
}

export interface MailRunCounts {
  /** Messaggi elencati e letti (intestazioni). */
  messagesRead: number;
  /** Scartati dalle regole (posta automatica, mittenti noti, …) o senza allegati F24: di loro non resta nulla. */
  messagesIgnored: number;
  /** Già visti in una lettura precedente (candidato o bozza esistente). */
  messagesAlreadySeen: number;
  candidatesCreated: number;
  attachmentsRead: number;
  draftsCreated: number;
  /** Bozze create senza importo o scadenza certi. */
  draftsIncomplete: number;
}

export interface MailRunResponse {
  id: string;
  purpose: MailPurpose;
  agentKey: string;
  trigger: MailTrigger;
  requestedBy: string | null;
  status: MailRunStatus;
  outcomeCode: MailOutcomeCode | null;
  ruleCode: string | null;
  message: string | null;
  /** Finestra (istanti ISO): messaggi arrivati da `windowFrom` a `windowTo`. */
  windowFrom: string | null;
  windowTo: string | null;
  /** Limite superiore usato da questa esecuzione (minore di `windowTo` se riprende un passaggio interrotto). */
  scanBefore: string | null;
  /** Se non null: tetto raggiunto, i messaggi prima di questo istante restano da leggere. */
  cursorBefore: string | null;
  requestedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  counts: MailRunCounts;
  warnings: MailWarning[];
}

export const mailRunListQuerySchema = z.strictObject({
  limit: listQueryShape.limit,
  offset: listQueryShape.offset,
  status: z.enum(MAIL_RUN_STATUSES, 'Stato non valido: queued, running, completed, failed o skipped').optional(),
  purpose: z.enum(MAIL_PURPOSES, 'Scopo non valido: leads o f24').optional(),
});
export type MailRunListQuery = z.output<typeof mailRunListQuerySchema>;

/** Richiesta di lettura: entrambi gli scopi se non indicati. */
export const mailEnqueueSchema = z
  .strictObject({
    purposes: z
      .array(z.enum(MAIL_PURPOSES, 'Scopo non valido: leads o f24'))
      .min(1, 'Indica almeno uno scopo')
      .max(2)
      .refine((items) => new Set(items).size === items.length, 'Scopi ripetuti')
      .optional(),
  })
  .optional()
  .transform((value) => ({ purposes: value?.purposes ?? [...MAIL_PURPOSES] }));
export type MailEnqueue = z.output<typeof mailEnqueueSchema>;
export type MailEnqueueInput = z.input<typeof mailEnqueueSchema>;

export interface MailEnqueueResponse {
  /** Una per scopo richiesto: quella accodata, o quella già attiva. */
  runs: Array<{ run: MailRunResponse; alreadyActive: boolean }>;
}

/**
 * Stato del collegamento alla posta. L'API non conosce le credenziali né l'indirizzo della casella: «configurato»
 * si ricava dall'esito dell'ultima lettura che ha raggiunto il worker (`unknown` finché non ce n'è una).
 */
export interface MailConnectionResponse {
  resource: string;
  configured: 'yes' | 'no' | 'unknown';
  reads: Array<{
    purpose: MailPurpose;
    agentKey: string;
    permission: { allowed: boolean; checks: ImportPermissionCheck[] };
    lastRun: MailRunResponse | null;
    activeRun: MailRunResponse | null;
  }>;
}

// ---------------------------------------------------------------------------------------------------------------
// Candidati lead dalla posta
// ---------------------------------------------------------------------------------------------------------------

/** `pending`: in attesa del proprietario; `accepted`: è nato il lead; `discarded`: scartato. Gli ultimi due sono finali. */
export const MAIL_CANDIDATE_STATUSES = ['pending', 'accepted', 'discarded'] as const;
export type MailCandidateStatus = (typeof MAIL_CANDIDATE_STATUSES)[number];

export interface MailCandidateResponse {
  id: string;
  runId: string;
  /** Identificativi di Gmail: il rimando al messaggio (il corpo non si conserva). */
  messageId: string;
  threadId: string;
  senderName: string | null;
  senderAddress: string;
  /** Testo semplice, troncato: è un dato da mostrare, non un'istruzione. */
  subject: string | null;
  receivedAt: string;
  /** Al massimo 200 caratteri, testo semplice. */
  excerpt: string | null;
  status: MailCandidateStatus;
  discardedReason: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  leadId: string | null;
  createdAt: string;
  /**
   * Ultimo smistamento del CMO (`cmo.mail_triage`), qualunque esito, o null se mai chiesto. È un suggerimento: non
   * cambia lo stato del candidato.
   */
  triage: MailCandidateTriage | null;
}

export const mailCandidateListQuerySchema = z.strictObject({
  ...listQueryShape,
  status: z.enum(MAIL_CANDIDATE_STATUSES, 'Stato non valido: pending, accepted o discarded').optional(),
  /** Sull'ultimo smistamento: un'etichetta (completato con quella), `pending` (in coda o in corso), `none` (nessuno riuscito). */
  triage: z.enum(MAIL_TRIAGE_FILTERS, 'Filtro dello smistamento non valido').optional(),
});
export type MailCandidateListQuery = z.output<typeof mailCandidateListQuerySchema>;

/** Base del contatto proposta per un lead nato da un messaggio in arrivo; il proprietario può indicarne un'altra. */
export const MAIL_DEFAULT_LEGAL_BASIS = 'Richiesta spontanea ricevuta per email (messaggio in arrivo)';

/** Accettazione: nasce il lead (origine `email`), con i dati del messaggio e quelli indicati qui. */
export const mailCandidateAcceptSchema = z
  .strictObject({
    legalBasis: optionalField(freeText(300)),
    contactName: optionalField(freeText(200)),
    companyName: optionalField(freeText(200)),
  })
  .optional()
  .transform((value) => value ?? {});
export type MailCandidateAccept = z.output<typeof mailCandidateAcceptSchema>;
export type MailCandidateAcceptInput = z.input<typeof mailCandidateAcceptSchema>;

/** Scarto, con motivo facoltativo. */
export const mailCandidateDiscardSchema = z
  .strictObject({ reason: optionalField(freeText(500)) })
  .optional()
  .transform((value) => value ?? {});
export type MailCandidateDiscard = z.output<typeof mailCandidateDiscardSchema>;
export type MailCandidateDiscardInput = z.input<typeof mailCandidateDiscardSchema>;

export interface MailCandidateAcceptResponse {
  candidate: MailCandidateResponse;
  lead: LeadResponse;
}

// ---------------------------------------------------------------------------------------------------------------
// Coda dei lavori (pg-boss), condivisa tra API e worker
// ---------------------------------------------------------------------------------------------------------------

export const MAIL_IMPORT_QUEUE = 'mail-import';
export const MAIL_IMPORT_QUEUE_OPTIONS = { retryLimit: 2, retryDelay: 300, expireInSeconds: 3600 } as const;

/** Dati del lavoro: solo identificativi. Nessuna credenziale passa dalla coda. */
export const mailImportJobSchema = z.strictObject({ organizationId: idSchema, runId: idSchema });
export type MailImportJob = z.output<typeof mailImportJobSchema>;

/** Come per le importazioni: oltre, una lettura in corso senza segni di vita si considera abbandonata. */
export const MAIL_RUN_STALE_SECONDS = 240;
export const MAIL_QUEUED_EXPIRY_SECONDS = 6 * 3600;
