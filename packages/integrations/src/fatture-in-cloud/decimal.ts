// Importi esatti. Fatture in Cloud manda gli importi come numeri JSON: si leggono dal testo della risposta (mai da un
// `number` JavaScript, che arrotonda) e si convertono in centesimi interi. Il database li tiene in `numeric(14,2)`:
// al massimo 12 cifre intere e 2 decimali. Un valore con più decimali significativi, in notazione esponenziale o
// troppo grande non si arrotonda: si rifiuta, e chi importa lo segnala come avviso.

const DECIMAL = /^(-?)(0|[1-9]\d*)(?:\.(\d+))?$/;
const MAX_INTEGER_DIGITS = 12;

export type ExactAmount =
  | { ok: true; /** Forma canonica con due decimali, per esempio `-1234567.89` o `0.00`. */ value: string; cents: bigint }
  | { ok: false; reason: string };

/** Converte il testo di un numero (come compare nel JSON) in un importo esatto in centesimi. */
export function exactAmount(text: string): ExactAmount {
  const match = DECIMAL.exec(text);
  if (!match) return { ok: false, reason: `importo non rappresentabile esattamente (${text.slice(0, 40)})` };
  const [, sign, integer = '0', rawDecimals = ''] = match;
  const decimals = rawDecimals.replace(/0+$/, '');
  if (decimals.length > 2) return { ok: false, reason: `importo con più di due decimali (${text.slice(0, 40)})` };
  if (integer.length > MAX_INTEGER_DIGITS) return { ok: false, reason: `importo troppo grande (${text.slice(0, 40)})` };
  const magnitude = BigInt(integer) * 100n + BigInt(decimals.padEnd(2, '0'));
  const cents = sign === '-' ? -magnitude : magnitude;
  return { ok: true, value: formatCents(cents), cents };
}

/** Centesimi interi in testo con due decimali, senza passare dai numeri in virgola mobile. */
export function formatCents(cents: bigint): string {
  const negative = cents < 0n;
  const magnitude = negative ? -cents : cents;
  const integer = magnitude / 100n;
  const decimals = (magnitude % 100n).toString().padStart(2, '0');
  return `${negative ? '-' : ''}${integer.toString()}.${decimals}`;
}
