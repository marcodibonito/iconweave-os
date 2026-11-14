import type { InvoiceListCurrencyTotals, InvoiceListTotals } from '@iconweave/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { InvoiceTotalsFooter } from './invoice-totals';

// Righe di piede dell'elenco delle fatture, rese come testo dentro una tabella vera.
const render = (totals: InvoiceListTotals, pages = 1) =>
  renderToStaticMarkup(
    <table>
      <tfoot>
        <InvoiceTotalsFooter totals={totals} pages={pages} leading={3} trailing={2} />
      </tfoot>
    </table>,
  ).replace(/[  ]/g, ' ');

const item = (fields: Partial<InvoiceListCurrencyTotals>): InvoiceListCurrencyTotals => ({
  currency: 'EUR',
  count: 1,
  netAmount: '0.00',
  vatAmount: '0.00',
  totalAmount: '0.00',
  dueAmount: '0.00',
  openAmount: '0.00',
  ...fields,
});

describe('piede dell’elenco delle fatture', () => {
  it('etichetta come intestazione di riga, imponibile (IVA) e tre importi allineati alle colonne, celle vuote dopo', () => {
    const html = render({ count: 3, byCurrency: [item({ count: 3, netAmount: '20450.00', vatAmount: '4500.25', totalAmount: '24950.25', dueAmount: '24950.25', openAmount: '2440.25' })] });
    expect(html).toContain('<th scope="row" colSpan="3" class="ui-cell-primary">Totale di 3 documenti</th>');
    expect(html).toContain('<td data-label="Imponibile (I.V.A.)" class="ui-num"><span class="inv-net">20.450,00 € <span class="inv-vat"><span class="sr-only">IVA </span>(4.500,25 €)</span></span></td>');
    expect(html).toContain('<td data-label="Totale" class="ui-num">24.950,25 €</td>');
    expect(html).toContain('<td data-label="Dovuto" class="ui-num">24.950,25 €</td>');
    expect(html).toContain('<td data-label="Residuo" class="ui-num">2.440,25 €</td>');
    expect(html).toContain('<td colSpan="2" class="ui-table-total-pad"></td>');
    expect(html.match(/<tr /g)).toHaveLength(1);
  });

  it('totale negativo: segno meno anche in parole e in rosso', () => {
    const html = render({ count: 2, byCurrency: [item({ count: 2, totalAmount: '-793.00', netAmount: '-650.00', vatAmount: '-143.00' })] });
    expect(html).toContain('<td data-label="Totale" class="ui-num"><span class="inv-negative"><span aria-hidden="true">−</span><span class="sr-only">meno </span>793,00 €</span></td>');
    expect(html).toContain('<span class="sr-only">IVA </span>(<span class="inv-negative"><span aria-hidden="true">−</span><span class="sr-only">meno </span>143,00 €</span>)');
    expect(html).toContain('<td data-label="Dovuto" class="ui-num">0,00 €</td>');
  });

  it('due valute: due righe; vuoto: una riga a zero', () => {
    const two = render({ count: 2, byCurrency: [item({ totalAmount: '10.00' }), item({ currency: 'USD', totalAmount: '5.00' })] }, 3);
    expect(two.match(/class="ui-table-total"/g)).toHaveLength(2);
    expect(two).toContain('Totale in USD: 1 documento, compresi quelli delle altre pagine');
    expect(render({ count: 0, byCurrency: [] })).toContain('Totale di 0 documenti');
  });

  it('nessun markup dai dati: una valuta strana resta testo', () => {
    const html = render({ count: 1, byCurrency: [item({ currency: '<b>X</b>', totalAmount: '<i>1</i>' })] });
    expect(html).not.toContain('<b>');
    expect(html).not.toContain('<i>');
  });
});
