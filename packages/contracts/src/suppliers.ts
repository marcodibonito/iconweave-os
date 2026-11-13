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
 * Modifica parziale. Il tipo non si cambia: un agente di vendita può essere collegato a trattative
 * (e, in futuro, a provvigioni) che perderebbero senso.
 */
export const supplierUpdateSchema = z.strictObject({
  name: requiredText(200).optional(),
  ...supplierOptionalFields,
  status: supplierStatus.optional(),
});

export const supplierListQuerySchema = z.strictObject({
  ...listQueryShape,
  status: supplierStatus.optional(),
  kind: supplierKind.optional(),
});

export type SupplierCreate = z.output<typeof supplierCreateSchema>;
export type SupplierUpdate = z.output<typeof supplierUpdateSchema>;
export type SupplierListQuery = z.output<typeof supplierListQuerySchema>;
export type SupplierCreateInput = z.input<typeof supplierCreateSchema>;
export type SupplierUpdateInput = z.input<typeof supplierUpdateSchema>;

export interface SupplierResponse {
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
