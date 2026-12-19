import { z } from 'zod';
import { idSchema, type ListResponse, listQueryShape } from './common.js';
import type { BankAccountKind } from './bank.js';

// Giroconti tra conti dell'azienda (puntata 56): un'uscita da un conto e un'entrata dello stesso importo in un altro
// conto. Il codice propone le coppie (`internal-transfer-rules.ts` di core) e le ordina; la conferma è sempre del
// proprietario, mai automatica. Un movimento sta in al più un giroconto confermato; l'annullamento chiede un motivo.

/** Distanza massima in giorni tra le due date (copia di `INTERNAL_TRANSFER_MAX_DAYS` di core, proposta). */
export const INTERNAL_TRANSFER_MAX_DAYS = 5;

export const INTERNAL_TRANSFER_STATUSES = ['confirmed', 'discarded', 'cancelled'] as const;
export type InternalTransferStatus = (typeof INTERNAL_TRANSFER_STATUSES)[number];

/** Motivi per cui due movimenti non formano un giroconto (copia di core). */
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

/** Motivi che alzano il punteggio di una proposta (copia di core). */
export const INTERNAL_TRANSFER_SCORE_REASONS = ['SAME_DAY', 'PAYPAL_IN_BANK_TEXT', 'PAYPAL_TRANSFER_TYPE'] as const;
export type InternalTransferScoreReason = (typeof INTERNAL_TRANSFER_SCORE_REASONS)[number];

export const INTERNAL_TRANSFER_REASON_MAX = 500;

/** Coppie al più in una conferma in blocco. */
export const INTERNAL_TRANSFER_BATCH_MAX = 50;

export const internalTransferProposalQuerySchema = z.strictObject({
  ...listQueryShape,
  accountId: idSchema.optional(),
});
export type InternalTransferProposalQuery = z.output<typeof internalTransferProposalQuerySchema>;

export const internalTransferListQuerySchema = z.strictObject({
  ...listQueryShape,
  accountId: idSchema.optional(),
  status: z.enum(INTERNAL_TRANSFER_STATUSES, 'Stato non valido: confirmed, discarded o cancelled').optional(),
});
export type InternalTransferListQuery = z.output<typeof internalTransferListQuerySchema>;

const pairShape = {
  outgoingTransactionId: idSchema,
  incomingTransactionId: idSchema,
};

/** `POST /internal-transfers`: conferma del proprietario di una coppia (proposta o scelta a mano). */
export const internalTransferCreateSchema = z.strictObject(pairShape);
export type InternalTransferCreate = z.output<typeof internalTransferCreateSchema>;

/** `POST /internal-transfers/batch`: da 1 a 50 coppie, ognuna nella sua transazione; una che non riesce non ferma le altre. */
export const internalTransferBatchSchema = z.strictObject({
  pairs: z
    .array(internalTransferCreateSchema)
    .min(1, 'Scegli almeno una coppia')
    .max(INTERNAL_TRANSFER_BATCH_MAX, `Al più ${INTERNAL_TRANSFER_BATCH_MAX} coppie alla volta`)
    .refine((pairs) => new Set(pairs.map((pair) => `${pair.outgoingTransactionId}:${pair.incomingTransactionId}`)).size === pairs.length, 'Coppie ripetute'),
});
export type InternalTransferBatch = z.output<typeof internalTransferBatchSchema>;
export type InternalTransferBatchInput = z.input<typeof internalTransferBatchSchema>;

/** `POST /internal-transfers/discard`: la coppia proposta non è un giroconto (motivo facoltativo). */
export const internalTransferDiscardSchema = z.strictObject({
  ...pairShape,
  reason: z
    .string()
    .trim()
    .max(INTERNAL_TRANSFER_REASON_MAX, `Al massimo ${INTERNAL_TRANSFER_REASON_MAX} caratteri`)
    .optional()
    .transform((value) => (value === undefined || value === '' ? null : value)),
});
export type InternalTransferDiscard = z.output<typeof internalTransferDiscardSchema>;

/** `POST /internal-transfers/{id}/cancel`: annulla una conferma, con il motivo. */
export const internalTransferCancelSchema = z.strictObject({
  reason: z.string().trim().min(1, 'Scrivi il motivo dell’annullamento').max(INTERNAL_TRANSFER_REASON_MAX, `Al massimo ${INTERNAL_TRANSFER_REASON_MAX} caratteri`),
});
export type InternalTransferCancel = z.output<typeof internalTransferCancelSchema>;

/** Un lato del giroconto: movimento e conto. Controparte e causale sono dati personali: solo qui, mai altrove. */
export interface InternalTransferSide {
  transactionId: string;
  accountId: string;
  accountName: string;
  accountKind: BankAccountKind;
  bookingDate: string;
  amount: string;
  counterpartyName: string | null;
  remittance: string | null;
  providerType: string | null;
}

export interface InternalTransferProposalResponse {
  outgoing: InternalTransferSide;
  incoming: InternalTransferSide;
  amount: string;
  currency: 'EUR';
  daysApart: number;
  /** Solo per l'ordine: mai una conferma. */
  score: number;
  scoreReasons: InternalTransferScoreReason[];
  /** Uno dei due movimenti compare in un'altra proposta: scegli a mano. */
  ambiguous: boolean;
}

export interface InternalTransferProposalListResponse extends ListResponse<InternalTransferProposalResponse> {
  maxDays: number;
  /** Troppe coppie candidate: l'elenco considera solo le prime (detto in parole). */
  truncated: boolean;
}

export interface InternalTransferResponse {
  id: string;
  status: InternalTransferStatus;
  outgoing: InternalTransferSide;
  incoming: InternalTransferSide;
  amount: string;
  currency: 'EUR';
  discardReason: string | null;
  createdAt: string;
  cancelledAt: string | null;
  cancelReason: string | null;
}

/**
 * Esito di una coppia del blocco, nell'ordine della richiesta, con i codici della conferma singola:
 * `INTERNAL_TRANSFER_CONFLICT`, `INTERNAL_TRANSFER_INVALID` con `reasons`, `NOT_FOUND` (anche di un'altra azienda).
 */
export interface InternalTransferBatchItemResult {
  index: number;
  outgoingTransactionId: string;
  incomingTransactionId: string;
  ok: boolean;
  internalTransferId: string | null;
  code: string | null;
  message: string | null;
  reasons: InternalTransferInvalidReason[];
}

export interface InternalTransferBatchResponse {
  results: InternalTransferBatchItemResult[];
  succeeded: number;
  failed: number;
}
