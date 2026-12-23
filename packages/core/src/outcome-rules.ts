import { formatEurAmount, parseEurAmount } from './budget-rules.js';
import { roundHalfUp } from './commission-rules.js';
import { formatTenths } from './finance-rules.js';

// Consuntivo di una trattativa e indicatori del primo caso d'uso (UC 01, baseline sezione 17), calcolati alla lettura e
// mai salvati (regola 1: li calcola il codice, nessun modello). Regole:
// - tempi dagli istanti registrati, in ore e in giorni con una cifra decimale, arrotondati half-up dal valore esatto in
//   millisecondi (un giorno = 24 ore esatte: la differenza fra due istanti non dipende dal cambio d'ora);
// - un tempo senza uno dei due estremi è null con il motivo (`OutcomeReasonCode`), mai uno zero;
// - costi degli agenti in euro esatti a quattro decimali (decimillesimi, come `model_calls.cost_eur`), mai virgola mobile;
// - medie e quote mai su dati insufficienti: sotto `OUTCOME_MIN_SAMPLE` casi ⇒ null con `INSUFFICIENT_DATA` e il numero
//   dei casi; base zero ⇒ `NON_POSITIVE_BASE`;
// - il margine effettivo non si misura (il sistema non registra ore lavorate né costi effettivi per commessa): sempre
//   null con `ACTUALS_NOT_TRACKED`.
// Una proposta inviata non è un ricavo: nessun importo di qui si chiama ricavo o fatturato.

/** Casi minimi per una media o una quota (proposta, da confermare dal proprietario). */
export const OUTCOME_MIN_SAMPLE = 3;

/**
 * Perché un tempo, un margine o un indicatore è null:
 * - `NO_LEAD`: la trattativa non viene da un lead;
 * - `NOT_QUALIFIED`: nessuna qualificazione del CMO completata sul lead;
 * - `NOT_SENT`: nessuna versione dell'offerta inviata;
 * - `NOT_CLOSED`: la trattativa è ancora aperta;
 * - `CLOSED_AT_MISSING`: chiusa prima che il sistema registrasse la data (migrazione 0038);
 * - `ACTUALS_NOT_TRACKED`: il sistema non registra ore lavorate né costi effettivi per commessa;
 * - `INSUFFICIENT_DATA`: meno casi di `OUTCOME_MIN_SAMPLE`;
 * - `NON_POSITIVE_BASE`: la base del rapporto è zero.
 */
export const OUTCOME_REASON_CODES = [
  'NO_LEAD',
  'NOT_QUALIFIED',
  'NOT_SENT',
  'NOT_CLOSED',
  'CLOSED_AT_MISSING',
  'ACTUALS_NOT_TRACKED',
  'INSUFFICIENT_DATA',
  'NON_POSITIVE_BASE',
] as const;
export type OutcomeReasonCode = (typeof OUTCOME_REASON_CODES)[number];

export class OutcomeRuleError extends Error {
  readonly code = 'OUTCOME_RULE_INVALID';
}

const HOUR_MS = 3_600_000n;
const DAY_MS = 86_400_000n;

function instantMs(value: string): bigint {
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) throw new OutcomeRuleError(`Istante non valido: ${value.slice(0, 40)}`);
  return BigInt(ms);
}

/** Durata in ore e in giorni, con una cifra decimale (half-up). */
export interface Elapsed {
  hours: string;
  days: string;
}

/** Durata da `from` a `to` (istanti ISO), dai millisecondi esatti. Negativa se `to` viene prima. */
export function elapsedBetween(from: string, to: string): Elapsed {
  const ms = instantMs(to) - instantMs(from);
  return { hours: formatTenths(roundHalfUp(ms * 10n, HOUR_MS)), days: formatTenths(roundHalfUp(ms * 10n, DAY_MS)) };
}

/** Tempo calcolato, oppure null con il motivo. */
export interface OutcomeDuration {
  value: Elapsed | null;
  reason: OutcomeReasonCode | null;
}

const duration = (from: string | null, to: string | null, missing: OutcomeReasonCode): OutcomeDuration =>
  from !== null && to !== null ? { value: elapsedBetween(from, to), reason: null } : { value: null, reason: missing };

/** Istanti del percorso che servono ai tempi. */
export interface OutcomePathInstants {
  /** Arrivo del lead (creazione nel sistema); null senza lead. */
  leadArrivedAt: string | null;
  opportunityCreatedAt: string;
  /** Prima qualificazione del CMO completata sul lead. */
  firstQualificationAt: string | null;
  /** Primo invio di una versione dell'offerta. */
  firstSentAt: string | null;
  closed: boolean;
  closedAt: string | null;
}

export interface OutcomeDurations {
  /** Arrivo del lead → prima qualificazione completata. */
  qualification: OutcomeDuration;
  /** Arrivo (del lead, altrimenti creazione della trattativa) → primo invio. */
  toFirstSend: OutcomeDuration & { from: 'lead' | 'opportunity' };
  /** Primo invio → chiusura. */
  sendToClose: OutcomeDuration;
}

export function outcomeDurations(path: OutcomePathInstants): OutcomeDurations {
  const qualification: OutcomeDuration =
    path.leadArrivedAt === null
      ? { value: null, reason: 'NO_LEAD' }
      : duration(path.leadArrivedAt, path.firstQualificationAt, 'NOT_QUALIFIED');
  const from = path.leadArrivedAt ?? path.opportunityCreatedAt;
  const toFirstSend = { ...duration(from, path.firstSentAt, 'NOT_SENT'), from: path.leadArrivedAt === null ? ('opportunity' as const) : ('lead' as const) };
  let sendToClose: OutcomeDuration;
  if (path.firstSentAt === null) sendToClose = { value: null, reason: 'NOT_SENT' };
  else if (!path.closed) sendToClose = { value: null, reason: 'NOT_CLOSED' };
  else sendToClose = duration(path.firstSentAt, path.closedAt, 'CLOSED_AT_MISSING');
  return { qualification, toFirstSend, sendToClose };
}

// ---------------------------------------------------------------------------------------------------------------
// Costi degli agenti
// ---------------------------------------------------------------------------------------------------------------

/** Costi di un compito: rapporti, chiamate, addebitato (chiamate chiuse) e ancora prenotato (chiamate non chiuse). */
export interface AgentCostRow {
  taskKey: string;
  reports: number;
  calls: number;
  chargedEur: string;
  reservedEur: string;
  /** Chiamate chiuse come interrotte (puntata 106) e il loro addebitato, già compreso in `chargedEur`. */
  interruptedCalls: number;
  interruptedEur: string;
}

/** Somma esatta di importi in euro (al più quattro decimali) ⇒ testo con quattro decimali. */
export function sumEur(amounts: readonly string[]): string {
  return formatEurAmount(amounts.reduce((total, amount) => total + parseEurAmount(amount), 0n));
}

/** Totale dei costi per compito; gli importi normalizzati a quattro decimali. */
export function agentCostTotals(rows: readonly AgentCostRow[]): { rows: AgentCostRow[]; total: Omit<AgentCostRow, 'taskKey'> } {
  const normalized = rows.map((row) => ({
    ...row,
    chargedEur: sumEur([row.chargedEur]),
    reservedEur: sumEur([row.reservedEur]),
    interruptedEur: sumEur([row.interruptedEur]),
  }));
  return {
    rows: normalized,
    total: {
      reports: normalized.reduce((total, row) => total + row.reports, 0),
      calls: normalized.reduce((total, row) => total + row.calls, 0),
      chargedEur: sumEur(normalized.map((row) => row.chargedEur)),
      reservedEur: sumEur(normalized.map((row) => row.reservedEur)),
      interruptedCalls: normalized.reduce((total, row) => total + row.interruptedCalls, 0),
      interruptedEur: sumEur(normalized.map((row) => row.interruptedEur)),
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Indicatori dell'anno
// ---------------------------------------------------------------------------------------------------------------

/** Valore calcolato (testo decimale) oppure null col motivo; `sample` = casi su cui si calcola. */
export interface OutcomeIndicator {
  value: string | null;
  reason: Extract<OutcomeReasonCode, 'INSUFFICIENT_DATA' | 'NON_POSITIVE_BASE'> | null;
  sample: number;
}

/** Una trattativa chiusa nell'anno, con i numeri del suo consuntivo. */
export interface ClosedOutcomeInput {
  stage: 'won' | 'lost';
  chargedEur: string;
  reservedEur: string;
  /** Tempo di qualificazione in millisecondi esatti; null senza lead qualificato. */
  qualificationMs: number | null;
  interventions: number;
  /** Margine previsto della versione inviata più recente, percentuali con una cifra decimale; null se non calcolato. */
  marginMinPercent: string | null;
  marginMaxPercent: string | null;
}

export interface OutcomeIndicators {
  won: number;
  lost: number;
  /** Vinte / (vinte + perse), percentuale con una cifra decimale. */
  conversion: OutcomeIndicator;
  /** Addebitato e prenotato di tutte le chiuse; costo per offerta accettata = addebitato ÷ vinte (quattro decimali). */
  costPerWon: OutcomeIndicator & { chargedEur: string; reservedEur: string; reservedPerWon: string | null };
  /** Media del tempo di qualificazione: ore e giorni con una cifra decimale. */
  qualificationTime: OutcomeIndicator & { days: string | null };
  /** Interventi medi del proprietario per trattativa, una cifra decimale. */
  interventions: OutcomeIndicator;
  /** Media semplice delle percentuali del margine previsto delle vinte con il margine calcolato. */
  wonMarginMin: OutcomeIndicator;
  wonMarginMax: OutcomeIndicator;
}

const insufficient = (sample: number): OutcomeIndicator => ({ value: null, reason: 'INSUFFICIENT_DATA', sample });
const enough = (sample: number) => sample >= OUTCOME_MIN_SAMPLE;

/** Percentuale con una cifra decimale ("-12.5") ⇒ decimi di punto. */
export function parsePercentTenths(text: string): bigint {
  const match = /^(-?)(\d{1,12})(?:\.(\d))?$/.exec(text.trim());
  if (!match) throw new OutcomeRuleError(`Percentuale non valida: ${text.slice(0, 20)}`);
  const magnitude = BigInt(match[2] ?? '0') * 10n + BigInt(match[3] ?? '0');
  return match[1] === '-' ? -magnitude : magnitude;
}

function meanTenths(values: readonly bigint[]): OutcomeIndicator {
  if (!enough(values.length)) return insufficient(values.length);
  const sum = values.reduce((total, value) => total + value, 0n);
  return { value: formatTenths(roundHalfUp(sum, BigInt(values.length))), reason: null, sample: values.length };
}

export function outcomeIndicators(items: readonly ClosedOutcomeInput[]): OutcomeIndicators {
  const won = items.filter((item) => item.stage === 'won');
  const closed = items.length;
  const conversion: OutcomeIndicator = !enough(closed)
    ? insufficient(closed)
    : { value: formatTenths(roundHalfUp(BigInt(won.length) * 1000n, BigInt(closed))), reason: null, sample: closed };

  const charged = items.reduce((total, item) => total + parseEurAmount(item.chargedEur), 0n);
  const reserved = items.reduce((total, item) => total + parseEurAmount(item.reservedEur), 0n);
  const totals = { chargedEur: formatEurAmount(charged), reservedEur: formatEurAmount(reserved) };
  let costPerWon: OutcomeIndicators['costPerWon'];
  if (!enough(closed)) costPerWon = { ...insufficient(closed), ...totals, reservedPerWon: null };
  else if (won.length === 0) costPerWon = { value: null, reason: 'NON_POSITIVE_BASE', sample: closed, ...totals, reservedPerWon: null };
  else {
    const count = BigInt(won.length);
    costPerWon = {
      value: formatEurAmount(roundHalfUp(charged, count)),
      reason: null,
      sample: closed,
      ...totals,
      reservedPerWon: formatEurAmount(roundHalfUp(reserved, count)),
    };
  }

  const qualified = items.flatMap((item) => (item.qualificationMs === null ? [] : [BigInt(item.qualificationMs)]));
  let qualificationTime: OutcomeIndicators['qualificationTime'];
  if (!enough(qualified.length)) qualificationTime = { ...insufficient(qualified.length), days: null };
  else {
    const sum = qualified.reduce((total, value) => total + value, 0n);
    const count = BigInt(qualified.length);
    qualificationTime = {
      value: formatTenths(roundHalfUp(sum * 10n, count * HOUR_MS)),
      reason: null,
      sample: qualified.length,
      days: formatTenths(roundHalfUp(sum * 10n, count * DAY_MS)),
    };
  }

  const interventions: OutcomeIndicator = !enough(closed)
    ? insufficient(closed)
    : {
        value: formatTenths(roundHalfUp(BigInt(items.reduce((total, item) => total + item.interventions, 0)) * 10n, BigInt(closed))),
        reason: null,
        sample: closed,
      };

  const withMargin = won.filter((item) => item.marginMinPercent !== null && item.marginMaxPercent !== null);
  return {
    won: won.length,
    lost: closed - won.length,
    conversion,
    costPerWon,
    qualificationTime,
    interventions,
    wonMarginMin: meanTenths(withMargin.map((item) => parsePercentTenths(item.marginMinPercent as string))),
    wonMarginMax: meanTenths(withMargin.map((item) => parsePercentTenths(item.marginMaxPercent as string))),
  };
}

/** Millisecondi esatti da `from` a `to` (istanti ISO). */
export function elapsedMs(from: string, to: string): number {
  return Number(instantMs(to) - instantMs(from));
}
