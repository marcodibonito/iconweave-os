import { describe, expect, it } from 'vitest';
import { activeView, dayHref, deadlineApiQuery, readDeadlineParams } from './deadline-params';
import { listHref } from './list-params';

describe('parametri dello scadenzario', () => {
  it('senza parametri: vista aperte, prima pagina, inviata comunque all\'API', () => {
    const params = readDeadlineParams({});
    expect(activeView(params)).toBe('open');
    expect(deadlineApiQuery(params)).toBe('?limit=50&offset=0&view=open');
  });

  it('vista, tipo, ricerca e pagina dall\'indirizzo alla richiesta', () => {
    const params = readDeadlineParams({ vista: 'overdue', tipo: 'f24', q: ' iva ', pagina: '2' });
    expect(activeView(params)).toBe('overdue');
    expect(deadlineApiQuery(params)).toBe('?limit=50&offset=50&q=iva&view=overdue&kind=f24');
  });

  it('valori non ammessi si ignorano', () => {
    const params = readDeadlineParams({ vista: 'tutte', tipo: 'boh', dal: '2026-02-30', al: 'ieri' });
    expect(params.filters).toEqual({});
  });

  it('intervallo di date: inviato come from e to', () => {
    const params = readDeadlineParams({ dal: '2026-11-20', al: '2026-11-20' });
    expect(deadlineApiQuery(params)).toBe('?limit=50&offset=0&from=2026-11-20&to=2026-11-20&view=open');
  });

  it('intervallo rovesciato: resta solo "dal"', () => {
    expect(readDeadlineParams({ dal: '2026-11-20', al: '2026-11-01' }).filters).toEqual({ dal: '2026-11-20' });
  });

  it('cambiare vista riporta alla prima pagina e tiene il tipo', () => {
    const params = readDeadlineParams({ tipo: 'manual', pagina: '3' });
    expect(listHref('/scadenze', params, { filters: { vista: 'closed' } })).toBe('/scadenze?tipo=manual&vista=closed');
  });

  it('giorno del calendario ⇒ scadenzario di quel giorno', () => {
    expect(dayHref('2026-11-20')).toBe('/scadenze?dal=2026-11-20&al=2026-11-20');
  });
});
