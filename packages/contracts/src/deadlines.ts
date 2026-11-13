import { z } from 'zod';
import { dateSchema, listQueryShape, requiredText } from './common.js';

// ---------------------------------------------------------------------------------------------------------------
// Scadenzario
// ---------------------------------------------------------------------------------------------------------------

/**
 * Tipi di scadenza. Oggi nascono dai record `contract_renewal`, `subscription_renewal`, `f24` e, dalle rate importate
 * da Fatture in Cloud, `invoice_collection` e `supplier_payment`, più le `manual`; gli altri arriveranno con le
 * provvigioni. Elenco e chiusura valgono per tutti.
 */
export const DEADLINE_KINDS = [
  'contract_renewal',
  'subscription_renewal',
  'invoice_collection',
  'supplier_payment',
  'commission_payment',
  'f24',
  'tax',
  'manual',
] as const;
export type DeadlineKind = (typeof DEADLINE_KINDS)[number];

/** Stato salvato: una scadenza resta aperta finché qualcuno la chiude (con evidenza) o la annulla. */
export const DEADLINE_STATUSES = ['open', 'closed', 'cancelled'] as const;
export type DeadlineStatus = (typeof DEADLINE_STATUSES)[number];

/**
 * Stato calcolato, mai salvato: da `dueOn`, `noticeDays` e data odierna (Europe/Rome).
 * - `open`: aperta, prima del preavviso;
 * - `due_soon`: aperta, dal primo giorno di preavviso (`dueOn - noticeDays`) fino al giorno della scadenza compreso;
 * - `overdue`: aperta, data passata;
 * - `closed`, `cancelled`: come lo stato salvato.
 */
export const DEADLINE_STATES = ['open', 'due_soon', 'overdue', 'closed', 'cancelled'] as const;
export type DeadlineState = (typeof DEADLINE_STATES)[number];

/**
 * Viste dell'elenco:
 * - `open` (predefinita): tutte le aperte, scadute comprese;
 * - `upcoming`: aperte da oggi in avanti (non ancora scadute);
 * - `due_soon`, `overdue`: aperte in scadenza, aperte scadute;
 * - `closed`, `cancelled`: chiuse, annullate;
 * - `all`: tutte.
 */
export const DEADLINE_VIEWS = ['open', 'upcoming', 'due_soon', 'overdue', 'closed', 'cancelled', 'all'] as const;
export type DeadlineView = (typeof DEADLINE_VIEWS)[number];

/** Giorni di preavviso: interi da 0 a 365. */
export const noticeDaysSchema = z
  .number('Giorni di preavviso: numero intero')
  .int('Giorni di preavviso: numero intero')
  .min(0, 'Giorni di preavviso: almeno 0')
  .max(365, 'Giorni di preavviso: al massimo 365');

/** Evidenza della chiusura: obbligatoria (incasso riconciliato, rinnovo firmato, quietanza, …). */
export const evidenceSchema = requiredText(1000);

export const deadlineListQuerySchema = z
  .strictObject({
    ...listQueryShape,
    view: z
      .enum(DEADLINE_VIEWS, 'Vista non valida: open, upcoming, due_soon, overdue, closed, cancelled o all')
      .default('open'),
    kind: z.enum(DEADLINE_KINDS, 'Tipo di scadenza non valido').optional(),
    from: dateSchema.optional(),
    to: dateSchema.optional(),
  })
  .refine((value) => !value.from || !value.to || value.from <= value.to, {
    message: 'Intervallo non valido: from deve precedere to',
    path: ['to'],
  });

export const deadlineSummaryQuerySchema = z.strictObject({
  kind: z.enum(DEADLINE_KINDS, 'Tipo di scadenza non valido').optional(),
});

/** Scadenza inserita a mano: tipo `manual`, senza origine. Preavviso predefinito: quello delle scadenze manuali. */
export const deadlineCreateSchema = z.strictObject({
  title: requiredText(200),
  dueOn: dateSchema,
  noticeDays: noticeDaysSchema.optional(),
});

/** Modifica di una scadenza manuale ancora aperta. Le derivate si modificano dal record di origine. */
export const deadlineUpdateSchema = z.strictObject({
  title: requiredText(200).optional(),
  dueOn: dateSchema.optional(),
  noticeDays: noticeDaysSchema.optional(),
});

export const deadlineCloseSchema = z.strictObject({ evidence: evidenceSchema });

export type DeadlineListQuery = z.output<typeof deadlineListQuerySchema>;
export type DeadlineSummaryQuery = z.output<typeof deadlineSummaryQuerySchema>;
export type DeadlineCreate = z.output<typeof deadlineCreateSchema>;
export type DeadlineUpdate = z.output<typeof deadlineUpdateSchema>;
export type DeadlineClose = z.output<typeof deadlineCloseSchema>;
export type DeadlineCreateInput = z.input<typeof deadlineCreateSchema>;
export type DeadlineUpdateInput = z.input<typeof deadlineUpdateSchema>;
export type DeadlineCloseInput = z.input<typeof deadlineCloseSchema>;

/** Dati essenziali del record di origine, per mostrarlo e collegarlo. */
export interface DeadlineOrigin {
  /** Tabella di origine (`contracts`, `subscriptions`, `tax_payments`, …). */
  table: string;
  id: string;
  /** Falso se il record non si trova (tipi non ancora gestiti dall'API). */
  found: boolean;
  /** Descrizione breve (codice e titolo del contratto, servizio, titolo dell'F24). */
  label: string | null;
  /** Stato del record di origine. */
  status: string | null;
  /** Cliente o fornitore. */
  counterparty: string | null;
  amount: string | null;
  currency: string | null;
  /**
   * Solo per le rate delle fatture importate (`invoice_payments`, dove `id` è la rata): la fattura a cui la rata
   * appartiene, della stessa azienda, per portare alla sua scheda. Assente per le altre origini.
   */
  invoiceId?: string;
}

export interface DeadlineResponse {
  id: string;
  kind: DeadlineKind;
  title: string;
  dueOn: string;
  noticeDays: number;
  /** Primo giorno di preavviso: da qui la scadenza è `due_soon`. */
  noticeFrom: string;
  /** Stato salvato. */
  status: DeadlineStatus;
  /** Stato calcolato oggi. */
  state: DeadlineState;
  /** Record da cui la scadenza è generata; null per le manuali. */
  origin: DeadlineOrigin | null;
  ownerUserId: string | null;
  closedAt: string | null;
  closedBy: string | null;
  closureEvidence: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DeadlineSummaryResponse {
  /** Data di riferimento (Europe/Rome). */
  today: string;
  counts: Record<DeadlineState, number>;
}
