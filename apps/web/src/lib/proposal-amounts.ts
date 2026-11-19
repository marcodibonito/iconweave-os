// Totale d'aiuto del modulo della nuova versione dell'offerta: stessa regola dell'API (`computeProposalAmounts` di
// `@iconweave/core`, che l'interfaccia non importa), in interi esatti (BigInt), mai in virgola mobile: importo di riga =
// quantità × importo unitario, half-up al centesimo; totale = somma delle righe. È solo un aiuto: l'importo vero lo
// calcola e lo salva l'API, e il database lo ricontrolla. Gli ingressi sono quelli scritti nel modulo (anche con la
// virgola); una riga non leggibile rende il totale «non calcolabile», mai un numero sbagliato.
import { normalizeAmountInput } from './format';

const AMOUNT = /^\d{1,12}(?:\.\d{1,2})?$/;
const QUANTITY = /^\d{1,8}(?:\.\d{1,2})?$/;

function hundredths(value: string): bigint {
  const [whole = '0', fraction = ''] = value.split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
}

/** Centesimi ⇒ testo decimale con il punto e due decimali ("1250.50"). */
export function centsText(cents: bigint): string {
  const sign = cents < 0n ? '-' : '';
  const abs = cents < 0n ? -cents : cents;
  return `${sign}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
}

/** Importo di riga in centesimi, oppure null se quantità o importo non sono leggibili (o la quantità è zero). */
export function helperLineCents(quantity: string, unitAmount: string): bigint | null {
  const q = normalizeAmountInput(quantity.trim());
  const a = normalizeAmountInput(unitAmount.trim());
  if (!QUANTITY.test(q) || !AMOUNT.test(a)) return null;
  const qh = hundredths(q);
  if (qh <= 0n) return null;
  return (qh * hundredths(a) + 50n) / 100n;
}

export type HelperTotal = { kind: 'ok'; lines: string[]; total: string } | { kind: 'incomplete'; firstInvalid: number } | { kind: 'empty' };

/** Righe e totale d'aiuto. Una riga non leggibile ⇒ `incomplete` con la sua posizione (da 1). */
export function helperTotal(rows: ReadonlyArray<{ quantity: string; unitAmount: string }>): HelperTotal {
  if (rows.length === 0) return { kind: 'empty' };
  let total = 0n;
  const lines: string[] = [];
  for (const [index, row] of rows.entries()) {
    const cents = helperLineCents(row.quantity, row.unitAmount);
    if (cents === null) return { kind: 'incomplete', firstInvalid: index + 1 };
    total += cents;
    lines.push(centsText(cents));
  }
  return { kind: 'ok', lines, total: centsText(total) };
}
