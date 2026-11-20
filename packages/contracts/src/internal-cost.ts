import { z } from 'zod';
import { listQueryShape, requiredText } from './common.js';
import type { OfferEstimateChecks } from './offer-estimate.js';

// Costo giornaliero interno e soglia di margine (migrazione 0031), dichiarati dal proprietario a versioni (sola
// aggiunta, motivo obbligatorio). Nessun valore predefinito: senza una versione il margine non si calcola e lo si dice
// (`COST_NOT_SET`). Il margine di una trattativa (`GET /opportunities/{id}/margin`) lo calcola il codice alla lettura
// (`computeOfferMargin` di @iconweave/core), mai salvato, dalle giornate della stima del CTO.

/** Solo euro, per ora (lo impone anche il database). */
export const INTERNAL_COST_CURRENCIES = ['EUR'] as const;
export type InternalCostCurrency = (typeof INTERNAL_COST_CURRENCIES)[number];

/** Codice del 409 sulla versione. */
export const INTERNAL_COST_VERSION_CONFLICT = 'INTERNAL_COST_VERSION_CONFLICT' as const;
/** Codice del 422 sui valori incoerenti (costo zero, soglia oltre 100). */
export const INTERNAL_COST_INVALID = 'INTERNAL_COST_INVALID' as const;
/** Motivo al più di 500 caratteri. */
export const INTERNAL_COST_REASON_MAX = 500;

/**
 * Nuova versione, in sostituzione completa, con il compare-and-set sulla versione letta. La forma si controlla qui (400
 * con il campo); la coerenza (costo maggiore di zero, soglia tra 0 e 100) con `checkInternalCost` di core (422 con il
 * campo), e di nuovo il database.
 */
export const internalCostUpdateSchema = z.strictObject({
  /** Versione letta (`GET /finance/internal-cost`); 0 se non c'è ancora. */
  expectedVersion: z.number('Versione non valida').int('Versione non valida').min(0, 'Versione non valida'),
  dailyCost: z
    .string('Costo giornaliero: importo in euro')
    .trim()
    .regex(/^\d{1,8}(?:\.\d{1,2})?$/, 'Costo giornaliero: importo in euro con al più due decimali, per esempio 350.00'),
  currency: z.enum(INTERNAL_COST_CURRENCIES, 'Valuta non ammessa: per ora solo EUR').default('EUR'),
  marginThresholdPercent: z
    .string('Soglia di margine: percentuale')
    .trim()
    .regex(/^\d{1,3}(?:\.\d{1,2})?$/, 'Soglia di margine: percentuale tra 0 e 100 con al più due decimali, per esempio 25'),
  reason: requiredText(INTERNAL_COST_REASON_MAX),
});
export type InternalCostUpdateRequest = z.output<typeof internalCostUpdateSchema>;
export type InternalCostUpdateInput = z.input<typeof internalCostUpdateSchema>;

export const internalCostVersionsQuerySchema = z.strictObject({ limit: listQueryShape.limit, offset: listQueryShape.offset });
export type InternalCostVersionsQuery = z.output<typeof internalCostVersionsQuerySchema>;

export interface InternalCostVersionResponse {
  id: string;
  version: number;
  /** Costo di una giornata di lavoro di una persona (due decimali). */
  dailyCost: string;
  currency: InternalCostCurrency;
  /** Soglia di margine in percentuale (due decimali): sotto, un avviso. */
  marginThresholdPercent: string;
  reason: string;
  createdBy: string;
  createdAt: string;
}

export interface InternalCostResponse {
  /** Versione in vigore; null finché il proprietario non la dichiara (il margine non si calcola). */
  current: InternalCostVersionResponse | null;
  /** Versione da mandare come `expectedVersion` nel `PUT` (0 se nessuna). */
  version: number;
}

// ---------------------------------------------------------------------------------------------------------------
// Margine di una trattativa
// ---------------------------------------------------------------------------------------------------------------

/** Copia di `MARGIN_REASON_CODES` di core (controllata da una prova). */
export const MARGIN_REASON_CODE_VALUES = [
  'COST_NOT_SET',
  'ESTIMATE_MISSING',
  'ESTIMATE_HAS_ERRORS',
  'NO_AMOUNT',
  'CURRENCY_UNSUPPORTED',
  'ITEM_KIND_UNKNOWN',
  'NO_WORK_ITEMS',
  'NON_POSITIVE_BASE',
] as const;
export type MarginReasonCodeValue = (typeof MARGIN_REASON_CODE_VALUES)[number];
export type MarginGlobalReasonValue = Extract<MarginReasonCodeValue, 'COST_NOT_SET' | 'ESTIMATE_MISSING' | 'ESTIMATE_HAS_ERRORS'>;

export interface MarginPercentResponse {
  /** Percentuale con una cifra decimale (half-up); null col motivo. */
  value: string | null;
  reason: 'NON_POSITIVE_BASE' | null;
}

/**
 * Base del margine di una versione: `work_items` (il totale delle sole righe di lavoro: i prodotti esistono già e non
 * entrano nel margine del lavoro) o `version_total` (versione senza righe: il totale scritto a mano, con l'avvertenza che
 * il tipo delle voci non è noto). Copia di `MarginBasis` di core.
 */
export const MARGIN_BASIS_VALUES = ['work_items', 'version_total'] as const;
export type MarginBasisValue = (typeof MARGIN_BASIS_VALUES)[number];

export interface OpportunityMarginVersion {
  proposalId: string;
  version: number;
  status: string;
  /** Totale della versione, come salvato. */
  total: string;
  currency: string;
  basis: MarginBasisValue;
  /** Somma delle righe di lavoro e dei prodotti (lavoro ⇒ base del margine); null senza righe o con righe senza tipo. */
  workTotal: string | null;
  productTotal: string | null;
  /** Righe senza tipo (da indicare nel listino o nella riga). */
  itemsKindUnknown: number;
  marginMin: string | null;
  marginMax: string | null;
  marginMinPercent: MarginPercentResponse | null;
  marginMaxPercent: MarginPercentResponse | null;
  /** Margine minimo sotto la soglia (confronto esatto), in percentuale sulla base; null se non si calcola. */
  belowThreshold: boolean | null;
  reason: Exclude<MarginReasonCodeValue, 'NON_POSITIVE_BASE'> | null;
}

export interface OpportunityMarginResponse {
  opportunityId: string;
  /** Istante della lettura, secondo l'orologio dell'API. */
  computedAt: string;
  /** Motivi che valgono per tutta la trattativa (nessuna riga si calcola). */
  reasons: MarginGlobalReasonValue[];
  /**
   * Stima usata: l'ultima completata con i controlli senza errori gravi; null se non ce n'è. `newerWithErrors` è vero se
   * dopo di lei c'è una stima completata con errori gravi (non usata).
   */
  estimate: {
    reportId: string;
    finishedAt: string;
    daysMin: string;
    daysMax: string;
    phases: number;
    confidence: string;
    warnings: OfferEstimateChecks['warnings'];
    newerWithErrors: boolean;
  } | null;
  /** Versione del costo giornaliero usata; null se non dichiarato. */
  cost: { versionId: string; version: number; dailyCost: string; currency: string; marginThresholdPercent: string } | null;
  /** Costo minimo e massimo della stima; null senza stima o senza costo. */
  estimatedCost: { min: string; max: string; currency: string } | null;
  /** Una riga per versione dell'offerta, dalla più recente. */
  versions: OpportunityMarginVersion[];
}
