import { formatEurAmount, parseEurAmount } from './budget-rules.js';
import { roundHalfUp } from './commission-rules.js';
import { formatTenths } from './finance-rules.js';

// Costo dei risultati degli agenti e confronto con il lavoro manuale (baseline sezione 26, «Indicatori» e «Regole di
// calcolo»; Sprint 4: «costo per task confrontato con la baseline manuale»). Calcolati alla lettura e mai salvati
// (regola 1: li calcola il codice, nessun modello). Regole:
// - importi in euro esatti a quattro decimali (decimillesimi, come `model_calls.cost_eur`), divisioni half-up, mai
//   virgola mobile;
// - nessuna percentuale senza il suo denominatore: ogni tasso porta numeratore e denominatore, una cifra decimale;
// - sotto `AGENT_COST_MIN_SAMPLE` rapporti giudicati un tasso o un costo per risultato è null con `INSUFFICIENT_DATA`;
// - il costo unitario senza risultati accettati è «non determinabile» (`NO_ACCEPTED`), mai zero;
// - il confronto con il lavoro manuale vale solo con il riferimento dichiarato dal proprietario (`BASELINE_NOT_SET`) e,
//   per gli importi, con il suo costo orario (`HOURLY_COST_NOT_SET`);
// - il tempo del proprietario (richieste a mano, giudizi) resta a parte, come conteggi: mai minuti inventati, mai
//   sommato ai costi;
// - nessun doppio conteggio: un rapporto conta una volta (ultimo giudizio), una chiamata una volta.

/** Rapporti giudicati minimi per un tasso o un costo per risultato (proposta, da confermare dal proprietario). */
export const AGENT_COST_MIN_SAMPLE = 3;

/**
 * Perché un valore è null:
 * - `INSUFFICIENT_DATA`: meno di `AGENT_COST_MIN_SAMPLE` rapporti giudicati;
 * - `NO_ACCEPTED`: nessun risultato accettato (costo unitario non determinabile);
 * - `BASELINE_NOT_SET`: il proprietario non ha dichiarato il riferimento manuale del compito;
 * - `HOURLY_COST_NOT_SET`: il riferimento non ha il costo orario (si confrontano solo i minuti);
 * - `NON_POSITIVE_BASE`: denominatore zero (solo se la soglia dei casi è zero).
 */
export const AGENT_COST_REASON_CODES = [
  'INSUFFICIENT_DATA',
  'NO_ACCEPTED',
  'BASELINE_NOT_SET',
  'HOURLY_COST_NOT_SET',
  'NON_POSITIVE_BASE',
] as const;
export type AgentCostReasonCode = (typeof AGENT_COST_REASON_CODES)[number];

/** Giudizi del proprietario su un rapporto completato. */
export const AGENT_REPORT_VERDICTS = ['accepted', 'rework', 'rejected'] as const;
export type AgentReportVerdict = (typeof AGENT_REPORT_VERDICTS)[number];

/** Limiti del riferimento manuale (gli stessi del database). */
export const MANUAL_BASELINE_MAX_MINUTES = 6000;
/** Costo orario massimo, in euro (numeric(10,2) del database). */
export const MANUAL_BASELINE_MAX_HOURLY_COST_CENTS = 99_999_999_99n;
export const MANUAL_BASELINE_TEXT_MAX = 500;
export const AGENT_REPORT_VERDICT_NOTE_MAX = 500;

export class AgentCostRuleError extends Error {
  readonly code = 'AGENT_COST_RULE_INVALID';
}

/** Tasso con numeratore e denominatore: percentuale con una cifra decimale, oppure null col motivo. */
export interface AgentCostRate {
  value: string | null;
  numerator: number;
  denominator: number;
  reason: Extract<AgentCostReasonCode, 'INSUFFICIENT_DATA' | 'NON_POSITIVE_BASE'> | null;
}

/** Importo in euro con quattro decimali, oppure null col motivo. */
export interface AgentCostAmount {
  value: string | null;
  reason: AgentCostReasonCode | null;
}

/** Minuti interi, oppure null col motivo. */
export interface AgentCostMinutes {
  value: number | null;
  reason: AgentCostReasonCode | null;
}

/** Riferimento manuale in vigore (solo i numeri che servono al calcolo). */
export interface ManualBaselineFigures {
  minutesPerResult: number;
  /** Euro con al più due decimali; null se non dichiarato. */
  hourlyCost: string | null;
}

/** Fatti di un compito nel periodo, letti dal database. */
export interface AgentCostTaskFacts {
  taskKey: string;
  /** Rapporti chiesti nel periodo, a mano e pianificati. */
  requestedManual: number;
  requestedScheduled: number;
  completed: number;
  denied: number;
  failed: number;
  /** In coda o in corso. */
  active: number;
  /** Rapporti completati per ultimo giudizio. */
  accepted: number;
  rework: number;
  rejected: number;
  /** Giudizi dati sui rapporti del periodo, ogni versione (interventi del proprietario). */
  verdictsGiven: number;
  /** Chiamate distinte dei rapporti del periodo. */
  calls: number;
  /** Addebitato (`cost_eur`) e ancora prenotato (`reserved_eur` delle chiamate non chiuse), quattro decimali. */
  chargedEur: string;
  reservedEur: string;
  /**
   * Chiamate chiuse come interrotte (`INTERRUPTED`, puntata 106) e il loro addebitato, già compreso in `chargedEur`:
   * tutta la prenotazione. Facoltativi, zero se mancano.
   */
  interruptedCalls?: number;
  interruptedEur?: string;
  baseline: ManualBaselineFigures | null;
}

export interface AgentCostIndicators {
  requested: { total: number; manual: number; scheduled: number };
  completed: number;
  denied: number;
  failed: number;
  active: number;
  judged: { total: number; accepted: number; rework: number; rejected: number };
  unjudged: number;
  acceptanceRate: AgentCostRate;
  reworkRate: AgentCostRate;
  calls: number;
  chargedEur: string;
  reservedEur: string;
  /** Chiamate interrotte e il loro addebitato (parte di `chargedEur`). */
  interruptedCalls: number;
  interruptedEur: string;
  /** Addebitato ÷ accettati. */
  costPerAccepted: AgentCostAmount;
  /** Minuti per risultato × accettati. */
  manualMinutes: AgentCostMinutes;
  /** Minuti × costo orario ÷ 60. */
  manualCostPerResult: AgentCostAmount;
  /** Costo manuale per risultato × accettati. */
  manualCostTotal: AgentCostAmount;
  /** Costo manuale per risultato − costo dell'agente per risultato accettato (negativo: l'agente costa di più). */
  differencePerAccepted: AgentCostAmount;
  /** Interventi del proprietario, come conteggi: mai minuti, mai sommati ai costi. */
  ownerInterventions: { manualRequests: number; verdictsGiven: number };
}

const units = (text: string): bigint => parseEurAmount(text);
const nonNegative = (value: number, name: string): number => {
  if (!Number.isSafeInteger(value) || value < 0) throw new AgentCostRuleError(`Conteggio non valido: ${name}`);
  return value;
};

/** Tasso numeratore ÷ denominatore in percentuale, una cifra decimale (half-up); sotto la soglia ⇒ INSUFFICIENT_DATA. */
export function agentCostRate(numerator: number, denominator: number, minSample = AGENT_COST_MIN_SAMPLE): AgentCostRate {
  nonNegative(numerator, 'numeratore');
  nonNegative(denominator, 'denominatore');
  if (numerator > denominator) throw new AgentCostRuleError('Il numeratore supera il denominatore');
  if (denominator < minSample) return { value: null, numerator, denominator, reason: 'INSUFFICIENT_DATA' };
  if (denominator === 0) return { value: null, numerator, denominator, reason: 'NON_POSITIVE_BASE' };
  return { value: formatTenths(roundHalfUp(BigInt(numerator) * 1000n, BigInt(denominator))), numerator, denominator, reason: null };
}

/** Costo manuale di un risultato in decimillesimi: minuti × costo orario ÷ 60, half-up. */
export function manualCostPerResultUnits(baseline: ManualBaselineFigures): bigint | null {
  if (baseline.hourlyCost === null) return null;
  return roundHalfUp(BigInt(baseline.minutesPerResult) * units(baseline.hourlyCost), 60n);
}

const amount = (value: bigint): AgentCostAmount => ({ value: formatEurAmount(value), reason: null });
const missing = (reason: AgentCostReasonCode): AgentCostAmount => ({ value: null, reason });

/** Insieme dei conteggi su cui valgono le stesse regole (un compito o il totale del periodo). */
interface CountsAndCosts {
  requestedManual: number;
  requestedScheduled: number;
  completed: number;
  denied: number;
  failed: number;
  active: number;
  accepted: number;
  rework: number;
  rejected: number;
  verdictsGiven: number;
  calls: number;
  charged: bigint;
  reserved: bigint;
  interruptedCalls: number;
  interrupted: bigint;
}

/** Manuale del gruppo: minuti e costo totali, oppure il motivo per cui mancano. */
interface ManualFigures {
  minutes: AgentCostMinutes;
  costTotal: bigint | null;
  costReason: AgentCostReasonCode | null;
}

function compose(counts: CountsAndCosts, manual: ManualFigures, minSample: number): AgentCostIndicators {
  const judged = counts.accepted + counts.rework + counts.rejected;
  if (judged > counts.completed) throw new AgentCostRuleError('Giudicati più dei completati');
  const sampleOk = judged >= minSample;
  let costPerAccepted: AgentCostAmount;
  let costPerAcceptedUnits: bigint | null = null;
  if (!sampleOk) costPerAccepted = missing('INSUFFICIENT_DATA');
  else if (counts.accepted === 0) costPerAccepted = missing('NO_ACCEPTED');
  else {
    costPerAcceptedUnits = roundHalfUp(counts.charged, BigInt(counts.accepted));
    costPerAccepted = amount(costPerAcceptedUnits);
  }

  let manualCostPerResult: AgentCostAmount;
  let manualPerResultUnits: bigint | null = null;
  let manualCostTotal: AgentCostAmount;
  if (manual.costReason !== null) {
    manualCostPerResult = missing(manual.costReason);
    manualCostTotal = missing(manual.costReason);
  } else if (counts.accepted === 0 || manual.costTotal === null) {
    // Il totale non c'è senza accettati; il costo per risultato del gruppo è la media pesata sugli accettati.
    manualCostPerResult = missing('NO_ACCEPTED');
    manualCostTotal = missing('NO_ACCEPTED');
  } else {
    manualPerResultUnits = roundHalfUp(manual.costTotal, BigInt(counts.accepted));
    manualCostPerResult = amount(manualPerResultUnits);
    manualCostTotal = amount(manual.costTotal);
  }

  let differencePerAccepted: AgentCostAmount;
  if (manualPerResultUnits !== null && costPerAcceptedUnits !== null) {
    differencePerAccepted = amount(manualPerResultUnits - costPerAcceptedUnits);
  } else {
    differencePerAccepted = missing(costPerAccepted.reason ?? manualCostPerResult.reason ?? 'NO_ACCEPTED');
  }

  return {
    requested: { total: counts.requestedManual + counts.requestedScheduled, manual: counts.requestedManual, scheduled: counts.requestedScheduled },
    completed: counts.completed,
    denied: counts.denied,
    failed: counts.failed,
    active: counts.active,
    judged: { total: judged, accepted: counts.accepted, rework: counts.rework, rejected: counts.rejected },
    unjudged: counts.completed - judged,
    acceptanceRate: agentCostRate(counts.accepted, judged, minSample),
    reworkRate: agentCostRate(counts.rework, judged, minSample),
    calls: counts.calls,
    chargedEur: formatEurAmount(counts.charged),
    reservedEur: formatEurAmount(counts.reserved),
    interruptedCalls: counts.interruptedCalls,
    interruptedEur: formatEurAmount(counts.interrupted),
    costPerAccepted,
    manualMinutes: manual.minutes,
    manualCostPerResult,
    manualCostTotal,
    differencePerAccepted,
    ownerInterventions: { manualRequests: counts.requestedManual, verdictsGiven: counts.verdictsGiven },
  };
}

function countsOf(facts: AgentCostTaskFacts): CountsAndCosts {
  const fields = [
    'requestedManual',
    'requestedScheduled',
    'completed',
    'denied',
    'failed',
    'active',
    'accepted',
    'rework',
    'rejected',
    'verdictsGiven',
    'calls',
  ] as const;
  for (const field of fields) nonNegative(facts[field], field);
  const interruptedCalls = facts.interruptedCalls ?? 0;
  nonNegative(interruptedCalls, 'interruptedCalls');
  return {
    ...facts,
    interruptedCalls,
    charged: units(facts.chargedEur),
    reserved: units(facts.reservedEur),
    interrupted: units(facts.interruptedEur ?? '0'),
  };
}

/** Minuti e costo manuale di un compito, dal suo riferimento. */
function manualOf(facts: AgentCostTaskFacts): ManualFigures {
  if (facts.baseline === null) {
    return { minutes: { value: null, reason: 'BASELINE_NOT_SET' }, costTotal: null, costReason: 'BASELINE_NOT_SET' };
  }
  const minutes: AgentCostMinutes =
    facts.accepted === 0 ? { value: null, reason: 'NO_ACCEPTED' } : { value: facts.baseline.minutesPerResult * facts.accepted, reason: null };
  const perResult = manualCostPerResultUnits(facts.baseline);
  if (perResult === null) return { minutes, costTotal: null, costReason: 'HOURLY_COST_NOT_SET' };
  return { minutes, costTotal: perResult * BigInt(facts.accepted), costReason: null };
}

/** Indicatori di un compito nel periodo. */
export function agentCostIndicators(facts: AgentCostTaskFacts, minSample = AGENT_COST_MIN_SAMPLE): AgentCostIndicators {
  const indicators = compose(countsOf(facts), manualOf(facts), minSample);
  // Il costo manuale di un risultato del compito non dipende dagli accettati: è quello del riferimento.
  if (facts.baseline !== null) {
    const perResult = manualCostPerResultUnits(facts.baseline);
    if (perResult !== null) {
      indicators.manualCostPerResult = amount(perResult);
      const agent = indicators.costPerAccepted.value;
      indicators.differencePerAccepted =
        agent === null ? missing(indicators.costPerAccepted.reason ?? 'NO_ACCEPTED') : amount(perResult - units(agent));
    }
  }
  return indicators;
}

/**
 * Totale del periodo su tutti i compiti, con le stesse regole sui conteggi sommati. Il confronto con il lavoro manuale
 * vale solo se ogni compito con risultati accettati ha il riferimento (`BASELINE_NOT_SET`) e, per gli importi, il costo
 * orario (`HOURLY_COST_NOT_SET`): un totale su una parte dei compiti confronterebbe cose diverse. Il costo manuale per
 * risultato del totale è la media pesata sugli accettati.
 */
export function agentCostTotal(tasks: readonly AgentCostTaskFacts[], minSample = AGENT_COST_MIN_SAMPLE): AgentCostIndicators {
  const sum = (field: keyof CountsAndCosts) => tasks.map(countsOf).reduce((total, counts) => total + BigInt(counts[field]), 0n);
  const counts: CountsAndCosts = {
    requestedManual: Number(sum('requestedManual')),
    requestedScheduled: Number(sum('requestedScheduled')),
    completed: Number(sum('completed')),
    denied: Number(sum('denied')),
    failed: Number(sum('failed')),
    active: Number(sum('active')),
    accepted: Number(sum('accepted')),
    rework: Number(sum('rework')),
    rejected: Number(sum('rejected')),
    verdictsGiven: Number(sum('verdictsGiven')),
    calls: Number(sum('calls')),
    charged: sum('charged'),
    reserved: sum('reserved'),
    interruptedCalls: Number(sum('interruptedCalls')),
    interrupted: sum('interrupted'),
  };
  const withAccepted = tasks.filter((task) => task.accepted > 0);
  let manual: ManualFigures;
  if (counts.accepted === 0) {
    manual = { minutes: { value: null, reason: 'NO_ACCEPTED' }, costTotal: null, costReason: null };
  } else if (withAccepted.some((task) => task.baseline === null)) {
    manual = { minutes: { value: null, reason: 'BASELINE_NOT_SET' }, costTotal: null, costReason: 'BASELINE_NOT_SET' };
  } else {
    const minutes = withAccepted.reduce((total, task) => total + (task.baseline as ManualBaselineFigures).minutesPerResult * task.accepted, 0);
    const perResult = withAccepted.map((task) => manualCostPerResultUnits(task.baseline as ManualBaselineFigures));
    manual = perResult.some((value) => value === null)
      ? { minutes: { value: minutes, reason: null }, costTotal: null, costReason: 'HOURLY_COST_NOT_SET' }
      : {
          minutes: { value: minutes, reason: null },
          costTotal: withAccepted.reduce((total, task, index) => total + (perResult[index] as bigint) * BigInt(task.accepted), 0n),
          costReason: null,
        };
  }
  return compose(counts, manual, minSample);
}

/**
 * Valori del riferimento manuale, oltre la forma (che controlla lo schema): minuti interi tra 1 e 6000, costo orario
 * facoltativo maggiore di zero. Il database lo ricontrolla.
 */
export function checkManualBaseline(input: { minutesPerResult: number; hourlyCost: string | null }):
  | { ok: true }
  | { ok: false; field: 'minutesPerResult' | 'hourlyCost'; message: string } {
  const minutes = input.minutesPerResult;
  if (!Number.isSafeInteger(minutes) || minutes < 1 || minutes > MANUAL_BASELINE_MAX_MINUTES) {
    return {
      ok: false,
      field: 'minutesPerResult',
      message: `I minuti per risultato sono un numero intero tra 1 e ${MANUAL_BASELINE_MAX_MINUTES}.`,
    };
  }
  if (input.hourlyCost !== null) {
    const match = /^(\d{1,8})(?:\.(\d{1,2}))?$/.exec(input.hourlyCost.trim());
    const cents = match ? BigInt(match[1] ?? '0') * 100n + BigInt((match[2] ?? '').padEnd(2, '0')) : -1n;
    if (cents <= 0n || cents > MANUAL_BASELINE_MAX_HOURLY_COST_CENTS) {
      return { ok: false, field: 'hourlyCost', message: 'Il costo orario, se lo indichi, è un importo in euro maggiore di zero con al più due decimali.' };
    }
  }
  return { ok: true };
}

/** Periodo di un anno o di un mese nel fuso di Roma: primo giorno compreso e primo giorno dopo, `AAAA-MM-GG`. */
export function agentCostPeriod(year: number, month: number | null): { from: string; until: string } {
  if (!Number.isInteger(year) || year < 1 || year > 9998) throw new AgentCostRuleError('Anno non valido');
  if (month !== null && (!Number.isInteger(month) || month < 1 || month > 12)) throw new AgentCostRuleError('Mese non valido');
  const pad = (value: number) => String(value).padStart(2, '0');
  if (month === null) return { from: `${year}-01-01`, until: `${year + 1}-01-01` };
  const next = month === 12 ? { year: year + 1, month: 1 } : { year, month: month + 1 };
  return { from: `${year}-${pad(month)}-01`, until: `${next.year}-${pad(next.month)}-01` };
}
