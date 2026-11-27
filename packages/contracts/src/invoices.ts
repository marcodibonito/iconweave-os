import { z } from 'zod';
import { dateSchema, idSchema, type ListResponse, listQueryShape } from './common.js';
import type { DeadlineResponse } from './deadlines.js';
import type { InvoicePaymentReconciliation } from './payment-matches.js';

// ---------------------------------------------------------------------------------------------------------------
// Fatture importate da Fatture in Cloud (sola lettura, tranne il collegamento a contratto e abbonamento)
// ---------------------------------------------------------------------------------------------------------------

export const INVOICE_DIRECTIONS = ['issued', 'received'] as const;
export type InvoiceDirection = (typeof INVOICE_DIRECTIONS)[number];

export const INVOICE_DOCUMENT_TYPES = ['invoice', 'credit_note'] as const;
export type InvoiceDocumentType = (typeof INVOICE_DOCUMENT_TYPES)[number];

/**
 * Stato di pagamento calcolato dalle rate (vista `invoice_balances`), mai salvato. `reversed` (0057): almeno una rata
 * non rimossa e tutte le rate non rimosse stornate; dovuto e residuo valgono 0, non è da incassare né da pagare.
 */
export const INVOICE_PAYMENT_STATUSES = ['unpaid', 'partial', 'paid', 'reversed'] as const;
export type InvoicePaymentStatus = (typeof INVOICE_PAYMENT_STATUSES)[number];

/** Stato di una rata, come in Fatture in Cloud. */
export const INSTALLMENT_STATUSES = ['not_paid', 'paid', 'reversed'] as const;
export type InstallmentStatus = (typeof INSTALLMENT_STATUSES)[number];

export const invoiceListQuerySchema = z
  .strictObject({
    ...listQueryShape,
    direction: z.enum(INVOICE_DIRECTIONS, 'Verso non valido: issued o received').optional(),
    documentType: z.enum(INVOICE_DOCUMENT_TYPES, 'Tipo non valido: invoice o credit_note').optional(),
    paymentStatus: z.enum(INVOICE_PAYMENT_STATUSES, 'Stato di pagamento non valido: unpaid, partial, paid o reversed').optional(),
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

// ---------------------------------------------------------------------------------------------------------------
// Riepilogo per mese (fascia dei mesi della pagina delle fatture)
// ---------------------------------------------------------------------------------------------------------------

/** Anni ammessi nel riepilogo per mese: un intervallo ragionevole, fuori ⇒ 400 con `field: 'year'`. */
export const INVOICE_SUMMARY_MIN_YEAR = 2000;
export const INVOICE_SUMMARY_MAX_YEAR = 2099;

/**
 * Riepilogo per mese di un anno: verso obbligatorio, anno, e gli stessi filtri dell'elenco (tipo, stato di pagamento,
 * ricerca, cliente, fornitore), così i numeri di un mese coincidono con `GET /invoices` filtrato su quel mese.
 * Il mese è quello della data del documento (`issueDate`, data senza ora: nessuna conversione di fuso).
 */
export const invoiceMonthlySummaryQuerySchema = z.strictObject({
  direction: z.enum(INVOICE_DIRECTIONS, 'Verso non valido: issued o received'),
  year: z
    .string('Anno obbligatorio')
    .regex(/^\d{4}$/, 'Anno non valido: quattro cifre (per esempio 2026)')
    .transform(Number)
    .pipe(
      z
        .number()
        .int()
        .min(INVOICE_SUMMARY_MIN_YEAR, `Anno non valido: dal ${INVOICE_SUMMARY_MIN_YEAR}`)
        .max(INVOICE_SUMMARY_MAX_YEAR, `Anno non valido: fino al ${INVOICE_SUMMARY_MAX_YEAR}`),
    ),
  q: listQueryShape.q,
  documentType: z.enum(INVOICE_DOCUMENT_TYPES, 'Tipo non valido: invoice o credit_note').optional(),
  paymentStatus: z.enum(INVOICE_PAYMENT_STATUSES, 'Stato di pagamento non valido: unpaid, partial, paid o reversed').optional(),
  clientId: idSchema.optional(),
  supplierId: idSchema.optional(),
});
export type InvoiceMonthlySummaryQuery = z.output<typeof invoiceMonthlySummaryQuerySchema>;

/**
 * Totale di un periodo in una valuta. `amount` è la somma esatta dei totali dei documenti (lordo, lo stesso
 * `totalAmount` dell'elenco), stringa decimale con il punto e due decimali: le note di credito si sottraggono, quindi
 * può essere negativo ("-122.00"). Valute diverse non si sommano mai tra loro e non si convertono.
 */
export interface InvoiceCurrencyTotal {
  currency: string;
  /** Documenti in questa valuta (fatture e note di credito). */
  count: number;
  amount: string;
}

export interface InvoicePeriodTotals {
  /** Documenti del periodo, in tutte le valute (fatture e note di credito). */
  count: number;
  /** Un totale per valuta, in ordine di codice; vuoto se il periodo non ha documenti. */
  byCurrency: InvoiceCurrencyTotal[];
}

export interface InvoiceMonthTotals extends InvoicePeriodTotals {
  /** 1 = gennaio … 12 = dicembre. */
  month: number;
}

export interface InvoiceYearTotals extends InvoicePeriodTotals {
  year: number;
}

export interface InvoiceMonthlySummaryResponse {
  direction: InvoiceDirection;
  year: number;
  /** Sempre dodici, da gennaio a dicembre, anche a zero. */
  months: InvoiceMonthTotals[];
  /** Tutto l'anno. */
  total: InvoicePeriodTotals;
  previousYear: InvoiceYearTotals;
  nextYear: InvoiceYearTotals;
}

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
  /** Dovuto: somma delle rate valide (non rimosse, non stornate); il totale se non ce n'è nessuna; 0 per un documento
   * stornato (`reversed`). Con ritenuta d'acconto o split payment è minore del totale. */
  dueAmount: string;
  /** Somma delle rate valide pagate. */
  paidAmount: string;
  /** Somma delle rate valide da pagare; il totale senza nessuna rata; 0 per un documento stornato. */
  openAmount: string;
  /** `reversed` se tutte le rate non rimosse (almeno una) sono stornate; altrimenti dal numero di rate valide: paid se
   * pagate tutte (almeno una), partial se alcune, altrimenti unpaid. */
  paymentStatus: InvoicePaymentStatus;
  nextDueDate: string | null;
  lastPaidOn: string | null;
  contractId: string | null;
  subscriptionId: string | null;
  /** Categoria del documento ricevuto in Fatture in Cloud (puntata 59), come arriva; null se manca o per le emesse. */
  category: string | null;
  /** Dalla prima importazione completa che non l'ha più trovato in Fatture in Cloud; null se presente. */
  missingSince: string | null;
  importedAt: string;
  updatedAt: string;
}

/**
 * Totali di un elenco di fatture in una valuta, su TUTTI i documenti che corrispondono ai filtri (non solo la pagina).
 * Somme esatte (`numeric`) di `netAmount`, `vatAmount`, `totalAmount`, `dueAmount` e `openAmount` dei documenti, stringhe decimali con il punto e
 * due decimali; le note di credito si sottraggono, quindi possono essere negative. Valute mai sommate né convertite.
 */
export interface InvoiceListCurrencyTotals {
  currency: string;
  /** Documenti in questa valuta. */
  count: number;
  /** Somma degli imponibili letti da Fatture in Cloud (`netAmount`), mai ricavati da totale meno IVA. */
  netAmount: string;
  /** Somma dell'IVA letta da Fatture in Cloud (`vatAmount`). */
  vatAmount: string;
  totalAmount: string;
  dueAmount: string;
  openAmount: string;
}

export interface InvoiceListTotals {
  /** Documenti che corrispondono ai filtri, in tutte le valute (uguale a `total` dell'elenco). */
  count: number;
  /** Un totale per valuta, in ordine di codice; vuoto se nessun documento corrisponde. */
  byCurrency: InvoiceListCurrencyTotals[];
}

/** Risposta di `GET /invoices`: la pagina richiesta e i totali dell'intero insieme filtrato. */
export interface InvoiceListResponse extends ListResponse<InvoiceResponse> {
  totals: InvoiceListTotals;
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
  /** Riconciliazione con i movimenti di banca e PayPal (puntata 57). */
  reconciliation: InvoicePaymentReconciliation;
}

export interface InvoiceDetailResponse extends InvoiceResponse {
  payments: InvoicePaymentResponse[];
  contract: { id: string; code: string; title: string } | null;
  subscription: { id: string; serviceName: string } | null;
}
