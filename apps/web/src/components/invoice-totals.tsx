// Totali sotto l'elenco delle fatture, come righe di piede della tabella. I numeri vengono dall'API; un totale negativo
// (note di credito prevalenti) ha il segno meno e il rosso come le righe delle note di credito.
import type { InvoiceListTotals } from '@iconweave/contracts';
import { totalsRows } from '../lib/invoice-totals';
import { DocumentAmount, NetWithVat } from './amount';

/**
 * Righe di piede dell'elenco delle fatture: imponibile (IVA), totale, dovuto e residuo di tutti i documenti filtrati
 * (dall'API), una riga per valuta. `leading` e `trailing` sono le colonne prima e dopo i quattro importi.
 */
export function InvoiceTotalsFooter({
  totals,
  pages,
  leading,
  trailing,
  moreNote,
}: {
  totals: InvoiceListTotals;
  pages: number;
  leading: number;
  trailing: number;
  /** Aggiunta all'etichetta quando i documenti sono più di quelli mostrati (predefinita: quelli delle altre pagine). */
  moreNote?: string;
}) {
  return (
    <>
      {totalsRows(totals, pages, moreNote).map((row) => (
        <tr key={row.key} className="ui-table-total">
          <th scope="row" colSpan={leading} className="ui-cell-primary">
            {row.label}
          </th>
          <td data-label="Imponibile (I.V.A.)" className="ui-num">
            <NetWithVat net={row.netAmount} vat={row.vatAmount} currency={row.currency} />
          </td>
          <td data-label="Totale" className="ui-num">
            <DocumentAmount amount={row.totalAmount} currency={row.currency} />
          </td>
          <td data-label="Dovuto" className="ui-num">
            <DocumentAmount amount={row.dueAmount} currency={row.currency} />
          </td>
          <td data-label="Residuo" className="ui-num">
            <DocumentAmount amount={row.openAmount} currency={row.currency} />
          </td>
          {trailing > 0 && <td colSpan={trailing} className="ui-table-total-pad" />}
        </tr>
      ))}
    </>
  );
}
