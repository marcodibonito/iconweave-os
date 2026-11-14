// Totali sotto l'elenco delle fatture, come righe di piede della tabella. I numeri vengono dall'API.
import type { InvoiceListTotals } from '@iconweave/contracts';
import { totalsRows } from '../lib/invoice-totals';

/**
 * Righe di piede dell'elenco delle fatture: totale, dovuto e residuo di tutti i documenti filtrati (dall'API), una
 * riga per valuta. `leading` e `trailing` sono le colonne prima e dopo i tre importi.
 */
export function InvoiceTotalsFooter({ totals, pages, leading, trailing }: { totals: InvoiceListTotals; pages: number; leading: number; trailing: number }) {
  return (
    <>
      {totalsRows(totals, pages).map((row) => (
        <tr key={row.key} className="ui-table-total">
          <th scope="row" colSpan={leading} className="ui-cell-primary">
            {row.label}
          </th>
          <td data-label="Totale" className="ui-num">
            {row.totalText}
          </td>
          <td data-label="Dovuto" className="ui-num">
            {row.dueText}
          </td>
          <td data-label="Residuo" className="ui-num">
            {row.openText}
          </td>
          {trailing > 0 && <td colSpan={trailing} className="ui-table-total-pad" />}
        </tr>
      ))}
    </>
  );
}
