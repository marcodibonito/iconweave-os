import type { InitiativeStatus } from './initiative-rules.js';

// Diario delle iniziative (migrazione 0044; baseline v3.2 sezione 16: costo massimo e limiti di consumo; sezione 19: il
// consuntivo confronta costi e plafond). Regole pure: tipi delle voci, stati in cui il diario è aperto, totale speso
// (spese meno storni) e residuo rispetto al costo massimo, differenza tra il costo dichiarato nel consuntivo e il totale
// del diario. Tutto in centesimi interi esatti, mai virgola mobile; calcolato alla lettura e mai salvato (regola 1).
// Le stesse regole di forma le impone il database; qui servono all'API e all'interfaccia.

/** Nota di avanzamento, risultato (con fonte e certezza), spesa già sostenuta, storno di una spesa. */
export const INITIATIVE_JOURNAL_KINDS = ['note', 'finding', 'expense', 'expense_reversal'] as const;
export type InitiativeJournalKind = (typeof INITIATIVE_JOURNAL_KINDS)[number];

/** Stati in cui il diario si scrive: dall'autorizzazione alla revisione (come il trigger della 0044). */
export const INITIATIVE_JOURNAL_OPEN_STATUSES: readonly InitiativeStatus[] = ['AUTHORIZED', 'IN_PROGRESS', 'BLOCKED', 'UNDER_REVIEW'];

/** Tetti di lunghezza (uguali ai CHECK del database). */
export const INITIATIVE_JOURNAL_LIMITS = Object.freeze({ text: 2000, source: 500 });

export const isInitiativeJournalOpen = (status: InitiativeStatus): boolean => INITIATIVE_JOURNAL_OPEN_STATUSES.includes(status);

export class InitiativeJournalRuleError extends Error {
  readonly code = 'INITIATIVE_JOURNAL_AMOUNT_INVALID';
}

const AMOUNT = /^(-?)(\d{1,12})(?:\.(\d{1,2}))?$/;

/** Importo decimale («1250.5», «-30.00») in centesimi esatti; altrimenti un errore. */
function cents(value: string): bigint {
  const match = AMOUNT.exec(value.trim());
  if (!match) throw new InitiativeJournalRuleError(`Importo non valido: ${value.slice(0, 40)}`);
  const magnitude = BigInt(match[2] as string) * 100n + BigInt((match[3] ?? '').padEnd(2, '0'));
  return match[1] === '-' ? -magnitude : magnitude;
}

/** Centesimi in stringa decimale con due cifre («-30.00», «1250.50»), come gli importi dell'API. */
function decimal(value: bigint): string {
  const negative = value < 0n;
  const magnitude = negative ? -value : value;
  return `${negative ? '-' : ''}${magnitude / 100n}.${(magnitude % 100n).toString().padStart(2, '0')}`;
}

/** Ciò che serve sapere di una voce per il totale: il tipo e l'importo (solo spese e storni ne hanno uno). */
export interface InitiativeSpendingEntry {
  kind: InitiativeJournalKind;
  amountEur: string | null;
}

/** Totali già sommati (per esempio da una lettura aggregata del database). */
export interface InitiativeSpendingTotals {
  maxCostEur: string | null;
  /** Somma delle spese, stornate comprese. */
  expensesEur: string;
  /** Somma degli storni. */
  reversalsEur: string;
  expenseCount: number;
  reversedCount: number;
}

export interface InitiativeSpending {
  /** Speso: spese meno storni. */
  spentEur: string;
  expensesEur: string;
  reversalsEur: string;
  maxCostEur: string | null;
  /** Costo massimo meno speso; null senza costo massimo; negativo se superato. */
  remainingEur: string | null;
  /** Speso oltre il costo massimo (confronto stretto: uguale non è oltre). */
  overMaxCost: boolean;
  /** Spese registrate, stornate comprese. */
  expenseCount: number;
  /** Spese stornate. */
  reversedCount: number;
}

/** Totale speso e residuo da totali già sommati. */
export function spendingFromTotals(totals: InitiativeSpendingTotals): InitiativeSpending {
  const spent = cents(totals.expensesEur) - cents(totals.reversalsEur);
  const max = totals.maxCostEur === null ? null : cents(totals.maxCostEur);
  return {
    spentEur: decimal(spent),
    expensesEur: decimal(cents(totals.expensesEur)),
    reversalsEur: decimal(cents(totals.reversalsEur)),
    maxCostEur: max === null ? null : decimal(max),
    remainingEur: max === null ? null : decimal(max - spent),
    overMaxCost: max !== null && spent > max,
    expenseCount: totals.expenseCount,
    reversedCount: totals.reversedCount,
  };
}

/**
 * Totale speso del diario: somma delle spese meno quella degli storni, in centesimi esatti; residuo rispetto al costo
 * massimo (null senza, negativo ammesso) e costo massimo superato con il confronto stretto. Note e risultati non contano.
 */
export function computeInitiativeSpending(input: {
  maxCostEur: string | null;
  entries: readonly InitiativeSpendingEntry[];
}): InitiativeSpending {
  let expenses = 0n;
  let reversals = 0n;
  let expenseCount = 0;
  let reversedCount = 0;
  for (const entry of input.entries) {
    if (entry.kind !== 'expense' && entry.kind !== 'expense_reversal') continue;
    if (entry.amountEur === null) throw new InitiativeJournalRuleError('Spesa o storno senza importo');
    const amount = cents(entry.amountEur);
    if (amount <= 0n) throw new InitiativeJournalRuleError('Spesa o storno con importo non positivo');
    if (entry.kind === 'expense') {
      expenses += amount;
      expenseCount += 1;
    } else {
      reversals += amount;
      reversedCount += 1;
    }
  }
  return spendingFromTotals({
    maxCostEur: input.maxCostEur,
    expensesEur: decimal(expenses),
    reversalsEur: decimal(reversals),
    expenseCount,
    reversedCount,
  });
}

export interface ReportCostDifference {
  /** Costo dichiarato meno totale del diario: positivo se dichiarato di più, negativo se di meno. */
  differenceEur: string;
  matches: boolean;
}

/** Differenza esatta tra il costo effettivo dichiarato nel consuntivo e il totale del diario. */
export function reportCostDifference(declaredEur: string, journalTotalEur: string): ReportCostDifference {
  const difference = cents(declaredEur) - cents(journalTotalEur);
  return { differenceEur: decimal(difference), matches: difference === 0n };
}
