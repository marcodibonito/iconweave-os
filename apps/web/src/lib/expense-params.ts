// Parametri delle pagine delle spese (puntata 59): dall'indirizzo (?anno=&mese=&categoria=&origine=&q=…) alle richieste
// all'API (`GET /expenses`, `/expenses/summary`, `/expenses/unclassified`). La categoria si sceglie per nome esatto;
// «da classificare» (`categoria=da-classificare`) diventa `uncategorized=true`, mai insieme a una categoria. Logica pura,
// provata in expense-params.test.ts.
import { EXPENSE_ORIGINS, EXPENSE_SIGNAL_FILTERS, EXPENSE_TEXT_LIMITS } from '@iconweave/contracts';
import { apiListQuery, type FilterSpec, LOOKUP_LIMIT, type ListParams, type SearchParams } from './list-params';
import { normalizeAmountInput } from './format';

/** Valore dell'indirizzo per le fatture senza categoria. */
export const UNCATEGORIZED_VALUE = 'da-classificare';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const first = (value: string | string[] | undefined): string => (Array.isArray(value) ? (value[0] ?? '') : (value ?? '')).trim();

/** Categoria dell'indirizzo, se ha la forma giusta (non vuota, entro il tetto); altrimenti nessun filtro. */
function categoryValue(searchParams: SearchParams): string | null {
  const value = first(searchParams.categoria);
  return value !== '' && value.length <= EXPENSE_TEXT_LIMITS.category ? value : null;
}

/** Filtri dell'elenco delle spese: categoria (nome esatto o «da classificare») e origine. */
export function expenseFilters(searchParams: SearchParams): FilterSpec[] {
  const category = categoryValue(searchParams);
  return [
    { param: 'categoria', apiParam: 'category', values: category === null ? [] : [category] },
    { param: 'origine', apiParam: 'origin', values: EXPENSE_ORIGINS },
  ];
}

/** Periodo dell'elenco: un anno intero (`month` null) o un mese. */
export interface ExpensePeriod {
  year: number;
  month: number | null;
}

/** Parametri della categoria per l'API: `category=<nome>` oppure `uncategorized=true`. */
function categoryQuery(query: URLSearchParams, category: string | undefined): void {
  if (!category) return;
  if (category === UNCATEGORIZED_VALUE) query.set('uncategorized', 'true');
  else query.set('category', category);
}

/**
 * Richiesta dell'elenco (`GET /expenses`): pagine, ricerca e origine dalla regola comune, poi categoria e periodo. Con
 * il periodo null nessun anno (tutti).
 */
export function expenseListQuery(params: ListParams, period: ExpensePeriod | null): string {
  const base = apiListQuery(params, [{ param: 'origine', apiParam: 'origin', values: EXPENSE_ORIGINS }]);
  const query = new URLSearchParams(base.slice(1));
  categoryQuery(query, params.filters.categoria);
  if (period) {
    query.set('year', String(period.year));
    if (period.month !== null) query.set('month', String(period.month));
  }
  return `?${query.toString()}`;
}

/** Richiesta del riepilogo per mese (`GET /expenses/summary`): l'anno e gli stessi filtri dell'elenco. */
export function expenseSummaryQuery(params: Pick<ListParams, 'q' | 'filters'>, year: number): string {
  const query = new URLSearchParams();
  query.set('year', String(year));
  if (params.q) query.set('q', params.q);
  categoryQuery(query, params.filters.categoria);
  if (params.filters.origine) query.set('origin', params.filters.origine);
  return `?${query.toString()}`;
}

/** Filtri delle uscite da classificare: conto e tipo (movimento lordo o commissione). */
export function unclassifiedFilters(searchParams: SearchParams): FilterSpec[] {
  const account = first(searchParams.conto);
  return [
    { param: 'conto', apiParam: 'accountId', values: UUID.test(account) ? [account] : [] },
    { param: 'tipo', apiParam: 'entryKind', values: ['transaction', 'fee'] },
  ];
}

/** Filtri delle uscite a gruppi: come le uscite da classificare, più il segnale. */
export const expenseGroupFilters = (searchParams: SearchParams): FilterSpec[] => [
  ...unclassifiedFilters(searchParams),
  { param: 'segnale', apiParam: 'signal', values: EXPENSE_SIGNAL_FILTERS },
];

/** Importo scritto (formato italiano) ⇒ importo dell'API maggiore di zero; null se non valido. */
export function positiveAmount(value: string): string | null {
  const normalized = normalizeAmountInput(value.trim());
  if (!/^\d{1,12}(?:\.\d{1,2})?$/.test(normalized) || !/[1-9]/.test(normalized)) return null;
  return normalized;
}

/**
 * Uscite che possono essere il pagamento di una spesa a mano: movimenti lordi (le commissioni no) da classificare di
 * esattamente quell'importo. Null se l'importo non è valido.
 */
export function paymentCandidatesQuery(amountInput: string): string | null {
  const amount = positiveAmount(amountInput);
  if (amount === null) return null;
  return `?${new URLSearchParams({ amount, entryKind: 'transaction', limit: String(LOOKUP_LIMIT) }).toString()}`;
}
