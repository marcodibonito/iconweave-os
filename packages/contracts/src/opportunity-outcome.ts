import { z } from 'zod';
import { listQueryShape } from './common.js';
import { financeDashboardQuerySchema } from './finance.js';
import type { MarginBasisValue, MarginPercentResponse, MarginReasonCodeValue } from './internal-cost.js';
import { LEAD_QUALIFICATION_TASK } from './lead-qualification.js';
import { OFFER_ASSESSMENT_TASK } from './offer-assessment.js';
import { OFFER_DRAFT_TASK } from './offer-draft.js';
import { OFFER_ESTIMATE_TASK } from './offer-estimate.js';
import { OFFER_REVIEW_TASK } from './offer-review.js';
import type { OpportunityStage, ProposalStatus } from './opportunities.js';

// ---------------------------------------------------------------------------------------------------------------
// Consuntivo di una trattativa e indicatori del primo caso d'uso (UC 01, baseline sezione 17)
//   `GET /api/v1/opportunities/{id}/outcome`
//   `GET /api/v1/opportunities/outcomes/summary?year=AAAA`
//
// Calcolati alla lettura e mai salvati, con codice deterministico (`outcome-rules.ts` di core): nessun modello. Regole:
// - istanti ISO; tempi in ore e giorni con una cifra decimale (half-up), null con un motivo se manca un estremo;
// - costi degli agenti in euro, stringhe con quattro decimali (come `model_calls.cost_eur`): addebitato = costo delle
//   chiamate chiuse, prenotato = chiamate non ancora chiuse;
// - medie e quote mai su meno di `minSample` casi (`INSUFFICIENT_DATA`, con il numero dei casi);
// - il margine previsto è quello di `GET /opportunities/{id}/margin` per la versione inviata più recente, come arriva;
// - il margine effettivo non si misura: sempre null con `ACTUALS_NOT_TRACKED`;
// - un'offerta inviata non è un ricavo: nessun importo di qui si chiama ricavo o fatturato.
// ---------------------------------------------------------------------------------------------------------------

/** Copia di `OUTCOME_REASON_CODES` di core (controllata da una prova). */
export const OUTCOME_REASON_CODE_VALUES = [
  'NO_LEAD',
  'NOT_QUALIFIED',
  'NOT_SENT',
  'NOT_CLOSED',
  'CLOSED_AT_MISSING',
  'ACTUALS_NOT_TRACKED',
  'INSUFFICIENT_DATA',
  'NON_POSITIVE_BASE',
] as const;
export type OutcomeReasonCodeValue = (typeof OUTCOME_REASON_CODE_VALUES)[number];

/** Compiti contati nei costi del consuntivo, nell'ordine del percorso. Lo smistamento della posta non c'è. */
export const OUTCOME_TASK_KEYS = [
  LEAD_QUALIFICATION_TASK,
  OFFER_DRAFT_TASK,
  OFFER_ESTIMATE_TASK,
  OFFER_REVIEW_TASK,
  OFFER_ASSESSMENT_TASK,
] as const;
export type OutcomeTaskKey = (typeof OUTCOME_TASK_KEYS)[number];

/** Che cosa è contato ed escluso, in codici (testo in `OUTCOME_BASIS_TEXT`). */
export const OUTCOME_BASIS_CODES = [
  'AGENT_COSTS_FROM_REPORT_CALLS',
  'RUNNING_REPORTS_NOT_LINKED',
  'LEAD_QUALIFICATION_SHARED',
  'MAIL_TRIAGE_EXCLUDED',
  'BENCHMARK_EXCLUDED',
  'INTERVENTIONS_COUNTED',
  'CLOSED_AT_BEFORE_TRACKING',
  'PROPOSAL_NOT_REVENUE',
  'ACTUALS_NOT_TRACKED',
] as const;
export type OutcomeBasisCode = (typeof OUTCOME_BASIS_CODES)[number];

/** Testi fissi della base, in italiano. */
export const OUTCOME_BASIS_TEXT: Readonly<Record<OutcomeBasisCode, string>> = {
  AGENT_COSTS_FROM_REPORT_CALLS:
    'Costo degli agenti: le chiamate ai modelli registrate nei rapporti della trattativa (bozza del CMO, stima del CTO, parere del CFO, valutazione del CEO) e nelle qualificazioni del suo lead; addebitato = chiamate chiuse, prenotato = chiamate non ancora chiuse.',
  RUNNING_REPORTS_NOT_LINKED:
    'Un rapporto in coda o in preparazione non ha ancora le sue chiamate collegate: è contato tra i rapporti ma il suo costo compare quando finisce.',
  LEAD_QUALIFICATION_SHARED: 'La qualificazione del lead è contata in ogni trattativa nata dallo stesso lead.',
  MAIL_TRIAGE_EXCLUDED: 'Lo smistamento della posta non è contato: non è legato alla trattativa in modo affidabile.',
  BENCHMARK_EXCLUDED: 'Le chiamate dei confronti tra modelli non sono contate.',
  INTERVENTIONS_COUNTED:
    'Interventi del proprietario: versioni dell’offerta create, consensi decisi sulle email d’offerta (approvati, rifiutati, revocati) e rapporti chiesti a mano sulla trattativa e sul suo lead.',
  CLOSED_AT_BEFORE_TRACKING:
    'Le trattative chiuse prima che il sistema registrasse la data di chiusura restano senza data: non si attribuiscono a nessun anno.',
  PROPOSAL_NOT_REVENUE: 'Un’offerta inviata o accettata non è un ricavo: il margine previsto viene dalla stima, non da fatture.',
  ACTUALS_NOT_TRACKED:
    'Il margine effettivo non si misura: il sistema non registra le ore lavorate né i costi effettivi per commessa.',
};

export interface OutcomeBasis {
  codes: OutcomeBasisCode[];
  /** Testo breve in italiano, dai codici. */
  text: string;
}

/** Base dai codici, con il testo nell'ordine dei codici. */
export function outcomeBasis(codes: readonly OutcomeBasisCode[]): OutcomeBasis {
  const ordered = OUTCOME_BASIS_CODES.filter((code) => codes.includes(code));
  return { codes: ordered, text: ordered.map((code) => OUTCOME_BASIS_TEXT[code]).join(' ') };
}

// ---------------------------------------------------------------------------------------------------------------
// Consuntivo di una trattativa
// ---------------------------------------------------------------------------------------------------------------

/** Primo rapporto completato di un compito: identificativo e istante di fine. */
export interface OutcomeReportMark {
  reportId: string;
  at: string;
}

export interface OutcomeVersionMark {
  proposalId: string;
  version: number;
  status: ProposalStatus;
  createdAt: string;
  sentAt: string | null;
}

export interface OutcomePath {
  /** Arrivo del lead (creazione nel sistema); null senza lead. */
  leadArrivedAt: string | null;
  opportunityCreatedAt: string;
  firstQualification: OutcomeReportMark | null;
  firstDraft: OutcomeReportMark | null;
  firstEstimate: OutcomeReportMark | null;
  firstReview: OutcomeReportMark | null;
  firstAssessment: OutcomeReportMark | null;
  /** Versioni dell'offerta, dalla prima. */
  versions: OutcomeVersionMark[];
  /** Primo invio: la versione con l'istante di invio più vecchio. */
  firstSent: { proposalId: string; version: number; at: string } | null;
  /** Chiusura: fase e istante (null se chiusa prima che il sistema registrasse la data). Null se aperta. */
  closed: { stage: Extract<OpportunityStage, 'won' | 'lost'>; at: string | null } | null;
}

export interface OutcomeElapsed {
  hours: string;
  days: string;
}

export interface OutcomeDurationResponse {
  value: OutcomeElapsed | null;
  reason: OutcomeReasonCodeValue | null;
}

export interface OutcomeDurations {
  qualification: OutcomeDurationResponse;
  toFirstSend: OutcomeDurationResponse & { from: 'lead' | 'opportunity' };
  sendToClose: OutcomeDurationResponse;
}

export interface OutcomeAgentCost {
  taskKey: OutcomeTaskKey;
  reports: number;
  calls: number;
  chargedEur: string;
  reservedEur: string;
  /** Chiamate chiuse come interrotte (puntata 106) e il loro addebitato, già compreso in `chargedEur`. */
  interruptedCalls: number;
  interruptedEur: string;
}

export interface OutcomeAgentCosts {
  /** Una riga per compito con almeno un rapporto, nell'ordine di `OUTCOME_TASK_KEYS`. */
  tasks: OutcomeAgentCost[];
  total: Omit<OutcomeAgentCost, 'taskKey'>;
}

export interface OutcomeInterventions {
  versionsCreated: number;
  approvalsApproved: number;
  approvalsRejected: number;
  approvalsRevoked: number;
  manualReports: number;
  total: number;
}

/** Margine previsto della versione inviata più recente, come lo dà `GET /opportunities/{id}/margin`. */
export interface OutcomeExpectedMargin {
  /** Versione inviata più recente; null se nessuna è stata inviata. */
  version: { proposalId: string; version: number } | null;
  /** Perché non c'è: `NOT_SENT` o i motivi del margine (globali e della versione). Vuoto se calcolato. */
  reasons: Array<'NOT_SENT' | MarginReasonCodeValue>;
  value: {
    total: string;
    currency: string;
    basis: MarginBasisValue;
    marginMin: string;
    marginMax: string;
    marginMinPercent: MarginPercentResponse;
    marginMaxPercent: MarginPercentResponse;
    belowThreshold: boolean | null;
  } | null;
}

export interface OpportunityOutcomeResponse {
  opportunityId: string;
  title: string;
  stage: OpportunityStage;
  currency: string;
  /** Istante della lettura, secondo l'orologio dell'API. */
  computedAt: string;
  path: OutcomePath;
  durations: OutcomeDurations;
  agentCosts: OutcomeAgentCosts;
  interventions: OutcomeInterventions;
  expectedMargin: OutcomeExpectedMargin;
  /** Sempre null: il sistema non registra ore lavorate né costi effettivi. */
  actualMargin: { value: null; reason: 'ACTUALS_NOT_TRACKED' };
  basis: OutcomeBasis;
}

// ---------------------------------------------------------------------------------------------------------------
// Indicatori dell'anno
// ---------------------------------------------------------------------------------------------------------------

/** Anno facoltativo (predefinito l'anno in corso a Roma, 2000–2099) e pagine dell'elenco delle trattative contate. */
export const opportunityOutcomeSummaryQuerySchema = z.strictObject({
  year: financeDashboardQuerySchema.shape.year,
  limit: listQueryShape.limit,
  offset: listQueryShape.offset,
});
export type OpportunityOutcomeSummaryQuery = z.output<typeof opportunityOutcomeSummaryQuerySchema>;

export interface OutcomeIndicatorResponse {
  value: string | null;
  reason: Extract<OutcomeReasonCodeValue, 'INSUFFICIENT_DATA' | 'NON_POSITIVE_BASE'> | null;
  /** Casi su cui si calcola. */
  sample: number;
}

export interface OutcomeSummaryItem {
  opportunityId: string;
  title: string;
  stage: Extract<OpportunityStage, 'won' | 'lost'>;
  closedAt: string;
  chargedEur: string;
  reservedEur: string;
  interventions: number;
  expectedMargin: OutcomeExpectedMargin;
}

export interface OpportunityOutcomeSummaryResponse {
  year: number;
  /** Anno in corso a Roma. */
  currentYear: number;
  computedAt: string;
  /** Soglia dei casi per medie e quote (proposta). */
  minSample: number;
  /** Chiuse nell'anno per data di chiusura (Europe/Rome). */
  closed: number;
  won: number;
  lost: number;
  /** Chiuse senza data registrata, di qualunque anno: contate a parte, mai attribuite a un anno. */
  closedWithoutDate: { total: number; won: number; lost: number };
  indicators: {
    /** Vinte / (vinte + perse), percentuale con una cifra decimale. */
    conversion: OutcomeIndicatorResponse;
    /** Addebitato ÷ vinte (quattro decimali); totali di addebitato e prenotato di tutte le chiuse dell'anno. */
    costPerWon: OutcomeIndicatorResponse & { chargedEur: string; reservedEur: string; reservedPerWon: string | null };
    /** Ore (value) e giorni, una cifra decimale. */
    qualificationTime: OutcomeIndicatorResponse & { days: string | null };
    interventions: OutcomeIndicatorResponse;
    /** Media semplice delle percentuali del margine previsto delle vinte con il margine calcolato. */
    wonMarginMin: OutcomeIndicatorResponse;
    wonMarginMax: OutcomeIndicatorResponse;
  };
  /** Trattative contate, dalla chiusura più recente, a pagine. */
  items: OutcomeSummaryItem[];
  total: number;
  limit: number;
  offset: number;
  basis: OutcomeBasis;
}
