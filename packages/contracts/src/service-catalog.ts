import { z } from 'zod';
import { amountSchema, currencySchema, freeText, idSchema, type ListResponse, listQueryShape, optionalField, optionalNotNull } from './common.js';

// Listino dei servizi (migrazione 0029), scritto a mano dal proprietario: codice, descrizione, importo, valuta, unità,
// attiva. I prezzi li decide il proprietario, non un modello (regola 1): il CMO propone solo codici e quantità e gli
// importi delle righe d'offerta li copia il codice da qui. Nessuna cancellazione; una voce già usata in una riga
// d'offerta non cambia codice, importo, valuta né unità (409 `SERVICE_ITEM_IN_USE`): si disattiva e se ne crea
// un'altra. Modulo senza dipendenze dagli altri schemi di dominio, così offerte e bozze lo importano senza cicli.

/** Unità di una voce del listino e di una riga d'offerta: insieme chiuso (lo impone anche il database). */
export const SERVICE_UNITS = ['forfait', 'ora', 'giorno', 'mese', 'anno', 'pezzo'] as const;
export type ServiceUnit = (typeof SERVICE_UNITS)[number];

export function isServiceUnit(value: unknown): value is ServiceUnit {
  return typeof value === 'string' && (SERVICE_UNITS as readonly string[]).includes(value);
}

/**
 * Tipo di una voce (migrazione 0032): `product` è un prodotto, un abbonamento, una licenza o un servizio già pronto (non
 * si sviluppa: al più si attiva e si configura); `work` è un lavoro da fare (sviluppo, configurazione, formazione…). Lo
 * sceglie il proprietario; le voci nate prima della migrazione possono non averlo (null, «da indicare»), una voce nuova
 * lo dichiara. Non è un prezzo: si cambia in ogni momento, anche su una voce già usata in un'offerta (le righe hanno la
 * loro istantanea).
 */
export const SERVICE_ITEM_KINDS = ['product', 'work'] as const;
export type ServiceItemKind = (typeof SERVICE_ITEM_KINDS)[number];

export function isServiceItemKind(value: unknown): value is ServiceItemKind {
  return typeof value === 'string' && (SERVICE_ITEM_KINDS as readonly string[]).includes(value);
}

export const serviceItemKindSchema = z.enum(SERVICE_ITEM_KINDS, `Tipo non valido: ${SERVICE_ITEM_KINDS.join(' o ')}`);

/**
 * Tipo di una voce come lo ricevono i modelli (bozza del CMO, stima del CTO): `unknown` se il proprietario non l'ha
 * ancora indicato. Solo un dato: non decide nulla.
 */
export const MODEL_ITEM_KINDS = ['product', 'work', 'unknown'] as const;
export type ModelItemKind = (typeof MODEL_ITEM_KINDS)[number];

export function modelItemKind(kind: string | null | undefined): ModelItemKind {
  return kind === 'product' || kind === 'work' ? kind : 'unknown';
}

/** Filtro dell'elenco per tipo: `missing` sono le voci ancora da indicare. */
export const SERVICE_ITEM_KIND_FILTERS = ['product', 'work', 'missing'] as const;
export type ServiceItemKindFilter = (typeof SERVICE_ITEM_KIND_FILTERS)[number];

/** Codice di una voce: maiuscole, cifre e trattini, al più 40 caratteri, comincia con una lettera o una cifra. */
export const SERVICE_CODE_PATTERN = /^[A-Z0-9][A-Z0-9-]{0,39}$/;

/** Tetti dei testi del listino. */
export const SERVICE_CATALOG_LIMITS = { code: 40, description: 200, notes: 1000 } as const;

/** Codice: spazi tolti e maiuscolo, poi il formato. */
export const serviceCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(SERVICE_CODE_PATTERN, 'Codice non valido: maiuscole, cifre e trattini, al massimo 40 caratteri (per esempio WEB-ECOM)');

/** Descrizione di una voce o di una riga: una riga sola, non vuota, al più 200 caratteri. */
export const serviceDescriptionSchema = z
  .string()
  .trim()
  .min(1, 'Campo obbligatorio')
  .max(SERVICE_CATALOG_LIMITS.description, `Al massimo ${SERVICE_CATALOG_LIMITS.description} caratteri`)
  .refine((value) => !/[\r\n]/.test(value), 'La descrizione sta su una riga');

export const serviceUnitSchema = z.enum(SERVICE_UNITS, `Unità non valida: ${SERVICE_UNITS.join(', ')}`);

export const serviceCatalogCreateSchema = z.strictObject({
  code: serviceCodeSchema,
  description: serviceDescriptionSchema,
  unitAmount: amountSchema,
  currency: optionalNotNull(currencySchema).transform((value) => value ?? 'EUR'),
  unit: serviceUnitSchema,
  /**
   * Obbligatorio per una voce nuova: lo schema lo lascia facoltativo perché l'API risponda 422 `DATA_INVALID` con
   * `field: 'kind'` e il messaggio in parole (il database lo impone comunque all'inserimento).
   */
  kind: serviceItemKindSchema.optional(),
  notes: optionalField(freeText(SERVICE_CATALOG_LIMITS.notes)),
});

/**
 * Modifica parziale. Codice, importo, valuta e unità di una voce già usata in un'offerta non cambiano (409
 * `SERVICE_ITEM_IN_USE` con `field`); descrizione, note e stato attiva/non attiva sì.
 */
export const serviceCatalogUpdateSchema = z.strictObject({
  code: serviceCodeSchema.optional(),
  description: serviceDescriptionSchema.optional(),
  unitAmount: amountSchema.optional(),
  currency: optionalNotNull(currencySchema),
  unit: serviceUnitSchema.optional(),
  /** Il tipo si cambia anche su una voce usata; una volta indicato non torna «da indicare» (null non è ammesso). */
  kind: serviceItemKindSchema.optional(),
  notes: optionalField(freeText(SERVICE_CATALOG_LIMITS.notes)),
  active: z.boolean('Attiva: vero o falso').optional(),
});

export const serviceCatalogListQuerySchema = z.strictObject({
  ...listQueryShape,
  /** `true` solo le attive, `false` solo le non attive; assente tutte. */
  active: z
    .enum(['true', 'false'], 'Filtro non valido: true o false')
    .transform((value) => value === 'true')
    .optional(),
  currency: optionalNotNull(currencySchema),
  /** `product`, `work` o `missing` (le voci ancora da indicare); assente tutte. */
  kind: z.enum(SERVICE_ITEM_KIND_FILTERS, `Filtro del tipo non valido: ${SERVICE_ITEM_KIND_FILTERS.join(', ')}`).optional(),
});

export type ServiceCatalogCreate = z.output<typeof serviceCatalogCreateSchema>;
export type ServiceCatalogCreateInput = z.input<typeof serviceCatalogCreateSchema>;
export type ServiceCatalogUpdate = z.output<typeof serviceCatalogUpdateSchema>;
export type ServiceCatalogUpdateInput = z.input<typeof serviceCatalogUpdateSchema>;
export type ServiceCatalogListQuery = z.output<typeof serviceCatalogListQuerySchema>;

/** Campi bloccati di una voce usata in un'offerta. */
export const SERVICE_ITEM_LOCKED_FIELDS = ['code', 'unitAmount', 'currency', 'unit'] as const;
export type ServiceItemLockedField = (typeof SERVICE_ITEM_LOCKED_FIELDS)[number];

export interface ServiceCatalogItemResponse {
  id: string;
  code: string;
  description: string;
  unitAmount: string;
  currency: string;
  unit: ServiceUnit;
  /** Prodotto o lavoro; null se la voce è nata prima della migrazione 0032 e il tipo è ancora da indicare. */
  kind: ServiceItemKind | null;
  active: boolean;
  notes: string | null;
  /** Righe d'offerta che usano la voce: con almeno una, codice, importo, valuta e unità sono bloccati. */
  usedInProposalItems: number;
  createdAt: string;
  updatedAt: string;
}

/** Elenco del listino: in più il conteggio delle voci dell'azienda ancora da indicare (su tutto il listino, non sul filtro). */
export interface ServiceCatalogListResponse extends ListResponse<ServiceCatalogItemResponse> {
  kindMissing: number;
}

/** Identificativo di una voce del listino (riga d'offerta dal listino). */
export const serviceCatalogItemIdSchema = idSchema;
