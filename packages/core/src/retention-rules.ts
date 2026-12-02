import { addDays, romeDate } from './deadline-rules.js';
import { WORKER_LOST_AFTER_MS } from './interrupted-work-rules.js';
import { romeInstant, romeMinuteOfDay } from './notification-rules.js';

// Regole pure della conservazione dei dati (puntata 66; baseline v3.2 sezioni 23 e 25). Due tabelle crescono senza
// limite e nessuna delle due è una prova: `domain_events` (segnali «è cambiato qualcosa» per il browser) e
// `worker_instances` (avvii del worker, servono solo a capire se un lavoro è stato interrotto). Si potano con regole
// strette, imposte anche dal database (migrazione 0064):
//
// - eventi di dominio: solo dopo che il proprietario ha scelto i giorni da tenere (una versione delle impostazioni). Senza
//   versione nulla si cancella. Il valore proposto (30 giorni) è detto tale e non si applica mai da solo;
// - istanze del worker: regola tecnica fissa, senza dati d'azienda. Si toglie un'istanza chiusa (arresto registrato o
//   battito più vecchio della soglia del worker perso), più vecchia di 90 giorni e non citata da nessuna esecuzione;
// - nessun'altra tabella: `RETENTION_TABLES` è l'elenco chiuso di ciò che la pulizia può toccare (una prova legge i
//   sorgenti della pulizia e fallisce se ne compare un'altra).
//
// Nessun framework, database, rete né modello; l'orologio arriva da fuori.

/** Le SOLE tabelle che la pulizia può toccare. Ogni altra tabella resta com'è. */
export const RETENTION_TABLES = ['domain_events', 'worker_instances'] as const;
export type RetentionTable = (typeof RETENTION_TABLES)[number];

/** Valore proposto dei giorni di conservazione degli eventi: proposto, non approvato, mai applicato né salvato da solo. */
export const PROPOSED_DOMAIN_EVENTS_RETENTION_DAYS = 30;
/** Limiti dei giorni (uguali al CHECK del database). */
export const DOMAIN_EVENTS_RETENTION_DAYS_RANGE = Object.freeze({ min: 1, max: 365 });
/** Istanze del worker: regola tecnica fissa (nessun dato d'azienda), uguale all'intervallo scritto nel trigger. */
export const WORKER_INSTANCE_RETENTION_DAYS = 90;

/** Righe tolte per lotto: ogni lotto è una transazione breve sotto il lock consultivo dell'azienda. */
export const RETENTION_BATCH_SIZE = 5000;
/** Righe tolte al più per esecuzione: il resto la notte dopo (detto nella riga con `more_remaining`). */
export const RETENTION_MAX_ROWS_PER_RUN = 200_000;
/** Lease di un'esecuzione presa in carico, rinnovato a ogni lotto; scaduto ⇒ `LEASE_EXPIRED`. */
export const RETENTION_LEASE_SECONDS = 300;
/** In coda da oltre questo tempo senza essere presa ⇒ `QUEUE_EXPIRED` (libera il posto). */
export const RETENTION_QUEUE_EXPIRY_MINUTES = 60;
/** La pulizia pianificata parte una volta al giorno dopo quest'ora di Roma (`HH:MM`). */
export const RETENTION_DAILY_TIME = '03:30';
/** Stessa ora in minuti dalla mezzanotte di Roma. */
export const RETENTION_DAILY_MINUTE = 3 * 60 + 30;

/** Origini: pianificata (una al giorno) o chiesta dal proprietario («Pulisci adesso»). */
export const RETENTION_RUN_ORIGINS = ['scheduled', 'manual'] as const;
export type RetentionRunOrigin = (typeof RETENTION_RUN_ORIGINS)[number];
/** Stati: `queued → running → completed|failed`, `queued → failed` (scaduta in coda o senza impostazioni). */
export const RETENTION_RUN_STATUSES = ['queued', 'running', 'completed', 'failed'] as const;
export type RetentionRunStatus = (typeof RETENTION_RUN_STATUSES)[number];

/** Transizioni ammesse (le stesse del trigger del database). */
export const RETENTION_RUN_TRANSITIONS: Readonly<Record<RetentionRunStatus, readonly RetentionRunStatus[]>> = Object.freeze({
  queued: ['running', 'failed'],
  running: ['completed', 'failed'],
  completed: [],
  failed: [],
});

/**
 * Codici d'errore chiusi di una pulizia non riuscita:
 * - `SETTINGS_MISSING`: l'azienda non ha (più) una versione delle impostazioni: nulla si cancella;
 * - `CLEANUP_FAILED`: un lotto non è riuscito (il database l'ha rifiutato o la connessione è caduta): le righe tolte
 *   prima restano tolte e contate, il resto la volta dopo;
 * - `LEASE_EXPIRED`, `QUEUE_EXPIRED`: il lavoro non è arrivato in fondo, o non è mai stato preso;
 * - `WORKER_STOPPED`, `WORKER_LOST`: il worker si è fermato in ordine, o ha smesso di dare segni di vita (puntata 65).
 * Mai un secondo tentativo automatico: la pulizia del giorno dopo riparte da sé.
 */
export const RETENTION_ERROR_CODES = [
  'SETTINGS_MISSING',
  'CLEANUP_FAILED',
  'LEASE_EXPIRED',
  'QUEUE_EXPIRED',
  'WORKER_STOPPED',
  'WORKER_LOST',
] as const;
export type RetentionErrorCode = (typeof RETENTION_ERROR_CODES)[number];

/** Lock consultivo della pulizia: per azienda, o `system` per le istanze del worker. */
export const retentionLockKey = (organizationId: string | null): string =>
  `iconweave:retention:${organizationId === null ? 'system' : organizationId}`;

// ---------------------------------------------------------------------------------------------------------------
// Impostazioni
// ---------------------------------------------------------------------------------------------------------------

export interface RetentionSettings {
  domainEventsDays: number;
}

export type RetentionSettingsIssue = { ok: false; field: 'domainEventsDays'; message: string };

/** Controllo delle impostazioni (lo stesso vincolo è nel database). */
export function checkRetentionSettings(settings: RetentionSettings): { ok: true } | RetentionSettingsIssue {
  const { min, max } = DOMAIN_EVENTS_RETENTION_DAYS_RANGE;
  if (!Number.isInteger(settings.domainEventsDays) || settings.domainEventsDays < min || settings.domainEventsDays > max) {
    return { ok: false, field: 'domainEventsDays', message: `Giorni da tenere: un numero intero da ${min} a ${max}.` };
  }
  return { ok: true };
}

/** Data limite: si tolgono gli eventi più vecchi di questo istante (confronto stretto, come nel database). */
export function domainEventsCutoff(now: Date, days: number): Date {
  return new Date(now.getTime() - days * 86_400_000);
}

/** Data limite delle istanze del worker (regola tecnica fissa). */
export function workerInstancesCutoff(now: Date): Date {
  return new Date(now.getTime() - WORKER_INSTANCE_RETENTION_DAYS * 86_400_000);
}

// ---------------------------------------------------------------------------------------------------------------
// Istanze del worker
// ---------------------------------------------------------------------------------------------------------------

export interface WorkerInstanceFacts {
  stoppedAt: Date | null;
  lastSeenAt: Date;
  /** Citata da almeno un'esecuzione (rapporti, confronti, backup, importazioni, posta, calendario, pulizie). */
  referenced: boolean;
}

/**
 * Un'istanza si può togliere? Chiusa (arresto registrato, oppure battito più vecchio della soglia del worker perso), con
 * l'ultimo segno di vita più vecchio di `WORKER_INSTANCE_RETENTION_DAYS` (confronto stretto) e non citata. La stessa
 * regola la ricontrolla il trigger del database.
 */
export function workerInstanceDeletable(instance: WorkerInstanceFacts, now: Date): boolean {
  if (instance.referenced) return false;
  const closed = instance.stoppedAt !== null || now.getTime() - instance.lastSeenAt.getTime() > WORKER_LOST_AFTER_MS;
  const lastSign = Math.max(instance.lastSeenAt.getTime(), instance.stoppedAt?.getTime() ?? 0);
  return closed && lastSign < workerInstancesCutoff(now).getTime();
}

// ---------------------------------------------------------------------------------------------------------------
// Pianificazione
// ---------------------------------------------------------------------------------------------------------------

/**
 * Giorno di Roma della pulizia pianificata dovuta adesso, oppure null: dalle 03:30 di Roma alla mezzanotte. Una sola al
 * giorno la garantisce il database (indice unico sul giorno); nessun recupero dei giorni persi.
 */
export function retentionDueDate(now: Date): string | null {
  return romeMinuteOfDay(now) >= RETENTION_DAILY_MINUTE ? romeDate(now) : null;
}

/**
 * Prossima pulizia pianificata. Se oggi non c'è stata ed è già dopo le 03:30, al prossimo giro del worker (`nextTickAt`);
 * altrimenti alle 03:30 di Roma di oggi o di domani.
 */
export function nextRetentionAt(now: Date, input: { ranToday: boolean; nextTickAt: Date }): Date {
  const today = romeDate(now);
  if (romeMinuteOfDay(now) < RETENTION_DAILY_MINUTE) return romeInstant(today, RETENTION_DAILY_MINUTE);
  if (!input.ranToday) return input.nextTickAt;
  return romeInstant(addDays(today, 1), RETENTION_DAILY_MINUTE);
}

/** Prossimo giro orario del worker (al minuto `minute` di ogni ora), strettamente dopo adesso. */
export function nextHourlyTick(now: Date, minute: number): Date {
  const next = new Date(now.getTime());
  next.setUTCSeconds(0, 0);
  next.setUTCMinutes(minute);
  if (next.getTime() <= now.getTime()) next.setUTCHours(next.getUTCHours() + 1);
  return next;
}

// ---------------------------------------------------------------------------------------------------------------
// Flusso degli eventi
// ---------------------------------------------------------------------------------------------------------------

/**
 * Il flusso deve mandare `reset` a chi riprende da `lastEventId`? Sì se la pulizia ha tolto almeno un evento
 * dell'azienda con identificativo maggiore: quell'evento il browser non l'ha visto e non c'è più. `maxDeletedId` è
 * l'identificativo più alto mai tolto per l'azienda (null se nessuno). Gli identificativi sono globali e crescenti, quindi
 * il minimo conservato non basta: tra due eventi dell'azienda ci sono quelli delle altre.
 */
export function retentionResetNeeded(lastEventId: number, maxDeletedId: number | null): boolean {
  return maxDeletedId !== null && lastEventId < maxDeletedId;
}
