import { describe, expect, it } from 'vitest';
import { actionApiQuery, hasActionFilters, readActionParams } from './action-params';

// Filtri delle azioni logiche: dall'indirizzo della pagina alla richiesta all'API; valori non ammessi si ignorano.

describe('filtri delle azioni', () => {
  it('valori validi passano all’API con i nomi dei contratti', () => {
    const params = readActionParams({
      stato: 'uncertain',
      operazione: 'mail.message.send',
      agente: 'cmo',
      livello: 'L2',
      tipo: 'effect',
      dal: '2026-11-01',
      al: '2026-11-30',
      pagina: '2',
      perPagina: '25',
    });
    expect(hasActionFilters(params)).toBe(true);
    const query = new URLSearchParams(actionApiQuery(params).slice(1));
    expect(Object.fromEntries(query)).toEqual({
      limit: '25',
      offset: '25',
      state: 'uncertain',
      operationType: 'mail.message.send',
      agentKey: 'cmo',
      level: 'L2',
      effect: 'effect',
      from: '2026-11-01',
      to: '2026-11-30',
    });
  });

  it('valori non ammessi o malformati si ignorano; nessuna ricerca; periodo rovesciato tolto', () => {
    const params = readActionParams({
      stato: 'boh',
      operazione: 'MAIL SEND',
      agente: '<script>',
      livello: 'L9',
      tipo: 'tutto',
      dal: '2026-13-01',
      q: 'testo',
    });
    expect(params.filters).toEqual({});
    expect(params.q).toBe('');
    expect(hasActionFilters(params)).toBe(false);
    expect(readActionParams({ dal: '2026-11-30', al: '2026-11-01' }).filters).toEqual({});
    expect(actionApiQuery(readActionParams({}))).toBe('?limit=50&offset=0');
  });

  it('un’operazione tolta dal registro resta filtrabile per tipo', () => {
    expect(readActionParams({ operazione: 'fic.payments.list' }).filters).toEqual({ operazione: 'fic.payments.list' });
  });
});
