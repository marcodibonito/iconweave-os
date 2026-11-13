import { describe, expect, it } from 'vitest';
import { apiListQuery, type FilterSpec, listHref, pageSummary, readListParams } from './list-params';

const FILTERS: FilterSpec[] = [{ param: 'stato', apiParam: 'status', values: ['prospect', 'active', 'inactive'] }];

describe('parametri degli elenchi', () => {
  it('dall\'indirizzo della pagina alla richiesta all\'API', () => {
    const params = readListParams({ q: '  rossi ', stato: 'active', pagina: '3' }, FILTERS);
    expect(params).toEqual({ q: 'rossi', page: 3, filters: { stato: 'active' } });
    expect(apiListQuery(params, FILTERS)).toBe('?limit=20&offset=40&q=rossi&status=active');
  });

  it('valori non ammessi o malformati si ignorano', () => {
    const params = readListParams({ stato: 'cancellato', pagina: '-2', q: ['a', 'b'] }, FILTERS);
    expect(params).toEqual({ q: 'a', page: 1, filters: {} });
    expect(apiListQuery(params, FILTERS)).toBe('?limit=20&offset=0&q=a');
    expect(readListParams({ pagina: '0' }).page).toBe(1);
    expect(readListParams({ pagina: 'abc' }).page).toBe(1);
  });

  it('ricerca troppo lunga: tagliata al massimo dei contratti', () => {
    expect(readListParams({ q: 'x'.repeat(300) }).q).toHaveLength(200);
  });

  it('caratteri speciali codificati', () => {
    const params = readListParams({ q: 'a&b=c%' });
    expect(apiListQuery(params)).toBe('?limit=20&offset=0&q=a%26b%3Dc%25');
  });

  it('collegamenti: cambiare filtro riporta alla prima pagina, cambiare pagina mantiene il resto', () => {
    const params = readListParams({ q: 'rossi', stato: 'active', pagina: '2' }, FILTERS);
    expect(listHref('/clienti', params, { page: 3 })).toBe('/clienti?q=rossi&stato=active&pagina=3');
    expect(listHref('/clienti', params, { filters: { stato: 'inactive' } })).toBe('/clienti?q=rossi&stato=inactive');
    expect(listHref('/clienti', params, { filters: { stato: undefined } })).toBe('/clienti?q=rossi');
    expect(listHref('/clienti', readListParams({}))).toBe('/clienti');
  });

  it('riepilogo della pagina', () => {
    expect(pageSummary(57, 3, 17)).toEqual({ from: 41, to: 57, total: 57, page: 3, pages: 3 });
    expect(pageSummary(0, 1, 0)).toEqual({ from: 0, to: 0, total: 0, page: 1, pages: 1 });
  });
});
