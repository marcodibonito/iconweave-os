import { z } from 'zod';
import { dateSchema, idSchema, listQueryShape } from './common.js';
import type { DeadlineResponse } from './deadlines.js';

// ---------------------------------------------------------------------------------------------------------------
// Fatture importate da Fatture in Cloud (sola lettura, tranne il collegamento a contratto e abbonamento)
// ---------------------------------------------------------------------------------------------------------------

export const INVOICE_DIRECTIONS = ['issued', 'received'] as const;
export type InvoiceDirection = (typeof INVOICE_DIRECTIONS)[number];

export const INVOICE_DOCUMENT_TYPES = ['invoice', 'credit_note'] as const;
export type InvoiceDocumentType = (typeof INVOICE_DOCUMENT_TYPES)[number];

/** Stato di pagamento calcolato dalle rate pagate (vista `invoice_balances`), mai salvato. */
export const INVOICE_PAYMENT_STATUSES = ['unpaid', 'partial', 'paid'] as const;
export type InvoicePaymentStatus = (typeof INVOICE_PAYMENT_STATUSES)[number];

/** Stato di una rata, come in Fatture in Cloud. */
export const INSTALLMENT_STATUSES = ['not_paid', 'paid', 'reversed'] as const;
export type InstallmentStatus = (typeof INSTALLMENT_STATUSES)[number];

export const invoiceListQuerySchema = z
  .strictObject({
    ...listQueryShape,
    direction: z.enum(INVOICE_DIRECTIONS, 'Verso non valido: issued o received').optional(),
    documentType: z.enum(INVOICE_DOCUMENT_TYPES, 'Tipo non valido: invoice o credit_note').optional(),
    paymentStatus: z.enum(INVOICE_PAYMENT_STATUSES, 'Stato di pagamento non valido: unpaid, partial o paid').optional(),
    clientId: idSchema.optional(),
    supplierId: idSchema.optional(),
    /** Data del documento, dal giorno indicato. */
    from: dateSchema.optional(),
    to: dateSchema.optional(),
  })
  .refine((value) => !value.from || !value.to || value.from <= value.to, {
    message: 'Intervallo non valido: from deve precedere to',
    path: ['to'],
  });
export type InvoiceListQuery = z.output<typeof invoiceListQuerySchema>;

/**
 * L'unica modifica ammessa su una fattura importata: il collegamento a un contratto o a un abbonamento dell'azienda
 * (null lo toglie). Importi, numero, date e rate restano quelli di Fatture in Cloud; l'importazione non tocca i
 * collegamenti.
 */
export const invoiceUpdateSchema = z
  .strictObject({
    contractId: idSchema.nullable().optional(),
    subscriptionId: idSchema.nullable().optional(),
  })
  .refine((value) => value.contractId !== undefined || value.subscriptionId !== undefined, {
    message: 'Indica contractId o subscriptionId',
  });
export type InvoiceUpdate = z.output<typeof invoiceUpdateSchema>;
export type InvoiceUpdateInput = z.input<typeof invoiceUpdateSchema>;

export interface InvoiceCounterparty {
  id: string;
  name: string;
  vatNumber: string | null;
  /** Anagrafica creata dall'importazione (non inserita a mano): da controllare. */
  createdByImport: boolean;
}

export interface InvoiceResponse {
  id: string;
  direction: InvoiceDirection;
  documentType: InvoiceDocumentType;
  ficDocumentId: string;
  number: string;
  issueDate: string;
  client: InvoiceCounterparty | null;
  supplier: InvoiceCounterparty | null;
  netAmount: string;
  vatAmount: string;
  totalAmount: string;
  currency: string;
  /** Ultima scadenza tra le rate. */
  dueDate: string | null;
  /** Dovuto: somma delle rate valide (non rimosse, non stornate); il totale se non ce ne sono. Con ritenuta
   * d'acconto o split payment è minore del totale. */
  dueAmount: string;
  /** Somma delle rate valide pagate. */
  paidAmount: string;
  /** Somma delle rate valide da pagare; il totale se non ci sono rate valide. */
  openAmount: string;
  /** Dal numero di rate valide: paid se pagate tutte (almeno una), partial se alcune, altrimenti unpaid. */
  paymentStatus: InvoicePaymentStatus;
  nextDueDate: string | null;
  lastPaidOn: string | null;
  contractId: string | null;
  subscriptionId: string | null;
  /** Dalla prima importazione completa che non l'ha più trovato in Fatture in Cloud; null se presente. */
  missingSince: string | null;
  importedAt: string;
  updatedAt: string;
}

export interface InvoicePaymentResponse {
  id: string;
  ficPaymentId: string;
  dueDate: string | null;
  amount: string;
  currency: string;
  status: InstallmentStatus;
  paidOn: string | null;
  method: string | null;
  /** Non più presente nel documento in Fatture in Cloud: esce dai calcoli, non si cancella. */
  removedAt: string | null;
  deadlines: DeadlineResponse[];
}

export interface InvoiceDetailResponse extends InvoiceResponse {
  payments: InvoicePaymentResponse[];
  contract: { id: string; code: string; title: string } | null;
  subscription: { id: string; serviceName: string } | null;
}
