// Righe di totale sotto l'elenco delle fatture: i numeri vengono dall'API (`totals` di `GET /invoices`, su tutti i
// documenti filtrati, note di credito sottratte, una voce per valuta); qui si scelgono solo etichette e formato.
// Nessuna somma. Logica pura, provata in invoice-totals.test.ts.
import type { InvoiceListTotals } from '@iconweave/contracts';
import { formatSignedAmount } from './commission-labels';
import { countLabel } from './format';

export interface TotalsRow {
  key: string;
  label: string;
  totalText: string;
  dueText: string;
  openText: string;
}

/**
 * Una riga per valuta, in ordine di codice come le dà l'API; nessuna riga «totale generale» tra valute diverse.
 * Elenco vuoto ⇒ una riga a zero in euro. Con più pagine l'etichetta dice che il totale comprende anche le altre.
 */
export function totalsRows(totals: InvoiceListTotals, pages: number): TotalsRow[] {
  const others = pages > 1 ? ', compresi quelli delle altre pagine' : '';
  if (totals.byCurrency.length === 0) {
    const zero = formatSignedAmount('0.00', 'EUR');
    return [{ key: 'EUR', label: `Totale di ${countLabel(0, 'documento', 'documenti')}`, totalText: zero, dueText: zero, openText: zero }];
  }
  const several = totals.byCurrency.length > 1;
  return totals.byCurrency.map((item) => ({
    key: item.currency,
    label: several
      ? `Totale in ${item.currency}: ${countLabel(item.count, 'documento', 'documenti')}${others}`
      : `Totale di ${countLabel(item.count, 'documento', 'documenti')}${others}`,
    totalText: formatSignedAmount(item.totalAmount, item.currency),
    dueText: formatSignedAmount(item.dueAmount, item.currency),
    openText: formatSignedAmount(item.openAmount, item.currency),
  }));
}
