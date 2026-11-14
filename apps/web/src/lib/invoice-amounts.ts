// Come si mostra un importo di un documento: l'unico punto in cui il tipo del documento decide il segno in pagina.
// L'API restituisce gli importi delle note di credito positivi, come Fatture in Cloud; in pagina una nota di credito
// storna, quindi i suoi importi hanno il segno meno (e il rosso), coerenti con le righe di totale dove si sottraggono.
// Nessun calcolo sul valore: cambia solo il segno mostrato. Logica pura, provata in invoice-amounts.test.ts.
import type { InvoiceDocumentType } from '@iconweave/contracts';
import { formatSignedAmount, isNegative, isPositive } from './commission-labels';
import { formatAmount } from './format';

export interface ShownAmount {
  /** Testo completo con il segno tipografico ("−1.220,00 €"); uno zero resta senza segno. */
  text: string;
  /** Importo senza segno ("1.220,00 €"), per scrivere il segno a parte (meno leggibile dai lettori di schermo). */
  magnitude: string;
  negative: boolean;
}

/**
 * Importo come si mostra: per una nota di credito un importo positivo diventa negativo; uno zero resta zero; un importo
 * già negativo non raddoppia il segno. Per gli altri documenti (e per i totali dell'API) il segno è quello dell'API.
 */
export function shownAmount(amount: string, currency: string, documentType: InvoiceDocumentType = 'invoice'): ShownAmount {
  const value = amount.trim();
  const flip = documentType === 'credit_note' && isPositive(value);
  const negative = flip || isNegative(value);
  const magnitude = formatAmount(value.replace(/^-/, ''), currency);
  return { text: flip ? `−${magnitude}` : formatSignedAmount(value, currency), magnitude, negative };
}
