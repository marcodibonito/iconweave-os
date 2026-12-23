import { z } from 'zod';
import { idSchema, listQueryShape, optionalField } from './common.js';
import type { ListResponse } from './common.js';

// Backup cifrati e prova di ripristino (baseline v3.2 sezione 23, prova T12, gate G5; migrazione 0062). Il worker copia
// l'INTERO database con `pg_dump`, cifra la copia con AES-256-GCM in una cartella fuori dal repository e prova davvero a
// ripristinarla su un database usa e getta, mai su quello in uso. La copia non è ancora esterna (D04): lo dice ogni
// riepilogo (`external: false`). L'API registra e mostra; la chiave, la cartella e i comandi li legge solo il worker.
// Le liste chiuse sono copie di quelle di core (`backup-rules.ts`), controllate da una prova dell'API.

/** Copia di `BACKUP_RUN_KINDS` di core. */
export const BACKUP_RUN_KIND_VALUES = ['backup', 'restore_test'] as const;
export type BackupRunKindValue = (typeof BACKUP_RUN_KIND_VALUES)[number];
/** Copia di `BACKUP_RUN_ORIGINS` di core. */
export const BACKUP_RUN_ORIGIN_VALUES = ['manual', 'scheduled'] as const;
export type BackupRunOriginValue = (typeof BACKUP_RUN_ORIGIN_VALUES)[number];
/** Copia di `BACKUP_RUN_STATUSES` di core. */
export const BACKUP_RUN_STATUS_VALUES = ['queued', 'running', 'completed', 'failed'] as const;
export type BackupRunStatusValue = (typeof BACKUP_RUN_STATUS_VALUES)[number];
/** Copia di `BACKUP_ERROR_CODES` di core. */
export const BACKUP_RUN_ERROR_VALUES = [
  'KEY_MISSING',
  'DIR_MISSING',
  'COMMAND_MISSING',
  'DUMP_FAILED',
  'ENCRYPTION_FAILED',
  'FILE_MISSING',
  'FILE_TAMPERED',
  'KEY_MISMATCH',
  'RESTORE_FAILED',
  'CHECK_FAILED',
  'LEASE_EXPIRED',
  'QUEUE_EXPIRED',
  'WORKER_STOPPED',
  'WORKER_LOST',
  'SYSTEM_SLEPT',
] as const;
export type BackupRunErrorValue = (typeof BACKUP_RUN_ERROR_VALUES)[number];
/** Copia di `BACKUP_RESTORE_CHECK_CODES` di core. */
export const BACKUP_RESTORE_CHECK_VALUES = ['MIGRATIONS', 'TABLES', 'READ_LEDGER', 'READ_APPROVALS', 'READ_AUDIT', 'READ_DOMAIN_EVENTS', 'RTO'] as const;
export type BackupRestoreCheckValue = (typeof BACKUP_RESTORE_CHECK_VALUES)[number];
/** Copia di `BACKUP_CONFIG_ISSUES` di core. */
export const BACKUP_CONFIG_ISSUE_VALUES = [
  'KEY_MISSING',
  'KEY_INVALID',
  'DIR_MISSING',
  'DIR_NOT_ABSOLUTE',
  'DIR_INSIDE_PROJECT',
  'DUMP_COMMAND_MISSING',
  'RESTORE_COMMAND_MISSING',
  'COMMAND_INVALID',
] as const;
export type BackupConfigIssueValue = (typeof BACKUP_CONFIG_ISSUE_VALUES)[number];
/** Copia di `BACKUP_ATTENTION_CODES` di core. */
export const BACKUP_ATTENTION_VALUES = ['NOT_CONFIGURED', 'NO_BACKUP', 'BACKUP_STALE', 'BACKUP_STALE_UNSCHEDULED', 'RESTORE_TEST_NOT_RECENT', 'LAST_RUN_FAILED'] as const;
export type BackupAttentionValue = (typeof BACKUP_ATTENTION_VALUES)[number];
/** Copia di `BACKUP_TURN_STATES` di core. */
export const BACKUP_TURN_STATE_VALUES = ['due', 'running', 'done', 'failed'] as const;
export type BackupTurnStateValue = (typeof BACKUP_TURN_STATE_VALUES)[number];

/** Codici d'errore dell'API dei backup. */
export const BACKUP_API_ERROR_CODES = [
  // un'esecuzione (copia o prova) è già in coda o in corso: una sola alla volta, per tutto il database (corpo con `runId`)
  'BACKUP_RUN_PENDING',
  // il worker non ha dichiarato chiave, cartella e comandi (corpo con `issues`)
  'BACKUP_NOT_CONFIGURED',
  // la copia da provare non è una copia riuscita, o il suo file è stato tolto dalla rotazione (`field: 'id'`)
  'BACKUP_NOT_RESTORABLE',
  // impostazioni cambiate da un'altra pagina: rileggerle (`field: 'expectedVersion'`)
  'BACKUP_SETTINGS_VERSION_CONFLICT',
  // valore ben formato ma non ammesso (`field`)
  'BACKUP_SETTINGS_INVALID',
] as const;
export type BackupApiErrorCode = (typeof BACKUP_API_ERROR_CODES)[number];

/** Coda della copia e della prova: NESSUN nuovo tentativo automatico, al più 8 ore (l'RTO proposto). */
export const BACKUP_RUN_QUEUE = 'backup-run';
export const BACKUP_RUN_QUEUE_OPTIONS = { retryLimit: 0, expireInSeconds: 8 * 3600 } as const;
/** Giro della pianificazione e del controllo delle esecuzioni rimaste a metà: ogni minuto, `stately`, mai ritentativi. */
export const BACKUP_SCHEDULE_QUEUE = 'backup-schedule-tick';
export const BACKUP_SCHEDULE_CRON = '* * * * *';
export const BACKUP_SCHEDULE_QUEUE_OPTIONS = { policy: 'stately', retryLimit: 0, expireInSeconds: 300 } as const;

/** Lavoro della coda `backup-run`. */
export const backupJobSchema = z.strictObject({ organizationId: idSchema, runId: idSchema });
export type BackupJob = z.infer<typeof backupJobSchema>;

/** Tetti (uguali ai CHECK del database e alle regole di core). */
export const BACKUP_SETTINGS_LIMITS = Object.freeze({ keepMin: 1, keepMax: 90, everyMin: 1, everyMax: 90, reason: 500 });
/** Valori proposti (copia di `BACKUP_PROPOSED_SETTINGS` di core): mai applicati da soli. */
export const BACKUP_PROPOSED_SETTINGS_VALUES = Object.freeze({ dailyTime: '03:00', keepCount: 14, restoreTestEveryDays: 7 });
/** Obiettivi proposti (copie di core). */
export const BACKUP_RPO_HOURS_VALUE = 24;
export const BACKUP_RTO_HOURS_VALUE = 8;
/** Copia di `BACKUP_UNSCHEDULED_STALE_DAYS` di core: valore proposto, non approvato. */
export const BACKUP_UNSCHEDULED_STALE_DAYS_VALUE = 7;

export const backupListQuerySchema = z.strictObject({
  limit: listQueryShape.limit,
  offset: listQueryShape.offset,
  kind: z.enum(BACKUP_RUN_KIND_VALUES, 'Tipo non valido: backup o restore_test').optional(),
  status: z.enum(BACKUP_RUN_STATUS_VALUES, 'Stato non valido: queued, running, completed o failed').optional(),
});
export type BackupListQuery = z.output<typeof backupListQuerySchema>;

/** «Copia adesso» e «Prova il ripristino»: corpo vuoto. */
export const backupCreateSchema = z.strictObject({});
export const backupRestoreTestSchema = z.strictObject({});

const integer = (label: string, min: number, max: number) =>
  z.number(`${label}: un numero intero`).int(`${label}: un numero intero`).min(min, `${label}: almeno ${min}`).max(max, `${label}: al più ${max}`);

/** Nuova versione delle impostazioni (sostituzione completa), con il compare-and-set sulla versione letta (0 se mai). */
export const backupSettingsUpdateSchema = z.strictObject({
  expectedVersion: z.number('Versione non valida').int('Versione non valida').min(0, 'Versione non valida'),
  enabled: z.boolean('Pianificazione: accesa o spenta'),
  dailyTime: z.string('Ora non valida').regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Ora non valida: usa HH:MM (00:00–23:59)'),
  keepCount: integer('Copie da tenere', BACKUP_SETTINGS_LIMITS.keepMin, BACKUP_SETTINGS_LIMITS.keepMax),
  restoreTestEveryDays: integer('Prova di ripristino ogni quanti giorni', BACKUP_SETTINGS_LIMITS.everyMin, BACKUP_SETTINGS_LIMITS.everyMax),
  reason: optionalField(z.string().max(BACKUP_SETTINGS_LIMITS.reason, `Al massimo ${BACKUP_SETTINGS_LIMITS.reason} caratteri`)),
});
export type BackupSettingsUpdateRequest = z.output<typeof backupSettingsUpdateSchema>;
export type BackupSettingsUpdateInput = z.input<typeof backupSettingsUpdateSchema>;

export const backupSettingsVersionsQuerySchema = z.strictObject({ limit: listQueryShape.limit, offset: listQueryShape.offset });
export type BackupSettingsVersionsQuery = z.output<typeof backupSettingsVersionsQuerySchema>;

// ---------------------------------------------------------------------------------------------------------------
// Risposte
// ---------------------------------------------------------------------------------------------------------------

/** Un controllo della prova di ripristino: solo numeri. */
export interface BackupRestoreCheckResponse {
  code: BackupRestoreCheckValue;
  ok: boolean;
  expected: number | null;
  found: number | null;
}

export interface BackupRunResponse {
  id: string;
  kind: BackupRunKindValue;
  origin: BackupRunOriginValue;
  status: BackupRunStatusValue;
  /** Giorno di Roma del turno, solo per le esecuzioni pianificate. */
  scheduledFor: string | null;
  /**
   * Esecuzione pianificata partita oltre due ore dopo l'ora del turno (computer che dormiva, worker spento): l'ora prevista,
   * dalla versione delle impostazioni di quella riga. Null se in orario o chiesta a mano. Calcolato alla lettura.
   */
  recoveredTurn: { dailyTime: string; startsAt: string } | null;
  queuedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  /** Durata dall'inizio alla fine, in millisecondi (null se non finita). */
  durationMs: number | null;
  errorCode: BackupRunErrorValue | null;
  /** Copia: nome del file nella cartella dei backup (mai il percorso). */
  fileName: string | null;
  sizeBytes: number | null;
  /** SHA-256 del file cifrato. */
  fileSha256: string | null;
  /** Impronta della chiave (i primi 8 byte di SHA-256), mai la chiave. */
  keyFingerprint: string | null;
  migrationsCount: number | null;
  tablesCount: number | null;
  /** File tolto dalla rotazione (copia oltre il numero da tenere). */
  fileRemovedAt: string | null;
  /** Prova: la copia provata. */
  sourceBackupId: string | null;
  checks: BackupRestoreCheckResponse[] | null;
  /** Prova riuscita con tutti i controlli superati. */
  passed: boolean | null;
}

export interface BackupRunDetailResponse extends BackupRunResponse {
  /** Per una prova: la copia provata (stessi campi). */
  sourceBackup: BackupRunResponse | null;
  /** Per una copia: le prove fatte su di lei, dalla più recente. */
  restoreTests: BackupRunResponse[];
  /** Si può chiedere adesso una prova di ripristino di questa copia (copia riuscita, file presente, nulla in corso). */
  restoreTestAllowed: boolean;
  restoreTestBlockedBy: 'NOT_A_BACKUP' | 'NOT_COMPLETED' | 'FILE_REMOVED' | 'RUN_PENDING' | 'NOT_CONFIGURED' | null;
}

export type BackupRunListResponse = ListResponse<BackupRunResponse>;

export interface BackupSettingsValues {
  enabled: boolean;
  dailyTime: string;
  keepCount: number;
  restoreTestEveryDays: number;
}

export interface BackupSettingsResponse {
  /** 0 se mai impostate: pianificazione spenta, nessun valore applicato. */
  version: number;
  current: (BackupSettingsValues & { id: string; reason: string | null; createdBy: string; createdAt: string }) | null;
  /** Valori proposti, detti tali: mai applicati da soli. */
  proposed: { dailyTime: string; keepCount: number; restoreTestEveryDays: number };
}

export interface BackupSettingsVersionResponse extends BackupSettingsValues {
  id: string;
  version: number;
  reason: string | null;
  createdBy: string;
  createdAt: string;
}

export type BackupSettingsVersionListResponse = ListResponse<BackupSettingsVersionResponse>;

/** Stato dichiarato dal worker all'avvio: solo «configurato sì o no» e i problemi, mai i valori. */
export interface BackupConnectionResponse {
  /** null se il worker non ha mai dichiarato lo stato (non ancora avviato con questa versione). */
  configured: boolean | null;
  issues: BackupConfigIssueValue[];
  keyFingerprint: string | null;
  declaredAt: string | null;
}

/**
 * Ultimo turno iniziato della copia giornaliera (oggi o ieri a Roma): `due` la copia parte appena il worker è sveglio,
 * `running` una copia è in coda o in corso, `done` c'è una copia riuscita dall'ora del turno in poi (anche a mano),
 * `failed` la copia pianificata non è riuscita e non si ritenta fino al turno dopo.
 */
export interface BackupTurnResponse {
  date: string;
  startsAt: string;
  state: BackupTurnStateValue;
  /** La copia a cui si riferisce lo stato; null se dovuta. */
  runId: string | null;
}

export interface BackupSummaryResponse {
  connection: BackupConnectionResponse;
  /** La copia non è ancora esterna (D04: VPS e secret manager da scegliere). */
  external: false;
  rpoHours: number;
  rtoHours: number;
  /** Copia riuscita più recente, con l'età in ore e il confronto con l'RPO. */
  lastBackup: (BackupRunResponse & { ageHours: number; withinRpo: boolean }) | null;
  /** Ultima prova di ripristino finita (riuscita o no). */
  lastRestoreTest: (BackupRunResponse & { withinRto: boolean | null }) | null;
  /** Ultima prova riuscita, con l'età in giorni. */
  lastRestorePassed: (BackupRunResponse & { ageDays: number }) | null;
  /** Ultima esecuzione finita, se non è riuscita. */
  lastFailed: BackupRunResponse | null;
  /** Esecuzione in coda o in corso (al più una). */
  active: BackupRunResponse | null;
  settings: BackupSettingsResponse;
  /** Prossima copia pianificata (null se la pianificazione è spenta). */
  nextBackupAt: string | null;
  /** Ultimo turno iniziato (null se la pianificazione è spenta o mai impostata). */
  lastTurn: BackupTurnResponse | null;
  attention: BackupAttentionValue[];
  /** «Copia adesso» possibile adesso, o il motivo. */
  backupAllowed: boolean;
  backupBlockedBy: 'NOT_CONFIGURED' | 'RUN_PENDING' | null;
  now: string;
}
