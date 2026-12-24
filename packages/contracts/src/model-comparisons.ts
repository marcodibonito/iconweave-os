import { z } from 'zod';
import { type ErrorResponse, idSchema, listQueryShape } from './common.js';
import { BENCHMARK_CASE_KEYS, type BenchmarkCaseKey, BENCHMARK_SCORE_MAX, BENCHMARK_SCORE_MIN } from './model-comparison-cases.js';
import type { MailTriageLabel } from './mail-triage-sets.js';
import type { BenchmarkCheckKind, BenchmarkItemChecks } from './model-comparison-checks.js';
import type { ComparisonLabelSummary } from './model-comparison-summary.js';
import type { ModelDataRegion, ModelEndpointValue, ModelEntryConnection, ModelPriceCurrencyValue, ModelRouteValue } from './models.js';

// ---------------------------------------------------------------------------------------------------------------
// Confronto tra modelli per la decisione D03 (18/11/2026; puntata 33)
// ---------------------------------------------------------------------------------------------------------------
// Il proprietario sceglie da due a quattro voci attive del catalogo e i casi (dati inventati); l'API calcola il costo
// massimo, il proprietario fissa il tetto del confronto e conferma; il worker chiama ogni voce sugli stessi ingressi,
// dalla porta dei modelli, con la voce scelta e senza riserva; il proprietario vota alla cieca («Modello A, B…»); i nomi
// si scoprono a voti finiti o prima, su richiesta, e resta scritto. Il sistema riassume, non sceglie.

/** Stati di un confronto: in coda, in corso, finito (nessuna riga da fare), annullato dal proprietario. */
export const MODEL_COMPARISON_STATUSES = ['queued', 'running', 'finished', 'cancelled'] as const;
export type ModelComparisonStatus = (typeof MODEL_COMPARISON_STATUSES)[number];

/**
 * Stati di una riga (voce × caso × ingresso): da fare, in corso, risposta arrivata, non riuscita, negata prima di partire,
 * rifiutata dal modello, saltata (tetto del confronto, lavoro fermo), annullata dal proprietario prima di partire.
 */
export const MODEL_COMPARISON_ITEM_STATUSES = ['pending', 'running', 'completed', 'failed', 'denied', 'refused', 'skipped', 'cancelled'] as const;
export type ModelComparisonItemStatus = (typeof MODEL_COMPARISON_ITEM_STATUSES)[number];

/** Codici propri del confronto (oltre a quelli della porta dei modelli). */
export const MODEL_COMPARISON_OUTCOME_CODES = {
  /** La prossima chiamata non ci stava nel tetto del confronto: non è partita. */
  capReached: 'COMPARISON_CAP_REACHED',
  /** Presa in carico scaduta: il lavoro è morto a metà; nessun nuovo tentativo. */
  leaseExpired: 'LEASE_EXPIRED',
  /** Arresto ordinato del worker durante la chiamata: chiusa subito, nessun nuovo tentativo. */
  workerStopped: 'WORKER_STOPPED',
  /** Istanza del worker senza battito (crash): chiusa al giro di controllo, nessun nuovo tentativo. */
  workerLost: 'WORKER_LOST',
  /** Risposta valida ma più grande del tetto di salvataggio. */
  outputTooLarge: 'OUTPUT_TOO_LARGE',
  /** Il modello ha rifiutato di rispondere. */
  refused: 'MODEL_REFUSED',
  /** Annullata dal proprietario prima di partire. */
  cancelled: 'CANCELLED',
} as const;

/** Tetto di dimensione di una risposta salvata: 64 KiB di JSON (i casi chiedono risposte molto più piccole). */
export const MODEL_COMPARISON_OUTPUT_MAX_BYTES = 65_536;

/** Coda pg-boss: MAI ritentativi automatici. Un lavoro fa al più una riga e accoda il successivo. */
export const MODEL_COMPARISON_QUEUE = 'model-comparison';
export const MODEL_COMPARISON_QUEUE_OPTIONS = { retryLimit: 0, expireInSeconds: 900 } as const;
/** Controllo periodico: righe rimaste a metà, confronti fermi da riprendere. */
export const MODEL_COMPARISON_EXPIRY_QUEUE = 'model-comparison-expiry';
export const MODEL_COMPARISON_EXPIRY_SCHEDULE = '*/5 * * * *';
/** Presa in carico di una riga: il tetto della chiamata (al più 120 s) più un margine per le scritture. */
export const MODEL_COMPARISON_LEASE_SECONDS = 240;

export const modelComparisonJobSchema = z.strictObject({ organizationId: idSchema, comparisonId: idSchema });
export type ModelComparisonJob = z.output<typeof modelComparisonJobSchema>;

export const MODEL_COMPARISON_VERSION_CONFLICT = 'MODEL_COMPARISON_VOTE_VERSION_CONFLICT' as const;

/** Errori del confronto (oltre a 400 e 404). */
export const MODEL_COMPARISON_ERROR_CODES = [
  /** Una voce è bloccata o manca una condizione generale (arresto, tetto di spesa): `blockers` dice quali. */
  'MODEL_COMPARISON_BLOCKED',
  /** Il costo massimo ricalcolato non è quello confermato (prezzi o cambio cambiati): rileggere l'anteprima. */
  'MODEL_COMPARISON_COST_CHANGED',
  /** Tetto del confronto sotto il costo massimo senza la conferma esplicita. */
  'MODEL_COMPARISON_CAP_BELOW_MAX',
  /** Annullamento di un confronto già finito o annullato. */
  'MODEL_COMPARISON_NOT_CANCELLABLE',
  /** Nomi già scoperti. */
  'MODEL_COMPARISON_ALREADY_REVEALED',
  /** Scoperta prima dei voti senza la conferma esplicita. */
  'MODEL_COMPARISON_REVEAL_NOT_CONFIRMED',
  /** Voto su una riga senza risposta. */
  'MODEL_COMPARISON_NOT_VOTABLE',
  /** Criteri del voto diversi da quelli del caso. */
  'MODEL_COMPARISON_VOTE_INVALID',
  MODEL_COMPARISON_VERSION_CONFLICT,
] as const;
export type ModelComparisonErrorCode = (typeof MODEL_COMPARISON_ERROR_CODES)[number];

// ---------------------------------------------------------------------------------------------------------------
// Richieste
// ---------------------------------------------------------------------------------------------------------------

const distinct = <T>(values: readonly T[]) => new Set(values).size === values.length;

const entryIdsSchema = z
  .array(idSchema, 'Voci non valide')
  .min(2, 'Scegli almeno due voci del catalogo')
  .max(4, 'Al più quattro voci')
  .refine(distinct, 'Ogni voce una volta sola');

const caseKeysSchema = z
  .array(z.enum(BENCHMARK_CASE_KEYS, 'Caso non valido'), 'Casi non validi')
  .min(1, 'Scegli almeno un caso')
  .max(BENCHMARK_CASE_KEYS.length)
  .refine(distinct, 'Ogni caso una volta sola');

/** Anteprima: voci e casi scelti. Nessuna scrittura. */
export const modelComparisonPreviewSchema = z.strictObject({ entryIds: entryIdsSchema, caseKeys: caseKeysSchema });
export type ModelComparisonPreviewRequest = z.output<typeof modelComparisonPreviewSchema>;

/** Tetto del confronto in euro: due decimali al più, maggiore di zero, al più 10 000 (`parseComparisonCap` di core). */
export const comparisonCapSchema = z
  .string('Tetto non valido')
  .trim()
  .regex(/^\d{1,5}(?:\.\d{1,2})?$/, 'Tetto in euro con il punto e al più due decimali, per esempio 100.00')
  .refine((value) => Number(value) > 0 && Number(value) <= 10_000, 'Tetto maggiore di zero e al più 10000 euro');

/**
 * Creazione: voci, casi, tetto del confronto e il costo massimo che il proprietario ha visto nell'anteprima
 * (`expectedMaxCostEur`, quattro decimali): se il ricalcolo è diverso ⇒ 409 `MODEL_COMPARISON_COST_CHANGED`. Un tetto
 * sotto il costo massimo vuole `acceptCapBelowMax: true` (alcune chiamate potrebbero non partire).
 */
export const modelComparisonCreateSchema = z.strictObject({
  entryIds: entryIdsSchema,
  caseKeys: caseKeysSchema,
  capEur: comparisonCapSchema,
  expectedMaxCostEur: z.string('Costo massimo non valido').trim().regex(/^\d{1,12}\.\d{4}$/, 'Costo massimo non valido'),
  acceptCapBelowMax: z.boolean('Indica sì o no').default(false),
});
export type ModelComparisonCreateRequest = z.output<typeof modelComparisonCreateSchema>;
export type ModelComparisonCreateInput = z.input<typeof modelComparisonCreateSchema>;

export const modelComparisonListQuerySchema = z.strictObject({
  limit: listQueryShape.limit,
  offset: listQueryShape.offset,
  status: z.enum(MODEL_COMPARISON_STATUSES, 'Stato non valido').optional(),
});
export type ModelComparisonListQuery = z.output<typeof modelComparisonListQuerySchema>;

/**
 * Voto di una risposta: un intero da 1 a 5 per ogni criterio del caso (tutti, nessuno in più: lo controlla l'API),
 * nota facoltativa, compare-and-set sulla versione del voto (0 se non c'è ancora).
 */
export const modelComparisonVoteSchema = z.strictObject({
  scores: z.record(
    z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, 'Criterio non valido'),
    z.number('Voto non valido').int('Voto intero').min(BENCHMARK_SCORE_MIN, 'Voto da 1 a 5').max(BENCHMARK_SCORE_MAX, 'Voto da 1 a 5'),
  ),
  note: z
    .string('Nota non valida')
    .trim()
    .max(2000, 'Al massimo 2000 caratteri')
    .transform((value) => (value === '' ? null : value))
    .nullable()
    .optional(),
  expectedVersion: z.number('Versione non valida').int().min(0, 'Versione non valida'),
});
export type ModelComparisonVoteRequest = z.output<typeof modelComparisonVoteSchema>;

/** Scoperta dei nomi: prima che tutti i voti siano dati serve `confirmEarly: true`, e resta scritto. */
export const modelComparisonRevealSchema = z.strictObject({ confirmEarly: z.boolean('Indica sì o no').default(false) });
export type ModelComparisonRevealRequest = z.output<typeof modelComparisonRevealSchema>;

/** Annullamento delle righe non ancora partite: nessun campo. */
export const modelComparisonCancelSchema = z.strictObject({});

// ---------------------------------------------------------------------------------------------------------------
// Risposte
// ---------------------------------------------------------------------------------------------------------------

export interface ModelComparisonCaseResponse {
  key: BenchmarkCaseKey;
  label: string;
  description: string;
  inputs: Array<{ key: 'a' | 'b'; label: string; expectedLabel: MailTriageLabel | null }>;
  checks: BenchmarkCheckKind[];
  criteria: Array<{ key: string; label: string; description: string }>;
  maxOutputTokens: number;
  timeoutMs: number;
  /** Istruzioni fisse e dati inventati, esattamente come partono verso il modello (testo semplice). */
  instructions: string;
  inputTexts: Array<{ key: 'a' | 'b'; text: string }>;
}

export interface ModelComparisonCasesResponse {
  suiteVersion: string;
  /** Impronta SHA-256 della raccolta (istruzioni, ingressi, schemi, griglie). */
  suiteHash: string;
  dataClass: 'public';
  minEntries: number;
  maxEntries: number;
  /** Tetto proposto dalla scheda D06: proposto, non approvato, mai applicato da solo. */
  proposedCapEur: string;
  preamble: string;
  cases: ModelComparisonCaseResponse[];
  unavailable: Array<{ key: string; label: string; reason: string }>;
}

/** Perché una voce non può entrare nel confronto. */
export const MODEL_COMPARISON_ENTRY_BLOCKERS = [
  'MODEL_INACTIVE',
  'MODEL_REGION_UNKNOWN',
  'MODEL_CAPABILITY_MISSING',
  /** Strada (o endpoint) non configurata nel worker, o stato non ancora dichiarato. */
  'PROVIDER_NOT_CONFIGURED',
  /** ChatGPT con l'abbonamento da riautorizzare. */
  'REAUTHORIZATION_REQUIRED',
  /** Strada senza tetto dei token d'uscita con un prezzo d'uscita: costo massimo non calcolabile. */
  'BUDGET_COST_UNBOUNDED',
  'BUDGET_CURRENCY_UNSUPPORTED',
  /** Una chiamata supera da sola il tetto per chiamata del tetto di spesa generale: sarebbe sempre negata. */
  'BUDGET_CALL_EXCEEDED',
] as const;
export type ModelComparisonEntryBlocker = (typeof MODEL_COMPARISON_ENTRY_BLOCKERS)[number];

/** Condizioni generali che fermano un confronto. */
export const MODEL_COMPARISON_GLOBAL_BLOCKERS = ['EMERGENCY_STOP', 'BUDGET_NOT_SET'] as const;
export type ModelComparisonGlobalBlocker = (typeof MODEL_COMPARISON_GLOBAL_BLOCKERS)[number];

/** Avvisi che non fermano: il tetto di spesa generale del mese o del giorno potrebbe negare una parte delle chiamate. */
export const MODEL_COMPARISON_WARNINGS = ['MONTH_REMAINING_BELOW_MAX', 'DAY_REMAINING_BELOW_MAX'] as const;
export type ModelComparisonWarning = (typeof MODEL_COMPARISON_WARNINGS)[number];

export interface ModelComparisonEntryBrief {
  id: string;
  key: string;
  label: string;
  route: ModelRouteValue;
  modelId: string;
  endpoint: ModelEndpointValue | null;
  region: ModelDataRegion | null;
  active: boolean;
}

export interface ModelComparisonPreviewEntry {
  entry: ModelComparisonEntryBrief & {
    inputPricePerMTok: string;
    outputPricePerMTok: string;
    priceCurrency: ModelPriceCurrencyValue;
    pricesAsOf: string;
    structuredOutput: boolean;
  };
  connection: ModelEntryConnection;
  calls: number;
  /** Somma dei costi massimi delle sue chiamate, in euro (quattro decimali, ogni chiamata al centesimo); null se non si calcola. */
  maxCostEur: string | null;
  /** La chiamata più cara, in euro (confronto con il tetto per chiamata). */
  maxCallCostEur: string | null;
  blockers: ModelComparisonEntryBlocker[];
}

export interface ModelComparisonPreviewResponse {
  caseKeys: BenchmarkCaseKey[];
  entries: ModelComparisonPreviewEntry[];
  calls: number;
  /** Costo massimo di tutto il confronto, in euro; null se una voce non si calcola. */
  maxCostEur: string | null;
  proposedCapEur: string;
  budget: {
    configured: boolean;
    monthRemainingEur: string | null;
    dayRemainingEur: string | null;
    perCallLimitEur: string | null;
    usdEurRate: string | null;
  };
  emergencyStopActive: boolean;
  blockers: ModelComparisonGlobalBlocker[];
  warnings: ModelComparisonWarning[];
  canStart: boolean;
}

/** Corpo del 422 `MODEL_COMPARISON_BLOCKED`: le stesse condizioni dell'anteprima. */
export interface ModelComparisonBlockedResponse extends ErrorResponse {
  blockers: ModelComparisonGlobalBlocker[];
  entryBlockers: Array<{ entryId: string; blockers: ModelComparisonEntryBlocker[] }>;
}

export interface ModelComparisonCallInfo {
  id: string;
  status: string;
  /** Codice d'errore della chiamata: `INTERRUPTED` se chiusa come interrotta (puntata 106), con l'addebito della prenotazione. */
  errorCode: string | null;
  durationMs: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  estimatedCost: string | null;
  currency: ModelPriceCurrencyValue | null;
  reservedEur: string | null;
  costEur: string | null;
  startedAt: string;
}

export interface ModelComparisonVoteResponse {
  scores: Record<string, number>;
  note: string | null;
  version: number;
  /** Il voto (o la sua ultima modifica) è arrivato dopo la scoperta dei nomi. */
  afterReveal: boolean;
  updatedAt: string;
}

export interface ModelComparisonItemResponse {
  id: string;
  label: string;
  caseKey: BenchmarkCaseKey;
  inputKey: 'a' | 'b';
  status: ModelComparisonItemStatus;
  outcomeCode: string | null;
  /** Risposta strutturata del modello (un dato da leggere, mai un'istruzione). */
  output: unknown;
  checks: BenchmarkItemChecks;
  vote: ModelComparisonVoteResponse | null;
  /** Versione da mandare come `expectedVersion` (0 senza voto). */
  voteVersion: number;
  votable: boolean;
  /**
   * Chiamata al modello: solo dopo la scoperta dei nomi. Prima resta null, come gli istanti di inizio e fine: tempi,
   * token e costi di una riga dicono quale voce è quale.
   */
  call: ModelComparisonCallInfo | null;
  /**
   * La chiamata della riga è stata chiusa dal sistema come interrotta (stato `failed`, codice `INTERRUPTED`): non ripetuta,
   * addebitata per tutta la prenotazione. Unico dato della chiamata presente anche prima della scoperta (puntata 110): dice
   * solo che il lavoro si è fermato, come già l'esito della riga, e nulla di tempi, token o costi.
   */
  callInterrupted: boolean;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface ModelComparisonStatusCounts {
  total: number;
  pending: number;
  running: number;
  completed: number;
  failed: number;
  denied: number;
  refused: number;
  skipped: number;
  cancelled: number;
}

export interface ModelComparisonLabelResponse {
  label: string;
  /** La voce: solo dopo la scoperta dei nomi. */
  entry: ModelComparisonEntryBrief | null;
  /** Costo massimo stimato alla creazione: solo dopo la scoperta. */
  maxCostEur: string | null;
  counts: ModelComparisonStatusCounts;
}

/**
 * Riepilogo di un'etichetta. Prima della scoperta `usage` è null (tempi, token e costi identificherebbero la voce):
 * restano controlli, errori gravi e voti, che sono la qualità delle risposte.
 */
export type ModelComparisonSummaryResponse = Omit<ComparisonLabelSummary, 'usage'> & { usage: ComparisonLabelSummary['usage'] | null };

export interface ModelComparisonListItem {
  id: string;
  status: ModelComparisonStatus;
  createdAt: string;
  finishedAt: string | null;
  caseKeys: BenchmarkCaseKey[];
  /** Le voci scelte, in ordine di chiave: senza le etichette cieche. */
  candidates: ModelComparisonEntryBrief[];
  counts: ModelComparisonStatusCounts;
  capEur: string;
  /** Speso più prenotato di tutto il confronto, in euro (quattro decimali). */
  committedEur: string;
  revealed: boolean;
  votes: { voted: number; missing: number };
}

export interface ModelComparisonResponse extends ModelComparisonListItem {
  createdBy: string;
  startedAt: string | null;
  cancelledAt: string | null;
  suiteVersion: string;
  suiteHash: string;
  effort: string;
  dataClass: 'public';
  spentEur: string;
  reservedEur: string;
  /** Costo massimo stimato alla creazione, in euro. */
  maxCostEur: string;
  revealedAt: string | null;
  /** Scoperti prima che tutti i voti fossero dati (o con il confronto ancora in corso). */
  revealedEarly: boolean | null;
  labels: ModelComparisonLabelResponse[];
  items: ModelComparisonItemResponse[];
  summary: ModelComparisonSummaryResponse[];
  /** Annullabile: in coda o in corso, con righe ancora da fare. */
  cancellable: boolean;
  /** Scoperta possibile adesso; `revealNeedsConfirmation` se sarebbe anticipata. */
  revealable: boolean;
  revealNeedsConfirmation: boolean;
  notes: string[];
}
