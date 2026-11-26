import { describe, expect, it } from 'vitest';
import {
  activeCounterparty,
  counterpartyHrefs,
  counterpartyInvoicesHref,
  ignoredCounterpartyText,
  invoiceListQuery,
  readCounterparty,
  readInvoiceView,
  viewParams,
  viewTitle,
  yearOf,
} from './invoice-params';
import { periodParams, summaryQuery } from './invoice-period';
import { type FilterSpec, listHref, type ListParams, readListParams } from './list-params';

// Filtro per controparte di /fatture: lettura dall'indirizzo, periodo «tutti gli anni», richiesta all'API e
// collegamenti che lo conservano o lo tolgono.

const CLIENT = '0b6f3c1e-2a4d-4c8e-9f10-1a2b3c4d5e6f';
const SUPPLIER = '9e8d7c6b-5a49-4382-b170-6f5e4d3c2b1a';
const FILTERS: readonly FilterSpec[] = [
  { param: 'verso', apiParam: 'direction', values: ['received'] },
  { param: 'stato', apiParam: 'paymentStatus', values: ['unpaid', 'partial', 'paid', 'reversed'] },
  { param: 'tipo', apiParam: 'documentType', values: ['invoice', 'credit_note'] },
];

/** Parametri come li compone la pagina: filtri, periodo e controparte confermata. */
function pageParams(raw: Record<string, string>, party: { param: 'cliente' | 'fornitore'; id: string } | null, fallbackYear = 2026): ListParams {
  const list = readListParams(raw, FILTERS);
  const view = readInvoiceView(raw, fallbackYear, party !== null);
  const period: Record<string, string> = {};
  for (const [name, value] of Object.entries(viewParams(view))) if (value !== undefined) period[name] = value;
  return { ...list, filters: { ...list.filters, ...period, ...(party ? { [party.param]: party.id } : {}) } };
}

describe('lettura del filtro per controparte', () => {
  it('cliente nelle emesse, fornitore nelle ricevute; identificativo in minuscolo', () => {
    expect(readCounterparty({ cliente: CLIENT.toUpperCase() }, 'issued')).toEqual({ filter: { kind: 'client', id: CLIENT }, ignored: [] });
    expect(readCounterparty({ verso: 'received', fornitore: SUPPLIER }, 'received')).toEqual({ filter: { kind: 'supplier', id: SUPPLIER }, ignored: [] });
    expect(readCounterparty({}, 'issued')).toEqual({ filter: null, ignored: [] });
  });

  it('non valido o del verso sbagliato: ignorato con il motivo', () => {
    expect(readCounterparty({ cliente: 'rossi' }, 'issued')).toEqual({ filter: null, ignored: [{ kind: 'client', reason: 'invalid' }] });
    expect(readCounterparty({ cliente: `${CLIENT}' or 1=1` }, 'issued').filter).toBeNull();
    expect(readCounterparty({ cliente: CLIENT }, 'received')).toEqual({ filter: null, ignored: [{ kind: 'client', reason: 'wrong-direction' }] });
    expect(readCounterparty({ fornitore: SUPPLIER }, 'issued').ignored).toEqual([{ kind: 'supplier', reason: 'wrong-direction' }]);
  });

  it('avvisi in parole', () => {
    expect(ignoredCounterpartyText({ kind: 'client', reason: 'invalid' })).toBe("L'identificativo del cliente nell'indirizzo non è valido: l'elenco è senza il filtro per cliente.");
    expect(ignoredCounterpartyText({ kind: 'supplier', reason: 'unknown' })).toBe("Il fornitore indicato non si trova in questa azienda: l'elenco è senza il filtro per fornitore.");
    expect(ignoredCounterpartyText({ kind: 'client', reason: 'wrong-direction' })).toContain('solo per le fatture emesse');
  });
});

describe('periodo con il filtro per controparte', () => {
  it('senza anno nell’indirizzo: tutti gli anni; con un anno valido: quell’anno', () => {
    expect(readInvoiceView({}, 2026, true)).toBeNull();
    expect(readInvoiceView({ mese: '3' }, 2026, true)).toBeNull();
    expect(readInvoiceView({ anno: '1900' }, 2026, true)).toBeNull();
    expect(readInvoiceView({ anno: '2025', mese: '3' }, 2026, true)).toEqual({ year: 2025, month: 3 });
  });

  it('senza filtro: come sempre, anno in corso', () => {
    expect(readInvoiceView({}, 2026, false)).toEqual({ year: 2026, month: null });
  });

  it('titolo e parametri di «tutti gli anni»', () => {
    expect(viewTitle('issued', null)).toBe('Fatture emesse di tutti gli anni');
    expect(viewTitle('received', { year: 2025, month: null })).toBe('Fatture ricevute di tutto il 2025');
    expect(viewParams(null)).toEqual({ anno: undefined, mese: undefined });
  });

  it('anno di una data', () => {
    expect(yearOf('2025-12-31')).toBe(2025);
    expect(yearOf(null)).toBeNull();
    expect(yearOf('ieri')).toBeNull();
  });
});

describe('richiesta all’API', () => {
  it('emesse di un cliente su tutti gli anni: nessun limite di data', () => {
    const params = pageParams({ cliente: CLIENT }, { param: 'cliente', id: CLIENT });
    expect(invoiceListQuery(params, FILTERS, 'issued', null)).toBe(`?limit=50&offset=0&direction=issued&clientId=${CLIENT}`);
    expect(summaryQuery('issued', 2025, params)).toBe(`?direction=issued&year=2025&clientId=${CLIENT}`);
  });

  it('ricevute di un fornitore in un mese, con stato e seconda pagina', () => {
    const params = pageParams({ verso: 'received', fornitore: SUPPLIER, anno: '2025', mese: '2', stato: 'unpaid', pagina: '2' }, { param: 'fornitore', id: SUPPLIER });
    expect(invoiceListQuery(params, FILTERS, 'received', { year: 2025, month: 2 })).toBe(
      `?limit=50&offset=50&direction=received&paymentStatus=unpaid&supplierId=${SUPPLIER}&from=2025-02-01&to=2025-02-28`,
    );
  });

  it('senza controparte: la richiesta di sempre', () => {
    const params = pageParams({}, null);
    expect(invoiceListQuery(params, FILTERS, 'issued', { year: 2026, month: null })).toBe('?limit=50&offset=0&direction=issued&from=2026-01-01&to=2026-12-31');
    expect(activeCounterparty(params)).toBeNull();
  });
});

describe('collegamenti con il filtro per controparte', () => {
  const params = pageParams({ cliente: CLIENT, stato: 'unpaid', q: 'NC' }, { param: 'cliente', id: CLIENT });

  it('fascia dei mesi, paginazione e filtri lo conservano', () => {
    expect(listHref('/fatture', params, { filters: periodParams({ year: 2025, month: 3 }) })).toBe(`/fatture?q=NC&stato=unpaid&cliente=${CLIENT}&anno=2025&mese=3`);
    expect(listHref('/fatture', params, { page: 2 })).toBe(`/fatture?q=NC&stato=unpaid&cliente=${CLIENT}&pagina=2`);
    expect(listHref('/fatture', params, { filters: { tipo: 'credit_note' } })).toBe(`/fatture?q=NC&stato=unpaid&cliente=${CLIENT}&tipo=credit_note`);
  });

  it('il comando apposito lo toglie e conserva il resto; «Tutti gli anni» toglie anno e mese', () => {
    const inYear = pageParams({ cliente: CLIENT, anno: '2025', mese: '4' }, { param: 'cliente', id: CLIENT });
    expect(counterpartyHrefs('/fatture', inYear)).toEqual({ remove: '/fatture?anno=2025&mese=4', allYears: `/fatture?cliente=${CLIENT}` });
    expect(counterpartyHrefs('/fatture', params).remove).toBe('/fatture?q=NC&stato=unpaid');
  });

  it('il cambio di verso lo toglie: le schede Emesse e Ricevute non portano parametri', () => {
    // Le schede in components/invoices.tsx puntano a /fatture e /fatture?verso=received; un cliente nelle ricevute si ignora.
    expect(readCounterparty({ verso: 'received', cliente: CLIENT }, 'received').filter).toBeNull();
  });

  it('rimando «Vedi tutte le fatture» dalla scheda: tutti gli anni', () => {
    expect(counterpartyInvoicesHref('client', CLIENT)).toBe(`/fatture?cliente=${CLIENT}`);
    expect(counterpartyInvoicesHref('supplier', SUPPLIER)).toBe(`/fatture?verso=received&fornitore=${SUPPLIER}`);
  });
});
