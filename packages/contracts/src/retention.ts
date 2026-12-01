import { z } from 'zod';
import { idSchema, listQueryShape, optionalField } from './common.js';
import type { ListResponse } from './common.js';

// Conservazione dei dati (puntata 66; migrazione 0064). Due tabelle crescono senza limite e nessuna è una prova:
// `domain_events` (segnali per il browser) e `worker_instances` (avvii del worker). Gli eventi si potano solo dopo che il
// proprietario ha scelto i giorni da tenere; le istanze del worker con una regola tecnica fissa (chiuse, più vecchie di
// 90 giorni, non citate). Nessun'altra tabella si tocca. Le liste chiuse sono copie di quelle di core
// (`retention-rules.ts`), controllate da una prova dell'API.

/** Copia di `RETENTION_TABLES` di core: le SOLE tabelle che la pulizia può toccare. */
export const RETENTION_TABLE_VALUES = ['domain_events', 'worker_instances'] as const;
export type RetentionTableValue = (typeof RETENTION_TABLE_VALUES)[number];
/** Copia di `RETENTION_RUN_ORIGINS` di core. */
export const RETENTION_RUN_ORIGIN_VALUES = ['scheduled', 'manual'] as const;
export type RetentionRunOriginValue = (typeof RETENTION_RUN_ORIGIN_VALUES)[number];
/** Copia di `RETENTION_RUN_STATUSES` di core. */
export const RETENTION_RUN_STATUS_VALUES = ['queued', 'running', 'completed', 'failed'] as const;
export type RetentionRunStatusValue = (typeof RETENTION_RUN_STATUS_VALUES)[number];
/** Copia di `RETENTION_ERROR_CODES` di core. */
export const RETENTION_RUN_ERROR_VALUES = [
  'SETTINGS_MISSING',
  'CLEANUP_FAILED',
  'LEASE_EXPIRED',
  'QUEUE_EXPIRED',
  'WORKER_STOPPED',
  'WORKER_LOST',
] as const;
export type RetentionRunErrorValue = (typeof RETENTION_RUN_ERROR_VALUES)[number];

/** Limiti dei giorni (copia di `DOMAIN_EVENTS_RETENTION_DAYS_RANGE` di core, uguale al CHECK del database). */
export const RETENTION_DAYS_LIMITS = Object.freeze({ min: 1, max: 365, reason: 500 });
/** Valore proposto (copia di core): proposto, non approvato, mai applicato né salvato da solo. */
export const PROPOSED_RETENTION_DAYS_VALUE = 30;
/** Istanze del worker: regola tecnica fissa (copia di `WORKER_INSTANCE_RETENTION_DAYS` di core). */
export const WORKER_INSTANCE_RETENTION_DAYS_VALUE = 90;
/** Ora di Roma dopo la quale parte la pulizia del giorno (copia di core). */
export const RETENTION_DAILY_TIME_VALUE = '03:30';
/** Tetti di una pulizia (copie di core). */
export const RETENTION_BATCH_SIZE_VALUE = 5000;
export const RETENTION_MAX_ROWS_PER_RUN_VALUE = 200_000;

/** Codici d'errore dell'API della conservazione. */
export const RETENTION_API_ERROR_CODES = [
  // una pulizia dell'azienda è già in coda o in corso (corpo con `runId`)
  'RETENTION_RUN_PENDING',
  // l'azienda non ha ancora scelto i giorni da tenere: nessuna pulizia
  'RETENTION_SETTINGS_MISSING',
  // impostazioni cambiate da un'altra pagina: rileggerle (`field: 'expectedVersion'`)
  'RETENTION_SETTINGS_VERSION_CONFLICT',
  // valore ben formato ma non ammesso (`field`)
  'RETENTION_SETTINGS_INVALID',
] as const;
export type RetentionApiErrorCode = (typeof RETENTION_API_ERROR_CODES)[number];

/** Coda di una pulizia: NESSUN nuovo tentativo automatico (la pulizia del giorno dopo riparte da sé). */
export const RETENTION_RUN_QUEUE = 'retention-run';
export const RETENTION_RUN_QUEUE_OPTIONS = { retryLimit: 0, expireInSeconds: 3600 } as const;
/** Giro orario (al minuto 30, nel fuso di Roma): pulizie del giorno dopo le 03:30 e controllo delle rimaste a metà. */
export const RETENTION_TICK_QUEUE = 'retention-tick';
export const RETENTION_TICK_CRON = '30 * * * *';
export const RETENTION_TICK_QUEUE_OPTIONS = { policy: 'stately', retryLimit: 0, expireInSeconds: 600 } as const;

/** Lavoro della coda `retention-run`: solo la riga (la parte di sistema non ha un'azienda). */
export const retentionJobSchema = z.strictObject({ runId: idSchema });
export type RetentionJob = z.infer<typeof retentionJobSchema>;

const days = z
  .number('Giorni da tenere: un numero intero')
  .int('Giorni da tenere: un numero intero')
  .min(RETENTION_DAYS_LIMITS.min, `Giorni da tenere: almeno ${RETENTION_DAYS_LIMITS.min}`)
  .max(RETENTION_DAYS_LIMITS.max, `Giorni da tenere: al più ${RETENTION_DAYS_LIMITS.max}`);

/** Nuova versione delle impostazioni, con il compare-and-set sulla versione letta (0 se mai salvate). */
export const retentionSettingsUpdateSchema = z.strictObject({
  expectedVersion: z.number('Versione non valida').int('Versione non valida').min(0, 'Versione non valida'),
  domainEventsDays: days,
  reason: optionalField(z.string().max(RETENTION_DAYS_LIMITS.reason, `Al massimo ${RETENTION_DAYS_LIMITS.reason} caratteri`)),
});
export type RetentionSettingsUpdateRequest = z.output<typeof retentionSettingsUpdateSchema>;
export type RetentionSettingsUpdateInput = z.input<typeof retentionSettingsUpdateSchema>;

/** «Pulisci adesso»: corpo vuoto. */
export const retentionRunCreateSchema = z.strictObject({});

export const retentionRunsQuerySchema = z.strictObject({
  limit: listQueryShape.limit,
  offset: listQueryShape.offset,
  status: z.enum(RETENTION_RUN_STATUS_VALUES, 'Stato non valido: queued, running, completed o failed').optional(),
});
export type RetentionRunsQuery = z.output<typeof retentionRunsQuerySchema>;

export const retentionSettingsVersionsQuerySchema = z.strictObject({ limit: listQueryShape.limit, offset: listQueryShape.offset });
export type RetentionSettingsVersionsQuery = z.output<typeof retentionSettingsVersionsQuerySchema>;

/** Anteprima: quante righe toglierebbe oggi una scelta di giorni (non salva nulla). */
export const retentionPreviewQuerySchema = z.strictObject({
  days: z
    .string('Giorni da tenere: un numero intero')
    .regex(/^\d+$/, 'Giorni da tenere: un numero intero')
    .transform(Number)
    .pipe(days),
});
export type RetentionPreviewQuery = z.output<typeof retentionPreviewQuerySchema>;

// ---------------------------------------------------------------------------------------------------------------
// Risposte
// ---------------------------------------------------------------------------------------------------------------

export interface RetentionRunResponse {
  id: string;
  /** `organization` per gli eventi dell'azienda, `system` per le istanze del worker (una al giorno, senza azienda). */
  scope: 'organization' | 'system';
  origin: RetentionRunOriginValue;
  status: RetentionRunStatusValue;
  /** Giorno di Roma del turno, solo per le pulizie pianificate. */
  scheduledFor: string | null;
  queuedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
  /** Data limite usata: si tolgono le righe più vecchie. */
  cutoffAt: string | null;
  /** Versione delle impostazioni in uso alla richiesta (null per il sistema). */
  settingsVersion: number | null;
  domainEventsDeleted: number;
  workerInstancesDeleted: number;
  /** Finita con il tetto di righe raggiunto: ne restano altre per la notte dopo. */
  moreRemaining: boolean | null;
  errorCode: RetentionRunErrorValue | null;
}

export type RetentionRunListResponse = ListResponse<RetentionRunResponse>;

export interface RetentionSettingsResponse {
  /** 0 se mai impostate: nessuna pulizia degli eventi. */
  version: number;
  current: { id: string; domainEventsDays: number; reason: string | null; createdBy: string; createdAt: string } | null;
  /** Valore proposto, detto tale: mai applicato da solo. */
  proposed: { domainEventsDays: number };
  limits: { min: number; max: number };
}

export interface RetentionSettingsVersionResponse {
  id: string;
  version: number;
  domainEventsDays: number;
  reason: string | null;
  createdBy: string;
  createdAt: string;
}

export type RetentionSettingsVersionListResponse = ListResponse<RetentionSettingsVersionResponse>;

export interface RetentionPreviewResponse {
  days: number;
  /** Data limite di oggi con quei giorni (orologio del database). */
  cutoffAt: string;
  /** Eventi dell'azienda che la pulizia toglierebbe oggi. */
  wouldDelete: number;
  /** Eventi dell'azienda in tutto. */
  total: number;
}

export interface RetentionSummaryResponse {
  settings: RetentionSettingsResponse;
  domainEvents: {
    /** Eventi dell'azienda conservati. */
    count: number;
    oldestAt: string | null;
    /** Spazio occupato dall'intera tabella (tutte le aziende, indici compresi), in byte. */
    tableBytes: number;
    /** Con le impostazioni in uso, quanti eventi toglierebbe oggi la pulizia (null senza impostazioni). */
    wouldDeleteNow: number | null;
    cutoffAt: string | null;
  };
  workerInstances: {
    /** Avvii del worker registrati (di tutto il sistema). */
    count: number;
    /** Quanti si toglierebbero oggi con la regola tecnica. */
    deletableNow: number;
    retentionDays: number;
  };
  /** Ultima pulizia finita dell'azienda. */
  lastRun: RetentionRunResponse | null;
  /** Ultima pulizia finita, se non è riuscita. */
  lastFailed: RetentionRunResponse | null;
  /** Pulizia in coda o in corso dell'azienda. */
  active: RetentionRunResponse | null;
  /** Ultima pulizia finita delle istanze del worker. */
  lastSystemRun: RetentionRunResponse | null;
  /** Prossima pulizia pianificata (null senza impostazioni). */
  nextRunAt: string | null;
  dailyTime: string;
  runAllowed: boolean;
  runBlockedBy: 'SETTINGS_MISSING' | 'RUN_PENDING' | null;
  now: string;
}
