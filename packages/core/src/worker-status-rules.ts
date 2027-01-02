import { WORKER_LOST_AFTER_MS, workerInstanceLost } from './interrupted-work-rules.js';

/**
 * Stato del worker (puntata 113; baseline sezioni 7, 23, 24 e 25). Regola pura sulle righe di `worker_instances` (una per
 * avvio: avvio, ultimo segno di vita ogni 15 secondi, arresto ordinato) e sull'ora; nessun valore salvato.
 *
 * - `running`: c'è un'istanza non chiusa con l'ultimo segno di vita entro `WORKER_LOST_AFTER_MS` (uguale alla soglia vale
 *   ancora in funzione, come nel worker, che dice persa un'istanza solo OLTRE la soglia); un orologio indietro rispetto
 *   all'ultimo segno di vita vale in funzione.
 * - `stopped`: l'ultima istanza (avvio più recente) si è chiusa in modo ordinato.
 * - `silent`: l'ultima istanza non è chiusa e non dà segni di vita da oltre la soglia. Computer addormentato o processo
 *   caduto non si distinguono dai dati: il testo non lo indovina.
 * - `never`: nessuna istanza.
 *
 * «Ultima istanza» è quella con l'avvio più recente, ma un'istanza in funzione vince su una chiusa o silenziosa (due
 * worker avviati insieme, o uno vecchio rimasto senza arresto). «Da quando»: per `running` l'avvio dell'istanza in
 * funzione, per `stopped` l'arresto, per `silent` l'ultimo segno di vita.
 *
 * La tabella è di sistema, senza azienda: un worker serve tutte le aziende. Punto aperto per il SaaS: se un giorno i
 * worker saranno per azienda, lo stato andrà calcolato sulle sole istanze dell'azienda.
 */

export const WORKER_STATES = ['running', 'stopped', 'silent', 'never'] as const;
export type WorkerState = (typeof WORKER_STATES)[number];

/** Finestra degli avvii contati («quante volte è ripartito»). */
export const WORKER_STARTS_WINDOW_HOURS = 24;

export interface WorkerInstanceFact {
  startedAt: Date;
  lastSeenAt: Date;
  stoppedAt: Date | null;
  codeVersion: string | null;
}

export type WorkerStatus =
  | { state: 'never'; since: null; lastSeenAt: null; codeVersion: null }
  | { state: 'running' | 'stopped' | 'silent'; since: Date; lastSeenAt: Date; codeVersion: string | null };

const latestFirst = (a: WorkerInstanceFact, b: WorkerInstanceFact): number => b.startedAt.getTime() - a.startedAt.getTime();

/** Stato del worker dalle istanze e dall'ora. */
export function workerStatus(instances: readonly WorkerInstanceFact[], now: Date, lostAfterMs = WORKER_LOST_AFTER_MS): WorkerStatus {
  const running = instances.filter((row) => row.stoppedAt === null && !workerInstanceLost(row, now, lostAfterMs)).sort(latestFirst)[0];
  if (running) return { state: 'running', since: running.startedAt, lastSeenAt: running.lastSeenAt, codeVersion: running.codeVersion };
  const last = [...instances].sort(latestFirst)[0];
  if (!last) return { state: 'never', since: null, lastSeenAt: null, codeVersion: null };
  if (last.stoppedAt !== null) return { state: 'stopped', since: last.stoppedAt, lastSeenAt: last.lastSeenAt, codeVersion: last.codeVersion };
  return { state: 'silent', since: last.lastSeenAt, lastSeenAt: last.lastSeenAt, codeVersion: last.codeVersion };
}

/** Avvii nelle ultime `hours` ore (avvio dopo il limite, confronto stretto; un avvio «nel futuro» conta). */
export function workerStartsSince(instances: readonly Pick<WorkerInstanceFact, 'startedAt'>[], now: Date, hours = WORKER_STARTS_WINDOW_HOURS): number {
  const limit = now.getTime() - hours * 3_600_000;
  return instances.filter((row) => row.startedAt.getTime() > limit).length;
}

/** Il worker non lavora: fascia, nota accanto ai pulsanti e riga in Home. */
export const workerNotRunning = (state: WorkerState): boolean => state !== 'running';
