// Importo di un documento in pagina: il segno e il rosso li decide `shownAmount` (lib/invoice-amounts.ts). Il segno
// meno è scritto anche in parole per i lettori di schermo («meno 1.220,00 €»).
import type { InvoiceDocumentType } from '@iconweave/contracts';
import { shownAmount } from '../lib/invoice-amounts';

export function DocumentAmount({
  amount,
  currency,
  documentType = 'invoice',
}: {
  amount: string;
  currency: string;
  documentType?: InvoiceDocumentType;
}) {
  const shown = shownAmount(amount, currency, documentType);
  if (!shown.negative) return <>{shown.text}</>;
  return (
    <span className="inv-negative">
      <span aria-hidden="true">−</span>
      <span className="sr-only">meno </span>
      {shown.magnitude}
    </span>
  );
}

/**
 * Imponibile con l'IVA tra parentesi, i due valori come arrivano dall'API (mai ricavati l'uno dall'altro). La parte tra
 * parentesi non si spezza: sta sulla stessa riga o va a capo intera.
 */
export function NetWithVat({
  net,
  vat,
  currency,
  documentType = 'invoice',
}: {
  net: string;
  vat: string;
  currency: string;
  documentType?: InvoiceDocumentType;
}) {
  return (
    <span className="inv-net">
      <DocumentAmount amount={net} currency={currency} documentType={documentType} />{' '}
      <span className="inv-vat">
        <span className="sr-only">IVA </span>(<DocumentAmount amount={vat} currency={currency} documentType={documentType} />)
      </span>
    </span>
  );
}
