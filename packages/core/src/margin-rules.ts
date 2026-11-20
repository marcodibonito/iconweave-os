// Regole pure del margine di un'offerta (19/11/2026, baseline sezione 17, UC 01: «CMO qualifica, CTO stima, CFO
// margine»). Il CTO stima le giornate di lavoro per fase (minimo e massimo); il proprietario dichiara il costo
// giornaliero interno e la soglia di margine (migrazione 0031); qui il codice, mai un modello (regola 1), calcola:
//
// - giornate minime e massime = somma delle fasi (a mezze giornate esatte);
// - costo minimo e massimo = giornate × costo giornaliero, in centesimi esatti, arrotondato half-up al centesimo;
// - per ogni versione dell'offerta in euro con righe: totale del lavoro (righe `work`) e totale dei prodotti (righe
//   `product`, migrazione 0032), sugli imponibili di riga dopo lo sconto e mai con l'IVA (migrazione 0035: l'IVA non è
//   un ricavo); il costo del lavoro si confronta con il SOLO totale del lavoro: margine minimo = totale
//   del lavoro − costo massimo, margine massimo = totale del lavoro − costo minimo; percentuali sul totale del lavoro con
//   una cifra decimale half-up (base zero o negativa ⇒ null `NON_POSITIVE_BASE`). I prodotti esistono già: non entrano
//   nel margine del lavoro e si mostrano a parte. Solo prodotti ⇒ `NO_WORK_ITEMS`; almeno una riga senza tipo ⇒
//   `ITEM_KIND_UNKNOWN` (nessun calcolo parziale);
// - una versione senza righe (solo l'importo, come prima della 0029) si confronta, come prima, con il suo totale, ma con
//   l'avvertenza che il tipo delle voci non è noto (`basis: 'version_total'`);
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
 * - `NO_AMOUNT`: la versione non ha un importo (zero), o le sue righe di lavoro sommano zero;
 * - `CURRENCY_UNSUPPORTED`: la versione non è in euro;
 * - `ITEM_KIND_UNKNOWN`: almeno una riga della versione non ha il tipo (prodotto o lavoro): va indicato nel listino o
 *   nella riga;
 * - `NO_WORK_ITEMS`: la versione è solo di prodotti: il margine del lavoro non è calcolabile;
 * - `NON_POSITIVE_BASE`: percentuale su una base zero o negativa.
 *
 * Per una versione con righe di lavoro e una stima senza fasi (zero giornate) il motivo è `ESTIMATE_MISSING`: la stima
 * usata non ha stimato il lavoro di questa versione.
 */
export const MARGIN_REASON_CODES = [
  'COST_NOT_SET',
  'ESTIMATE_MISSING',
  'ESTIMATE_HAS_ERRORS',
  'NO_AMOUNT',
  'CURRENCY_UNSUPPORTED',
  'ITEM_KIND_UNKNOWN',
  'NO_WORK_ITEMS',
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

/** Tipo di una riga d'offerta per il margine: prodotto, lavoro o null (da indicare). */
export type MarginItemKind = 'product' | 'work' | null;

export interface MarginItemInput {
  /** Tipo come si legge (riga, altrimenti voce del listino collegata), null se da indicare. */
  kind: MarginItemKind;
  /** Imponibile di riga dopo lo sconto, senza IVA (stringa decimale con il punto, due decimali). */
  netAmount: string;
}

export interface MarginVersionInput {
  id: string;
  version: number;
  /** Imponibile della versione, senza IVA (stringa decimale con il punto, due decimali). */
  amount: string;
  currency: string;
  /** Righe della versione; vuoto per una versione con l'importo scritto a mano. */
  items: readonly MarginItemInput[];
}

/**
 * Su che cosa si calcola il margine della versione: `work_items` (il totale delle sole righe di lavoro) o
 * `version_total` (versione senza righe: il totale scritto a mano, con l'avvertenza che il tipo delle voci non è noto).
 */
export type MarginBasis = 'work_items' | 'version_total';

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
  /** Base del margine (vedi `MarginBasis`). */
  basis: MarginBasis;
  /** Somma delle righe di lavoro e dei prodotti; null senza righe o con righe senza tipo. */
  workTotal: string | null;
  productTotal: string | null;
  /** Righe senza tipo (da indicare). */
  itemsKindUnknown: number;
}

/** Totali per tipo delle righe di una versione; con righe senza tipo i totali non si danno. */
export function itemTotalsByKind(items: readonly MarginItemInput[]): {
  work: bigint;
  product: bigint;
  workItems: number;
  productItems: number;
  unknown: number;
} {
  let work = 0n;
  let product = 0n;
  let workItems = 0;
  let productItems = 0;
  let unknown = 0;
  for (const item of items) {
    const amount = parseCents(item.netAmount);
    if (item.kind === 'work') {
      work += amount;
      workItems += 1;
    } else if (item.kind === 'product') {
      product += amount;
      productItems += 1;
    } else {
      unknown += 1;
    }
  }
  return { work, product, workItems, productItems, unknown };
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
  const estimatedNoWork = halfDays !== null && halfDays.max === 0n;
  const versions = input.versions.map((version): MarginVersionResult => {
    const base = { id: version.id, version: version.version, total: version.amount, currency: version.currency };
    const empty = { marginMin: null, marginMax: null, marginMinPercent: null, marginMaxPercent: null, belowThreshold: null };
    const hasItems = version.items.length > 0;
    const totals = itemTotalsByKind(version.items);
    const known = hasItems && totals.unknown === 0;
    const parts = {
      basis: (hasItems ? 'work_items' : 'version_total') as MarginBasis,
      workTotal: known ? formatCents(totals.work) : null,
      productTotal: known ? formatCents(totals.product) : null,
      itemsKindUnknown: totals.unknown,
    };
    if (version.currency !== MARGIN_CURRENCY) return { ...base, ...empty, ...parts, reason: 'CURRENCY_UNSUPPORTED' };
    const total = parseCents(version.amount);
    if (total <= 0n) return { ...base, ...empty, ...parts, reason: 'NO_AMOUNT' };
    if (hasItems && totals.unknown > 0) return { ...base, ...empty, ...parts, reason: 'ITEM_KIND_UNKNOWN' };
    if (hasItems && totals.workItems === 0) return { ...base, ...empty, ...parts, reason: 'NO_WORK_ITEMS' };
    const marginBase = hasItems ? totals.work : total;
    if (marginBase <= 0n) return { ...base, ...empty, ...parts, reason: 'NO_AMOUNT' };
    if (firstGlobal !== null || costCents === null || threshold === null) {
      return { ...base, ...empty, ...parts, reason: firstGlobal ?? 'COST_NOT_SET' };
    }
    if (estimatedNoWork) return { ...base, ...empty, ...parts, reason: 'ESTIMATE_MISSING' };
    const marginMin = marginBase - costCents.max;
    const marginMax = marginBase - costCents.min;
    return {
      ...base,
      ...parts,
      marginMin: formatCents(marginMin),
      marginMax: formatCents(marginMax),
      marginMinPercent: marginPercent(marginMin, marginBase),
      marginMaxPercent: marginPercent(marginMax, marginBase),
      belowThreshold: marginBelowThreshold(marginMin, marginBase, threshold),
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
