// Parametri dello scadenzario: dall'indirizzo della pagina (?vista=…&tipo=…&dal=…&al=…&q=…&pagina=…) alla richiesta
// all'API (?view=…&kind=…&from=…&to=…). Logica pura, provata in deadline-params.test.ts.
import { DEADLINE_KINDS } from '@iconweave/contracts';
import { DEADLINE_VIEW_TABS, type DeadlineViewTab } from './accounting-labels';
import { apiListQuery, type FilterSpec, type ListParams, readListParams, type SearchParams } from './list-params';

/** Vista predefinita: non compare nell'indirizzo. */
export const DEFAULT_DEADLINE_VIEW: DeadlineViewTab = 'open';

export const DEADLINE_FILTERS: readonly FilterSpec[] = [
  { param: 'vista', apiParam: 'view', values: DEADLINE_VIEW_TABS.map((tab) => tab.view).filter((view) => view !== DEFAULT_DEADLINE_VIEW) },
  { param: 'tipo', apiParam: 'kind', values: DEADLINE_KINDS },
];

/** Filtri per data: si inoltrano all'API così come sono (dopo il controllo del formato). */
const DATE_FILTERS = [
  { param: 'dal', apiParam: 'from' },
  { param: 'al', apiParam: 'to' },
] as const;

const ALL_FILTERS: readonly FilterSpec[] = [...DEADLINE_FILTERS, ...DATE_FILTERS.map((filter) => ({ ...filter, values: [] }))];

const first = (value: string | string[] | undefined): string => (Array.isArray(value) ? (value[0] ?? '') : (value ?? ''));

const isIsoDate = (value: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

/**
 * Legge vista, tipo, intervallo di date, ricerca e pagina. Valori non ammessi si ignorano; un intervallo rovesciato
 * (dal dopo al) tiene solo "dal", così la pagina mostra un elenco invece di un errore.
 */
export function readDeadlineParams(searchParams: SearchParams): ListParams {
  const params = readListParams(searchParams, DEADLINE_FILTERS);
  const from = first(searchParams.dal);
  const to = first(searchParams.al);
  if (isIsoDate(from)) params.filters.dal = from;
  if (isIsoDate(to) && (!params.filters.dal || params.filters.dal <= to)) params.filters.al = to;
  return params;
}

/** Vista attiva (la predefinita se l'indirizzo non ne indica una). */
export const activeView = (params: ListParams): DeadlineViewTab =>
  (params.filters.vista as DeadlineViewTab | undefined) ?? DEFAULT_DEADLINE_VIEW;

/** Richiesta all'API: la vista si invia sempre (anche la predefinita), più tipo, date e ricerca. */
export function deadlineApiQuery(params: ListParams, pageSize?: number): string {
  const query = apiListQuery(params, ALL_FILTERS, pageSize);
  return params.filters.vista ? query : `${query}&view=${DEFAULT_DEADLINE_VIEW}`;
}

/** Scadenzario filtrato su un giorno (dal calendario della pagina iniziale). */
export const dayHref = (iso: string): string => `/scadenze?dal=${iso}&al=${iso}`;
