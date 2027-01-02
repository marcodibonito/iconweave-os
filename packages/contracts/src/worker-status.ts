import { z } from 'zod';

// Stato del worker (puntata 113): `GET /api/v1/worker/status`. Lo calcola la regola pura `workerStatus` di core dalle righe
// di `worker_instances` (tabella di sistema, senza azienda); i lavori che aspettano il worker sono solo conteggi
// dell'azienda della sessione, dalle nostre tabelle (mai quelle interne di pg-boss). Nessun identificativo
// dell'istanza né impronta dell'host.

/** Stati del worker: copia di `WORKER_STATES` di core, controllata da una prova. */
export const WORKER_STATE_VALUES = ['running', 'stopped', 'silent', 'never'] as const;
export type WorkerStateValue = (typeof WORKER_STATE_VALUES)[number];

const instant = z.iso.datetime();
const count = z.int().nonnegative();

/** Esecuzioni in coda (non ancora prese) e in corso (prese da un worker che potrebbe non esserci più). */
export const workerWaitingRunsSchema = z.strictObject({ queued: count, running: count });
export type WorkerWaitingRuns = z.infer<typeof workerWaitingRunsSchema>;

export const workerWaitingSchema = z.strictObject({
  /** Importazioni da Fatture in Cloud. */
  imports: workerWaitingRunsSchema,
  /** Letture della posta (lead e F24). */
  mail: workerWaitingRunsSchema,
  /** Sincronizzazioni del calendario. */
  calendar: workerWaitingRunsSchema,
  /** Rapporti degli agenti (compresi aggiornamenti dei compiti). */
  reports: workerWaitingRunsSchema,
  /** Copie e prove di ripristino chieste dall'azienda: la copia riguarda l'intero database, non la sola azienda. */
  backups: workerWaitingRunsSchema,
  /** Pulizie della conservazione dell'azienda (quella di sistema, senza azienda, non si conta). */
  retention: workerWaitingRunsSchema,
  /** Consensi approvati, non scaduti e non ancora partiti (nessuna riga nel registro delle azioni). */
  approvedNotStarted: count,
});
export type WorkerWaiting = z.infer<typeof workerWaitingSchema>;

export const workerStatusResponseSchema = z.strictObject({
  state: z.enum(WORKER_STATE_VALUES),
  /** `running`: avvio dell'istanza in funzione; `stopped`: arresto ordinato; `silent`: ultimo segno di vita; `never`: null. */
  since: instant.nullable(),
  lastSeenAt: instant.nullable(),
  /** Ultima migrazione conosciuta dal codice dell'istanza. */
  codeVersion: z.string().nullable(),
  /** Soglia oltre la quale un'istanza senza segni di vita è silenziosa (`WORKER_LOST_AFTER_MS`). */
  lostAfterSeconds: z.int().positive(),
  /** Avvii nelle ultime 24 ore. */
  startsLast24h: count,
  waiting: workerWaitingSchema,
  /** Ora dell'API usata per il calcolo. */
  checkedAt: instant,
});
export type WorkerStatusResponse = z.infer<typeof workerStatusResponseSchema>;

/** Totale dei lavori che aspettano il worker (in coda, in corso e consensi approvati non partiti). */
export function workerWaitingTotal(waiting: WorkerWaiting): number {
  const runs = [waiting.imports, waiting.mail, waiting.calendar, waiting.reports, waiting.backups, waiting.retention];
  return runs.reduce((sum, row) => sum + row.queued + row.running, 0) + waiting.approvedNotStarted;
}
