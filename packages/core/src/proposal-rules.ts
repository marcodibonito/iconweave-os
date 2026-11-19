// Regole pure del contenuto di un'offerta (migrazione 0029): importo di riga = quantità × importo unitario arrotondato
// al centesimo (half-up), totale della versione = somma delle righe. Tutto in interi esatti (BigInt), mai in virgola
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

export type ProposalRuleCode = 'AMOUNT_INVALID' | 'QUANTITY_INVALID' | 'AMOUNT_TOO_LARGE';

export class ProposalRuleError extends Error {
  constructor(
    readonly code: ProposalRuleCode,
    message: string,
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

export interface ProposalLineInput {
  quantity: string;
  unitAmount: string;
}

export interface ProposalLineAmounts {
  /** Importi di riga, nell'ordine delle righe, come testo decimale. */
  lines: string[];
  /** Somma delle righe. */
  total: string;
}

/**
 * Importi di riga e totale di una versione. Errori: formato (`AMOUNT_INVALID`, `QUANTITY_INVALID`) con l'indice della
 * riga, oppure un importo oltre `numeric(14,2)` (`AMOUNT_TOO_LARGE`).
 */
export function computeProposalAmounts(items: readonly ProposalLineInput[]): ProposalLineAmounts {
  let total = 0n;
  const lines = items.map((item, index) => {
    let amount: bigint;
    try {
      amount = lineAmountCents(parseQuantityHundredths(item.quantity), parseProposalAmountCents(item.unitAmount));
    } catch (error) {
      if (error instanceof ProposalRuleError) throw new ProposalRuleError(error.code, `Riga ${index + 1}: ${error.message}`);
      throw error;
    }
    if (amount > PROPOSAL_MAX_CENTS) throw new ProposalRuleError('AMOUNT_TOO_LARGE', `Riga ${index + 1}: importo troppo grande`);
    total += amount;
    return amount;
  });
  if (total > PROPOSAL_MAX_CENTS) throw new ProposalRuleError('AMOUNT_TOO_LARGE', 'Totale dell’offerta troppo grande');
  return { lines: lines.map(formatCents), total: formatCents(total) };
}

/** Vero se due importi decimali (anche con zeri diversi, `"10"` e `"10.00"`) sono uguali. Formato non valido ⇒ falso. */
export function sameAmount(a: string, b: string): boolean {
  try {
    return parseProposalAmountCents(a) === parseProposalAmountCents(b);
  } catch {
    return false;
  }
}
