import type { InvoiceListTotals } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import { totalsRows } from './invoice-totals';

const eur = { currency: 'EUR', count: 23, netAmount: '18450.00', vatAmount: '4059.00', totalAmount: '22510.00', dueAmount: '20510.00', openAmount: '-122.50' };

describe('righe di totale sotto l’elenco', () => {
  it('una valuta, una pagina: importi dell’API passati così come sono, nessun accenno alle altre pagine', () => {
    expect(totalsRows({ count: 23, byCurrency: [eur] }, 1)).toEqual([
      { key: 'EUR', label: 'Totale di 23 documenti', currency: 'EUR', netAmount: '18450.00', vatAmount: '4059.00', totalAmount: '22510.00', dueAmount: '20510.00', openAmount: '-122.50' },
    ]);
  });

  it('più pagine: l’etichetta dice che il totale comprende anche le altre', () => {
    expect(totalsRows({ count: 23, byCurrency: [eur] }, 2)[0]?.label).toBe('Totale di 23 documenti, compresi quelli delle altre pagine');
  });

  it('più valute: una riga per valuta, nell’ordine dell’API, nessun totale generale', () => {
    const usd = { currency: 'USD', count: 1, netAmount: '99.99', vatAmount: '0.00', totalAmount: '99.99', dueAmount: '99.99', openAmount: '0.00' };
    const rows = totalsRows({ count: 24, byCurrency: [eur, usd] }, 1);
    expect(rows.map((r) => [r.label, r.currency, r.totalAmount])).toEqual([
      ['Totale in EUR: 23 documenti', 'EUR', '22510.00'],
      ['Totale in USD: 1 documento', 'USD', '99.99'],
    ]);
  });

  it('elenco vuoto: una riga a zero', () => {
    expect(totalsRows({ count: 0, byCurrency: [] }, 1)).toEqual([
      { key: 'EUR', label: 'Totale di 0 documenti', currency: 'EUR', netAmount: '0.00', vatAmount: '0.00', totalAmount: '0.00', dueAmount: '0.00', openAmount: '0.00' },
    ]);
  });

  it('nessun calcolo: gli importi restano quelli dell’API anche se non tornano tra loro', () => {
    const odd = { currency: 'EUR', count: 2, netAmount: '90.00', vatAmount: '19.80', totalAmount: '1.00', dueAmount: '5.00', openAmount: '7.00' };
    expect(totalsRows({ count: 2, byCurrency: [odd] }, 1)[0]).toMatchObject({ netAmount: '90.00', vatAmount: '19.80', totalAmount: '1.00' });
  });
});
