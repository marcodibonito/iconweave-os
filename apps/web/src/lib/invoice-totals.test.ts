import type { InvoiceListTotals } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import { totalsRows } from './invoice-totals';

const plain = (text: string): string => text.replace(/[  ]/g, ' ');
const rows = (totals: InvoiceListTotals, pages: number) =>
  totalsRows(totals, pages).map((row) => ({ ...row, totalText: plain(row.totalText), dueText: plain(row.dueText), openText: plain(row.openText) }));

const eur = { currency: 'EUR', count: 23, totalAmount: '22510.00', dueAmount: '20510.00', openAmount: '-122.50' };

describe('righe di totale sotto l’elenco', () => {
  it('una valuta, una pagina: importi dell’API con il segno, nessun accenno alle altre pagine', () => {
    expect(rows({ count: 23, byCurrency: [eur] }, 1)).toEqual([
      { key: 'EUR', label: 'Totale di 23 documenti', totalText: '22.510,00 €', dueText: '20.510,00 €', openText: '−122,50 €' },
    ]);
  });

  it('più pagine: l’etichetta dice che il totale comprende anche le altre', () => {
    expect(rows({ count: 23, byCurrency: [eur] }, 2)[0]?.label).toBe('Totale di 23 documenti, compresi quelli delle altre pagine');
  });

  it('più valute: una riga per valuta, nell’ordine dell’API, nessun totale generale', () => {
    const usd = { currency: 'USD', count: 1, totalAmount: '99.99', dueAmount: '99.99', openAmount: '0.00' };
    expect(rows({ count: 24, byCurrency: [eur, usd] }, 1)).toEqual([
      { key: 'EUR', label: 'Totale in EUR: 23 documenti', totalText: '22.510,00 €', dueText: '20.510,00 €', openText: '−122,50 €' },
      { key: 'USD', label: 'Totale in USD: 1 documento', totalText: '99,99 USD', dueText: '99,99 USD', openText: '0,00 USD' },
    ]);
  });

  it('elenco vuoto: una riga a zero', () => {
    expect(rows({ count: 0, byCurrency: [] }, 1)).toEqual([
      { key: 'EUR', label: 'Totale di 0 documenti', totalText: '0,00 €', dueText: '0,00 €', openText: '0,00 €' },
    ]);
  });

  it('nessun calcolo: gli importi restano quelli dell’API anche se non tornano tra loro', () => {
    const odd = { currency: 'EUR', count: 2, totalAmount: '1.00', dueAmount: '5.00', openAmount: '7.00' };
    expect(rows({ count: 2, byCurrency: [odd] }, 1)[0]).toMatchObject({ totalText: '1,00 €', dueText: '5,00 €', openText: '7,00 €' });
  });
});
