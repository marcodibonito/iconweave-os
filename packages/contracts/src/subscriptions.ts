import { z } from 'zod';
import {
  amountSchema,
  currencySchema,
  dateSchema,
  idSchema,
  listQueryShape,
  optionalField,
  optionalNotNull,
  requiredText,
} from './common.js';
import { type DeadlineResponse, evidenceSchema, noticeDaysSchema } from './deadlines.js';

// ---------------------------------------------------------------------------------------------------------------
// Servizi in abbonamento (venduti ai clienti e acquistati dai fornitori)
// ---------------------------------------------------------------------------------------------------------------

export const SUBSCRIPTION_DIRECTIONS = ['sold', 'purchased'] as const;
export type SubscriptionDirection = (typeof SUBSCRIPTION_DIRECTIONS)[number];

export const SUBSCRIPTION_PERIODS = ['monthly', 'quarterly', 'semiannual', 'yearly'] as const;
export type SubscriptionPeriod = (typeof SUBSCRIPTION_PERIODS)[number];

/**
 * - attivo → sospeso (`suspend`), disdetto (`cancel`); si rinnova (`renew`);
 * - sospeso → attivo (`resume`), disdetto (`cancel`); la scadenza del rinnovo resta;
 * - disdetto è finale: le scadenze aperte si annullano.
 * Rinnovare e disdire sono decisioni del proprietario, prese fuori dal sistema: qui si registrano.
 */
export const SUBSCRIPTION_STATUSES = ['active', 'suspended', 'cancelled'] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

const period = z.enum(SUBSCRIPTION_PERIODS, 'Periodicità non valida: monthly, quarterly, semiannual o yearly');

const subscriptionFields = {
  serviceName: requiredText(200),
  period,
  /** Canone per periodo, IVA esclusa. */
  amount: amountSchema,
  currency: optionalNotNull(currencySchema).transform((value) => value ?? 'EUR'),
  startsOn: dateSchema,
  /** Facoltativo: se manca, un periodo dopo la decorrenza. */
  nextRenewalOn: dateSchema.optional(),
  autoRenew: z.boolean('autoRenew: vero o falso').default(true),
  renewalNoticeDays: noticeDaysSchema.nullable().optional(),
};

/** Venduto: cliente e contratto obbligatori. Acquistato: fornitore obbligatorio, contratto facoltativo. */
export const subscriptionCreateSchema = z.discriminatedUnion(
  'direction',
  [
    z.strictObject({ direction: z.literal('sold'), clientId: idSchema, contractId: idSchema, ...subscriptionFields }),
    z.strictObject({
      direction: z.literal('purchased'),
      supplierId: idSchema,
      contractId: optionalField(idSchema),
      ...subscriptionFields,
    }),
  ],
  { error: 'Verso non valido: sold (con cliente e contratto) o purchased (con fornitore)' },
);

/** Modifica parziale di un abbonamento non disdetto. Verso, cliente e fornitore non si cambiano. */
export const subscriptionUpdateSchema = z.strictObject({
  serviceName: requiredText(200).optional(),
  period: period.optional(),
  amount: amountSchema.optional(),
  currency: optionalNotNull(currencySchema),
  startsOn: dateSchema.optional(),
  nextRenewalOn: dateSchema.optional(),
  autoRenew: z.boolean('autoRenew: vero o falso').optional(),
  renewalNoticeDays: noticeDaysSchema.nullable().optional(),
  /** Per i venduti non si toglie; per gli acquistati `null` scollega il contratto. */
  contractId: optionalField(idSchema),
});

/**
 * Rinnovo registrato: chiude con l'evidenza la scadenza del rinnovo corrente, sposta il prossimo rinnovo avanti di un
 * periodo e apre la scadenza successiva. `renewalOn`, se indicato, è il rinnovo che si registra: se non coincide con
 * quello corrente (per esempio è già stato registrato) la richiesta è rifiutata, così un doppio invio non rinnova due volte.
 */
export const subscriptionRenewSchema = z.strictObject({
  evidence: evidenceSchema,
  renewalOn: dateSchema.optional(),
});

/** Disdetta registrata: data della disdetta, predefinita oggi. */
export const subscriptionCancelSchema = z
  .strictObject({ cancelledOn: dateSchema.optional() })
  .optional()
  .transform((value) => value ?? {});

export const subscriptionListQuerySchema = z.strictObject({
  ...listQueryShape,
  direction: z.enum(SUBSCRIPTION_DIRECTIONS, 'Verso non valido: sold o purchased').optional(),
  status: z.enum(SUBSCRIPTION_STATUSES, 'Stato non valido: active, suspended o cancelled').optional(),
  clientId: idSchema.optional(),
  supplierId: idSchema.optional(),
  contractId: idSchema.optional(),
});

export type SubscriptionCreate = z.output<typeof subscriptionCreateSchema>;
export type SubscriptionUpdate = z.output<typeof subscriptionUpdateSchema>;
export type SubscriptionRenew = z.output<typeof subscriptionRenewSchema>;
export type SubscriptionCancel = z.output<typeof subscriptionCancelSchema>;
export type SubscriptionListQuery = z.output<typeof subscriptionListQuerySchema>;
export type SubscriptionCreateInput = z.input<typeof subscriptionCreateSchema>;
export type SubscriptionUpdateInput = z.input<typeof subscriptionUpdateSchema>;
export type SubscriptionRenewInput = z.input<typeof subscriptionRenewSchema>;
export type SubscriptionCancelInput = z.input<typeof subscriptionCancelSchema>;

export interface SubscriptionResponse {
  id: string;
  direction: SubscriptionDirection;
  clientId: string | null;
  supplierId: string | null;
  contractId: string | null;
  serviceName: string;
  period: SubscriptionPeriod;
  amount: string;
  currency: string;
  startsOn: string;
  nextRenewalOn: string;
  autoRenew: boolean;
  renewalNoticeDays: number | null;
  status: SubscriptionStatus;
  cancelledOn: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Dettaglio: con le scadenze di rinnovo generate (anche chiuse e annullate). */
export interface SubscriptionDetailResponse extends SubscriptionResponse {
  deadlines: DeadlineResponse[];
}
