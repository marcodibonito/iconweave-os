import { createHash } from 'node:crypto';
import { addDays, romeDate } from './deadline-rules.js';
import { parseClockTime } from './notification-rules.js';
import { nextScheduledRun, turnStart, type ReportSchedule } from './report-schedule-rules.js';

// Regole pure dei backup cifrati e della prova di ripristino (baseline v3.2 sezione 23 «Disponibilità e ripristino»,
// sezione 27 prova T12, sezione 28 gate G5). Nessun framework, database, rete né modello; l'orologio arriva da fuori.
//
// - Formato del file: testata `IWBK`, versione, impronta della chiave (mai la chiave), vettore d'inizializzazione; poi il
//   dump cifrato con AES-256-GCM e in coda l'etichetta d'autenticazione. La testata intera è anche dato autenticato
//   (AAD): cambiarne un byte fa fallire la decifratura.
// - Nome del file: `iconweave-<AAAAMMGG>-<HHMMSS>-<id breve>.iwbk` in UTC. La rotazione tocca SOLO i file con questo nome:
//   mai altri file della cartella, mai le righe del registro.
// - Obiettivi proposti, non approvati: RPO 24 ore (copia riuscita al più vecchia di un giorno), RTO 8 ore (durata della
//   prova di ripristino). Valori proposti delle impostazioni (03:00, 14 copie, prova ogni 7 giorni): mai applicati da soli.
// - La copia riguarda l'INTERO database, non una sola azienda: per ora il prodotto serve una sola azienda; in un SaaS a
//   più aziende la copia e il suo registro andranno ripensati (punto aperto).

/** Testata magica del file (4 byte ASCII). */
export const BACKUP_FILE_MAGIC = 'IWBK';
/** Versione del formato del file. */
export const BACKUP_FILE_VERSION = 1;
/** Byte della chiave (AES-256). */
export const BACKUP_KEY_BYTES = 32;
/** Byte del vettore d'inizializzazione (GCM). */
export const BACKUP_IV_BYTES = 12;
/** Byte dell'etichetta d'autenticazione GCM, in coda al file. */
export const BACKUP_TAG_BYTES = 16;
/** Byte dell'impronta della chiave nella testata (i primi 8 di SHA-256 della chiave). */
export const BACKUP_FINGERPRINT_BYTES = 8;
/** Lunghezza della testata: magia (4) + versione (1) + impronta (8) + IV (12). */
export const BACKUP_HEADER_BYTES = 4 + 1 + BACKUP_FINGERPRINT_BYTES + BACKUP_IV_BYTES;
/** Estensione dei file di copia. */
export const BACKUP_FILE_EXTENSION = '.iwbk';
/** Nome di un file di copia: solo questi file la rotazione può togliere. */
export const BACKUP_FILE_NAME_PATTERN = /^iconweave-(\d{8})-(\d{6})-([0-9a-f]{8})\.iwbk$/;
/** Impronta della chiave: 16 cifre esadecimali minuscole. */
export const BACKUP_KEY_FINGERPRINT_PATTERN = /^[0-9a-f]{16}$/;
/** Impronta del file: SHA-256 esadecimale minuscolo. */
export const BACKUP_SHA256_PATTERN = /^[0-9a-f]{64}$/;

/** Obiettivo di punto di ripristino proposto (sezione 23): la copia riuscita più recente ha al più 24 ore. */
export const BACKUP_RPO_HOURS = 24;
/** Obiettivo di tempo di ripristino proposto (sezione 23): la prova di ripristino dura al più 8 ore. */
export const BACKUP_RTO_HOURS = 8;
/** Una prova di ripristino conta per il gate G5 se è riuscita, con tutti i controlli, entro questi giorni. */
export const GATE_RESTORE_RECENT_DAYS = 30;

/** Valori proposti delle impostazioni: mai applicati da soli (senza una versione la pianificazione è spenta). */
export const BACKUP_PROPOSED_SETTINGS = Object.freeze({ dailyTime: '03:00', keepCount: 14, restoreTestEveryDays: 7 });
/** Limiti delle impostazioni (uguali ai CHECK del database). */
export const BACKUP_KEEP_COUNT_RANGE = Object.freeze({ min: 1, max: 90 });
export const BACKUP_RESTORE_EVERY_RANGE = Object.freeze({ min: 1, max: 90 });

/** Lease di un'esecuzione presa in carico: il worker lo rinnova finché lavora; scaduto ⇒ `LEASE_EXPIRED`. */
export const BACKUP_LEASE_SECONDS = 600;
/** Ogni quanto il worker rinnova il lease durante il lavoro. */
export const BACKUP_LEASE_RENEW_SECONDS = 60;
/** Un'esecuzione in coda da oltre questo tempo senza essere presa ⇒ `QUEUE_EXPIRED` (libera il posto). */
export const BACKUP_QUEUE_EXPIRY_MINUTES = 60;

/** Tipi di esecuzione. */
export const BACKUP_RUN_KINDS = ['backup', 'restore_test'] as const;
export type BackupRunKind = (typeof BACKUP_RUN_KINDS)[number];
/** Origini: chiesta dal proprietario o dalla pianificazione. */
export const BACKUP_RUN_ORIGINS = ['manual', 'scheduled'] as const;
export type BackupRunOrigin = (typeof BACKUP_RUN_ORIGINS)[number];
/** Stati: `queued → running → completed|failed`, `queued → failed` (scaduta in coda). */
export const BACKUP_RUN_STATUSES = ['queued', 'running', 'completed', 'failed'] as const;
export type BackupRunStatus = (typeof BACKUP_RUN_STATUSES)[number];

/** Transizioni ammesse (le stesse del trigger del database). */
export const BACKUP_RUN_TRANSITIONS: Readonly<Record<BackupRunStatus, readonly BackupRunStatus[]>> = Object.freeze({
  queued: ['running', 'failed'],
  running: ['completed', 'failed'],
  completed: [],
  failed: [],
});

/**
 * Codici d'errore chiusi di un'esecuzione non riuscita:
 * - `KEY_MISSING`, `DIR_MISSING`, `COMMAND_MISSING`: configurazione del worker assente o non valida (nessuna copia);
 * - `DUMP_FAILED`, `ENCRYPTION_FAILED`: la copia non si è fatta o non si è scritta;
 * - `FILE_MISSING`, `FILE_TAMPERED`, `KEY_MISMATCH`: la copia da provare manca, è alterata o è di un'altra chiave;
 * - `RESTORE_FAILED`, `CHECK_FAILED`: il ripristino non è riuscito o un controllo non torna;
 * - `LEASE_EXPIRED`, `QUEUE_EXPIRED`: il lavoro non è arrivato in fondo (worker fermo o interrotto);
 * - `WORKER_STOPPED`, `WORKER_LOST`: chiusa dal worker al suo arresto ordinato, o perché l'istanza che la eseguiva ha
 *   smesso di dare segni di vita (puntata 65). Mai un secondo tentativo automatico.
 * - `SYSTEM_SLEPT`: la copia o la prova non è riuscita mentre il computer dormiva (puntata 107: `DUMP_FAILED` o
 *   `RESTORE_FAILED` con un sonno durante l'esecuzione). Non chiude il turno: la copia resta dovuta, non avvisa.
 */
export const BACKUP_ERROR_CODES = [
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
export type BackupErrorCode = (typeof BACKUP_ERROR_CODES)[number];

/**
 * Errori di una copia o di una prova che possono venire dal sonno del computer (un comando o un collegamento al database
 * interrotto): con un sonno durante l'esecuzione diventano `SYSTEM_SLEPT`. Gli altri (configurazione, file, chiave,
 * controlli) restano quello che sono.
 */
export const BACKUP_SLEEP_REPLACEABLE_CODES: readonly BackupErrorCode[] = Object.freeze(['DUMP_FAILED', 'RESTORE_FAILED']);

/** Codice con cui chiudere un'esecuzione non riuscita, sapendo se il computer ha dormito mentre girava. */
export const backupFailureCode = (code: BackupErrorCode, slept: boolean): BackupErrorCode =>
  slept && BACKUP_SLEEP_REPLACEABLE_CODES.includes(code) ? 'SYSTEM_SLEPT' : code;

/** Controlli della prova di ripristino, nell'ordine. */
export const BACKUP_RESTORE_CHECK_CODES = ['MIGRATIONS', 'TABLES', 'READ_LEDGER', 'READ_APPROVALS', 'READ_AUDIT', 'READ_DOMAIN_EVENTS', 'RTO'] as const;
export type BackupRestoreCheckCode = (typeof BACKUP_RESTORE_CHECK_CODES)[number];

/** Tabelle chiave lette nella prova (`select count(*)`), con il controllo corrispondente. */
export const BACKUP_KEY_TABLES: Readonly<Record<Exclude<BackupRestoreCheckCode, 'MIGRATIONS' | 'TABLES' | 'RTO'>, string>> = Object.freeze({
  READ_LEDGER: 'external_action_ledger',
  READ_APPROVALS: 'approvals',
  READ_AUDIT: 'audit_events',
  READ_DOMAIN_EVENTS: 'domain_events',
});

/** Un controllo della prova: esito e, dove ha senso, atteso e trovato (solo numeri). */
export interface BackupRestoreCheck {
  code: BackupRestoreCheckCode;
  ok: boolean;
  expected: number | null;
  found: number | null;
}

/** Problemi di configurazione del worker dichiarati all'avvio (mai i valori). */
export const BACKUP_CONFIG_ISSUES = [
  'KEY_MISSING',
  'KEY_INVALID',
  'DIR_MISSING',
  'DIR_NOT_ABSOLUTE',
  'DIR_INSIDE_PROJECT',
  'DUMP_COMMAND_MISSING',
  'RESTORE_COMMAND_MISSING',
  'COMMAND_INVALID',
] as const;
export type BackupConfigIssue = (typeof BACKUP_CONFIG_ISSUES)[number];

// ---------------------------------------------------------------------------------------------------------------
// Chiave e testata
// ---------------------------------------------------------------------------------------------------------------

/** Impronta della chiave: i primi 8 byte di SHA-256 della chiave, in esadecimale (16 cifre). Mai la chiave. */
export function backupKeyFingerprint(key: Uint8Array): string {
  if (key.length !== BACKUP_KEY_BYTES) throw new Error('Chiave del backup: servono 32 byte');
  return createHash('sha256').update(key).digest().subarray(0, BACKUP_FINGERPRINT_BYTES).toString('hex');
}

/**
 * Chiave dal testo del `.env` (base64 di 32 byte, anche base64url). Null se vuota o non valida: mai un'eccezione con il
 * valore dentro.
 */
export function parseBackupKey(value: string | undefined | null): Uint8Array | null {
  const text = (value ?? '').trim();
  if (text === '' || !/^[A-Za-z0-9+/_-]+={0,2}$/.test(text)) return null;
  const bytes = Buffer.from(text.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  return bytes.length === BACKUP_KEY_BYTES ? new Uint8Array(bytes) : null;
}

/** Testata del file: magia, versione, impronta della chiave (8 byte), IV (12 byte). */
export function encodeBackupHeader(input: { fingerprint: string; iv: Uint8Array }): Buffer {
  if (!BACKUP_KEY_FINGERPRINT_PATTERN.test(input.fingerprint)) throw new Error('Impronta della chiave non valida');
  if (input.iv.length !== BACKUP_IV_BYTES) throw new Error('Vettore d’inizializzazione: servono 12 byte');
  return Buffer.concat([Buffer.from(BACKUP_FILE_MAGIC, 'ascii'), Buffer.from([BACKUP_FILE_VERSION]), Buffer.from(input.fingerprint, 'hex'), Buffer.from(input.iv)]);
}

export type BackupHeaderResult =
  | { ok: true; version: number; fingerprint: string; iv: Buffer }
  | { ok: false; code: 'FILE_TAMPERED' };

/** Lettura della testata: magia o versione sbagliate, o file troppo corto ⇒ `FILE_TAMPERED`. */
export function decodeBackupHeader(bytes: Uint8Array): BackupHeaderResult {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (buffer.length < BACKUP_HEADER_BYTES) return { ok: false, code: 'FILE_TAMPERED' };
  if (buffer.subarray(0, 4).toString('ascii') !== BACKUP_FILE_MAGIC) return { ok: false, code: 'FILE_TAMPERED' };
  const version = buffer[4] as number;
  if (version !== BACKUP_FILE_VERSION) return { ok: false, code: 'FILE_TAMPERED' };
  return {
    ok: true,
    version,
    fingerprint: buffer.subarray(5, 5 + BACKUP_FINGERPRINT_BYTES).toString('hex'),
    iv: Buffer.from(buffer.subarray(5 + BACKUP_FINGERPRINT_BYTES, BACKUP_HEADER_BYTES)),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Nome del file e rotazione
// ---------------------------------------------------------------------------------------------------------------

const pad = (value: number, size = 2) => String(value).padStart(size, '0');

/** Nome del file della copia: istante in UTC e i primi 8 caratteri esadecimali dell'identificativo dell'esecuzione. */
export function backupFileName(at: Date, runId: string): string {
  const short = runId.replace(/-/g, '').toLowerCase().slice(0, 8);
  if (!/^[0-9a-f]{8}$/.test(short)) throw new Error('Identificativo dell’esecuzione non valido');
  const date = `${at.getUTCFullYear()}${pad(at.getUTCMonth() + 1)}${pad(at.getUTCDate())}`;
  const time = `${pad(at.getUTCHours())}${pad(at.getUTCMinutes())}${pad(at.getUTCSeconds())}`;
  return `iconweave-${date}-${time}-${short}${BACKUP_FILE_EXTENSION}`;
}

export const isBackupFileName = (name: string): boolean => BACKUP_FILE_NAME_PATTERN.test(name);

/**
 * File da togliere dalla cartella: tra i SOLI file con il nome delle copie, quelli oltre i `keep` più recenti (l'ordine
 * del nome è l'ordine del tempo). Gli altri file della cartella non si toccano mai. `protect` (per esempio la copia
 * appena scritta) non si toglie in nessun caso.
 */
export function backupFilesToRemove(fileNames: readonly string[], keep: number, protect: readonly string[] = []): string[] {
  if (!Number.isInteger(keep) || keep < BACKUP_KEEP_COUNT_RANGE.min) throw new Error('Numero di copie da tenere non valido');
  const copies = [...new Set(fileNames.filter(isBackupFileName))].sort().reverse();
  return copies.slice(keep).filter((name) => !protect.includes(name));
}

// ---------------------------------------------------------------------------------------------------------------
// Database della prova di ripristino
// ---------------------------------------------------------------------------------------------------------------

/** Nome del database usa e getta della prova: prefisso fisso e 16 cifre esadecimali casuali. */
export const RESTORE_DATABASE_PATTERN = /^iw_restore_[0-9a-f]{16}$/;

export function restoreDatabaseName(randomHex: string): string {
  const name = `iw_restore_${randomHex.toLowerCase()}`;
  if (!RESTORE_DATABASE_PATTERN.test(name)) throw new Error('Nome del database di prova non valido');
  return name;
}

/**
 * Il ripristino può andare su `target`? Solo un nome della prova (`iw_restore_…`) e MAI il database configurato
 * (`DATABASE_URL`), nemmeno con maiuscole diverse. Una sola regola per il worker e per le prove.
 */
export function restoreTargetAllowed(target: string, configuredDatabase: string): boolean {
  return RESTORE_DATABASE_PATTERN.test(target) && target.toLowerCase() !== configuredDatabase.toLowerCase();
}

// ---------------------------------------------------------------------------------------------------------------
// Impostazioni e pianificazione
// ---------------------------------------------------------------------------------------------------------------

export interface BackupSettings {
  enabled: boolean;
  /** Ora della copia giornaliera, `HH:MM` nel fuso Europe/Rome. */
  dailyTime: string;
  keepCount: number;
  restoreTestEveryDays: number;
}

export type BackupSettingsIssue = { ok: false; field: 'dailyTime' | 'keepCount' | 'restoreTestEveryDays'; message: string };

/** Controllo delle impostazioni (gli stessi vincoli sono nel database). */
export function checkBackupSettings(settings: BackupSettings): { ok: true } | BackupSettingsIssue {
  if (parseClockTime(settings.dailyTime) === null) return { ok: false, field: 'dailyTime', message: 'Ora non valida: usa HH:MM (00:00–23:59).' };
  const { min, max } = BACKUP_KEEP_COUNT_RANGE;
  if (!Number.isInteger(settings.keepCount) || settings.keepCount < min || settings.keepCount > max) {
    return { ok: false, field: 'keepCount', message: `Copie da tenere: un numero intero da ${min} a ${max}.` };
  }
  const every = BACKUP_RESTORE_EVERY_RANGE;
  if (!Number.isInteger(settings.restoreTestEveryDays) || settings.restoreTestEveryDays < every.min || settings.restoreTestEveryDays > every.max) {
    return { ok: false, field: 'restoreTestEveryDays', message: `Prova di ripristino: ogni quanti giorni, da ${every.min} a ${every.max}.` };
  }
  return { ok: true };
}

/** Pianificazione giornaliera della copia, nella forma delle regole dei rapporti (tutti i giorni della settimana). */
function dailySchedule(settings: Pick<BackupSettings, 'enabled' | 'dailyTime'>): ReportSchedule | null {
  const minute = parseClockTime(settings.dailyTime);
  if (minute === null) return null;
  return { enabled: settings.enabled, minute, weekdays: [1, 2, 3, 4, 5, 6, 7] };
}

/** Un turno della copia giornaliera: il giorno di Roma e l'istante della sua ora. */
export interface BackupTurn {
  date: string;
  startsAt: Date;
}

/** Turno di un giorno all'ora indicata, oppure null se l'ora non è valida. */
export function backupTurnOn(date: string, dailyTime: string): BackupTurn | null {
  const minute = parseClockTime(dailyTime);
  return minute === null ? null : { date, startsAt: turnStart(date, minute) };
}

/**
 * Ultimo turno iniziato: quello di oggi a Roma o, se l'ora di oggi non è ancora arrivata, quello di ieri. Null se la
 * pianificazione è spenta. I turni precedenti non contano più: dieci notti perse fanno una copia sola. La finestra di due
 * ore dei rapporti (`REPORT_SCHEDULE_WINDOW_MINUTES`) qui non vale: una copia in ritardo serve lo stesso.
 */
export function latestBackupTurn(now: Date, settings: Pick<BackupSettings, 'enabled' | 'dailyTime'>): BackupTurn | null {
  if (!settings.enabled) return null;
  const today = backupTurnOn(romeDate(now), settings.dailyTime);
  if (today === null) return null;
  return today.startsAt.getTime() <= now.getTime() ? today : backupTurnOn(addDays(today.date, -1), settings.dailyTime);
}

/**
 * Stato dell'ultimo turno:
 * - `done`: una copia riuscita (pianificata o a mano) è finita dall'inizio del turno in poi, oppure la copia pianificata di
 *   quel giorno è già riuscita prima (l'ora è stata spostata più avanti nello stesso giorno);
 * - `running`: una copia è in coda o in corso;
 * - `failed`: la copia pianificata del turno non è riuscita: nessun altro tentativo fino al turno dopo;
 * - `due`: nessuna delle tre: la copia parte al prossimo giro del worker, anche molte ore dopo.
 */
export const BACKUP_TURN_STATES = ['due', 'running', 'done', 'failed'] as const;
export type BackupTurnState = (typeof BACKUP_TURN_STATES)[number];

export interface BackupTurnFacts {
  /** Fine della copia riuscita più recente. */
  lastBackupAt: Date | null;
  /** Una copia (non una prova) è in coda o in corso. */
  backupActive: boolean;
  /** Stato della copia pianificata di quel giorno, se esiste. */
  scheduledStatus: BackupRunStatus | null;
}

/** Una copia riuscita è finita dall'inizio del turno in poi. */
export const backupCoversTurn = (turn: Pick<BackupTurn, 'startsAt'>, lastBackupAt: Date | null): boolean =>
  lastBackupAt !== null && lastBackupAt.getTime() >= turn.startsAt.getTime();

export function backupTurnState(turn: BackupTurn, facts: BackupTurnFacts): BackupTurnState {
  if (backupCoversTurn(turn, facts.lastBackupAt)) return 'done';
  if (facts.backupActive) return 'running';
  switch (facts.scheduledStatus) {
    case null:
      return 'due';
    case 'completed':
      return 'done';
    case 'failed':
      return 'failed';
    default:
      return 'running';
  }
}

/** Un'esecuzione pianificata partita oltre questi minuti dall'ora del suo turno si dice «recuperata». */
export const BACKUP_RECOVERED_AFTER_MINUTES = 120;

/** Turno recuperato da un'esecuzione pianificata, oppure null se è partita in orario (mai salvato: si calcola alla lettura). */
export function recoveredBackupTurn(run: { scheduledFor: string; dailyTime: string; startedAt: Date }): BackupTurn | null {
  const turn = backupTurnOn(run.scheduledFor, run.dailyTime);
  if (turn === null) return null;
  return run.startedAt.getTime() - turn.startsAt.getTime() > BACKUP_RECOVERED_AFTER_MINUTES * 60_000 ? turn : null;
}

/** Prossima copia pianificata (inizio del turno strettamente dopo adesso), oppure null se spenta. */
export function nextBackupAt(now: Date, settings: Pick<BackupSettings, 'enabled' | 'dailyTime'>): Date | null {
  const schedule = dailySchedule(settings);
  return schedule ? (nextScheduledRun(now, schedule)?.at ?? null) : null;
}

/**
 * Prova di ripristino automatica dovuta per il turno `turnDate` (null = nessun turno coperto da una copia riuscita)? Se
 * l'ultima prova riuscita è di almeno `everyDays` giorni di calendario prima del turno (a Roma), oppure non c'è mai stata.
 * Si conta dal giorno del turno, non da oggi: dopo mezzanotte il turno può essere quello di ieri.
 */
export function restoreTestDue(input: { turnDate: string | null; lastPassedAt: Date | null; everyDays: number }): boolean {
  if (input.turnDate === null) return false;
  if (input.lastPassedAt === null) return true;
  return addDays(romeDate(input.lastPassedAt), input.everyDays) <= input.turnDate;
}

/** L'ultima prova riuscita è «recente»: entro `days` giorni (in millisecondi esatti) da adesso. */
export function restoreTestRecent(lastPassedAt: Date | null, now: Date, days: number): boolean {
  return lastPassedAt !== null && now.getTime() - lastPassedAt.getTime() <= days * 86_400_000;
}

/** Ore intere (per difetto) trascorse da un istante; null se l'istante manca. */
export const hoursSince = (at: Date | null, now: Date): number | null => (at === null ? null : Math.floor((now.getTime() - at.getTime()) / 3_600_000));

/** La copia riuscita più recente rispetta l'RPO (al più `BACKUP_RPO_HOURS` ore, confronto esatto in millisecondi). */
export const withinRpo = (lastBackupAt: Date | null, now: Date): boolean =>
  lastBackupAt !== null && now.getTime() - lastBackupAt.getTime() <= BACKUP_RPO_HOURS * 3_600_000;

/** La durata della prova rispetta l'RTO (al più `BACKUP_RTO_HOURS` ore). */
export const withinRto = (durationMs: number): boolean => Number.isFinite(durationMs) && durationMs >= 0 && durationMs <= BACKUP_RTO_HOURS * 3_600_000;

/**
 * Esito dei controlli: riuscita solo se ci sono tutti, nell'ordine di `BACKUP_RESTORE_CHECK_CODES`, e sono tutti superati.
 */
export function restoreChecksPassed(checks: readonly BackupRestoreCheck[]): boolean {
  return checks.length === BACKUP_RESTORE_CHECK_CODES.length && checks.every((check, index) => check.code === BACKUP_RESTORE_CHECK_CODES[index] && check.ok);
}

// ---------------------------------------------------------------------------------------------------------------
// Copia vecchia: una sola regola per l'avviso Telegram e per il riepilogo
// ---------------------------------------------------------------------------------------------------------------

/**
 * Con la pianificazione spenta o mai impostata, la copia riuscita più recente è «vecchia» oltre questi giorni. Valore
 * proposto, non approvato.
 */
export const BACKUP_UNSCHEDULED_STALE_DAYS = 7;

/**
 * Tolleranza su un turno dovuto, in minuti di worker sveglio. Il giro dei backup passa ogni minuto: se dopo un'ora di
 * presenza continua la copia dovuta non è partita, non sta «per partire» e l'avviso non tace più.
 */
export const BACKUP_TURN_GRACE_MINUTES = 60;

export const BACKUP_STALE_CODES = ['BACKUP_STALE', 'BACKUP_STALE_UNSCHEDULED'] as const;
export type BackupStaleCode = (typeof BACKUP_STALE_CODES)[number];

export interface BackupStaleFacts {
  scheduleEnabled: boolean;
  /** Quando è stata salvata la versione in uso delle impostazioni; null se mai. */
  settingsSavedAt: Date | null;
  lastBackupAt: Date | null;
  backupActive: boolean;
  /** Ultimo turno e suo stato; null con la pianificazione spenta. */
  turn: { startsAt: Date; state: BackupTurnState } | null;
  /** Da quando il worker è sveglio senza interruzioni; null se adesso non è in funzione. */
  workerAwakeSince: Date | null;
}

/** Il turno è dovuto e la copia può ancora partire da sola: worker sveglio da meno della tolleranza. */
function turnAboutToStart(facts: BackupStaleFacts, now: Date): boolean {
  if (facts.turn?.state !== 'due' || facts.workerAwakeSince === null) return false;
  const from = Math.max(facts.turn.startsAt.getTime(), facts.workerAwakeSince.getTime(), facts.settingsSavedAt?.getTime() ?? 0);
  return now.getTime() - from < BACKUP_TURN_GRACE_MINUTES * 60_000;
}

/**
 * La copia riuscita più recente è vecchia?
 * - Mai mentre una copia è in coda o in corso, né (con la pianificazione accesa) mentre quella dovuta sta per partire.
 * - Accesa: oltre l'RPO. Una copia fatta dopo l'inizio dell'ultimo turno è in regola anche il giorno di 25 ore del cambio
 *   d'ora. Mai una copia ⇒ si conta da quando è stata salvata la versione in uso delle impostazioni.
 * - Spenta o mai impostata: oltre `BACKUP_UNSCHEDULED_STALE_DAYS` giorni; mai una copia ⇒ null (lo dice `NO_BACKUP`).
 */
export function backupStaleCode(facts: BackupStaleFacts, now: Date): BackupStaleCode | null {
  if (facts.backupActive) return null;
  if (!facts.scheduleEnabled) {
    if (facts.lastBackupAt === null) return null;
    return now.getTime() - facts.lastBackupAt.getTime() > BACKUP_UNSCHEDULED_STALE_DAYS * 86_400_000 ? 'BACKUP_STALE_UNSCHEDULED' : null;
  }
  const reference = facts.lastBackupAt ?? facts.settingsSavedAt;
  if (reference === null || withinRpo(reference, now)) return null;
  if (facts.turn && backupCoversTurn(facts.turn, facts.lastBackupAt)) return null;
  return turnAboutToStart(facts, now) ? null : 'BACKUP_STALE';
}

// ---------------------------------------------------------------------------------------------------------------
// Riepilogo
// ---------------------------------------------------------------------------------------------------------------

/**
 * Punti da guardare del riepilogo (insieme chiuso):
 * - `NOT_CONFIGURED`: il worker non ha chiave, cartella o comandi (o non ha mai dichiarato lo stato);
 * - `NO_BACKUP`: nessuna copia riuscita;
 * - `BACKUP_STALE`: con la pianificazione accesa, la copia riuscita più recente ha più di 24 ore (`backupStaleCode`);
 * - `BACKUP_STALE_UNSCHEDULED`: con la pianificazione spenta o mai impostata, ha più di `BACKUP_UNSCHEDULED_STALE_DAYS` giorni;
 * - `RESTORE_TEST_NOT_RECENT`: nessuna prova riuscita entro i giorni impostati (7 se non impostati);
 * - `LAST_RUN_FAILED`: l'ultima esecuzione finita non è riuscita.
 */
export const BACKUP_ATTENTION_CODES = ['NOT_CONFIGURED', 'NO_BACKUP', 'BACKUP_STALE', 'BACKUP_STALE_UNSCHEDULED', 'RESTORE_TEST_NOT_RECENT', 'LAST_RUN_FAILED'] as const;
export type BackupAttentionCode = (typeof BACKUP_ATTENTION_CODES)[number];

export interface BackupSummaryFacts extends BackupStaleFacts {
  configured: boolean;
  restoreTestEveryDays: number | null;
  lastRestorePassedAt: Date | null;
  lastFinishedFailed: boolean;
}

/** Punti da guardare, nell'ordine di `BACKUP_ATTENTION_CODES`. Pura. */
export function backupAttention(facts: BackupSummaryFacts, now: Date): BackupAttentionCode[] {
  const out: BackupAttentionCode[] = [];
  if (!facts.configured) out.push('NOT_CONFIGURED');
  const stale = backupStaleCode(facts, now);
  if (facts.lastBackupAt === null) out.push('NO_BACKUP');
  else if (stale !== null) out.push(stale);
  const days = facts.restoreTestEveryDays ?? BACKUP_PROPOSED_SETTINGS.restoreTestEveryDays;
  if (!restoreTestRecent(facts.lastRestorePassedAt, now, days)) out.push('RESTORE_TEST_NOT_RECENT');
  if (facts.lastFinishedFailed) out.push('LAST_RUN_FAILED');
  return out;
}
