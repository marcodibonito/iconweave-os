// Parametri degli elenchi: dall'indirizzo della pagina (?q=…&stato=…&pagina=…) alla richiesta all'API
// (?q=…&status=…&limit=…&offset=…) e ritorno. Logica pura, provata in list-params.test.ts.

/** Righe per pagina negli elenchi (l'API ne ammette al massimo 100). */
export const PAGE_SIZE = 20;

/** Lunghezza massima della ricerca, come nello schema dei contratti. */
const MAX_QUERY_LENGTH = 200;

export type SearchParams = Record<string, string | string[] | undefined>;

/** Filtro a scelta: nome nell'indirizzo della pagina, nome del parametro dell'API, valori ammessi. */
export interface FilterSpec {
  param: string;
  apiParam: string;
  values: readonly string[];
}

export interface ListParams {
  q: string;
  page: number;
  /** Valori dei filtri validi, per nome nell'indirizzo della pagina. */
  filters: Record<string, string>;
}

const first = (value: string | string[] | undefined): string => (Array.isArray(value) ? (value[0] ?? '') : (value ?? ''));

/**
 * Legge ricerca, pagina e filtri dall'indirizzo. Un valore non ammesso o malformato si ignora: la pagina mostra
 * l'elenco senza quel filtro invece di un errore.
 */
export function readListParams(searchParams: SearchParams, filters: readonly FilterSpec[] = []): ListParams {
  const q = first(searchParams.q).trim().slice(0, MAX_QUERY_LENGTH);
  const pageText = first(searchParams.pagina);
  const page = /^\d{1,6}$/.test(pageText) && Number(pageText) >= 1 ? Number(pageText) : 1;
  const values: Record<string, string> = {};
  for (const filter of filters) {
    const value = first(searchParams[filter.param]);
    if (filter.values.includes(value)) values[filter.param] = value;
  }
  return { q, page, filters: values };
}

/** Richiesta all'API per la pagina indicata: `?limit=…&offset=…`, più ricerca e filtri presenti. */
export function apiListQuery(params: ListParams, filters: readonly FilterSpec[] = [], pageSize = PAGE_SIZE): string {
  const query = new URLSearchParams();
  query.set('limit', String(pageSize));
  query.set('offset', String((params.page - 1) * pageSize));
  if (params.q) query.set('q', params.q);
  for (const filter of filters) {
    const value = params.filters[filter.param];
    if (value) query.set(filter.apiParam, value);
  }
  return `?${query.toString()}`;
}

/**
 * Indirizzo della pagina con alcuni parametri cambiati. Cambiare ricerca o filtro riporta alla prima pagina;
 * `undefined` o stringa vuota tolgono il parametro.
 */
export function listHref(base: string, params: ListParams, changes: { q?: string; page?: number; filters?: Record<string, string | undefined> } = {}): string {
  const resetsPage = changes.q !== undefined || changes.filters !== undefined;
  const q = changes.q ?? params.q;
  const filters = { ...params.filters, ...changes.filters };
  const page = changes.page ?? (resetsPage ? 1 : params.page);
  const query = new URLSearchParams();
  if (q) query.set('q', q);
  for (const [name, value] of Object.entries(filters)) if (value) query.set(name, value);
  if (page > 1) query.set('pagina', String(page));
  const text = query.toString();
  return text ? `${base}?${text}` : base;
}

/** Riepilogo della pagina: prima e ultima riga mostrate, numero di pagine. */
export interface PageSummary {
  from: number;
  to: number;
  total: number;
  page: number;
  pages: number;
}

export function pageSummary(total: number, page: number, count: number, pageSize = PAGE_SIZE): PageSummary {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = count === 0 ? 0 : (page - 1) * pageSize + 1;
  return { from, to: count === 0 ? 0 : from + count - 1, total, page, pages };
}
