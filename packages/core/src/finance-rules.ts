// Regole deterministiche del cruscotto dell'amministrazione: funzioni pure, senza database, framework né modelli AI
// (regola 1). Ogni numero è una somma, un conteggio, una media ponderata o una regola con una soglia dichiarata qui.
//
// - Importi in centesimi interi (`bigint`), mai in virgola mobile; fuori sono stringhe con due decimali.
// - Percentuali con una cifra decimale, giorni medi interi: arrotondamento half-up (la metà si allontana dallo zero,
//   `roundHalfUp`), sempre sul valore esatto, mai su valori già arrotondati.
// - Date contabili `AAAA-MM-GG`; «oggi» è il giorno di calendario a Roma (`romeDate`), i calcoli sulle date in UTC.
// - Le soglie dei segnali sono valori PROPOSTI, da confermare dal proprietario: si cambiano solo qui.
// - Il cruscotto legge, non sostituisce la contabilità (C01 aperta): nessuna regola fiscale è data per certa.

import { formatCents, roundHalfUp } from './commission-rules.js';
import { addDays, addMonthsClamped, daysInMonth, PERIOD_MONTHS } from './deadline-rules.js';

type SubscriptionPeriod = 'monthly' | 'quarterly' | 'semiannual' | 'yearly';

// ---------------------------------------------------------------------------------------------------------------
// Costanti dichiarate
// ---------------------------------------------------------------------------------------------------------------

/** L'unica valuta degli aggregati: le altre si contano a parte, senza conversioni. */
export const FINANCE_CURRENCY = 'EUR';

/** Rate pagate minime nel periodo per mostrare un tempo medio di incasso o di pagamento (proposto). */
export const MIN_PAID_INSTALLMENTS_FOR_AVERAGE = 5;

/** Quanti clienti e fornitori si mostrano nelle classifiche. */
export const TOP_COUNTERPARTIES = 5;

/** Finestre cumulative della cassa attesa, in giorni da oggi (oggi compreso, ultimo giorno compreso). */
export const CASH_WINDOWS_DAYS = [30, 60, 90] as const;
export type CashWindowDays = (typeof CASH_WINDOWS_DAYS)[number];

/** Debiti «in scadenza»: entro questi giorni da oggi (oggi compreso). */
export const PAYABLES_DUE_SOON_DAYS = 30;

/** Rinnovi degli abbonamenti in arrivo: entro questi giorni da oggi (oggi compreso). */
export const RENEWAL_WINDOWS_DAYS = [30, 60] as const;
export type RenewalWindowDays = (typeof RENEWAL_WINDOWS_DAYS)[number];

/** Periodo mobile dei tempi medi e delle trattative chiuse: gli ultimi 12 mesi fino a oggi compreso. */
export const TRAILING_MONTHS = 12;

/** Fasce di anzianità dello scaduto, in giorni dopo la scadenza (il giorno della scadenza non è scaduto). */
export const AGING_BUCKETS = [
  { code: 'days_1_30', fromDays: 1, toDays: 30 },
  { code: 'days_31_60', fromDays: 31, toDays: 60 },
  { code: 'days_61_90', fromDays: 61, toDays: 90 },
  { code: 'days_over_90', fromDays: 91, toDays: null },
] as const;
export type AgingBucketCode = (typeof AGING_BUCKETS)[number]['code'];

/**
 * Soglie dei segnali: valori PROPOSTI, da confermare dal proprietario. Le percentuali e i punti sono interi; ogni
 * confronto è stretto («oltre») e si fa sui valori esatti, non su quelli arrotondati mostrati.
 */
export const FINANCE_SIGNAL_THRESHOLDS = {
  /** Scaduto sul totale da incassare: attenzione oltre il 20%, allarme oltre il 40%. */
  OVERDUE_RECEIVABLES_HIGH: { attentionPercent: 20, warningPercent: 40 },
  /**
   * Primo cliente sui ricavi dell'anno: attenzione oltre il 30%, allarme oltre il 50%. Con meno di 3 clienti nell'anno
   * il segnale scatta lo stesso (la dipendenza è reale) ma lo dichiara con la nota `FEW_CLIENTS`.
   */
  CLIENT_CONCENTRATION: { attentionPercent: 30, warningPercent: 50, fewClients: 3 },
  /** Variazione dei costi superiore a quella dei ricavi di oltre 10 punti, sul periodo confrontabile. */
  COSTS_OUTPACING_REVENUE: { attentionPoints: 10 },
  /** Tempo medio di incasso oltre 60 giorni, oppure peggiorato di oltre 15 giorni sui 12 mesi precedenti. */
  SLOW_COLLECTION: { attentionDays: 60, worseningDays: 15 },
  /** Saldo atteso a 30 giorni sotto zero. */
  NEGATIVE_CASH_OUTLOOK: { windowDays: 30 },
  /** Ricavi degli ultimi 3 mesi conclusi inferiori di oltre il 15% agli stessi mesi dell'anno precedente. */
  REVENUE_DECLINE: { declinePercent: 15, months: 3 },
  /** Almeno un abbonamento acquistato attivo che si rinnova entro 30 giorni. */
  PURCHASED_RENEWALS_SOON: { windowDays: 30, minimumCount: 1 },
  /** Debiti scaduti verso fornitori (attenzione) o F24 scaduti non pagati (allarme): basta uno. */
  OVERDUE_PAYABLES: { minimumCount: 1 },
  /** Rate emesse scadute e nessuna rata emessa pagata negli ultimi 12 mesi. */
  PAYMENTS_NOT_RECORDED: { months: 12 },
} as const;

/** Codici dei segnali, nell'ordine usato a parità di gravità. */
export const FINANCE_SIGNAL_CODES = [
  'OVERDUE_RECEIVABLES_HIGH',
  'CLIENT_CONCENTRATION',
  'COSTS_OUTPACING_REVENUE',
  'SLOW_COLLECTION',
  'NEGATIVE_CASH_OUTLOOK',
  'REVENUE_DECLINE',
  'PURCHASED_RENEWALS_SOON',
  'OVERDUE_PAYABLES',
  'PAYMENTS_NOT_RECORDED',
] as const;
export type FinanceSignalCode = (typeof FINANCE_SIGNAL_CODES)[number];

export type FinanceSignalSeverity = 'attention' | 'warning';

/** Perché un valore è `null` o un segnale non è stato valutato. */
export const FINANCE_REASON_CODES = [
  /** Meno dati della soglia minima dichiarata (per esempio meno di 5 rate pagate). */
  'INSUFFICIENT_DATA',
  /** Nessun dato nel periodo. */
  'NO_DATA',
  /** La base del rapporto è zero o negativa: una percentuale non avrebbe senso. */
  'NON_POSITIVE_BASE',
  /** Nessun documento nell'anno precedente: manca il confronto. */
  'NO_PREVIOUS_YEAR',
  /** Le rate risultano non pagate ma nessun pagamento è registrato: i numeri su incassi e pagamenti non sono affidabili. */
  'PAYMENTS_NOT_RECORDED',
  /** Anno scelto successivo a quello in corso: non c'è ancora un periodo da confrontare. */
  'FUTURE_PERIOD',
] as const;
export type FinanceReasonCode = (typeof FINANCE_REASON_CODES)[number];

// ---------------------------------------------------------------------------------------------------------------
// Importi e percentuali
// ---------------------------------------------------------------------------------------------------------------

const DECIMAL = /^(-?)(\d{1,16})(?:\.(\d{1,2}))?$/;

/**
 * Testo decimale di un aggregato del database (`numeric(18,2)::text`, fino a 16 cifre intere e 2 decimali, anche
 * negativo) ⇒ centesimi. Più largo di `parseCents`, che controlla i singoli importi `numeric(14,2)`.
 */
export function parseAmountCents(text: string): bigint {
  const match = DECIMAL.exec(text.trim());
  if (!match) throw new RangeError(`Importo non valido: ${text.slice(0, 40)}`);
  const [, sign, integer = '0', decimals = ''] = match;
  const magnitude = BigInt(integer) * 100n + BigInt(decimals.padEnd(2, '0'));
  return sign === '-' ? -magnitude : magnitude;
}

/** Decimi di punto percentuale di `part / total`, arrotondati half-up. `total` deve essere diverso da zero. */
export function percentTenths(part: bigint, total: bigint): bigint {
  return roundHalfUp(part * 1000n, total);
}

/** Decimi ⇒ testo con una cifra decimale: 123n ⇒ "12.3", -5n ⇒ "-0.5". */
export function formatTenths(tenths: bigint): string {
  const negative = tenths < 0n;
  const magnitude = negative ? -tenths : tenths;
  return `${negative ? '-' : ''}${(magnitude / 10n).toString()}.${(magnitude % 10n).toString()}`;
}

/** Valore calcolato oppure `null` con il motivo. */
export interface RatioResult {
  value: string | null;
  reason: FinanceReasonCode | null;
}

/** Quota percentuale di `part` su `total`, una cifra decimale; `null` se il totale è zero o negativo. */
export function percentShare(part: bigint, total: bigint): RatioResult {
  if (total <= 0n) return { value: null, reason: 'NON_POSITIVE_BASE' };
  return { value: formatTenths(percentTenths(part, total)), reason: null };
}

/** Variazione percentuale da `previous` a `current`; `null` se la base (`previous`) è zero o negativa. */
export function percentChange(current: bigint, previous: bigint): RatioResult {
  if (previous <= 0n) return { value: null, reason: 'NON_POSITIVE_BASE' };
  return { value: formatTenths(percentTenths(current - previous, previous)), reason: null };
}

/** `a/b > c/d` esatto, con denominatori positivi. */
function ratioGreater(a: bigint, b: bigint, c: bigint, d: bigint): boolean {
  return a * d > c * b;
}

// ---------------------------------------------------------------------------------------------------------------
// Date
// ---------------------------------------------------------------------------------------------------------------

function utcDay(date: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) throw new RangeError(`Data non valida: ${date}`);
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / 86_400_000;
}

/** Giorni da `from` a `to` (positivo se `to` è dopo), in UTC: un giorno dura sempre 24 ore, nessun cambio d'ora. */
export function daysBetween(from: string, to: string): number {
  return utcDay(to) - utcDay(from);
}

/** Giorni di ritardo alla data `today`: 0 il giorno della scadenza (non scaduto), 1 il giorno dopo. */
export function daysOverdue(dueDate: string, today: string): number {
  return daysBetween(dueDate, today);
}

/** Fascia di anzianità per i giorni di ritardo; `null` se non è scaduto (0 o meno). */
export function agingBucketOf(days: number): AgingBucketCode | null {
  if (days <= 0) return null;
  for (const bucket of AGING_BUCKETS) {
    if (bucket.toDays === null || days <= bucket.toDays) return bucket.code;
  }
  return null;
}

export interface Period {
  from: string;
  to: string;
}

/** Gli ultimi `months` mesi fino a oggi compreso: dal giorno dopo la stessa data di `months` mesi prima. */
export function trailingPeriod(today: string, months: number = TRAILING_MONTHS): Period {
  return { from: addDays(addMonthsClamped(today, -months), 1), to: today };
}

/** I `months` mesi che precedono il periodo mobile corrente (per il confronto). */
export function previousTrailingPeriod(today: string, months: number = TRAILING_MONTHS): Period {
  return { from: addDays(addMonthsClamped(today, -2 * months), 1), to: addMonthsClamped(today, -months) };
}

/** Finestra da oggi compreso a oggi + `days` compreso. */
export function windowFrom(today: string, days: number): Period {
  return { from: today, to: addDays(today, days) };
}

export const inPeriod = (date: string, period: Period): boolean => date >= period.from && date <= period.to;

export interface YearMonth {
  year: number;
  month: number;
}

/** Gli ultimi `count` mesi conclusi prima del mese di `today`, dal più vecchio. */
export function lastCompletedMonths(today: string, count: number): YearMonth[] {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const result: YearMonth[] = [];
  for (let back = count; back >= 1; back -= 1) {
    const index = year * 12 + (month - 1) - back;
    result.push({ year: Math.floor(index / 12), month: (index % 12) + 1 });
  }
  return result;
}

const pad2 = (value: number) => String(value).padStart(2, '0');

/** Primo e ultimo giorno di un insieme di mesi consecutivi. */
export function monthsPeriod(months: readonly YearMonth[]): Period {
  const first = months[0];
  const last = months[months.length - 1];
  if (!first || !last) throw new RangeError('Nessun mese');
  return {
    from: `${first.year}-${pad2(first.month)}-01`,
    to: `${last.year}-${pad2(last.month)}-${pad2(daysInMonth(last.year, last.month))}`,
  };
}

/**
 * Periodo confrontabile dell'anno scelto: fino al mese corrente compreso se l'anno è quello in corso (parziale), tutto
 * l'anno se è passato; `future` se l'anno non è ancora cominciato (niente da confrontare).
 */
export function comparablePeriod(year: number, today: string): { throughMonth: number; partial: boolean; future: boolean } {
  const todayYear = Number(today.slice(0, 4));
  if (year > todayYear) return { throughMonth: 0, partial: false, future: true };
  if (year < todayYear) return { throughMonth: 12, partial: false, future: false };
  return { throughMonth: Number(today.slice(5, 7)), partial: true, future: false };
}

export type QuarterStatus = 'closed' | 'partial' | 'future';

/** Trimestre (1–4) di un mese (1–12). */
export const quarterOf = (month: number): number => Math.floor((month - 1) / 3) + 1;

export function quarterPeriod(year: number, quarter: number): Period {
  const lastMonth = quarter * 3;
  return {
    from: `${year}-${pad2(lastMonth - 2)}-01`,
    to: `${year}-${pad2(lastMonth)}-${pad2(daysInMonth(year, lastMonth))}`,
  };
}

/** Concluso se oggi è dopo l'ultimo giorno; parziale se oggi vi cade (ultimo giorno compreso); futuro altrimenti. */
export function quarterStatus(year: number, quarter: number, today: string): QuarterStatus {
  const period = quarterPeriod(year, quarter);
  if (today > period.to) return 'closed';
  if (today >= period.from) return 'partial';
  return 'future';
}

// ---------------------------------------------------------------------------------------------------------------
// Crediti e debiti: anzianità e tempi medi
// ---------------------------------------------------------------------------------------------------------------

/** Rate valide non pagate (già raggruppate): scadenza (anche assente), importo con il segno, quante. */
export interface OpenInstallmentInput {
  dueDate: string | null;
  amount: bigint;
  count: number;
}

export interface AgingBucketResult {
  code: AgingBucketCode;
  fromDays: number;
  toDays: number | null;
  amount: bigint;
  count: number;
}

export interface AgingResult {
  /** Da incassare (o da pagare): tutte le rate, scadute e non. */
  open: bigint;
  count: number;
  /** Scadenza prima di oggi. */
  overdue: bigint;
  overdueCount: number;
  /** Scadenza da oggi in avanti, più le rate senza scadenza. */
  notOverdue: bigint;
  /** Rate senza scadenza: contate nel non scaduto, mai nello scaduto. */
  undated: { amount: bigint; count: number };
  buckets: AgingBucketResult[];
}

/** Anzianità dello scaduto alla data `today`. Le rate con il giorno di scadenza uguale a oggi non sono scadute. */
export function ageInstallments(items: readonly OpenInstallmentInput[], today: string): AgingResult {
  const buckets: AgingBucketResult[] = AGING_BUCKETS.map((bucket) => ({ ...bucket, amount: 0n, count: 0 }));
  const result: AgingResult = { open: 0n, count: 0, overdue: 0n, overdueCount: 0, notOverdue: 0n, undated: { amount: 0n, count: 0 }, buckets };
  for (const item of items) {
    result.open += item.amount;
    result.count += item.count;
    const code = item.dueDate === null ? null : agingBucketOf(daysOverdue(item.dueDate, today));
    if (code === null) {
      result.notOverdue += item.amount;
      if (item.dueDate === null) {
        result.undated.amount += item.amount;
        result.undated.count += item.count;
      }
      continue;
    }
    result.overdue += item.amount;
    result.overdueCount += item.count;
    const bucket = buckets.find((candidate) => candidate.code === code);
    if (bucket) {
      bucket.amount += item.amount;
      bucket.count += item.count;
    }
  }
  return result;
}

/** Rate pagate (già raggruppate): data del documento, data di pagamento, importo, quante. */
export interface PaidInstallmentInput {
  issueDate: string;
  paidOn: string;
  amount: bigint;
  count: number;
}

export interface AverageDaysResult {
  /** Giorni interi, arrotondati half-up; `null` con il motivo se i dati non bastano. */
  value: number | null;
  reason: FinanceReasonCode | null;
  count: number;
  /** Somma degli importi (il peso). */
  amount: bigint;
  /** Media esatta = numerator / denominator (centesimi × giorni / centesimi). */
  numerator: bigint;
  denominator: bigint;
}

/**
 * Media dei giorni tra data del documento e data di pagamento, ponderata per importo. Un pagamento anticipato vale
 * giorni negativi, com'è. Con meno di `minimumCount` rate ⇒ `null` (INSUFFICIENT_DATA); con peso nullo ⇒ `null`
 * (INSUFFICIENT_DATA): non si inventa una media.
 */
export function weightedAverageDays(
  items: readonly PaidInstallmentInput[],
  minimumCount: number = MIN_PAID_INSTALLMENTS_FOR_AVERAGE,
): AverageDaysResult {
  let count = 0;
  let numerator = 0n;
  let denominator = 0n;
  for (const item of items) {
    count += item.count;
    numerator += item.amount * BigInt(daysBetween(item.issueDate, item.paidOn));
    denominator += item.amount;
  }
  if (count < minimumCount || denominator <= 0n) {
    return { value: null, reason: 'INSUFFICIENT_DATA', count, amount: denominator, numerator, denominator };
  }
  return { value: Number(roundHalfUp(numerator, denominator)), reason: null, count, amount: denominator, numerator, denominator };
}

/** Differenza esatta tra due medie (attuale − precedente) in giorni interi half-up; `null` se ne manca una. */
export function averageDaysChange(current: AverageDaysResult, previous: AverageDaysResult): number | null {
  if (current.value === null || previous.value === null) return null;
  return Number(
    roundHalfUp(
      current.numerator * previous.denominator - previous.numerator * current.denominator,
      current.denominator * previous.denominator,
    ),
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Classifiche con quote
// ---------------------------------------------------------------------------------------------------------------

export interface RankedShare<T> {
  item: T;
  share: RatioResult;
  /** Quota della somma dei primi fino a questo compreso, dal valore esatto (non dalla somma delle quote arrotondate). */
  cumulativeShare: RatioResult;
}

/**
 * Primi `limit` per importo decrescente (a parità: `tieBreak`), con quota sul totale e quota cumulata. Gli importi
 * zero o negativi non entrano in classifica.
 */
export function rankWithShares<T extends { amount: bigint }>(
  items: readonly T[],
  total: bigint,
  limit: number,
  tieBreak: (a: T, b: T) => number,
): RankedShare<T>[] {
  const sorted = items
    .filter((item) => item.amount > 0n)
    .sort((a, b) => (a.amount === b.amount ? tieBreak(a, b) : a.amount > b.amount ? -1 : 1))
    .slice(0, limit);
  let cumulative = 0n;
  return sorted.map((item) => {
    cumulative += item.amount;
    return { item, share: percentShare(item.amount, total), cumulativeShare: percentShare(cumulative, total) };
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Provvigioni da pagare
// ---------------------------------------------------------------------------------------------------------------

/** Agenti di vendita mostrati per nome nel blocco delle provvigioni; gli altri si contano. */
export const TOP_COMMISSION_AGENTS = 10;

export interface CommissionAgentTotals {
  /** Residuo delle righe liquidabili (`payable` del riepilogo delle provvigioni). */
  payable: bigint;
  /** Residuo delle righe maturate non ancora liquidabili (`pending`). */
  pending: bigint;
  /** Maturato − stornato − pagato di tutte le righe (`residual`). */
  residual: bigint;
}

/**
 * Da pagare e da restituire di un agente, ricavati dai soli totali del riepilogo delle provvigioni (stessa regola,
 * nessun secondo calcolo dalle righe). Da pagare: il liquidabile, se positivo. Da restituire: le parti negative dei tre
 * gruppi di righe (liquidabili, in attesa, già pagate: residuo − in attesa − liquidabile), cioè somme pagate e poi
 * stornate. Le due voci non si compensano tra loro, né con quelle di altri agenti.
 */
export function commissionAgentDebt(totals: CommissionAgentTotals): { toPay: bigint; toRecover: bigint } {
  const negativePart = (value: bigint) => (value < 0n ? -value : 0n);
  const paidRows = totals.residual - totals.pending - totals.payable;
  return {
    toPay: totals.payable > 0n ? totals.payable : 0n,
    toRecover: negativePart(totals.payable) + negativePart(totals.pending) + negativePart(paidRows),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Ricorrente
// ---------------------------------------------------------------------------------------------------------------

/**
 * Importo annuo di un abbonamento: importo del periodo × periodi in un anno (12, 4, 2, 1). Esatto: ogni periodicità
 * ammessa divide l'anno.
 */
export function annualAmount(amount: bigint, period: SubscriptionPeriod): bigint {
  return (amount * 12n) / BigInt(PERIOD_MONTHS[period]);
}

/** Importo mensile da un importo annuo: ÷ 12 arrotondato half-up al centesimo (sul totale, non abbonamento per abbonamento). */
export function monthlyFromAnnual(annual: bigint): bigint {
  return roundHalfUp(annual, 12n);
}

// ---------------------------------------------------------------------------------------------------------------
// Segnali
// ---------------------------------------------------------------------------------------------------------------

/** Elenco dell'API a cui porta un numero, con i parametri che lo ritrovano. */
export type FinanceListTarget =
  | 'invoices'
  | 'invoice_monthly_summary'
  | 'deadlines'
  | 'subscriptions'
  | 'tax_payments'
  | 'commissions'
  | 'opportunities'
  | 'leads';

export interface FinanceLink {
  list: FinanceListTarget;
  query: Record<string, string>;
}

export type FinanceMeasure =
  | { unit: 'percent'; value: string }
  | { unit: 'points'; value: string }
  | { unit: 'amount'; value: string; currency: 'EUR' }
  | { unit: 'days'; value: number }
  | { unit: 'count'; value: number };

/** Quale condizione del segnale è scattata. */
export type FinanceSignalTrigger =
  | 'OVERDUE_SHARE'
  | 'TOP_CLIENT_SHARE'
  | 'GROWTH_GAP'
  | 'AVERAGE_DAYS'
  | 'WORSENING_DAYS'
  | 'NEGATIVE_BALANCE'
  | 'REVENUE_CHANGE'
  | 'RENEWALS_COUNT'
  | 'TAX_PAYMENTS_OVERDUE'
  | 'SUPPLIER_OVERDUE'
  | 'NO_PAID_INSTALLMENTS';

export interface FinanceSignal {
  code: FinanceSignalCode;
  severity: FinanceSignalSeverity;
  trigger: FinanceSignalTrigger;
  /** Il valore misurato e la soglia superata, nella stessa unità. */
  measured: FinanceMeasure;
  threshold: FinanceMeasure;
  /** Periodo su cui è misurato; `null` se è una fotografia a oggi. */
  period: Period | null;
  /** `FEW_CLIENTS`: meno di 3 clienti nell'anno, la quota è alta anche per questo. */
  note: 'FEW_CLIENTS' | null;
  message: string;
  links: FinanceLink[];
}

export interface FinanceNotEvaluated {
  code: FinanceSignalCode;
  reason: FinanceReasonCode;
  message: string;
}

/** I fatti che servono ai segnali, già calcolati dai blocchi (euro). */
export interface FinanceSignalInput {
  today: string;
  receivables: {
    open: bigint;
    count: number;
    overdue: bigint;
    /** Rate emesse scadute in tutte le valute (controllo della qualità dei dati). */
    overdueCountAllCurrencies: number;
    /** Rate emesse pagate negli ultimi 12 mesi in tutte le valute. */
    paidRecentCountAllCurrencies: number;
  };
  /** I pagamenti delle ricevute risultano registrati? (stessa regola delle emesse) */
  payablesReliable: boolean;
  collection: { current: AverageDaysResult; previous: AverageDaysResult; period: Period };
  concentration: { period: Period; total: bigint; clients: number; top: { clientId: string; amount: bigint } | null };
  growth: {
    future: boolean;
    period: Period;
    previousPeriod: Period;
    /** Documenti (tutte le valute) nell'anno precedente. */
    previousDocuments: number;
    revenue: { current: bigint; previous: bigint };
    costs: { current: bigint; previous: bigint };
    year: number;
  };
  cash30: { balance: bigint; period: Period };
  revenueDecline: { current: bigint; previous: bigint; period: Period; previousPeriod: Period };
  purchasedRenewals: { count: number; amount: bigint; period: Period };
  payables: { supplierOverdue: bigint; supplierOverdueCount: number; taxOverdueCount: number; taxOverdueAmount: bigint };
}

export interface FinanceSignalEvaluation {
  /** Segnali scattati: prima gli allarmi, poi le attenzioni, a parità nell'ordine di `FINANCE_SIGNAL_CODES`. */
  signals: FinanceSignal[];
  /** Regole non valutate perché i dati non bastano, con il motivo. */
  notEvaluated: FinanceNotEvaluated[];
  /** Regole valutate (scattate o no). */
  evaluated: FinanceSignalCode[];
}

const T = FINANCE_SIGNAL_THRESHOLDS;
const eur = (cents: bigint): FinanceMeasure => ({ unit: 'amount', value: formatCents(cents), currency: 'EUR' });
const pct = (value: number | string): FinanceMeasure => ({ unit: 'percent', value: typeof value === 'number' ? `${value}.0` : value });

const REASON_TEXT: Record<FinanceReasonCode, string> = {
  INSUFFICIENT_DATA: 'dati insufficienti',
  NO_DATA: 'nessun dato',
  NON_POSITIVE_BASE: 'la base del confronto è zero o negativa',
  NO_PREVIOUS_YEAR: "nessun documento nell'anno precedente",
  PAYMENTS_NOT_RECORDED: 'nessun pagamento registrato: i dati non sono affidabili',
  FUTURE_PERIOD: "l'anno scelto non è ancora cominciato",
};

/**
 * Pagamenti non registrati: ci sono rate scadute ma nessuna rata dello stesso verso risulta pagata negli ultimi 12
 * mesi. Con questa condizione crediti (o debiti) e tempi medi non sono affidabili.
 */
export function paymentsNotRecorded(overdueCount: number, paidRecentCount: number): boolean {
  return overdueCount > 0 && paidRecentCount === 0;
}

/** Valuta le regole dei segnali. Un segnale non scatta mai su dati insufficienti: finisce in `notEvaluated`. */
export function evaluateFinanceSignals(input: FinanceSignalInput): FinanceSignalEvaluation {
  const signals: FinanceSignal[] = [];
  const notEvaluated: FinanceNotEvaluated[] = [];
  const evaluated: FinanceSignalCode[] = [];
  const skip = (code: FinanceSignalCode, reason: FinanceReasonCode, what: string) =>
    notEvaluated.push({ code, reason, message: `${what}: non valutato, ${REASON_TEXT[reason]}.` });

  const { receivables } = input;
  const notRecorded = paymentsNotRecorded(receivables.overdueCountAllCurrencies, receivables.paidRecentCountAllCurrencies);

  // Scaduto alto
  if (notRecorded) skip('OVERDUE_RECEIVABLES_HIGH', 'PAYMENTS_NOT_RECORDED', 'Scaduto da incassare');
  else if (receivables.count === 0) skip('OVERDUE_RECEIVABLES_HIGH', 'NO_DATA', 'Scaduto da incassare');
  else if (receivables.open <= 0n) skip('OVERDUE_RECEIVABLES_HIGH', 'NON_POSITIVE_BASE', 'Scaduto da incassare');
  else {
    evaluated.push('OVERDUE_RECEIVABLES_HIGH');
    const { attentionPercent, warningPercent } = T.OVERDUE_RECEIVABLES_HIGH;
    const over = (limit: number) => ratioGreater(receivables.overdue, receivables.open, BigInt(limit), 100n);
    if (over(attentionPercent)) {
      const warning = over(warningPercent);
      const share = formatTenths(percentTenths(receivables.overdue, receivables.open));
      signals.push({
        code: 'OVERDUE_RECEIVABLES_HIGH',
        severity: warning ? 'warning' : 'attention',
        trigger: 'OVERDUE_SHARE',
        measured: pct(share),
        threshold: pct(warning ? warningPercent : attentionPercent),
        period: null,
        note: null,
        message: `Lo scaduto è il ${share}% del da incassare (soglia ${warning ? warningPercent : attentionPercent}%).`,
        links: [
          { list: 'deadlines', query: { view: 'overdue', kind: 'invoice_collection' } },
          { list: 'invoices', query: { direction: 'issued', paymentStatus: 'unpaid' } },
        ],
      });
    }
  }

  // Dipendenza da un cliente
  const { concentration } = input;
  if (concentration.clients === 0 || concentration.top === null) {
    skip('CLIENT_CONCENTRATION', concentration.clients === 0 ? 'NO_DATA' : 'NON_POSITIVE_BASE', 'Dipendenza da un cliente');
  } else if (concentration.total <= 0n) skip('CLIENT_CONCENTRATION', 'NON_POSITIVE_BASE', 'Dipendenza da un cliente');
  else {
    evaluated.push('CLIENT_CONCENTRATION');
    const { attentionPercent, warningPercent, fewClients } = T.CLIENT_CONCENTRATION;
    const top = concentration.top;
    const over = (limit: number) => ratioGreater(top.amount, concentration.total, BigInt(limit), 100n);
    if (over(attentionPercent)) {
      const warning = over(warningPercent);
      const share = formatTenths(percentTenths(top.amount, concentration.total));
      const few = concentration.clients < fewClients;
      signals.push({
        code: 'CLIENT_CONCENTRATION',
        severity: warning ? 'warning' : 'attention',
        trigger: 'TOP_CLIENT_SHARE',
        measured: pct(share),
        threshold: pct(warning ? warningPercent : attentionPercent),
        period: concentration.period,
        note: few ? 'FEW_CLIENTS' : null,
        message:
          `Il primo cliente vale il ${share}% dei ricavi (soglia ${warning ? warningPercent : attentionPercent}%)` +
          (few ? `; i clienti dell'anno sono solo ${concentration.clients}.` : '.'),
        links: [
          {
            list: 'invoices',
            query: { direction: 'issued', clientId: top.clientId, from: concentration.period.from, to: concentration.period.to },
          },
        ],
      });
    }
  }

  // Costi che crescono più dei ricavi
  const { growth } = input;
  if (growth.future) skip('COSTS_OUTPACING_REVENUE', 'FUTURE_PERIOD', 'Costi e ricavi');
  else if (growth.previousDocuments === 0) skip('COSTS_OUTPACING_REVENUE', 'NO_PREVIOUS_YEAR', 'Costi e ricavi');
  else if (growth.revenue.previous <= 0n || growth.costs.previous <= 0n) skip('COSTS_OUTPACING_REVENUE', 'NON_POSITIVE_BASE', 'Costi e ricavi');
  else {
    evaluated.push('COSTS_OUTPACING_REVENUE');
    // (Cc − Cp)/Cp − (Rc − Rp)/Rp, in frazione esatta con denominatore Cp·Rp
    const rp = growth.revenue.previous;
    const cp = growth.costs.previous;
    const gapNumerator = (growth.costs.current - cp) * rp - (growth.revenue.current - rp) * cp;
    const gapDenominator = cp * rp;
    const limit = T.COSTS_OUTPACING_REVENUE.attentionPoints;
    if (ratioGreater(gapNumerator, gapDenominator, BigInt(limit), 100n)) {
      const points = formatTenths(percentTenths(gapNumerator, gapDenominator));
      signals.push({
        code: 'COSTS_OUTPACING_REVENUE',
        severity: 'attention',
        trigger: 'GROWTH_GAP',
        measured: { unit: 'points', value: points },
        threshold: { unit: 'points', value: `${limit}.0` },
        period: growth.period,
        note: null,
        message: `I costi crescono di ${points} punti percentuali più dei ricavi rispetto allo stesso periodo dell'anno precedente (soglia ${limit} punti).`,
        links: [
          { list: 'invoice_monthly_summary', query: { direction: 'issued', year: String(growth.year) } },
          { list: 'invoice_monthly_summary', query: { direction: 'received', year: String(growth.year) } },
        ],
      });
    }
  }

  // Incassi lenti
  const { collection } = input;
  if (notRecorded) skip('SLOW_COLLECTION', 'PAYMENTS_NOT_RECORDED', 'Tempo medio di incasso');
  else if (collection.current.value === null) skip('SLOW_COLLECTION', collection.current.reason ?? 'INSUFFICIENT_DATA', 'Tempo medio di incasso');
  else {
    evaluated.push('SLOW_COLLECTION');
    const { attentionDays, worseningDays } = T.SLOW_COLLECTION;
    const current = collection.current;
    const previous = collection.previous;
    const link: FinanceLink = { list: 'invoices', query: { direction: 'issued', paymentStatus: 'paid' } };
    if (ratioGreater(current.numerator, current.denominator, BigInt(attentionDays), 1n)) {
      signals.push({
        code: 'SLOW_COLLECTION',
        severity: 'attention',
        trigger: 'AVERAGE_DAYS',
        measured: { unit: 'days', value: current.value ?? 0 },
        threshold: { unit: 'days', value: attentionDays },
        period: collection.period,
        note: null,
        message: `Si incassa in media in ${current.value} giorni dalla data del documento (soglia ${attentionDays} giorni).`,
        links: [link],
      });
    } else if (
      previous.value !== null &&
      ratioGreater(
        current.numerator * previous.denominator - previous.numerator * current.denominator,
        current.denominator * previous.denominator,
        BigInt(worseningDays),
        1n,
      )
    ) {
      const change = averageDaysChange(current, previous) ?? 0;
      signals.push({
        code: 'SLOW_COLLECTION',
        severity: 'attention',
        trigger: 'WORSENING_DAYS',
        measured: { unit: 'days', value: change },
        threshold: { unit: 'days', value: worseningDays },
        period: collection.period,
        note: null,
        message: `Il tempo medio di incasso è peggiorato di ${change} giorni rispetto ai 12 mesi precedenti (soglia ${worseningDays} giorni).`,
        links: [link],
      });
    }
  }

  // Cassa attesa negativa
  evaluated.push('NEGATIVE_CASH_OUTLOOK');
  if (input.cash30.balance < 0n) {
    signals.push({
      code: 'NEGATIVE_CASH_OUTLOOK',
      severity: 'warning',
      trigger: 'NEGATIVE_BALANCE',
      measured: eur(input.cash30.balance),
      threshold: eur(0n),
      period: input.cash30.period,
      note: null,
      message: `Nei prossimi ${T.NEGATIVE_CASH_OUTLOOK.windowDays} giorni le uscite attese superano le entrate attese di ${formatCents(-input.cash30.balance)} €.`,
      links: [{ list: 'deadlines', query: { view: 'upcoming', from: input.cash30.period.from, to: input.cash30.period.to } }],
    });
  }

  // Ricavi in calo
  const decline = input.revenueDecline;
  if (decline.previous <= 0n) skip('REVENUE_DECLINE', 'NON_POSITIVE_BASE', 'Ricavi degli ultimi mesi');
  else {
    evaluated.push('REVENUE_DECLINE');
    const limit = T.REVENUE_DECLINE.declinePercent;
    // (Rp − Rc)/Rp > limite/100
    if (ratioGreater(decline.previous - decline.current, decline.previous, BigInt(limit), 100n)) {
      const change = formatTenths(percentTenths(decline.current - decline.previous, decline.previous));
      signals.push({
        code: 'REVENUE_DECLINE',
        severity: 'attention',
        trigger: 'REVENUE_CHANGE',
        measured: pct(change),
        threshold: pct(`-${limit}.0`),
        period: decline.period,
        note: null,
        message: `I ricavi degli ultimi ${T.REVENUE_DECLINE.months} mesi conclusi sono cambiati del ${change}% rispetto agli stessi mesi dell'anno precedente (soglia −${limit}%).`,
        links: [
          { list: 'invoices', query: { direction: 'issued', from: decline.period.from, to: decline.period.to } },
          { list: 'invoices', query: { direction: 'issued', from: decline.previousPeriod.from, to: decline.previousPeriod.to } },
        ],
      });
    }
  }

  // Rinnovi di abbonamenti acquistati in arrivo
  evaluated.push('PURCHASED_RENEWALS_SOON');
  const renewals = input.purchasedRenewals;
  if (renewals.count >= T.PURCHASED_RENEWALS_SOON.minimumCount) {
    signals.push({
      code: 'PURCHASED_RENEWALS_SOON',
      severity: 'attention',
      trigger: 'RENEWALS_COUNT',
      measured: { unit: 'count', value: renewals.count },
      threshold: { unit: 'count', value: T.PURCHASED_RENEWALS_SOON.minimumCount },
      period: renewals.period,
      note: null,
      message: `${renewals.count === 1 ? 'Un abbonamento acquistato si rinnova' : `${renewals.count} abbonamenti acquistati si rinnovano`} entro ${T.PURCHASED_RENEWALS_SOON.windowDays} giorni: occasione per rivedere il costo.`,
      links: [
        { list: 'subscriptions', query: { direction: 'purchased', status: 'active' } },
        { list: 'deadlines', query: { view: 'open', kind: 'subscription_renewal', from: renewals.period.from, to: renewals.period.to } },
      ],
    });
  }

  // Debiti scaduti: gli F24 scaduti prevalgono (allarme), poi i fornitori (attenzione)
  const { payables } = input;
  if (payables.taxOverdueCount >= T.OVERDUE_PAYABLES.minimumCount) {
    evaluated.push('OVERDUE_PAYABLES');
    signals.push({
      code: 'OVERDUE_PAYABLES',
      severity: 'warning',
      trigger: 'TAX_PAYMENTS_OVERDUE',
      measured: { unit: 'count', value: payables.taxOverdueCount },
      threshold: { unit: 'count', value: T.OVERDUE_PAYABLES.minimumCount },
      period: null,
      note: null,
      message: `${payables.taxOverdueCount === 1 ? 'Un F24 è scaduto' : `${payables.taxOverdueCount} F24 sono scaduti`} e non risulta pagato (${formatCents(payables.taxOverdueAmount)} € con importo).`,
      links: [
        { list: 'deadlines', query: { view: 'overdue', kind: 'f24' } },
        { list: 'tax_payments', query: { status: 'to_pay' } },
      ],
    });
  } else if (!input.payablesReliable) skip('OVERDUE_PAYABLES', 'PAYMENTS_NOT_RECORDED', 'Debiti scaduti verso fornitori');
  else {
    evaluated.push('OVERDUE_PAYABLES');
    if (payables.supplierOverdue > 0n) {
      signals.push({
        code: 'OVERDUE_PAYABLES',
        severity: 'attention',
        trigger: 'SUPPLIER_OVERDUE',
        measured: eur(payables.supplierOverdue),
        threshold: eur(0n),
        period: null,
        note: null,
        message: `Debiti scaduti verso fornitori: ${formatCents(payables.supplierOverdue)} € su ${payables.supplierOverdueCount} rate.`,
        links: [{ list: 'deadlines', query: { view: 'overdue', kind: 'supplier_payment' } }],
      });
    }
  }

  // Incassi non registrati
  evaluated.push('PAYMENTS_NOT_RECORDED');
  if (notRecorded) {
    signals.push({
      code: 'PAYMENTS_NOT_RECORDED',
      severity: 'attention',
      trigger: 'NO_PAID_INSTALLMENTS',
      measured: { unit: 'count', value: receivables.overdueCountAllCurrencies },
      threshold: { unit: 'count', value: 0 },
      period: trailingPeriod(input.today, T.PAYMENTS_NOT_RECORDED.months),
      note: null,
      message: `${receivables.overdueCountAllCurrencies} rate emesse risultano scadute, ma nessuna rata emessa risulta pagata negli ultimi ${T.PAYMENTS_NOT_RECORDED.months} mesi: probabilmente gli incassi non sono registrati in Fatture in Cloud, e crediti e tempi di incasso non sono affidabili.`,
      links: [
        { list: 'deadlines', query: { view: 'overdue', kind: 'invoice_collection' } },
        { list: 'invoices', query: { direction: 'issued', paymentStatus: 'paid' } },
      ],
    });
  }

  const order = (code: FinanceSignalCode) => FINANCE_SIGNAL_CODES.indexOf(code);
  signals.sort((a, b) =>
    a.severity === b.severity ? order(a.code) - order(b.code) : a.severity === 'warning' ? -1 : 1,
  );
  notEvaluated.sort((a, b) => order(a.code) - order(b.code));
  evaluated.sort((a, b) => order(a) - order(b));
  return { signals, notEvaluated, evaluated };
}
