// Filtro per controparte della pagina delle fatture e richiesta dell'elenco all'API. `cliente=<id>` vale nella vista
// delle emesse, `fornitore=<id>` in quella delle ricevute; un identificativo malformato, del verso sbagliato o che
// l'API non trova (altra azienda compresa) si ignora e la pagina lo dice in parole, senza errore.
// Con il filtro per controparte e senza anno nell'indirizzo l'elenco mostra tutti gli anni: così chi arriva dalla
// scheda del cliente o del fornitore vede lo stesso insieme (e lo stesso totale) della scheda.
// Logica pura, provata in invoice-params.test.ts.
import type { InvoiceDirection } from '@iconweave/contracts';
import { type InvoicePeriod, isSummaryYear, periodBounds, periodParams, periodTitle, readInvoicePeriod } from './invoice-period';
import { apiListQuery, type FilterSpec, listHref, type ListParams, PAGE_SIZE, type SearchParams } from './list-params';

export type CounterpartyKind = 'client' | 'supplier';

export interface CounterpartySpec {
  /** Parametro dell'indirizzo della pagina. */
  param: 'cliente' | 'fornitore';
  /** Parametro dell'API (`GET /invoices`, `GET /invoices/monthly-summary`). */
  apiParam: 'clientId' | 'supplierId';
  /** Verso delle fatture in cui il filtro vale. */
  direction: InvoiceDirection;
  noun: string;
  /** Scheda della controparte. */
  base: '/clienti' | '/fornitori';
}

export const COUNTERPARTY: Readonly<Record<CounterpartyKind, CounterpartySpec>> = {
  client: { param: 'cliente', apiParam: 'clientId', direction: 'issued', noun: 'cliente', base: '/clienti' },
  supplier: { param: 'fornitore', apiParam: 'supplierId', direction: 'received', noun: 'fornitore', base: '/fornitori' },
};

const KINDS: readonly CounterpartyKind[] = ['client', 'supplier'];

/** Controparte del verso indicato: il cliente per le emesse, il fornitore per le ricevute. */
export const counterpartyFor = (direction: InvoiceDirection): CounterpartyKind => (direction === 'issued' ? 'client' : 'supplier');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isEntityId = (value: string): boolean => UUID.test(value);

const first = (value: string | string[] | undefined): string => (Array.isArray(value) ? (value[0] ?? '') : (value ?? ''));

export type IgnoredReason = 'invalid' | 'wrong-direction' | 'unknown';

export interface CounterpartyRequest {
  /** Filtro chiesto e ben formato, da confermare con la lettura della controparte. */
  filter: { kind: CounterpartyKind; id: string } | null;
  /** Filtri dell'indirizzo che non si applicano, con il motivo. */
  ignored: Array<{ kind: CounterpartyKind; reason: IgnoredReason }>;
}

/** Legge `cliente`/`fornitore` dall'indirizzo per la vista indicata. */
export function readCounterparty(searchParams: SearchParams, direction: InvoiceDirection): CounterpartyRequest {
  const request: CounterpartyRequest = { filter: null, ignored: [] };
  for (const kind of KINDS) {
    const spec = COUNTERPARTY[kind];
    const value = first(searchParams[spec.param]).trim();
    if (value === '') continue;
    if (spec.direction !== direction) request.ignored.push({ kind, reason: 'wrong-direction' });
    else if (!isEntityId(value)) request.ignored.push({ kind, reason: 'invalid' });
    else request.filter = { kind, id: value.toLowerCase() };
  }
  return request;
}

/** Avviso in parole per un filtro ignorato. */
export function ignoredCounterpartyText(item: { kind: CounterpartyKind; reason: IgnoredReason }): string {
  const { noun } = COUNTERPARTY[item.kind];
  switch (item.reason) {
    case 'wrong-direction':
      return item.kind === 'client'
        ? 'Il filtro per cliente vale solo per le fatture emesse: qui non è applicato.'
        : 'Il filtro per fornitore vale solo per le fatture ricevute: qui non è applicato.';
    case 'invalid':
      return `L'identificativo del ${noun} nell'indirizzo non è valido: l'elenco è senza il filtro per ${noun}.`;
    case 'unknown':
      return `Il ${noun} indicato non si trova in questa azienda: l'elenco è senza il filtro per ${noun}.`;
  }
}

/** Indirizzo di `/fatture` filtrato su una controparte, su tutti gli anni (il rimando «Vedi tutte le fatture»). */
export function counterpartyInvoicesHref(kind: CounterpartyKind, id: string): string {
  const spec = COUNTERPARTY[kind];
  const query = new URLSearchParams();
  if (spec.direction === 'received') query.set('verso', 'received');
  query.set(spec.param, id);
  return `/fatture?${query.toString()}`;
}

/** Controparte filtrata, dai filtri già confermati della pagina; null senza filtro. */
export function activeCounterparty(params: Pick<ListParams, 'filters'>): { kind: CounterpartyKind; id: string } | null {
  for (const kind of KINDS) {
    const id = params.filters[COUNTERPARTY[kind].param];
    if (id) return { kind, id };
  }
  return null;
}

// ——— Periodo ———

/**
 * Periodo guardato: un anno o un mese, oppure null per «tutti gli anni». Tutti gli anni solo con il filtro per
 * controparte e senza un anno valido nell'indirizzo; altrimenti come sempre (anno in corso se manca).
 */
export function readInvoiceView(searchParams: SearchParams, fallbackYear: number, counterparty: boolean): InvoicePeriod | null {
  if (counterparty) {
    const yearText = first(searchParams.anno);
    if (!/^\d{4}$/.test(yearText) || !isSummaryYear(Number(yearText))) return null;
  }
  return readInvoicePeriod(searchParams, fallbackYear);
}

/** Parametri dell'indirizzo per il periodo; tutti gli anni ⇒ né anno né mese. */
export function viewParams(view: InvoicePeriod | null): Record<string, string | undefined> {
  return view === null ? { anno: undefined, mese: undefined } : periodParams(view);
}

/** Titolo dell'elenco: "Fatture emesse di tutto il 2026", "Fatture ricevute di tutti gli anni". */
export function viewTitle(direction: InvoiceDirection, view: InvoicePeriod | null): string {
  if (view !== null) return periodTitle(direction, view);
  return `${direction === 'issued' ? 'Fatture emesse' : 'Fatture ricevute'} di tutti gli anni`;
}

/**
 * Richiesta dell'elenco all'API: pagina, ricerca e filtri della pagina, verso, controparte e limiti del periodo
 * (nessun limite per tutti gli anni).
 */
export function invoiceListQuery(
  params: ListParams,
  filters: readonly FilterSpec[],
  direction: InvoiceDirection,
  view: InvoicePeriod | null,
  pageSize = PAGE_SIZE,
): string {
  let query = apiListQuery(params, filters, pageSize);
  if (direction === 'issued') query += '&direction=issued';
  const party = activeCounterparty(params);
  if (party) query += `&${COUNTERPARTY[party.kind].apiParam}=${encodeURIComponent(party.id)}`;
  if (view !== null) {
    const bounds = periodBounds(view);
    query += `&from=${bounds.from}&to=${bounds.to}`;
  }
  return query;
}

/** Comandi del filtro per controparte: toglierlo (conserva il resto) e tornare a tutti gli anni. */
export function counterpartyHrefs(base: string, params: ListParams): { remove: string; allYears: string } {
  const party = activeCounterparty(params);
  return {
    remove: party ? listHref(base, params, { filters: { [COUNTERPARTY[party.kind].param]: undefined } }) : listHref(base, params),
    allYears: listHref(base, params, { filters: { anno: undefined, mese: undefined } }),
  };
}

/** Anno di un documento dalla sua data (AAAA-MM-GG); null se la data non è leggibile o fuori dall'intervallo. */
export function yearOf(date: string | null | undefined): number | null {
  const match = date ? /^(\d{4})-\d{2}-\d{2}/.exec(date) : null;
  const year = match ? Number(match[1]) : null;
  return year !== null && isSummaryYear(year) ? year : null;
}
