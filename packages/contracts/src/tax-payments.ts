import { z } from 'zod';
import {
  amountSchema,
  currencySchema,
  dateSchema,
  documentRefSchema,
  freeText,
  listQueryShape,
  optionalField,
  optionalNotNull,
  requiredText,
} from './common.js';
import type { DeadlineResponse } from './deadlines.js';

// ---------------------------------------------------------------------------------------------------------------
// F24 da pagare
// ---------------------------------------------------------------------------------------------------------------

/**
 * - `draft`: bozza preparata dalla lettura della posta (`source = email`); non genera scadenze. Importo e scadenza ci
 *   sono solo se letti con certezza dal PDF: si completano con la modifica, e la conferma li richiede entrambi. Questa
 *   API non crea bozze, le completa e le conferma;
 * - `to_pay`: da pagare, con la scadenza `f24` nello scadenzario (inserimento manuale o bozza confermata);
 * - `paid`: pagato dal proprietario fuori dal sistema (L3), registrato con data e quietanza;
 * - `cancelled`: annullato (per esempio sostituito da un modello corretto). Pagato e annullato sono finali.
 */
export const TAX_PAYMENT_STATUSES = ['draft', 'to_pay', 'paid', 'cancelled'] as const;
export type TaxPaymentStatus = (typeof TAX_PAYMENT_STATUSES)[number];

export const TAX_PAYMENT_SOURCES = ['manual', 'email'] as const;
export type TaxPaymentSource = (typeof TAX_PAYMENT_SOURCES)[number];

/** Stati in cui l'F24 si modifica. */
export const EDITABLE_TAX_PAYMENT_STATUSES: readonly TaxPaymentStatus[] = ['draft', 'to_pay'];

const referenceYear = z
  .number('Anno di riferimento: numero intero')
  .int('Anno di riferimento: numero intero')
  .min(2000, 'Anno di riferimento: dal 2000')
  .max(2100, 'Anno di riferimento: fino al 2100');

/** F24 inserito a mano: l'importo è quello comunicato dal commercialista, il sistema non calcola tasse. */
export const taxPaymentCreateSchema = z.strictObject({
  title: requiredText(200),
  referenceYear,
  referencePeriod: optionalField(freeText(50)),
  dueOn: dateSchema,
  amount: amountSchema,
  currency: optionalNotNull(currencySchema).transform((value) => value ?? 'EUR'),
  documentRef: optionalField(documentRefSchema),
  documentChecksum: optionalField(freeText(200)),
  note: optionalField(freeText(2000)),
});

/** Modifica parziale, solo finché non è pagato né annullato. */
export const taxPaymentUpdateSchema = z.strictObject({
  title: requiredText(200).optional(),
  referenceYear: referenceYear.optional(),
  referencePeriod: optionalField(freeText(50)),
  dueOn: dateSchema.optional(),
  amount: amountSchema.optional(),
  currency: optionalNotNull(currencySchema),
  documentRef: optionalField(documentRefSchema),
  documentChecksum: optionalField(freeText(200)),
  note: optionalField(freeText(2000)),
});

/** Pagamento già eseguito dal proprietario: data e riferimento della quietanza obbligatori. */
export const taxPaymentPaySchema = z.strictObject({
  paidOn: dateSchema,
  receiptRef: requiredText(500),
});

export const taxPaymentListQuerySchema = z.strictObject({
  ...listQueryShape,
  status: z.enum(TAX_PAYMENT_STATUSES, 'Stato non valido: draft, to_pay, paid o cancelled').optional(),
  referenceYear: z
    .string()
    .regex(/^\d{4}$/, 'Anno di riferimento: 4 cifre')
    .transform(Number)
    .optional(),
  source: z.enum(TAX_PAYMENT_SOURCES, 'Origine non valida: manual o email').optional(),
});

export type TaxPaymentCreate = z.output<typeof taxPaymentCreateSchema>;
export type TaxPaymentUpdate = z.output<typeof taxPaymentUpdateSchema>;
export type TaxPaymentPay = z.output<typeof taxPaymentPaySchema>;
export type TaxPaymentListQuery = z.output<typeof taxPaymentListQuerySchema>;
export type TaxPaymentCreateInput = z.input<typeof taxPaymentCreateSchema>;
export type TaxPaymentUpdateInput = z.input<typeof taxPaymentUpdateSchema>;
export type TaxPaymentPayInput = z.input<typeof taxPaymentPaySchema>;

export interface TaxPaymentResponse {
  id: string;
  form: 'f24';
  title: string;
  referenceYear: number;
  referencePeriod: string | null;
  /** Null solo in bozza: da compilare prima della conferma. */
  dueOn: string | null;
  /** Null solo in bozza: da compilare prima della conferma. */
  amount: string | null;
  currency: string;
  documentRef: string | null;
  documentChecksum: string | null;
  source: TaxPaymentSource;
  sourceRef: string | null;
  status: TaxPaymentStatus;
  paidOn: string | null;
  receiptRef: string | null;
  confirmedBy: string | null;
  note: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Dettaglio: con la scadenza generata (anche chiusa o annullata). */
export interface TaxPaymentDetailResponse extends TaxPaymentResponse {
  deadlines: DeadlineResponse[];
}
