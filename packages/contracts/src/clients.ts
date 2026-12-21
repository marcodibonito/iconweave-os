import { z } from 'zod';
import {
  countrySchema,
  emailSchema,
  freeText,
  listQueryShape,
  optionalField,
  optionalNotNull,
  phoneSchema,
  postalCodeSchema,
  provinceSchema,
  requiredText,
  sdiCodeSchema,
  taxCodeSchema,
  vatNumberSchema,
} from './common.js';
import { emailFilterSchema, type FicEmailReadingResponse } from './fic-emails.js';

export const CLIENT_KINDS = ['company', 'person'] as const;
export const CLIENT_STATUSES = ['prospect', 'active', 'inactive'] as const;

export type ClientKind = (typeof CLIENT_KINDS)[number];
export type ClientStatus = (typeof CLIENT_STATUSES)[number];

const clientKind = z.enum(CLIENT_KINDS, 'Tipo di cliente non valido: company o person');

/** Campi anagrafici facoltativi del cliente, comuni a creazione e modifica. */
const clientOptionalFields = {
  vatNumber: optionalField(vatNumberSchema),
  taxCode: optionalField(taxCodeSchema),
  sdiCode: optionalField(sdiCodeSchema),
  pec: optionalField(emailSchema),
  email: optionalField(emailSchema),
  phone: optionalField(phoneSchema),
  address: optionalField(freeText(300)),
  city: optionalField(freeText(120)),
  province: optionalField(provinceSchema),
  postalCode: optionalField(postalCodeSchema),
  ficClientId: optionalField(freeText(64)),
};

/** Nuovo cliente. Un cliente nasce potenziale (`prospect`) o attivo; si disattiva poi con la modifica. */
export const clientCreateSchema = z.strictObject({
  kind: clientKind,
  name: requiredText(200),
  ...clientOptionalFields,
  country: optionalNotNull(countrySchema).transform((value) => value ?? 'IT'),
  status: z
    .enum(['prospect', 'active'], 'Un cliente nuovo è prospect o active')
    .optional()
    .transform((value) => value ?? 'prospect'),
});

/** Modifica parziale: un campo assente non cambia, `null` o stringa vuota lo azzerano. */
export const clientUpdateSchema = z.strictObject({
  kind: clientKind.optional(),
  name: requiredText(200).optional(),
  ...clientOptionalFields,
  country: optionalNotNull(countrySchema),
  status: z.enum(CLIENT_STATUSES, 'Stato del cliente non valido: prospect, active o inactive').optional(),
});

export const clientListQuerySchema = z.strictObject({
  ...listQueryShape,
  status: z.enum(CLIENT_STATUSES, 'Stato del cliente non valido').optional(),
  kind: clientKind.optional(),
  email: emailFilterSchema,
});

const contactFields = {
  role: optionalField(freeText(120)),
  email: optionalField(emailSchema),
  phone: optionalField(phoneSchema),
};

/** Nuovo referente. Se è il principale, il precedente principale dello stesso cliente smette di esserlo. */
export const contactCreateSchema = z.strictObject({
  fullName: requiredText(200),
  ...contactFields,
  isPrimary: z.boolean().optional().transform((value) => value ?? false),
});

export const contactUpdateSchema = z.strictObject({
  fullName: requiredText(200).optional(),
  ...contactFields,
  isPrimary: z.boolean().optional(),
});

export type ClientCreate = z.output<typeof clientCreateSchema>;
export type ClientUpdate = z.output<typeof clientUpdateSchema>;
export type ClientListQuery = z.output<typeof clientListQuerySchema>;
export type ContactCreate = z.output<typeof contactCreateSchema>;
export type ContactUpdate = z.output<typeof contactUpdateSchema>;

export type ClientCreateInput = z.input<typeof clientCreateSchema>;
export type ClientUpdateInput = z.input<typeof clientUpdateSchema>;
export type ContactCreateInput = z.input<typeof contactCreateSchema>;
export type ContactUpdateInput = z.input<typeof contactUpdateSchema>;

export interface ContactResponse {
  id: string;
  clientId: string;
  fullName: string;
  role: string | null;
  email: string | null;
  phone: string | null;
  isPrimary: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ClientResponse extends FicEmailReadingResponse {
  id: string;
  kind: ClientKind;
  name: string;
  vatNumber: string | null;
  taxCode: string | null;
  sdiCode: string | null;
  pec: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  city: string | null;
  province: string | null;
  postalCode: string | null;
  country: string;
  status: ClientStatus;
  ficClientId: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Dettaglio del cliente: con i referenti, il principale per primo. */
export interface ClientDetailResponse extends ClientResponse {
  contacts: ContactResponse[];
}
