// Bilancio gestionale (puntata 60): conto economico per competenza e per cassa, saldi dei conti a fine mese, crediti e
// debiti aperti, confronto con l'anno prima. Tutto calcolato alla lettura e mai salvato (regola 1): codice puro, nessun
// database, rete o modello. Importi in centesimi esatti con arrotondamento half-up, solo euro nei totali (le altre
// valute contate a parte, mai convertite). Non è il bilancio civilistico, che resta del commercialista.
//
// Lo stesso euro non conta due volte: la competenza usa l'elenco unico delle spese (`composeExpenses`, puntata 59), la
// cassa divide ogni movimento in parti che sommano esattamente il suo importo (abbinata alle fatture, poi il resto) e
// lascia fuori i giroconti confermati.

import { roundHalfUp } from './commission-rules.js';
import { addDays, daysInMonth } from './deadline-rules.js';
import {
  composeExpenses,
  expenseCents,
  type ExpenseInvoiceSource,
  type ExpenseLine,
  type ExpenseManualSource,
  type ExpenseMovementSource,
  formatExpenseCents,
} from './expense-rules.js';
import { percentChange, percentShare, type RatioResult } from './finance-rules.js';

export const MANAGEMENT_CURRENCY = 'EUR';

/** Aliquote presunte ammesse per una categoria delle spese: le stesse di `VAT_RATES` dei contratti (una prova lo dice). */
export const PRESUMED_VAT_RATES = ['22', '10', '5', '4', '0'] as const;
export type PresumedVatRate = (typeof PRESUMED_VAT_RATES)[number];

/** Senza indicazione del proprietario: 22%, valore proposto e detto «presunto». */
export const DEFAULT_PRESUMED_VAT_RATE: PresumedVatRate = '22';

/** Le commissioni `fee` (PayPal) sono esenti per natura (art. 10, comma 1, n. 1, D.P.R. 633/1972), dal tipo del movimento. */
export const FEE_VAT_RATE: PresumedVatRate = '0';

/** Da dove viene l'aliquota di una riga di costo: fattura (IVA vera), proprietario, valore proposto, commissione. */
export const PRESUMED_RATE_SOURCES = ['owner', 'default', 'fee'] as const;
export type PresumedRateSource = (typeof PRESUMED_RATE_SOURCES)[number];

export const isPresumedVatRate = (value: string): value is PresumedVatRate => (PRESUMED_VAT_RATES as readonly string[]).includes(value);

/**
 * Imponibile presunto di un importo lordo: lordo ÷ (1 + aliquota), in centesimi half-up (in valore assoluto, il segno
 * resta). L'IVA presunta è la differenza (`presumedVat`), così imponibile più IVA danno sempre il lordo.
 */
export function presumedNet(gross: bigint, ratePercent: string | number): bigint {
  const rate = typeof ratePercent === 'number' ? ratePercent : Number(ratePercent);
  if (!Number.isInteger(rate) || rate < 0 || rate > 100) throw new RangeError(`Aliquota non valida: ${String(ratePercent).slice(0, 10)}`);
  if (rate === 0) return gross;
  return roundHalfUp(gross * 100n, BigInt(100 + rate));
}

export const presumedVat = (gross: bigint, ratePercent: string | number): bigint => gross - presumedNet(gross, ratePercent);

// ---------------------------------------------------------------------------------------------------------------
// Mesi
// ---------------------------------------------------------------------------------------------------------------

/** Dodici valori (gennaio–dicembre) e il totale dell'anno, come stringhe decimali dell'API. */
export interface MonthlyRow {
  months: string[];
  total: string;
}

const zeros = (): bigint[] => Array.from({ length: 12 }, () => 0n);

/** Mese (1–12) della data se cade nell'anno, altrimenti null. */
export function monthInYear(date: string, year: number): number | null {
  const prefix = `${String(year).padStart(4, '0')}-`;
  if (!date.startsWith(prefix)) return null;
  const month = Number(date.slice(5, 7));
  return month >= 1 && month <= 12 ? month : null;
}

class Accumulator {
  readonly months = zeros();
  count = 0;
  add(month: number, cents: bigint, counted = true): void {
    this.months[month - 1] = (this.months[month - 1] as bigint) + cents;
    if (counted) this.count += 1;
  }
  get total(): bigint {
    return this.months.reduce((sum, value) => sum + value, 0n);
  }
  row(): MonthlyRow {
    return { months: this.months.map(formatExpenseCents), total: formatExpenseCents(this.total) };
  }
}

const rowOf = (months: readonly bigint[]): MonthlyRow => ({
  months: months.map(formatExpenseCents),
  total: formatExpenseCents(months.reduce((sum, value) => sum + value, 0n)),
});

const rowCents = (row: MonthlyRow): bigint[] => row.months.map(expenseCents);

const compareNullableText = (a: string | null, b: string | null) =>
  a === b ? 0 : a === null ? 1 : b === null ? -1 : a.localeCompare(b, 'it');

// ---------------------------------------------------------------------------------------------------------------
// Conto economico per cassa
// ---------------------------------------------------------------------------------------------------------------

/** Voci della cassa: entrate e uscite per origine. */
export const CASH_INCOME_KEYS = ['matched_issued', 'other_income'] as const;
export const CASH_OUTFLOW_KEYS = ['matched_received', 'expense', 'fee', 'not_expense', 'unclassified'] as const;
export const CASH_LINE_KEYS = [...CASH_INCOME_KEYS, ...CASH_OUTFLOW_KEYS] as const;
export type CashLineKey = (typeof CASH_LINE_KEYS)[number];

/** Assegnazione di un abbinamento confermato del movimento a una rata (importo nella valuta della rata). */
export interface CashAllocation {
  direction: 'issued' | 'received';
  currency: string;
  /** Positivo. */
  amount: string;
}

/** Movimento di banca o PayPal (sempre in euro) come serve alla cassa. */
export interface CashMovement {
  id: string;
  accountId: string;
  bookingDate: string;
  /** Col segno: positivo in entrata. */
  amount: string;
  entryKind: 'transaction' | 'fee';
  /** Importo d'origine (PayPal in altra valuta), per le assegnazioni in quella valuta. */
  originalAmount: string | null;
  inConfirmedTransfer: boolean;
  /** Ultima versione della classificazione, se è un esito (un annullamento vale «nessuna»). */
  classification: { kind: 'expense'; category: string } | { kind: 'not_expense'; reason: string } | null;
  /** Categoria della spesa a mano non annullata pagata con questo movimento. */
  manualExpenseCategory: string | null;
  allocations: readonly CashAllocation[];
}

/** Una parte del movimento in una voce: `amount` nel verso della sua sezione (entrate o uscite), di norma positivo. */
export interface CashPart {
  key: CashLineKey;
  /** Categoria (voce `expense`) o motivo (voce `not_expense`). */
  sub: string | null;
  amount: bigint;
}

const abs = (value: bigint) => (value < 0n ? -value : value);

const isIncomeKey = (key: CashLineKey) => (CASH_INCOME_KEYS as readonly string[]).includes(key);

/**
 * Parte del movimento abbinata alle fatture, in euro e in valore assoluto, per verso della fattura. Le assegnazioni in
 * euro valgono per il loro importo; quelle in un'altra valuta (PayPal) in proporzione all'importo d'origine, half-up.
 * La somma non supera mai il movimento.
 */
export function matchedEuro(movement: Pick<CashMovement, 'amount' | 'originalAmount' | 'allocations'>): { issued: bigint; received: bigint } {
  const gross = abs(expenseCents(movement.amount));
  const original = movement.originalAmount === null ? null : abs(expenseCents(movement.originalAmount));
  let issued = 0n;
  let received = 0n;
  for (const allocation of movement.allocations) {
    const cents = abs(expenseCents(allocation.amount));
    const euro =
      allocation.currency === MANAGEMENT_CURRENCY ? cents : original !== null && original > 0n ? roundHalfUp(gross * cents, original) : cents;
    if (allocation.direction === 'issued') issued += euro;
    else received += euro;
  }
  // mai oltre il movimento: un eccesso (arrotondamenti delle valute) si toglie prima dalle ricevute, poi dalle emesse
  let excess = issued + received - gross;
  if (excess > 0n) {
    const fromReceived = received < excess ? received : excess;
    received -= fromReceived;
    excess -= fromReceived;
    issued -= excess;
  }
  return { issued, received };
}

/**
 * Divide un movimento nelle voci della cassa; le parti sommano esattamente il movimento (con il segno del verso della
 * sezione). Un giroconto confermato non entra (vuoto). Prima la parte abbinata alle fatture (emesse: incassi; ricevute:
 * pagamenti; una nota di credito col verso opposto riduce la voce), poi il resto: in entrata «altre entrate»; in uscita
 * la spesa a mano che paga, la classificazione (spesa per categoria, commissione, non spesa per motivo) oppure «da
 * classificare». Il resto di un'uscita abbinata in parte è sempre «da classificare» (non si classifica).
 */
export function cashParts(movement: CashMovement): CashPart[] {
  if (movement.inConfirmedTransfer) return [];
  const signed = expenseCents(movement.amount);
  if (signed === 0n) return [];
  const sign = signed < 0n ? -1n : 1n;
  const gross = abs(signed);
  const matched = matchedEuro(movement);
  const parts: CashPart[] = [];
  // importo nel verso della sezione: un'entrata è positiva tra le entrate, un'uscita è positiva tra le uscite
  const toSection = (key: CashLineKey, magnitude: bigint) => {
    const value = sign * magnitude;
    return isIncomeKey(key) ? value : -value;
  };
  if (matched.issued > 0n) parts.push({ key: 'matched_issued', sub: null, amount: toSection('matched_issued', matched.issued) });
  if (matched.received > 0n) parts.push({ key: 'matched_received', sub: null, amount: toSection('matched_received', matched.received) });
  const rest = gross - matched.issued - matched.received;
  if (rest <= 0n) return parts;
  if (sign > 0n) {
    parts.push({ key: 'other_income', sub: null, amount: rest });
    return parts;
  }
  const partial = matched.issued + matched.received > 0n;
  let key: CashLineKey = 'unclassified';
  let sub: string | null = null;
  if (!partial) {
    if (movement.manualExpenseCategory !== null) {
      key = 'expense';
      sub = movement.manualExpenseCategory;
    } else if (movement.classification?.kind === 'expense') {
      key = movement.entryKind === 'fee' ? 'fee' : 'expense';
      sub = movement.entryKind === 'fee' ? null : movement.classification.category;
    } else if (movement.classification?.kind === 'not_expense') {
      key = 'not_expense';
      sub = movement.classification.reason;
    }
  }
  parts.push({ key, sub, amount: rest });
  return parts;
}

export interface CashLine extends MonthlyRow {
  key: CashLineKey;
  /** Movimenti con una parte in questa voce (un movimento abbinato in parte conta in due voci). */
  movements: number;
}

export interface CashSubLine extends MonthlyRow {
  /** Categoria (spese) o motivo (non spese). */
  name: string;
  movements: number;
}

export interface CashResult {
  income: MonthlyRow;
  outflow: MonthlyRow;
  /** Entrate − uscite. */
  net: MonthlyRow;
  /** Le sette voci, sempre, nell'ordine di `CASH_LINE_KEYS`. */
  lines: CashLine[];
  /** Spese classificate e spese a mano col movimento, per categoria. */
  expenseCategories: CashSubLine[];
  /** «Non è una spesa», per motivo. */
  notExpenseReasons: CashSubLine[];
  /** Movimenti dell'anno considerati (fuori dai giroconti). */
  movements: number;
  /** Giroconti confermati lasciati fuori. */
  transferMovements: number;
  /** Uscite e entrate abbinate solo in parte: il resto è in «altre entrate» o «da classificare». */
  partiallyMatched: { movements: number; remainder: string };
}

/** Conto economico per cassa dell'anno, dalla data contabile dei movimenti. */
export function composeCash(movements: readonly CashMovement[], year: number): CashResult {
  const lines = new Map<CashLineKey, Accumulator>(CASH_LINE_KEYS.map((key) => [key, new Accumulator()]));
  const categories = new Map<string, Accumulator>();
  const reasons = new Map<string, Accumulator>();
  const income = zeros();
  const outflow = zeros();
  let considered = 0;
  let transfers = 0;
  let partialCount = 0;
  let remainder = 0n;
  for (const movement of movements) {
    const month = monthInYear(movement.bookingDate, year);
    if (month === null) continue;
    if (movement.inConfirmedTransfer) {
      transfers += 1;
      continue;
    }
    considered += 1;
    const parts = cashParts(movement);
    const matchedPart = parts.some((part) => part.key === 'matched_issued' || part.key === 'matched_received');
    const restPart = parts.find((part) => part.key === 'other_income' || part.key === 'unclassified');
    if (matchedPart && restPart) {
      partialCount += 1;
      remainder += restPart.amount;
    }
    for (const part of parts) {
      (lines.get(part.key) as Accumulator).add(month, part.amount);
      if (isIncomeKey(part.key)) income[month - 1] = (income[month - 1] as bigint) + part.amount;
      else outflow[month - 1] = (outflow[month - 1] as bigint) + part.amount;
      if (part.key === 'expense' && part.sub !== null) {
        const entry = categories.get(part.sub) ?? new Accumulator();
        entry.add(month, part.amount);
        categories.set(part.sub, entry);
      }
      if (part.key === 'not_expense' && part.sub !== null) {
        const entry = reasons.get(part.sub) ?? new Accumulator();
        entry.add(month, part.amount);
        reasons.set(part.sub, entry);
      }
    }
  }
  const sub = (map: Map<string, Accumulator>): CashSubLine[] =>
    [...map.entries()]
      .sort(([a], [b]) => a.localeCompare(b, 'it'))
      .map(([name, value]) => ({ name, movements: value.count, ...value.row() }));
  return {
    income: rowOf(income),
    outflow: rowOf(outflow),
    net: rowOf(income.map((value, index) => value - (outflow[index] as bigint))),
    lines: CASH_LINE_KEYS.map((key) => {
      const value = lines.get(key) as Accumulator;
      return { key, movements: value.count, ...value.row() };
    }),
    expenseCategories: sub(categories),
    notExpenseReasons: sub(reasons),
    movements: considered,
    transferMovements: transfers,
    partiallyMatched: { movements: partialCount, remainder: formatExpenseCents(remainder) },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Conto economico per competenza
// ---------------------------------------------------------------------------------------------------------------

/** Fattura o nota di credito emessa, come serve ai ricavi. */
export interface ManagementIssuedInvoice {
  id: string;
  documentType: 'invoice' | 'credit_note';
  issueDate: string;
  currency: string;
  /** Senza segno, come arriva. */
  netAmount: string;
  reversed: boolean;
  missing: boolean;
}

export interface CompetenceCostRow extends MonthlyRow {
  /** Null = «Da classificare» (fatture ricevute senza categoria). */
  category: string | null;
  lines: number;
  /** Righe con l'imponibile presunto (spese di banca, a mano, commissioni). */
  presumedLines: number;
}

export interface CompetenceResult {
  /** Imponibile delle emesse, note di credito sottratte. */
  revenue: MonthlyRow & { documents: number; creditNotes: number };
  /** Imponibile delle ricevute più l'imponibile presunto delle spese. */
  costs: MonthlyRow;
  costsFromInvoices: MonthlyRow & { documents: number };
  costsPresumed: MonthlyRow & { lines: number };
  /** IVA presunta scorporata dalle spese (informativa: non è un costo). */
  presumedVat: MonthlyRow;
  costCategories: CompetenceCostRow[];
  result: MonthlyRow;
  /** Risultato ÷ ricavi, una cifra half-up; null su ricavi zero o negativi. */
  margin: { months: RatioResult[]; total: RatioResult };
  /** Righe presunte per origine dell'aliquota. */
  presumed: { lines: number; ownerRate: number; defaultRate: number; fee: number };
  excluded: { issuedReversed: number; issuedMissing: number; receivedReversed: number; receivedMissing: number; droppedMovements: number };
  /** Documenti in un'altra valuta: contati, mai convertiti. */
  otherCurrencies: { direction: 'issued' | 'received'; currency: string; documents: number; net: string }[];
}

export interface CompetenceInput {
  year: number;
  issued: readonly ManagementIssuedInvoice[];
  expenseSources: {
    invoices: readonly ExpenseInvoiceSource[];
    movements: readonly ExpenseMovementSource[];
    manual: readonly ExpenseManualSource[];
  };
  /** Aliquota indicata dal proprietario per categoria (nome esatto); le altre al valore proposto. */
  categoryRates: ReadonlyMap<string, PresumedVatRate>;
}

/** Aliquota e sua origine per una riga di costo senza IVA nota (banca, mano, commissione). */
export function presumedRateFor(line: Pick<ExpenseLine, 'origin' | 'category'>, rates: ReadonlyMap<string, PresumedVatRate>): { rate: PresumedVatRate; source: PresumedRateSource } {
  if (line.origin === 'fee') return { rate: FEE_VAT_RATE, source: 'fee' };
  const owner = line.category === null ? undefined : rates.get(line.category);
  return owner === undefined ? { rate: DEFAULT_PRESUMED_VAT_RATE, source: 'default' } : { rate: owner, source: 'owner' };
}

/** Conto economico per competenza dell'anno, per mese della data del documento o della spesa. */
export function composeCompetence(input: CompetenceInput): CompetenceResult {
  const { year } = input;
  const revenue = new Accumulator();
  let creditNotes = 0;
  const excluded = { issuedReversed: 0, issuedMissing: 0, receivedReversed: 0, receivedMissing: 0, droppedMovements: 0 };
  const other = new Map<string, { direction: 'issued' | 'received'; currency: string; documents: number; net: bigint }>();
  const addOther = (direction: 'issued' | 'received', currency: string, net: bigint) => {
    const key = `${direction}:${currency}`;
    const entry = other.get(key) ?? { direction, currency, documents: 0, net: 0n };
    entry.documents += 1;
    entry.net += net;
    other.set(key, entry);
  };
  for (const invoice of input.issued) {
    const month = monthInYear(invoice.issueDate, year);
    if (month === null) continue;
    if (invoice.reversed) {
      excluded.issuedReversed += 1;
      continue;
    }
    if (invoice.missing) {
      excluded.issuedMissing += 1;
      continue;
    }
    const net = expenseCents(invoice.netAmount) * (invoice.documentType === 'credit_note' ? -1n : 1n);
    if (invoice.currency !== MANAGEMENT_CURRENCY) {
      addOther('issued', invoice.currency, net);
      continue;
    }
    if (invoice.documentType === 'credit_note') creditNotes += 1;
    revenue.add(month, net);
  }

  const inYear = (date: string) => monthInYear(date, year) !== null;
  const { lines, exclusions } = composeExpenses({
    invoices: input.expenseSources.invoices.filter((item) => inYear(item.issueDate)),
    movements: input.expenseSources.movements.filter((item) => inYear(item.bookingDate)),
    manual: input.expenseSources.manual.filter((item) => inYear(item.spentOn)),
  });
  excluded.receivedReversed = exclusions.reversedDocuments;
  excluded.receivedMissing = exclusions.missingDocuments;
  excluded.droppedMovements = exclusions.droppedMovements;

  const fromInvoices = new Accumulator();
  const presumedNetAcc = new Accumulator();
  const presumedVatAcc = zeros();
  const categories = new Map<string | null, { acc: Accumulator; presumed: number }>();
  const presumed = { lines: 0, ownerRate: 0, defaultRate: 0, fee: 0 };
  for (const line of lines) {
    const month = monthInYear(line.date, year) as number;
    if (line.currency !== MANAGEMENT_CURRENCY) {
      addOther('received', line.currency, line.netAmount === null ? expenseCents(line.totalAmount) : expenseCents(line.netAmount));
      continue;
    }
    let net: bigint;
    let isPresumed = false;
    if (line.origin === 'invoice') {
      net = expenseCents(line.netAmount ?? line.totalAmount);
      fromInvoices.add(month, net);
    } else {
      const gross = expenseCents(line.totalAmount);
      const { rate, source } = presumedRateFor(line, input.categoryRates);
      net = presumedNet(gross, rate);
      presumedNetAcc.add(month, net);
      presumedVatAcc[month - 1] = (presumedVatAcc[month - 1] as bigint) + (gross - net);
      presumed.lines += 1;
      if (source === 'owner') presumed.ownerRate += 1;
      else if (source === 'default') presumed.defaultRate += 1;
      else presumed.fee += 1;
      isPresumed = true;
    }
    const entry = categories.get(line.category) ?? { acc: new Accumulator(), presumed: 0 };
    entry.acc.add(month, net);
    if (isPresumed) entry.presumed += 1;
    categories.set(line.category, entry);
  }

  const costs = fromInvoices.months.map((value, index) => value + (presumedNetAcc.months[index] as bigint));
  const result = revenue.months.map((value, index) => value - (costs[index] as bigint));
  const margin = {
    months: result.map((value, index) => percentShare(value, revenue.months[index] as bigint)),
    total: percentShare(
      result.reduce((sum, value) => sum + value, 0n),
      revenue.total,
    ),
  };
  return {
    revenue: { ...revenue.row(), documents: revenue.count, creditNotes },
    costs: rowOf(costs),
    costsFromInvoices: { ...fromInvoices.row(), documents: fromInvoices.count },
    costsPresumed: { ...presumedNetAcc.row(), lines: presumedNetAcc.count },
    presumedVat: rowOf(presumedVatAcc),
    costCategories: [...categories.entries()]
      .sort(([a], [b]) => compareNullableText(a, b))
      .map(([category, value]) => ({ category, lines: value.acc.count, presumedLines: value.presumed, ...value.acc.row() })),
    result: rowOf(result),
    margin,
    presumed,
    excluded,
    otherCurrencies: [...other.values()]
      .sort((a, b) => (a.direction === b.direction ? (a.currency < b.currency ? -1 : a.currency > b.currency ? 1 : 0) : a.direction === 'issued' ? -1 : 1))
      .map((entry) => ({ direction: entry.direction, currency: entry.currency, documents: entry.documents, net: formatExpenseCents(entry.net) })),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Copertura degli estratti e saldi a fine mese
// ---------------------------------------------------------------------------------------------------------------

/**
 * Copertura di un mese per un conto: `covered` ogni giorno (fino a oggi, nel mese in corso) è in un estratto caricato,
 * `partial` solo alcuni, `none` nessuno, `future` il mese non è ancora cominciato. Un mese scoperto non vale zero.
 */
export const COVERAGE_STATES = ['covered', 'partial', 'none', 'future'] as const;
export type CoverageState = (typeof COVERAGE_STATES)[number];

export interface StatementPeriod {
  from: string;
  to: string;
}

const monthStart = (year: number, month: number) => `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-01`;
export const monthEnd = (year: number, month: number) =>
  `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(daysInMonth(year, month)).padStart(2, '0')}`;

/** Copertura del mese per un conto, dai periodi dei suoi caricamenti; `today` nel fuso Europe/Rome. */
export function monthCoverage(periods: readonly StatementPeriod[], year: number, month: number, today: string): CoverageState {
  const start = monthStart(year, month);
  if (start > today) return 'future';
  const lastDay = monthEnd(year, month);
  const end = lastDay < today ? lastDay : today;
  let covered = 0;
  let total = 0;
  for (let day = start; day <= end; day = addDays(day, 1)) {
    total += 1;
    if (periods.some((period) => period.from <= day && day <= period.to)) covered += 1;
  }
  if (covered === 0) return 'none';
  return covered === total ? 'covered' : 'partial';
}

/** Copertura di un mese su tutti i conti: coperto solo se lo sono tutti; nessun conto ⇒ `none`. */
export function overallCoverage(states: readonly CoverageState[]): CoverageState {
  if (states.length === 0) return 'none';
  if (states.every((state) => state === 'future')) return 'future';
  if (states.every((state) => state === 'covered')) return 'covered';
  if (states.every((state) => state === 'none' || state === 'future')) return 'none';
  return 'partial';
}

/** Perché un saldo vale null. */
export const BALANCE_REASONS = ['NO_COVERING_STATEMENT', 'MONTH_NOT_ENDED'] as const;
export type BalanceReason = (typeof BALANCE_REASONS)[number];

/** Caricamento di un estratto con i suoi saldi (null se il file non li porta). */
export interface StatementBalanceSource {
  importId: string;
  periodFrom: string;
  periodTo: string;
  closingBalance: string | null;
  uploadedAt: string;
}

/** Somma dei movimenti di un conto in un giorno contabile (giroconti compresi: il saldo è del conto). */
export interface DailyMovementSum {
  date: string;
  amount: string;
}

export interface BalanceCell {
  balance: string | null;
  reason: BalanceReason | null;
  /** Caricamento da cui viene il saldo. */
  importId: string | null;
}

/**
 * Saldo di un conto alla fine del giorno `date`, da un caricamento con i saldi che copre quella data (dal giorno prima
 * dell'inizio, che è il saldo iniziale, all'ultimo giorno): saldo finale del caricamento meno i movimenti del conto dopo
 * `date` fino alla fine del suo periodo. Tra più caricamenti vale quello che finisce prima (meno movimenti da togliere),
 * poi il più recente. Senza un caricamento così ⇒ null con il motivo.
 */
export function balanceAt(date: string, statements: readonly StatementBalanceSource[], daily: readonly DailyMovementSum[]): BalanceCell {
  const covering = statements
    .filter((s) => s.closingBalance !== null && addDays(s.periodFrom, -1) <= date && date <= s.periodTo)
    .sort((a, b) =>
      a.periodTo !== b.periodTo ? (a.periodTo < b.periodTo ? -1 : 1) : a.uploadedAt !== b.uploadedAt ? (a.uploadedAt > b.uploadedAt ? -1 : 1) : a.importId < b.importId ? -1 : 1,
    );
  const chosen = covering[0];
  if (!chosen) return { balance: null, reason: 'NO_COVERING_STATEMENT', importId: null };
  let balance = expenseCents(chosen.closingBalance as string);
  for (const day of daily) {
    if (day.date > date && day.date <= chosen.periodTo) balance -= expenseCents(day.amount);
  }
  return { balance: formatExpenseCents(balance), reason: null, importId: chosen.importId };
}

export interface AccountBalanceSource {
  accountId: string;
  statements: readonly StatementBalanceSource[];
  daily: readonly DailyMovementSum[];
}

export interface MonthEndBalances {
  accounts: { accountId: string; months: BalanceCell[] }[];
  /** Totale del mese solo se tutti i conti hanno il saldo; altrimenti null con i conti che mancano. */
  total: { balance: string | null; reason: BalanceReason | null; missingAccountIds: string[] }[];
}

/** Saldi a fine mese di ogni conto e in totale; un mese non ancora finito ⇒ null `MONTH_NOT_ENDED`. */
export function monthEndBalances(accounts: readonly AccountBalanceSource[], year: number, today: string): MonthEndBalances {
  const perAccount = accounts.map((account) => ({
    accountId: account.accountId,
    months: Array.from({ length: 12 }, (_, index): BalanceCell => {
      const end = monthEnd(year, index + 1);
      if (end >= today) return { balance: null, reason: 'MONTH_NOT_ENDED', importId: null };
      return balanceAt(end, account.statements, account.daily);
    }),
  }));
  const total = Array.from({ length: 12 }, (_, index) => {
    if (monthEnd(year, index + 1) >= today) return { balance: null, reason: 'MONTH_NOT_ENDED' as BalanceReason, missingAccountIds: [] };
    const missing = perAccount.filter((account) => account.months[index]?.balance === null).map((account) => account.accountId);
    if (missing.length > 0 || perAccount.length === 0) {
      return { balance: null, reason: 'NO_COVERING_STATEMENT' as BalanceReason, missingAccountIds: missing };
    }
    const sum = perAccount.reduce((acc, account) => acc + expenseCents(account.months[index]?.balance as string), 0n);
    return { balance: formatExpenseCents(sum), reason: null, missingAccountIds: [] };
  });
  return { accounts: perAccount, total };
}

// ---------------------------------------------------------------------------------------------------------------
// Crediti e debiti aperti
// ---------------------------------------------------------------------------------------------------------------

/**
 * Residuo aperto di un documento non stornato: una rata non pagata (con la scadenza) oppure, per un documento senza
 * nessuna rata, il totale (`dueDate` null, mai scaduto).
 */
export interface OpenItem {
  invoiceId: string;
  direction: 'issued' | 'received';
  documentType: 'invoice' | 'credit_note';
  currency: string;
  dueDate: string | null;
  /** Senza segno; il segno della nota di credito lo mette la regola. */
  amount: string;
  missing: boolean;
}

export interface OpenPosition {
  /** Residuo in euro, note di credito sottratte. */
  open: string;
  /** Parte scaduta: rate con la scadenza prima di oggi (il giorno della scadenza non è scaduto). */
  overdue: string;
  documents: number;
  overdueDocuments: number;
  installments: number;
  /** Documenti senza rate: il totale è il residuo, senza scadenza. */
  withoutInstallments: { documents: number; amount: string };
  otherCurrencies: { currency: string; documents: number; amount: string }[];
  /** Documenti non più presenti in Fatture in Cloud: esclusi, contati. */
  missingDocuments: number;
}

/** Crediti (fatture emesse) e debiti (ricevute) aperti a `today`. */
export function composeOpenPositions(items: readonly OpenItem[], today: string): { receivables: OpenPosition; payables: OpenPosition } {
  const build = (direction: 'issued' | 'received'): OpenPosition => {
    let open = 0n;
    let overdue = 0n;
    let installments = 0;
    let withoutDocs = 0;
    let withoutAmount = 0n;
    const documents = new Set<string>();
    const overdueDocuments = new Set<string>();
    const missing = new Set<string>();
    const other = new Map<string, { documents: Set<string>; amount: bigint }>();
    for (const item of items) {
      if (item.direction !== direction) continue;
      if (item.missing) {
        missing.add(item.invoiceId);
        continue;
      }
      const cents = expenseCents(item.amount) * (item.documentType === 'credit_note' ? -1n : 1n);
      if (item.currency !== MANAGEMENT_CURRENCY) {
        const entry = other.get(item.currency) ?? { documents: new Set<string>(), amount: 0n };
        entry.documents.add(item.invoiceId);
        entry.amount += cents;
        other.set(item.currency, entry);
        continue;
      }
      documents.add(item.invoiceId);
      open += cents;
      if (item.dueDate === null) {
        withoutDocs += 1;
        withoutAmount += cents;
        continue;
      }
      installments += 1;
      if (item.dueDate < today) {
        overdue += cents;
        overdueDocuments.add(item.invoiceId);
      }
    }
    return {
      open: formatExpenseCents(open),
      overdue: formatExpenseCents(overdue),
      documents: documents.size,
      overdueDocuments: overdueDocuments.size,
      installments,
      withoutInstallments: { documents: withoutDocs, amount: formatExpenseCents(withoutAmount) },
      otherCurrencies: [...other.entries()]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([currency, entry]) => ({ currency, documents: entry.documents.size, amount: formatExpenseCents(entry.amount) })),
      missingDocuments: missing.size,
    };
  };
  return { receivables: build('issued'), payables: build('received') };
}

// ---------------------------------------------------------------------------------------------------------------
// Confronto con l'anno prima
// ---------------------------------------------------------------------------------------------------------------

export const COMPARISON_KEYS = ['revenue', 'costs', 'result', 'cash_income', 'cash_outflow', 'cash_net'] as const;
export type ComparisonKey = (typeof COMPARISON_KEYS)[number];

export type YearTotals = Record<ComparisonKey, string>;

export interface ComparisonRow {
  key: ComparisonKey;
  current: string;
  previous: string;
  /** Adesso − anno prima. */
  difference: string;
  /** Variazione percentuale sull'anno prima; null sulla base zero o negativa. */
  change: RatioResult;
}

export function yearTotals(competence: CompetenceResult, cash: CashResult): YearTotals {
  return {
    revenue: competence.revenue.total,
    costs: competence.costs.total,
    result: competence.result.total,
    cash_income: cash.income.total,
    cash_outflow: cash.outflow.total,
    cash_net: cash.net.total,
  };
}

export function compareYears(current: YearTotals, previous: YearTotals): ComparisonRow[] {
  return COMPARISON_KEYS.map((key) => {
    const now = expenseCents(current[key]);
    const before = expenseCents(previous[key]);
    return { key, current: current[key], previous: previous[key], difference: formatExpenseCents(now - before), change: percentChange(now, before) };
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Tutto l'anno
// ---------------------------------------------------------------------------------------------------------------

export interface ManagementYear {
  competence: CompetenceResult;
  cash: CashResult;
  /** Uscite ancora da classificare (la voce `unclassified` della cassa): non entrano nei costi, si contano. */
  unclassifiedOutflows: MonthlyRow & { movements: number };
}

/** Competenza e cassa dello stesso anno sugli stessi dati. */
export function composeManagementYear(input: CompetenceInput & { movements: readonly CashMovement[] }): ManagementYear {
  const cash = composeCash(input.movements, input.year);
  const competence = composeCompetence(input);
  const unclassified = cash.lines.find((line) => line.key === 'unclassified') as CashLine;
  return {
    competence,
    cash,
    unclassifiedOutflows: { months: unclassified.months, total: unclassified.total, movements: unclassified.movements },
  };
}

/** Somma di righe mensili (per i controlli e i totali): centesimi esatti. */
export function sumRows(rows: readonly MonthlyRow[]): MonthlyRow {
  const months = zeros();
  for (const row of rows) {
    rowCents(row).forEach((value, index) => {
      months[index] = (months[index] as bigint) + value;
    });
  }
  return rowOf(months);
}
