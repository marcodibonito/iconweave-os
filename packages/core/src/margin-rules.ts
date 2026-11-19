// Regole pure del margine di un'offerta (19/11/2026, baseline sezione 17, UC 01: «CMO qualifica, CTO stima, CFO
// margine»). Il CTO stima le giornate di lavoro per fase (minimo e massimo); il proprietario dichiara il costo
// giornaliero interno e la soglia di margine (migrazione 0031); qui il codice, mai un modello (regola 1), calcola:
//
// - giornate minime e massime = somma delle fasi (a mezze giornate esatte);
// - costo minimo e massimo = giornate × costo giornaliero, in centesimi esatti, arrotondato half-up al centesimo;
// - per ogni versione dell'offerta in euro: margine minimo = totale − costo massimo, margine massimo = totale − costo
//   minimo; percentuali sul totale con una cifra decimale half-up (base zero o negativa ⇒ null `NON_POSITIVE_BASE`);
// - `belowThreshold` se il margine minimo, in percentuale ESATTA (non arrotondata), è strettamente sotto la soglia.
//
// Calcolato alla lettura, mai salvato. Tutto in interi (BigInt), mai in virgola mobile: importi e soglie entrano come
// stringhe decimali con il punto, le giornate come numeri a passo 0,5 (lo schema della risposta del CTO lo garantisce).
import { formatCents, parseCents, roundHalfUp } from './commission-rules.js';
import { formatTenths, percentTenths } from './finance-rules.js';

/** Solo euro, per ora: il costo giornaliero si dichiara in euro e le versioni in altra valuta non si confrontano. */
export const MARGIN_CURRENCY = 'EUR';

/**
 * Perché un valore del margine non c'è:
 * - `COST_NOT_SET`: il proprietario non ha ancora dichiarato il costo giornaliero interno;
 * - `ESTIMATE_MISSING`: nessuna stima del CTO completata per la trattativa;
 * - `ESTIMATE_HAS_ERRORS`: le stime completate hanno errori gravi nei controlli (non si usano);
 * - `NO_AMOUNT`: la versione non ha un importo (zero);
 * - `CURRENCY_UNSUPPORTED`: la versione non è in euro;
 * - `NON_POSITIVE_BASE`: percentuale su una base zero o negativa.
 */
export const MARGIN_REASON_CODES = [
  'COST_NOT_SET',
  'ESTIMATE_MISSING',
  'ESTIMATE_HAS_ERRORS',
  'NO_AMOUNT',
  'CURRENCY_UNSUPPORTED',
  'NON_POSITIVE_BASE',
] as const;
export type MarginReasonCode = (typeof MARGIN_REASON_CODES)[number];

/** Motivi che valgono per tutta la trattativa (nessuna riga si calcola). */
export type MarginGlobalReason = Extract<MarginReasonCode, 'COST_NOT_SET' | 'ESTIMATE_MISSING' | 'ESTIMATE_HAS_ERRORS'>;

export class MarginRuleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MarginRuleError';
  }
}

/** Giornate di una fase ⇒ mezze giornate intere. Non multiplo di 0,5, negativo o non finito ⇒ `MarginRuleError`. */
export function halfDaysOf(days: number): bigint {
  const doubled = days * 2;
  if (!Number.isFinite(days) || days < 0 || !Number.isInteger(doubled)) {
    throw new MarginRuleError(`Giornate non valide: ${String(days)} (numero non negativo a passo 0,5)`);
  }
  return BigInt(doubled);
}

/** Mezze giornate ⇒ testo con una cifra decimale: 25n ⇒ "12.5", 24n ⇒ "12.0". */
export function formatHalfDays(halfDays: bigint): string {
  return formatTenths(halfDays * 5n);
}

export interface EstimatePhaseDays {
  daysMin: number;
  daysMax: number;
}

/** Giornate minime e massime della stima: somma delle fasi, in mezze giornate. */
export function estimateHalfDays(phases: readonly EstimatePhaseDays[]): { min: bigint; max: bigint } {
  let min = 0n;
  let max = 0n;
  for (const phase of phases) {
    const phaseMin = halfDaysOf(phase.daysMin);
    const phaseMax = halfDaysOf(phase.daysMax);
    if (phaseMin > phaseMax) throw new MarginRuleError('In una fase le giornate minime superano le massime');
    min += phaseMin;
    max += phaseMax;
  }
  return { min, max };
}

/** Costo di `halfDays` mezze giornate al costo giornaliero (centesimi), arrotondato half-up al centesimo. */
export function costOfHalfDays(halfDays: bigint, dailyCostCents: bigint): bigint {
  return roundHalfUp(halfDays * dailyCostCents, 2n);
}

/** Soglia percentuale (fino a due decimali, tra 0 e 100) ⇒ centesimi di punto: "25.5" ⇒ 2550n. */
export function parseThresholdHundredths(text: string): bigint {
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!match) throw new MarginRuleError(`Soglia non valida: ${text.slice(0, 20)}`);
  const value = BigInt(match[1] ?? '0') * 100n + BigInt((match[2] ?? '').padEnd(2, '0'));
  if (value > 10000n) throw new MarginRuleError('La soglia è al più 100');
  return value;
}

/** Percentuale con una cifra decimale, oppure null col motivo. */
export interface MarginPercent {
  value: string | null;
  reason: 'NON_POSITIVE_BASE' | null;
}

function marginPercent(margin: bigint, total: bigint): MarginPercent {
  if (total <= 0n) return { value: null, reason: 'NON_POSITIVE_BASE' };
  return { value: formatTenths(percentTenths(margin, total)), reason: null };
}

/**
 * `margin / total` (in punti percentuali, esatto) strettamente sotto la soglia (centesimi di punto), con `total` > 0:
 * margin × 100 / total < soglia / 100 ⇔ margin × 10000 < soglia × total.
 */
export function marginBelowThreshold(marginCents: bigint, totalCents: bigint, thresholdHundredths: bigint): boolean {
  if (totalCents <= 0n) throw new MarginRuleError('Totale non positivo');
  return marginCents * 10000n < thresholdHundredths * totalCents;
}

export interface MarginVersionInput {
  id: string;
  version: number;
  /** Totale della versione (stringa decimale con il punto, due decimali). */
  amount: string;
  currency: string;
}

export interface MarginInput {
  /** Costo giornaliero interno in vigore; null se non dichiarato. */
  cost: { dailyCost: string; currency: string; marginThresholdPercent: string } | null;
  /** Stima del CTO usata: le fasi; oppure perché non c'è. */
  estimate: { status: 'ok'; phases: readonly EstimatePhaseDays[] } | { status: 'missing' } | { status: 'has_errors' };
  versions: readonly MarginVersionInput[];
}

export interface MarginVersionResult {
  id: string;
  version: number;
  total: string;
  currency: string;
  /** Null con `reason` quando non si calcola. */
  marginMin: string | null;
  marginMax: string | null;
  marginMinPercent: MarginPercent | null;
  marginMaxPercent: MarginPercent | null;
  /** Margine minimo sotto la soglia (confronto esatto); null se non si calcola. */
  belowThreshold: boolean | null;
  reason: Exclude<MarginReasonCode, 'NON_POSITIVE_BASE'> | null;
}

export interface MarginResult {
  /** Motivi che valgono per tutta la trattativa, nell'ordine di `MARGIN_REASON_CODES`. */
  reasons: MarginGlobalReason[];
  /** Giornate della stima (somma delle fasi); null senza una stima usabile. */
  days: { min: string; max: string } | null;
  /** Costo minimo e massimo in euro; null senza stima o senza costo giornaliero. */
  cost: { min: string; max: string; currency: string } | null;
  /** Soglia in uso (percentuale come dichiarata); null senza costo dichiarato. */
  thresholdPercent: string | null;
  versions: MarginVersionResult[];
}

/** Il margine di ogni versione della trattativa. Puro e deterministico. */
export function computeOfferMargin(input: MarginInput): MarginResult {
  const reasons: MarginGlobalReason[] = [];
  if (input.cost === null) reasons.push('COST_NOT_SET');
  if (input.estimate.status === 'missing') reasons.push('ESTIMATE_MISSING');
  if (input.estimate.status === 'has_errors') reasons.push('ESTIMATE_HAS_ERRORS');

  const halfDays = input.estimate.status === 'ok' ? estimateHalfDays(input.estimate.phases) : null;
  const days = halfDays ? { min: formatHalfDays(halfDays.min), max: formatHalfDays(halfDays.max) } : null;

  let costCents: { min: bigint; max: bigint } | null = null;
  let threshold: bigint | null = null;
  const costCurrencyOk = input.cost !== null && input.cost.currency === MARGIN_CURRENCY;
  if (input.cost !== null && halfDays !== null && costCurrencyOk) {
    const daily = parseCents(input.cost.dailyCost);
    if (daily <= 0n) throw new MarginRuleError('Il costo giornaliero è maggiore di zero');
    costCents = { min: costOfHalfDays(halfDays.min, daily), max: costOfHalfDays(halfDays.max, daily) };
  }
  if (input.cost !== null) threshold = parseThresholdHundredths(input.cost.marginThresholdPercent);

  const firstGlobal = reasons[0] ?? null;
  const versions = input.versions.map((version): MarginVersionResult => {
    const base = { id: version.id, version: version.version, total: version.amount, currency: version.currency };
    const empty = { marginMin: null, marginMax: null, marginMinPercent: null, marginMaxPercent: null, belowThreshold: null };
    if (version.currency !== MARGIN_CURRENCY) return { ...base, ...empty, reason: 'CURRENCY_UNSUPPORTED' };
    const total = parseCents(version.amount);
    if (total <= 0n) return { ...base, ...empty, reason: 'NO_AMOUNT' };
    if (firstGlobal !== null || costCents === null || threshold === null) {
      return { ...base, ...empty, reason: firstGlobal ?? 'COST_NOT_SET' };
    }
    const marginMin = total - costCents.max;
    const marginMax = total - costCents.min;
    return {
      ...base,
      marginMin: formatCents(marginMin),
      marginMax: formatCents(marginMax),
      marginMinPercent: marginPercent(marginMin, total),
      marginMaxPercent: marginPercent(marginMax, total),
      belowThreshold: marginBelowThreshold(marginMin, total, threshold),
      reason: null,
    };
  });

  return {
    reasons,
    days,
    cost: costCents ? { min: formatCents(costCents.min), max: formatCents(costCents.max), currency: MARGIN_CURRENCY } : null,
    thresholdPercent: input.cost?.marginThresholdPercent ?? null,
    versions,
  };
}

/** Costo giornaliero massimo rappresentabile (`numeric(10,2)`), in centesimi. */
export const INTERNAL_DAILY_COST_MAX_CENTS = 9_999_999_999n;

/**
 * Coerenza di una nuova versione del costo interno (la forma la controlla lo schema): costo giornaliero maggiore di zero
 * ed entro `numeric(10,2)`, soglia tra 0 e 100 compresi. Esito con il campo che non va (422 dell'API).
 */
export function checkInternalCost(input: { dailyCost: string; marginThresholdPercent: string }):
  | { ok: true }
  | { ok: false; field: 'dailyCost' | 'marginThresholdPercent'; message: string } {
  let daily: bigint;
  try {
    daily = parseCents(input.dailyCost);
  } catch {
    return { ok: false, field: 'dailyCost', message: 'Costo giornaliero non valido: importo in euro con al più due decimali.' };
  }
  if (daily <= 0n) return { ok: false, field: 'dailyCost', message: 'Il costo giornaliero è maggiore di zero.' };
  if (daily > INTERNAL_DAILY_COST_MAX_CENTS) return { ok: false, field: 'dailyCost', message: 'Costo giornaliero troppo alto.' };
  try {
    parseThresholdHundredths(input.marginThresholdPercent);
  } catch {
    return { ok: false, field: 'marginThresholdPercent', message: 'La soglia di margine è una percentuale tra 0 e 100, con al più due decimali.' };
  }
  return { ok: true };
}

/** Confronto tra due costi giornalieri (stringhe decimali): per dire «aumento» o «riduzione» nella conferma. */
export function compareDailyCost(next: string, previous: string): -1 | 0 | 1 {
  const a = parseCents(next);
  const b = parseCents(previous);
  return a > b ? 1 : a < b ? -1 : 0;
}
