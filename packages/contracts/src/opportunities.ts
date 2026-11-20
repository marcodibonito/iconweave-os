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
import {
  serviceCatalogItemIdSchema,
  serviceCodeSchema,
  serviceDescriptionSchema,
  type ServiceItemKind,
  serviceItemKindSchema,
  serviceUnitSchema,
  type ServiceUnit,
  type VatNature,
  vatNatureSchema,
  type VatRate,
  vatRateOf,
  vatRateSchema,
} from './service-catalog.js';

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

/**
 * Transizioni dell'invio con il consenso (puntata 37, migrazione 0030), mai fatte a mano: le fa il sistema insieme
 * alla email dell'offerta.
 * - bozza → in attesa del consenso: alla creazione della email (stessa transazione, con il consenso e la sua impronta);
 * - in attesa → inviata: quando l'invio è riuscito (anche chiuso a mano come avvenuto);
 * - in attesa → bozza: consenso rifiutato, scaduto o revocato; invio annullato, non riuscito con errore certo, chiuso a
 *   mano come non avvenuto, o fermato da una condizione prima dell'invio.
 * Con l'esito incerto la versione resta in attesa finché la riconciliazione non conclude. `approved` non si usa: lo
 * stato del consenso sta nella email (approvata non vuol dire inviata).
 */
export const PROPOSAL_SEND_TRANSITIONS: Readonly<Partial<Record<ProposalStatus, readonly ProposalStatus[]>>> = {
  draft: ['pending_approval'],
  pending_approval: ['sent', 'draft'],
};

/** Tetti del contenuto di una versione dell'offerta (li impone anche il database, migrazione 0029). */
export const PROPOSAL_CONTENT_LIMITS = { subject: 250, body: 20_000, items: 100 } as const;

/** Quantità: stringa decimale con il punto, maggiore di zero, al più 8 cifre intere e 2 decimali (`numeric(10,2)`). */
export const quantitySchema = z
  .string()
  .trim()
  .regex(/^\d{1,8}(\.\d{1,2})?$/, 'Quantità non valida: stringa decimale con il punto, al massimo 2 decimali (per esempio "1.5")')
  .refine((value) => Number(value) > 0, 'La quantità è maggiore di zero');

/** Sconto di riga: percentuale tra 0 e 100 con il punto e al più 2 decimali (`numeric(5,2)`), «0» se non indicato. */
export const discountPercentSchema = z
  .string()
  .trim()
  .regex(/^\d{1,3}(\.\d{1,2})?$/, 'Sconto non valido: percentuale tra 0 e 100 con il punto, al massimo 2 decimali (per esempio "10" o "12.5")')
  .refine((value) => Number(value) <= 100, 'Lo sconto è al più 100%');

/**
 * Riga di una versione: dal listino (`catalogItemId` e `quantity`: codice, descrizione, unità, importo e tipo li copia
 * l'API dalla voce, attiva e nella valuta della versione) oppure libera (`description`, `quantity`, `unit`, `unitAmount`
 * e `kind`, prodotto o lavoro, dichiarato dal proprietario; `code` facoltativo). L'importo di riga lo calcola l'API
 * (quantità × importo unitario, half-up al centesimo).
 */
export const proposalItemInputSchema = z
  .strictObject({
    catalogItemId: serviceCatalogItemIdSchema.optional(),
    quantity: quantitySchema,
    code: serviceCodeSchema.optional(),
    description: serviceDescriptionSchema.optional(),
    unit: serviceUnitSchema.optional(),
    unitAmount: amountSchema.optional(),
    kind: serviceItemKindSchema.optional(),
    /** Sconto in percentuale (migrazione 0035): facoltativo, 0 se non indicato; vale anche per le righe dal listino. */
    discountPercent: discountPercentSchema.optional(),
    /**
     * Aliquota IVA e natura: per una riga scritta a mano le dichiara il proprietario (aliquota obbligatoria, natura solo
     * con lo 0); per una riga dal listino le copia l'API dalla voce (voce senza aliquota ⇒ 422 sul campo della riga).
     */
    vatRate: vatRateSchema.optional(),
    vatNature: vatNatureSchema.optional(),
  })
  .superRefine((value, ctx) => {
    if (value.catalogItemId !== undefined) {
      for (const field of ['code', 'description', 'unit', 'unitAmount', 'kind', 'vatRate', 'vatNature'] as const) {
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
    if (value.kind === undefined) {
      ctx.addIssue({ code: 'custom', path: ['kind'], message: 'Indica se la riga è un prodotto o un lavoro' });
    }
    if (value.vatRate === undefined) {
      ctx.addIssue({ code: 'custom', path: ['vatRate'], message: "Indica l'aliquota IVA della riga" });
    } else if (value.vatRate === '0' && value.vatNature === undefined) {
      ctx.addIssue({ code: 'custom', path: ['vatNature'], message: "Con l'aliquota 0 indica la natura dell'operazione" });
    } else if (value.vatRate !== '0' && value.vatNature !== undefined) {
      ctx.addIssue({ code: 'custom', path: ['vatNature'], message: "La natura dell'operazione si indica solo con l'aliquota 0" });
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
  /** Quantità × importo unitario, half-up al centesimo, prima dello sconto; calcolato dall'API e controllato dal database. */
  lineAmount: string;
  /** Sconto in percentuale («0.00» per le righe nate prima della migrazione 0035). */
  discountPercent: string;
  /** Imponibile di riga: importo di riga meno lo sconto, half-up al centesimo (uguale all'importo di riga senza sconto). */
  lineNetAmount: string;
  /** Aliquota IVA della riga (istantanea); null per le righe nate prima della migrazione 0035. */
  vatRate: VatRate | null;
  /** Natura dell'operazione, solo con l'aliquota 0. */
  vatNature: VatNature | null;
  /**
   * Prodotto o lavoro (migrazione 0032): il tipo della riga (istantanea), altrimenti quello attuale della voce del
   * listino collegata (righe nate prima della 0032 o da una voce ancora da indicare), altrimenti null («da indicare»).
   */
  kind: ServiceItemKind | null;
  /** Da dove viene `kind`: `item` (la riga), `catalog` (la voce del listino, oggi), null se da indicare. */
  kindSource: ProposalItemKindSource | null;
}

/** Fonte del tipo di una riga d'offerta. */
export const PROPOSAL_ITEM_KIND_SOURCES = ['item', 'catalog'] as const;
export type ProposalItemKindSource = (typeof PROPOSAL_ITEM_KIND_SOURCES)[number];

/** Tipo di una riga come si legge: la riga, altrimenti la voce del listino collegata, altrimenti da indicare. */
export function effectiveProposalItemKind(
  itemKind: string | null,
  catalogKind: string | null,
): { kind: ServiceItemKind | null; kindSource: ProposalItemKindSource | null } {
  if (itemKind === 'product' || itemKind === 'work') return { kind: itemKind, kindSource: 'item' };
  if (catalogKind === 'product' || catalogKind === 'work') return { kind: catalogKind, kindSource: 'catalog' };
  return { kind: null, kindSource: null };
}

export interface ProposalResponse {
  id: string;
  opportunityId: string;
  version: number;
  status: ProposalStatus;
  /** Imponibile. Con righe: la somma degli imponibili di riga (dopo lo sconto). Senza righe: l'importo scritto a mano. */
  amount: string;
  /**
   * IVA della versione (somma delle IVA per aliquota) e totale (imponibile + IVA), calcolati dal codice e ricontrollati
   * dal database; null per le versioni senza righe, nate prima della migrazione 0035 o con righe senza aliquota.
   */
  vatAmount: string | null;
  grossAmount: string | null;
  /** Riepilogo per aliquota (e natura per lo 0), dalla più alta; vuoto quando `vatAmount` è null. */
  vatSummary: ProposalVatSummary[];
  currency: string;
  validUntil: string | null;
  documentRef: string | null;
  /** Oggetto e testo (null nelle versioni nate prima della migrazione 0029 o senza contenuto). */
  subject: string | null;
  body: string | null;
  /** Righe, in ordine di posizione; vuoto per le versioni con l'importo scritto a mano. */
  items: ProposalItemResponse[];
  /**
   * Consenso della email dell'offerta: quello in attesa (stato `pending_approval`) o quello dell'invio riuscito (`sent`
   * dal sistema); null in bozza e per gli invii segnati a mano.
   */
  approvalRequestId: string | null;
  sentAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Una voce del riepilogo IVA di una versione. */
export interface ProposalVatSummary {
  vatRate: VatRate;
  vatNature: VatNature | null;
  /** Somma degli imponibili di riga con questa aliquota. */
  taxableAmount: string;
  /** Imponibile × aliquota / 100, half-up al centesimo. */
  vatAmount: string;
}

/** Aliquota di una riga come la salva il database («22.00») ⇒ forma dell'elenco; null resta null. */
export function proposalItemVatRate(value: string | null): VatRate | null {
  return vatRateOf(value);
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
