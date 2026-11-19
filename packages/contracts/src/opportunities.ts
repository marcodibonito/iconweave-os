import { z } from 'zod';
import {
  amountSchema,
  currencySchema,
  dateSchema,
  documentRefSchema,
  idSchema,
  listQueryShape,
  optionalField,
  optionalNotNull,
  requiredText,
} from './common.js';
import { serviceCatalogItemIdSchema, serviceCodeSchema, serviceDescriptionSchema, serviceUnitSchema, type ServiceUnit } from './service-catalog.js';

// ---------------------------------------------------------------------------------------------------------------
// Trattative
// ---------------------------------------------------------------------------------------------------------------

/** `open` → `proposal` (alla prima offerta) → `won` | `lost` (con la chiusura). */
export const OPPORTUNITY_STAGES = ['open', 'proposal', 'won', 'lost'] as const;
export type OpportunityStage = (typeof OPPORTUNITY_STAGES)[number];

/** Fasi in cui la trattativa è ancora aperta: si modifica, riceve offerte, si chiude. */
export const OPEN_OPPORTUNITY_STAGES: readonly OpportunityStage[] = ['open', 'proposal'];

/** Campi di una trattativa nuova, senza il cliente (la conversione del lead lo ricava da sé). */
export const opportunityDraftShape = {
  title: requiredText(200),
  estimatedValue: optionalField(amountSchema),
  currency: optionalNotNull(currencySchema).transform((value) => value ?? 'EUR'),
  expectedCloseDate: optionalField(dateSchema),
  salesAgentId: optionalField(idSchema),
};

export const opportunityDraftSchema = z.strictObject(opportunityDraftShape);

export const opportunityCreateSchema = z.strictObject({
  clientId: idSchema,
  leadId: optionalField(idSchema),
  ...opportunityDraftShape,
});

/** Modifica parziale di una trattativa aperta. Cliente e fase non si cambiano da qui. */
export const opportunityUpdateSchema = z.strictObject({
  title: requiredText(200).optional(),
  estimatedValue: optionalField(amountSchema),
  currency: optionalNotNull(currencySchema),
  expectedCloseDate: optionalField(dateSchema),
  salesAgentId: optionalField(idSchema),
});

/** Chiusura: vinta, oppure persa con il motivo obbligatorio. */
export const opportunityCloseSchema = z.discriminatedUnion(
  'outcome',
  [
    z.strictObject({ outcome: z.literal('won') }),
    z.strictObject({ outcome: z.literal('lost'), reason: requiredText(500) }),
  ],
  { error: 'Esito non valido: won oppure lost (con il motivo)' },
);

export const opportunityListQuerySchema = z.strictObject({
  ...listQueryShape,
  stage: z.enum(OPPORTUNITY_STAGES, 'Fase non valida: open, proposal, won o lost').optional(),
  clientId: idSchema.optional(),
  salesAgentId: idSchema.optional(),
});

export type OpportunityDraft = z.output<typeof opportunityDraftSchema>;
export type OpportunityCreate = z.output<typeof opportunityCreateSchema>;
export type OpportunityUpdate = z.output<typeof opportunityUpdateSchema>;
export type OpportunityClose = z.output<typeof opportunityCloseSchema>;
export type OpportunityListQuery = z.output<typeof opportunityListQuerySchema>;
export type OpportunityCreateInput = z.input<typeof opportunityCreateSchema>;
export type OpportunityUpdateInput = z.input<typeof opportunityUpdateSchema>;
export type OpportunityCloseInput = z.input<typeof opportunityCloseSchema>;

// ---------------------------------------------------------------------------------------------------------------
// Offerte (a versioni)
// ---------------------------------------------------------------------------------------------------------------

export const PROPOSAL_STATUSES = [
  'draft',
  'pending_approval',
  'approved',
  'sent',
  'accepted',
  'rejected',
  'expired',
] as const;
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];

/** Stati riservati al motore delle approvazioni (consenso L2): mai impostati a mano. */
export const RESERVED_PROPOSAL_STATUSES = ['pending_approval', 'approved'] as const satisfies readonly ProposalStatus[];

/**
 * Transizioni che il proprietario segna a mano. Il sistema non invia nulla: `sent` registra un invio già fatto.
 * - bozza → inviata, oppure scaduta (non più proponibile);
 * - inviata → accettata, rifiutata o scaduta.
 * Accettata, rifiutata e scaduta sono finali; per cambiare un'offerta si crea una nuova versione.
 */
export const PROPOSAL_TRANSITIONS: Readonly<Record<ProposalStatus, readonly ProposalStatus[]>> = {
  draft: ['sent', 'expired'],
  pending_approval: [],
  approved: [],
  sent: ['accepted', 'rejected', 'expired'],
  accepted: [],
  rejected: [],
  expired: [],
};

/** Tetti del contenuto di una versione dell'offerta (li impone anche il database, migrazione 0029). */
export const PROPOSAL_CONTENT_LIMITS = { subject: 250, body: 20_000, items: 100 } as const;

/** Quantità: stringa decimale con il punto, maggiore di zero, al più 8 cifre intere e 2 decimali (`numeric(10,2)`). */
export const quantitySchema = z
  .string()
  .trim()
  .regex(/^\d{1,8}(\.\d{1,2})?$/, 'Quantità non valida: stringa decimale con il punto, al massimo 2 decimali (per esempio "1.5")')
  .refine((value) => Number(value) > 0, 'La quantità è maggiore di zero');

/**
 * Riga di una versione: dal listino (`catalogItemId` e `quantity`: codice, descrizione, unità e importo li copia l'API
 * dalla voce, attiva e nella valuta della versione) oppure libera (`description`, `quantity`, `unit`, `unitAmount`, con
 * `code` facoltativo). L'importo di riga lo calcola l'API (quantità × importo unitario, half-up al centesimo).
 */
export const proposalItemInputSchema = z
  .strictObject({
    catalogItemId: serviceCatalogItemIdSchema.optional(),
    quantity: quantitySchema,
    code: serviceCodeSchema.optional(),
    description: serviceDescriptionSchema.optional(),
    unit: serviceUnitSchema.optional(),
    unitAmount: amountSchema.optional(),
  })
  .superRefine((value, ctx) => {
    if (value.catalogItemId !== undefined) {
      for (const field of ['code', 'description', 'unit', 'unitAmount'] as const) {
        if (value[field] !== undefined) {
          ctx.addIssue({ code: 'custom', path: [field], message: 'Una riga dal listino prende questo dato dalla voce: non si indica' });
        }
      }
      return;
    }
    for (const field of ['description', 'unit', 'unitAmount'] as const) {
      if (value[field] === undefined) {
        ctx.addIssue({ code: 'custom', path: [field], message: 'Campo obbligatorio per una riga scritta a mano' });
      }
    }
  });

/** Oggetto dell'offerta: una riga, al più 250 caratteri. */
export const proposalSubjectSchema = requiredText(PROPOSAL_CONTENT_LIMITS.subject).refine(
  (value) => !/[\r\n]/.test(value),
  "L'oggetto sta su una riga",
);
/** Testo dell'offerta: testo semplice, al più 20000 caratteri. */
export const proposalBodySchema = requiredText(PROPOSAL_CONTENT_LIMITS.body);

/**
 * Nuova versione dell'offerta: le versioni precedenti restano com'erano. Valuta predefinita: quella della trattativa.
 * Con righe, l'importo è la loro somma calcolata dall'API: `amount` non serve (se c'è deve coincidere, altrimenti 422
 * con `field: 'amount'`). Senza righe l'importo si scrive a mano, come prima della migrazione 0029.
 */
export const proposalCreateSchema = z
  .strictObject({
    amount: amountSchema.optional(),
    currency: optionalNotNull(currencySchema),
    validUntil: optionalField(dateSchema),
    documentRef: optionalField(documentRefSchema),
    subject: optionalField(proposalSubjectSchema),
    body: optionalField(proposalBodySchema),
    items: z
      .array(proposalItemInputSchema)
      .max(PROPOSAL_CONTENT_LIMITS.items, `Al massimo ${PROPOSAL_CONTENT_LIMITS.items} righe`)
      .optional(),
  })
  .superRefine((value, ctx) => {
    if ((value.items === undefined || value.items.length === 0) && value.amount === undefined) {
      ctx.addIssue({ code: 'custom', path: ['amount'], message: "Senza righe l'importo è obbligatorio" });
    }
  });

/**
 * Cambio di stato. Lo schema riconosce tutti gli stati, così l'API può rispondere 422 con un messaggio chiaro
 * a chi chiede uno stato riservato. `sentAt` (facoltativo, solo con `sent`) è il momento dell'invio già avvenuto.
 */
export const proposalStatusChangeSchema = z
  .strictObject({
    status: z.enum(PROPOSAL_STATUSES, 'Stato dell\'offerta non valido'),
    sentAt: optionalNotNull(z.iso.datetime({ offset: true, error: 'sentAt: usa il formato ISO 8601' })),
  })
  .refine((value) => value.sentAt === undefined || value.status === 'sent', {
    message: 'sentAt si indica solo con lo stato sent',
    path: ['sentAt'],
  });

export type ProposalCreate = z.output<typeof proposalCreateSchema>;
export type ProposalStatusChange = z.output<typeof proposalStatusChangeSchema>;
export type ProposalCreateInput = z.input<typeof proposalCreateSchema>;
export type ProposalStatusChangeInput = z.input<typeof proposalStatusChangeSchema>;

export type ProposalItemInput = z.output<typeof proposalItemInputSchema>;

/** Riga di una versione, come salvata: dal listino ha l'istantanea della voce al momento della versione. */
export interface ProposalItemResponse {
  id: string;
  position: number;
  /** Voce del listino da cui è nata la riga (la voce può poi essere stata disattivata); null per una riga libera. */
  catalogItemId: string | null;
  code: string | null;
  description: string;
  quantity: string;
  unit: ServiceUnit;
  unitAmount: string;
  /** Quantità × importo unitario, half-up al centesimo, calcolato dall'API e controllato dal database. */
  lineAmount: string;
}

export interface ProposalResponse {
  id: string;
  opportunityId: string;
  version: number;
  status: ProposalStatus;
  /** Con righe: la loro somma. Senza righe: l'importo scritto a mano. */
  amount: string;
  currency: string;
  validUntil: string | null;
  documentRef: string | null;
  /** Oggetto e testo (null nelle versioni nate prima della migrazione 0029 o senza contenuto). */
  subject: string | null;
  body: string | null;
  /** Righe, in ordine di posizione; vuoto per le versioni con l'importo scritto a mano. */
  items: ProposalItemResponse[];
  sentAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface OpportunityResponse {
  id: string;
  clientId: string;
  leadId: string | null;
  salesAgentId: string | null;
  title: string;
  stage: OpportunityStage;
  estimatedValue: string | null;
  currency: string;
  expectedCloseDate: string | null;
  lostReason: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Dettaglio della trattativa: con tutte le versioni dell'offerta, dalla prima. */
export interface OpportunityDetailResponse extends OpportunityResponse {
  proposals: ProposalResponse[];
}
