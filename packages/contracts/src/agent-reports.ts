import { z } from 'zod';
import { type ErrorResponse, idSchema, listQueryShape } from './common.js';
import { CALENDAR_OUTCOME_CODES, CALENDAR_WARNING_CODES } from './calendar.js';
import { LEDGER_STATUSES } from './governance.js';
import { IMPORT_OUTCOME_CODES, IMPORT_WARNING_CODES } from './imports.js';
import { MAIL_OUTCOME_CODES, MAIL_WARNING_CODES } from './mail.js';
import { MODEL_BUDGET_DENY_CODE_VALUES, type ModelBudgetDenyCode } from './model-budget.js';
import {
  MODEL_CALL_INTERRUPTED_ERROR_CODE,
  MODEL_CALL_STATUSES,
  MODEL_DENY_CODE_VALUES,
  MODEL_ENDPOINT_VALUES,
  MODEL_ROUTE_VALUES,
  type ModelCandidateRejection,
  type ModelDataClass,
  type ModelDataRegion,
  type ModelDenyCodeValue,
  type ModelEndpointValue,
  type ModelEntryConnection,
  type ModelPriceCurrencyValue,
  type ModelRole,
  type ModelRouteValue,
} from './models.js';
import { NOTIFICATION_MESSAGE_STATUSES } from './notifications.js';
import type { BriefingDataGroup, BriefingReportOutput } from './briefing-report.js';
import type { LeadQualificationChecks, LeadQualificationDataGroup, LeadQualificationReportOutput } from './lead-qualification.js';
import type { MailTriageChecks, MailTriageDataGroup, MailTriageReportOutput } from './mail-triage.js';
import type { OfferDraftChecks, OfferDraftDataGroup, OfferDraftReportOutput } from './offer-draft.js';
import type { OfferEstimateChecks, OfferEstimateDataGroup, OfferEstimateReportOutput } from './offer-estimate.js';
import type { MarginReasonCodeValue } from './internal-cost.js';
import type { OfferReviewChecks, OfferReviewDataGroup, OfferReviewReportOutput } from './offer-review.js';
import type { OfferAssessmentChecks, OfferAssessmentDataGroup, OfferAssessmentReportOutput } from './offer-assessment.js';
import type { EveningReportChecks, EveningReportDataGroup, EveningReportOutput } from './evening-report.js';
import type { WeeklyReviewChecks, WeeklyReviewDataGroup, WeeklyReviewOutput } from './weekly-review.js';
import type { CfoCommentaryChecks, CfoCommentaryDataGroup, CfoCommentaryOutput } from './cfo-commentary.js';
import type { InitiativeDossierChecks, InitiativeDossierDataGroup, InitiativeDossierOutput } from './initiative-dossier.js';
import type { InitiativeOpinionDataGroup, InitiativeOpinionOutput, InitiativeReviewChecks } from './initiative-review.js';
import type { AgentTaskActionProposalResponse, AgentTaskUpdateChecks, AgentTaskUpdateDataGroup, AgentTaskUpdateOutput } from './agent-tasks.js';
import type { TaskPlanningChecks, TaskPlanningDataGroup, TaskPlanningOutput, TaskProposalResponse } from './task-planning.js';

// Rapporti degli agenti (migrazione 0023), chiesti a mano dal proprietario: il rapporto tecnico del CTO
// (`cto.system_report`), il briefing del mattino del CEO (`ceo.briefing`, schemi in `briefing-report.ts`) e la
// qualificazione di un lead del CMO (`cmo.lead_qualification`, schemi in `lead-qualification.ts`, migrazione 0027: il
// rapporto ha un soggetto, il lead, e i dati non sono più solo numeri e codici ma i dati minimi del lead) e lo
// smistamento di un candidato della posta del CMO (`cmo.mail_triage`, schemi in `mail-triage.ts`, migrazione 0028: il
// soggetto è il candidato) e la bozza d'offerta del CMO (`cmo.offer_draft`, schemi in `offer-draft.ts`, migrazione 0029: il
// soggetto è la trattativa) e la stima del CTO su una trattativa (`cto.offer_estimate`, schemi in `offer-estimate.ts`,
// migrazione 0031: il soggetto è la trattativa) e il parere del CFO sull'offerta (`cfo.offer_review`, schemi in
// `offer-review.ts`, migrazione 0033: il soggetto è la trattativa) e la valutazione del CEO sull'offerta
// (`ceo.offer_assessment`, schemi in `offer-assessment.ts`, migrazione 0036: il soggetto è la trattativa) e il rapporto
// della sera del CEO (`ceo.evening_report`, schemi in `evening-report.ts`, migrazione 0039: senza soggetto) e il commento
// del CFO ai numeri del cruscotto (`cfo.commentary`, schemi in `cfo-commentary.ts`, migrazione 0040: su un anno) e la
// rassegna settimanale della ricerca (`rnd.weekly_review`, schemi in `weekly-review.ts`, migrazione 0045: senza soggetto,
// sulle iniziative della settimana) e il dossier di un'iniziativa dell'R&D (`rnd.initiative_dossier`, schemi in
// `initiative-dossier.ts`, migrazione 0046: il soggetto è l'iniziativa). L'agente
// riceve un riassunto fatto SOLO di numeri, booleani, date, somme esatte e codici di insiemi chiusi, e scrive un
// rapporto da leggere: nessun LLM decide nulla (regola 1). Il registro dei compiti (dati, risposta, gruppi) è in
// `agent-report-tasks.ts`.
//
// Perché gli schemi stanno qui (e non in `@iconweave/core`): sono schemi Zod, condivisi da database (che li usa per
// ricontrollare ciò che legge), worker (che li ricontrolla prima di mandare i dati al modello e all'arrivo della
// risposta), API e interfaccia (che mostreranno dati e rapporto). `@iconweave/core` resta senza dipendenze; i contratti
// hanno già Zod e sono già una dipendenza del database.

// ---------------------------------------------------------------------------------------------------------------
// Compiti, stati e coda
// ---------------------------------------------------------------------------------------------------------------

/** Compiti per cui oggi si può chiedere un rapporto (sottoinsieme di `MODEL_TASKS`). */
export const AGENT_REPORT_TASK_KEYS = [
  'cto.system_report',
  'ceo.briefing',
  'cmo.lead_qualification',
  'cmo.mail_triage',
  'cmo.offer_draft',
  'cto.offer_estimate',
  'cfo.offer_review',
  'ceo.offer_assessment',
  'ceo.evening_report',
  'cfo.commentary',
  'rnd.weekly_review',
  'rnd.initiative_dossier',
  'cmo.initiative_review',
  'cto.initiative_review',
  'cfo.initiative_review',
  'ceo.initiative_recommendation',
  'ceo.task_update',
  'cfo.task_update',
  'cmo.task_update',
  'cto.task_update',
  'rnd.task_update',
  'ceo.task_planning',
] as const;
export type AgentReportTaskKey = (typeof AGENT_REPORT_TASK_KEYS)[number];

export function isAgentReportTaskKey(value: unknown): value is AgentReportTaskKey {
  return typeof value === 'string' && (AGENT_REPORT_TASK_KEYS as readonly string[]).includes(value);
}

/**
 * Compiti che si possono pianificare (migrazione 0025): solo quelli senza soggetto. La qualificazione di un lead e lo
 * smistamento di un candidato della posta, la bozza d'offerta, la stima del CTO, il parere del CFO e la valutazione del CEO di una trattativa e il dossier di un'iniziativa si chiedono a mano, soggetto per soggetto; il database lo impone anche (`agent_report_schedules_task_key_ck`, `agent_reports_subject_origin_ck`).
 */
export const SCHEDULABLE_REPORT_TASK_KEYS = ['cto.system_report', 'ceo.briefing', 'ceo.evening_report', 'rnd.weekly_review', 'ceo.task_planning'] as const satisfies readonly AgentReportTaskKey[];
export type SchedulableReportTaskKey = (typeof SCHEDULABLE_REPORT_TASK_KEYS)[number];

export function isSchedulableReportTaskKey(value: unknown): value is SchedulableReportTaskKey {
  return typeof value === 'string' && (SCHEDULABLE_REPORT_TASK_KEYS as readonly string[]).includes(value);
}

/**
 * Soggetto del rapporto: il lead per la qualificazione (migrazione 0027), il candidato della posta per lo smistamento
 * (migrazione 0028), la trattativa per la bozza d'offerta (migrazione 0029), per la stima del CTO (migrazione 0031) e per
 * il parere del CFO (migrazione 0033) e per la valutazione del CEO (migrazione 0036), l'iniziativa per il dossier dell'R&D
 * (migrazione 0046) e per i pareri sull'iniziativa di CMO, CTO, CFO e CEO (migrazione 0047), nessuno per gli altri compiti. Obbligatorio dove c'è, vietato dove non c'è (lo impone anche il
 * database). Un rapporto in corso alla volta per azienda, compito e soggetto.
 */
export type AgentReportSubjectKind = 'lead' | 'mail_candidate' | 'opportunity' | 'initiative' | 'agent_task';

export function reportSubjectKind(taskKey: string): AgentReportSubjectKind | null {
  if (taskKey === 'cmo.lead_qualification') return 'lead';
  if (taskKey === 'cmo.mail_triage') return 'mail_candidate';
  if (
    taskKey === 'cmo.offer_draft' ||
    taskKey === 'cto.offer_estimate' ||
    taskKey === 'cfo.offer_review' ||
    taskKey === 'ceo.offer_assessment'
  ) {
    return 'opportunity';
  }
  if (
    taskKey === 'rnd.initiative_dossier' ||
    taskKey === 'cmo.initiative_review' ||
    taskKey === 'cto.initiative_review' ||
    taskKey === 'cfo.initiative_review' ||
    taskKey === 'ceo.initiative_recommendation'
  ) {
    return 'initiative';
  }
  // Aggiornamento su un compito dell'agente (migrazione 0060): il soggetto è il compito.
  if (
    taskKey === 'ceo.task_update' ||
    taskKey === 'cfo.task_update' ||
    taskKey === 'cmo.task_update' ||
    taskKey === 'cto.task_update' ||
    taskKey === 'rnd.task_update'
  ) {
    return 'agent_task';
  }
  return null;
}

/**
 * Compiti su un anno (migrazione 0040): il commento del CFO ai numeri del cruscotto di quell'anno. L'anno non è un
 * soggetto (un solo commento in corso per azienda e compito, qualunque sia l'anno) ma fa parte dell'identità del rapporto:
 * obbligatorio per questi compiti, vietato per gli altri, mai pianificato (lo impone anche il database).
 */
export const PERIOD_REPORT_TASK_KEYS = ['cfo.commentary'] as const satisfies readonly AgentReportTaskKey[];

export function reportNeedsPeriod(taskKey: string): boolean {
  return (PERIOD_REPORT_TASK_KEYS as readonly string[]).includes(taskKey);
}

/** Campo della richiesta che indica il soggetto (per `field` negli errori). */
export const REPORT_SUBJECT_FIELD: Readonly<
  Record<AgentReportSubjectKind, 'leadId' | 'mailCandidateId' | 'opportunityId' | 'initiativeId' | 'agentTaskId'>
> = {
  lead: 'leadId',
  mail_candidate: 'mailCandidateId',
  opportunity: 'opportunityId',
  initiative: 'initiativeId',
  agent_task: 'agentTaskId',
};

/**
 * - `queued`: chiesto, il worker non l'ha ancora preso;
 * - `running`: preso in carico (dati in ingresso salvati), chiamata al modello in corso;
 * - `completed`: rapporto valido salvato;
 * - `failed`: nessun rapporto (errore del modello, risposta fuori schema, lease scaduto, …);
 * - `denied`: la porta d'ingresso dei modelli ha negato la chiamata (arresto, nessun modello assegnato, …).
 */
export const AGENT_REPORT_STATUSES = ['queued', 'running', 'completed', 'failed', 'denied'] as const;
export type AgentReportStatus = (typeof AGENT_REPORT_STATUSES)[number];

/**
 * Origine di un rapporto (migrazione 0025): `manual` chiesto dal proprietario, `scheduled` creato dal giro della
 * pianificazione (al più uno al giorno per compito, `scheduledFor` = giorno di Roma del turno), `heartbeat` creato dal
 * battito dei compiti (migrazione 0060: solo aggiornamenti su un compito, col battito acceso per l'azienda e il compito).
 */
export const AGENT_REPORT_ORIGINS = ['manual', 'scheduled', 'heartbeat'] as const;
export type AgentReportOrigin = (typeof AGENT_REPORT_ORIGINS)[number];

/**
 * Giudizio del proprietario su un rapporto completato (migrazione 0041): `accepted` (accettato), `rework` (da rifare),
 * `rejected` (scartato). Copia di `AGENT_REPORT_VERDICTS` di `@iconweave/core` (controllata da una prova). Vale l'ultimo
 * giudizio; la storia resta (sola aggiunta). Lo dà solo il proprietario: nessun agente giudica.
 */
export const AGENT_REPORT_VERDICT_VALUES = ['accepted', 'rework', 'rejected'] as const;
export type AgentReportVerdictValue = (typeof AGENT_REPORT_VERDICT_VALUES)[number];
/** Filtro dell'elenco per ultimo giudizio; `none` = senza giudizio (anche i rapporti non completati). */
export const AGENT_REPORT_VERDICT_FILTERS = [...AGENT_REPORT_VERDICT_VALUES, 'none'] as const;
export type AgentReportVerdictFilter = (typeof AGENT_REPORT_VERDICT_FILTERS)[number];

/** Un giudizio (una versione). */
export interface AgentReportVerdictResponse {
  id: string;
  /** In fila per rapporto: 1, 2, 3… */
  version: number;
  verdict: AgentReportVerdictValue;
  note: string | null;
  decidedBy: string;
  decidedAt: string;
}

/** Coda pg-boss del lavoro: MAI ritentativi automatici (un secondo tentativo sarebbe una seconda chiamata al modello). */
export const AGENT_REPORT_QUEUE = 'agent-report';
/**
 * La scadenza del lavoro copre il lease più lungo di un rapporto (LM Studio: 1320 s, `reportModelTiming` di core) con
 * margine (puntata 65; prima 900 s, meno del lease di un modello locale).
 */
export const AGENT_REPORT_QUEUE_OPTIONS = { retryLimit: 0, expireInSeconds: 1500 } as const;
/** Controllo periodico dei rapporti rimasti a metà (lease scaduto, coda persa). */
export const AGENT_REPORT_EXPIRY_QUEUE = 'agent-report-expiry';
export const AGENT_REPORT_EXPIRY_SCHEDULE = '*/5 * * * *';

/** Dati del lavoro: solo identificativi. */
export const agentReportJobSchema = z.strictObject({ organizationId: idSchema, reportId: idSchema });
export type AgentReportJob = z.output<typeof agentReportJobSchema>;

/** Tetto di una chiamata al modello del rapporto. */
export const AGENT_REPORT_MODEL_TIMEOUT_MS = 120_000;
/**
 * Durata della presa in carico: la porta d'ingresso può provare la principale e la riserva, ognuna fino al tetto,
 * più un margine per le scritture. Oltre, il rapporto `running` si chiude `failed LEASE_EXPIRED` senza richiamare il
 * modello.
 */
export const AGENT_REPORT_LEASE_SECONDS = (2 * AGENT_REPORT_MODEL_TIMEOUT_MS) / 1000 + 120;
/** Un rapporto `queued` più vecchio di così (lavoro perso) si chiude `failed QUEUE_EXPIRED`. */
export const AGENT_REPORT_QUEUED_EXPIRY_SECONDS = 3600;

/**
 * Codici di esito di un rapporto `failed` o `denied`: quelli della porta d'ingresso dei modelli (rifiuti e errori
 * tradotti) più quelli del rapporto. Il database ammette qualunque codice ben formato; questo è l'elenco atteso.
 */
export const AGENT_REPORT_OUTCOME_CODES = [
  ...MODEL_DENY_CODE_VALUES,
  'PROVIDER_NOT_CONFIGURED',
  'RATE_LIMITED',
  'OVERLOADED',
  'TIMEOUT',
  'CONTEXT_TOO_LONG',
  'AUTH',
  'INVALID_REQUEST',
  'NETWORK',
  'OUTPUT_INVALID',
  'UNKNOWN',
  /** Il modello ha rifiutato di rispondere. */
  'MODEL_REFUSED',
  /** Presa in carico scaduta (il lavoro è morto a metà): nessun nuovo tentativo. */
  'LEASE_EXPIRED',
  /** Rimasto in coda oltre `AGENT_REPORT_QUEUED_EXPIRY_SECONDS`: il lavoro non è mai partito. */
  'QUEUE_EXPIRED',
  /** Chiuso dal worker al suo arresto ordinato (puntata 65): nessun nuovo tentativo, si chiede di nuovo a mano. */
  'WORKER_STOPPED',
  /** L'istanza del worker che lo eseguiva non dà più segni di vita (crash): nessun nuovo tentativo automatico. */
  'WORKER_LOST',
  /** I dati letti non rispettano lo schema chiuso: nulla parte verso il modello. */
  'INPUT_INVALID',
  /** La richiesta supera la dimensione massima del compito (`maxInputBytes`): il costo non sarebbe più limitato. */
  'INPUT_TOO_LARGE',
  /** Il soggetto del rapporto (il lead, il candidato della posta) non si legge più nell'azienda: nulla parte verso il modello. */
  'SUBJECT_MISSING',
  /** Il candidato della posta non è più in attesa (accettato o scartato): lo smistamento si nega senza chiamare il modello. */
  'SUBJECT_NOT_PENDING',
  /** La trattativa è chiusa (vinta o persa): bozza d'offerta e stima si negano senza chiamare il modello. */
  'SUBJECT_CLOSED',
  /** Nessuna voce attiva nel listino nella valuta della trattativa: la bozza non ha da dove scegliere. */
  'CATALOG_EMPTY',
  /** Più voci attive di quante se ne mandano (`OFFER_DRAFT_INPUT_LIMITS.catalogItems`): nessuna scelta a caso, si nega. */
  'CATALOG_TOO_LARGE',
  /** Parere del CFO e valutazione del CEO: nessuna versione dell'offerta, o il margine dell'ultima non si calcola. Nulla parte verso il modello. */
  'MARGIN_NOT_AVAILABLE',
  /** Rassegna della ricerca: nessuna iniziativa da esaminare (aperte o chiuse negli ultimi 7 giorni). Nulla parte verso il modello. */
  'NOTHING_TO_REVIEW',
  /** Aggiornamento su un compito non più aperto, in corso o bloccato (proposto, concluso, respinto, annullato). */
  'SUBJECT_NOT_OPEN',
  /** Aggiornamento su un compito affidato nel frattempo a un altro agente. Nulla parte verso il modello. */
  'SUBJECT_AGENT_MISMATCH',
  /** Battito: la delega con cui il compito è stato aperto non vale più e nessuno l'ha preso in carico (puntata 80). */
  'DELEGATION_NOT_VALID',
  /** Battito di un compito aperto con una delega: la chiamata supererebbe il tetto del compito (puntata 80). */
  'TASK_BUDGET_REACHED',
  /** Catena commerciale (puntata 82): la chiamata supererebbe il residuo del tetto della catena. */
  'CHAIN_BUDGET_REACHED',
  /** Catena commerciale annullata dal proprietario prima che il passo accodato partisse: nessuna chiamata. */
  'CHAIN_CANCELLED',
  ...MODEL_BUDGET_DENY_CODE_VALUES,
] as const;
export type AgentReportOutcomeCode = (typeof AGENT_REPORT_OUTCOME_CODES)[number];

/** Errori della richiesta di un rapporto (`requestAgentReport` di `@iconweave/database`). */
export const AGENT_REPORT_REQUEST_ERRORS = [
  'AGENT_REPORT_TASK_NOT_ALLOWED',
  'AGENT_REPORT_PENDING',
  'AGENT_REPORT_AGENT_MISSING',
  /** Ripresa di un rapporto interrotto: un altro rapporto lo ha già ripreso (anche una richiesta in corsa). */
  'AGENT_REPORT_ALREADY_RESUMED',
  /** Ripresa chiesta su un rapporto che non è stato interrotto (non `failed` con `WORKER_STOPPED`, `WORKER_LOST`, `LEASE_EXPIRED`). */
  'AGENT_REPORT_NOT_INTERRUPTED',
  /** Rapporto pianificato: quello del giorno esiste già (al più uno al giorno per compito). */
  'AGENT_REPORT_ALREADY_SCHEDULED',
  /** Rapporto pianificato: la versione letta dal giro non è più quella in uso, o è spenta. Nulla nasce. */
  'AGENT_REPORT_SCHEDULE_CHANGED',
  /** Il compito ha un soggetto (il lead) e la richiesta non lo indica. */
  'AGENT_REPORT_SUBJECT_REQUIRED',
  /** Il compito non ha soggetto e la richiesta ne indica uno. */
  'AGENT_REPORT_SUBJECT_NOT_ALLOWED',
  /** Il soggetto (il lead, il candidato) non esiste in questa azienda. */
  'AGENT_REPORT_SUBJECT_NOT_FOUND',
  /** Il candidato della posta non è più in attesa: non si smista. */
  'AGENT_REPORT_SUBJECT_NOT_PENDING',
  /** La trattativa è chiusa (vinta o persa): niente bozza d'offerta, stima, parere né valutazione. */
  'AGENT_REPORT_SUBJECT_CLOSED',
  /** Parere del CFO e valutazione del CEO: nessuna versione dell'offerta, o il margine dell'ultima non si calcola. */
  'AGENT_REPORT_SUBJECT_MARGIN_NOT_AVAILABLE',
  /** Il compito è su un anno (commento del CFO) e la richiesta non lo indica. */
  'AGENT_REPORT_PERIOD_REQUIRED',
  /** Il compito non è su un anno e la richiesta ne indica uno. */
  'AGENT_REPORT_PERIOD_NOT_ALLOWED',
  /** L'anno indicato è fuori dall'intervallo 2000–2099. */
  'AGENT_REPORT_PERIOD_INVALID',
  /** Rassegna della ricerca: nessuna iniziativa da esaminare (aperte o chiuse negli ultimi 7 giorni). */
  'AGENT_REPORT_NOTHING_TO_REVIEW',
  /** Aggiornamento su un compito proposto e non ancora accettato: si chiede solo su un compito aperto, in corso o bloccato. */
  'AGENT_REPORT_SUBJECT_NOT_OPEN',
  /** Il compito è affidato a un altro agente: l'aggiornamento è del suo responsabile. */
  'AGENT_REPORT_SUBJECT_AGENT_MISMATCH',
  /** Battito: dall'ultimo aggiornamento del compito non è passato l'intervallo (un altro giro l'ha già chiesto). */
  'AGENT_REPORT_HEARTBEAT_NOT_DUE',
  /** Battito: spento per l'azienda o per il compito, o la versione letta dal giro non è più quella in uso. */
  'AGENT_REPORT_HEARTBEAT_OFF',
  /** Battito: la delega con cui il compito è stato aperto non vale più e nessuno l'ha preso in carico. */
  'AGENT_REPORT_DELEGATION_NOT_VALID',
] as const;
export type AgentReportRequestErrorCode = (typeof AGENT_REPORT_REQUEST_ERRORS)[number];

// ---------------------------------------------------------------------------------------------------------------
// Dati in ingresso: forma chiusa
// ---------------------------------------------------------------------------------------------------------------

/**
 * Codici operativi ammessi nei dati del rapporto: esiti delle esecuzioni (importazioni, posta, calendario), codici dei
 * fornitori (Tool Gateway), regole del Governor, rifiuti ed errori della porta dei modelli, codici di Telegram. È un
 * insieme CHIUSO: un codice letto dal database che non è qui diventa `OTHER`, uno assente dove servirebbe
 * `UNSPECIFIED`. Così nessun testo libero arriva al modello, nemmeno dentro un campo «codice».
 * Le regole del Governor sono una copia di `RULE_CODES` di `@iconweave/governor` (prova in integrations).
 */
export const SYSTEM_REPORT_GOVERNOR_RULE_CODES = [
  'EMERGENCY_STOP',
  'OPERATION_UNKNOWN',
  'ATTRIBUTE_MISSING',
  'ATTRIBUTE_INVALID',
  'LEVEL_L3_RESERVED',
  'AGENT_UNKNOWN',
  'AGENT_INACTIVE',
  'POLICY_INVALID',
  'CAPABILITY_MISSING',
  'CAPABILITY_SUSPENDED',
  'CAPABILITY_EXPIRED',
  'CAPABILITY_LEVEL_EXCEEDED',
  'CAPABILITY_RESOURCE_NOT_ALLOWED',
  'CAPABILITY_RECIPIENT_NOT_ALLOWED',
  'CAPABILITY_COST_EXCEEDED',
  'APPROVAL_NOT_APPLICABLE',
  'APPROVAL_NOT_FOUND',
  'APPROVAL_ACTION_MISMATCH',
  'APPROVAL_HASH_MISMATCH',
  'APPROVAL_PENDING',
  'APPROVAL_REJECTED',
  'APPROVAL_REVOKED',
  'APPROVAL_EXPIRED',
  'APPROVAL_CONSUMED',
  'ALLOWED',
  'ALLOWED_WITH_APPROVAL',
  'APPROVAL_REQUIRED',
] as const;

/** Codici dei fornitori del Tool Gateway e delle notifiche (in testa a `last_error`, `error_code`, `reconfigure_code`). */
export const SYSTEM_REPORT_PROVIDER_CODES = [
  'NOT_CONFIGURED',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'MAILBOX_MISMATCH',
  'CALENDAR_NOT_FOUND',
  'EVENT_EXISTS',
  'EVENT_NOT_FOUND',
  'RATE_LIMITED',
  /** Richiesta mai partita (puntata 112): aggiungerlo non cambia la forma dei dati. */
  'NOT_SENT',
  'NETWORK',
  'TIMEOUT',
  'SERVER_ERROR',
  'RESPONSE_INVALID',
  'REQUEST_REJECTED',
  'BOT_BLOCKED',
  'CHAT_NOT_FOUND',
  'CHAT_UNAVAILABLE',
  'PROVIDER_ERROR',
  'PROVIDER_NOT_REGISTERED',
  'PRECONDITION_FAILED',
  'CONFLICT',
  'MANUAL_RECONCILIATION',
  'RECONFIGURE_REQUIRED',
  'NOTHING_TO_SEND',
] as const;

/**
 * Codici d'errore delle chiamate ai modelli: gli errori tradotti degli adattatori (copia di `LLM_ERROR_CODES` di
 * integrations, prova lì) più `INTERRUPTED`, la chiamata chiusa dal sistema perché il suo lavoro si è fermato (puntata
 * 106; prima della puntata 110 diventava `OTHER`). Aggiungere un valore non cambia la forma dei dati: i rapporti salvati
 * si rileggono come prima.
 */
export const SYSTEM_REPORT_MODEL_ERROR_CODES = [
  'RATE_LIMITED',
  'OVERLOADED',
  'TIMEOUT',
  'CONTEXT_TOO_LONG',
  'AUTH',
  'INVALID_REQUEST',
  'NETWORK',
  'OUTPUT_INVALID',
  'UNKNOWN',
  MODEL_CALL_INTERRUPTED_ERROR_CODE,
] as const;

export type SystemReportCode =
  | (typeof IMPORT_OUTCOME_CODES)[number]
  | (typeof MAIL_OUTCOME_CODES)[number]
  | (typeof CALENDAR_OUTCOME_CODES)[number]
  | (typeof SYSTEM_REPORT_PROVIDER_CODES)[number]
  | (typeof SYSTEM_REPORT_GOVERNOR_RULE_CODES)[number]
  | (typeof MODEL_DENY_CODE_VALUES)[number]
  | (typeof MODEL_BUDGET_DENY_CODE_VALUES)[number]
  | 'PROVIDER_NOT_CONFIGURED'
  | (typeof SYSTEM_REPORT_MODEL_ERROR_CODES)[number]
  /** Codice presente ma fuori dall'elenco. */
  | 'OTHER'
  /** Esito d'errore senza codice leggibile. */
  | 'UNSPECIFIED';

/** L'insieme chiuso, senza doppioni, in ordine alfabetico. */
export const SYSTEM_REPORT_CODES: readonly SystemReportCode[] = [
  ...new Set<SystemReportCode>([
    ...IMPORT_OUTCOME_CODES,
    ...MAIL_OUTCOME_CODES,
    ...CALENDAR_OUTCOME_CODES,
    ...SYSTEM_REPORT_PROVIDER_CODES,
    ...SYSTEM_REPORT_GOVERNOR_RULE_CODES,
    ...MODEL_DENY_CODE_VALUES,
    ...MODEL_BUDGET_DENY_CODE_VALUES,
    'PROVIDER_NOT_CONFIGURED',
    ...SYSTEM_REPORT_MODEL_ERROR_CODES,
    'OTHER',
    'UNSPECIFIED',
  ]),
].sort();

/** Codice letto ⇒ codice dell'insieme chiuso: null resta null, fuori elenco ⇒ `OTHER`. */
export function systemReportCode(value: unknown): SystemReportCode | null {
  if (value === null || value === undefined) return null;
  return typeof value === 'string' && (SYSTEM_REPORT_CODES as readonly string[]).includes(value) ? (value as SystemReportCode) : 'OTHER';
}

/** Codice di un esito d'errore: come `systemReportCode`, ma assente ⇒ `UNSPECIFIED`. */
export function systemReportErrorCode(value: unknown): SystemReportCode {
  return systemReportCode(value) ?? 'UNSPECIFIED';
}

/** Avvisi delle esecuzioni, per origine: gli elenchi esistenti più `OTHER`. */
export const SYSTEM_REPORT_IMPORT_WARNING_CODES = [...IMPORT_WARNING_CODES, 'OTHER'] as const;
export const SYSTEM_REPORT_MAIL_WARNING_CODES = [...MAIL_WARNING_CODES, 'OTHER'] as const;
export const SYSTEM_REPORT_CALENDAR_WARNING_CODES = [...CALENDAR_WARNING_CODES, 'OTHER'] as const;

export function closedCode<const T extends readonly string[]>(values: T, value: unknown): T[number] {
  return typeof value === 'string' && values.includes(value) ? (value as T[number]) : ('OTHER' as T[number]);
}

/** Stati delle esecuzioni (importazioni, posta, calendario). */
export const SYSTEM_REPORT_RUN_STATUSES = ['queued', 'running', 'completed', 'failed', 'skipped'] as const;
/** Configurazione secondo l'ultima esecuzione o dichiarazione: sì, no, non ancora noto. */
export const SYSTEM_REPORT_CONFIGURED = ['yes', 'no', 'unknown'] as const;

const count = z.number().int().nonnegative();
const instant = z.iso.datetime({ offset: false });
const code = z.enum(SYSTEM_REPORT_CODES as [SystemReportCode, ...SystemReportCode[]]);
const configured = z.enum(SYSTEM_REPORT_CONFIGURED);
/** Elenco `{codice, conteggio}` in ordine di codice, senza doppioni (lo garantisce chi legge). */
const codeCounts = <T extends z.ZodType<string>>(codeSchema: T) =>
  z.array(z.strictObject({ code: codeSchema, count: count.min(1) })).max(200);

const runConnectionSchema = z.strictObject({
  configured,
  /** Un'esecuzione accodata o in corso. */
  active: z.boolean(),
  lastRun: z
    .strictObject({
      status: z.enum(SYSTEM_REPORT_RUN_STATUSES),
      outcomeCode: code.nullable(),
      ruleCode: code.nullable(),
      requestedAt: instant,
      finishedAt: instant.nullable(),
    })
    .nullable(),
  failedLast7Days: count,
});

const modelRouteSchema = z.strictObject({
  route: z.enum(MODEL_ROUTE_VALUES),
  /** Il worker ha dichiarato la strada per questa azienda. */
  declared: z.boolean(),
  /** Credenziali presenti secondo il worker; false se non dichiarata. */
  configured: z.boolean(),
  endpoints: z.array(z.enum(MODEL_ENDPOINT_VALUES)).max(2),
  reauthorizationRequired: z.boolean(),
  declaredAt: instant.nullable(),
  lastCall: z
    .strictObject({ status: z.enum(MODEL_CALL_STATUSES), code: code.nullable(), startedAt: instant })
    .nullable(),
  callsLast7Days: count,
  failedLast7Days: count,
});

/** Consensi nella versione 1 dei dati: `pending` contava TUTTE le `PENDING`, anche quelle in coda e non presentate. */
export const systemReportApprovalsV1Schema = z.strictObject({
  pending: count,
  oldestPendingSince: instant.nullable(),
  approvedUsable: count,
  /** Consensi dati e non usati che scadono entro 24 ore. */
  approvedExpiringWithin24h: count,
});

/**
 * Consensi dalla versione 2 (puntata 68): `pending` e la più vecchia contano solo le richieste presentate al
 * proprietario; quelle in coda per il tetto giornaliero (regola 6) si contano a parte, con l'età della più vecchia e il
 * giorno previsto per l'ultima (stessa regola di `/approvazioni`).
 */
export const systemReportApprovalsSchema = z.strictObject({
  /** Presentate e in attesa della decisione del proprietario. */
  pending: count,
  /** Richiesta della più vecchia tra le presentate in attesa; null se nessuna. */
  oldestPendingSince: instant.nullable(),
  /** In coda per il tetto giornaliero (`PENDING` non ancora presentate): non sono arretrato del proprietario. */
  queued: count,
  /** Ore dalla richiesta più vecchia in coda (intere, per difetto); null se la coda è vuota. */
  oldestQueuedHours: count.nullable(),
  /** Giorno previsto (Europe/Rome) per presentare l'ultima in coda; null se la coda è vuota. */
  lastQueuedExpectedDay: z.iso.date().nullable(),
  approvedUsable: count,
  /** Consensi dati e non usati che scadono entro 24 ore. */
  approvedExpiringWithin24h: count,
});

/** Versione corrente dei dati del rapporto tecnico: le richieste nuove producono solo questa. */
export const SYSTEM_REPORT_FACTS_SCHEMA_VERSION = 2;

export const systemReportFactsSchema = z.strictObject({
  schemaVersion: z.literal(SYSTEM_REPORT_FACTS_SCHEMA_VERSION),
  generatedAt: instant,
  /** Giorno di oggi nel fuso Europe/Rome. */
  today: z.iso.date(),
  emergencyStop: z.strictObject({ active: z.boolean(), since: instant.nullable() }),
  connections: z.strictObject({
    fattureInCloud: runConnectionSchema,
    mailLeads: runConnectionSchema,
    mailF24: runConnectionSchema,
    calendar: runConnectionSchema,
    mailSend: z.strictObject({
      configured,
      lastAction: z
        .strictObject({ status: z.enum(LEDGER_STATUSES), errorCode: code.nullable(), createdAt: instant })
        .nullable(),
      failedLast7Days: count,
      uncertain: count,
    }),
    telegram: z.strictObject({
      configured,
      linkConfigured: z.boolean().nullable(),
      activeSince: instant.nullable(),
      reconfigureRequired: z.boolean(),
      reconfigureCode: code.nullable(),
      lastSentAt: instant.nullable(),
      lastMessage: z
        .strictObject({ status: z.enum(NOTIFICATION_MESSAGE_STATUSES), errorCode: code.nullable(), createdAt: instant })
        .nullable(),
      failedLast7Days: count,
    }),
    /** Una voce per strada, nell'ordine di `MODEL_ROUTE_VALUES`. */
    models: z.array(modelRouteSchema).length(MODEL_ROUTE_VALUES.length),
  }),
  ledger: z.strictObject({
    pending: count,
    executing: count,
    uncertain: count,
    reconciling: count,
    /** UNKNOWN o RECONCILING da oltre 24 ore. */
    uncertainOver24h: count,
    failedLast7Days: codeCounts(code),
  }),
  approvals: systemReportApprovalsSchema,
  notifications: z.strictObject({
    /** Avvisi maturati non ancora partiti (`pending`, `sending`). */
    waiting: count,
    /** Avvisi fermi, per codice (permesso mancante, bot da riconfigurare, …). */
    blocked: codeCounts(code),
    uncertain: count,
    failedLast7Days: count,
    reconfigureRequired: z.boolean(),
  }),
  modelCalls: z.strictObject({
    last7Days: z
      .array(z.strictObject({ status: z.enum(MODEL_CALL_STATUSES), code: code.nullable(), count: count.min(1) }))
      .max(200),
  }),
  modelOverrides: z.strictObject({ active: count, expired: count }),
  deadlines: z.strictObject({ open: count, overdue: count, dueToday: count, dueNext7Days: count }),
  /** Avvisi delle esecuzioni concluse negli ultimi 7 giorni, per codice. */
  runWarningsLast7Days: z.strictObject({
    fattureInCloud: codeCounts(z.enum(SYSTEM_REPORT_IMPORT_WARNING_CODES)),
    mail: codeCounts(z.enum(SYSTEM_REPORT_MAIL_WARNING_CODES)),
    calendar: codeCounts(z.enum(SYSTEM_REPORT_CALENDAR_WARNING_CODES)),
  }),
});
export type SystemReportFacts = z.output<typeof systemReportFactsSchema>;

/** Dati della versione 1, salvati con i rapporti chiesti prima della puntata 68: consensi senza la coda. */
export const systemReportFactsV1Schema = systemReportFactsSchema.extend({
  schemaVersion: z.literal(1),
  approvals: systemReportApprovalsV1Schema,
});
export type SystemReportFactsV1 = z.output<typeof systemReportFactsV1Schema>;

/** Dati salvati di un rapporto tecnico, di qualunque versione: per rileggere i rapporti già fatti. */
export const systemReportStoredFactsSchema = z.discriminatedUnion('schemaVersion', [systemReportFactsV1Schema, systemReportFactsSchema]);
export type SystemReportStoredFacts = z.output<typeof systemReportStoredFactsSchema>;

// ---------------------------------------------------------------------------------------------------------------
// Rapporto in uscita
// ---------------------------------------------------------------------------------------------------------------

export const SYSTEM_REPORT_LEVELS = ['ok', 'attention', 'critical'] as const;
export const SYSTEM_REPORT_SEVERITIES = ['info', 'warning', 'critical'] as const;
/** Aree del sistema a cui una voce del rapporto si riferisce. */
export const SYSTEM_REPORT_AREAS = [
  'emergency_stop',
  'fatture_in_cloud',
  'mail_read',
  'mail_send',
  'calendar',
  'telegram',
  'models',
  'ledger',
  'approvals',
  'notifications',
  'deadlines',
  'general',
] as const;

export const SYSTEM_REPORT_LIMITS = { summary: 1200, findings: 12, findingText: 500, suggestions: 8, suggestion: 300 } as const;

/** Un tag HTML (o un commento, `<!`): il rapporto è testo semplice. */
const HTML_TAG = /<\/?[A-Za-z!][^>]*>/;
/** Caratteri di controllo, tranne a capo e tabulazione. */
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

/**
 * Testo semplice non vuoto fino a `max` caratteri (punti di codice). I limiti sono controlli (`refine`), non
 * `maxLength` nello schema JSON: alcune strade non accettano `maxLength` nelle risposte strutturate; il limite è
 * scritto nella descrizione per il modello e ricontrollato qui all'arrivo.
 */
export const reportPlainText = (max: number, description: string) =>
  z
    .string()
    .describe(`${description} Testo semplice, senza HTML né Markdown, al massimo ${max} caratteri.`)
    .refine((value) => value.trim().length > 0, 'Testo vuoto')
    .refine((value) => [...value].length <= max, `Al massimo ${max} caratteri`)
    .refine((value) => !HTML_TAG.test(value), 'Niente HTML: testo semplice')
    .refine((value) => !CONTROL.test(value), 'Caratteri di controllo non ammessi');

export const reportLimitedArray = <T extends z.ZodType>(item: T, max: number, description: string) =>
  z
    .array(item)
    .describe(`${description} Al massimo ${max} voci.`)
    .refine((items) => items.length <= max, `Al massimo ${max} voci`);

export const systemReportOutputSchema = z.strictObject({
  summary: reportPlainText(SYSTEM_REPORT_LIMITS.summary, 'Sintesi dello stato del sistema in italiano.'),
  status: z.enum(SYSTEM_REPORT_LEVELS).describe('ok: niente da guardare; attention: qualcosa da guardare; critical: problema serio.'),
  findings: reportLimitedArray(
    z.strictObject({
      severity: z.enum(SYSTEM_REPORT_SEVERITIES),
      area: z.enum(SYSTEM_REPORT_AREAS),
      text: reportPlainText(SYSTEM_REPORT_LIMITS.findingText, 'Che cosa si osserva nei dati, in italiano.'),
    }),
    SYSTEM_REPORT_LIMITS.findings,
    'Problemi e cose da guardare.',
  ),
  suggestions: reportLimitedArray(
    reportPlainText(SYSTEM_REPORT_LIMITS.suggestion, 'Una cosa che il proprietario può controllare o fare, in italiano.'),
    SYSTEM_REPORT_LIMITS.suggestions,
    'Suggerimenti per il proprietario.',
  ),
});
export type SystemReportOutput = z.output<typeof systemReportOutputSchema>;

// ---------------------------------------------------------------------------------------------------------------
// API: richieste e risposte (`/agent-reports`)
// ---------------------------------------------------------------------------------------------------------------

/** Gruppi di dati inviati al modello: le chiavi di primo livello di `systemReportFactsSchema`, nell'ordine dello schema. */
export const SYSTEM_REPORT_DATA_GROUPS = Object.keys(systemReportFactsSchema.shape) as (keyof SystemReportFacts)[];
export type SystemReportDataGroup = keyof SystemReportFacts;

export type SystemReportLevel = (typeof SYSTEM_REPORT_LEVELS)[number];
export type SystemReportSeverity = (typeof SYSTEM_REPORT_SEVERITIES)[number];
export type SystemReportArea = (typeof SYSTEM_REPORT_AREAS)[number];

/** Risposta di un rapporto: quella del rapporto tecnico, del briefing o della qualificazione, secondo il compito. */
export type AgentReportOutput =
  | SystemReportOutput
  | BriefingReportOutput
  | LeadQualificationReportOutput
  | MailTriageReportOutput
  | OfferDraftReportOutput
  | OfferEstimateReportOutput
  | OfferReviewReportOutput
  | OfferAssessmentReportOutput
  | EveningReportOutput
  | CfoCommentaryOutput
  | WeeklyReviewOutput
  | InitiativeDossierOutput
  | InitiativeOpinionOutput
  | AgentTaskUpdateOutput
  | TaskPlanningOutput;
/** Gruppi di dati inviati, di qualunque compito. */
export type AgentReportDataGroup =
  | SystemReportDataGroup
  | BriefingDataGroup
  | LeadQualificationDataGroup
  | MailTriageDataGroup
  | OfferDraftDataGroup
  | OfferEstimateDataGroup
  | OfferReviewDataGroup
  | OfferAssessmentDataGroup
  | EveningReportDataGroup
  | CfoCommentaryDataGroup
  | WeeklyReviewDataGroup
  | InitiativeDossierDataGroup
  | InitiativeOpinionDataGroup
  | AgentTaskUpdateDataGroup
  | TaskPlanningDataGroup;

/** Controlli deterministici salvati con il rapporto: qualificazione di un lead, smistamento della posta, bozza d'offerta. */
export type AgentReportChecks =
  | LeadQualificationChecks
  | MailTriageChecks
  | OfferDraftChecks
  | OfferEstimateChecks
  | OfferReviewChecks
  | OfferAssessmentChecks
  | EveningReportChecks
  | CfoCommentaryChecks
  | WeeklyReviewChecks
  | InitiativeDossierChecks
  | InitiativeReviewChecks
  | AgentTaskUpdateChecks
  | TaskPlanningChecks;

/**
 * Chiave del compito nella richiesta: qualunque chiave ben formata. Un compito che non produce rapporti non è un errore
 * di forma (400) ma una richiesta non ammessa: 422 `AGENT_REPORT_TASK_NOT_ALLOWED` con `field: 'taskKey'`.
 */
const reportTaskKeySchema = z
  .string('Compito non valido')
  .trim()
  .regex(/^[a-z][a-z0-9_]{0,29}\.[a-z][a-z0-9_]{0,39}$/, 'Compito non valido: per esempio ceo.briefing o cto.system_report');

/** Lead soggetto del rapporto: solo per `cmo.lead_qualification` (obbligatorio lì, vietato altrove: 422). */
const reportLeadIdSchema = idSchema.optional();
/** Candidato della posta soggetto del rapporto: solo per `cmo.mail_triage` (obbligatorio lì, vietato altrove: 422). */
const reportMailCandidateIdSchema = idSchema.optional();
/** Trattativa soggetto del rapporto: solo per `cmo.offer_draft`, `cto.offer_estimate`, `cfo.offer_review` e `ceo.offer_assessment` (obbligatoria lì, vietata altrove: 422). */
const reportOpportunityIdSchema = idSchema.optional();
/** Iniziativa soggetto del rapporto: solo per il dossier dell'R&D e i pareri sull'iniziativa (obbligatoria lì, vietata altrove: 422). */
const reportInitiativeIdSchema = idSchema.optional();
/** Compito soggetto del rapporto: solo per gli aggiornamenti `<agente>.task_update` (obbligatorio lì, vietato altrove: 422). */
const reportAgentTaskIdSchema = idSchema.optional();
/**
 * Anno del commento del CFO: solo per `cfo.commentary`, predefinito l'anno in corso a Roma. Lo schema chiede un intero;
 * l'intervallo 2000–2099 (come il cruscotto) lo controlla la richiesta (422 `AGENT_REPORT_PERIOD_INVALID` con `field:
 * 'year'`), perché gli errori di forma del corpo non portano il campo.
 */
const reportYearSchema = z.number('Anno non valido').int('Anno non valido: un numero intero').optional();
/** Lo stesso anno nell'indirizzo (quattro cifre). */
const reportYearQuerySchema = z
  .string('Anno non valido')
  .regex(/^\d{4}$/, 'Anno non valido: quattro cifre (per esempio 2026)')
  .transform(Number)
  .pipe(z.number().int().min(2000, 'Anno non valido: dal 2000').max(2099, 'Anno non valido: fino al 2099'))
  .optional();

export const agentReportCreateSchema = z.strictObject({
  taskKey: reportTaskKeySchema,
  leadId: reportLeadIdSchema,
  mailCandidateId: reportMailCandidateIdSchema,
  opportunityId: reportOpportunityIdSchema,
  initiativeId: reportInitiativeIdSchema,
  agentTaskId: reportAgentTaskIdSchema,
  year: reportYearSchema,
});
export type AgentReportCreateRequest = z.output<typeof agentReportCreateSchema>;

export const agentReportListQuerySchema = z.strictObject({
  limit: listQueryShape.limit,
  offset: listQueryShape.offset,
  taskKey: z
    .enum(AGENT_REPORT_TASK_KEYS, 'Compito non valido: cto.system_report, ceo.briefing, cmo.lead_qualification, cmo.mail_triage, cmo.offer_draft, cto.offer_estimate, cfo.offer_review, ceo.offer_assessment, ceo.evening_report, cfo.commentary, rnd.weekly_review, rnd.initiative_dossier, cmo.initiative_review, cto.initiative_review, cfo.initiative_review, ceo.initiative_recommendation, ceo.task_planning o <agente>.task_update')
    .optional(),
  status: z.enum(AGENT_REPORT_STATUSES, 'Stato non valido: queued, running, completed, failed o denied').optional(),
  origin: z.enum(AGENT_REPORT_ORIGINS, 'Origine non valida: manual, scheduled o heartbeat').optional(),
  /** Solo i rapporti di questo lead (qualificazioni). */
  leadId: reportLeadIdSchema,
  /** Solo i rapporti di questo candidato della posta (smistamenti). */
  mailCandidateId: reportMailCandidateIdSchema,
  /** Solo i rapporti di questa trattativa (bozze d'offerta, stime del CTO e pareri del CFO). */
  opportunityId: reportOpportunityIdSchema,
  /** Solo i rapporti di questa iniziativa (dossier dell'R&D e pareri). */
  initiativeId: reportInitiativeIdSchema,
  /** Solo gli aggiornamenti di questo compito. */
  agentTaskId: reportAgentTaskIdSchema,
  /** Solo i rapporti su questo anno (commenti del CFO al cruscotto). */
  year: reportYearQuerySchema,
  /** Solo i rapporti con questo ultimo giudizio del proprietario, o senza (`none`). */
  verdict: z.enum(AGENT_REPORT_VERDICT_FILTERS, 'Giudizio non valido: accepted, rework, rejected o none').optional(),
});
export type AgentReportListQuery = z.output<typeof agentReportListQuerySchema>;

export const agentReportPreflightQuerySchema = z.strictObject({
  taskKey: reportTaskKeySchema,
  leadId: reportLeadIdSchema,
  mailCandidateId: reportMailCandidateIdSchema,
  opportunityId: reportOpportunityIdSchema,
  initiativeId: reportInitiativeIdSchema,
  agentTaskId: reportAgentTaskIdSchema,
  year: reportYearQuerySchema,
});
export type AgentReportPreflightQuery = z.output<typeof agentReportPreflightQuerySchema>;

/** Voce del catalogo usata (o che verrebbe usata) per un rapporto. */
export interface AgentReportModelEntry {
  id: string;
  key: string;
  label: string;
  route: ModelRouteValue;
  modelId: string;
  /** Solo `openai` e `openrouter`. */
  endpoint: ModelEndpointValue | null;
}

/** Rapporto nell'elenco: senza dati in ingresso né testo. */
export interface AgentReportListItem {
  id: string;
  taskKey: string;
  agentKey: string;
  status: AgentReportStatus;
  /** Chiesto a mano dal proprietario o creato dalla pianificazione. */
  origin: AgentReportOrigin;
  /** Solo per i pianificati: giorno di Roma del turno (`AAAA-MM-GG`). */
  scheduledFor: string | null;
  /** Lead soggetto del rapporto (solo `cmo.lead_qualification`). */
  leadId: string | null;
  /** Candidato della posta soggetto del rapporto (solo `cmo.mail_triage`). */
  mailCandidateId: string | null;
  /** Trattativa soggetto del rapporto (solo `cmo.offer_draft`, `cto.offer_estimate`, `cfo.offer_review` e `ceo.offer_assessment`). */
  opportunityId: string | null;
  /** Iniziativa soggetto del rapporto (dossier dell'R&D e pareri sull'iniziativa). */
  initiativeId: string | null;
  /** Compito soggetto dell'aggiornamento (`<agente>.task_update`). */
  agentTaskId: string | null;
  /** Catena commerciale di cui il rapporto è un passo (puntata 82), altrimenti null. */
  commercialChainId: string | null;
  /**
   * Azione proposta dall'agente nell'aggiornamento di un compito (puntata 85): l'email creata come richiesta di consenso, o
   * scartata col motivo; null se il rapporto non ne ha proposta nessuna (o non è un aggiornamento).
   */
  actionProposal: AgentTaskActionProposalResponse | null;
  /** Anno del cruscotto commentato (solo `cfo.commentary`). */
  periodYear: number | null;
  /** Codice d'esito di `failed` e `denied`; null altrimenti. */
  outcomeCode: string | null;
  /** Stato scritto nel rapporto (solo `completed`): ok, attention, critical; null per qualificazione e smistamento. */
  reportStatus: SystemReportLevel | null;
  /** Osservazioni nel rapporto (punti da guardare nel briefing), per gravità (solo `completed`). */
  findings: { critical: number; warning: number; info: number } | null;
  /** Voce del modello che ha risposto (o l'ultima provata); null se nessuna chiamata è partita. */
  model: AgentReportModelEntry | null;
  region: ModelDataRegion | null;
  forced: boolean | null;
  /** Stima dai prezzi della voce (quattro decimali), non la fattura del fornitore. */
  estimatedCost: string | null;
  currency: ModelPriceCurrencyValue | null;
  /** Chiamate al modello (registro `/models/calls/{id}`), in ordine. */
  modelCallIds: string[];
  /** Chi l'ha chiesto; per i pianificati l'autore della versione della pianificazione in uso. */
  requestedBy: string;
  requestedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  /** Scadenza della presa in carico (solo `running`). */
  leaseUntil: string | null;
  /** Ultimo giudizio del proprietario (solo sui completati); null se non giudicato. */
  verdict: AgentReportVerdictResponse | null;
  /** Rapporto interrotto che questo riprende («Chiedi di nuovo»); null altrimenti. */
  resumesReportId: string | null;
  /** Rapporto che ha ripreso questo, se interrotto e ripreso; null altrimenti. */
  resumedByReportId: string | null;
}

/** Scheda del rapporto: in più i dati inviati al modello, esatti, con l'impronta, e il rapporto. */
export interface AgentReportResponse extends AgentReportListItem {
  /** Dati inviati, così come sono stati salvati (JSON); null finché il worker non l'ha preso in carico. */
  input: Record<string, unknown> | null;
  /** SHA-256 del JSON canonico di `input`. */
  inputHash: string | null;
  /** Rapporto validato con lo schema del suo compito (solo `completed`). */
  output: AgentReportOutput | null;
  /**
   * Controlli deterministici della risposta, salvati con il rapporto (solo qualificazione di un lead o smistamento di un
   * candidato, completati), ricontrollati con lo schema del compito. Con un errore grave la bozza della qualificazione non
   * si usa per scrivere e il motivo di scarto dello smistamento non precompila lo scarto.
   */
  checks: AgentReportChecks | null;
  /** Giudizi del proprietario, dal più recente (il primo è `verdict`); vuoto se non giudicato. */
  verdictHistory: AgentReportVerdictResponse[];
  /**
   * Proposte di compito del CEO con il loro esito (solo `ceo.task_planning` completato): compito nato o motivo dello
   * scarto, scritti dal codice nella transazione che ha completato il rapporto; vuoto per gli altri compiti.
   */
  taskProposals: TaskProposalResponse[];
}

/**
 * Perché un rapporto non partirebbe adesso:
 * - i rifiuti della porta d'ingresso dei modelli (`MODEL_DENY_CODE_VALUES`), calcolati con `decideModelCall`;
 * - `AGENT_MISSING`: l'agente del compito non è registrato nell'azienda;
 * - `ROUTE_NOT_CONFIGURED`: nessuna voce ammessa ha la strada (o l'endpoint) configurata nel worker;
 * - `ROUTE_REAUTHORIZATION_REQUIRED`: la strada della voce ammessa va riautorizzata (ChatGPT con l'abbonamento);
 * - `REPORT_PENDING`: un rapporto dello stesso compito è già in coda o in corso;
 * - `SUBJECT_NOT_PENDING`: il candidato della posta da smistare non è più in attesa;
 * - `NOTHING_TO_TRIAGE`: nel lotto dello smistamento, nessun candidato in attesa senza smistamento;
 * - `NOTHING_TO_REVIEW`: rassegna della ricerca senza iniziative da esaminare;
 * - i rifiuti del tetto di spesa (`MODEL_BUDGET_DENY_CODE_VALUES`), solo quando nessuna voce pronta entra nel tetto
 *   (con la regola pura `decideBudget` sulla stima massima del compito e l'impegnato di adesso).
 */
export const AGENT_REPORT_BLOCKERS = [
  ...MODEL_DENY_CODE_VALUES,
  'AGENT_MISSING',
  'ROUTE_NOT_CONFIGURED',
  'ROUTE_REAUTHORIZATION_REQUIRED',
  'REPORT_PENDING',
  ...MODEL_BUDGET_DENY_CODE_VALUES,
  /** Il candidato della posta non è più in attesa: non si smista. */
  'SUBJECT_NOT_PENDING',
  /** Lotto dello smistamento: nessun candidato in attesa da smistare. */
  'NOTHING_TO_TRIAGE',
  /** La trattativa della bozza d'offerta o della stima è chiusa (vinta o persa), o l'iniziativa del dossier è conclusa, respinta o annullata. */
  'SUBJECT_CLOSED',
  /** Nessuna voce attiva del listino nella valuta della trattativa. */
  'CATALOG_EMPTY',
  /** Troppe voci attive nel listino per mandarle tutte. */
  'CATALOG_TOO_LARGE',
  /** Parere del CFO e valutazione del CEO: nessuna versione dell'offerta, o il margine dell'ultima non si calcola (motivi in `margin`). */
  'MARGIN_NOT_AVAILABLE',
  /** Rassegna della ricerca: nessuna iniziativa da esaminare (aperte o chiuse negli ultimi 7 giorni). */
  'NOTHING_TO_REVIEW',
  /** Aggiornamento su un compito proposto e non ancora accettato. */
  'SUBJECT_NOT_OPEN',
  /** Il compito è affidato a un altro agente. */
  'SUBJECT_AGENT_MISMATCH',
] as const;
export type AgentReportBlocker = (typeof AGENT_REPORT_BLOCKERS)[number];

/**
 * Strada di una voce vista dal worker: `ready` configurata (endpoint compreso), `unknown` non ancora dichiarata,
 * `not_configured` senza credenziali, `reauthorize` da riautorizzare.
 */
export const AGENT_REPORT_ROUTE_STATES = ['ready', 'unknown', 'not_configured', 'reauthorize'] as const;
export type AgentReportRouteState = (typeof AGENT_REPORT_ROUTE_STATES)[number];

export interface AgentReportPreflightCandidate {
  role: ModelRole;
  /** Null se la voce non si legge più. */
  entry:
    | (AgentReportModelEntry & {
        active: boolean;
        inputPricePerMTok: string;
        outputPricePerMTok: string;
        priceCurrency: ModelPriceCurrencyValue;
        pricesAsOf: string;
        structuredOutput: boolean;
      })
    | null;
  region: ModelDataRegion | null;
  /** Dalla decisione pura senza arresto: ammessa, ammessa con forzatura, scartata (`denyCode`). */
  status: 'allowed' | 'forced' | 'denied';
  denyCode: ModelCandidateRejection | null;
  connection: ModelEntryConnection;
  routeState: AgentReportRouteState;
  /**
   * Tetto di spesa per questa voce: costo massimo del compito in euro (prenotazione, al centesimo; null se non si
   * calcola) e la decisione pura con l'impegnato di adesso (`allowed`, oppure il codice `BUDGET_*`). Null se la voce non
   * si legge.
   */
  budget: { maxCostEur: string | null; allowed: boolean; denyCode: ModelBudgetDenyCode | null } | null;
}

export interface AgentReportPreflightResponse {
  taskKey: AgentReportTaskKey;
  taskLabel: string;
  agentKey: string;
  dataClass: ModelDataClass;
  allowedRegions: ModelDataRegion[];
  emergencyStopActive: boolean;
  agent: { exists: boolean; active: boolean };
  /** Decisione su una chiamata adesso (arresto compreso), dalla stessa funzione della porta d'ingresso. */
  decision: { allowed: boolean; denyCode: ModelDenyCodeValue | null };
  /** Principale e riserva, se assegnate. */
  candidates: AgentReportPreflightCandidate[];
  /** Voce che verrebbe provata per prima; la riserva solo dopo un rifiuto o un errore temporaneo della principale. */
  willUse: ModelRole | null;
  /** Rapporto dello stesso compito (e dello stesso soggetto, se il compito ne ha uno) già in coda o in corso. */
  pending: { id: string; status: 'queued' | 'running'; requestedAt: string } | null;
  /** Gruppi di dati che verranno inviati (le chiavi dello schema del compito). */
  dataGroups: AgentReportDataGroup[];
  /** Soggetto del rapporto (il lead, il candidato della posta), se il compito ne ha uno. */
  subject: { kind: AgentReportSubjectKind; id: string } | null;
  /** Anno del rapporto, per i compiti su un anno (commento del CFO); null per gli altri. */
  periodYear: number | null;
  /**
   * Solo per i compiti con un soggetto: i dati che partirebbero adesso, letti con la stessa funzione del worker e
   * ricontrollati con lo schema chiuso (per mostrarli campo per campo prima di chiedere); null per gli altri compiti o se
   * non si leggono. Il worker li rilegge alla presa in carico: possono cambiare se il lead cambia.
   */
  facts: Record<string, unknown> | null;
  /**
   * Solo per il parere del CFO (`cfo.offer_review`) e la valutazione del CEO (`ceo.offer_assessment`): il margine dell'ultima versione si calcola? Se no, perché: nessuna
   * versione (`version` null) e/o i motivi di `computeOfferMargin` (`MARGIN_REASON_CODES`), quelli globali e quello della
   * versione. Null per gli altri compiti.
   */
  margin?: { available: boolean; version: number | null; reasons: MarginReasonCodeValue[] } | null;
  /**
   * Tetto di spesa adesso: configurato o no, costo massimo della voce che verrebbe usata (o della principale), quanto
   * resta nel mese e nel giorno (euro, quattro decimali; null senza tetto). La stima massima usa `maxInputBytes` e
   * `maxOutputTokens` del compito: il worker non manda richieste più grandi.
   */
  budget: {
    configured: boolean;
    maxCostEur: string | null;
    monthRemainingEur: string | null;
    dayRemainingEur: string | null;
    perCallLimitEur: string | null;
    /** Tetto mensile dell'agente del compito (puntata 86); null o assente senza tetto proprio. */
    agentLimitEur?: string | null;
    /** Residuo del mese dell'agente (tetto meno speso e prenotato delle sue chiamate); null o assente senza tetto proprio. */
    agentRemainingEur?: string | null;
  };
  /**
   * Tempi della chiamata secondo le strade della principale e della riserva (`reportModelTiming` di core): attesa
   * massima di una chiamata e durata della presa in carico del rapporto, in secondi.
   */
  timeoutSeconds: number;
  leaseSeconds: number;
  /** Vuoto ⇒ il rapporto partirebbe. In ordine: arresto, agente e modello, strada, rapporto in corso, tetto di spesa. */
  blockers: AgentReportBlocker[];
  canStart: boolean;
}

/** Corpo del 409 `AGENT_REPORT_PENDING`: il rapporto già in coda o in corso, se noto. */
export interface AgentReportPendingErrorResponse extends ErrorResponse {
  reportId: string | null;
}
