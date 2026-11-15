import { describe, expect, it } from 'vitest';
import {
  AGREEMENT_LIST,
  COMMISSION_LIST,
  commissionApiQuery,
  hasCommissionFilters,
  PAYMENT_LIST,
  readCommissionParams,
} from './commission-params';

const AGENT = '00000000-0000-4000-8000-000000000001';

describe('filtri delle righe di provvigione', () => {
  it('dall\'indirizzo della pagina alla richiesta all\'API', () => {
    const params = readCommissionParams(
      { agente: AGENT, stato: 'payable', tipo: 'accrual', anomalia: 'true', dal: '2026-01-01', al: '2026-12-31', pagina: '2', q: 'ignorata' },
      COMMISSION_LIST,
    );
    expect(params).toEqual({
      q: '',
      page: 2,
      perPage: '50',
      filters: { agente: AGENT, stato: 'payable', tipo: 'accrual', anomalia: 'true', dal: '2026-01-01', al: '2026-12-31' },
    });
    expect(commissionApiQuery(params, COMMISSION_LIST)).toBe(
      `?limit=50&offset=50&status=payable&kind=accrual&anomaly=true&supplierId=${AGENT}&from=2026-01-01&to=2026-12-31`,
    );
    expect(hasCommissionFilters(params)).toBe(true);
  });

  it('valori non ammessi o malformati si ignorano, mai un errore', () => {
    const params = readCommissionParams({ agente: 'mario', stato: 'reversed', anomalia: 'si', dal: '13/11/2026', accordo: AGENT.toUpperCase() }, COMMISSION_LIST);
    expect(params.filters).toEqual({ accordo: AGENT });
  });

  it('periodo rovesciato: la fine si toglie, l\'API lo rifiuterebbe', () => {
    const params = readCommissionParams({ dal: '2026-12-01', al: '2026-01-01' }, COMMISSION_LIST);
    expect(params.filters).toEqual({ dal: '2026-12-01' });
  });

  it('senza filtri: solo la pagina', () => {
    const params = readCommissionParams({}, COMMISSION_LIST);
    expect(commissionApiQuery(params, COMMISSION_LIST)).toBe('?limit=50&offset=0');
    expect(hasCommissionFilters(params)).toBe(false);
  });
});

describe('filtri di accordi e pagamenti', () => {
  it('accordi: agente, ambito, stato', () => {
    const params = readCommissionParams({ agente: AGENT, ambito: 'client_invoices', stato: 'ended', dal: '2026-01-01' }, AGREEMENT_LIST);
    expect(commissionApiQuery(params, AGREEMENT_LIST)).toBe(`?limit=50&offset=0&scope=client_invoices&status=ended&supplierId=${AGENT}`);
  });

  it('pagamenti: agente e periodo', () => {
    const params = readCommissionParams({ agente: AGENT, dal: '2026-01-01', stato: 'paid' }, PAYMENT_LIST);
    expect(commissionApiQuery(params, PAYMENT_LIST)).toBe(`?limit=50&offset=0&supplierId=${AGENT}&from=2026-01-01`);
  });
});
