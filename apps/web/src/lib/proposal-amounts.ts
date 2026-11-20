// Totale d'aiuto del modulo della nuova versione dell'offerta: stessa regola dell'API (`computeProposalAmounts` di
// `@iconweave/core`, che l'interfaccia non importa), in interi esatti (BigInt), mai in virgola mobile: importo di riga =
// quantità × importo unitario, half-up al centesimo; imponibile di riga = importo di riga meno lo sconto, half-up;
// imponibile = somma degli imponibili; IVA per aliquota (e natura per lo 0) = somma degli imponibili del gruppo ×
// aliquota, half-up; totale = imponibile + IVA (migrazione 0035). È solo un aiuto: gli importi veri li calcola e li salva
// l'API, e il database li ricontrolla. Gli ingressi sono quelli scritti nel modulo (anche con la virgola); una riga non
// leggibile rende il totale «non calcolabile», mai un numero sbagliato; una riga senza aliquota lascia l'IVA scoperta.
import { normalizeAmountInput } from './format';

const AMOUNT = /^\d{1,12}(?:\.\d{1,2})?$/;
const QUANTITY = /^\d{1,8}(?:\.\d{1,2})?$/;
const DISCOUNT = /^\d{1,3}(?:\.\d{1,2})?$/;
/** Aliquote ammesse, dalla più alta (stesso ordine del riepilogo dell'API). */
const RATES = ['22', '10', '5', '4', '0'] as const;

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

/** Sconto in centesimi di punto (12,5% ⇒ 1250), oppure null se non leggibile o oltre 100; vuoto ⇒ 0. */
export function helperDiscountHundredths(discount: string): bigint | null {
  const value = discount.trim().replace(',', '.');
  if (value === '') return 0n;
  if (!DISCOUNT.test(value)) return null;
  const hundredth = hundredths(value);
  return hundredth > 10000n ? null : hundredth;
}

/** Imponibile di riga: importo di riga meno lo sconto, half-up al centesimo. */
export function helperNetCents(lineCents: bigint, discountHundredths: bigint): bigint {
  return (lineCents * (10000n - discountHundredths) + 5000n) / 10000n;
}

export interface HelperVatEntry {
  vatRate: string;
  vatNature: string | null;
  taxableAmount: string;
  vatAmount: string;
}

export interface HelperRow {
  quantity: string;
  unitAmount: string;
  /** Sconto in percentuale (vuoto o assente ⇒ 0). */
  discountPercent?: string;
  /** Aliquota («22», «0»…); vuota o null ⇒ IVA non calcolabile. */
  vatRate?: string | null;
  vatNature?: string | null;
}

export type HelperTotal =
  | {
      kind: 'ok';
      /** Imponibili di riga (dopo lo sconto). */
      lines: string[];
      /** Importi di riga prima dello sconto. */
      grossLines: string[];
      /** Imponibile della versione. */
      total: string;
      /** IVA per aliquota, IVA e totale; null se almeno una riga non ha l'aliquota. */
      vat: { summary: HelperVatEntry[]; vatAmount: string; grossAmount: string } | null;
    }
  | { kind: 'incomplete'; firstInvalid: number }
  | { kind: 'empty' };

/** Righe, imponibile, IVA e totale d'aiuto. Una riga non leggibile ⇒ `incomplete` con la sua posizione (da 1). */
export function helperTotal(rows: readonly HelperRow[]): HelperTotal {
  if (rows.length === 0) return { kind: 'empty' };
  let total = 0n;
  const lines: string[] = [];
  const grossLines: string[] = [];
  const groups = new Map<string, { rate: string; nature: string | null; taxable: bigint }>();
  let vatComplete = true;
  for (const [index, row] of rows.entries()) {
    const cents = helperLineCents(row.quantity, row.unitAmount);
    const discount = helperDiscountHundredths(row.discountPercent ?? '');
    if (cents === null || discount === null) return { kind: 'incomplete', firstInvalid: index + 1 };
    const net = helperNetCents(cents, discount);
    total += net;
    grossLines.push(centsText(cents));
    lines.push(centsText(net));
    const rate = row.vatRate ?? '';
    if (!(RATES as readonly string[]).includes(rate) || (rate === '0' && !row.vatNature)) {
      vatComplete = false;
      continue;
    }
    const nature = rate === '0' ? (row.vatNature ?? null) : null;
    const key = `${rate}|${nature ?? ''}`;
    const group = groups.get(key) ?? { rate, nature, taxable: 0n };
    group.taxable += net;
    groups.set(key, group);
  }
  if (!vatComplete) return { kind: 'ok', lines, grossLines, total: centsText(total), vat: null };
  const summary = [...groups.values()]
    .sort((a, b) => RATES.indexOf(a.rate as (typeof RATES)[number]) - RATES.indexOf(b.rate as (typeof RATES)[number]) || (a.nature ?? '').localeCompare(b.nature ?? '', 'en', { numeric: true }))
    .map((group) => ({ ...group, vat: (group.taxable * BigInt(group.rate) * 100n + 5000n) / 10000n }));
  const vatCents = summary.reduce((sum, group) => sum + group.vat, 0n);
  return {
    kind: 'ok',
    lines,
    grossLines,
    total: centsText(total),
    vat: {
      summary: summary.map((group) => ({ vatRate: group.rate, vatNature: group.nature, taxableAmount: centsText(group.taxable), vatAmount: centsText(group.vat) })),
      vatAmount: centsText(vatCents),
      grossAmount: centsText(total + vatCents),
    },
  };
}
