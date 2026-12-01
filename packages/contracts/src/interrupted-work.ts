import { z } from 'zod';
import { listQueryShape } from './common.js';

// ---------------------------------------------------------------------------------------------------------------
// Lavoro interrotto (puntata 65; baseline sezione 7: «ogni task interrotto deve indicare chi lo prende in carico,
// quale effetto potrebbe essere già avvenuto»). Una riga per ogni esecuzione chiusa da un'interruzione negli ultimi
// 30 giorni (arresto ordinato del worker `WORKER_STOPPED`, istanza persa `WORKER_LOST`, presa in carico scaduta
// `LEASE_EXPIRED`) e per ogni azione esterna con esito incerto (`UNKNOWN`, `RECONCILING`). Calcolata alla lettura, mai
// salvata. Le costanti sono copie di quelle di `@iconweave/core` (`interrupted-work-rules.ts`), controllate da una
// prova in `packages/database`.
// ---------------------------------------------------------------------------------------------------------------

export const INTERRUPTED_WORK_KIND_VALUES = ['agent_report', 'model_comparison', 'backup', 'import', 'mail', 'calendar', 'ledger'] as const;
export type InterruptedWorkKindValue = (typeof INTERRUPTED_WORK_KIND_VALUES)[number];

export const INTERRUPTED_WORK_STATE_VALUES = ['open', 'resumed'] as const;
export type InterruptedWorkStateValue = (typeof INTERRUPTED_WORK_STATE_VALUES)[number];

export const INTERRUPTED_WORK_PICKER_VALUES = ['owner', 'schedule'] as const;
export type InterruptedWorkPickerValue = (typeof INTERRUPTED_WORK_PICKER_VALUES)[number];

export const INTERRUPTED_WORK_EFFECT_VALUES = ['none', 'model_cost', 'external_uncertain'] as const;
export type InterruptedWorkEffectValue = (typeof INTERRUPTED_WORK_EFFECT_VALUES)[number];

/** Codici della riga: i tre d'interruzione e, per le azioni esterne, lo stato del registro. */
export const INTERRUPTED_WORK_CODE_VALUES = ['WORKER_STOPPED', 'WORKER_LOST', 'LEASE_EXPIRED', 'UNKNOWN', 'RECONCILING'] as const;
export type InterruptedWorkCodeValue = (typeof INTERRUPTED_WORK_CODE_VALUES)[number];

/** Finestra della vista, in giorni (copia di `INTERRUPTED_WORK_WINDOW_DAYS`). */
export const INTERRUPTED_WORK_WINDOW_DAYS_VALUE = 30;

export const interruptedWorkListQuerySchema = z.strictObject({
  limit: listQueryShape.limit,
  offset: listQueryShape.offset,
  kind: z
    .enum(INTERRUPTED_WORK_KIND_VALUES, 'Tipo non valido: agent_report, model_comparison, backup, import, mail, calendar o ledger')
    .optional(),
  state: z.enum(INTERRUPTED_WORK_STATE_VALUES, 'Stato non valido: open o resumed').optional(),
});
export type InterruptedWorkListQuery = z.output<typeof interruptedWorkListQuerySchema>;

/**
 * Soggetto in parole, solo dai dati del sistema: compito e soggetto del rapporto, tipo del backup, fonte
 * dell'importazione, scopo della lettura, operazione dell'azione esterna. Mai testi liberi, nomi o indirizzi.
 */
export interface InterruptedWorkSubject {
  /** Compito del rapporto, tipo del backup, fonte o scopo; operazione per le azioni esterne. */
  key: string;
  /** Tipo del soggetto del rapporto (lead, trattativa…) e il suo identificativo, per i rimandi; null altrimenti. */
  subjectKind: 'lead' | 'mail_candidate' | 'opportunity' | 'initiative' | 'agent_task' | 'year' | null;
  subjectId: string | null;
}

export interface InterruptedWorkItem {
  kind: InterruptedWorkKindValue;
  /** Identificativo dell'esecuzione (o della riga del registro). */
  id: string;
  subject: InterruptedWorkSubject;
  /** Quando si è interrotta (fine dell'esecuzione) o, per un'azione esterna, quando è stata prenotata. */
  at: string;
  /** Inizio dell'esecuzione, se nota. */
  startedAt: string | null;
  code: InterruptedWorkCodeValue;
  pickedUpBy: InterruptedWorkPickerValue;
  possibleEffect: InterruptedWorkEffectValue;
  state: InterruptedWorkStateValue;
  /**
   * Esecuzione che l'ha ripresa: il rapporto nato da «Chiedi di nuovo», oppure la prima esecuzione successiva dello
   * stesso tipo e soggetto (backup, importazione, lettura, sincronizzazione, confronto). Null se non ripresa. Per le
   * azioni esterne sempre null: si chiudono con la riconciliazione.
   */
  resumedBy: { kind: InterruptedWorkKindValue; id: string; at: string } | null;
  /** Solo per i rapporti: «Chiedi di nuovo» è ammesso adesso (interrotto, non ripreso, nessun rapporto uguale in corso). */
  resumable: boolean;
  /** Solo per le azioni esterne: riga del registro da riconciliare. */
  ledgerId: string | null;
  /** Righe del registro rimaste incerte durante una sincronizzazione del calendario interrotta. */
  uncertainLedgerIds: string[];
  /** Interruzione non ripresa da oltre 24 ore. */
  stale: boolean;
}

export interface InterruptedWorkListResponse {
  items: InterruptedWorkItem[];
  total: number;
  limit: number;
  offset: number;
  windowDays: number;
}

export interface InterruptedWorkSummaryResponse {
  windowDays: number;
  /** Interruzioni nella finestra (azioni esterne incerte comprese). */
  total: number;
  open: number;
  resumed: number;
  /** Aperte da oltre 24 ore. */
  staleOpen: number;
  byKind: Record<InterruptedWorkKindValue, { open: number; resumed: number }>;
}

/** Corpo della ripresa: nessun dato (il rapporto è nell'indirizzo, l'autore nella sessione). */
export const agentReportResumeSchema = z
  .strictObject({})
  .optional()
  .transform((value) => value ?? {});
export type AgentReportResumeRequest = z.output<typeof agentReportResumeSchema>;

export interface AgentReportResumeResponse {
  /** Rapporto nuovo, in coda. */
  reportId: string;
  resumesReportId: string;
}
