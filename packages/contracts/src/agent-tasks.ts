import { z } from 'zod';
import { AGENT_REPORT_OUTCOME_CODES, type AgentReportOutcomeCode, reportLimitedArray, reportPlainText } from './agent-reports.js';
import { dateSchema, freeText, idSchema, listQueryShape, type ListResponse, optionalField, requiredText } from './common.js';
import type { AgentTaskClosureResponse } from './agent-task-closure.js';
import type { AgentTaskOpenQuestionsResponse } from './agent-task-questions.js';
import type { AgentTaskDelegationResponse } from './delegations.js';
import type { TaskProposalResponse } from './task-planning.js';
import { TASK_PROPOSAL_CONTENT_REASONS, type TaskProposalContentReason, type TaskProposalIssueResponse } from './task-proposal-content.js';
import { eveningReportActionClaims } from './evening-report.js';
import { MAIL_DRAFT_FORBIDDEN, MAIL_DRAFT_HTML_TAG } from './lead-qualification.js';
import { MAX_REPORTED_DETAILS } from './model-comparison-checks.js';
import { discountTerms, totalClaims } from './offer-draft.js';
import { inventedNumbersAgainstFacts } from './offer-review.js';
import { OUTBOUND_EMAIL_LIMITS } from './outbound-emails.js';
import { weeklyReviewNormalize } from './weekly-review.js';

// Compiti degli agenti, note del proprietario e battito (migrazione 0060, puntata 62). Un compito è un lavoro affidato dal
// proprietario a un agente (CEO, CFO, CMO, CTO, R&D); solo il proprietario ne cambia lo stato, l'agente risponde con
// aggiornamenti (`<agente>.task_update`, sulla strada dei rapporti: autonomia A, osserva e suggerisce, lo stato suggerito
// non si applica mai da solo, regole 1, 9 e 11). Il battito chiede da solo un aggiornamento a intervalli, solo se il
// proprietario lo accende per l'azienda e per il compito. Le regole pure stanno in `agent-task-rules.ts` di core; le liste
// chiuse qui sono copie controllate da una prova.

export const AGENT_TASK_ORIGINS = ['owner', 'ceo'] as const;
export type AgentTaskOrigin = (typeof AGENT_TASK_ORIGINS)[number];
export const AGENT_TASK_AGENT_KEYS = ['ceo', 'cfo', 'cmo', 'cto', 'rnd'] as const;
export type AgentTaskAgentKey = (typeof AGENT_TASK_AGENT_KEYS)[number];
export const AGENT_TASK_STATUSES = ['proposed', 'open', 'in_progress', 'blocked', 'done', 'rejected', 'cancelled'] as const;
export type AgentTaskStatus = (typeof AGENT_TASK_STATUSES)[number];
/** Collegamenti di un compito: al più uno. */
export const AGENT_TASK_LINK_KINDS = ['initiative', 'opportunity', 'lead', 'client'] as const;
export type AgentTaskLinkKind = (typeof AGENT_TASK_LINK_KINDS)[number];

/** I cinque compiti di rapporto dell'aggiornamento, uno per agente (copia di core). */
export const AGENT_TASK_UPDATE_TASK_KEYS = [
  'ceo.task_update',
  'cfo.task_update',
  'cmo.task_update',
  'cto.task_update',
  'rnd.task_update',
] as const;
export type AgentTaskUpdateTaskKey = (typeof AGENT_TASK_UPDATE_TASK_KEYS)[number];

export function isAgentTaskUpdateTaskKey(value: unknown): value is AgentTaskUpdateTaskKey {
  return typeof value === 'string' && (AGENT_TASK_UPDATE_TASK_KEYS as readonly string[]).includes(value);
}
export const agentTaskUpdateTaskKey = (agentKey: AgentTaskAgentKey): AgentTaskUpdateTaskKey => `${agentKey}.task_update`;

/** Intervalli del battito (copia di `HEARTBEAT_INTERVALS` di core). Nessuno è predefinito. */
export const HEARTBEAT_INTERVAL_VALUES = ['15m', '30m', '1h', '2h', '4h', '6h', '12h', '24h'] as const;
export type HeartbeatIntervalValue = (typeof HEARTBEAT_INTERVAL_VALUES)[number];
/** Motivi dei salti del battito (copia di `HEARTBEAT_SKIP_CODES` di core). */
export const HEARTBEAT_SKIP_CODE_VALUES = [
  'EMERGENCY_STOP',
  'DELEGATION_NOT_VALID',
  'BUDGET_NOT_SET',
  // costo massimo non calcolabile, o oltre il tetto per chiamata (puntata 94)
  'COST_NOT_COMPUTABLE',
  'CALL_BUDGET_EXCEEDED',
  // tetto del mese o del giorno
  'BUDGET_EXHAUSTED',
  // tetto mensile dell'agente responsabile: troppo basso per un solo aggiornamento, oppure consumato o a zero
  'AGENT_BUDGET_TOO_LOW',
  'AGENT_BUDGET_REACHED',
  'AGENT_MISSING',
  'MODEL_NOT_ASSIGNED',
  'TASK_BUDGET_REACHED',
  'UPDATE_PENDING',
  // chiusura proposta dall'agente, in attesa del proprietario (puntata 91)
  'CLOSURE_PENDING',
  // domande dell'agente senza una risposta del proprietario (puntata 98)
  'QUESTIONS_PENDING',
  // ultimi aggiornamenti non riusciti, uno di fila all'altro (puntata 96)
  'UPDATES_FAILING',
  'NOTHING_NEW',
] as const;
export type HeartbeatSkipCodeValue = (typeof HEARTBEAT_SKIP_CODE_VALUES)[number];

/**
 * Freno agli errori ripetuti (puntata 96): che cosa dice l'esito di un aggiornamento non riuscito o negato sul conto degli
 * errori di fila del compito. `counts`: si ripeterebbe uguale al battito dopo. `neutral`: non conta e non interrompe la
 * fila, perché è un'interruzione (il lavoro è stato fermato, non ha sbagliato), perché il battito ha già un motivo di salto
 * che lo dice (arresto, delega, tetti, agente o modello mancante), o perché il compito è cambiato nel frattempo. I codici
 * degli altri rapporti, che un aggiornamento non può avere, contano: se comparissero qualcosa non andrebbe. Elenco chiuso:
 * un codice d'esito nuovo non compila finché non si classifica.
 */
export const AGENT_TASK_UPDATE_OUTCOME_EFFECT: Readonly<Record<AgentReportOutcomeCode, 'counts' | 'neutral'>> = Object.freeze({
  // porta dei modelli: rifiuti prima della chiamata
  EMERGENCY_STOP: 'neutral',
  AGENT_INACTIVE: 'neutral',
  TASK_UNKNOWN: 'counts',
  TASK_NOT_OF_AGENT: 'counts',
  MODEL_NOT_ASSIGNED: 'neutral',
  MODEL_INACTIVE: 'counts',
  MODEL_REGION_UNKNOWN: 'counts',
  MODEL_CAPABILITY_MISSING: 'counts',
  MODEL_DATA_CLASS_DENIED: 'counts',
  // chiamata al modello
  PROVIDER_NOT_CONFIGURED: 'counts',
  RATE_LIMITED: 'counts',
  OVERLOADED: 'counts',
  TIMEOUT: 'counts',
  CONTEXT_TOO_LONG: 'counts',
  AUTH: 'counts',
  INVALID_REQUEST: 'counts',
  NETWORK: 'counts',
  OUTPUT_INVALID: 'counts',
  UNKNOWN: 'counts',
  MODEL_REFUSED: 'counts',
  // lavoro interrotto
  LEASE_EXPIRED: 'neutral',
  QUEUE_EXPIRED: 'neutral',
  WORKER_STOPPED: 'neutral',
  WORKER_LOST: 'neutral',
  // dati inviati
  INPUT_INVALID: 'counts',
  INPUT_TOO_LARGE: 'counts',
  // soggetto cambiato o sparito
  SUBJECT_MISSING: 'neutral',
  SUBJECT_NOT_PENDING: 'neutral',
  SUBJECT_CLOSED: 'neutral',
  SUBJECT_NOT_OPEN: 'neutral',
  SUBJECT_AGENT_MISMATCH: 'neutral',
  // di altri rapporti: un aggiornamento non li può avere
  CATALOG_EMPTY: 'counts',
  CATALOG_TOO_LARGE: 'counts',
  MARGIN_NOT_AVAILABLE: 'counts',
  NOTHING_TO_REVIEW: 'counts',
  CHAIN_BUDGET_REACHED: 'counts',
  CHAIN_CANCELLED: 'counts',
  // rifiuti con il loro motivo di salto
  DELEGATION_NOT_VALID: 'neutral',
  TASK_BUDGET_REACHED: 'neutral',
  BUDGET_NOT_SET: 'neutral',
  BUDGET_CURRENCY_UNSUPPORTED: 'neutral',
  BUDGET_COST_UNBOUNDED: 'neutral',
  BUDGET_CALL_EXCEEDED: 'neutral',
  BUDGET_MONTH_EXCEEDED: 'neutral',
  BUDGET_DAY_EXCEEDED: 'neutral',
  BUDGET_AGENT_MONTH_EXCEEDED: 'neutral',
});

/** Codici che non contano e non interrompono la fila degli errori. */
export const NEUTRAL_AGENT_TASK_UPDATE_OUTCOMES: readonly AgentReportOutcomeCode[] = AGENT_REPORT_OUTCOME_CODES.filter(
  (code) => AGENT_TASK_UPDATE_OUTCOME_EFFECT[code] === 'neutral',
);

/** Effetto di un codice letto dal database: uno sconosciuto (o assente) conta, per prudenza. */
export const agentTaskUpdateOutcomeEffect = (code: string | null): 'counts' | 'neutral' =>
  code !== null && Object.hasOwn(AGENT_TASK_UPDATE_OUTCOME_EFFECT, code) ? AGENT_TASK_UPDATE_OUTCOME_EFFECT[code as AgentReportOutcomeCode] : 'counts';

/** Errori di fila letti al massimo per compito: da qui in su il conto si dice «almeno». */
export const HEARTBEAT_FAILURES_READ_MAX = 50;

/** Coda del giro del battito: ogni minuto, `stately`, MAI ritentativi (ogni giro rilegge tutto da capo). */
export const AGENT_TASK_HEARTBEAT_QUEUE = 'agent-task-heartbeat-tick';
export const AGENT_TASK_HEARTBEAT_SCHEDULE = '* * * * *';
export const AGENT_TASK_HEARTBEAT_QUEUE_OPTIONS = { policy: 'stately', retryLimit: 0, expireInSeconds: 300 } as const;

/** Tetti di lunghezza (uguali ai CHECK del database). */
export const AGENT_TASK_TEXT_LIMITS = Object.freeze({ title: 200, description: 4000, note: 4000, reason: 500 });
const L = AGENT_TASK_TEXT_LIMITS;

/** Codici d'errore dell'API dei compiti. */
export const AGENT_TASK_ERROR_CODES = [
  'AGENT_TASK_NOT_EDITABLE',
  'AGENT_TASK_VERSION_CONFLICT',
  'AGENT_TASK_TRANSITION_NOT_ALLOWED',
  'AGENT_TASK_REASON_REQUIRED',
  'AGENT_TASK_CLOSED',
  'AGENT_TASK_AGENT_INACTIVE',
  'AGENT_TASK_HEARTBEAT_VERSION_CONFLICT',
  'AGENT_TASK_HEARTBEAT_INVALID',
  'AGENT_TASK_HEARTBEAT_CHOICE_NOT_ALLOWED',
  // permesso di proporre email (puntata 85): si sceglie accettando un compito solo su `proposed → open`, e mai su un
  // compito aperto con una delega
  'AGENT_TASK_EMAIL_CHOICE_NOT_ALLOWED',
  // presa in carico (puntata 80): il compito non è stato aperto con una delega, o è già stato preso in carico
  'AGENT_TASK_NOT_DELEGATED',
  'AGENT_TASK_ALREADY_TAKEN_OVER',
  // conversazione nel compito (puntata 87): `replyToReportId` non è un aggiornamento completato di questo compito
  'AGENT_TASK_REPLY_NOT_ALLOWED',
  // sotto-compiti (puntata 88): il padre è già un sotto-compito, è concluso, o l'agente è lo stesso del padre (o di un
  // figlio, cambiando l'agente)
  'AGENT_TASK_PARENT_NOT_ALLOWED',
  // chiusura proposta (puntata 91): non è, o non è più, una proposta in attesa di questo compito
  'AGENT_TASK_CLOSURE_NOT_PENDING',
  // risposte alle domande (puntata 98): l'aggiornamento non ha domande aperte, o le risposte non si possono comporre
  'AGENT_TASK_QUESTIONS_NOT_OPEN',
  'AGENT_TASK_ANSWERS_INVALID',
] as const;
export type AgentTaskErrorCode = (typeof AGENT_TASK_ERROR_CODES)[number];

// ---------------------------------------------------------------------------------------------------------------
// Richieste
// ---------------------------------------------------------------------------------------------------------------

const versionSchema = z.number('Versione non valida').int('Versione non valida').min(1, 'Versione non valida');

/** Importo in euro maggiore di zero, al più 10 cifre intere e 2 decimali (`numeric(12,2)`). */
const positiveEuroSchema = z
  .string()
  .trim()
  .regex(/^\d{1,10}(\.\d{1,2})?$/, 'Importo non valido: per esempio "50.00", al massimo 2 decimali')
  .refine((value) => /[1-9]/.test(value), 'Il tetto di spesa è maggiore di zero');

const LINK_FIELDS = ['initiativeId', 'opportunityId', 'leadId', 'clientId'] as const;
type LinkField = (typeof LINK_FIELDS)[number];

/** Al più un collegamento indicato (non nullo): il secondo campo pieno è l'errore. */
function atMostOneLink(value: Partial<Record<LinkField, string | null | undefined>>, ctx: z.RefinementCtx) {
  const filled = LINK_FIELDS.filter((field) => typeof value[field] === 'string');
  if (filled.length > 1) {
    ctx.addIssue({
      code: 'custom',
      path: [filled[1] as string],
      message: 'Un compito si collega al più a una cosa: iniziativa, trattativa, lead o cliente',
    });
  }
}

const contentShape = {
  agentKey: z.enum(AGENT_TASK_AGENT_KEYS, 'Agente non valido: ceo, cfo, cmo, cto o rnd'),
  title: requiredText(L.title),
  description: requiredText(L.description),
  deadline: optionalField(dateSchema),
  maxCostEur: optionalField(positiveEuroSchema),
  initiativeId: optionalField(idSchema),
  opportunityId: optionalField(idSchema),
  leadId: optionalField(idSchema),
  clientId: optionalField(idSchema),
  heartbeatEnabled: z.boolean('Battito: sì o no'),
  /**
   * Permesso di proporre un'email al contatto collegato (puntata 85): spento per difetto. Acceso, l'agente può chiedere
   * nei suoi aggiornamenti un'email, che nasce come richiesta di consenso L2 sul testo esatto e parte solo se la approvi.
   */
  mayProposeEmail: z.boolean('Permesso di proporre email: sì o no'),
};

/**
 * Nuovo compito, sempre del proprietario (l'origine non si dichiara: un campo `origin` è rifiutato). Nasce `open`. Con
 * `parentTaskId` è un sotto-compito (puntata 88): il padre è della stessa azienda, non è a sua volta un sotto-compito,
 * non è concluso e ha un agente diverso (altrimenti 422 sul campo). Il padre si fissa qui e non cambia più.
 */
export const agentTaskCreateSchema = z
  .strictObject({
    ...contentShape,
    heartbeatEnabled: contentShape.heartbeatEnabled.default(false),
    mayProposeEmail: contentShape.mayProposeEmail.default(false),
    parentTaskId: optionalField(idSchema),
  })
  .superRefine(atMostOneLink);
export type AgentTaskCreateRequest = z.output<typeof agentTaskCreateSchema>;
export type AgentTaskCreateInput = z.input<typeof agentTaskCreateSchema>;

/**
 * Modifica del contenuto con il compare-and-set sulla versione letta, solo su un compito non concluso. Un collegamento
 * indicato sostituisce quello di prima (gli altri tre si vuotano); `null` lo toglie.
 */
export const agentTaskUpdateSchema = z
  .strictObject({
    expectedVersion: versionSchema,
    agentKey: contentShape.agentKey.optional(),
    title: contentShape.title.optional(),
    description: contentShape.description.optional(),
    deadline: contentShape.deadline,
    maxCostEur: contentShape.maxCostEur,
    initiativeId: contentShape.initiativeId,
    opportunityId: contentShape.opportunityId,
    leadId: contentShape.leadId,
    clientId: contentShape.clientId,
    heartbeatEnabled: contentShape.heartbeatEnabled.optional(),
    mayProposeEmail: contentShape.mayProposeEmail.optional(),
  })
  .superRefine(atMostOneLink);
export type AgentTaskUpdateRequest = z.output<typeof agentTaskUpdateSchema>;
export type AgentTaskUpdateInput = z.input<typeof agentTaskUpdateSchema>;

/**
 * Cambio di stato del proprietario, con il motivo dove serve (`blocked`, `rejected`, `cancelled`). Accettando un compito
 * proposto dal CEO (`proposed → open`) il proprietario può scegliere anche il battito del compito (`heartbeatEnabled`);
 * su ogni altro passaggio il campo è rifiutato (422 `AGENT_TASK_HEARTBEAT_CHOICE_NOT_ALLOWED`). Allo stesso modo il
 * permesso di proporre email (`mayProposeEmail`, 422 `AGENT_TASK_EMAIL_CHOICE_NOT_ALLOWED` altrove).
 */
export const agentTaskTransitionSchema = z.strictObject({
  to: z.enum(AGENT_TASK_STATUSES, 'Stato non valido'),
  expectedVersion: versionSchema,
  reason: optionalField(freeText(L.reason)),
  heartbeatEnabled: z.boolean('Battito: sì o no').optional(),
  mayProposeEmail: z.boolean('Permesso di proporre email: sì o no').optional(),
});
export type AgentTaskTransitionRequest = z.output<typeof agentTaskTransitionSchema>;
export type AgentTaskTransitionInput = z.input<typeof agentTaskTransitionSchema>;

/**
 * Accettazione di un compito proposto dal CEO (`proposed → open`), con la scelta esplicita del battito: è la stessa
 * richiesta di `POST /tasks/{id}/transitions`, ma il modulo dell'interfaccia non la manda senza la scelta.
 */
export const agentTaskAcceptSchema = agentTaskTransitionSchema.extend({
  to: z.literal('open', 'Stato non valido'),
  heartbeatEnabled: z.boolean('Scegli se il battito è acceso o spento per questo compito'),
  mayProposeEmail: z.boolean('Permesso di proporre email: sì o no').default(false),
});
export type AgentTaskAcceptInput = z.input<typeof agentTaskAcceptSchema>;

/**
 * Messaggio del proprietario sul compito (puntata 87). Può rispondere a un aggiornamento completato dello stesso compito
 * (`replyToReportId`, controllato dall'API e dal database: altrimenti 422 sul campo) e può chiedere una risposta
 * all'agente (`expectsAnswer`): il battito, se acceso, chiede allora un aggiornamento al giro successivo.
 */
export const agentTaskNoteCreateSchema = z.strictObject({
  body: requiredText(L.note),
  replyToReportId: optionalField(idSchema),
  expectsAnswer: z.boolean('Aspetto una risposta: sì o no').default(false),
});
export type AgentTaskNoteCreateRequest = z.output<typeof agentTaskNoteCreateSchema>;
export type AgentTaskNoteCreateInput = z.input<typeof agentTaskNoteCreateSchema>;

/**
 * Accettazione della chiusura proposta dall'agente (puntata 91): l'aggiornamento che la propone e la versione del compito
 * letta dalla pagina. È lo stesso passaggio a concluso di `POST /tasks/{id}/transitions`, con la proposta accettata.
 */
export const agentTaskClosureAcceptSchema = z.strictObject({ reportId: idSchema, expectedVersion: versionSchema });
export type AgentTaskClosureAcceptRequest = z.output<typeof agentTaskClosureAcceptSchema>;
export type AgentTaskClosureAcceptInput = z.input<typeof agentTaskClosureAcceptSchema>;

/** «Non ancora»: che cosa manca, scritto come messaggio del proprietario che aspetta una risposta. */
export const agentTaskClosureDeclineSchema = z.strictObject({
  reportId: idSchema,
  expectedVersion: versionSchema,
  reason: requiredText(L.note),
});
export type AgentTaskClosureDeclineRequest = z.output<typeof agentTaskClosureDeclineSchema>;
export type AgentTaskClosureDeclineInput = z.input<typeof agentTaskClosureDeclineSchema>;

export const agentTaskListQuerySchema = z.strictObject({
  ...listQueryShape,
  status: z.enum(AGENT_TASK_STATUSES, 'Filtro dello stato non valido').optional(),
  agentKey: z.enum(AGENT_TASK_AGENT_KEYS, "Filtro dell'agente non valido: ceo, cfo, cmo, cto o rnd").optional(),
  origin: z.enum(AGENT_TASK_ORIGINS, "Filtro dell'origine non valido: owner o ceo").optional(),
  /** Solo i compiti con almeno un messaggio del proprietario in attesa di risposta (puntata 87). */
  waiting: z.enum(['true'], 'Filtro dei messaggi in attesa non valido: true').optional(),
  /** Solo i compiti con una chiusura proposta dall'agente in attesa del proprietario (puntata 91). */
  closure: z.enum(['pending'], 'Filtro delle chiusure proposte non valido: pending').optional(),
  /** Solo i compiti con domande dell'agente ancora senza una risposta del proprietario (puntata 92). */
  questions: z.enum(['open'], 'Filtro delle domande senza risposta non valido: open').optional(),
  /** Solo i compiti attivi con la scadenza passata (puntata 98). */
  overdue: z.enum(['true'], 'Filtro dei compiti scaduti non valido: true').optional(),
  /** Solo i sotto-compiti di questo compito (puntata 88). */
  parentTaskId: idSchema.optional(),
  /** Solo i compiti principali, senza padre (puntata 88): i figli si leggono sotto il padre. */
  topLevel: z.enum(['true'], 'Filtro dei compiti principali non valido: true').optional(),
});
export type AgentTaskListQuery = z.output<typeof agentTaskListQuerySchema>;

export const agentTaskNoteListQuerySchema = z.strictObject({ limit: listQueryShape.limit, offset: listQueryShape.offset });
export type AgentTaskNoteListQuery = z.output<typeof agentTaskNoteListQuerySchema>;

/** Cronologia del compito (messaggi e aggiornamenti in ordine di tempo, dal più recente): la regola comune degli elenchi. */
export const agentTaskTimelineQuerySchema = z.strictObject({ limit: listQueryShape.limit, offset: listQueryShape.offset });
export type AgentTaskTimelineQuery = z.output<typeof agentTaskTimelineQuerySchema>;

/**
 * Cambio del battito: una versione nuova (sola aggiunta) con il compare-and-set sulla versione letta (0 se mai
 * impostato). Acceso solo con un intervallo scelto; il motivo è obbligatorio.
 */
export const agentTaskHeartbeatUpdateSchema = z
  .strictObject({
    expectedVersion: z.number('Versione non valida').int('Versione non valida').min(0, 'Versione non valida'),
    enabled: z.boolean('Battito: acceso o spento'),
    interval: z.enum(HEARTBEAT_INTERVAL_VALUES, 'Intervallo non valido: 15m, 30m, 1h, 2h, 4h, 6h, 12h o 24h').nullable(),
    reason: requiredText(L.reason),
  })
  .superRefine((value, ctx) => {
    if (value.enabled && value.interval === null) {
      ctx.addIssue({ code: 'custom', path: ['interval'], message: 'Per accendere il battito scegli un intervallo' });
    }
  });
export type AgentTaskHeartbeatUpdateRequest = z.output<typeof agentTaskHeartbeatUpdateSchema>;
export type AgentTaskHeartbeatUpdateInput = z.input<typeof agentTaskHeartbeatUpdateSchema>;

export const agentTaskHeartbeatVersionsQuerySchema = z.strictObject({ limit: listQueryShape.limit, offset: listQueryShape.offset });
export type AgentTaskHeartbeatVersionsQuery = z.output<typeof agentTaskHeartbeatVersionsQuerySchema>;

// ---------------------------------------------------------------------------------------------------------------
// Risposte
// ---------------------------------------------------------------------------------------------------------------

export interface AgentTaskLinkResponse {
  kind: AgentTaskLinkKind;
  id: string;
  /** Titolo o nome letto adesso (null se non si legge). */
  title: string | null;
}

/** Spesa dei modelli per gli aggiornamenti del compito (euro, quattro decimali), calcolata alla lettura. */
export interface AgentTaskSpendingResponse {
  maxCostEur: string | null;
  /** Addebitato: costo delle chiamate chiuse. */
  chargedEur: string;
  /** Ancora prenotato dalle chiamate in corso. */
  reservedEur: string;
  /** Addebitato più prenotato oltre o uguale al tetto del compito: il battito non chiede altro. */
  reached: boolean;
}

/** Ultimo aggiornamento chiesto (qualunque esito). */
export interface AgentTaskLastUpdate {
  id: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'denied';
  origin: 'manual' | 'heartbeat';
  requestedAt: string;
  finishedAt: string | null;
}

/** Il rapporto del CEO che ha proposto il compito (solo origine `ceo`). */
export interface AgentTaskProposedByResponse {
  reportId: string;
  /** Posizione della proposta nel rapporto, da 1. */
  position: number;
  /** Perché il CEO lo ha proposto (testo del modello, da mostrare come testo semplice). */
  reason: string;
}

/** Conteggi dei compiti per la voce di navigazione e la Home. */
export interface AgentTaskSummaryResponse {
  /** Compiti proposti dal CEO in attesa della decisione del proprietario. */
  proposed: number;
  /** Messaggi del proprietario in attesa di risposta, su compiti non conclusi (puntata 87). */
  waitingMessages: number;
  /** Di questi, quelli scritti da oltre `AGENT_TASK_MESSAGE_WAITING_ALERT_HOURS` ore. */
  waitingMessagesOverdue: number;
  /** Messaggi chiusi senza risposta (il compito si è concluso prima) negli ultimi `AGENT_TASK_MESSAGE_CLOSED_ALERT_DAYS` giorni. */
  closedWithoutAnswerRecent: number;
  /** Chiusure proposte dagli agenti in attesa del proprietario (puntata 91). */
  closuresPending: number;
  /** Compiti con domande dell'agente senza una risposta del proprietario (puntata 98): lo stesso insieme di `?questions=open`. */
  questionsOpen: number;
  /** Compiti attivi con la scadenza passata (puntata 98): lo stesso insieme di `?overdue=true`. */
  overdue: number;
}

export interface AgentTaskResponse {
  id: string;
  origin: AgentTaskOrigin;
  agentKey: AgentTaskAgentKey;
  title: string;
  description: string;
  deadline: string | null;
  /** Giorni dalla data di oggi (Roma) alla scadenza; negativi se passata. */
  daysToDeadline: number | null;
  /** Attivo (aperto, in corso o bloccato) e con la scadenza prima di oggi a Roma (puntata 98). */
  overdue: boolean;
  maxCostEur: string | null;
  link: AgentTaskLinkResponse | null;
  heartbeatEnabled: boolean;
  /** L'agente può proporre un'email al contatto collegato, sempre col tuo consenso (puntata 85). */
  mayProposeEmail: boolean;
  status: AgentTaskStatus;
  version: number;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  noteCount: number;
  /** Messaggi del proprietario in attesa di risposta (puntata 87); 0 su un compito concluso. */
  waitingMessages: number;
  spending: AgentTaskSpendingResponse;
  lastUpdate: AgentTaskLastUpdate | null;
  /** Rapporto del CEO che lo ha proposto (solo origine `ceo`). */
  proposedBy: AgentTaskProposedByResponse | null;
  /** Uso della delega su questo compito, ammesso o negato (puntata 80); null se nessuna delega è stata valutata. */
  delegation: AgentTaskDelegationResponse | null;
  /** Compito padre, se questo è un sotto-compito (puntata 88): fissato alla nascita. */
  parentTaskId: string | null;
  /** Sotto-compiti per stato, calcolati alla lettura (zero per un compito senza figli o per un figlio). */
  childCounts: AgentTaskChildCounts;
  /** L'agente ha proposto di chiudere il compito e la proposta aspetta il proprietario (puntata 91), calcolato alla lettura. */
  closurePending: boolean;
  /**
   * L'ultimo aggiornamento valido fa domande e il proprietario non ha ancora scritto (puntata 92), calcolato alla lettura.
   * Falso con una chiusura in attesa: vale quella.
   */
  questionsOpen: boolean;
  /**
   * Che cosa ha che non va una proposta del CEO ancora in attesa (puntata 105), calcolato alla lettura con la stessa regola
   * che scarta le proposte nuove e mai salvato: solo per un compito `proposed` d'origine `ceo`, altrimenti null. Vuoto se
   * non ha problemi. Il proprietario decide: si può sempre accettare o rifiutare.
   */
  proposalIssues: TaskProposalIssueResponse[] | null;
}

/** Sotto-compiti di un compito, contati alla lettura (puntata 88). */
export interface AgentTaskChildCounts {
  total: number;
  /** Non conclusi: proposti, aperti, in corso o bloccati. */
  open: number;
  byStatus: Record<AgentTaskStatus, number>;
}

/** Il padre di un sotto-compito, letto adesso (puntata 88). */
export interface AgentTaskParentResponse {
  id: string;
  title: string;
  agentKey: AgentTaskAgentKey;
  status: AgentTaskStatus;
}

/** Un sotto-compito nella scheda del padre (puntata 88). */
export interface AgentTaskChildResponse {
  id: string;
  origin: AgentTaskOrigin;
  agentKey: AgentTaskAgentKey;
  title: string;
  status: AgentTaskStatus;
  createdAt: string;
  spending: AgentTaskSpendingResponse;
  lastUpdate: AgentTaskLastUpdate | null;
  /** Aperto da solo con una delega (uso ammesso), non dal proprietario. */
  openedByDelegation: boolean;
}

/**
 * Spesa dei modelli del compito più quella dei suoi sotto-compiti (euro, quattro decimali), calcolata alla lettura con le
 * stesse fonti della spesa del compito: somme esatte, nessun arrotondamento.
 */
export interface AgentTaskFamilySpendingResponse {
  chargedEur: string;
  reservedEur: string;
  /** Sotto-compiti contati. */
  children: number;
}

export interface AgentTaskTransitionResponse {
  id: string;
  version: number;
  fromStatus: AgentTaskStatus | null;
  toStatus: AgentTaskStatus;
  reason: string | null;
  actorUserId: string | null;
  actorAgentKey: string | null;
  createdAt: string;
  /** Aggiornamento dell'agente che ha proposto questa chiusura, accettata dal proprietario (puntata 91); null altrimenti. */
  closureReportId: string | null;
}

export interface AgentTaskNextTransition {
  to: AgentTaskStatus;
  reasonRequired: boolean;
}

/** Errori di fila degli aggiornamenti di un compito, calcolati alla lettura e mai salvati (puntata 96). */
export interface AgentTaskUpdateFailures {
  /** Errori di fila, al massimo `HEARTBEAT_FAILURES_READ_MAX`. */
  count: number;
  /** Il battito è fermo sul compito; altrimenti aspetta di più prima di riprovare. */
  stopped: boolean;
  /** Esito dell'ultimo errore contato. */
  lastOutcomeCode: string | null;
  lastReportId: string;
  /** Quando è finito l'ultimo errore contato. */
  lastAt: string;
}

/** Stato del battito per il compito, calcolato alla lettura. */
export interface AgentTaskHeartbeatState {
  /** Battito dell'azienda acceso. */
  companyEnabled: boolean;
  interval: HeartbeatIntervalValue | null;
  /** Il battito chiederebbe aggiornamenti su questo compito (acceso ovunque, compito aperto o in corso). */
  active: boolean;
  /** Prossimo battito previsto (adesso se dovuto), con l'attesa allungata dagli errori di fila; null se non attivo, fermo per gli errori o in attesa delle risposte. */
  nextAt: string | null;
  /** Ultimo salto col motivo; null se l'ultimo giro ha creato un aggiornamento o non è mai passato. */
  skip: { code: HeartbeatSkipCodeValue; since: string } | null;
  /** Errori di fila degli ultimi aggiornamenti, con il battito attivo sul compito; null o assente se non ce ne sono. */
  failures?: AgentTaskUpdateFailures | null;
  /** Il battito è attivo sul compito ma aspetta le risposte del proprietario (puntata 98). */
  waitsForAnswers: boolean;
}

export interface AgentTaskDetailResponse extends AgentTaskResponse {
  transitions: AgentTaskTransitionResponse[];
  allowedTransitions: AgentTaskNextTransition[];
  editable: boolean;
  /** Le note si scrivono adesso (compito non concluso). */
  notesOpen: boolean;
  /** Un aggiornamento si chiede a mano adesso (compito aperto, in corso o bloccato). */
  updateAllowed: boolean;
  /** Compito di rapporto dell'aggiornamento per l'agente responsabile. */
  updateTaskKey: AgentTaskUpdateTaskKey;
  heartbeat: AgentTaskHeartbeatState;
  /** Il padre (solo per un sotto-compito). */
  parent: AgentTaskParentResponse | null;
  /** I sotto-compiti, dal più vecchio (vuoto per un sotto-compito). */
  children: AgentTaskChildResponse[];
  /** Spesa del compito più i suoi sotto-compiti. */
  familySpending: AgentTaskFamilySpendingResponse;
  /** Si può creare un sotto-compito adesso: compito senza padre e non concluso. */
  canHaveChildren: boolean;
  /** La proposta di chiusura più recente dell'agente, in qualunque stato (puntata 91); null se non ne ha mai fatte. */
  closure: AgentTaskClosureResponse | null;
  /** Le domande dell'ultimo aggiornamento che aspettano il proprietario (puntata 98); null se non ce ne sono di aperte. */
  openQuestions: AgentTaskOpenQuestionsResponse | null;
}

/** Risposta dell'agente a un messaggio (puntata 87): il testo l'ha scritto un modello e sta solo nel rapporto. */
export interface AgentTaskNoteAnswerResponse {
  reportId: string;
  answeredAt: string;
  /** Testo della risposta letto dal rapporto (testo semplice); null se non si rilegge. */
  text: string | null;
}

export interface AgentTaskNoteResponse {
  id: string;
  body: string;
  createdBy: string;
  createdAt: string;
  /** Aggiornamento a cui il messaggio risponde (null se nessuno). */
  replyToReportId: string | null;
  expectsAnswer: boolean;
  /** Il messaggio rimanda la chiusura proposta dall'aggiornamento a cui risponde («non ancora», puntata 91). */
  declinesClosure: boolean;
  answer: AgentTaskNoteAnswerResponse | null;
  /** Stato del messaggio, calcolato alla lettura (`agentTaskMessageState`). */
  answerState: AgentTaskMessageState;
}

/** Risposta dell'agente in un aggiornamento, col messaggio risolto (null se il riferimento non è nei dati inviati). */
export interface AgentTaskReplyResponse {
  messageRef: string;
  noteId: string | null;
  answer: string;
  /** La risposta è stata registrata sul messaggio (controlli superati, messaggio ancora senza risposta). */
  recorded: boolean;
}

/** Aggiornamento nella cronologia del compito. */
export interface AgentTaskTimelineUpdate {
  id: string;
  status: AgentTaskLastUpdate['status'];
  origin: AgentTaskLastUpdate['origin'];
  requestedAt: string;
  finishedAt: string | null;
  /** Sintesi del modello (testo semplice), solo se completato e leggibile. */
  summary: string | null;
  /** Domande del modello per il proprietario. */
  questions: string[];
  replies: AgentTaskReplyResponse[];
  /** Controlli superati (null se non completato o senza controlli). */
  checksPassed: boolean | null;
  outcomeCode: string | null;
  /** Sotto-compiti proposti in questo aggiornamento, con l'esito (solo per un aggiornamento del CEO, puntata 88). */
  subtaskProposals: TaskProposalResponse[];
}

export type AgentTaskTimelineItem =
  | { kind: 'message'; at: string; message: AgentTaskNoteResponse }
  | { kind: 'update'; at: string; update: AgentTaskTimelineUpdate };

export type AgentTaskTimelineResponse = ListResponse<AgentTaskTimelineItem>;

export type AgentTaskListResponse = ListResponse<AgentTaskResponse>;
export type AgentTaskNoteListResponse = ListResponse<AgentTaskNoteResponse>;

export interface AgentTaskHeartbeatVersionResponse {
  id: string;
  version: number;
  enabled: boolean;
  interval: HeartbeatIntervalValue | null;
  reason: string;
  createdBy: string;
  createdAt: string;
}

export type AgentTaskHeartbeatVersionListResponse = ListResponse<AgentTaskHeartbeatVersionResponse>;

/** Compito saltato dal battito, col motivo. */
export interface AgentTaskHeartbeatSkipItem {
  taskId: string;
  title: string;
  agentKey: AgentTaskAgentKey;
  code: HeartbeatSkipCodeValue;
  since: string;
  /** Solo per `UPDATES_FAILING`: quanti errori di fila e l'ultimo. */
  failures?: AgentTaskUpdateFailures | null;
}

export interface AgentTaskHeartbeatResponse {
  /** 0 se mai impostato (spento). */
  version: number;
  enabled: boolean;
  interval: HeartbeatIntervalValue | null;
  reason: string | null;
  createdBy: string | null;
  createdAt: string | null;
  intervals: HeartbeatIntervalValue[];
  /** Compiti aperti o in corso col battito acceso (quelli che il battito guarda quando è acceso). */
  activeTasks: number;
  /**
   * Stima del mese, solo informativa: costo massimo di un aggiornamento di ciascun compito × battiti possibili da adesso
   * alla fine del mese di Roma con l'intervallo in uso. Null senza intervallo o se un costo massimo non si calcola.
   */
  estimate: {
    interval: HeartbeatIntervalValue | null;
    beatsPerTask: number;
    monthEur: string | null;
    tasks: { taskId: string; title: string; agentKey: AgentTaskAgentKey; maxCostEur: string | null }[];
  };
  /** Compiti saltati adesso, col motivo (dal più recente). */
  skipped: AgentTaskHeartbeatSkipItem[];
  now: string;
}

// ---------------------------------------------------------------------------------------------------------------
// Conversazione nel compito (migrazione 0072, puntata 87)
// ---------------------------------------------------------------------------------------------------------------

/**
 * Stato di un messaggio del proprietario, calcolato alla lettura e mai salvato:
 * - `waiting`: aspetta una risposta e non l'ha ancora, sul compito non concluso;
 * - `answered`: un aggiornamento con i controlli superati gli ha risposto (anche se non la chiedeva);
 * - `closed_without_answer`: aspettava una risposta e il compito si è concluso, respinto o annullato prima;
 * - `none`: non chiedeva una risposta e non ne ha.
 */
export const AGENT_TASK_MESSAGE_STATES = ['waiting', 'answered', 'closed_without_answer', 'none'] as const;
export type AgentTaskMessageState = (typeof AGENT_TASK_MESSAGE_STATES)[number];

/** Stati finali del compito (copia di `FINAL_AGENT_TASK_STATUSES` di core, controllata da una prova). */
export const AGENT_TASK_FINAL_STATUSES: readonly AgentTaskStatus[] = ['done', 'rejected', 'cancelled'];

export function agentTaskMessageState(input: { expectsAnswer: boolean; answered: boolean; taskStatus: AgentTaskStatus }): AgentTaskMessageState {
  if (input.answered) return 'answered';
  if (!input.expectsAnswer) return 'none';
  return AGENT_TASK_FINAL_STATUSES.includes(input.taskStatus) ? 'closed_without_answer' : 'waiting';
}

/** Soglie (proposte) della riga «Da guardare» della Home: in attesa da oltre 24 ore, chiusi senza risposta negli ultimi 7 giorni. */
export const AGENT_TASK_MESSAGE_WAITING_ALERT_HOURS = 24;
export const AGENT_TASK_MESSAGE_CLOSED_ALERT_DAYS = 7;

/** Riferimento di un messaggio nei dati dell'aggiornamento: «M1», «M2»… */
export const AGENT_TASK_MESSAGE_REF = /^M\d{1,2}$/;
/** Riferimento di un aggiornamento precedente nei dati: «U1»… */
export const AGENT_TASK_UPDATE_REF = /^U\d$/;

// ---------------------------------------------------------------------------------------------------------------
// Aggiornamento dell'agente: dati in ingresso (forma chiusa), risposta, controlli
// ---------------------------------------------------------------------------------------------------------------

/** Tetti dei dati in ingresso (testi ripuliti da `redactForModel` e troncati). */
export const AGENT_TASK_UPDATE_INPUT_LIMITS = Object.freeze({
  title: 200,
  description: 2000,
  /** Note (versioni 1 e 2) e messaggi (versione 3) inviati al più: quelli in attesa di risposta hanno la precedenza. */
  notes: 10,
  note: 800,
  /**
   * Messaggi che rispondono a un aggiornamento con domande (puntata 98): i più recenti arrivano interi, gli altri col tetto di
   * sempre. Il messaggio scritto è al più di 4000 caratteri; i segnaposto della ripulitura possono allungarlo fino a otto
   * volte («1€» ⇒ «[importo omesso]»), e il tetto li comprende, così nessuna risposta si taglia.
   */
  answersNotes: 3,
  answersNote: 32_000,
  updates: 5,
  updateText: 600,
  /** Domande di un aggiornamento precedente riportate nei dati (versione 3). */
  updateQuestions: 5,
  updateQuestion: 300,
  linkTitle: 200,
});
const IL = AGENT_TASK_UPDATE_INPUT_LIMITS;

const count = z.number().int().nonnegative();
const instant = z.iso.datetime({ offset: false });
const euro4 = z.string().regex(/^\d{1,12}\.\d{4}$/, 'Importo in euro con quattro decimali');
const limitedText = (max: number) => z.string().max(max);

/** Stato suggerito dall'agente: mai applicato, lo legge il proprietario. */
export const AGENT_TASK_SUGGESTED_STATUSES = ['continua', 'bloccato', 'da_chiudere'] as const;
export type AgentTaskSuggestedStatus = (typeof AGENT_TASK_SUGGESTED_STATUSES)[number];

/** Ruoli dei destinatari ammessi, in parole: al modello arrivano solo questi, mai indirizzi, nomi o domini. */
export const AGENT_TASK_EMAIL_RECIPIENT_ROLES = ['email del cliente', 'referente principale', 'altro referente', 'email del lead'] as const;
export type AgentTaskEmailRecipientRole = (typeof AGENT_TASK_EMAIL_RECIPIENT_ROLES)[number];
/** Riferimento di un destinatario nei dati: «R1», «R2»… */
export const AGENT_TASK_EMAIL_RECIPIENT_REF = /^R\d{1,2}$/;
/** Destinatari elencati al più (oltre, gli altri non si possono proporre). */
export const AGENT_TASK_EMAIL_MAX_RECIPIENTS = 20;

const taskShapeV1 = {
  /** Versione del compito letta: cambia con ogni modifica e cambio di stato (serve a «nulla di nuovo»). */
  version: count.min(1),
  origin: z.enum(AGENT_TASK_ORIGINS),
  status: z.enum(AGENT_TASK_STATUSES),
  title: limitedText(IL.title),
  description: limitedText(IL.description),
  deadline: dateSchema.nullable(),
  daysToDeadline: z.number().int().nullable(),
  createdOn: dateSchema,
};

const factsShapeV1 = {
  /** Oggi a Roma. */
  today: dateSchema,
  agentKey: z.enum(AGENT_TASK_AGENT_KEYS),
  task: z.strictObject(taskShapeV1),
  spending: z.strictObject({
    maxCostEur: euro4.nullable(),
    chargedEur: euro4,
    reservedEur: euro4,
    reached: z.boolean(),
  }),
  notes: z.strictObject({
    /** Note in tutto (serve a «nulla di nuovo»). */
    total: count,
    items: z.array(z.strictObject({ ref: z.string().regex(/^N\d{1,2}$/), at: instant, text: limitedText(IL.note) })).max(IL.notes),
  }),
  updates: z.strictObject({
    /** Aggiornamenti completati con i controlli superati, in tutto. */
    total: count,
    items: z
      .array(
        z.strictObject({
          ref: z.string().regex(/^U\d$/),
          at: instant,
          summary: limitedText(IL.updateText),
          nextStep: limitedText(IL.updateText),
          suggestedStatus: z.enum(AGENT_TASK_SUGGESTED_STATUSES),
        }),
      )
      .max(IL.updates),
  }),
  link: z.strictObject({ kind: z.enum(AGENT_TASK_LINK_KINDS), title: limitedText(IL.linkTitle).nullable() }).nullable(),
};

/** Dati degli aggiornamenti scritti fino all'11/12/2026 (puntata 62): senza permesso né destinatari delle email. */
export const agentTaskUpdateFactsV1Schema = z.strictObject({ schemaVersion: z.literal(1), ...factsShapeV1 });
export type AgentTaskUpdateFactsV1 = z.output<typeof agentTaskUpdateFactsV1Schema>;

const emailTaskShape = {
  ...taskShapeV1,
  /** Il proprietario permette all'agente di proporre un'email (sempre da approvare). */
  mayProposeEmail: z.boolean(),
};

/**
 * Destinatari che l'agente può indicare in un'email proposta: vuoto se il permesso è spento o il collegamento non ha
 * indirizzi. Solo il riferimento e il ruolo in parole; `fingerprint` è l'impronta dei record (tipo e identificativo,
 * mai l'indirizzo), che il codice ricontrolla quando l'aggiornamento si completa.
 */
const emailRecipientsShape = z.strictObject({
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/).nullable(),
  items: z
    .array(z.strictObject({ ref: z.string().regex(AGENT_TASK_EMAIL_RECIPIENT_REF), role: z.enum(AGENT_TASK_EMAIL_RECIPIENT_ROLES) }))
    .max(AGENT_TASK_EMAIL_MAX_RECIPIENTS),
});

type EmailFactsShape = { task: { mayProposeEmail: boolean }; emailRecipients: { fingerprint: string | null; items: { ref: string }[] } };

function refineEmailRecipients(value: EmailFactsShape, ctx: z.RefinementCtx): void {
  const items = value.emailRecipients.items;
  if (!value.task.mayProposeEmail && items.length > 0) {
    ctx.addIssue({ code: 'custom', path: ['emailRecipients'], message: 'Senza permesso nessun destinatario' });
  }
  if ((items.length > 0) !== (value.emailRecipients.fingerprint !== null)) {
    ctx.addIssue({ code: 'custom', path: ['emailRecipients', 'fingerprint'], message: 'Impronta solo con i destinatari' });
  }
  items.forEach((item, index) => {
    if (item.ref !== `R${index + 1}`) ctx.addIssue({ code: 'custom', path: ['emailRecipients', 'items', index, 'ref'], message: 'Riferimenti in fila' });
  });
}

/** Dati degli aggiornamenti scritti dall'11 al 12/12/2026 (puntata 85): permesso di proporre email e destinatari ammessi. */
export const agentTaskUpdateFactsV2Schema = z
  .strictObject({
    schemaVersion: z.literal(2),
    ...factsShapeV1,
    task: z.strictObject(emailTaskShape),
    emailRecipients: emailRecipientsShape,
  })
  .superRefine(refineEmailRecipients);
export type AgentTaskUpdateFactsV2 = z.output<typeof agentTaskUpdateFactsV2Schema>;

/**
 * Versione dei dati di adesso (puntata 91): oltre a quelli della versione 4, l'identificativo degli aggiornamenti
 * precedenti (solo per i rimandi dell'interfaccia) e il segno dei messaggi che rimandano una chiusura proposta. Con la
 * puntata 88 (versione 4) erano arrivati i sotto-compiti (`subtasks`). Con la
 * puntata 87 (versione 3) erano arrivati i messaggi del proprietario «M1»… al posto delle note «N1»… (con l'aggiornamento
 * a cui rispondono, se chiedono una risposta e se l'hanno già) e le domande degli aggiornamenti precedenti.
 */
export const AGENT_TASK_UPDATE_FACTS_SCHEMA_VERSION = 5;

const messageShape = {
  ref: z.string().regex(AGENT_TASK_MESSAGE_REF),
  /** Identificativo del messaggio: serve solo al codice per registrare la risposta; il modello usa il riferimento. */
  noteId: z.uuid(),
  at: instant,
  /** Al più `note` caratteri; `answersNote` per le risposte del proprietario alle domande (puntata 98). */
  text: limitedText(IL.answersNote),
  /** Aggiornamento a cui il messaggio risponde, se è tra quelli inviati («U1»…). */
  replyTo: z.string().regex(AGENT_TASK_UPDATE_REF).nullable(),
  /** Risponde a un aggiornamento che non è tra quelli inviati (più vecchio, o con errori gravi). */
  repliesToOlderUpdate: z.boolean(),
  /** Il proprietario aspetta una risposta. */
  expectsAnswer: z.boolean(),
  /** Ha già una risposta registrata. */
  answered: z.boolean(),
};

const updateShape = {
  ref: z.string().regex(AGENT_TASK_UPDATE_REF),
  at: instant,
  summary: limitedText(IL.updateText),
  nextStep: limitedText(IL.updateText),
  suggestedStatus: z.enum(AGENT_TASK_SUGGESTED_STATUSES),
  /** Le domande che quell'aggiornamento faceva al proprietario. */
  questions: z.array(limitedText(IL.updateQuestion)).max(IL.updateQuestions),
};

const factsShapeV3 = {
  today: factsShapeV1.today,
  agentKey: factsShapeV1.agentKey,
  task: z.strictObject(emailTaskShape),
  spending: factsShapeV1.spending,
  messages: z.strictObject({
    /** Messaggi in tutto, scritti prima della richiesta dell'aggiornamento (serve a «nulla di nuovo»). */
    total: count,
    /** Messaggi in attesa di risposta, in tutto (anche quelli non inviati per il tetto). */
    waiting: count,
    items: z.array(z.strictObject(messageShape)).max(IL.notes),
  }),
  updates: z.strictObject({
    /** Aggiornamenti completati con i controlli superati, in tutto. */
    total: count,
    items: z.array(z.strictObject(updateShape)).max(IL.updates),
  }),
  link: factsShapeV1.link,
  emailRecipients: emailRecipientsShape,
};

type MessagesFactsShape = EmailFactsShape & {
  messages: { items: { ref: string; replyTo: string | null; repliesToOlderUpdate: boolean }[] };
  updates: { items: { ref: string }[] };
};

function refineMessages(value: MessagesFactsShape, ctx: z.RefinementCtx): void {
  refineEmailRecipients(value, ctx);
  value.messages.items.forEach((item, index) => {
    if (item.ref !== `M${index + 1}`) ctx.addIssue({ code: 'custom', path: ['messages', 'items', index, 'ref'], message: 'Riferimenti in fila' });
  });
  const updateRefs = new Set(value.updates.items.map((item) => item.ref));
  value.messages.items.forEach((item, index) => {
    if (item.replyTo !== null && !updateRefs.has(item.replyTo)) {
      ctx.addIssue({ code: 'custom', path: ['messages', 'items', index, 'replyTo'], message: 'Aggiornamento non tra quelli inviati' });
    }
    if (item.replyTo !== null && item.repliesToOlderUpdate) {
      ctx.addIssue({ code: 'custom', path: ['messages', 'items', index, 'repliesToOlderUpdate'], message: 'O inviato, o più vecchio' });
    }
  });
}

/** Dati degli aggiornamenti scritti dal 12 al 14/12/2026 (puntata 87): messaggi, senza sotto-compiti. */
export const agentTaskUpdateFactsV3Schema = z.strictObject({ schemaVersion: z.literal(3), ...factsShapeV3 }).superRefine(refineMessages);
export type AgentTaskUpdateFactsV3 = z.output<typeof agentTaskUpdateFactsV3Schema>;

/** Riferimento di un sotto-compito nei dati del padre: «S1»… (puntata 88). */
export const AGENT_TASK_SUBTASK_REF = /^S\d{1,2}$/;

/** Proposte di sotto-compiti al più in una risposta del CEO (puntata 88). */
export const AGENT_TASK_SUBTASK_MAX_PROPOSALS = 2;

/** Agenti a cui il CEO può proporre un sotto-compito: mai a sé stesso. */
export const AGENT_TASK_SUBTASK_AGENT_KEYS = ['cfo', 'cmo', 'cto', 'rnd'] as const satisfies readonly AgentTaskAgentKey[];

/** Tetti dei dati dei sotto-compiti (testi ripuliti da `redactForModel` e troncati, elenchi accorciati). */
export const AGENT_TASK_SUBTASK_INPUT_LIMITS = Object.freeze({
  children: 10,
  title: 200,
  description: 2000,
  summary: 600,
});
const SL = AGENT_TASK_SUBTASK_INPUT_LIMITS;

/**
 * Sotto-compiti nei dati (puntata 88). Per un compito padre i figli «S1»… (al più 10, dal più vecchio) con agente,
 * stato, titolo ripulito e la sintesi del loro ultimo aggiornamento completato con i controlli superati, come dato; per un
 * figlio il titolo e la descrizione del padre, ripuliti. `canPropose` dice se l'agente può proporre sotto-compiti: solo il
 * CEO, su un compito che non è a sua volta un sotto-compito.
 */
const subtasksShape = z.strictObject({
  canPropose: z.boolean(),
  /** Quante proposte del CEO possono ancora nascere oggi sotto il tetto giornaliero (solo con `canPropose`). */
  proposalsRemainingToday: count.nullable(),
  parent: z
    .strictObject({
      agentKey: z.enum(AGENT_TASK_AGENT_KEYS),
      status: z.enum(AGENT_TASK_STATUSES),
      title: limitedText(SL.title),
      description: limitedText(SL.description),
    })
    .nullable(),
  children: z.strictObject({
    /** Sotto-compiti in tutto (anche quelli lasciati fuori dall'elenco). */
    total: count,
    items: z
      .array(
        z.strictObject({
          ref: z.string().regex(AGENT_TASK_SUBTASK_REF),
          /** Solo per il rimando dell'interfaccia: il modello usa il riferimento. */
          taskId: z.uuid(),
          agentKey: z.enum(AGENT_TASK_AGENT_KEYS),
          status: z.enum(AGENT_TASK_STATUSES),
          title: limitedText(SL.title),
          /** Ultimo aggiornamento completato con i controlli superati (scritto da un modello: è un dato). */
          lastUpdate: z
            .strictObject({ at: instant, summary: limitedText(SL.summary), suggestedStatus: z.enum(AGENT_TASK_SUGGESTED_STATUSES) })
            .nullable(),
        }),
      )
      .max(SL.children),
  }),
});

type SubtasksFactsShape = MessagesFactsShape & { agentKey: AgentTaskAgentKey; subtasks: z.output<typeof subtasksShape> };

function refineSubtasks(value: SubtasksFactsShape, ctx: z.RefinementCtx): void {
  refineMessages(value, ctx);
  const { subtasks } = value;
  if (subtasks.canPropose && (value.agentKey !== 'ceo' || subtasks.parent !== null)) {
    ctx.addIssue({ code: 'custom', path: ['subtasks', 'canPropose'], message: 'Propone sotto-compiti solo il CEO su un compito principale' });
  }
  if (subtasks.canPropose !== (subtasks.proposalsRemainingToday !== null)) {
    ctx.addIssue({ code: 'custom', path: ['subtasks', 'proposalsRemainingToday'], message: 'Tetto rimasto solo con le proposte' });
  }
  if (subtasks.parent !== null && subtasks.children.total > 0) {
    ctx.addIssue({ code: 'custom', path: ['subtasks', 'children'], message: 'Un sotto-compito non ha figli' });
  }
  if (subtasks.children.items.length > subtasks.children.total) {
    ctx.addIssue({ code: 'custom', path: ['subtasks', 'children', 'total'], message: 'Totale minore degli elencati' });
  }
  subtasks.children.items.forEach((item, index) => {
    if (item.ref !== `S${index + 1}`) ctx.addIssue({ code: 'custom', path: ['subtasks', 'children', 'items', index, 'ref'], message: 'Riferimenti in fila' });
  });
}

/** Dati degli aggiornamenti scritti dal 14 al 15/12/2026 (puntata 88): sotto-compiti, senza i dati della chiusura proposta. */
export const agentTaskUpdateFactsV4Schema = z
  .strictObject({ schemaVersion: z.literal(4), ...factsShapeV3, subtasks: subtasksShape })
  .superRefine(refineSubtasks);
export type AgentTaskUpdateFactsV4 = z.output<typeof agentTaskUpdateFactsV4Schema>;

export const agentTaskUpdateFactsSchema = z
  .strictObject({
    schemaVersion: z.literal(AGENT_TASK_UPDATE_FACTS_SCHEMA_VERSION),
    ...factsShapeV3,
    messages: z.strictObject({
      total: count,
      waiting: count,
      items: z
        .array(
          z.strictObject({
            ...messageShape,
            /** Con questo messaggio il proprietario ha risposto «non ancora» a una chiusura proposta: dice che cosa manca. */
            declinesClosure: z.boolean(),
          }),
        )
        .max(IL.notes),
    }),
    updates: z.strictObject({
      total: count,
      items: z
        .array(
          z.strictObject({
            ...updateShape,
            /** Rapporto dell'aggiornamento: solo per il rimando dell'interfaccia, il modello usa il riferimento. */
            reportId: z.uuid(),
          }),
        )
        .max(IL.updates),
    }),
    subtasks: subtasksShape,
  })
  .superRefine(refineSubtasks);
export type AgentTaskUpdateFacts = z.output<typeof agentTaskUpdateFactsSchema>;
export type AgentTaskUpdateMessageFact = AgentTaskUpdateFacts['messages']['items'][number];
export type AgentTaskSubtaskFact = AgentTaskUpdateFacts['subtasks']['children']['items'][number];
export const AGENT_TASK_UPDATE_DATA_GROUPS = [
  'today',
  'agentKey',
  'task',
  'spending',
  'messages',
  'updates',
  'link',
  'emailRecipients',
  'subtasks',
] as (keyof AgentTaskUpdateFacts)[];
export type AgentTaskUpdateDataGroup = keyof AgentTaskUpdateFacts;

/** Dati salvati di qualunque versione (per rileggere gli aggiornamenti scritti prima delle puntate 85, 87, 88 e 91). */
export const agentTaskUpdateStoredFactsSchema = z.discriminatedUnion('schemaVersion', [
  agentTaskUpdateFactsV1Schema,
  agentTaskUpdateFactsV2Schema,
  agentTaskUpdateFactsV3Schema,
  agentTaskUpdateFactsV4Schema,
  agentTaskUpdateFactsSchema,
]);
export type AgentTaskUpdateStoredFacts = z.output<typeof agentTaskUpdateStoredFactsSchema>;

/** Messaggi inviati in un aggiornamento (dati dalla versione 3 in poi; le versioni precedenti non li hanno). */
export function agentTaskUpdateMessagesOf(facts: unknown): AgentTaskUpdateFactsV3['messages']['items'] {
  const parsed = agentTaskUpdateStoredFactsSchema.safeParse(facts);
  if (!parsed.success || parsed.data.schemaVersion < 3) return [];
  return (parsed.data as AgentTaskUpdateFactsV3 | AgentTaskUpdateFactsV4 | AgentTaskUpdateFacts).messages.items;
}

/** Sotto-compiti nei dati inviati (dalla versione 4): null per i dati scritti prima della puntata 88. */
export function agentTaskSubtasksOf(facts: unknown): AgentTaskUpdateFacts['subtasks'] | null {
  const parsed = agentTaskUpdateStoredFactsSchema.safeParse(facts);
  return parsed.success && 'subtasks' in parsed.data ? parsed.data.subtasks : null;
}


export const AGENT_TASK_UPDATE_LIMITS = {
  summary: 600,
  progress: 1000,
  nextStep: 500,
  questions: 5,
  question: 300,
  obstacles: 5,
  obstacle: 300,
  statusReason: 300,
  /** Risposte ai messaggi del proprietario (puntata 87). */
  replies: 5,
  reply: 800,
  /** Chiusura proposta (puntata 91): che cosa risulta fatto, coi riferimenti, e che cosa resta aperto. */
  closureResults: 5,
  closureResult: 300,
  closureRefs: 3,
  closureLeftOpen: 5,
  closureOpenItem: 300,
} as const;
const OL = AGENT_TASK_UPDATE_LIMITS;

/** Tetti dell'email proposta: quelli dell'invio, con un testo più corto. */
export const AGENT_TASK_EMAIL_LIMITS = {
  subject: OUTBOUND_EMAIL_LIMITS.subjectChars,
  body: 4000,
  reason: 500,
} as const;
const EL = AGENT_TASK_EMAIL_LIMITS;

const proposedEmailSubject = z
  .string()
  .describe(`Oggetto in italiano, una sola riga, al massimo ${EL.subject} caratteri, testo semplice.`)
  .refine((value) => value.trim() !== '', 'Oggetto vuoto')
  .refine((value) => !/[\r\n]/.test(value), "L'oggetto sta su una riga")
  .refine((value) => !MAIL_DRAFT_FORBIDDEN.test(value) && !MAIL_DRAFT_HTML_TAG.test(value), "Caratteri o markup non ammessi nell'oggetto")
  .refine((value) => Array.from(value.trim()).length <= EL.subject, 'Oggetto troppo lungo');

const proposedEmailBody = z
  .string()
  .describe(`Testo della email in italiano, testo semplice (niente HTML né Markdown), al massimo ${EL.body} caratteri.`)
  .refine((value) => value.trim() !== '', 'Testo vuoto')
  .refine((value) => !MAIL_DRAFT_FORBIDDEN.test(value.replace(/\r\n?/g, '\n')) && !MAIL_DRAFT_HTML_TAG.test(value), 'Caratteri o markup non ammessi nel testo')
  .refine((value) => Array.from(value).length <= EL.body, 'Testo troppo lungo')
  .refine((value) => value.split('\n').length <= OUTBOUND_EMAIL_LIMITS.bodyLines, 'Troppe righe');

/**
 * Email proposta dall'agente (puntata 85): al più una per aggiornamento, verso un destinatario dei dati (`R1`…). Non
 * parte: il codice la controlla e ne fa una richiesta di consenso sul testo esatto. Senza permesso o senza destinatari
 * nei dati il codice la scarta col motivo (lo schema non lo sa: i dati non sono nella risposta).
 */
export const agentTaskProposedEmailSchema = z.strictObject({
  recipientRef: z.string().describe('Il riferimento del destinatario tra quelli dei dati, come R1.'),
  subject: proposedEmailSubject,
  body: proposedEmailBody,
  reason: reportPlainText(EL.reason, 'Perché serve questa email adesso, per il proprietario.'),
});
export type AgentTaskProposedEmail = z.output<typeof agentTaskProposedEmailSchema>;

/** Risposta a un messaggio del proprietario, col suo riferimento («M1»…). */
export const agentTaskReplySchema = z.strictObject({
  messageRef: z.string().describe('Il riferimento del messaggio del proprietario a cui rispondi, come M1.'),
  answer: reportPlainText(OL.reply, 'La tua risposta al messaggio, in italiano: rispondi, non agire.'),
});
export type AgentTaskReply = z.output<typeof agentTaskReplySchema>;

/** Tetti di una proposta di sotto-compito: quelli delle proposte della pianificazione del CEO. */
export const AGENT_TASK_SUBTASK_LIMITS = { title: 200, description: 2000, reason: 500 } as const;
const SBL = AGENT_TASK_SUBTASK_LIMITS;

/**
 * Sotto-compito proposto dal CEO nell'aggiornamento di un suo compito (puntata 88): agente, titolo, che cosa fare, perché.
 * Non nasce dal modello: il codice lo crea come proposta da accettare (o lo apre una delega valida), oppure lo scarta col
 * motivo. Un agente fuori dal registro rende la risposta non valida (`OUTPUT_INVALID`, nulla nasce); il CEO stesso o
 * l'agente del compito si scartano con `AGENT_NOT_ALLOWED`.
 */
export const agentTaskSubtaskProposalSchema = z.strictObject({
  agentKey: z.enum(AGENT_TASK_AGENT_KEYS).describe('Agente a cui affidare il sotto-compito: cfo, cmo, cto o rnd (mai te stesso).'),
  title: reportPlainText(SBL.title, 'Titolo breve del sotto-compito.'),
  description: reportPlainText(SBL.description, 'Che cosa va fatto, solo dai dati ricevuti.'),
  reason: reportPlainText(SBL.reason, 'Perché lo proponi adesso, per il proprietario.'),
});
export type AgentTaskSubtaskProposal = z.output<typeof agentTaskSubtaskProposalSchema>;

/**
 * Chiusura proposta dall'agente (puntata 91): presente se e solo se `suggestedStatus` è `da_chiudere`. Ogni risultato cita
 * da 1 a 3 dati ricevuti: messaggi del proprietario («M1»), sotto-compiti («S1»), aggiornamenti precedenti («U1»). Non
 * chiude nulla: decide il proprietario.
 */
export const agentTaskClosureSchema = z.strictObject({
  results: reportLimitedArray(
    z.strictObject({
      text: reportPlainText(OL.closureResult, 'Che cosa risulta fatto, solo dai dati ricevuti.'),
      refs: reportLimitedArray(
        z.string().describe('Un riferimento dei dati ricevuti: M1 (messaggio), S1 (sotto-compito) o U1 (aggiornamento precedente).'),
        OL.closureRefs,
        'Dove si vede nei dati ricevuti, almeno un riferimento.',
      ).refine((refs) => refs.length >= 1, 'Serve almeno un riferimento'),
    }),
    OL.closureResults,
    'Che cosa risulta fatto, almeno una voce.',
  ).refine((results) => results.length >= 1, 'Serve almeno un risultato'),
  leftOpen: reportLimitedArray(
    reportPlainText(OL.closureOpenItem, 'Una cosa che resta aperta se il compito si chiude adesso.'),
    OL.closureLeftOpen,
    'Che cosa resta aperto; elenco vuoto se nulla.',
  ),
});
export type AgentTaskClosure = z.output<typeof agentTaskClosureSchema>;

const agentTaskUpdateOutputObject = z.strictObject({
  summary: reportPlainText(OL.summary, 'Sintesi dello stato del compito in italiano.'),
  progress: reportPlainText(OL.progress, 'Avanzamento: che cosa risulta fatto e che cosa manca, solo dai dati ricevuti.'),
  nextStep: reportPlainText(OL.nextStep, 'Il prossimo passo che proponi al proprietario (non lo esegui).'),
  questions: reportLimitedArray(reportPlainText(OL.question, 'Una domanda per il proprietario.'), OL.questions, 'Domande per il proprietario.'),
  obstacles: reportLimitedArray(reportPlainText(OL.obstacle, 'Un ostacolo che vedi.'), OL.obstacles, 'Ostacoli.'),
  suggestedStatus: z
    .enum(AGENT_TASK_SUGGESTED_STATUSES)
    .describe('continua: il compito va avanti; bloccato: serve qualcosa dal proprietario; da_chiudere: sembra concluso.'),
  suggestedStatusReason: reportPlainText(OL.statusReason, 'Perché suggerisci quello stato.'),
  proposedEmail: agentTaskProposedEmailSchema
    .nullable()
    .describe('Email da proporre al proprietario, solo se davvero serve e solo con destinatari nei dati; altrimenti null.'),
  replies: reportLimitedArray(
    agentTaskReplySchema,
    OL.replies,
    'Risposte ai messaggi del proprietario (messages), una per messaggio: prima quelli con expectsAnswer vero e answered falso.',
  ),
  proposedSubtasks: reportLimitedArray(
    agentTaskSubtaskProposalSchema,
    AGENT_TASK_SUBTASK_MAX_PROPOSALS,
    'Sotto-compiti da proporre al proprietario per altri reparti, al più 2; solo se subtasks.canPropose è vero, altrimenti elenco vuoto.',
  ),
  closure: agentTaskClosureSchema
    .nullable()
    .describe('Proposta di chiusura: obbligatoria se suggestedStatus è da_chiudere, null in ogni altro caso.'),
});

/** Due risposte allo stesso messaggio sono un errore di forma: la risposta del modello non vale (`OUTPUT_INVALID`). */
function refineReplies(value: z.output<typeof agentTaskUpdateOutputObject>, ctx: z.RefinementCtx): void {
  const seen = new Set<string>();
  value.replies.forEach((reply, index) => {
    if (seen.has(reply.messageRef)) {
      ctx.addIssue({ code: 'custom', path: ['replies', index, 'messageRef'], message: 'Due risposte allo stesso messaggio' });
    }
    seen.add(reply.messageRef);
  });
  if (value.closure !== null && value.suggestedStatus !== 'da_chiudere') {
    ctx.addIssue({ code: 'custom', path: ['closure'], message: 'La proposta di chiusura c’è solo con «da chiudere»' });
  }
}

/** Forma chiesta al modello: con `da_chiudere` la proposta di chiusura è obbligatoria, altrimenti vietata (puntata 91). */
export const agentTaskUpdateOutputSchema = agentTaskUpdateOutputObject.superRefine((value, ctx) => {
  refineReplies(value, ctx);
  if (value.closure === null && value.suggestedStatus === 'da_chiudere') {
    ctx.addIssue({ code: 'custom', path: ['closure'], message: 'Con «da chiudere» serve la proposta di chiusura' });
  }
});
export type AgentTaskUpdateOutput = z.output<typeof agentTaskUpdateOutputSchema>;

/**
 * Risposte salvate di qualunque epoca: quelle scritte prima della puntata 85 non hanno `proposedEmail`, che vale null;
 * quelle scritte prima della puntata 87 non hanno `replies`, che vale un elenco vuoto; quelle scritte prima della
 * puntata 91 non hanno `closure`, che vale null anche con `da_chiudere` (e allora non è una proposta di chiusura). Si usa solo per rileggere; al
 * modello va `agentTaskUpdateOutputSchema`.
 */
export const agentTaskUpdateStoredOutputSchema = z.preprocess((value) => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
  let out: Record<string, unknown> = value as Record<string, unknown>;
  if (!('proposedEmail' in out)) out = { ...out, proposedEmail: null };
  if (!('replies' in out)) out = { ...out, replies: [] };
  if (!('proposedSubtasks' in out)) out = { ...out, proposedSubtasks: [] };
  if (!('closure' in out)) out = { ...out, closure: null };
  return out;
}, agentTaskUpdateOutputObject.superRefine(refineReplies));

export function isAgentTaskUpdateOutput(output: object): output is AgentTaskUpdateOutput {
  return 'suggestedStatus' in output && 'nextStep' in output && 'obstacles' in output;
}

/**
 * Controlli dell'aggiornamento. `email_terms` ed `email_contacts` (puntata 85) guardano solo l'email proposta: condizioni
 * commerciali, prezzi, sconti, totali, impegni e rifiuti; indirizzi, telefoni, IBAN e collegamenti web. I controlli salvati
 * prima ne hanno solo due.
 */
export const AGENT_TASK_UPDATE_CHECK_KINDS = [
  'numbers',
  'actions',
  'email_terms',
  'email_contacts',
  'reply_refs',
  'questions_answered',
  'subtasks_allowed',
  // chiusura proposta (puntata 91)
  'closure_refs',
  'closure_subtasks',
  'closure_messages',
] as const;
export type AgentTaskUpdateCheckKind = (typeof AGENT_TASK_UPDATE_CHECK_KINDS)[number];
export const AGENT_TASK_UPDATE_GRAVE_ERRORS = [
  'INVENTED_NUMBER',
  'ACTION_CLAIM',
  'COMMERCIAL_TERMS',
  'CONTACT_DATA',
  'UNKNOWN_REF',
  'SUBTASKS_NOT_ALLOWED',
] as const;
export type AgentTaskUpdateGraveError = (typeof AGENT_TASK_UPDATE_GRAVE_ERRORS)[number];
/** Avvisi (puntate 87 e 91): non tolgono affidabilità all'aggiornamento. */
export const AGENT_TASK_UPDATE_WARNINGS = ['QUESTION_UNANSWERED', 'CLOSURE_WITH_OPEN_SUBTASKS', 'CLOSURE_WITH_WAITING_MESSAGES'] as const;
export type AgentTaskUpdateWarning = (typeof AGENT_TASK_UPDATE_WARNINGS)[number];
const CODE_OF: Readonly<Record<AgentTaskUpdateCheckKind, AgentTaskUpdateGraveError | AgentTaskUpdateWarning>> = {
  numbers: 'INVENTED_NUMBER',
  actions: 'ACTION_CLAIM',
  email_terms: 'COMMERCIAL_TERMS',
  email_contacts: 'CONTACT_DATA',
  reply_refs: 'UNKNOWN_REF',
  questions_answered: 'QUESTION_UNANSWERED',
  subtasks_allowed: 'SUBTASKS_NOT_ALLOWED',
  closure_refs: 'UNKNOWN_REF',
  closure_subtasks: 'CLOSURE_WITH_OPEN_SUBTASKS',
  closure_messages: 'CLOSURE_WITH_WAITING_MESSAGES',
};
const SEVERITY_OF: Readonly<Record<AgentTaskUpdateCheckKind, 'grave' | 'warning'>> = {
  numbers: 'grave',
  actions: 'grave',
  email_terms: 'grave',
  email_contacts: 'grave',
  reply_refs: 'grave',
  questions_answered: 'warning',
  subtasks_allowed: 'grave',
  closure_refs: 'grave',
  closure_subtasks: 'warning',
  closure_messages: 'warning',
};

/** Controlli salvati. Quelli scritti prima della puntata 87 non hanno `warnings` (vale un elenco vuoto). */
export const agentTaskUpdateChecksSchema = z.strictObject({
  results: z
    .array(
      z.strictObject({
        check: z.enum(AGENT_TASK_UPDATE_CHECK_KINDS),
        severity: z.enum(['grave', 'warning']),
        passed: z.boolean(),
        details: z.array(z.string().max(500)).max(MAX_REPORTED_DETAILS),
        count: z.number().int().nonnegative(),
      }),
    )
    .max(AGENT_TASK_UPDATE_CHECK_KINDS.length),
  graveErrors: z.array(z.enum(AGENT_TASK_UPDATE_GRAVE_ERRORS)).max(AGENT_TASK_UPDATE_GRAVE_ERRORS.length),
  warnings: z.array(z.enum(AGENT_TASK_UPDATE_WARNINGS)).max(AGENT_TASK_UPDATE_WARNINGS.length).default([]),
  passed: z.boolean(),
});
export type AgentTaskUpdateChecks = z.output<typeof agentTaskUpdateChecksSchema>;

/** Testi dell'email proposta (oggetto, testo e motivo); vuoto senza email. */
export function agentTaskProposedEmailTexts(output: Pick<AgentTaskUpdateOutput, 'proposedEmail'>): string[] {
  const email = output.proposedEmail;
  return email ? [email.subject, email.body, email.reason] : [];
}

/** Testi della chiusura proposta (risultati e cose aperte); vuoto senza proposta. */
export function agentTaskClosureTexts(output: Pick<AgentTaskUpdateOutput, 'closure'>): string[] {
  const closure = output.closure ?? null;
  return closure ? [...closure.results.map((result) => result.text), ...closure.leftOpen] : [];
}

/** Testi liberi della risposta (dove si cercano numeri e azioni), email proposta e risposte ai messaggi comprese. */
export function agentTaskUpdateTexts(output: AgentTaskUpdateOutput): string[] {
  return [
    output.summary,
    output.progress,
    output.nextStep,
    ...output.questions,
    ...output.obstacles,
    output.suggestedStatusReason,
    ...agentTaskProposedEmailTexts(output),
    ...(output.replies ?? []).map((reply) => reply.answer),
    ...(output.proposedSubtasks ?? []).flatMap((proposal) => [proposal.title, proposal.description, proposal.reason]),
    ...agentTaskClosureTexts(output),
  ];
}

/** I dati dicono che l'agente può proporre sotto-compiti (solo i dati dalla versione 4 del CEO su un compito principale). */
export function agentTaskCanProposeSubtasks(facts: unknown): boolean {
  return agentTaskSubtasksOf(facts)?.canPropose === true;
}

/**
 * Impegni, scadenze promesse, condizioni e rifiuti commerciali a nome dell'azienda (anche in inglese): un'email proposta
 * da un agente non li contiene mai (regola 2: i rifiuti commerciali e gli impegni sono del proprietario).
 */
const EMAIL_COMMITMENT_PATTERN =
  /(?<![\p{L}])(?:garantiam\p{L}*|garantisco|ci\s+impegniamo|mi\s+impegno|promettiam\p{L}*|prometto|assicuriamo|entro\s+(?:il|lo|la|le|i|gli|l['’]|domani|oggi|fine|lunedì|martedì|mercoledì|giovedì|venerdì|sabato|domenica|\d)|condizion[ei]\s+(?:di|contrattual\p{L}*|commercial\p{L}*|economic\p{L}*)|termini\s+(?:di|contrattual\p{L}*|commercial\p{L}*)|penal[ei]|caparra|anticipo|acconto|pagament\p{L}*|fattur\p{L}*|non\s+siamo\s+interessati|non\s+possiamo\s+(?:accettare|procedere)|non\s+procederemo|rifiutiamo|dobbiamo\s+declinare|declin\p{L}*|we\s+guarantee|we\s+commit|we\s+promise|by\s+(?:monday|tuesday|wednesday|thursday|friday|tomorrow|the\s+end)|we\s+decline|not\s+interested)(?![\p{L}])/giu;
/** Prezzi, valute e percentuali (la regola della bozza al lead). */
const EMAIL_PRICE_PATTERN =
  /€|\$|%|(?<![\p{L}])(?:eur|euro|usd|prezz[oi]|tariff[ae]|listino|costo|costi|preventiv\p{L}*|price|prices|cost|quote)(?![\p{L}])/giu;
/** Indirizzi email, collegamenti web, telefoni e IBAN nel testo dell'email: l'agente non li scrive mai. */
const EMAIL_CONTACT_PATTERNS: readonly RegExp[] = [
  /[^\s<>()[\]{}"',;:]+@[^\s<>()[\]{}"',;:]+\.[^\s<>()[\]{}"',;:]+/gu,
  /\b(?:https?:\/\/|www\.)\S+/giu,
  /(?<![\p{L}\d])[A-Z]{2}\d{2}(?:\s?[A-Z0-9]){11,30}(?![\p{L}\d])/gu,
  /\+?\d(?:[\s.-]?\d){6,}/gu,
];

function matchesIn(texts: readonly string[], patterns: readonly RegExp[]): string[] {
  const found = new Set<string>();
  for (const text of texts) for (const pattern of patterns) for (const match of text.matchAll(pattern)) found.add(match[0]);
  return [...found];
}

/** Condizioni commerciali, prezzi, sconti, totali, impegni e rifiuti nell'email proposta, come scritti. */
export function agentTaskEmailTerms(texts: readonly string[]): string[] {
  return [...new Set([...matchesIn(texts, [EMAIL_PRICE_PATTERN, EMAIL_COMMITMENT_PATTERN]), ...discountTerms(texts), ...totalClaims(texts)])];
}

/** Indirizzi, collegamenti, telefoni e IBAN nell'email proposta, come scritti. */
export function agentTaskEmailContacts(texts: readonly string[]): string[] {
  // le date (2026-12-15, 15/12/2026, 15.12.2026) non sono telefoni
  const withoutDates = texts.map((text) => text.replace(/(?<!\d)(?:\d{4}-\d{2}-\d{2}|\d{1,2}[/.]\d{1,2}[/.]\d{2,4})(?!\d)/g, ' '));
  return matchesIn(withoutDates, EMAIL_CONTACT_PATTERNS);
}

const resultOf = (check: AgentTaskUpdateCheckKind, failures: readonly string[]) => ({
  check,
  severity: SEVERITY_OF[check],
  passed: failures.length === 0,
  details: failures.slice(0, MAX_REPORTED_DETAILS).map((detail) => Array.from(detail).slice(0, 500).join('')),
  count: failures.length,
});

/**
 * Controlli della risposta sui dati inviati, puri e deterministici (regola 1): numeri che i dati non contengono
 * (`INVENTED_NUMBER`, nessuna esenzione per i numeri piccoli, come i pareri) e azioni affermate in prima persona
 * (`ACTION_CLAIM`, la regola del rapporto della sera), anche nell'email proposta; nell'email, in più, condizioni
 * commerciali (`COMMERCIAL_TERMS`) e dati di contatto (`CONTACT_DATA`). Con un errore grave l'aggiornamento resta
 * visibile ma non affidabile, non entra nei dati degli aggiornamenti successivi e l'email proposta non nasce.
 */
/** Riferimenti dei messaggi inviati nei dati (solo la versione 3 ne ha). */
function sentMessages(facts: unknown): { ref: string; expectsAnswer: boolean; answered: boolean }[] {
  if (typeof facts !== 'object' || facts === null) return [];
  const messages = (facts as { messages?: { items?: unknown } }).messages?.items;
  if (!Array.isArray(messages)) return [];
  return messages.flatMap((item) => {
    if (typeof item !== 'object' || item === null) return [];
    const { ref, expectsAnswer, answered } = item as { ref?: unknown; expectsAnswer?: unknown; answered?: unknown };
    return typeof ref === 'string' ? [{ ref, expectsAnswer: expectsAnswer === true, answered: answered === true }] : [];
  });
}

/** Riferimenti delle risposte che non sono tra i messaggi inviati, come scritti. */
export function agentTaskUnknownReplyRefs(output: Pick<AgentTaskUpdateOutput, 'replies'>, facts: unknown): string[] {
  const known = new Set(sentMessages(facts).map((message) => message.ref));
  return [...new Set((output.replies ?? []).map((reply) => reply.messageRef).filter((ref) => !known.has(ref)))];
}

/** Messaggi inviati che aspettavano una risposta, non l'avevano e non l'hanno avuta in questo aggiornamento. */
export function agentTaskUnansweredMessages(output: Pick<AgentTaskUpdateOutput, 'replies'>, facts: unknown): string[] {
  const replied = new Set((output.replies ?? []).map((reply) => reply.messageRef));
  return sentMessages(facts)
    .filter((message) => message.expectsAnswer && !message.answered && !replied.has(message.ref))
    .map((message) => message.ref);
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const itemsAt = (facts: unknown, ...path: string[]): Record<string, unknown>[] => {
  let current: unknown = facts;
  for (const key of path) current = isRecord(current) ? current[key] : undefined;
  return Array.isArray(current) ? current.filter(isRecord) : [];
};

/**
 * Riferimenti che una chiusura proposta può citare, risolti dai dati inviati: messaggi («M1»), sotto-compiti («S1») e
 * aggiornamenti precedenti («U1», con il rapporto dalla versione 5 dei dati).
 */
export function agentTaskClosureRefs(facts: unknown): Map<string, Omit<AgentTaskClosureResponse['results'][number]['refs'][number], 'ref'>> {
  const refs = new Map<string, { kind: 'message' | 'subtask' | 'update'; id: string | null }>();
  const add = (kind: 'message' | 'subtask' | 'update', items: Record<string, unknown>[], idField: string) => {
    for (const item of items) {
      const id = item[idField];
      if (typeof item.ref === 'string') refs.set(item.ref, { kind, id: typeof id === 'string' ? id : null });
    }
  };
  add('message', itemsAt(facts, 'messages', 'items'), 'noteId');
  add('subtask', itemsAt(facts, 'subtasks', 'children', 'items'), 'taskId');
  add('update', itemsAt(facts, 'updates', 'items'), 'reportId');
  return refs;
}

/** Riferimenti della chiusura proposta che i dati inviati non hanno, come scritti. */
export function agentTaskUnknownClosureRefs(output: Pick<AgentTaskUpdateOutput, 'closure'>, facts: unknown): string[] {
  if (!output.closure) return [];
  const known = agentTaskClosureRefs(facts);
  return [...new Set(output.closure.results.flatMap((result) => result.refs).filter((ref) => !known.has(ref)))];
}

/** Sotto-compiti non conclusi nei dati inviati (solo quelli elencati: gli altri sono solo contati). */
function openSubtaskRefs(facts: unknown): string[] {
  return itemsAt(facts, 'subtasks', 'children', 'items').flatMap((item) =>
    typeof item.ref === 'string' && !(AGENT_TASK_FINAL_STATUSES as readonly unknown[]).includes(item.status) ? [item.ref] : [],
  );
}

/**
 * Controlli della risposta sui dati inviati, puri e deterministici (regola 1): numeri che i dati non contengono
 * (`INVENTED_NUMBER`) e azioni affermate (`ACTION_CLAIM`) in tutti i testi, risposte ai messaggi comprese; nell'email
 * condizioni commerciali (`COMMERCIAL_TERMS`) e dati di contatto (`CONTACT_DATA`); una risposta a un messaggio che non è
 * nei dati (`UNKNOWN_REF`), come un riferimento della chiusura proposta che i dati non hanno. Avvisi, che non tolgono
 * affidabilità: un messaggio che aspettava una risposta e non l'ha avuta (`QUESTION_UNANSWERED`); una chiusura proposta
 * con sotto-compiti aperti (`CLOSURE_WITH_OPEN_SUBTASKS`) o con messaggi ancora senza risposta
 * (`CLOSURE_WITH_WAITING_MESSAGES`).
 */
export function checkAgentTaskUpdate(output: AgentTaskUpdateOutput, facts: unknown): AgentTaskUpdateChecks {
  const texts = agentTaskUpdateTexts(output);
  const emailTexts = agentTaskProposedEmailTexts(output);
  const replies = output.replies ?? [];
  const results = [
    resultOf(
      'numbers',
      inventedNumbersAgainstFacts(texts, facts, {
        questions: output.questions,
        obstacles: output.obstacles,
        replies,
        proposedSubtasks: output.proposedSubtasks ?? [],
        ...(output.closure ? { closureResults: output.closure.results, closureLeftOpen: output.closure.leftOpen } : {}),
      }),
    ),
    resultOf('actions', eveningReportActionClaims(texts, JSON.stringify(facts))),
    resultOf('email_terms', agentTaskEmailTerms(emailTexts)),
    resultOf('email_contacts', agentTaskEmailContacts(emailTexts)),
    resultOf('reply_refs', agentTaskUnknownReplyRefs(output, facts)),
    resultOf('questions_answered', agentTaskUnansweredMessages(output, facts)),
    resultOf(
      'subtasks_allowed',
      (output.proposedSubtasks ?? []).length > 0 && !agentTaskCanProposeSubtasks(facts)
        ? (output.proposedSubtasks ?? []).map((proposal) => proposal.title)
        : [],
    ),
    resultOf('closure_refs', agentTaskUnknownClosureRefs(output, facts)),
    resultOf('closure_subtasks', output.closure ? openSubtaskRefs(facts) : []),
    resultOf('closure_messages', output.closure ? agentTaskUnansweredMessages(output, facts) : []),
  ];
  const failed = results.filter((result) => !result.passed);
  // Due controlli possono dare lo stesso codice (`UNKNOWN_REF`): ogni codice una volta sola.
  const graveErrors = [...new Set(failed.filter((result) => result.severity === 'grave').map((result) => CODE_OF[result.check] as AgentTaskUpdateGraveError))];
  const warnings = failed.filter((result) => result.severity === 'warning').map((result) => CODE_OF[result.check] as AgentTaskUpdateWarning);
  return { results, graveErrors, warnings, passed: graveErrors.length === 0 };
}

export function parseAgentTaskUpdateChecks(value: unknown): AgentTaskUpdateChecks | null {
  const parsed = agentTaskUpdateChecksSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Azione proposta dall'agente in un aggiornamento (migrazione 0070, puntata 85)
// ---------------------------------------------------------------------------------------------------------------

export const AGENT_TASK_ACTION_KINDS = ['email'] as const;
export type AgentTaskActionKind = (typeof AGENT_TASK_ACTION_KINDS)[number];
export const AGENT_TASK_ACTION_OUTCOMES = ['created', 'discarded'] as const;
export type AgentTaskActionOutcome = (typeof AGENT_TASK_ACTION_OUTCOMES)[number];

/**
 * Perché un'email proposta è stata scartata (uguali al CHECK del database):
 * - `PERMISSION_OFF`: il compito non permette di proporre email (allora o adesso);
 * - `NO_RECIPIENTS`: i dati inviati non avevano destinatari;
 * - `TASK_NOT_ACTIVE`: il compito non è più aperto né in corso;
 * - `UNKNOWN_RECIPIENT`: il riferimento non è tra i destinatari inviati;
 * - `RECIPIENTS_CHANGED`: i destinatari del collegamento sono cambiati dopo l'invio dei dati;
 * - `CHECKS_FAILED`: i controlli dell'aggiornamento hanno trovato errori gravi;
 * - `FORM_INVALID`: oggetto o testo fuori dalle regole dell'invio;
 * - `PENDING_EXISTS`: il compito ha già un'email in attesa del tuo consenso;
 * - `CAPABILITY_DENIED`: l'agente non ha il permesso d'invio, o è sospeso;
 * - `EMERGENCY_STOP`: arresto di emergenza attivo;
 * - `GOVERNOR_DENIED`: il Governor l'ha negata per un'altra regola (col codice);
 * - `CREATE_FAILED`: la richiesta non si è potuta creare (errore inatteso).
 */
export const AGENT_TASK_ACTION_REASON_CODES = [
  'PERMISSION_OFF',
  'NO_RECIPIENTS',
  'TASK_NOT_ACTIVE',
  'UNKNOWN_RECIPIENT',
  'RECIPIENTS_CHANGED',
  'CHECKS_FAILED',
  'FORM_INVALID',
  'PENDING_EXISTS',
  'CAPABILITY_DENIED',
  'EMERGENCY_STOP',
  'GOVERNOR_DENIED',
  'CREATE_FAILED',
] as const;
export type AgentTaskActionReasonCode = (typeof AGENT_TASK_ACTION_REASON_CODES)[number];

/** Esito dell'azione proposta in un aggiornamento: mai il testo, che sta nell'email (o nella risposta del modello). */
export interface AgentTaskActionProposalResponse {
  id: string;
  kind: AgentTaskActionKind;
  outcome: AgentTaskActionOutcome;
  reasonCode: AgentTaskActionReasonCode | null;
  /** Codice della regola del Governor quando l'ha negata (`CAPABILITY_DENIED`, `EMERGENCY_STOP`, `GOVERNOR_DENIED`). */
  ruleCode: string | null;
  recipientRef: string | null;
  outboundEmailId: string | null;
  approvalId: string | null;
  /** La richiesta di consenso è nata in coda per il tetto giornaliero (presentata nei giorni successivi). */
  approvalQueued: boolean | null;
  createdAt: string;
}

// ---------------------------------------------------------------------------------------------------------------
// Sotto-compiti proposti dal CEO (migrazione 0073, puntata 88)
// ---------------------------------------------------------------------------------------------------------------

/**
 * Esito di ogni proposta di sotto-compito, puro e deterministico (regola 1). Nell'ordine: risposta con un errore grave ⇒
 * `CHECKS_FAILED` (nessun figlio nasce); padre non più aperto o non più del CEO ⇒ `PARENT_NOT_OPEN`; agente che è il CEO
 * stesso o quello del padre ⇒ `AGENT_NOT_ALLOWED`; agente non attivo ⇒ `AGENT_INACTIVE`; titolo che normalizzato resta
 * vuoto ⇒ `FORM_INVALID`; stesso titolo normalizzato di un figlio non concluso o di una proposta precedente della stessa
 * risposta ⇒ `DUPLICATE`; un problema del contenuto (`contentIssues`, puntata 105: `OWNER_ONLY_ACTION`, `REDACTED_TEXT`,
 * `SIMILAR_TASK`, in quest'ordine, con le stesse regole della pianificazione); poi passano nell'ordine finché il tetto
 * giornaliero lo permette, altrimenti `CAP_REACHED` (mai in coda). Una proposta scartata non consuma il tetto.
 */
export function planSubtaskProposals(input: {
  proposals: readonly AgentTaskSubtaskProposal[];
  checksPassed: boolean;
  parentOpen: boolean;
  parentAgentKey: AgentTaskAgentKey;
  activeAgents: ReadonlySet<string>;
  /** Titoli normalizzati dei figli non conclusi del padre. */
  openChildTitles: ReadonlySet<string>;
  remainingToday: number;
  /**
   * Problemi del contenuto (regole di `@iconweave/core`), con le proposte precedenti della stessa risposta, per lo stesso
   * agente, nate come compiti.
   */
  contentIssues?: (proposal: AgentTaskSubtaskProposal, earlierSameAgent: readonly AgentTaskSubtaskProposal[]) => readonly TaskProposalContentReason[];
}): ({ outcome: 'created' } | { outcome: 'discarded'; reason: AgentTaskSubtaskDiscardReason })[] {
  let remaining = Math.max(0, input.remainingToday);
  const seen = new Set(input.openChildTitles);
  const created: AgentTaskSubtaskProposal[] = [];
  return input.proposals.map((proposal) => {
    if (!input.checksPassed) return { outcome: 'discarded', reason: 'CHECKS_FAILED' };
    if (!input.parentOpen) return { outcome: 'discarded', reason: 'PARENT_NOT_OPEN' };
    if (proposal.agentKey === 'ceo' || proposal.agentKey === input.parentAgentKey) return { outcome: 'discarded', reason: 'AGENT_NOT_ALLOWED' };
    if (!input.activeAgents.has(proposal.agentKey)) return { outcome: 'discarded', reason: 'AGENT_INACTIVE' };
    const title = weeklyReviewNormalize(proposal.title);
    if (title === '') return { outcome: 'discarded', reason: 'FORM_INVALID' };
    if (seen.has(title)) return { outcome: 'discarded', reason: 'DUPLICATE' };
    seen.add(title);
    if (input.contentIssues) {
      const reasons = input.contentIssues(proposal, created.filter((earlier) => earlier.agentKey === proposal.agentKey));
      const content = TASK_PROPOSAL_CONTENT_REASONS.find((reason) => reasons.includes(reason));
      if (content !== undefined) return { outcome: 'discarded', reason: content };
    }
    if (remaining <= 0) return { outcome: 'discarded', reason: 'CAP_REACHED' };
    remaining -= 1;
    created.push(proposal);
    return { outcome: 'created' };
  });
}

/** Motivi di scarto di una proposta di sotto-compito (sottoinsieme di quelli delle proposte del CEO). */
export const AGENT_TASK_SUBTASK_DISCARD_REASONS = [
  'CAP_REACHED',
  'DUPLICATE',
  'CHECKS_FAILED',
  'AGENT_INACTIVE',
  'AGENT_NOT_ALLOWED',
  'PARENT_NOT_OPEN',
  'FORM_INVALID',
  // contenuto della proposta (puntata 105)
  ...TASK_PROPOSAL_CONTENT_REASONS,
] as const;
export type AgentTaskSubtaskDiscardReason = (typeof AGENT_TASK_SUBTASK_DISCARD_REASONS)[number];

/** Un compito concluso (un figlio in questi stati non è «aperto»). */
export function isAgentTaskFinal(status: AgentTaskStatus): boolean {
  return (AGENT_TASK_FINAL_STATUSES as readonly string[]).includes(status);
}
