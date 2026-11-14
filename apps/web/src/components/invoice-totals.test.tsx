import type { InvoiceListTotals } from '@iconweave/contracts';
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

describe('piede dell’elenco delle fatture', () => {
  it('etichetta come intestazione di riga, tre importi allineati alle colonne, celle vuote dopo', () => {
    const html = render({ count: 3, byCurrency: [{ currency: 'EUR', count: 3, totalAmount: '24950.25', dueAmount: '24950.25', openAmount: '2440.25' }] });
    expect(html).toContain('<th scope="row" colSpan="3" class="ui-cell-primary">Totale di 3 documenti</th>');
    expect(html).toContain('<td data-label="Totale" class="ui-num">24.950,25 €</td>');
    expect(html).toContain('<td data-label="Dovuto" class="ui-num">24.950,25 €</td>');
    expect(html).toContain('<td data-label="Residuo" class="ui-num">2.440,25 €</td>');
    expect(html).toContain('<td colSpan="2" class="ui-table-total-pad"></td>');
    expect(html.match(/<tr /g)).toHaveLength(1);
  });

  it('due valute: due righe; vuoto: una riga a zero', () => {
    const two = render({
      count: 2,
      byCurrency: [
        { currency: 'EUR', count: 1, totalAmount: '10.00', dueAmount: '10.00', openAmount: '10.00' },
        { currency: 'USD', count: 1, totalAmount: '5.00', dueAmount: '5.00', openAmount: '5.00' },
      ],
    }, 3);
    expect(two.match(/class="ui-table-total"/g)).toHaveLength(2);
    expect(two).toContain('Totale in USD: 1 documento, compresi quelli delle altre pagine');
    expect(render({ count: 0, byCurrency: [] })).toContain('Totale di 0 documenti');
  });

  it('nessun markup dai dati: una valuta strana resta testo', () => {
    const html = render({ count: 1, byCurrency: [{ currency: '<b>X</b>', count: 1, totalAmount: '<i>1</i>', dueAmount: '1.00', openAmount: '1.00' }] });
    expect(html).not.toContain('<b>');
    expect(html).not.toContain('<i>');
  });
});
