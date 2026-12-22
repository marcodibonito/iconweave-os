import { CACHE_PRICE_MULTIPLIERS, isModelRoute, type ModelUsage, parsePricePerMTok } from './model-rules.js';
import { addDays, romeDate } from './deadline-rules.js';
import { romeInstant } from './notification-rules.js';

// Regole pure del tetto di spesa delle chiamate ai modelli (scheda D06, opzione B: «API dei modelli per gli agenti»).
// Nessun framework, database, rete o LLM (regola 1): il tetto lo decide il proprietario, il codice stima per eccesso il
// costo massimo di una chiamata, lo converte in euro con il cambio dichiarato nella versione del tetto, e decide se la
// prenotazione ci sta nel tetto per chiamata, del mese e del giorno (Europe/Rome). Nessuna chiamata parte senza un tetto.
// Tutti gli importi in euro sono interi esatti in decimillesimi di euro (quattro decimali, come `numeric(14,4)`):
// nessun numero in virgola mobile.

// ---------------------------------------------------------------------------------------------------------------
// Importi in euro
// ---------------------------------------------------------------------------------------------------------------

/** Decimillesimi per euro: gli importi in euro sono interi esatti con quattro decimali. */
export const EUR_SCALE = 10_000n;
/** Un centesimo in decimillesimi: le prenotazioni si arrotondano per eccesso al centesimo. */
export const EUR_CENT = 100n;

/** Tetto (mensile, giornaliero, per chiamata): euro con al più due decimali, fino a un milione. */
export const BUDGET_LIMIT_PATTERN = /^\d{1,7}(?:\.\d{1,2})?$/;
export const BUDGET_LIMIT_MAX_EUR = 1_000_000n;
/** Cambio USD→EUR dichiarato: euro per un dollaro, al più tre cifre intere e sei decimali, maggiore di zero. */
export const USD_EUR_RATE_PATTERN = /^\d{1,3}(?:\.\d{1,6})?$/;
/** Decimali del cambio (milionesimi). */
export const RATE_SCALE = 1_000_000n;

export class BudgetRuleError extends Error {
  constructor(
    readonly code: 'AMOUNT_INVALID' | 'RATE_INVALID',
    message: string,
  ) {
    super(message);
    this.name = 'BudgetRuleError';
  }
}

/** Testo decimale non negativo (al più quattro decimali) ⇒ decimillesimi di euro. */
export function parseEurAmount(text: string): bigint {
  const match = /^(\d{1,12})(?:\.(\d{1,4}))?$/.exec(text.trim());
  if (!match) throw new BudgetRuleError('AMOUNT_INVALID', `Importo non valido: ${text.trim().slice(0, 20)}`);
  return BigInt(match[1] ?? '0') * EUR_SCALE + BigInt((match[2] ?? '').padEnd(4, '0'));
}

/** Decimillesimi ⇒ testo con quattro decimali (`12.3400`). Ammette i negativi (residui oltre il tetto). */
export function formatEurAmount(units: bigint): string {
  const negative = units < 0n;
  const text = (negative ? -units : units).toString().padStart(5, '0');
  return `${negative ? '-' : ''}${text.slice(0, -4)}.${text.slice(-4)}`;
}

/** Decimillesimi ⇒ testo con due decimali; l'importo deve essere un numero intero di centesimi. */
export function formatEurCents(units: bigint): string {
  if (units % EUR_CENT !== 0n) throw new BudgetRuleError('AMOUNT_INVALID', 'Importo non intero in centesimi');
  const text = formatEurAmount(units);
  return text.slice(0, -2);
}

/** Cambio dichiarato ⇒ milionesimi di euro per un dollaro. Zero o forma sbagliata ⇒ errore. */
export function parseUsdEurRate(text: string): bigint {
  const match = /^(\d{1,3})(?:\.(\d{1,6}))?$/.exec(text.trim());
  if (!match) throw new BudgetRuleError('RATE_INVALID', 'Cambio non valido');
  const value = BigInt(match[1] ?? '0') * RATE_SCALE + BigInt((match[2] ?? '').padEnd(6, '0'));
  if (value <= 0n) throw new BudgetRuleError('RATE_INVALID', 'Il cambio deve essere maggiore di zero');
  return value;
}

/** Divisione intera per eccesso (numeratore non negativo, denominatore positivo). */
const ceilDiv = (num: bigint, den: bigint): bigint => (num + den - 1n) / den;

// ---------------------------------------------------------------------------------------------------------------
// Tetto: valori, soglie, controlli
// ---------------------------------------------------------------------------------------------------------------

/** Al 100% del mese (o del giorno) le nuove chiamate a pagamento si bloccano. */
export const BUDGET_BLOCK_PERCENT = 100;
/** Soglie di allarme proposte da D06 (50% e 80%); il 100% è il blocco. */
export const DEFAULT_BUDGET_ALERT_THRESHOLDS: readonly number[] = Object.freeze([50, 80]);
/** Al più quattro soglie di allarme, interi da 1 a 99 in ordine crescente senza ripetizioni. */
export const BUDGET_MAX_ALERT_THRESHOLDS = 4;

/**
 * Valori proposti dalla scheda D06 (opzione B, voce «API dei modelli per gli agenti»): **proposti, non approvati**.
 * Il cambio non ha un valore proposto: lo dichiara il proprietario.
 */
export const PROPOSED_MODEL_BUDGET = Object.freeze({
  monthlyLimitEur: '120.00',
  dailyLimitEur: '8.00',
  perCallLimitEur: '2.00',
  alertThresholds: DEFAULT_BUDGET_ALERT_THRESHOLDS,
});

/** Tetto in vigore, come lo vede la decisione: importi in decimillesimi, cambio in milionesimi. */
export interface BudgetLimits {
  versionId: string;
  version: number;
  monthlyEur: bigint;
  dailyEur: bigint;
  perCallEur: bigint;
  /** Milionesimi di euro per un dollaro. */
  usdEurRate: bigint;
  alertThresholds: readonly number[];
}

export interface BudgetLimitsInput {
  monthlyLimitEur: string;
  dailyLimitEur: string;
  perCallLimitEur: string;
  usdEurRate: string;
  alertThresholds: readonly number[];
}

export type BudgetLimitsIssue = { ok: false; field: keyof BudgetLimitsInput; message: string };

/** Soglie ammesse: interi da 1 a 99, crescenti, senza ripetizioni, al più quattro. Lo stesso controllo è nel database. */
export function alertThresholdsValid(thresholds: readonly number[]): boolean {
  if (thresholds.length > BUDGET_MAX_ALERT_THRESHOLDS) return false;
  return thresholds.every(
    (value, index) => Number.isInteger(value) && value >= 1 && value <= 99 && (index === 0 || value > (thresholds[index - 1] as number)),
  );
}

/**
 * Controllo dei valori di una versione del tetto (gli stessi vincoli sono nel database): tre tetti in euro con al più due
 * decimali, maggiori di zero e fino a un milione; giornaliero ≤ mensile; per chiamata ≤ giornaliero; cambio > 0;
 * soglie valide. Il primo problema trovato, nell'ordine dei campi.
 */
export function checkBudgetLimits(input: BudgetLimitsInput): { ok: true } | BudgetLimitsIssue {
  const limit = (field: 'monthlyLimitEur' | 'dailyLimitEur' | 'perCallLimitEur'): bigint | BudgetLimitsIssue => {
    const text = input[field].trim();
    if (!BUDGET_LIMIT_PATTERN.test(text)) return { ok: false, field, message: 'Importo in euro con al più due decimali, per esempio 120.00.' };
    const units = parseEurAmount(text);
    if (units <= 0n) return { ok: false, field, message: 'Il tetto deve essere maggiore di zero.' };
    if (units > BUDGET_LIMIT_MAX_EUR * EUR_SCALE) return { ok: false, field, message: 'Al più un milione di euro.' };
    return units;
  };
  const monthly = limit('monthlyLimitEur');
  if (typeof monthly !== 'bigint') return monthly;
  const daily = limit('dailyLimitEur');
  if (typeof daily !== 'bigint') return daily;
  if (daily > monthly) return { ok: false, field: 'dailyLimitEur', message: 'Il tetto del giorno non può superare quello del mese.' };
  const perCall = limit('perCallLimitEur');
  if (typeof perCall !== 'bigint') return perCall;
  if (perCall > daily) return { ok: false, field: 'perCallLimitEur', message: 'Il tetto per chiamata non può superare quello del giorno.' };
  if (!USD_EUR_RATE_PATTERN.test(input.usdEurRate.trim())) {
    return { ok: false, field: 'usdEurRate', message: 'Cambio in euro per un dollaro, per esempio 0.92 (al più sei decimali).' };
  }
  if (/^[0.]+$/.test(input.usdEurRate.trim())) return { ok: false, field: 'usdEurRate', message: 'Il cambio deve essere maggiore di zero.' };
  if (!alertThresholdsValid(input.alertThresholds)) {
    return { ok: false, field: 'alertThresholds', message: 'Soglie da 1 a 99, crescenti e senza ripetizioni, al più quattro.' };
  }
  return { ok: true };
}

/** Valori controllati ⇒ tetto per la decisione. Chiamare solo dopo `checkBudgetLimits`. */
export function budgetLimitsOf(input: BudgetLimitsInput & { versionId: string; version: number }): BudgetLimits {
  return {
    versionId: input.versionId,
    version: input.version,
    monthlyEur: parseEurAmount(input.monthlyLimitEur),
    dailyEur: parseEurAmount(input.dailyLimitEur),
    perCallEur: parseEurAmount(input.perCallLimitEur),
    usdEurRate: parseUsdEurRate(input.usdEurRate),
    alertThresholds: [...input.alertThresholds],
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Costo massimo di una chiamata (stima per eccesso)
// ---------------------------------------------------------------------------------------------------------------

/**
 * Token d'ingresso in più rispetto ai byte del testo: i token che il fornitore aggiunge per conto suo (struttura dei
 * messaggi, istruzioni di sistema per la risposta strutturata, delimitatori). Valori prudenti, larghi rispetto a quelli
 * documentati (decine di token per messaggio, qualche centinaio per la risposta strutturata).
 */
export const INPUT_TOKEN_OVERHEAD = 2048;
export const INPUT_TOKEN_OVERHEAD_PER_MESSAGE = 64;

/**
 * Tetto dei token d'ingresso dai byte UTF-8 del testo inviato (istruzioni, messaggi e schema della risposta in JSON).
 * Scelta documentata: i tokenizer dei modelli (BPE a livello di byte) producono al più un token per byte di testo,
 * perché ogni token copre almeno un byte; quindi i byte sono sempre almeno i token veri del testo. A questi si
 * aggiungono i token che il fornitore inserisce da sé (`INPUT_TOKEN_OVERHEAD` più `INPUT_TOKEN_OVERHEAD_PER_MESSAGE` per
 * messaggio).
 */
export function maxInputTokens(input: { inputBytes: number; messageCount: number }): number {
  if (!Number.isSafeInteger(input.inputBytes) || input.inputBytes < 0) throw new BudgetRuleError('AMOUNT_INVALID', 'Byte non validi');
  if (!Number.isSafeInteger(input.messageCount) || input.messageCount < 0) throw new BudgetRuleError('AMOUNT_INVALID', 'Messaggi non validi');
  return input.inputBytes + INPUT_TOKEN_OVERHEAD + INPUT_TOKEN_OVERHEAD_PER_MESSAGE * input.messageCount;
}

/**
 * Strade che non mandano il tetto dei token d'uscita (ChatGPT con l'abbonamento: `max_output_tokens` non è ammesso, il
 * tetto lo decide il piano). Con un prezzo d'uscita maggiore di zero il costo massimo non è calcolabile: negata.
 */
export const ROUTES_WITHOUT_OUTPUT_CAP: readonly string[] = ['openai_chatgpt'];

/** Codici con cui la porta dei modelli nega una chiamata per il tetto di spesa. */
export const BUDGET_DENY_CODES = [
  'BUDGET_NOT_SET',
  'BUDGET_CURRENCY_UNSUPPORTED',
  'BUDGET_COST_UNBOUNDED',
  'BUDGET_CALL_EXCEEDED',
  'BUDGET_MONTH_EXCEEDED',
  'BUDGET_DAY_EXCEEDED',
  // tetto mensile dell'agente (puntata 86): controllato dopo i tetti generali, mai al loro posto
  'BUDGET_AGENT_MONTH_EXCEEDED',
] as const;
export type BudgetDenyCode = (typeof BUDGET_DENY_CODES)[number];

export function isBudgetDenyCode(value: unknown): value is BudgetDenyCode {
  return typeof value === 'string' && (BUDGET_DENY_CODES as readonly string[]).includes(value);
}

export interface PricedEntry {
  route: string;
  inputPricePerMTok: string;
  outputPricePerMTok: string;
  priceCurrency: string;
}

export interface MaxCostRequest {
  /** Byte UTF-8 di istruzioni, messaggi e schema della risposta. */
  inputBytes: number;
  messageCount: number;
  /** Token d'uscita massimi chiesti (`maxTokens`). */
  maxOutputTokens: number;
}

/** Frazione esatta di un importo nella valuta della voce. */
interface Fraction {
  num: bigint;
  den: bigint;
}

/** Moltiplicatori della cache della strada; una strada sconosciuta usa i più prudenti (lettura 1×, scrittura 1,25×). */
function cacheOf(route: string) {
  return isModelRoute(route) ? CACHE_PRICE_MULTIPLIERS[route] : { read: [1n, 1n] as const, write: [5n, 4n] as const };
}

/**
 * Moltiplicatore massimo su un token d'ingresso: un token può essere fatturato come ingresso (1×), lettura o scrittura
 * della cache. Si prende il più alto (per Anthropic e OpenAI la scrittura, 1,25×): la stima non scende mai sotto il vero.
 */
function maxInputMultiplier(route: string): readonly [bigint, bigint] {
  const { read, write } = cacheOf(route);
  let best: readonly [bigint, bigint] = [1n, 1n];
  for (const candidate of [read, write]) {
    if (candidate[0] * best[1] > best[0] * candidate[1]) best = candidate;
  }
  return best;
}

/** Valuta della voce ⇒ euro: EUR tale e quale, USD con il cambio dichiarato; altre valute: null (non convertibile). */
function toEur(amount: Fraction, currency: string, usdEurRate: bigint): Fraction | null {
  if (currency === 'EUR') return amount;
  if (currency === 'USD') return { num: amount.num * usdEurRate, den: amount.den * RATE_SCALE };
  return null;
}

export type MaxCostResult =
  | {
      ok: true;
      /** Prenotazione in decimillesimi di euro, arrotondata per eccesso al centesimo. */
      reservationEur: bigint;
      /** Token d'ingresso e d'uscita usati per la stima. */
      inputTokens: number;
      outputTokens: number;
    }
  | { ok: false; code: Extract<BudgetDenyCode, 'BUDGET_CURRENCY_UNSUPPORTED' | 'BUDGET_COST_UNBOUNDED'> };

/**
 * Costo massimo possibile di una chiamata, in euro, arrotondato per eccesso al centesimo: token d'ingresso dal tetto dei
 * byte (`maxInputTokens`) al prezzo d'ingresso per il moltiplicatore più alto della cache, più i token d'uscita chiesti
 * al prezzo d'uscita. Valuta senza cambio ⇒ `BUDGET_CURRENCY_UNSUPPORTED`; strada senza tetto d'uscita con un prezzo
 * d'uscita ⇒ `BUDGET_COST_UNBOUNDED`. Prezzi a zero (piano ChatGPT, LM Studio) ⇒ prenotazione zero.
 */
export function maxCallCostEur(entry: PricedEntry, request: MaxCostRequest, usdEurRate: bigint): MaxCostResult {
  if (!Number.isSafeInteger(request.maxOutputTokens) || request.maxOutputTokens < 0) {
    throw new BudgetRuleError('AMOUNT_INVALID', 'Token d’uscita non validi');
  }
  const inputPrice = parsePricePerMTok(entry.inputPricePerMTok);
  const outputPrice = parsePricePerMTok(entry.outputPricePerMTok);
  const inputTokens = maxInputTokens(request);
  if (ROUTES_WITHOUT_OUTPUT_CAP.includes(entry.route) && outputPrice > 0n) return { ok: false, code: 'BUDGET_COST_UNBOUNDED' };
  const [mNum, mDen] = maxInputMultiplier(entry.route);
  // token × milionesimi per milione di token ⇒ valuta × 1e12.
  const amount: Fraction = {
    num: BigInt(inputTokens) * inputPrice * mNum + BigInt(request.maxOutputTokens) * outputPrice * mDen,
    den: 1_000_000_000_000n * mDen,
  };
  const eur = toEur(amount, entry.priceCurrency, usdEurRate);
  if (!eur) return { ok: false, code: 'BUDGET_CURRENCY_UNSUPPORTED' };
  // euro ⇒ centesimi per eccesso ⇒ decimillesimi.
  const cents = ceilDiv(eur.num * 100n, eur.den);
  return { ok: true, reservationEur: cents * EUR_CENT, inputTokens, outputTokens: request.maxOutputTokens };
}

/**
 * Costo in euro dei token consumati, in decimillesimi arrotondati per eccesso: stessi prezzi e moltiplicatori della
 * stima del registro (`estimateModelCost`), calcolati esatti e convertiti con il cambio della versione del tetto.
 * Valuta non convertibile ⇒ null.
 */
export function usageCostEur(usage: ModelUsage, entry: PricedEntry, usdEurRate: bigint): bigint | null {
  const input = parsePricePerMTok(entry.inputPricePerMTok);
  const output = parsePricePerMTok(entry.outputPricePerMTok);
  const { read, write } = cacheOf(entry.route);
  const tokens = (value: number) => {
    if (!Number.isSafeInteger(value) || value < 0) throw new BudgetRuleError('AMOUNT_INVALID', 'Token non validi');
    return BigInt(value);
  };
  const common = read[1] * write[1];
  const amount: Fraction = {
    num:
      (tokens(usage.inputTokens) * input + tokens(usage.outputTokens) * output) * common +
      tokens(usage.cacheReadTokens) * input * read[0] * write[1] +
      tokens(usage.cacheWriteTokens) * input * write[0] * read[1],
    den: 1_000_000_000_000n * common,
  };
  const eur = toEur(amount, entry.priceCurrency, usdEurRate);
  if (!eur) return null;
  return ceilDiv(eur.num * EUR_SCALE, eur.den);
}

/**
 * Errori dopo i quali non si sa se il fornitore abbia lavorato (e fatturato): la chiamata resta a carico per l'intera
 * prenotazione (scheda D06: «un esito incerto tiene una riserva prudenziale»). Gli altri errori sono rifiuti prima del
 * lavoro (limiti, sovraccarico, credenziali, richiesta non valida) e non costano nulla se il fornitore non dà token.
 * `INTERRUPTED` (puntata 106) non viene dal fornitore: è la chiamata chiusa perché il lavoro si è fermato durante la
 * chiamata, e vale come esito incerto.
 */
export const UNCERTAIN_CHARGE_ERROR_CODES: readonly string[] = ['TIMEOUT', 'NETWORK', 'UNKNOWN', 'INTERRUPTED'];

/**
 * Costo in euro di una chiamata chiusa: dai token se il fornitore li ha dati; altrimenti l'intera prenotazione dopo un
 * errore incerto, zero dopo un rifiuto certo prima del lavoro.
 */
export function chargedCostEur(input: {
  status: 'completed' | 'refused' | 'failed';
  errorCode: string | null;
  usageCost: bigint | null;
  reservationEur: bigint;
}): bigint {
  if (input.usageCost !== null) return input.usageCost;
  if (input.status === 'failed' && UNCERTAIN_CHARGE_ERROR_CODES.includes(input.errorCode ?? 'UNKNOWN')) return input.reservationEur;
  return 0n;
}

// ---------------------------------------------------------------------------------------------------------------
// Mese e giorno a Roma
// ---------------------------------------------------------------------------------------------------------------

export interface BudgetWindow {
  /** `AAAA-MM` per il mese, `AAAA-MM-GG` per il giorno. */
  label: string;
  /** Inizio compreso. */
  start: Date;
  /** Fine esclusa. */
  end: Date;
}

/** Mese di calendario a Roma che contiene l'istante: dalla mezzanotte del primo alla mezzanotte del primo dopo. */
export function romeMonthWindow(instant: Date): BudgetWindow {
  const date = romeDate(instant);
  const [y, m] = date.split('-').map(Number) as [number, number];
  const first = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-01`;
  const nextY = m === 12 ? y + 1 : y;
  const nextM = m === 12 ? 1 : m + 1;
  const next = `${String(nextY).padStart(4, '0')}-${String(nextM).padStart(2, '0')}-01`;
  return { label: first.slice(0, 7), start: romeInstant(first, 0), end: romeInstant(next, 0) };
}

/** Giorno di calendario a Roma che contiene l'istante (23 o 25 ore nei giorni del cambio d'ora). */
export function romeDayWindow(instant: Date): BudgetWindow {
  const date = romeDate(instant);
  return { label: date, start: romeInstant(date, 0), end: romeInstant(addDays(date, 1), 0) };
}

// ---------------------------------------------------------------------------------------------------------------
// Decisione sulla prenotazione
// ---------------------------------------------------------------------------------------------------------------

/**
 * Impegnato nel mese e nel giorno, in decimillesimi: costo in euro delle chiamate chiuse più la prenotazione di quelle
 * ancora `started` (sempre contata, anche se vecchia: una chiamata mai chiusa resta prenotata).
 */
export interface BudgetCommitted {
  month: bigint;
  day: bigint;
}

export type BudgetDecision =
  | { allowed: true; reservationEur: bigint }
  | { allowed: false; code: BudgetDenyCode; reservationEur: bigint | null };

/**
 * Tetto mensile dell'agente (puntata 86) come lo vede la decisione: il tetto in vigore in decimillesimi (null = nessun
 * tetto proprio, vale solo quello generale) e l'impegnato del mese di Roma delle chiamate DI QUELL'AGENTE (costo delle
 * chiamate chiuse più le prenotazioni ancora aperte).
 */
export interface AgentBudgetCheck {
  limitEur: bigint | null;
  committedEur: bigint;
}

/**
 * Decide se una chiamata può prenotare il suo costo massimo. Ordine: tetto assente (`BUDGET_NOT_SET`, anche per le
 * voci a prezzo zero), costo non calcolabile, oltre il tetto per chiamata, oltre il mese, oltre il giorno, e solo dopo i
 * tetti generali il tetto mensile dell'agente (`BUDGET_AGENT_MONTH_EXCEEDED`). Confronti stretti: arrivare esattamente
 * al tetto è ammesso. Una prenotazione zero non consuma ed è ammessa, salvo un tetto dell'agente a zero, che ferma
 * l'agente del tutto (anche sulle voci a prezzo zero). Il tetto dell'agente non allarga mai quello generale: si
 * controlla solo dopo che i generali hanno ammesso la chiamata.
 */
export function decideBudget(input: {
  limits: BudgetLimits | null;
  cost: MaxCostResult | null;
  committed: BudgetCommitted;
  /** Tetto dell'agente della chiamata; assente o null ⇒ vale solo il tetto generale (confronti, agenti senza versione). */
  agent?: AgentBudgetCheck | null;
}): BudgetDecision {
  if (!input.limits) return { allowed: false, code: 'BUDGET_NOT_SET', reservationEur: null };
  const cost = input.cost;
  if (!cost) return { allowed: false, code: 'BUDGET_NOT_SET', reservationEur: null };
  if (!cost.ok) return { allowed: false, code: cost.code, reservationEur: null };
  const reservation = cost.reservationEur;
  const agent = input.agent ?? null;
  if (reservation === 0n) {
    if (agent && !agentBudgetAllows(agent, 0n)) return { allowed: false, code: 'BUDGET_AGENT_MONTH_EXCEEDED', reservationEur: 0n };
    return { allowed: true, reservationEur: 0n };
  }
  const { limits, committed } = input;
  if (reservation > limits.perCallEur) return { allowed: false, code: 'BUDGET_CALL_EXCEEDED', reservationEur: reservation };
  if (committed.month + reservation > limits.monthlyEur) return { allowed: false, code: 'BUDGET_MONTH_EXCEEDED', reservationEur: reservation };
  if (committed.day + reservation > limits.dailyEur) return { allowed: false, code: 'BUDGET_DAY_EXCEEDED', reservationEur: reservation };
  if (agent && !agentBudgetAllows(agent, reservation)) return { allowed: false, code: 'BUDGET_AGENT_MONTH_EXCEEDED', reservationEur: reservation };
  return { allowed: true, reservationEur: reservation };
}

/** Motivi per cui ciò che parte da solo (battito, rapporti pianificati) salta per la spesa. */
export type BudgetSkipCode = 'BUDGET_NOT_SET' | 'COST_NOT_COMPUTABLE' | 'CALL_BUDGET_EXCEEDED' | 'BUDGET_EXHAUSTED' | 'AGENT_BUDGET_TOO_LOW' | 'AGENT_BUDGET_REACHED';

/**
 * Unica traduzione dal rifiuto di `decideBudget` al motivo del salto, condivisa dal battito dei compiti (puntata 94) e dai
 * rapporti pianificati (puntata 95). Distingue ciò che si scioglie da solo (mese e giorno: il database impone mese ≥ giorno
 * ≥ chiamata, quindi una chiamata entro il suo tetto ci sta sempre in un giorno ancora intero) da ciò che chiede il
 * proprietario. Il tetto dell'agente è «troppo basso» solo se è maggiore di zero e la sola prenotazione lo supera: nemmeno a
 * inizio mese la chiamata ci starebbe. A zero è una scelta del proprietario, altrimenti è consumato. Non decide nulla e non
 * chiama nessuno. Senza `default`: un codice di rifiuto nuovo non compila finché non si classifica.
 */
export function budgetSkipCode(input: {
  code: BudgetDenyCode;
  /** Costo massimo della chiamata in decimillesimi di euro; null se il rifiuto viene prima del calcolo. */
  reservationEur: bigint | null;
  /** Tetto mensile dell'agente in decimillesimi; null = nessun tetto proprio. */
  agentLimitEur: bigint | null;
}): BudgetSkipCode {
  switch (input.code) {
    case 'BUDGET_NOT_SET':
      return 'BUDGET_NOT_SET';
    case 'BUDGET_CURRENCY_UNSUPPORTED':
    case 'BUDGET_COST_UNBOUNDED':
      return 'COST_NOT_COMPUTABLE';
    case 'BUDGET_CALL_EXCEEDED':
      return 'CALL_BUDGET_EXCEEDED';
    case 'BUDGET_MONTH_EXCEEDED':
    case 'BUDGET_DAY_EXCEEDED':
      return 'BUDGET_EXHAUSTED';
    case 'BUDGET_AGENT_MONTH_EXCEEDED': {
      const { reservationEur, agentLimitEur } = input;
      const tooLow = agentLimitEur !== null && agentLimitEur > 0n && reservationEur !== null && reservationEur > agentLimitEur;
      return tooLow ? 'AGENT_BUDGET_TOO_LOW' : 'AGENT_BUDGET_REACHED';
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Tetto mensile per agente (puntata 86)
// ---------------------------------------------------------------------------------------------------------------

/** Agenti che possono avere un tetto proprio: i cinque del registro. I confronti tra modelli non sono di nessun agente. */
export const AGENT_BUDGET_AGENT_KEYS = ['ceo', 'cfo', 'cmo', 'cto', 'rnd'] as const;
export type AgentBudgetAgentKey = (typeof AGENT_BUDGET_AGENT_KEYS)[number];

export const isAgentBudgetAgentKey = (value: unknown): value is AgentBudgetAgentKey =>
  typeof value === 'string' && (AGENT_BUDGET_AGENT_KEYS as readonly string[]).includes(value);

/** Soglia d'avviso del tetto dell'agente (fissa, nessuna scelta); il 100% è il blocco. */
export const AGENT_BUDGET_ALERT_THRESHOLDS: readonly number[] = Object.freeze([80]);
/** Tetto dell'agente: euro con al più due decimali, da zero (agente fermo) a un milione. */
export const AGENT_BUDGET_LIMIT_PATTERN = BUDGET_LIMIT_PATTERN;

/**
 * La prenotazione ci sta nel tetto dell'agente? Nessun tetto proprio ⇒ sì. Tetto zero ⇒ mai (l'agente è fermo).
 * Altrimenti impegnato più prenotazione entro il tetto (arrivare esattamente al tetto è ammesso).
 */
export function agentBudgetAllows(agent: AgentBudgetCheck | null, reservationEur: bigint): boolean {
  if (agent === null || agent.limitEur === null) return true;
  if (agent.limitEur <= 0n) return false;
  return agent.committedEur + reservationEur <= agent.limitEur;
}

export type AgentBudgetLimitIssue = { ok: false; message: string };

/**
 * Controllo del tetto dell'agente scritto dal proprietario (gli stessi vincoli sono nel database): null (nessun tetto
 * proprio) oppure euro con al più due decimali, da 0 a un milione. Zero è ammesso e ferma l'agente.
 */
export function checkAgentBudgetLimit(value: string | null): { ok: true; limitEur: bigint | null } | AgentBudgetLimitIssue {
  if (value === null) return { ok: true, limitEur: null };
  const text = value.trim();
  if (!AGENT_BUDGET_LIMIT_PATTERN.test(text)) return { ok: false, message: 'Importo in euro con al più due decimali, per esempio 30.00 (0 ferma l’agente).' };
  const units = parseEurAmount(text);
  if (units > BUDGET_LIMIT_MAX_EUR * EUR_SCALE) return { ok: false, message: 'Al più un milione di euro.' };
  return { ok: true, limitEur: units };
}

/** Stato del tetto dell'agente nel mese: residuo, percentuale, soglie raggiunte, fermo. Tutto dai decimillesimi esatti. */
export interface AgentBudgetStatus {
  /** null senza tetto proprio. */
  remainingEur: bigint | null;
  /** Percentuale intera per difetto; null senza tetto proprio o con tetto zero. */
  percent: number | null;
  /** Soglie raggiunte (80 e 100); vuoto senza tetto proprio o con tetto zero. */
  crossed: number[];
  /** Fermo: tetto zero, oppure impegnato arrivato al tetto. Le nuove chiamate a pagamento dell'agente non partono. */
  blocked: boolean;
}

export function agentBudgetStatus(input: { limitEur: bigint | null; committedEur: bigint }): AgentBudgetStatus {
  const { limitEur, committedEur } = input;
  if (limitEur === null) return { remainingEur: null, percent: null, crossed: [], blocked: false };
  if (limitEur <= 0n) return { remainingEur: limitEur - committedEur, percent: null, crossed: [], blocked: true };
  return {
    remainingEur: budgetRemaining(limitEur, committedEur),
    percent: budgetPercent(committedEur, limitEur),
    crossed: crossedThresholds(committedEur, limitEur, AGENT_BUDGET_ALERT_THRESHOLDS),
    blocked: committedEur >= limitEur,
  };
}

/**
 * Chiave dell'avviso di soglia del tetto dell'agente: `agent-budget:<AAAA-MM>:<agente>:<soglia>:<versione>`. Una volta
 * per mese, agente, soglia e versione: cambiare il tetto dell'agente fa ripartire i suoi avvisi del mese.
 */
export function agentBudgetNotificationKey(month: string, agentKey: AgentBudgetAgentKey, threshold: number, versionId: string): string {
  return `agent-budget:${month}:${agentKey}:${threshold}:${versionId}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Percentuali e soglie
// ---------------------------------------------------------------------------------------------------------------

/** Percentuale intera (per difetto) dell'impegnato sul tetto: 79,9% è 79. Tetto non positivo ⇒ 0. */
export function budgetPercent(committed: bigint, limit: bigint): number {
  if (limit <= 0n || committed <= 0n) return 0;
  return Number((committed * 100n) / limit);
}

/**
 * Soglie raggiunte (allarmi e blocco al 100%), in ordine crescente: `committed × 100 ≥ soglia × tetto`, esatto.
 */
export function crossedThresholds(committed: bigint, limit: bigint, alertThresholds: readonly number[]): number[] {
  if (limit <= 0n) return [];
  return [...alertThresholds, BUDGET_BLOCK_PERCENT].filter((threshold) => committed * 100n >= BigInt(threshold) * limit);
}

/** Residuo (può essere negativo se il tetto è stato abbassato sotto l'impegnato). */
export function budgetRemaining(limit: bigint, committed: bigint): bigint {
  return limit - committed;
}

// ---------------------------------------------------------------------------------------------------------------
// Avvisi di soglia
// ---------------------------------------------------------------------------------------------------------------

/**
 * Chiave dell'avviso di soglia: `model-budget:<AAAA-MM>:<soglia>:<versione del tetto>`. Una volta per mese, soglia e
 * versione: se il proprietario cambia il tetto nel mese, le soglie si ricontano sul tetto nuovo (le percentuali si
 * riferiscono a lui) e possono avvisare di nuovo, una volta ciascuna.
 */
export function budgetNotificationKey(month: string, threshold: number, versionId: string): string {
  return `model-budget:${month}:${threshold}:${versionId}`;
}
