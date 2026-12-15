// Parametri degli elenchi: dall'indirizzo della pagina (?q=…&stato=…&perPagina=…&pagina=…) alla richiesta all'API
// (?q=…&status=…&limit=…&offset=…) e ritorno. Una sola regola per tutti gli elenchi a pagine: ricerca, filtri, pagina e
// quanti elementi mostrare (25, 50, 100 o tutti, predefinito 50). Logica pura, provata in list-params.test.ts.
import { MAX_LIMIT } from '@iconweave/contracts';

// ——— Quanti elementi per pagina ———

/** Parametro dell'indirizzo con la scelta; assente quando vale la predefinita. */
export const PER_PAGE_PARAM = 'perPagina';

/** Scelte ammesse, nell'ordine in cui si mostrano. «tutti» chiede il tetto dell'API (`MAX_LIMIT`), non «senza limite». */
export const PER_PAGE_CHOICES = ['25', '50', '100', 'tutti'] as const;
export type PerPage = (typeof PER_PAGE_CHOICES)[number];

export const DEFAULT_PER_PAGE: PerPage = '50';

const PER_PAGE_LABEL: Readonly<Record<PerPage, string>> = { '25': '25', '50': '50', '100': '100', tutti: 'Tutti' };

/**
 * Righe chieste all'API per gli elenchi di scelta dei moduli (clienti, agenti, contratti…): restano 100, come prima
 * del tetto più alto, perché i testi dei moduli dicono «Elenco limitato ai primi 100».
 */
export const LOOKUP_LIMIT = 100;

const first = (value: string | string[] | undefined): string => (Array.isArray(value) ? (value[0] ?? '') : (value ?? ''));

/** Scelta dall'indirizzo; un valore assente o non ammesso vale come la predefinita, senza errore. */
export function readPerPage(searchParams: SearchParams, param: string = PER_PAGE_PARAM): PerPage {
  const value = first(searchParams[param]).trim().toLowerCase();
  return (PER_PAGE_CHOICES as readonly string[]).includes(value) ? (value as PerPage) : DEFAULT_PER_PAGE;
}

/** Righe per pagina della scelta: «tutti» è il tetto dichiarato dall'API. */
export const pageSizeOf = (perPage: PerPage): number => (perPage === 'tutti' ? MAX_LIMIT : Number(perPage));

// ——— Ricerca, filtri e pagina ———

/** Lunghezza massima della ricerca, come nello schema dei contratti. */
const MAX_QUERY_LENGTH = 200;

export type SearchParams = Record<string, string | string[] | undefined>;

/** Filtro a scelta: nome nell'indirizzo della pagina, nome del parametro dell'API, valori ammessi. */
export interface FilterSpec {
  param: string;
  apiParam: string;
  values: readonly string[];
  /** Valore per l'API quando nell'indirizzo se ne scrive un altro (`?chiusura=true` ⇒ `closure=pending`). */
  apiValues?: Readonly<Record<string, string>>;
}

/**
 * Nomi dei parametri della pagina e della scelta degli elementi per pagina, per un elenco che sta in una sezione di una
 * pagina con altro (per esempio il diario nella scheda di un'iniziativa): così non si scontra con un altro elenco. Con
 * `anchor` i collegamenti tornano alla sezione (`#diario`).
 */
export interface ListParamNames {
  page: string;
  perPage: string;
  anchor?: string;
}

export const DEFAULT_LIST_PARAM_NAMES: Readonly<ListParamNames> = Object.freeze({ page: 'pagina', perPage: PER_PAGE_PARAM });

export interface ListParams {
  q: string;
  page: number;
  /** Quanti elementi per pagina. */
  perPage: PerPage;
  /** Valori dei filtri validi, per nome nell'indirizzo della pagina. */
  filters: Record<string, string>;
  /** Nomi propri dei parametri di pagina e di scelta (assenti: `pagina` e `perPagina`). */
  names?: ListParamNames;
}

/**
 * Legge ricerca, pagina, scelta degli elementi per pagina e filtri dall'indirizzo. Un valore non ammesso o malformato
 * si ignora: la pagina mostra l'elenco senza quel filtro (o con la scelta predefinita) invece di un errore.
 */
export function readListParams(searchParams: SearchParams, filters: readonly FilterSpec[] = [], names?: ListParamNames): ListParams {
  const q = first(searchParams.q).trim().slice(0, MAX_QUERY_LENGTH);
  const pageText = first(searchParams[names?.page ?? DEFAULT_LIST_PARAM_NAMES.page]);
  const page = /^\d{1,6}$/.test(pageText) && Number(pageText) >= 1 ? Number(pageText) : 1;
  const values: Record<string, string> = {};
  for (const filter of filters) {
    const value = first(searchParams[filter.param]);
    if (filter.values.includes(value)) values[filter.param] = value;
  }
  return {
    q,
    page,
    perPage: readPerPage(searchParams, names?.perPage ?? DEFAULT_LIST_PARAM_NAMES.perPage),
    filters: values,
    ...(names ? { names } : {}),
  };
}

/**
 * Richiesta all'API per la pagina indicata: `?limit=…&offset=…`, più ricerca e filtri presenti. Il numero di righe
 * viene dalla scelta della pagina; `pageSize` serve solo a letture di servizio (per esempio una riga sola).
 */
export function apiListQuery(params: ListParams, filters: readonly FilterSpec[] = [], pageSize = pageSizeOf(params.perPage)): string {
  const query = new URLSearchParams();
  query.set('limit', String(pageSize));
  query.set('offset', String((params.page - 1) * pageSize));
  if (params.q) query.set('q', params.q);
  for (const filter of filters) {
    const value = params.filters[filter.param];
    if (value) query.set(filter.apiParam, filter.apiValues?.[value] ?? value);
  }
  return `?${query.toString()}`;
}

export interface ListHrefChanges {
  q?: string;
  page?: number;
  perPage?: PerPage;
  filters?: Record<string, string | undefined>;
}

/**
 * Indirizzo della pagina con alcuni parametri cambiati. La scelta degli elementi per pagina si conserva sempre;
 * cambiare ricerca, filtro o scelta riporta alla prima pagina. `undefined` o stringa vuota tolgono il parametro.
 */
export function listHref(base: string, params: ListParams, changes: ListHrefChanges = {}): string {
  const resetsPage = changes.q !== undefined || changes.filters !== undefined || changes.perPage !== undefined;
  const q = changes.q ?? params.q;
  const filters = { ...params.filters, ...changes.filters };
  const perPage = changes.perPage ?? params.perPage;
  const page = changes.page ?? (resetsPage ? 1 : params.page);
  const query = new URLSearchParams();
  if (q) query.set('q', q);
  for (const [name, value] of Object.entries(filters)) if (value) query.set(name, value);
  const names = params.names ?? DEFAULT_LIST_PARAM_NAMES;
  if (perPage !== DEFAULT_PER_PAGE) query.set(names.perPage, perPage);
  if (page > 1) query.set(names.page, String(page));
  const text = query.toString();
  const anchor = names.anchor ? `#${names.anchor}` : '';
  return `${text ? `${base}?${text}` : base}${anchor}`;
}

/**
 * Campi nascosti dei moduli di ricerca e di filtro (GET): i filtri indicati più la scelta degli elementi per pagina,
 * così una nuova ricerca o un nuovo filtro la conserva (e riparte dalla prima pagina).
 */
export function keepFields(params: Pick<ListParams, 'perPage'>, filters: Record<string, string | undefined> = {}): Record<string, string> {
  const keep: Record<string, string> = {};
  for (const [name, value] of Object.entries(filters)) if (value) keep[name] = value;
  if (params.perPage !== DEFAULT_PER_PAGE) keep[PER_PAGE_PARAM] = params.perPage;
  return keep;
}

/** «Togli i filtri»: l'elenco senza ricerca né filtri, dalla prima pagina, con la stessa scelta degli elementi per pagina. */
export const clearedHref = (base: string, params: ListParams): string => listHref(base, { ...params, q: '', filters: {}, page: 1 });

// ——— Riepilogo e comandi della paginazione ———

/** Riepilogo della pagina: prima e ultima riga mostrate, numero di pagine. */
export interface PageSummary {
  from: number;
  to: number;
  total: number;
  page: number;
  pages: number;
}

export function pageSummary(total: number, page: number, count: number, pageSize: number): PageSummary {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = count === 0 ? 0 : (page - 1) * pageSize + 1;
  return { from, to: count === 0 ? 0 : from + count - 1, total, page, pages };
}

/** Numero in italiano con il separatore delle migliaia (1.000). */
export const formatCount = (value: number): string => new Intl.NumberFormat('it-IT', { useGrouping: 'always' }).format(value);

export interface PerPageLink {
  value: PerPage;
  label: string;
  href: string;
  active: boolean;
}

/** Tutto ciò che il componente `Pagination` mostra: riga di stato, scelta, pagina precedente e successiva, avviso. */
export interface ListPagination extends PageSummary {
  prevHref: string | null;
  nextHref: string | null;
  perPage: readonly PerPageLink[];
  /** Con «tutti» e più elementi del tetto: lo dice in parole (mai un taglio silenzioso). Altrimenti null. */
  capNotice: string | null;
}

/** Avviso quando «tutti» non basta a mostrare tutto: il tetto dell'API è più basso del totale. */
export function capNotice(summary: PageSummary, perPage: PerPage, cap = MAX_LIMIT): string | null {
  if (perPage !== 'tutti' || summary.total <= cap || summary.to === 0) return null;
  if (summary.page === 1) {
    return `Mostrati i primi ${formatCount(summary.to)} di ${formatCount(summary.total)}: «Tutti» ne mostra al massimo ${formatCount(cap)} per pagina, usa le pagine per vedere gli altri.`;
  }
  return `Mostrati ${formatCount(summary.from)}–${formatCount(summary.to)} di ${formatCount(summary.total)}: «Tutti» ne mostra al massimo ${formatCount(cap)} per pagina, usa le pagine per vedere gli altri.`;
}

/**
 * Paginazione di un elenco: la usano tutti gli elenchi a pagine (`<Pagination {...listPagination(…)} />`).
 * `count` è il numero di righe arrivate dall'API per la pagina, `total` quello dell'intero insieme filtrato.
 */
export function listPagination(base: string, params: ListParams, total: number, count: number): ListPagination {
  const summary = pageSummary(total, params.page, count, pageSizeOf(params.perPage));
  return {
    ...summary,
    prevHref: summary.page > 1 ? listHref(base, params, { page: summary.page - 1 }) : null,
    nextHref: summary.page < summary.pages ? listHref(base, params, { page: summary.page + 1 }) : null,
    perPage: PER_PAGE_CHOICES.map((value) => ({
      value,
      label: PER_PAGE_LABEL[value],
      href: listHref(base, params, { perPage: value }),
      active: value === params.perPage,
    })),
    capNotice: capNotice(summary, params.perPage),
  };
}
