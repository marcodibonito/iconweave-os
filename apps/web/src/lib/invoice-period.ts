// Fascia dei mesi della pagina delle fatture: anno e mese dall'indirizzo (?anno=2026&mese=2), limiti del periodo per
// l'elenco, richiesta del riepilogo all'API e colonne della fascia. Conteggi e importi vengono dall'API
// (`GET /invoices/monthly-summary`): qui si sceglie solo come mostrarli. L'unico calcolo è il rapporto per l'altezza
// della barra. Logica pura, provata in invoice-period.test.ts.
import {
  INVOICE_SUMMARY_MAX_YEAR,
  INVOICE_SUMMARY_MIN_YEAR,
  type InvoiceDirection,
  type InvoiceMonthlySummaryResponse,
  type InvoicePeriodTotals,
} from '@iconweave/contracts';
import { zonedParts } from './calendar';
import { formatSignedAmount } from './commission-labels';
import { countLabel } from './format';
import type { ListParams, SearchParams } from './list-params';

export const MONTH_NAMES = [
  'Gennaio',
  'Febbraio',
  'Marzo',
  'Aprile',
  'Maggio',
  'Giugno',
  'Luglio',
  'Agosto',
  'Settembre',
  'Ottobre',
  'Novembre',
  'Dicembre',
] as const;

/** Periodo guardato: un anno intero (`month` null) o un mese (1–12) di quell'anno. */
export interface InvoicePeriod {
  year: number;
  month: number | null;
}

const first = (value: string | string[] | undefined): string => (Array.isArray(value) ? (value[0] ?? '') : (value ?? ''));

/** Anno corrente nel fuso dell'interfaccia (Europe/Rome). */
export function currentYear(now: Date = new Date()): number {
  return zonedParts(now).year;
}

export const isSummaryYear = (year: number): boolean => Number.isInteger(year) && year >= INVOICE_SUMMARY_MIN_YEAR && year <= INVOICE_SUMMARY_MAX_YEAR;

/**
 * Anno e mese dall'indirizzo. Anno assente o non valido ⇒ l'anno corrente, senza mese (tutto l'anno); mese non
 * valido ⇒ tutto l'anno. Non si salta mai da soli a un altro anno.
 */
export function readInvoicePeriod(searchParams: SearchParams, fallbackYear: number): InvoicePeriod {
  const yearText = first(searchParams.anno);
  const year = /^\d{4}$/.test(yearText) && isSummaryYear(Number(yearText)) ? Number(yearText) : fallbackYear;
  const monthText = first(searchParams.mese);
  const month = /^(?:[1-9]|1[0-2])$/.test(monthText) ? Number(monthText) : null;
  return { year, month };
}

const pad = (value: number): string => String(value).padStart(2, '0');

/** Ultimo giorno del mese (1–12), anni bisestili compresi. */
export function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Limiti del periodo sulla data del documento, per `from`/`to` dell'elenco (date senza ora, nessun fuso). */
export function periodBounds(period: InvoicePeriod): { from: string; to: string } {
  if (period.month === null) return { from: `${period.year}-01-01`, to: `${period.year}-12-31` };
  const month = pad(period.month);
  return { from: `${period.year}-${month}-01`, to: `${period.year}-${month}-${pad(lastDayOfMonth(period.year, period.month))}` };
}

/** Parametri dell'indirizzo per il periodo: l'anno sempre, il mese solo se scelto. */
export function periodParams(period: InvoicePeriod): Record<string, string | undefined> {
  return { anno: String(period.year), mese: period.month === null ? undefined : String(period.month) };
}

/** "Fatture emesse di febbraio 2026", "Fatture ricevute di tutto il 2026". */
export function periodTitle(direction: InvoiceDirection, period: InvoicePeriod): string {
  const subject = direction === 'issued' ? 'Fatture emesse' : 'Fatture ricevute';
  if (period.month === null) return `${subject} di tutto il ${period.year}`;
  return `${subject} di ${(MONTH_NAMES[period.month - 1] ?? '').toLowerCase()} ${period.year}`;
}

/**
 * Richiesta del riepilogo all'API: verso, anno e gli stessi filtri che l'elenco manda (ricerca, stato di pagamento,
 * tipo, cliente o fornitore), così i numeri della fascia coincidono con l'elenco.
 */
export function summaryQuery(direction: InvoiceDirection, year: number, params: Pick<ListParams, 'q' | 'filters'>): string {
  const query = new URLSearchParams();
  query.set('direction', direction);
  query.set('year', String(year));
  if (params.q) query.set('q', params.q);
  if (params.filters.stato) query.set('paymentStatus', params.filters.stato);
  if (params.filters.tipo) query.set('documentType', params.filters.tipo);
  if (params.filters.cliente) query.set('clientId', params.filters.cliente);
  if (params.filters.fornitore) query.set('supplierId', params.filters.fornitore);
  return `?${query.toString()}`;
}

// ——— Valute ———

/** Valute presenti nella fascia (anno, precedente, successivo), in ordine di codice. */
export function summaryCurrencies(summary: InvoiceMonthlySummaryResponse): string[] {
  const codes = new Set<string>();
  for (const totals of [summary.total, summary.previousYear, summary.nextYear]) for (const item of totals.byCurrency) codes.add(item.currency);
  return [...codes].sort();
}

/** Valuta degli importi in fascia: l'unica presente, altrimenti l'euro. Nessuna conversione. */
export function bandCurrency(summary: InvoiceMonthlySummaryResponse): string {
  const codes = summaryCurrencies(summary);
  return codes.length === 1 ? (codes[0] ?? 'EUR') : 'EUR';
}

/** Importo del periodo nella valuta indicata, come lo dà l'API; "0.00" se in quella valuta non c'è nulla. */
export function amountIn(totals: InvoicePeriodTotals, currency: string): string {
  return totals.byCurrency.find((item) => item.currency === currency)?.amount ?? '0.00';
}

/** Importo del periodo nella valuta della fascia, con il segno ("−49,70 €" se prevalgono le note di credito). */
export function formatBandAmount(totals: InvoicePeriodTotals, currency: string): string {
  return formatSignedAmount(amountIn(totals, currency), currency);
}

/** Il periodo ha importi in una valuta diversa da quella mostrata? */
export const hasOtherCurrency = (totals: InvoicePeriodTotals, currency: string): boolean =>
  totals.byCurrency.some((item) => item.currency !== currency);

// ——— Barra ———

/**
 * Altezza della barra di ogni mese, da 0 a 1: importo del mese sul massimo dei mesi. Importi negativi o nulli, o tutti
 * a zero ⇒ barra vuota. È un rapporto per il disegno, non un dato mostrato.
 */
export function barRatios(amounts: readonly string[]): number[] {
  const values = amounts.map((amount) => {
    const value = Number(amount);
    return Number.isFinite(value) && value > 0 ? value : 0;
  });
  const max = Math.max(0, ...values);
  return values.map((value) => (max > 0 ? Math.round((value / max) * 1000) / 1000 : 0));
}

// ——— Colonne della fascia ———

export interface BandColumn {
  key: string;
  /** Nome visibile in testa alla colonna. */
  label: string;
  /** Nome accessibile completo: "Febbraio 2026: 23 documenti, 22.510,00 €". */
  name: string;
  countText: string;
  amountText: string;
  /** Altezza della barra (0–1); le colonne degli anni vicini non hanno barra. */
  ratio: number;
  /** Collegamento; null se l'anno è fuori dall'intervallo ammesso. */
  href: string | null;
  current: boolean;
  side: 'previous' | 'next' | null;
  /** Il periodo ha anche importi in altra valuta, non sommati. */
  otherCurrency: boolean;
}

/** Nome accessibile di una colonna. */
export function columnName(period: string, count: number, amountText: string, otherCurrency: boolean): string {
  return `${period}: ${countLabel(count, 'documento', 'documenti')}, ${amountText}${otherCurrency ? ', più importi in altra valuta' : ''}`;
}

/**
 * Colonne della fascia: anno precedente, dodici mesi, anno successivo. `hrefFor` costruisce l'indirizzo di un periodo
 * (con gli altri filtri e la prima pagina dell'elenco). `selected` null: tutti gli anni, nessun mese scelto.
 */
export function bandColumns(
  summary: InvoiceMonthlySummaryResponse,
  selected: InvoicePeriod | null,
  hrefFor: (period: InvoicePeriod) => string,
): BandColumn[] {
  const currency = bandCurrency(summary);
  const ratios = barRatios(summary.months.map((month) => amountIn(month, currency)));
  const side = (totals: InvoiceMonthlySummaryResponse['previousYear'], which: 'previous' | 'next'): BandColumn => {
    const amountText = formatBandAmount(totals, currency);
    const other = hasOtherCurrency(totals, currency);
    return {
      key: which,
      label: which === 'previous' ? `‹ ${totals.year}` : `${totals.year} ›`,
      name: columnName(`${which === 'previous' ? 'Anno precedente' : 'Anno successivo'}, ${totals.year}`, totals.count, amountText, other),
      countText: `${totals.count} doc`,
      amountText,
      ratio: 0,
      href: isSummaryYear(totals.year) ? hrefFor({ year: totals.year, month: null }) : null,
      current: false,
      side: which,
      otherCurrency: other,
    };
  };
  const months = summary.months.map((month, index): BandColumn => {
    const label = MONTH_NAMES[month.month - 1] ?? String(month.month);
    const amountText = formatBandAmount(month, currency);
    const other = hasOtherCurrency(month, currency);
    return {
      key: `m${month.month}`,
      label,
      name: columnName(`${label} ${summary.year}`, month.count, amountText, other),
      countText: `${month.count} doc`,
      amountText,
      ratio: ratios[index] ?? 0,
      href: hrefFor({ year: summary.year, month: month.month }),
      current: selected !== null && selected.year === summary.year && selected.month === month.month,
      side: null,
      otherCurrency: other,
    };
  });
  return [side(summary.previousYear, 'previous'), ...months, side(summary.nextYear, 'next')];
}

/** Righe del dettaglio degli importi in altra valuta: periodo, valuta, documenti, importo (testi dall'API). */
export function otherCurrencyRows(summary: InvoiceMonthlySummaryResponse): Array<{ key: string; period: string; currency: string; count: number; amount: string }> {
  const currency = bandCurrency(summary);
  const rows: Array<{ key: string; period: string; currency: string; count: number; amount: string }> = [];
  const add = (key: string, period: string, totals: InvoicePeriodTotals) => {
    for (const item of totals.byCurrency) {
      if (item.currency !== currency) rows.push({ key: `${key}-${item.currency}`, period, currency: item.currency, count: item.count, amount: formatSignedAmount(item.amount, item.currency) });
    }
  };
  add('previous', String(summary.previousYear.year), summary.previousYear);
  for (const month of summary.months) add(`m${month.month}`, `${MONTH_NAMES[month.month - 1] ?? month.month} ${summary.year}`, month);
  add('total', `Tutto il ${summary.year}`, summary.total);
  add('next', String(summary.nextYear.year), summary.nextYear);
  return rows;
}
