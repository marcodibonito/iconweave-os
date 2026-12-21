import { z } from 'zod';
import {
  emailSchema,
  freeText,
  listQueryShape,
  optionalField,
  phoneSchema,
  requiredText,
  taxCodeSchema,
  vatNumberSchema,
} from './common.js';
import { emailFilterSchema, type FicEmailReadingResponse } from './fic-emails.js';

/** Fornitore comune oppure agente umano di vendita (mai un agente AI). */
export const SUPPLIER_KINDS = ['supplier', 'sales_agent'] as const;
export const SUPPLIER_STATUSES = ['active', 'inactive'] as const;

export type SupplierKind = (typeof SUPPLIER_KINDS)[number];
export type SupplierStatus = (typeof SUPPLIER_STATUSES)[number];

const supplierKind = z.enum(SUPPLIER_KINDS, 'Tipo di fornitore non valido: supplier o sales_agent');
const supplierStatus = z.enum(SUPPLIER_STATUSES, 'Stato del fornitore non valido: active o inactive');

const supplierOptionalFields = {
  vatNumber: optionalField(vatNumberSchema),
  taxCode: optionalField(taxCodeSchema),
  email: optionalField(emailSchema),
  phone: optionalField(phoneSchema),
  ficSupplierId: optionalField(freeText(64)),
};

export const supplierCreateSchema = z.strictObject({
  kind: supplierKind,
  name: requiredText(200),
  ...supplierOptionalFields,
  status: supplierStatus.optional().transform((value) => value ?? 'active'),
});

/**
 * Modifica parziale. Il tipo si cambia (decisione del proprietario, 15/11/2026): da fornitore ad agente di vendita
 * sempre; da agente a fornitore solo se non resta nulla che appartiene a un agente, altrimenti l'API risponde 409
 * `SUPPLIER_KIND_IN_USE` con `field: 'kind'` e i conteggi in `counts` (`SupplierKindBlockers`).
 */
export const supplierUpdateSchema = z.strictObject({
  kind: supplierKind.optional(),
  name: requiredText(200).optional(),
  ...supplierOptionalFields,
  status: supplierStatus.optional(),
});

/** Codice del rifiuto di un agente di vendita che torna fornitore mentre ha ancora cose da agente. */
export const SUPPLIER_KIND_IN_USE = 'SUPPLIER_KIND_IN_USE';

/**
 * Ciò che impedisce a un agente di vendita di tornare fornitore (in `ErrorResponse.counts`): accordi di provvigione
 * (anche chiusi), righe di provvigione in qualunque stato (storni compresi), pagamenti di provvigioni registrati,
 * esami di note di credito che hanno stornato sue righe, trattative che lo indicano come agente.
 */
export interface SupplierKindBlockers {
  agreements: number;
  commissions: number;
  payments: number;
  reviews: number;
  opportunities: number;
}

export const supplierListQuerySchema = z.strictObject({
  ...listQueryShape,
  status: supplierStatus.optional(),
  kind: supplierKind.optional(),
  email: emailFilterSchema,
});

export type SupplierCreate = z.output<typeof supplierCreateSchema>;
export type SupplierUpdate = z.output<typeof supplierUpdateSchema>;
export type SupplierListQuery = z.output<typeof supplierListQuerySchema>;
export type SupplierCreateInput = z.input<typeof supplierCreateSchema>;
export type SupplierUpdateInput = z.input<typeof supplierUpdateSchema>;

export interface SupplierResponse extends FicEmailReadingResponse {
  id: string;
  kind: SupplierKind;
  name: string;
  vatNumber: string | null;
  taxCode: string | null;
  email: string | null;
  phone: string | null;
  status: SupplierStatus;
  ficSupplierId: string | null;
  createdAt: string;
  updatedAt: string;
}
