// Spese dell'azienda (puntata 59) in parole: origini delle righe, categorie, motivi per cui un movimento non si
// classifica, stato della classificazione, esclusioni, esiti delle operazioni e colonne della fascia dei mesi. Nessuna
// regola: elenco, totali e controlli li fa l'API (regole di core). La categoria la sceglie sempre il proprietario. Logica
// pura, provata in expense-labels.test.ts.
import {
  type BankTransactionClassificationResponse,
  type ExpenseCategoriesResponse,
  type ExpenseClassificationBatchResponse,
  type ExpenseClassificationBlocker,
  type ExpenseClassificationKind,
  type ExpenseClassificationState,
  type ExpenseClassificationVersion,
  type ExpenseExclusionsResponse,
  type ExpenseLineResponse,
  type ExpenseOrigin,
  type ExpenseOtherCurrencyTotal,
  type ExpenseSignalKind,
  type ExpenseSummaryResponse,
  type ManualExpensePaymentBlocker,
  type ManualExpenseStatus,
  EXPENSE_ORIGINS,
  MANUAL_EXPENSE_PAYMENT_BLOCKERS,
} from '@iconweave/contracts';
import type { PillTone } from '../components/ui';
import { apiCents, centsDecimal } from './commission-forms';
import { formatSignedAmount } from './commission-labels';
import type { FormResultRow, FormState } from './form-state';
import { formatDate } from './format';
import { barRatios, isSummaryYear, MONTH_NAMES } from './invoice-period';

// ——— Origini e categorie ———

export const EXPENSE_ORIGIN_LABEL: Readonly<Record<ExpenseOrigin, { label: string; filter: string; text: string }>> = {
  invoice: { label: 'Fattura ricevuta', filter: 'Fatture ricevute', text: 'fatture e note di credito ricevute, lette da Fatture in Cloud' },
  bank: { label: 'Uscita senza fattura', filter: 'Uscite senza fattura', text: 'uscite di banca o PayPal senza fattura, classificate da te come spesa' },
  fee: {
    label: 'Commissione PayPal',
    filter: 'Commissioni PayPal',
    text: 'commissioni che PayPal separa dal pagamento, classificate da te come spesa',
  },
  manual: { label: 'Spesa a mano', filter: 'Spese a mano', text: 'spese inserite a mano con il riferimento della ricevuta' },
};

/** Le commissioni della banca non sono un'origine a parte: detto accanto al filtro delle commissioni PayPal. */
export const BANK_FEES_NOTE =
  'Le commissioni della banca sono uscite come le altre: si classificano in «Da classificare» e compaiono tra le «Uscite senza fattura» con la categoria scelta.';

/** Spiegazione dell'origine scelta nel filtro dell'elenco; null senza filtro o con un valore sconosciuto. */
export function originFilterNote(origin: string | undefined): string | null {
  const known = EXPENSE_ORIGINS.find((value) => value === origin);
  if (known === undefined) return null;
  const entry = EXPENSE_ORIGIN_LABEL[known];
  const base = `${entry.filter}: ${entry.text}.`;
  return known === 'fee' ? `${base} ${BANK_FEES_NOTE}` : base;
}

/** Tipo di un movimento in parole: la commissione è quella che PayPal separa dal pagamento. */
export const movementKindLabel = (entryKind: 'transaction' | 'fee'): string => (entryKind === 'fee' ? 'Commissione PayPal' : 'Uscita');

/** Origine di una riga in parole: la nota di credito si dice tale. */
export function lineOriginLabel(line: Pick<ExpenseLineResponse, 'origin' | 'documentType'>): string {
  if (line.origin === 'invoice' && line.documentType === 'credit_note') return 'Nota di credito ricevuta';
  return EXPENSE_ORIGIN_LABEL[line.origin].label;
}

/** Scheda d'origine di una riga: la fattura, il movimento o la spesa a mano. */
export function lineHref(line: Pick<ExpenseLineResponse, 'origin' | 'sourceId'>): { href: string; label: string } {
  const id = encodeURIComponent(line.sourceId);
  if (line.origin === 'invoice') return { href: `/fatture/${id}`, label: 'Apri il documento' };
  if (line.origin === 'manual') return { href: `/spese/${id}`, label: 'Apri la spesa' };
  return { href: `/banca/movimenti/${id}`, label: 'Apri il movimento' };
}

export const UNCATEGORIZED_LABEL = 'Da classificare';

/** Categoria in parole: null solo per una fattura senza categoria. */
export const categoryText = (category: string | null): string => category ?? UNCATEGORIZED_LABEL;

/** Una fattura senza categoria: la categoria si mette in Fatture in Cloud e arriva con l'importazione. */
export const UNCATEGORIZED_INVOICE_NOTE =
  'Senza categoria in Fatture in Cloud: scegline una là, sul documento; arriva qui con la prossima importazione.';

/** Chi sceglie la categoria, detto nelle pagine. */
export const CATEGORY_CHOICE_NOTE =
  'Le categorie sono quelle dei documenti ricevuti in Fatture in Cloud. Per le uscite senza fattura e le spese a mano la scegli tu.';

/** Avviso quando le categorie non sono state lette; null quando ci sono. */
export function categoriesNotice(categories: Pick<ExpenseCategoriesResponse, 'items' | 'lastReadAt' | 'operation' | 'agentKey' | 'resource'>): string | null {
  if (categories.items.length > 0 && categories.lastReadAt !== null) return null;
  return (
    'Le categorie delle spese non sono ancora state lette da Fatture in Cloud, quindi non se ne può scegliere nessuna. ' +
    `Concedi all’agente ${categories.agentKey} il permesso «${categories.operation}» sulla risorsa ${categories.resource} ` +
    'da Impostazioni · Agenti, poi rifai l’importazione da Fatture in Cloud.'
  );
}

/** Categorie che si possono scegliere (presenti nell'elenco di Fatture in Cloud), per un elenco a scelta. */
export function categoryOptions(categories: Pick<ExpenseCategoriesResponse, 'items'>): Array<{ value: string; label: string }> {
  return categories.items.filter((item) => item.selectable).map((item) => ({ value: item.id, label: item.name }));
}

/** Nomi delle categorie per il filtro dell'elenco: quelle lette e quelle scritte solo sui documenti, senza doppioni. */
export function categoryFilterNames(categories: Pick<ExpenseCategoriesResponse, 'items' | 'documentOnly'>): string[] {
  const names = new Set<string>([...categories.items.map((item) => item.name), ...categories.documentOnly]);
  return [...names].sort((a, b) => a.localeCompare(b, 'it'));
}

// ——— Totali ed esclusioni ———

const count = (value: number, one: string, many: string): string => `${value} ${value === 1 ? one : many}`;

/** Le esclusioni in parole, una frase ciascuna; vuoto se non c'è nulla di escluso. */
export function exclusionTexts(exclusions: ExpenseExclusionsResponse): string[] {
  const texts: string[] = [];
  if (exclusions.reversedDocuments > 0) {
    texts.push(`${count(exclusions.reversedDocuments, 'documento stornato', 'documenti stornati')} in Fatture in Cloud: non ${exclusions.reversedDocuments === 1 ? 'è' : 'sono'} una spesa e ${exclusions.reversedDocuments === 1 ? 'resta' : 'restano'} fuori.`);
  }
  if (exclusions.missingDocuments > 0) {
    texts.push(`${count(exclusions.missingDocuments, 'documento non più presente', 'documenti non più presenti')} in Fatture in Cloud: ${exclusions.missingDocuments === 1 ? 'resta' : 'restano'} fuori.`);
  }
  if (exclusions.droppedMovements > 0) {
    texts.push(
      `${count(exclusions.droppedMovements, 'movimento lasciato', 'movimenti lasciati')} fuori perché la stessa uscita è già contata: abbinata a una fattura, in un giroconto o pagamento di una spesa a mano.`,
    );
  }
  return texts;
}

/** Le spese in altra valuta in parole: mai sommate all'euro, nessuna conversione. Null se non ce ne sono. */
export function otherCurrenciesText(others: readonly ExpenseOtherCurrencyTotal[]): string | null {
  if (others.length === 0) return null;
  const parts = others.map((item) => `${count(item.count, 'spesa', 'spese')} in ${item.currency} per ${formatSignedAmount(item.total, item.currency)}`);
  return `Anche ${parts.join(', ')}: contate a parte, mai sommate all’euro e senza conversione.`;
}

// ——— Periodo e fascia dei mesi ———

/** «Spese di febbraio 2026», «Spese di tutto il 2026». */
export function expensePeriodTitle(year: number, month: number | null): string {
  if (month === null) return `Spese di tutto il ${year}`;
  return `Spese di ${(MONTH_NAMES[month - 1] ?? '').toLowerCase()} ${year}`;
}

export interface ExpenseBandColumn {
  key: string;
  label: string;
  /** Nome accessibile completo: «Febbraio 2026: 4 spese, 512,30 €». */
  name: string;
  countText: string;
  amountText: string;
  ratio: number;
  href: string | null;
  current: boolean;
  side: 'previous' | 'next' | null;
  otherCurrency: boolean;
}

const columnName = (period: string, value: number, amountText: string, other: boolean): string =>
  `${period}: ${count(value, 'spesa', 'spese')}, ${amountText}${other ? ', più spese in altra valuta' : ''}`;

/**
 * Colonne della fascia: anno precedente, dodici mesi, anno successivo. Importi in euro come li dà l'API; le altre
 * valute si segnalano con l'asterisco. `selected` null: tutto l'anno, nessun mese scelto.
 */
export function expenseBandColumns(
  summary: ExpenseSummaryResponse,
  selectedMonth: number | null,
  hrefFor: (year: number, month: number | null) => string,
): ExpenseBandColumn[] {
  const ratios = barRatios(summary.months.map((month) => month.total));
  const side = (totals: ExpenseSummaryResponse['previousYear'], which: 'previous' | 'next'): ExpenseBandColumn => {
    const amountText = formatSignedAmount(totals.total);
    return {
      key: which,
      label: which === 'previous' ? `‹ ${totals.year}` : `${totals.year} ›`,
      name: columnName(`${which === 'previous' ? 'Anno precedente' : 'Anno successivo'}, ${totals.year}`, totals.count, amountText, false),
      countText: count(totals.count, 'spesa', 'spese'),
      amountText,
      ratio: 0,
      href: isSummaryYear(totals.year) ? hrefFor(totals.year, null) : null,
      current: false,
      side: which,
      otherCurrency: false,
    };
  };
  const months = summary.months.map((month, index): ExpenseBandColumn => {
    const label = MONTH_NAMES[month.month - 1] ?? String(month.month);
    const amountText = formatSignedAmount(month.total);
    const other = month.otherCurrencies.length > 0;
    return {
      key: `m${month.month}`,
      label,
      name: columnName(`${label} ${summary.year}`, month.count, amountText, other),
      countText: count(month.count, 'spesa', 'spese'),
      amountText,
      ratio: ratios[index] ?? 0,
      href: hrefFor(summary.year, month.month),
      current: selectedMonth === month.month,
      side: null,
      otherCurrency: other,
    };
  });
  return [side(summary.previousYear, 'previous'), ...months, side(summary.nextYear, 'next')];
}

// ——— Classificazione di un movimento ———

export const CLASSIFICATION_STATE: Readonly<Record<ExpenseClassificationState, { label: string; tone: PillTone; text: string }>> = {
  unclassified: { label: 'Da classificare', tone: 'warning', text: 'Uscita senza fattura non ancora classificata: dici tu se è una spesa e di quale categoria.' },
  expense: { label: 'Spesa', tone: 'success', text: 'Classificata come spesa: entra nell’elenco delle spese con la categoria scelta.' },
  not_expense: { label: 'Non è una spesa', tone: 'neutral', text: 'Classificata come non spesa: non entra nell’elenco delle spese.' },
  not_classifiable: { label: 'Non si classifica', tone: 'neutral', text: 'Questo movimento non si classifica come spesa.' },
};

export const CLASSIFICATION_BLOCKER_TEXT: Readonly<Record<ExpenseClassificationBlocker, string>> = {
  MOVEMENT_NOT_OUTGOING: 'è un’entrata (o vale zero): solo le uscite sono spese',
  MOVEMENT_IN_TRANSFER: 'è in un giroconto confermato: è uno spostamento tra i tuoi conti, non una spesa',
  MOVEMENT_MATCHED: 'è abbinato a una fattura: la spesa è già contata con la fattura',
  MOVEMENT_PAYS_MANUAL_EXPENSE: 'è il pagamento di una spesa inserita a mano: la spesa è già contata là',
};

export const MANUAL_PAYMENT_BLOCKER_TEXT: Readonly<Record<ManualExpensePaymentBlocker, string>> = {
  ...CLASSIFICATION_BLOCKER_TEXT,
  MOVEMENT_PAYS_MANUAL_EXPENSE: 'paga già un’altra spesa inserita a mano',
  MOVEMENT_IS_FEE: 'è una commissione: il pagamento è il movimento lordo',
  AMOUNT_MISMATCH: 'ha un importo diverso da quello della spesa',
  CURRENCY_NOT_EUR: 'non è in euro: le spese a mano sono solo in euro',
  MOVEMENT_CLASSIFIED: 'è già classificato (come spesa o come non spesa): annulla prima la classificazione',
};

const BLOCKER_CODES = new Set<string>(MANUAL_EXPENSE_PAYMENT_BLOCKERS);

/** Motivi del corpo d'errore dell'API (`blockers`), solo quelli noti, nell'ordine dato. */
export function readBlockers(body: unknown): ManualExpensePaymentBlocker[] {
  if (typeof body !== 'object' || body === null) return [];
  const blockers = (body as { blockers?: unknown }).blockers;
  if (!Array.isArray(blockers)) return [];
  return blockers.filter((code): code is ManualExpensePaymentBlocker => typeof code === 'string' && BLOCKER_CODES.has(code));
}

/** «Il movimento è un’entrata …; è in un giroconto …». Null se non ci sono motivi noti. */
export function blockersSentence(blockers: readonly string[], payment = false): string | null {
  const map: Readonly<Record<string, string>> = payment ? MANUAL_PAYMENT_BLOCKER_TEXT : CLASSIFICATION_BLOCKER_TEXT;
  const texts = blockers.filter((code) => Object.hasOwn(map, code)).map((code) => map[code] as string);
  if (texts.length === 0) return null;
  return `Il movimento ${texts.join('; ')}.`;
}

export const CLASSIFICATION_KIND_LABEL: Readonly<Record<ExpenseClassificationKind, string>> = {
  expense: 'Spesa',
  not_expense: 'Non è una spesa',
  cancelled: 'Classificazione annullata',
};

/** Una versione della storia in parole: esito, categoria o motivo, nota. */
export function classificationVersionText(version: Pick<ExpenseClassificationVersion, 'kind' | 'categoryName' | 'note' | 'reason'>): string {
  if (version.kind === 'expense') {
    return `${CLASSIFICATION_KIND_LABEL.expense}, categoria ${version.categoryName ?? 'non più presente'}${version.note ? `. Nota: ${version.note}` : ''}`;
  }
  if (version.kind === 'not_expense') return `${CLASSIFICATION_KIND_LABEL.not_expense}. Motivo: ${version.reason ?? '—'}`;
  return `${CLASSIFICATION_KIND_LABEL.cancelled}: il movimento torna da classificare. Motivo: ${version.reason ?? '—'}`;
}

/** Che cosa si può fare sul movimento, dallo stato dell'API. */
export function classificationActions(classification: Pick<BankTransactionClassificationResponse, 'state'>): { classify: boolean; cancel: boolean } {
  return { classify: classification.state === 'unclassified', cancel: classification.state === 'expense' || classification.state === 'not_expense' };
}

// ——— Spese a mano ———

export const MANUAL_EXPENSE_STATUS: Readonly<Record<ManualExpenseStatus, { label: string; tone: PillTone }>> = {
  active: { label: 'Registrata', tone: 'success' },
  cancelled: { label: 'Annullata', tone: 'warning' },
};

export const RECEIPT_NOTE =
  'Il file della ricevuta non si conserva: scrivi almeno un riferimento (numero, data o emittente) per ritrovarla, e tieni l’originale.';

export const MANUAL_CANCEL_NOTE =
  'Una spesa annullata resta nella storia ed esce dall’elenco delle spese. Per correggerla non si modifica: si annulla e se ne inserisce una nuova.';

export const MANUAL_PAYMENT_NOTE =
  'Facoltativo: l’uscita di banca o PayPal con cui l’hai pagata, dello stesso importo, in euro e non ancora classificata. Così la stessa uscita non si conta due volte.';

// ——— Esiti (parametro ?esito=) ———

const OUTCOMES: Readonly<Record<string, { tone: 'success' | 'error' | 'info'; text: string }>> = {
  classificata: { tone: 'success', text: 'Classificata come spesa: ora è nell’elenco delle spese.' },
  'non-spesa': { tone: 'success', text: 'Classificata come non spesa: non entra nell’elenco delle spese.' },
  annullata: { tone: 'success', text: 'Classificazione annullata: il movimento torna da classificare.' },
  'spesa-in-conflitto': { tone: 'error', text: 'La classificazione è cambiata da un’altra pagina: qui sotto c’è quella di adesso. Guarda e riprova.' },
  'spesa-non-trovata': { tone: 'error', text: 'Il movimento o la spesa non c’è più (o non è di questa azienda).' },
  'spesa-registrata': { tone: 'success', text: 'Spesa registrata: è nell’elenco delle spese.' },
  'spesa-annullata': { tone: 'success', text: 'Spesa annullata: è uscita dall’elenco delle spese.' },
  'gia-annullata': { tone: 'info', text: 'La spesa era già stata annullata: nulla è cambiato.' },
};

export function expenseOutcome(value: string | undefined): { tone: 'success' | 'error' | 'info'; text: string } | null {
  return value !== undefined && Object.hasOwn(OUTCOMES, value) ? (OUTCOMES[value] ?? null) : null;
}

/** Esito di un rifiuto dell'API che ricarica la pagina; null se l'errore si dice nel modulo. */
export function expenseConflictEsito(status: number, code: string | undefined): string | null {
  if (status === 404) return 'spesa-non-trovata';
  if (code === 'EXPENSE_ALREADY_CANCELLED') return 'gia-annullata';
  if (status === 409) return 'spesa-in-conflitto';
  return null;
}

// ——— Classificazione in blocco ———

/** Un'uscita da classificare come la vede la selezione in blocco (dati serializzabili). */
export interface BatchMovement {
  id: string;
  amount: string;
  currency: string;
  /** Data, importo e conto, per la casella e l'esito. Nessun nome di controparte, nessun IBAN. */
  label: string;
  /** Segnale dell'uscita, solo nella pagina di un gruppo (puntata 99); null ⇒ nessun segnale. */
  signal?: ExpenseSignalKind | null;
}

export function batchMovementLabel(movement: { bookingDate: string; amount: string; currency: string; accountName: string; entryKind: 'transaction' | 'fee' }): string {
  return `${movementKindLabel(movement.entryKind)} del ${formatDate(movement.bookingDate)} · ${formatSignedAmount(movement.amount, movement.currency)} · ${movement.accountName}`;
}

/**
 * «Seleziona tutte quelle mostrate»: le uscite della pagina (filtro e ricerca compresi) nell'ordine dell'elenco, fino al
 * tetto del blocco. Nessuna regola sceglie: si spunta ciò che si vede, e oltre il tetto lo si dice.
 */
export function selectShownMovements<T extends Pick<BatchMovement, 'id'>>(items: readonly T[], max: number): { ids: string[]; shown: number; capped: boolean } {
  const limit = Math.max(0, Math.floor(max));
  return { ids: items.slice(0, limit).map((item) => item.id), shown: items.length, capped: items.length > limit };
}

/** Avviso in parole quando la selezione di tutte quelle mostrate si ferma al tetto; null sotto il tetto. */
export function selectShownNotice(selection: { shown: number; capped: boolean }, max: number): string | null {
  if (!selection.capped) return null;
  return `Le uscite mostrate sono ${selection.shown}: ne ho spuntate le prime ${max}, il massimo di un blocco. Classificale, poi seleziona di nuovo per le altre.`;
}

/** Conteggio e somme per valuta della selezione in centesimi esatti (mai tra valute diverse); l'euro per primo. */
export function batchSelectionSummary(items: readonly Pick<BatchMovement, 'amount' | 'currency'>[]): { count: number; totals: Array<{ currency: string; amount: string }> } {
  const sums = new Map<string, bigint>();
  for (const item of items) sums.set(item.currency, (sums.get(item.currency) ?? 0n) + (apiCents(item.amount) ?? 0n));
  const totals = [...sums.entries()]
    .sort(([a], [b]) => (a === 'EUR' ? -1 : b === 'EUR' ? 1 : a < b ? -1 : a > b ? 1 : 0))
    .map(([currency, cents]) => ({ currency, amount: centsDecimal(cents) }));
  return { count: items.length, totals };
}

export const batchTotalsText = (totals: ReadonlyArray<{ currency: string; amount: string }>): string =>
  totals.length === 0 ? formatSignedAmount('0.00') : totals.map((total) => formatSignedAmount(total.amount, total.currency)).join(' + ');

const BATCH_FAILURE_TEXT: Readonly<Record<string, string>> = {
  EXPENSE_ALREADY_CLASSIFIED: 'Ha già un esito: per cambiarlo annulla prima la classificazione dalla sua scheda.',
  EXPENSE_CATEGORY_INVALID: 'La categoria non c’è più in Fatture in Cloud: scegline un’altra.',
  NOT_FOUND: 'Il movimento non c’è più (o non è di questa azienda).',
};

function batchFailureText(result: ExpenseClassificationBatchResponse['results'][number]): string {
  if (result.code === 'EXPENSE_NOT_CLASSIFIABLE') return blockersSentence(result.blockers) ?? 'Il movimento non si classifica.';
  if (result.code !== null && Object.hasOwn(BATCH_FAILURE_TEXT, result.code)) return BATCH_FAILURE_TEXT[result.code] as string;
  return result.message ?? 'Non riuscita: riprova dalla scheda del movimento.';
}

/** Esito in blocco riga per riga: titolo dalla selezione, rimando alla scheda del movimento. */
export function batchClassificationState(outcome: 'expense' | 'not_expense', response: ExpenseClassificationBatchResponse, labels: Readonly<Record<string, string>>): FormState {
  const rows: FormResultRow[] = response.results.map((result) => {
    const title = (Object.hasOwn(labels, result.transactionId) ? labels[result.transactionId] : undefined) ?? `Movimento ${result.index + 1}`;
    const href = `/banca/movimenti/${encodeURIComponent(result.transactionId)}`;
    return result.ok
      ? {
          key: `${result.index}`,
          tone: 'success',
          title,
          text: outcome === 'expense' ? 'Classificata come spesa.' : 'Classificata come non spesa.',
          href,
          hrefLabel: 'Apri il movimento',
        }
      : { key: `${result.index}`, tone: 'error', title, text: `Non riuscita. ${batchFailureText(result)}`, href, hrefLabel: 'Apri il movimento' };
  });
  const head = `${count(response.succeeded, 'classificata', 'classificate')}, ${count(response.failed, 'non riuscita', 'non riuscite')}.`;
  if (response.succeeded > 0) return { status: 'success', fieldErrors: {}, message: head, results: rows };
  return { status: 'error', fieldErrors: {}, formError: head, results: rows };
}
