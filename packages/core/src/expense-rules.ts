// Spese dell'azienda (puntata 59): un solo elenco, calcolato alla lettura e mai salvato, che unisce tre origini senza
// doppioni:
//   - le fatture e le spese ricevute lette da Fatture in Cloud (note di credito sottratte; documenti stornati e non più
//     presenti esclusi, come nel cruscotto, e contati a parte), con imponibile, IVA e totale come arrivano;
//   - le uscite di un conto bancario o PayPal classificate come spesa dal proprietario (importo in valore assoluto, IVA
//     non nota), e le commissioni `fee` classificate;
//   - le spese inserite a mano con il riferimento della ricevuta.
// Una regola qui non sceglie mai una categoria: la categoria la sceglie il proprietario (o arriva da Fatture in Cloud).
// Importi in centesimi esatti, solo euro nei totali (le altre valute contate a parte). Codice puro: nessun database,
// rete o modello; controparti e testi sono dati personali e qui restano dati.

import { romeDate } from './deadline-rules.js';

/** Origine di una riga dell'elenco. */
export const EXPENSE_ORIGINS = ['invoice', 'bank', 'fee', 'manual'] as const;
export type ExpenseOrigin = (typeof EXPENSE_ORIGINS)[number];

/** Esiti della classificazione di un'uscita; `cancelled` riporta il movimento a «da classificare». */
export const EXPENSE_CLASSIFICATION_OUTCOMES = ['expense', 'not_expense'] as const;
export type ExpenseClassificationOutcome = (typeof EXPENSE_CLASSIFICATION_OUTCOMES)[number];
export const EXPENSE_CLASSIFICATION_KINDS = ['expense', 'not_expense', 'cancelled'] as const;
export type ExpenseClassificationKind = (typeof EXPENSE_CLASSIFICATION_KINDS)[number];

/** Tetti dei testi (uguali ai CHECK della migrazione 0058). */
export const EXPENSE_TEXT_LIMITS = Object.freeze({
  category: 200,
  note: 500,
  reason: 500,
  counterparty: 200,
  description: 500,
  receiptNumber: 100,
  receiptIssuer: 200,
});

/** Movimenti al più in una classificazione in blocco. */
export const EXPENSE_BATCH_MAX = 50;

/**
 * Perché un movimento non si classifica: in entrata (o a zero), in un giroconto confermato, abbinato a una fattura (lì
 * la spesa è la fattura), pagamento di una spesa inserita a mano (la spesa è quella).
 */
export const EXPENSE_CLASSIFICATION_BLOCKERS = [
  'MOVEMENT_NOT_OUTGOING',
  'MOVEMENT_IN_TRANSFER',
  'MOVEMENT_MATCHED',
  'MOVEMENT_PAYS_MANUAL_EXPENSE',
] as const;
export type ExpenseClassificationBlocker = (typeof EXPENSE_CLASSIFICATION_BLOCKERS)[number];

/**
 * Perché un movimento non è il pagamento di una spesa a mano: oltre ai motivi della classificazione, una commissione,
 * un importo diverso, una valuta diversa dall'euro, un movimento già classificato (spesa o non spesa).
 */
export const MANUAL_EXPENSE_PAYMENT_BLOCKERS = [
  ...EXPENSE_CLASSIFICATION_BLOCKERS,
  'MOVEMENT_IS_FEE',
  'AMOUNT_MISMATCH',
  'CURRENCY_NOT_EUR',
  'MOVEMENT_CLASSIFIED',
] as const;
export type ManualExpensePaymentBlocker = (typeof MANUAL_EXPENSE_PAYMENT_BLOCKERS)[number];

/** Ciò che serve sapere di un movimento per classificarlo. */
export interface ClassifiableMovement {
  /** Importo col segno («-12.50»). */
  amount: string;
  entryKind: 'transaction' | 'fee';
  currency: string;
  inConfirmedTransfer: boolean;
  /** Ha un'assegnazione di un abbinamento confermato a una fattura. */
  matchedToInvoice: boolean;
  /** È il movimento di pagamento di una spesa a mano non annullata. */
  paysManualExpense: boolean;
}

const AMOUNT = /^(-?)(\d{1,14})(?:\.(\d{1,2}))?$/;

export class ExpenseRuleError extends Error {
  readonly code = 'EXPENSE_AMOUNT_INVALID';
}

/** Importo decimale («-12.5», «30.00») in centesimi esatti; altrimenti un errore. */
export function expenseCents(value: string): bigint {
  const match = AMOUNT.exec(value.trim());
  if (!match) throw new ExpenseRuleError(`Importo non valido: ${value.slice(0, 40)}`);
  const magnitude = BigInt(match[2] as string) * 100n + BigInt((match[3] ?? '').padEnd(2, '0'));
  return match[1] === '-' && magnitude !== 0n ? -magnitude : magnitude;
}

/** Centesimi in stringa decimale con due cifre («-30.00», «1250.50»), come gli importi dell'API. */
export function formatExpenseCents(value: bigint): string {
  const negative = value < 0n;
  const magnitude = negative ? -value : value;
  return `${negative ? '-' : ''}${magnitude / 100n}.${(magnitude % 100n).toString().padStart(2, '0')}`;
}

/** Motivi per cui il movimento non si classifica; vuoto ⇒ si classifica (spesa o non spesa). */
export function classificationBlockers(movement: ClassifiableMovement): ExpenseClassificationBlocker[] {
  const blockers: ExpenseClassificationBlocker[] = [];
  if (expenseCents(movement.amount) >= 0n) blockers.push('MOVEMENT_NOT_OUTGOING');
  if (movement.inConfirmedTransfer) blockers.push('MOVEMENT_IN_TRANSFER');
  if (movement.matchedToInvoice) blockers.push('MOVEMENT_MATCHED');
  if (movement.paysManualExpense) blockers.push('MOVEMENT_PAYS_MANUAL_EXPENSE');
  return blockers;
}

/**
 * Motivi per cui il movimento non è il pagamento di una spesa a mano di `amountEur` (positivo): un'uscita lorda in euro
 * dello stesso importo, non classificata, non abbinata, fuori dai giroconti e non già usata da un'altra spesa.
 */
export function manualExpensePaymentBlockers(
  movement: ClassifiableMovement & { classified: boolean },
  amountEur: string,
): ManualExpensePaymentBlocker[] {
  const blockers: ManualExpensePaymentBlocker[] = [...classificationBlockers(movement)];
  if (movement.entryKind !== 'transaction') blockers.push('MOVEMENT_IS_FEE');
  if (movement.currency !== 'EUR') blockers.push('CURRENCY_NOT_EUR');
  if (-expenseCents(movement.amount) !== expenseCents(amountEur)) blockers.push('AMOUNT_MISMATCH');
  if (movement.classified) blockers.push('MOVEMENT_CLASSIFIED');
  return blockers;
}

/** Il giorno di una spesa a mano non è nel futuro nel fuso Europe/Rome. */
export function expenseDateAllowed(spentOn: string, now: Date): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(spentOn) && spentOn <= romeDate(now);
}

// ---------------------------------------------------------------------------------------------------------------
// Elenco unico
// ---------------------------------------------------------------------------------------------------------------

/** Documento ricevuto da Fatture in Cloud (fattura o spesa, nota di credito) come serve all'elenco. */
export interface ExpenseInvoiceSource {
  id: string;
  documentType: 'invoice' | 'credit_note';
  number: string;
  issueDate: string;
  currency: string;
  /** Importi senza segno come arrivano; il segno della nota di credito lo mette la regola. */
  netAmount: string;
  vatAmount: string;
  totalAmount: string;
  /** Categoria di Fatture in Cloud, null se il documento non la porta («Da classificare»). */
  category: string | null;
  supplierId: string | null;
  counterpartyName: string | null;
  /** Tutte le rate non rimosse stornate (vista `invoice_balances`): escluso. */
  reversed: boolean;
  /** Non più presente in Fatture in Cloud (`missing_since`): escluso. */
  missing: boolean;
}

/** Uscita bancaria o PayPal (o commissione) classificata come spesa. */
export interface ExpenseMovementSource {
  id: string;
  entryKind: 'transaction' | 'fee';
  bookingDate: string;
  /** Importo col segno, negativo. */
  amount: string;
  currency: string;
  category: string;
  counterpartyName: string | null;
  note: string | null;
  accountId: string;
  /** Difese contro i doppioni: un movimento così non entra (lo conta `dropped`). */
  inConfirmedTransfer: boolean;
  matchedToInvoice: boolean;
}

/** Spesa inserita a mano (non annullata). */
export interface ExpenseManualSource {
  id: string;
  spentOn: string;
  /** Positivo, in euro. */
  amount: string;
  category: string;
  counterparty: string;
  description: string;
  /** Movimento di pagamento collegato: quel movimento non entra a parte. */
  bankTransactionId: string | null;
}

/** Una riga dell'elenco. `totalAmount` col segno: le note di credito sono negative (sottratte). */
export interface ExpenseLine {
  /** Chiave unica: origine e identificativo d'origine. */
  key: string;
  origin: ExpenseOrigin;
  sourceId: string;
  date: string;
  counterpartyName: string | null;
  supplierId: string | null;
  /** Null solo per una fattura senza categoria («Da classificare»). */
  category: string | null;
  currency: string;
  /** Solo per le fatture (IVA nota); null per movimenti e spese a mano. */
  netAmount: string | null;
  vatAmount: string | null;
  totalAmount: string;
  description: string | null;
  documentType: 'invoice' | 'credit_note' | null;
  /** Numero del documento (fatture) o null. */
  number: string | null;
  /** Movimento collegato (spese a mano con il pagamento, uscite classificate). */
  bankTransactionId: string | null;
  accountId: string | null;
}

/** Documenti e movimenti lasciati fuori dall'elenco, contati. */
export interface ExpenseExclusions {
  /** Documenti stornati (tutte le rate non rimosse stornate). */
  reversedDocuments: number;
  /** Documenti non più presenti in Fatture in Cloud. */
  missingDocuments: number;
  /** Movimenti classificati come spesa ma in un giroconto o abbinati o pagamento di una spesa a mano: mai contati due volte. */
  droppedMovements: number;
}

const negate = (value: string) => formatExpenseCents(-expenseCents(value));
const absolute = (value: string) => {
  const cents = expenseCents(value);
  return formatExpenseCents(cents < 0n ? -cents : cents);
};

/**
 * Compone l'elenco unico dalle tre origini, senza doppioni: ogni euro compare una volta sola. Un movimento classificato
 * che è anche in un giroconto confermato, abbinato a una fattura o collegato a una spesa a mano non entra (la spesa è la
 * fattura, la spesa a mano, oppure non è una spesa). Ordine: dalla data più recente, poi per chiave.
 */
export function composeExpenses(input: {
  invoices: readonly ExpenseInvoiceSource[];
  movements: readonly ExpenseMovementSource[];
  manual: readonly ExpenseManualSource[];
}): { lines: ExpenseLine[]; exclusions: ExpenseExclusions } {
  const exclusions: ExpenseExclusions = { reversedDocuments: 0, missingDocuments: 0, droppedMovements: 0 };
  const lines: ExpenseLine[] = [];
  const seen = new Set<string>();
  const push = (line: ExpenseLine) => {
    if (seen.has(line.key)) return;
    seen.add(line.key);
    lines.push(line);
  };
  for (const invoice of input.invoices) {
    if (invoice.reversed) {
      exclusions.reversedDocuments++;
      continue;
    }
    if (invoice.missing) {
      exclusions.missingDocuments++;
      continue;
    }
    const credit = invoice.documentType === 'credit_note';
    const signed = (value: string) => (credit ? negate(value) : formatExpenseCents(expenseCents(value)));
    push({
      key: `invoice:${invoice.id}`,
      origin: 'invoice',
      sourceId: invoice.id,
      date: invoice.issueDate,
      counterpartyName: invoice.counterpartyName,
      supplierId: invoice.supplierId,
      category: invoice.category,
      currency: invoice.currency,
      netAmount: signed(invoice.netAmount),
      vatAmount: signed(invoice.vatAmount),
      totalAmount: signed(invoice.totalAmount),
      description: null,
      documentType: invoice.documentType,
      number: invoice.number,
      bankTransactionId: null,
      accountId: null,
    });
  }
  const paidByManual = new Set(input.manual.map((m) => m.bankTransactionId).filter((id): id is string => id !== null));
  for (const manual of input.manual) {
    push({
      key: `manual:${manual.id}`,
      origin: 'manual',
      sourceId: manual.id,
      date: manual.spentOn,
      counterpartyName: manual.counterparty,
      supplierId: null,
      category: manual.category,
      currency: 'EUR',
      netAmount: null,
      vatAmount: null,
      totalAmount: absolute(manual.amount),
      description: manual.description,
      documentType: null,
      number: null,
      bankTransactionId: manual.bankTransactionId,
      accountId: null,
    });
  }
  for (const movement of input.movements) {
    if (
      movement.inConfirmedTransfer ||
      movement.matchedToInvoice ||
      paidByManual.has(movement.id) ||
      expenseCents(movement.amount) >= 0n
    ) {
      exclusions.droppedMovements++;
      continue;
    }
    push({
      key: `${movement.entryKind === 'fee' ? 'fee' : 'bank'}:${movement.id}`,
      origin: movement.entryKind === 'fee' ? 'fee' : 'bank',
      sourceId: movement.id,
      date: movement.bookingDate,
      counterpartyName: movement.counterpartyName,
      supplierId: null,
      category: movement.category,
      currency: movement.currency,
      netAmount: null,
      vatAmount: null,
      totalAmount: absolute(movement.amount),
      description: movement.note,
      documentType: null,
      number: null,
      bankTransactionId: movement.id,
      accountId: movement.accountId,
    });
  }
  lines.sort((a, b) => (a.date === b.date ? (a.key < b.key ? -1 : a.key > b.key ? 1 : 0) : a.date < b.date ? 1 : -1));
  return { lines, exclusions };
}

/** Totale per categoria (null = «Da classificare»), in euro. */
export interface ExpenseCategoryTotal {
  category: string | null;
  count: number;
  total: string;
}

/** Righe in un'altra valuta: contate, mai sommate all'euro né convertite. */
export interface ExpenseOtherCurrencyTotal {
  currency: string;
  count: number;
  total: string;
}

export interface ExpenseTotals {
  /** Solo euro. */
  count: number;
  /** Imponibile e IVA delle sole fatture in euro (dove sono noti). */
  netAmount: string;
  vatAmount: string;
  total: string;
  byCategory: ExpenseCategoryTotal[];
  byOrigin: { origin: ExpenseOrigin; count: number; total: string }[];
  otherCurrencies: ExpenseOtherCurrencyTotal[];
}

const compareCategory = (a: string | null, b: string | null) =>
  a === b ? 0 : a === null ? 1 : b === null ? -1 : a.localeCompare(b, 'it');

/** Totali delle righe date, in centesimi esatti: euro sommati, altre valute a parte. */
export function expenseTotals(lines: readonly ExpenseLine[]): ExpenseTotals {
  let count = 0;
  let net = 0n;
  let vat = 0n;
  let total = 0n;
  const byCategory = new Map<string | null, { count: number; total: bigint }>();
  const byOrigin = new Map<ExpenseOrigin, { count: number; total: bigint }>();
  const other = new Map<string, { count: number; total: bigint }>();
  for (const line of lines) {
    const amount = expenseCents(line.totalAmount);
    if (line.currency !== 'EUR') {
      const entry = other.get(line.currency) ?? { count: 0, total: 0n };
      entry.count++;
      entry.total += amount;
      other.set(line.currency, entry);
      continue;
    }
    count++;
    total += amount;
    if (line.netAmount !== null) net += expenseCents(line.netAmount);
    if (line.vatAmount !== null) vat += expenseCents(line.vatAmount);
    const category = byCategory.get(line.category) ?? { count: 0, total: 0n };
    category.count++;
    category.total += amount;
    byCategory.set(line.category, category);
    const origin = byOrigin.get(line.origin) ?? { count: 0, total: 0n };
    origin.count++;
    origin.total += amount;
    byOrigin.set(line.origin, origin);
  }
  return {
    count,
    netAmount: formatExpenseCents(net),
    vatAmount: formatExpenseCents(vat),
    total: formatExpenseCents(total),
    byCategory: [...byCategory.entries()]
      .sort(([a], [b]) => compareCategory(a, b))
      .map(([category, value]) => ({ category, count: value.count, total: formatExpenseCents(value.total) })),
    byOrigin: EXPENSE_ORIGINS.flatMap((origin) => {
      const value = byOrigin.get(origin);
      return value ? [{ origin, count: value.count, total: formatExpenseCents(value.total) }] : [];
    }),
    otherCurrencies: [...other.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([currency, value]) => ({ currency, count: value.count, total: formatExpenseCents(value.total) })),
  };
}

/** Un mese del riepilogo annuale: totali per categoria in euro e righe in altre valute. */
export interface ExpenseMonthSummary {
  month: number;
  count: number;
  total: string;
  byCategory: ExpenseCategoryTotal[];
  otherCurrencies: ExpenseOtherCurrencyTotal[];
}

/** Riepilogo dei dodici mesi di `year` (sempre dodici) e dell'anno, dalla data della riga. */
export function summarizeExpensesByMonth(
  lines: readonly ExpenseLine[],
  year: number,
): { months: ExpenseMonthSummary[]; year: ExpenseTotals } {
  const prefix = `${String(year).padStart(4, '0')}-`;
  const inYear = lines.filter((line) => line.date.startsWith(prefix));
  const months = Array.from({ length: 12 }, (_, index) => {
    const monthPrefix = `${prefix}${String(index + 1).padStart(2, '0')}-`;
    const totals = expenseTotals(inYear.filter((line) => line.date.startsWith(monthPrefix)));
    return { month: index + 1, count: totals.count, total: totals.total, byCategory: totals.byCategory, otherCurrencies: totals.otherCurrencies };
  });
  return { months, year: expenseTotals(inYear) };
}

/**
 * Prova dei doppioni: la stessa origine non compare due volte e nessun movimento compare sia come riga sua sia come
 * pagamento di una spesa a mano. Restituisce le chiavi ripetute (vuoto ⇒ ogni euro una volta sola).
 */
export function duplicateExpenseKeys(lines: readonly ExpenseLine[]): string[] {
  const counts = new Map<string, number>();
  const add = (key: string) => counts.set(key, (counts.get(key) ?? 0) + 1);
  for (const line of lines) {
    add(line.key);
    if (line.bankTransactionId !== null) add(`movement:${line.bankTransactionId}`);
  }
  return [...counts.entries()].filter(([, n]) => n > 1).map(([key]) => key);
}
