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

/**
 * Aliquote IVA ammesse (migrazione 0035, puntata 41): insieme chiuso, come stringhe decimali senza zeri inutili. Lo
 * stesso elenco è `PROPOSAL_VAT_RATES` di `@iconweave/core` (una prova li confronta) e il CHECK del database.
 */
export const VAT_RATES = ['22', '10', '5', '4', '0'] as const;
export type VatRate = (typeof VAT_RATES)[number];

/**
 * Natura dell'operazione, obbligatoria con l'aliquota 0 e vietata con le altre: i codici del campo «Natura» della
 * fattura elettronica. Fonte: Agenzia delle Entrate, «Allegato A - Specifiche tecniche» del formato FatturaPA, versione
 * 1.6, campo 2.2.1.14 Natura (dal 2021 i codici generici N2, N3 e N6 non sono più ammessi, solo le sottovoci). Le
 * etichette in parole stanno nell'interfaccia (`apps/web/src/lib/vat-labels.ts`).
 */
export const VAT_NATURES = [
  'N1',
  'N2.1',
  'N2.2',
  'N3.1',
  'N3.2',
  'N3.3',
  'N3.4',
  'N3.5',
  'N3.6',
  'N4',
  'N5',
  'N6.1',
  'N6.2',
  'N6.3',
  'N6.4',
  'N6.5',
  'N6.6',
  'N6.7',
  'N6.8',
  'N6.9',
  'N7',
] as const;
export type VatNature = (typeof VAT_NATURES)[number];

export function isVatRate(value: unknown): value is VatRate {
  return typeof value === 'string' && (VAT_RATES as readonly string[]).includes(value);
}

export function isVatNature(value: unknown): value is VatNature {
  return typeof value === 'string' && (VAT_NATURES as readonly string[]).includes(value);
}

/**
 * Aliquota come la salva il database (`numeric(4,2)`, «22.00») ⇒ forma dell'elenco («22»); null o valore estraneo ⇒
 * null.
 */
export function vatRateOf(value: string | null | undefined): VatRate | null {
  if (value === null || value === undefined) return null;
  const match = /^(\d{1,2})(?:\.0{1,2})?$/.exec(value.trim());
  const rate = match ? String(Number(match[1])) : null;
  return isVatRate(rate) ? rate : null;
}

/** Aliquota: accetta «22» o «22.00» e restituisce la forma dell'elenco. */
export const vatRateSchema = z
  .string(`Aliquota IVA non valida: ${VAT_RATES.join(', ')}`)
  .trim()
  .transform((value, ctx) => {
    const rate = vatRateOf(value);
    if (rate === null) {
      ctx.addIssue({ code: 'custom', message: `Aliquota IVA non valida: ${VAT_RATES.join(', ')}` });
      return z.NEVER;
    }
    return rate;
  });

export const vatNatureSchema = z.enum(VAT_NATURES, `Natura dell'operazione non valida: ${VAT_NATURES.join(', ')}`);

/** Filtro dell'elenco per aliquota: una delle aliquote, oppure `missing` (voci ancora da indicare). */
export const SERVICE_ITEM_VAT_FILTERS = [...VAT_RATES, 'missing'] as const;
export type ServiceItemVatFilter = (typeof SERVICE_ITEM_VAT_FILTERS)[number];

/**
 * Coerenza di aliquota e natura per i messaggi dell'API (422 con il campo): con lo zero la natura è obbligatoria, con le
 * altre è vietata. Null se tutto torna.
 */
export function vatNatureIssue(rate: VatRate, nature: VatNature | null): { field: 'vatNature'; message: string } | null {
  if (rate === '0' && nature === null) {
    return { field: 'vatNature', message: "Con l'aliquota 0 indica la natura dell'operazione (codice N… della fattura elettronica)." };
  }
  if (rate !== '0' && nature !== null) {
    return { field: 'vatNature', message: "La natura dell'operazione si indica solo con l'aliquota 0." };
  }
  return null;
}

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
  /**
   * Aliquota IVA (migrazione 0035): obbligatoria per una voce nuova; facoltativa nello schema per il 422 `DATA_INVALID`
   * con `field: 'vatRate'` e il messaggio in parole (il database la impone comunque all'inserimento).
   */
  vatRate: vatRateSchema.optional(),
  /** Natura dell'operazione: obbligatoria con l'aliquota 0, vietata con le altre (422 con `field: 'vatNature'`). */
  vatNature: optionalField(vatNatureSchema),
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
  /**
   * Aliquota IVA: si cambia anche su una voce già usata (le righe d'offerta hanno la loro istantanea); una volta
   * indicata non torna «da indicare». Passando a un'aliquota diversa da 0 la natura si toglie da sé.
   */
  vatRate: vatRateSchema.optional(),
  /** Natura dell'operazione (solo con l'aliquota 0); null la toglie. */
  vatNature: optionalField(vatNatureSchema),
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
  /** Aliquota (`22`, `10`, `5`, `4`, `0`) o `missing` (le voci con l'aliquota ancora da indicare); assente tutte. */
  vat: z.enum(SERVICE_ITEM_VAT_FILTERS, `Filtro dell'IVA non valido: ${SERVICE_ITEM_VAT_FILTERS.join(', ')}`).optional(),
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
  /** Aliquota IVA; null se la voce è nata prima della migrazione 0035 e l'aliquota è ancora da indicare. */
  vatRate: VatRate | null;
  /** Natura dell'operazione (solo con l'aliquota 0). */
  vatNature: VatNature | null;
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
  /** Voci dell'azienda con l'aliquota IVA ancora da indicare (su tutto il listino, non sul filtro). */
  vatMissing: number;
}

/** Identificativo di una voce del listino (riga d'offerta dal listino). */
export const serviceCatalogItemIdSchema = idSchema;
