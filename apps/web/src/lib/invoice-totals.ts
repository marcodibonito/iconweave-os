// Righe di totale sotto l'elenco delle fatture: i numeri vengono dall'API (`totals` di `GET /invoices`, su tutti i
// documenti filtrati, note di credito sottratte, una voce per valuta); qui si scelgono solo le etichette. Nessuna
// somma: gli importi passano così come arrivano, li mostra `DocumentAmount`. Logica pura, provata in invoice-totals.test.ts.
import type { InvoiceListTotals } from '@iconweave/contracts';
import { countLabel } from './format';

export interface TotalsRow {
  key: string;
  label: string;
  currency: string;
  netAmount: string;
  vatAmount: string;
  totalAmount: string;
  dueAmount: string;
  openAmount: string;
}

/** Aggiunta all'etichetta quando i documenti sono più di quelli mostrati: nell'elenco, quelli delle altre pagine. */
export const OTHER_PAGES_NOTE = ', compresi quelli delle altre pagine';

/**
 * Una riga per valuta, in ordine di codice come le dà l'API; nessuna riga «totale generale» tra valute diverse.
 * Elenco vuoto ⇒ una riga a zero in euro. Con più pagine l'etichetta dice che il totale comprende anche le altre
 * (`moreNote`, per esempio «compresi quelli non mostrati» nella scheda di una controparte).
 */
export function totalsRows(totals: InvoiceListTotals, pages: number, moreNote: string = OTHER_PAGES_NOTE): TotalsRow[] {
  const others = pages > 1 ? moreNote : '';
  if (totals.byCurrency.length === 0) {
    return [
      {
        key: 'EUR',
        label: `Totale di ${countLabel(0, 'documento', 'documenti')}`,
        currency: 'EUR',
        netAmount: '0.00',
        vatAmount: '0.00',
        totalAmount: '0.00',
        dueAmount: '0.00',
        openAmount: '0.00',
      },
    ];
  }
  const several = totals.byCurrency.length > 1;
  return totals.byCurrency.map((item) => ({
    key: item.currency,
    label: several
      ? `Totale in ${item.currency}: ${countLabel(item.count, 'documento', 'documenti')}${others}`
      : `Totale di ${countLabel(item.count, 'documento', 'documenti')}${others}`,
    currency: item.currency,
    netAmount: item.netAmount,
    vatAmount: item.vatAmount,
    totalAmount: item.totalAmount,
    dueAmount: item.dueAmount,
    openAmount: item.openAmount,
  }));
}
