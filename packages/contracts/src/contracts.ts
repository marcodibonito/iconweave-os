import { z } from 'zod';
import {
  amountSchema,
  currencySchema,
  dateSchema,
  documentRefSchema,
  freeText,
  idSchema,
  listQueryShape,
  optionalField,
  optionalNotNull,
  requiredText,
} from './common.js';
import { type DeadlineResponse, noticeDaysSchema } from './deadlines.js';
import type { SubscriptionResponse } from './subscriptions.js';

// ---------------------------------------------------------------------------------------------------------------
// Contratti
// ---------------------------------------------------------------------------------------------------------------

export const CONTRACT_KINDS = ['one_off', 'recurring'] as const;
export type ContractKind = (typeof CONTRACT_KINDS)[number];

export const CONTRACT_STATUSES = ['draft', 'active', 'suspended', 'terminated', 'expired'] as const;
export type ContractStatus = (typeof CONTRACT_STATUSES)[number];

/**
 * Transizioni registrate dal proprietario. Firmare, sospendere, disdire sono atti suoi, fuori dal sistema (L3):
 * qui si registra l'esito.
 * - bozza → attivo (firmato: serve la data di firma), oppure cessato (mai firmato);
 * - attivo → sospeso, cessato o scaduto;
 * - sospeso → attivo (ripresa), cessato o scaduto;
 * - cessato e scaduto sono finali. Scaduto richiede la data di fine.
 */
export const CONTRACT_TRANSITIONS: Readonly<Record<ContractStatus, readonly ContractStatus[]>> = {
  draft: ['active', 'terminated'],
  active: ['suspended', 'terminated', 'expired'],
  suspended: ['active', 'terminated', 'expired'],
  terminated: [],
  expired: [],
};

/** Stati in cui il contratto si modifica e riceve abbonamenti. */
export const EDITABLE_CONTRACT_STATUSES: readonly ContractStatus[] = ['draft', 'active', 'suspended'];

const contractKind = z.enum(CONTRACT_KINDS, 'Tipo di contratto non valido: one_off o recurring');

const contractFields = {
  title: requiredText(200),
  kind: contractKind,
  signedOn: optionalField(dateSchema),
  startsOn: optionalField(dateSchema),
  endsOn: optionalField(dateSchema),
  renewalNoticeDays: noticeDaysSchema.nullable().optional(),
  totalAmount: optionalField(amountSchema),
  documentRef: optionalField(documentRefSchema),
  documentChecksum: optionalField(freeText(200)),
  proposalId: optionalField(idSchema),
};

/**
 * Contratto nuovo, in bozza oppure già firmato (`active`, con la data di firma).
 * Nessun caricamento di file: `documentRef` e `documentChecksum` sono riferimenti testuali.
 */
export const contractCreateSchema = z.strictObject({
  clientId: idSchema,
  code: requiredText(50),
  ...contractFields,
  status: z.enum(['draft', 'active'], 'Stato iniziale non valido: draft o active').default('draft'),
  autoRenew: z.boolean('autoRenew: vero o falso').default(false),
  currency: optionalNotNull(currencySchema).transform((value) => value ?? 'EUR'),
});

/** Modifica parziale di un contratto non chiuso. Cliente e stato non si cambiano da qui. */
export const contractUpdateSchema = z.strictObject({
  code: requiredText(50).optional(),
  ...contractFields,
  title: contractFields.title.optional(),
  kind: contractKind.optional(),
  autoRenew: z.boolean('autoRenew: vero o falso').optional(),
  currency: optionalNotNull(currencySchema),
});

export const contractStatusChangeSchema = z
  .strictObject({
    status: z.enum(CONTRACT_STATUSES, 'Stato del contratto non valido'),
    signedOn: dateSchema.optional(),
  })
  .refine((value) => value.signedOn === undefined || value.status === 'active', {
    message: 'signedOn si indica solo con lo stato active',
    path: ['signedOn'],
  });

export const contractListQuerySchema = z.strictObject({
  ...listQueryShape,
  status: z.enum(CONTRACT_STATUSES, 'Stato del contratto non valido').optional(),
  clientId: idSchema.optional(),
});

export type ContractCreate = z.output<typeof contractCreateSchema>;
export type ContractUpdate = z.output<typeof contractUpdateSchema>;
export type ContractStatusChange = z.output<typeof contractStatusChangeSchema>;
export type ContractListQuery = z.output<typeof contractListQuerySchema>;
export type ContractCreateInput = z.input<typeof contractCreateSchema>;
export type ContractUpdateInput = z.input<typeof contractUpdateSchema>;
export type ContractStatusChangeInput = z.input<typeof contractStatusChangeSchema>;

export interface ContractResponse {
  id: string;
  clientId: string;
  proposalId: string | null;
  code: string;
  title: string;
  kind: ContractKind;
  status: ContractStatus;
  signedOn: string | null;
  startsOn: string | null;
  endsOn: string | null;
  autoRenew: boolean;
  renewalNoticeDays: number | null;
  totalAmount: string | null;
  currency: string;
  documentRef: string | null;
  documentChecksum: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Dettaglio: con gli abbonamenti venduti collegati e le scadenze generate dal contratto. */
export interface ContractDetailResponse extends ContractResponse {
  subscriptions: SubscriptionResponse[];
  deadlines: DeadlineResponse[];
}
