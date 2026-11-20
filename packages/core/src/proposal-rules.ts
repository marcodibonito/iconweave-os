// Regole pure del contenuto di un'offerta (migrazione 0029): importo di riga = quantità × importo unitario arrotondato
// al centesimo (half-up), totale della versione = somma delle righe. Dalla migrazione 0035 (puntata 41) ogni riga ha
// uno sconto in percentuale e un'aliquota IVA: imponibile di riga = importo di riga × (100 − sconto) / 100, half-up al
// centesimo; l'importo della versione è l'imponibile (somma degli imponibili di riga); l'IVA si calcola per aliquota
// (e natura, per lo zero) sulla somma degli imponibili, half-up al centesimo; totale = imponibile + IVA. Tutto in interi esatti (BigInt), mai in virgola
// mobile; gli importi entrano ed escono come stringhe decimali con il punto, come nell'API e nel database. Le usano l'API
// (che salva) e l'interfaccia (che mostra un totale d'aiuto, senza salvarlo). Il database ricontrolla lo stesso calcolo
// (`proposal_items_line_amount_ck`, `proposals_items_total_ck`). I centesimi si scrivono con `formatCents` delle provvigioni.
import { formatCents } from './commission-rules.js';

/** Importo non negativo con al più 2 decimali, al più 12 cifre intere (`numeric(14,2)`). */
export const PROPOSAL_AMOUNT_PATTERN = /^\d{1,12}(?:\.\d{1,2})?$/;
/** Quantità positiva con al più 2 decimali, al più 8 cifre intere (`numeric(10,2)`). */
export const PROPOSAL_QUANTITY_PATTERN = /^\d{1,8}(?:\.\d{1,2})?$/;
/** Massimo rappresentabile in `numeric(14,2)`, in centesimi. */
export const PROPOSAL_MAX_CENTS = 99_999_999_999_999n;
/** Righe al massimo in una versione (lo impone anche il database: posizione 1–100). */
export const PROPOSAL_MAX_ITEMS = 100;

export type ProposalRuleCode =
  | 'AMOUNT_INVALID'
  | 'QUANTITY_INVALID'
  | 'AMOUNT_TOO_LARGE'
  | 'DISCOUNT_INVALID'
  | 'VAT_RATE_INVALID'
  | 'VAT_NATURE_INVALID'
  | 'VAT_NATURE_REQUIRED'
  | 'VAT_NATURE_NOT_ALLOWED';

/** Campo della riga a cui si riferisce un errore (per il campo `items.N.<campo>` dell'API). */
export type ProposalRuleField = 'quantity' | 'unitAmount' | 'discountPercent' | 'vatRate' | 'vatNature';

export class ProposalRuleError extends Error {
  constructor(
    readonly code: ProposalRuleCode,
    message: string,
    /** Riga (da 0) e campo, quando l'errore è di una riga. */
    readonly index: number | null = null,
    readonly field: ProposalRuleField | null = null,
  ) {
    super(message);
    this.name = 'ProposalRuleError';
  }
}

/** Testo decimale con al più 2 decimali ⇒ centesimi (o centesimi di unità per le quantità). */
function hundredths(text: string): bigint {
  const [whole, fraction = ''] = text.split('.');
  return BigInt(whole ?? '0') * 100n + BigInt(fraction.padEnd(2, '0'));
}

/** Importo (`"1250.5"`) ⇒ centesimi. Formato non valido ⇒ `ProposalRuleError('AMOUNT_INVALID')`. */
export function parseProposalAmountCents(text: string): bigint {
  const value = text.trim();
  if (!PROPOSAL_AMOUNT_PATTERN.test(value)) throw new ProposalRuleError('AMOUNT_INVALID', `Importo non valido: ${text}`);
  return hundredths(value);
}

/** Quantità (`"1.5"`) ⇒ centesimi di unità, maggiore di zero. Altrimenti `ProposalRuleError('QUANTITY_INVALID')`. */
export function parseQuantityHundredths(text: string): bigint {
  const value = text.trim();
  if (!PROPOSAL_QUANTITY_PATTERN.test(value)) throw new ProposalRuleError('QUANTITY_INVALID', `Quantità non valida: ${text}`);
  const parsed = hundredths(value);
  if (parsed <= 0n) throw new ProposalRuleError('QUANTITY_INVALID', 'La quantità è maggiore di zero');
  return parsed;
}

/**
 * Importo di riga in centesimi: quantità (centesimi di unità) × importo unitario (centesimi), diviso 100 con
 * arrotondamento half-up (i valori sono non negativi).
 */
export function lineAmountCents(quantityHundredths: bigint, unitAmountCents: bigint): bigint {
  if (quantityHundredths < 0n || unitAmountCents < 0n) throw new ProposalRuleError('AMOUNT_INVALID', 'Valori negativi non ammessi');
  return (quantityHundredths * unitAmountCents + 50n) / 100n;
}

// ---------------------------------------------------------------------------------------------------------------
// Sconto e IVA (migrazione 0035)
// ---------------------------------------------------------------------------------------------------------------

/**
 * Aliquote IVA ammesse, come testo decimale senza zeri inutili (insieme chiuso; lo stesso elenco è `VAT_RATES` di
 * `@iconweave/contracts`, che una prova confronta con questo, e il CHECK della migrazione 0035).
 */
export const PROPOSAL_VAT_RATES = ['22', '10', '5', '4', '0'] as const;
export type ProposalVatRate = (typeof PROPOSAL_VAT_RATES)[number];

/**
 * Natura dell'operazione con aliquota zero: i codici del campo «Natura» della fattura elettronica. Fonte: Agenzia delle
 * Entrate, «Allegato A - Specifiche tecniche» del formato FatturaPA, versione 1.6, campo 2.2.1.14 Natura (in vigore dal
 * 2021: i codici generici N2, N3 e N6 non sono più ammessi, solo le sottovoci). Stesso elenco in `VAT_NATURES` di
 * `@iconweave/contracts` e nel CHECK della migrazione 0035.
 */
export const PROPOSAL_VAT_NATURES = [
  'N1',
  'N2.1',
  'N2.2',
  'N3.1',
  'N3.2',
  'N3.3',
  'N3.4',
  'N3.5',
  'N3.6',
  'N4',
  'N5',
  'N6.1',
  'N6.2',
  'N6.3',
  'N6.4',
  'N6.5',
  'N6.6',
  'N6.7',
  'N6.8',
  'N6.9',
  'N7',
] as const;
export type ProposalVatNature = (typeof PROPOSAL_VAT_NATURES)[number];

/** Sconto: percentuale tra 0 e 100 con al più 2 decimali (`numeric(5,2)`). */
export const PROPOSAL_DISCOUNT_PATTERN = /^\d{1,3}(?:\.\d{1,2})?$/;

/** Sconto («12.5») ⇒ centesimi di punto (1250), tra 0 e 10000. Altrimenti `DISCOUNT_INVALID`. */
export function parseDiscountHundredths(text: string): bigint {
  const value = text.trim();
  if (!PROPOSAL_DISCOUNT_PATTERN.test(value)) throw new ProposalRuleError('DISCOUNT_INVALID', `Sconto non valido: ${text.slice(0, 20)}`);
  const parsed = hundredths(value);
  if (parsed > 10000n) throw new ProposalRuleError('DISCOUNT_INVALID', 'Lo sconto è al più 100%');
  return parsed;
}

/** Aliquota («22», «22.00») ⇒ centesimi di punto (2200), solo tra quelle ammesse. Altrimenti `VAT_RATE_INVALID`. */
export function parseVatRateHundredths(text: string): bigint {
  const value = text.trim();
  const ok = /^\d{1,2}(?:\.\d{1,2})?$/.test(value);
  const parsed = ok ? hundredths(value) : -1n;
  if (!PROPOSAL_VAT_RATES.some((rate) => BigInt(rate) * 100n === parsed)) {
    throw new ProposalRuleError('VAT_RATE_INVALID', `Aliquota IVA non ammessa: ${text.slice(0, 20)} (${PROPOSAL_VAT_RATES.join(', ')})`);
  }
  return parsed;
}

/** Aliquota nella forma dell'elenco: «22.00» ⇒ «22»; null resta null. Aliquota non ammessa ⇒ `VAT_RATE_INVALID`. */
export function canonicalVatRate(text: string | null | undefined): ProposalVatRate | null {
  if (text === null || text === undefined) return null;
  const parsed = parseVatRateHundredths(text);
  return (parsed / 100n).toString() as ProposalVatRate;
}

export function isProposalVatNature(value: unknown): value is ProposalVatNature {
  return typeof value === 'string' && (PROPOSAL_VAT_NATURES as readonly string[]).includes(value);
}

/**
 * Coerenza di aliquota e natura: con aliquota zero la natura è obbligatoria (dall'elenco), con un'aliquota diversa da
 * zero è vietata. Restituisce l'aliquota canonica e la natura (null se non c'è).
 */
export function checkVat(vatRate: string, vatNature: string | null | undefined): { vatRate: ProposalVatRate; vatNature: ProposalVatNature | null } {
  const rate = canonicalVatRate(vatRate) as ProposalVatRate;
  const nature = vatNature === undefined || vatNature === null || vatNature === '' ? null : vatNature;
  if (rate === '0') {
    if (nature === null) {
      throw new ProposalRuleError('VAT_NATURE_REQUIRED', "Con l'aliquota 0 indica la natura dell'operazione (codice N…)", null, 'vatNature');
    }
    if (!isProposalVatNature(nature)) {
      throw new ProposalRuleError('VAT_NATURE_INVALID', `Natura dell'operazione non ammessa: ${nature.slice(0, 10)}`, null, 'vatNature');
    }
    return { vatRate: rate, vatNature: nature };
  }
  if (nature !== null) {
    throw new ProposalRuleError('VAT_NATURE_NOT_ALLOWED', "La natura dell'operazione si indica solo con l'aliquota 0", null, 'vatNature');
  }
  return { vatRate: rate, vatNature: null };
}

/** Imponibile di riga: importo di riga × (100 − sconto) / 100, half-up al centesimo (valori non negativi). */
export function netAmountCents(lineCents: bigint, discountHundredths: bigint): bigint {
  if (lineCents < 0n || discountHundredths < 0n || discountHundredths > 10000n) {
    throw new ProposalRuleError('AMOUNT_INVALID', 'Valori fuori dai limiti');
  }
  return (lineCents * (10000n - discountHundredths) + 5000n) / 10000n;
}

/** IVA su un imponibile: imponibile × aliquota / 100, half-up al centesimo (valori non negativi). */
export function vatAmountCents(taxableCents: bigint, rateHundredths: bigint): bigint {
  if (taxableCents < 0n || rateHundredths < 0n) throw new ProposalRuleError('AMOUNT_INVALID', 'Valori negativi non ammessi');
  return (taxableCents * rateHundredths + 5000n) / 10000n;
}

/** Una voce del riepilogo IVA: imponibile e IVA di un'aliquota (e natura, per lo zero). */
export interface ProposalVatSummaryEntry {
  vatRate: ProposalVatRate;
  vatNature: ProposalVatNature | null;
  taxableAmount: string;
  vatAmount: string;
}

/** IVA della versione: riepilogo per aliquota, IVA totale (somma delle IVA per aliquota) e totale (imponibile + IVA). */
export interface ProposalVatTotals {
  summary: ProposalVatSummaryEntry[];
  vatAmount: string;
  grossAmount: string;
}

/** Riga per il riepilogo IVA: imponibile di riga, aliquota, natura. */
export interface ProposalVatLine {
  netAmount: string;
  vatRate: string | null;
  vatNature: string | null;
}

/**
 * Riepilogo IVA dagli imponibili di riga: imponibili sommati per aliquota (e natura per lo zero), IVA di ogni gruppo
 * half-up al centesimo, IVA totale = somma delle IVA dei gruppi, totale = imponibile + IVA. Ordine: aliquota dalla più
 * alta, poi natura nell'ordine dell'elenco. Senza righe, o con almeno una riga senza aliquota ⇒ null (IVA non
 * indicata). Errori di formato con l'indice della riga.
 */
export function computeProposalVat(lines: readonly ProposalVatLine[]): ProposalVatTotals | null {
  if (lines.length === 0 || lines.some((line) => line.vatRate === null)) return null;
  const groups = new Map<string, { rate: ProposalVatRate; nature: ProposalVatNature | null; taxable: bigint }>();
  let taxableTotal = 0n;
  lines.forEach((line, index) => {
    let vat: { vatRate: ProposalVatRate; vatNature: ProposalVatNature | null };
    let net: bigint;
    try {
      vat = checkVat(line.vatRate as string, line.vatNature);
      net = parseProposalAmountCents(line.netAmount);
    } catch (error) {
      if (error instanceof ProposalRuleError) {
        throw new ProposalRuleError(error.code, `Riga ${index + 1}: ${error.message}`, index, error.field ?? 'vatRate');
      }
      throw error;
    }
    const key = `${vat.vatRate}|${vat.vatNature ?? ''}`;
    const group = groups.get(key) ?? { rate: vat.vatRate, nature: vat.vatNature, taxable: 0n };
    group.taxable += net;
    groups.set(key, group);
    taxableTotal += net;
  });
  const order = (nature: ProposalVatNature | null) => (nature === null ? -1 : PROPOSAL_VAT_NATURES.indexOf(nature));
  const sorted = [...groups.values()].sort((a, b) => {
    const byRate = Number(BigInt(b.rate) - BigInt(a.rate));
    return byRate !== 0 ? byRate : order(a.nature) - order(b.nature);
  });
  let vatTotal = 0n;
  const summary = sorted.map((group) => {
    const vat = vatAmountCents(group.taxable, BigInt(group.rate) * 100n);
    vatTotal += vat;
    return { vatRate: group.rate, vatNature: group.nature, taxableAmount: formatCents(group.taxable), vatAmount: formatCents(vat) };
  });
  const gross = taxableTotal + vatTotal;
  if (gross > PROPOSAL_MAX_CENTS) throw new ProposalRuleError('AMOUNT_TOO_LARGE', 'Totale dell’offerta troppo grande');
  return { summary, vatAmount: formatCents(vatTotal), grossAmount: formatCents(gross) };
}

export interface ProposalLineInput {
  quantity: string;
  unitAmount: string;
  /** Sconto in percentuale (assente o null ⇒ 0). */
  discountPercent?: string | null;
  /** Aliquota IVA (assente o null ⇒ IVA non indicata: niente totale con l'IVA). */
  vatRate?: string | null;
  /** Natura dell'operazione, solo con l'aliquota 0. */
  vatNature?: string | null;
}

export interface ProposalLineAmounts {
  /** Importi di riga prima dello sconto (quantità × importo unitario), nell'ordine delle righe. */
  lines: string[];
  /** Imponibili di riga dopo lo sconto, nell'ordine delle righe. */
  netLines: string[];
  /** Imponibile della versione: somma degli imponibili di riga (è l'importo della versione). */
  total: string;
  /** IVA per aliquota e totale; null se almeno una riga non ha l'aliquota. */
  vat: ProposalVatTotals | null;
}

/**
 * Importi di riga, imponibili, imponibile della versione e IVA. Errori: formato (`AMOUNT_INVALID`, `QUANTITY_INVALID`,
 * `DISCOUNT_INVALID`, `VAT_*`) con l'indice e il campo della riga, oppure un importo oltre `numeric(14,2)`
 * (`AMOUNT_TOO_LARGE`).
 */
export function computeProposalAmounts(items: readonly ProposalLineInput[]): ProposalLineAmounts {
  let total = 0n;
  const lines: bigint[] = [];
  const netLines = items.map((item, index) => {
    let amount: bigint;
    let net: bigint;
    let field: ProposalRuleField = 'quantity';
    try {
      const quantity = parseQuantityHundredths(item.quantity);
      field = 'unitAmount';
      amount = lineAmountCents(quantity, parseProposalAmountCents(item.unitAmount));
      field = 'discountPercent';
      net = netAmountCents(amount, parseDiscountHundredths(item.discountPercent ?? '0'));
      if (item.vatRate !== null && item.vatRate !== undefined) {
        field = 'vatRate';
        checkVat(item.vatRate, item.vatNature);
      } else if (item.vatNature !== null && item.vatNature !== undefined && item.vatNature !== '') {
        throw new ProposalRuleError('VAT_NATURE_NOT_ALLOWED', "La natura dell'operazione si indica solo con l'aliquota 0", null, 'vatNature');
      }
    } catch (error) {
      if (error instanceof ProposalRuleError) {
        throw new ProposalRuleError(error.code, `Riga ${index + 1}: ${error.message}`, index, error.field ?? field);
      }
      throw error;
    }
    if (amount > PROPOSAL_MAX_CENTS) {
      throw new ProposalRuleError('AMOUNT_TOO_LARGE', `Riga ${index + 1}: importo troppo grande`, index, 'quantity');
    }
    lines.push(amount);
    total += net;
    return net;
  });
  if (total > PROPOSAL_MAX_CENTS) throw new ProposalRuleError('AMOUNT_TOO_LARGE', 'Totale dell’offerta troppo grande');
  const vat = computeProposalVat(
    items.map((item, index) => ({
      netAmount: formatCents(netLines[index] as bigint),
      vatRate: item.vatRate ?? null,
      vatNature: item.vatNature ?? null,
    })),
  );
  return { lines: lines.map(formatCents), netLines: netLines.map(formatCents), total: formatCents(total), vat };
}

/** Vero se due importi decimali (anche con zeri diversi, `"10"` e `"10.00"`) sono uguali. Formato non valido ⇒ falso. */
export function sameAmount(a: string, b: string): boolean {
  try {
    return parseProposalAmountCents(a) === parseProposalAmountCents(b);
  } catch {
    return false;
  }
}
