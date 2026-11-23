// Giroconti tra conti dell'azienda (puntata 56): un'uscita da un conto e un'entrata di pari importo in un altro conto
// entro pochi giorni (tipico: dal conto PayPal alla banca, o la ricarica del conto PayPal dalla banca). Regole pure: il
// codice propone le coppie e le ordina; nessuna coppia si conferma da sola, la conferma è sempre del proprietario.

import { amountToCents } from './camt053-rules.js';

/** Distanza massima in giorni tra le due date contabili di un giroconto (proposta, non approvata). */
export const INTERNAL_TRANSFER_MAX_DAYS = 5;

/** Movimento come lo leggono le regole dei giroconti. */
export interface TransferMovement {
  id: string;
  accountId: string;
  /** Tipo del conto (`bank` o `paypal`): serve solo al punteggio. */
  accountKind: 'bank' | 'paypal';
  bookingDate: string;
  /** Importo col segno, stringa decimale con due cifre. */
  amount: string;
  currency: string;
  entryKind: 'transaction' | 'fee';
  counterpartyName: string | null;
  remittance: string | null;
  providerType: string | null;
}

export const INTERNAL_TRANSFER_INVALID_REASONS = [
  'SAME_ACCOUNT',
  'NOT_OUTGOING',
  'NOT_INCOMING',
  'AMOUNT_MISMATCH',
  'CURRENCY_MISMATCH',
  'FEE_NOT_ALLOWED',
  'TOO_FAR_APART',
] as const;
export type InternalTransferInvalidReason = (typeof INTERNAL_TRANSFER_INVALID_REASONS)[number];

/** Motivi che alzano il punteggio di una coppia (mostrati in parole: perché il codice la propone). */
export const INTERNAL_TRANSFER_SCORE_REASONS = ['SAME_DAY', 'PAYPAL_IN_BANK_TEXT', 'PAYPAL_TRANSFER_TYPE'] as const;
export type InternalTransferScoreReason = (typeof INTERNAL_TRANSFER_SCORE_REASONS)[number];

const DAY_MS = 86_400_000;

/** Giorni di calendario tra due date `AAAA-MM-GG` (valore assoluto). */
export function daysApart(a: string, b: string): number {
  return Math.abs(Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / DAY_MS));
}

/**
 * Controlla che due movimenti possano formare un giroconto: conti diversi, uscita (importo negativo) dal primo ed
 * entrata (positivo) nel secondo, stesso importo in valore assoluto, stessa valuta, nessuna commissione, date contabili
 * al più `maxDays` giorni l'una dall'altra. Restituisce tutti i motivi che lo impediscono (vuoto ⇒ coppia ammessa).
 */
export function checkTransferPair(outgoing: TransferMovement, incoming: TransferMovement, maxDays: number = INTERNAL_TRANSFER_MAX_DAYS): InternalTransferInvalidReason[] {
  const reasons: InternalTransferInvalidReason[] = [];
  if (outgoing.accountId === incoming.accountId) reasons.push('SAME_ACCOUNT');
  const out = amountToCents(outgoing.amount);
  const inc = amountToCents(incoming.amount);
  if (out >= 0n) reasons.push('NOT_OUTGOING');
  if (inc <= 0n) reasons.push('NOT_INCOMING');
  if (out + inc !== 0n) reasons.push('AMOUNT_MISMATCH');
  if (outgoing.currency !== incoming.currency) reasons.push('CURRENCY_MISMATCH');
  if (outgoing.entryKind !== 'transaction' || incoming.entryKind !== 'transaction') reasons.push('FEE_NOT_ALLOWED');
  if (daysApart(outgoing.bookingDate, incoming.bookingDate) > maxDays) reasons.push('TOO_FAR_APART');
  return reasons;
}

const PAYPAL_WORD = /paypal/i;
const TRANSFER_TYPE = /trasferiment|bonifico|prelievo|ricarica|deposit|withdraw|transfer|bank/i;

/**
 * Punteggio di una coppia ammessa, solo per l'ordine delle proposte (mai per confermare): 100 meno 10 per giorno di
 * distanza; +30 se sul lato del conto bancario la controparte o la causale nominano PayPal; +20 se il tipo PayPal
 * dichiara un trasferimento, un prelievo o una ricarica.
 */
export function scoreTransferPair(outgoing: TransferMovement, incoming: TransferMovement): { score: number; reasons: InternalTransferScoreReason[] } {
  const days = daysApart(outgoing.bookingDate, incoming.bookingDate);
  let score = 100 - 10 * days;
  const reasons: InternalTransferScoreReason[] = [];
  if (days === 0) reasons.push('SAME_DAY');
  const sides = [outgoing, incoming];
  const bankSide = sides.filter((side) => side.accountKind === 'bank');
  if (bankSide.some((side) => PAYPAL_WORD.test(side.counterpartyName ?? '') || PAYPAL_WORD.test(side.remittance ?? ''))) {
    score += 30;
    reasons.push('PAYPAL_IN_BANK_TEXT');
  }
  if (sides.some((side) => side.accountKind === 'paypal' && TRANSFER_TYPE.test(side.providerType ?? ''))) {
    score += 20;
    reasons.push('PAYPAL_TRANSFER_TYPE');
  }
  return { score, reasons };
}

export interface TransferProposal {
  outgoing: TransferMovement;
  incoming: TransferMovement;
  amount: string;
  currency: string;
  daysApart: number;
  score: number;
  scoreReasons: InternalTransferScoreReason[];
  /** Uno dei due movimenti compare anche in un'altra proposta: va scelto a mano. */
  ambiguous: boolean;
}

const absolute = (amount: string): string => (amount.startsWith('-') ? amount.slice(1) : amount);

/**
 * Proposte di giroconto da un insieme di coppie candidate (già filtrate dal database o da costruire: qui si ricontrolla
 * ogni coppia con `checkTransferPair` e si scartano quelle non ammesse). Ambigua ogni proposta in cui uno dei due
 * movimenti compare in più di una proposta. Ordine: punteggio decrescente, poi data più recente, poi identificativi.
 */
export function proposeTransfers(pairs: ReadonlyArray<{ outgoing: TransferMovement; incoming: TransferMovement }>, maxDays: number = INTERNAL_TRANSFER_MAX_DAYS): TransferProposal[] {
  const valid = pairs.filter((pair) => checkTransferPair(pair.outgoing, pair.incoming, maxDays).length === 0);
  const uses = new Map<string, number>();
  for (const pair of valid) {
    uses.set(pair.outgoing.id, (uses.get(pair.outgoing.id) ?? 0) + 1);
    uses.set(pair.incoming.id, (uses.get(pair.incoming.id) ?? 0) + 1);
  }
  const latest = (pair: { outgoing: TransferMovement; incoming: TransferMovement }) =>
    pair.outgoing.bookingDate > pair.incoming.bookingDate ? pair.outgoing.bookingDate : pair.incoming.bookingDate;
  return valid
    .map((pair) => {
      const { score, reasons } = scoreTransferPair(pair.outgoing, pair.incoming);
      return {
        outgoing: pair.outgoing,
        incoming: pair.incoming,
        amount: absolute(pair.incoming.amount),
        currency: pair.incoming.currency,
        daysApart: daysApart(pair.outgoing.bookingDate, pair.incoming.bookingDate),
        score,
        scoreReasons: reasons,
        ambiguous: (uses.get(pair.outgoing.id) ?? 0) > 1 || (uses.get(pair.incoming.id) ?? 0) > 1,
      };
    })
    .sort((a, b) => {
      if (a.score !== b.score) return b.score - a.score;
      const dateA = latest(a);
      const dateB = latest(b);
      if (dateA !== dateB) return dateA < dateB ? 1 : -1;
      const keyA = `${a.outgoing.id}|${a.incoming.id}`;
      const keyB = `${b.outgoing.id}|${b.incoming.id}`;
      return keyA < keyB ? -1 : keyA > keyB ? 1 : 0;
    });
}
