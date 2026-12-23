import { z } from 'zod';
import { AGENT_REPORT_TASK_KEYS, AGENT_REPORT_VERDICT_VALUES, type AgentReportTaskKey } from './agent-reports.js';
import { listQueryShape, requiredText } from './common.js';

// Costo dei risultati degli agenti e confronto con il lavoro manuale (migrazione 0041; baseline sezione 26, «Indicatori»
// e «Regole di calcolo»; Sprint 4). Due atti del proprietario, a versioni in sola aggiunta e con l'audit nella stessa
// transazione: il giudizio su un rapporto completato (`PUT /agent-reports/{id}/verdict`) e il riferimento manuale per
// compito (`PUT /agent-reports/manual-baselines/{taskKey}`). Gli indicatori (`GET /agent-reports/costs`) li calcola il
// codice alla lettura (`agent-cost-rules.ts` di core) e non si salvano. Nessun modello entra in questi conti (regola 1).

// ---------------------------------------------------------------------------------------------------------------
// Giudizio del proprietario
// ---------------------------------------------------------------------------------------------------------------

/** Codice del 409 sulla versione del giudizio (un altro giudizio è arrivato nel frattempo). */
export const AGENT_REPORT_VERDICT_VERSION_CONFLICT = 'AGENT_REPORT_VERDICT_VERSION_CONFLICT' as const;
/** Codice del 409 sul rapporto non completato (in coda, in corso, negato o non riuscito: non c'è nulla da giudicare). */
export const AGENT_REPORT_NOT_COMPLETED = 'AGENT_REPORT_NOT_COMPLETED' as const;
/** Nota del giudizio: al più 500 caratteri (lo impone anche il database). */
export const AGENT_REPORT_VERDICT_NOTE_MAX = 500;

/** Versione attesa: quella del giudizio in vigore, 0 se il rapporto non è ancora giudicato. */
const expectedVersionSchema = z.number('Versione non valida').int('Versione non valida').min(0, 'Versione non valida');

/** Nota facoltativa: vuota o di soli spazi ⇒ null. */
const optionalNote = (max: number) =>
  z
    .string('Nota non valida')
    .trim()
    .max(max, `Al massimo ${max} caratteri`)
    .nullable()
    .optional()
    .transform((value) => (value === undefined || value === null || value === '' ? null : value));

export const agentReportVerdictUpdateSchema = z.strictObject({
  verdict: z.enum(AGENT_REPORT_VERDICT_VALUES, 'Giudizio non valido: accepted, rework o rejected'),
  note: optionalNote(AGENT_REPORT_VERDICT_NOTE_MAX),
  expectedVersion: expectedVersionSchema,
});
export type AgentReportVerdictUpdateRequest = z.output<typeof agentReportVerdictUpdateSchema>;
export type AgentReportVerdictUpdateInput = z.input<typeof agentReportVerdictUpdateSchema>;

// ---------------------------------------------------------------------------------------------------------------
// Riferimento manuale per compito
// ---------------------------------------------------------------------------------------------------------------

export const MANUAL_BASELINE_VERSION_CONFLICT = 'MANUAL_BASELINE_VERSION_CONFLICT' as const;
/** Codice del 422 sui valori fuori regola (minuti fuori da 1–6000, costo orario zero). */
export const MANUAL_BASELINE_INVALID = 'MANUAL_BASELINE_INVALID' as const;
/** Copia di `MANUAL_BASELINE_MAX_MINUTES` di core (controllata da una prova). */
export const MANUAL_BASELINE_MAX_MINUTES = 6000;
export const MANUAL_BASELINE_TEXT_MAX = 500;
export const MANUAL_BASELINE_CURRENCIES = ['EUR'] as const;
export type ManualBaselineCurrency = (typeof MANUAL_BASELINE_CURRENCIES)[number];

/**
 * Nuova versione del riferimento di un compito, in sostituzione completa, con il compare-and-set sulla versione letta.
 * La forma la controlla lo schema (400 col campo); i valori (minuti tra 1 e 6000, costo orario maggiore di zero) li
 * controlla `checkManualBaseline` di core (422 `MANUAL_BASELINE_INVALID` col campo), e di nuovo il database. Nessun
 * valore predefinito né proposto.
 */
export const manualBaselineUpdateSchema = z.strictObject({
  expectedVersion: expectedVersionSchema,
  /** Minuti di una persona per un risultato, compresi preparazione, revisione e rilavorazione. */
  minutesPerResult: z.number('Minuti per risultato: un numero intero').int('Minuti per risultato: un numero intero'),
  /** Costo orario facoltativo, in euro con al più due decimali; senza, si confrontano solo i minuti. */
  hourlyCost: z
    .string('Costo orario: importo in euro')
    .trim()
    .regex(/^\d{1,8}(?:\.\d{1,2})?$/, 'Costo orario: importo in euro con al più due decimali, per esempio 40.00')
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  currency: z.enum(MANUAL_BASELINE_CURRENCIES, 'Valuta non ammessa: per ora solo EUR').default('EUR'),
  /** Su quale campione e in quale periodo il proprietario ha misurato il tempo. */
  sample: requiredText(MANUAL_BASELINE_TEXT_MAX),
  reason: requiredText(MANUAL_BASELINE_TEXT_MAX),
});
export type ManualBaselineUpdateRequest = z.output<typeof manualBaselineUpdateSchema>;
export type ManualBaselineUpdateInput = z.input<typeof manualBaselineUpdateSchema>;

export const manualBaselineVersionsQuerySchema = z.strictObject({ limit: listQueryShape.limit, offset: listQueryShape.offset });
export type ManualBaselineVersionsQuery = z.output<typeof manualBaselineVersionsQuerySchema>;

export interface ManualBaselineVersionResponse {
  id: string;
  taskKey: AgentReportTaskKey;
  version: number;
  minutesPerResult: number;
  /** Due decimali; null se non dichiarato. */
  hourlyCost: string | null;
  currency: ManualBaselineCurrency;
  sample: string;
  reason: string;
  createdBy: string;
  createdAt: string;
}

/** Riferimento in vigore di un compito: null finché il proprietario non lo dichiara. */
export interface ManualBaselineState {
  taskKey: AgentReportTaskKey;
  current: ManualBaselineVersionResponse | null;
  /** Versione da mandare come `expectedVersion` (0 se nessuna). */
  version: number;
}

export interface ManualBaselinesResponse {
  /** Un elemento per compito, nell'ordine di `AGENT_REPORT_TASK_KEYS`. */
  items: ManualBaselineState[];
}

// ---------------------------------------------------------------------------------------------------------------
// Indicatori
// ---------------------------------------------------------------------------------------------------------------

/** Copia di `AGENT_COST_REASON_CODES` di core (controllata da una prova). */
export const AGENT_COST_REASON_CODE_VALUES = [
  'INSUFFICIENT_DATA',
  'NO_ACCEPTED',
  'BASELINE_NOT_SET',
  'HOURLY_COST_NOT_SET',
  'NON_POSITIVE_BASE',
] as const;
export type AgentCostReasonCodeValue = (typeof AGENT_COST_REASON_CODE_VALUES)[number];

/** Anno (2000–2099) e mese facoltativo (1–12) nell'indirizzo; senza anno vale l'anno in corso a Roma. */
export const agentCostQuerySchema = z.strictObject({
  year: z
    .string('Anno non valido')
    .regex(/^\d{4}$/, 'Anno non valido: quattro cifre (per esempio 2026)')
    .transform(Number)
    .pipe(z.number().int().min(2000, 'Anno non valido: dal 2000').max(2099, 'Anno non valido: fino al 2099'))
    .optional(),
  month: z
    .string('Mese non valido')
    .regex(/^\d{1,2}$/, 'Mese non valido: un numero da 1 a 12')
    .transform(Number)
    .pipe(z.number().int().min(1, 'Mese non valido: da 1 a 12').max(12, 'Mese non valido: da 1 a 12'))
    .optional(),
});
export type AgentCostQuery = z.output<typeof agentCostQuerySchema>;

export interface AgentCostRateResponse {
  /** Percentuale con una cifra decimale; null col motivo. */
  value: string | null;
  numerator: number;
  denominator: number;
  reason: Extract<AgentCostReasonCodeValue, 'INSUFFICIENT_DATA' | 'NON_POSITIVE_BASE'> | null;
}

export interface AgentCostAmountResponse {
  /** Euro con quattro decimali (può essere negativo per la differenza); null col motivo. */
  value: string | null;
  reason: AgentCostReasonCodeValue | null;
}

export interface AgentCostMinutesResponse {
  value: number | null;
  reason: AgentCostReasonCodeValue | null;
}

export interface AgentCostIndicatorsResponse {
  requested: { total: number; manual: number; scheduled: number };
  completed: number;
  denied: number;
  failed: number;
  /** In coda o in corso. */
  active: number;
  /** Completati per ultimo giudizio. */
  judged: { total: number; accepted: number; rework: number; rejected: number };
  unjudged: number;
  /** Accettati ÷ giudicati. */
  acceptanceRate: AgentCostRateResponse;
  /** Da rifare ÷ giudicati. */
  reworkRate: AgentCostRateResponse;
  /** Chiamate distinte ai modelli dei rapporti del periodo (nessun confronto tra modelli). */
  calls: number;
  /** Addebitato (chiamate chiuse) e ancora prenotato (chiamate aperte), quattro decimali. */
  chargedEur: string;
  reservedEur: string;
  /**
   * Chiamate chiuse come interrotte (il lavoro si è fermato durante la chiamata, puntata 106) e il loro addebitato, già
   * compreso in `chargedEur`: tutta la prenotazione, quattro decimali.
   */
  interruptedCalls: number;
  interruptedEur: string;
  /** Addebitato del periodo ÷ accettati. */
  costPerAccepted: AgentCostAmountResponse;
  /** Minuti per risultato × accettati. */
  manualMinutes: AgentCostMinutesResponse;
  /** Minuti × costo orario ÷ 60. */
  manualCostPerResult: AgentCostAmountResponse;
  /** Costo manuale per risultato × accettati. */
  manualCostTotal: AgentCostAmountResponse;
  /** Costo manuale per risultato − costo dell'agente per accettato (stima sul campione dichiarato). */
  differencePerAccepted: AgentCostAmountResponse;
  /** Interventi del proprietario come conteggi: mai minuti, mai sommati ai costi. */
  ownerInterventions: { manualRequests: number; verdictsGiven: number };
}

export interface AgentCostTaskResponse extends AgentCostIndicatorsResponse {
  taskKey: AgentReportTaskKey;
  /** Riferimento manuale in vigore oggi; null se non dichiarato. */
  baseline: ManualBaselineVersionResponse | null;
}

export interface AgentCostResponse {
  year: number;
  /** Mese 1–12; null = tutto l'anno. */
  month: number | null;
  currentYear: number;
  /** Periodo nel fuso di Roma: dal primo giorno compreso al primo giorno dopo (`AAAA-MM-GG`). */
  period: { from: string; until: string };
  computedAt: string;
  /** Rapporti giudicati minimi per un tasso o un costo per risultato (proposta). */
  minSample: number;
  /** Un elemento per compito, nell'ordine di `AGENT_REPORT_TASK_KEYS`. */
  tasks: AgentCostTaskResponse[];
  /** Totale del periodo su tutti i compiti, con le stesse regole. */
  total: AgentCostIndicatorsResponse;
}

/** I compiti degli indicatori: tutti quelli dei rapporti. */
export const AGENT_COST_TASK_KEYS: readonly AgentReportTaskKey[] = AGENT_REPORT_TASK_KEYS;
