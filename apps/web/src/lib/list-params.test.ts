import { MAX_LIMIT } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import {
  apiListQuery,
  capNotice,
  clearedHref,
  DEFAULT_PER_PAGE,
  type FilterSpec,
  keepFields,
  listHref,
  listPagination,
  pageSizeOf,
  pageSummary,
  PER_PAGE_CHOICES,
  readListParams,
  readPerPage,
} from './list-params';

const FILTERS: FilterSpec[] = [{ param: 'stato', apiParam: 'status', values: ['prospect', 'active', 'inactive'] }];

describe('parametri degli elenchi', () => {
  it('dall\'indirizzo della pagina alla richiesta all\'API', () => {
    const params = readListParams({ q: '  rossi ', stato: 'active', pagina: '3' }, FILTERS);
    expect(params).toEqual({ q: 'rossi', page: 3, perPage: '50', filters: { stato: 'active' } });
    expect(apiListQuery(params, FILTERS)).toBe('?limit=50&offset=100&q=rossi&status=active');
  });

  it('valori non ammessi o malformati si ignorano', () => {
    const params = readListParams({ stato: 'cancellato', pagina: '-2', q: ['a', 'b'] }, FILTERS);
    expect(params).toEqual({ q: 'a', page: 1, perPage: '50', filters: {} });
    expect(apiListQuery(params, FILTERS)).toBe('?limit=50&offset=0&q=a');
    expect(readListParams({ pagina: '0' }).page).toBe(1);
    expect(readListParams({ pagina: 'abc' }).page).toBe(1);
  });

  it('ricerca troppo lunga: tagliata al massimo dei contratti', () => {
    expect(readListParams({ q: 'x'.repeat(300) }).q).toHaveLength(200);
  });

  it('caratteri speciali codificati', () => {
    const params = readListParams({ q: 'a&b=c%' });
    expect(apiListQuery(params)).toBe('?limit=50&offset=0&q=a%26b%3Dc%25');
  });

  it('collegamenti: cambiare filtro riporta alla prima pagina, cambiare pagina mantiene il resto', () => {
    const params = readListParams({ q: 'rossi', stato: 'active', pagina: '2' }, FILTERS);
    expect(listHref('/clienti', params, { page: 3 })).toBe('/clienti?q=rossi&stato=active&pagina=3');
    expect(listHref('/clienti', params, { filters: { stato: 'inactive' } })).toBe('/clienti?q=rossi&stato=inactive');
    expect(listHref('/clienti', params, { filters: { stato: undefined } })).toBe('/clienti?q=rossi');
    expect(listHref('/clienti', readListParams({}))).toBe('/clienti');
  });

  it('riepilogo della pagina', () => {
    expect(pageSummary(57, 3, 17, 20)).toEqual({ from: 41, to: 57, total: 57, page: 3, pages: 3 });
    expect(pageSummary(0, 1, 0, 50)).toEqual({ from: 0, to: 0, total: 0, page: 1, pages: 1 });
  });
});

describe('quanti elementi per pagina', () => {
  it('scelte ammesse 25, 50, 100, tutti; predefinita 50', () => {
    expect(PER_PAGE_CHOICES).toEqual(['25', '50', '100', 'tutti']);
    expect(DEFAULT_PER_PAGE).toBe('50');
    for (const choice of PER_PAGE_CHOICES) expect(readPerPage({ perPagina: choice })).toBe(choice);
    expect(readPerPage({ perPagina: 'TUTTI' })).toBe('tutti');
  });

  it('assente o non ammessa ⇒ la predefinita, senza errore', () => {
    for (const value of [undefined, '', '10', '1000', '-25', '25.0', 'all', 'tutto', '50abc']) {
      expect(readPerPage(value === undefined ? {} : { perPagina: value })).toBe('50');
    }
    expect(readPerPage({ perPagina: ['100', '25'] })).toBe('100');
    expect(readListParams({ perPagina: 'mille' }).perPage).toBe('50');
  });

  it('righe chieste all\'API: «tutti» è il tetto dichiarato, mai «senza limite»', () => {
    expect(pageSizeOf('25')).toBe(25);
    expect(pageSizeOf('50')).toBe(50);
    expect(pageSizeOf('100')).toBe(100);
    expect(pageSizeOf('tutti')).toBe(MAX_LIMIT);
    expect(MAX_LIMIT).toBe(1000);
  });

  it('limit e offset dalla scelta e dalla pagina', () => {
    expect(apiListQuery(readListParams({ perPagina: '25', pagina: '3' }))).toBe('?limit=25&offset=50');
    expect(apiListQuery(readListParams({ perPagina: '100', pagina: '2' }))).toBe('?limit=100&offset=100');
    expect(apiListQuery(readListParams({ perPagina: 'tutti' }))).toBe('?limit=1000&offset=0');
    expect(apiListQuery(readListParams({ perPagina: 'tutti', pagina: '2' }))).toBe('?limit=1000&offset=1000');
    expect(apiListQuery(readListParams({ perPagina: 'tutti' }), [], 1)).toBe('?limit=1&offset=0');
  });

  it('nell\'indirizzo solo quando non è la predefinita; conservata cambiando pagina, filtro e ricerca', () => {
    const params = readListParams({ q: 'rossi', stato: 'active', perPagina: '100', pagina: '2' }, FILTERS);
    expect(listHref('/clienti', params)).toBe('/clienti?q=rossi&stato=active&perPagina=100&pagina=2');
    expect(listHref('/clienti', params, { page: 3 })).toBe('/clienti?q=rossi&stato=active&perPagina=100&pagina=3');
    expect(listHref('/clienti', params, { filters: { stato: 'inactive' } })).toBe('/clienti?q=rossi&stato=inactive&perPagina=100');
    expect(listHref('/clienti', params, { q: 'bianchi' })).toBe('/clienti?q=bianchi&stato=active&perPagina=100');
    expect(listHref('/fatture', readListParams({ anno: '2026', perPagina: '25' }, [{ param: 'anno', apiParam: 'x', values: ['2026'] }]), { filters: { mese: '3' } })).toBe(
      '/fatture?anno=2026&mese=3&perPagina=25',
    );
  });

  it('cambiare la scelta riporta alla prima pagina e conserva il resto', () => {
    const params = readListParams({ q: 'rossi', stato: 'active', pagina: '4' }, FILTERS);
    expect(listHref('/clienti', params, { perPage: '25' })).toBe('/clienti?q=rossi&stato=active&perPagina=25');
    expect(listHref('/clienti', params, { perPage: 'tutti' })).toBe('/clienti?q=rossi&stato=active&perPagina=tutti');
    expect(listHref('/clienti', readListParams({ perPagina: 'tutti', pagina: '2' }), { perPage: '50' })).toBe('/clienti');
  });

  it('moduli di ricerca e di filtro: campi nascosti con i filtri e la scelta', () => {
    expect(keepFields(readListParams({}), { stato: 'active', tipo: undefined })).toEqual({ stato: 'active' });
    expect(keepFields(readListParams({ perPagina: 'tutti' }), { stato: 'active' })).toEqual({ stato: 'active', perPagina: 'tutti' });
    expect(keepFields(readListParams({ perPagina: '25' }))).toEqual({ perPagina: '25' });
  });

  it('«Togli i filtri» conserva la scelta', () => {
    const params = readListParams({ q: 'x', stato: 'active', perPagina: '100', pagina: '3' }, FILTERS);
    expect(clearedHref('/clienti', params)).toBe('/clienti?perPagina=100');
    expect(clearedHref('/clienti', readListParams({ stato: 'active' }, FILTERS))).toBe('/clienti');
  });
});

describe('paginazione di un elenco', () => {
  it('riga di stato, pagine e collegamenti delle quattro scelte con quella attiva', () => {
    const params = readListParams({ stato: 'active', pagina: '2' }, FILTERS);
    const pagination = listPagination('/clienti', params, 137, 50);
    expect(pagination).toMatchObject({ from: 51, to: 100, total: 137, page: 2, pages: 3, capNotice: null });
    expect(pagination.prevHref).toBe('/clienti?stato=active');
    expect(pagination.nextHref).toBe('/clienti?stato=active&pagina=3');
    expect(pagination.perPage).toEqual([
      { value: '25', label: '25', href: '/clienti?stato=active&perPagina=25', active: false },
      { value: '50', label: '50', href: '/clienti?stato=active', active: true },
      { value: '100', label: '100', href: '/clienti?stato=active&perPagina=100', active: false },
      { value: 'tutti', label: 'Tutti', href: '/clienti?stato=active&perPagina=tutti', active: false },
    ]);
  });

  it('con «tutti» entro il tetto: una pagina sola, nessun avviso', () => {
    const pagination = listPagination('/clienti', readListParams({ perPagina: 'tutti' }), 137, 137);
    expect(pagination).toMatchObject({ from: 1, to: 137, pages: 1, prevHref: null, nextHref: null, capNotice: null });
    expect(pagination.perPage.find((link) => link.active)?.value).toBe('tutti');
  });

  it('con «tutti» oltre il tetto: lo dice in parole e offre le pagine', () => {
    const first = listPagination('/clienti', readListParams({ perPagina: 'tutti' }), 3214, 1000);
    expect(first).toMatchObject({ from: 1, to: 1000, pages: 4, nextHref: '/clienti?perPagina=tutti&pagina=2' });
    expect(first.capNotice).toBe('Mostrati i primi 1.000 di 3.214: «Tutti» ne mostra al massimo 1.000 per pagina, usa le pagine per vedere gli altri.');
    const last = listPagination('/clienti', readListParams({ perPagina: 'tutti', pagina: '4' }), 3214, 214);
    expect(last.capNotice).toBe('Mostrati 3.001–3.214 di 3.214: «Tutti» ne mostra al massimo 1.000 per pagina, usa le pagine per vedere gli altri.');
  });

  it('l\'avviso solo con «tutti»: con 100 per pagina le pagine bastano a dirlo', () => {
    expect(listPagination('/clienti', readListParams({ perPagina: '100' }), 3214, 100).capNotice).toBeNull();
    expect(capNotice(pageSummary(1000, 1, 1000, 1000), 'tutti')).toBeNull();
    expect(capNotice(pageSummary(1001, 1, 1000, 1000), 'tutti')).not.toBeNull();
    expect(capNotice(pageSummary(1001, 2, 0, 1000), 'tutti')).toBeNull();
  });
});

describe('elenco in una sezione con i suoi parametri', () => {
  const NAMES = { page: 'paginaDiario', perPage: 'perPaginaDiario', anchor: 'diario' };

  it('legge pagina e scelta dai nomi propri, ignorando quelli comuni', () => {
    const params = readListParams({ pagina: '4', perPagina: '25', paginaDiario: '2', perPaginaDiario: '100' }, [], NAMES);
    expect(params.page).toBe(2);
    expect(params.perPage).toBe('100');
    expect(apiListQuery(params)).toBe('?limit=100&offset=100');
  });

  it('i collegamenti usano i nomi propri e tornano alla sezione', () => {
    const params = readListParams({ paginaDiario: '2' }, [], NAMES);
    const pagination = listPagination('/iniziative/abc', params, 120, 50);
    expect(pagination.prevHref).toBe('/iniziative/abc#diario');
    expect(pagination.nextHref).toBe('/iniziative/abc?paginaDiario=3#diario');
    expect(pagination.perPage.find((link) => link.value === '25')?.href).toBe('/iniziative/abc?perPaginaDiario=25#diario');
  });

  it('senza nomi propri resta tutto come prima', () => {
    const params = readListParams({ pagina: '2' });
    expect(params.names).toBeUndefined();
    expect(listHref('/clienti', params, { page: 3 })).toBe('/clienti?pagina=3');
  });
});
