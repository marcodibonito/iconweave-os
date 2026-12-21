import { addDays } from './deadline-rules.js';
import type { StatementPeriod } from './management-accounts-rules.js';

// Fino a che giorno si vede la banca (puntata 104). I movimenti arrivano solo dagli estratti caricati dal proprietario: un
// pagamento dopo l'ultimo giorno caricato, o in un buco fra due estratti, qui non compare. La regola dice quanto è vecchio
// l'estratto di ogni conto e se la copertura basta per una scadenza. Avvisa e basta: non dice mai se qualcuno ha pagato.

/** Oltre questi giorni dall'ultimo giorno coperto l'estratto si dice vecchio (a 30 no). Valore proposto, non approvato. */
export const BANK_STATEMENT_STALE_DAYS = 30;

export const BANK_COVERAGE_STATES = ['never', 'fresh', 'stale'] as const;
export type BankCoverageState = (typeof BANK_COVERAGE_STATES)[number];

export interface BankAccountCoverage {
  /** `never`: nessun estratto con giorni già passati. */
  state: BankCoverageState;
  /** Ultimo giorno coperto, mai oltre oggi. Prima possono esserci buchi: li guarda `dueDateCoverage`. */
  coveredUntil: string | null;
  /** Giorni di calendario da `coveredUntil` a oggi. */
  days: number | null;
}

/** I giorni sono date di calendario a Roma: la differenza si fa in UTC, quindi il cambio d'ora non conta. */
const daysBetween = (from: string, to: string): number => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

const isStale = (coveredUntil: string, today: string): boolean => daysBetween(coveredUntil, today) > BANK_STATEMENT_STALE_DAYS;

/** Copertura di un conto dai periodi dei suoi caricamenti; `today` nel fuso Europe/Rome. */
export function bankAccountCoverage(periods: readonly StatementPeriod[], today: string): BankAccountCoverage {
  let last: string | null = null;
  for (const period of periods) {
    if (period.from > today) continue;
    const to = period.to < today ? period.to : today;
    if (last === null || to > last) last = to;
  }
  if (last === null) return { state: 'never', coveredUntil: null, days: null };
  return { state: isStale(last, today) ? 'stale' : 'fresh', coveredUntil: last, days: daysBetween(last, today) };
}

/** Ultimo giorno raggiunto partendo da `day` senza saltare un giorno scoperto (mai oltre oggi); null se `day` è scoperto. */
function continuousUntil(periods: readonly StatementPeriod[], day: string, today: string): string | null {
  let reached = addDays(day, -1);
  for (const period of [...periods].sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0))) {
    if (period.from > addDays(reached, 1)) break;
    if (period.to > reached) reached = period.to;
  }
  if (reached > today) reached = today;
  return reached < day ? null : reached;
}

export const DUE_COVERAGE_STATES = ['no_account', 'not_covered', 'covered_until'] as const;
export type DueCoverageState = (typeof DUE_COVERAGE_STATES)[number];

/**
 * Copertura della banca rispetto a una scadenza passata, su tutti i conti attivi insieme: il pagamento può arrivare su uno
 * qualunque, quindi conta il conto che si vede meno.
 * - `no_account`: nessun conto attivo.
 * - `covered_until`: tutti i conti coprono il giorno della scadenza e almeno quello dopo; `coveredUntil` è l'ultimo giorno
 *   raggiunto da tutti senza buchi a partire dalla scadenza. `stale` se quel giorno è lontano più della soglia.
 * - `not_covered`: ogni altro caso, cioè su almeno un conto manca il giorno della scadenza o quello subito dopo.
 */
export interface DueCoverage {
  state: DueCoverageState;
  /** Scadenza a cui si riferisce; null senza conti. */
  dueDate: string | null;
  /** Solo con `covered_until`. */
  coveredUntil: string | null;
  stale: boolean;
}

export function dueDateCoverage(accounts: ReadonlyArray<readonly StatementPeriod[]>, dueDate: string, today: string): DueCoverage {
  if (accounts.length === 0) return { state: 'no_account', dueDate: null, coveredUntil: null, stale: false };
  let until = today;
  for (const periods of accounts) {
    const reached = continuousUntil(periods, dueDate, today);
    if (reached === null || reached <= dueDate) return { state: 'not_covered', dueDate, coveredUntil: null, stale: false };
    if (reached < until) until = reached;
  }
  return { state: 'covered_until', dueDate, coveredUntil: until, stale: isStale(until, today) };
}

/** La peggiore tra più scadenze: prima quelle non coperte (la più vecchia), poi quella coperta per meno tempo. */
export function worstDueCoverage(accounts: ReadonlyArray<readonly StatementPeriod[]>, dueDates: readonly string[], today: string): DueCoverage {
  const rows = [...new Set(dueDates)].sort().map((dueDate) => dueDateCoverage(accounts, dueDate, today));
  const [first] = rows;
  if (first === undefined) throw new Error('Serve almeno una scadenza.');
  return (
    rows.find((row) => row.state !== 'covered_until') ??
    rows.reduce((worst, row) => ((row.coveredUntil ?? '') < (worst.coveredUntil ?? '') ? row : worst), first)
  );
}
