import { z } from 'zod';
import { type ClientResponse, clientCreateSchema } from './clients.js';
import {
  dateTimeSchema,
  emailSchema,
  freeText,
  idSchema,
  listQueryShape,
  optionalField,
  optionalNotNull,
  phoneSchema,
  requiredText,
} from './common.js';
import { type OpportunityResponse, opportunityDraftSchema } from './opportunities.js';

export const LEAD_SOURCES = ['site_form', 'email', 'referral', 'manual'] as const;
/** `new` ↔ `qualifying` ↔ `qualified` con la modifica; `discarded` e `converted` solo con le azioni dedicate. */
export const LEAD_STATUSES = ['new', 'qualifying', 'qualified', 'discarded', 'converted'] as const;
export const OPEN_LEAD_STATUSES = ['new', 'qualifying', 'qualified'] as const;

export type LeadSource = (typeof LEAD_SOURCES)[number];
export type LeadStatus = (typeof LEAD_STATUSES)[number];

const leadSource = z.enum(LEAD_SOURCES, 'Origine non valida: site_form, email, referral o manual');
const openLeadStatus = z.enum(
  OPEN_LEAD_STATUSES,
  'Stato non valido: new, qualifying o qualified (per scartare o convertire usa le azioni dedicate)',
);

const leadContactFields = {
  contactName: optionalField(freeText(200)),
  companyName: optionalField(freeText(200)),
  email: optionalField(emailSchema),
  phone: optionalField(phoneSchema),
};

/** Un lead va riconosciuto: serve almeno nome, azienda, email o telefono. */
export const LEAD_CONTACT_REQUIRED_MESSAGE = 'Indica almeno uno tra nome, azienda, email e telefono';

export const leadCreateSchema = z
  .strictObject({
    source: leadSource.optional().transform((value) => value ?? 'manual'),
    sourceRef: optionalField(freeText(200)),
    /** Se manca, vale il momento dell'inserimento. */
    receivedAt: optionalNotNull(dateTimeSchema),
    ...leadContactFields,
    message: optionalField(freeText(5000)),
    legalBasis: requiredText(300),
    status: openLeadStatus.optional().transform((value) => value ?? 'new'),
  })
  .refine((lead) => Boolean(lead.contactName ?? lead.companyName ?? lead.email ?? lead.phone), {
    message: LEAD_CONTACT_REQUIRED_MESSAGE,
  });

/** Modifica parziale di un lead ancora aperto (non scartato né convertito). */
export const leadUpdateSchema = z.strictObject({
  source: leadSource.optional(),
  sourceRef: optionalField(freeText(200)),
  receivedAt: optionalNotNull(dateTimeSchema),
  ...leadContactFields,
  message: optionalField(freeText(5000)),
  legalBasis: requiredText(300).optional(),
  status: openLeadStatus.optional(),
});

export const leadDiscardSchema = z.strictObject({ reason: requiredText(500) });

/**
 * Conversione: collega un cliente esistente (`clientId`) oppure ne crea uno nuovo (`client`), e se richiesto apre
 * una trattativa (`opportunity`). Tutto in una transazione.
 */
export const leadConvertSchema = z
  .strictObject({
    clientId: idSchema.optional(),
    client: clientCreateSchema.optional(),
    opportunity: opportunityDraftSchema.optional(),
  })
  .refine((value) => (value.clientId === undefined) !== (value.client === undefined), {
    message: 'Indica un cliente esistente (clientId) oppure i dati del cliente nuovo (client), non entrambi',
  });

export const leadListQuerySchema = z.strictObject({
  ...listQueryShape,
  status: z.enum(LEAD_STATUSES, 'Stato del lead non valido').optional(),
  source: leadSource.optional(),
});

export type LeadCreate = z.output<typeof leadCreateSchema>;
export type LeadUpdate = z.output<typeof leadUpdateSchema>;
export type LeadDiscard = z.output<typeof leadDiscardSchema>;
export type LeadConvert = z.output<typeof leadConvertSchema>;
export type LeadListQuery = z.output<typeof leadListQuerySchema>;
export type LeadCreateInput = z.input<typeof leadCreateSchema>;
export type LeadUpdateInput = z.input<typeof leadUpdateSchema>;
export type LeadConvertInput = z.input<typeof leadConvertSchema>;

export interface LeadResponse {
  id: string;
  source: LeadSource;
  sourceRef: string | null;
  receivedAt: string;
  contactName: string | null;
  companyName: string | null;
  email: string | null;
  phone: string | null;
  message: string | null;
  legalBasis: string;
  status: LeadStatus;
  discardedReason: string | null;
  clientId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LeadConvertResponse {
  lead: LeadResponse;
  client: ClientResponse;
  opportunity: OpportunityResponse | null;
}
