import {
  BACKUP_LEASE_SECONDS,
  BACKUP_QUEUE_EXPIRY_MINUTES,
  backupTurnState,
  latestBackupTurn,
  recoveredBackupTurn,
  restoreChecksPassed,
  WORKER_LOST_AFTER_MS,
  type BackupRunStatus,
  type BackupStaleFacts,
  type BackupTurn,
  type BackupTurnState,
  type BackupConfigIssue,
  type BackupErrorCode,
  type BackupRestoreCheck,
  type BackupRunKind,
} from '@iconweave/core';
import type { BackupRestoreCheckResponse, BackupRunResponse } from '@iconweave/contracts';
import { and, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { backupRuns, backupSettingsVersions, backupStatus } from './generated/schema.js';
import type { Database } from './index.js';

// Backup cifrati e prove di ripristino (migrazione 0062). Qui solo le righe: chi copia e chi ripristina è il worker
// (`apps/worker/src/backups/`), chi chiede e mostra è l'API. Mai percorsi, chiavi, comandi o messaggi d'errore: solo
// nomi di file, impronte, conteggi e codici chiusi. Le transizioni le impone il trigger `backup_runs_guard`; qui ogni
// passaggio è un compare-and-set sullo stato atteso, così un lavoro ripetuto di pg-boss non fa nulla due volte.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
/** La connessione o una transazione aperta. */
type Executor = Pick<Transaction, 'select' | 'insert' | 'update' | 'execute'>;

export type BackupRunRow = typeof backupRuns.$inferSelect;
export type BackupSettingsVersionRow = typeof backupSettingsVersions.$inferSelect;
export type BackupStatusRow = typeof backupStatus.$inferSelect;

/** Chiave del lock consultivo dei cambi delle impostazioni dei backup. */
export const backupSettingsLockKey = (organizationId: string) => `iconweave:backup-settings:${organizationId}`;

export async function lockBackupSettings(tx: Executor, organizationId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${backupSettingsLockKey(organizationId)}))`);
}

// ---------------------------------------------------------------------------------------------------------------
// Impostazioni
// ---------------------------------------------------------------------------------------------------------------

/** Ultima versione delle impostazioni, oppure undefined (mai salvate: pianificazione spenta). */
export async function latestBackupSettings(db: Executor, organizationId: string): Promise<BackupSettingsVersionRow | undefined> {
  const [row] = await db
    .select()
    .from(backupSettingsVersions)
    .where(eq(backupSettingsVersions.organizationId, organizationId))
    .orderBy(desc(backupSettingsVersions.version))
    .limit(1);
  return row;
}

export async function insertBackupSettingsVersion(
  db: Executor,
  input: {
    organizationId: string;
    userId: string;
    version: number;
    enabled: boolean;
    dailyTime: string;
    keepCount: number;
    restoreTestEveryDays: number;
    reason: string | null;
    now: Date;
  },
): Promise<BackupSettingsVersionRow> {
  const [row] = await db
    .insert(backupSettingsVersions)
    .values({
      organizationId: input.organizationId,
      version: input.version,
      enabled: input.enabled,
      dailyTime: input.dailyTime,
      keepCount: input.keepCount,
      restoreTestEveryDays: input.restoreTestEveryDays,
      reason: input.reason,
      createdBy: input.userId,
      createdAt: input.now.toISOString(),
    })
    .returning();
  if (!row) throw new Error('Versione delle impostazioni dei backup non scritta');
  return row;
}

export async function listBackupSettingsVersions(
  db: Executor,
  input: { organizationId: string; limit: number; offset: number },
): Promise<{ rows: BackupSettingsVersionRow[]; total: number }> {
  const rows = await db
    .select()
    .from(backupSettingsVersions)
    .where(eq(backupSettingsVersions.organizationId, input.organizationId))
    .orderBy(desc(backupSettingsVersions.version))
    .limit(input.limit)
    .offset(input.offset);
  const [total] = await db.execute<{ n: number }>(
    sql`select count(*)::int as n from backup_settings_versions where organization_id = ${input.organizationId}`,
  );
  return { rows, total: total?.n ?? 0 };
}

// ---------------------------------------------------------------------------------------------------------------
// Stato dichiarato dal worker
// ---------------------------------------------------------------------------------------------------------------

export async function readBackupStatus(db: Executor, organizationId: string): Promise<BackupStatusRow | undefined> {
  const [row] = await db.select().from(backupStatus).where(eq(backupStatus.organizationId, organizationId)).limit(1);
  return row;
}

/** Dichiarazione del worker all'avvio, per ogni azienda: scrive solo se cambia (configurato, problemi, impronta). */
export async function declareBackupStatus(
  db: Executor,
  input: { organizationId: string; issues: readonly BackupConfigIssue[]; keyFingerprint: string | null; now: Date },
): Promise<void> {
  const issues = [...input.issues];
  const configured = issues.length === 0;
  await db.execute(sql`
    insert into backup_status (organization_id, configured, issues, key_fingerprint, declared_at)
    values (${input.organizationId}, ${configured}, ${pgTextArray(issues)}::text[], ${input.keyFingerprint}, ${input.now.toISOString()})
    on conflict (organization_id) do update
      set configured = excluded.configured, issues = excluded.issues, key_fingerprint = excluded.key_fingerprint,
          declared_at = excluded.declared_at
      where backup_status.configured is distinct from excluded.configured
         or backup_status.issues is distinct from excluded.issues
         or backup_status.key_fingerprint is distinct from excluded.key_fingerprint`);
}

/** Letterale di un array di testo (i codici sono chiusi: lettere maiuscole e trattini bassi). */
function pgTextArray(values: readonly string[]): string {
  for (const value of values) if (!/^[A-Z_]+$/.test(value)) throw new Error('Codice non valido');
  return `{${values.join(',')}}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Esecuzioni
// ---------------------------------------------------------------------------------------------------------------

/** Esecuzione in coda o in corso (al più una, per tutto il database), di qualunque azienda. */
export async function findActiveBackupRun(db: Executor): Promise<BackupRunRow | undefined> {
  const [row] = await db.select().from(backupRuns).where(sql`${backupRuns.status} in ('queued', 'running')`).limit(1);
  return row;
}

export async function findBackupRun(db: Executor, organizationId: string, id: string): Promise<BackupRunRow | undefined> {
  const [row] = await db
    .select()
    .from(backupRuns)
    .where(and(eq(backupRuns.organizationId, organizationId), eq(backupRuns.id, id)))
    .limit(1);
  return row;
}

export interface NewBackupRun {
  organizationId: string;
  kind: BackupRunKind;
  origin: 'manual' | 'scheduled';
  requestedBy?: string | null;
  scheduledFor?: string | null;
  settingsVersionId?: string | null;
  sourceBackupId?: string | null;
  now: Date;
}

/**
 * Nuova esecuzione in coda. Se un'altra è già in coda o in corso (indice `backup_runs_active_uq`) o il turno pianificato
 * c'è già (`backup_runs_scheduled_uq`) risponde `conflict` senza far fallire la transazione (`on conflict do nothing`).
 */
export async function insertBackupRun(db: Executor, input: NewBackupRun): Promise<{ row: BackupRunRow } | { conflict: true }> {
  const rows = await db.execute<{ id: string }>(sql`
    insert into backup_runs (organization_id, kind, origin, requested_by, scheduled_for, settings_version_id, source_backup_id,
                             queued_at, created_at)
    values (${input.organizationId}, ${input.kind}, ${input.origin}, ${input.requestedBy ?? null}, ${input.scheduledFor ?? null},
            ${input.settingsVersionId ?? null}, ${input.sourceBackupId ?? null}, ${input.now.toISOString()}, ${input.now.toISOString()})
    on conflict do nothing
    returning id`);
  const id = rows[0]?.id;
  if (!id) return { conflict: true };
  const row = await findBackupRun(db, input.organizationId, id);
  if (!row) throw new Error('Esecuzione dei backup non scritta');
  return { row };
}

/** Presa in carico: `queued → running` con il lease, compare-and-set. Undefined se non era più in coda. */
export async function claimBackupRun(
  db: Executor,
  input: { organizationId: string; runId: string; now: Date; leaseSeconds?: number; workerInstanceId?: string | null },
): Promise<BackupRunRow | undefined> {
  const lease = new Date(input.now.getTime() + (input.leaseSeconds ?? BACKUP_LEASE_SECONDS) * 1000).toISOString();
  const [row] = await db
    .update(backupRuns)
    .set({ status: 'running', startedAt: input.now.toISOString(), leaseUntil: lease, workerInstanceId: input.workerInstanceId ?? null })
    .where(and(eq(backupRuns.organizationId, input.organizationId), eq(backupRuns.id, input.runId), eq(backupRuns.status, 'queued')))
    .returning();
  return row;
}

/** Rinnovo del lease mentre il lavoro è in corso. False se la riga non è più in corso (scaduta e chiusa). */
export async function renewBackupLease(
  db: Executor,
  input: { organizationId: string; runId: string; now: Date; leaseSeconds?: number },
): Promise<boolean> {
  const lease = new Date(input.now.getTime() + (input.leaseSeconds ?? BACKUP_LEASE_SECONDS) * 1000).toISOString();
  const rows = await db
    .update(backupRuns)
    .set({ leaseUntil: lease })
    .where(and(eq(backupRuns.organizationId, input.organizationId), eq(backupRuns.id, input.runId), eq(backupRuns.status, 'running')))
    .returning({ id: backupRuns.id });
  return rows.length === 1;
}

const runningRow = (input: { organizationId: string; runId: string }): SQL | undefined =>
  and(eq(backupRuns.organizationId, input.organizationId), eq(backupRuns.id, input.runId), eq(backupRuns.status, 'running'));

/** Copia riuscita. False se la riga non era più in corso (lease scaduto): il file resta e la rotazione lo toglierà. */
export async function completeBackup(
  db: Executor,
  input: {
    organizationId: string;
    runId: string;
    now: Date;
    fileName: string;
    sizeBytes: number;
    fileSha256: string;
    keyFingerprint: string;
    migrationsCount: number;
    tablesCount: number;
  },
): Promise<boolean> {
  const rows = await db
    .update(backupRuns)
    .set({
      status: 'completed',
      finishedAt: input.now.toISOString(),
      leaseUntil: null,
      fileName: input.fileName,
      sizeBytes: input.sizeBytes,
      fileSha256: input.fileSha256,
      keyFingerprint: input.keyFingerprint,
      migrationsCount: input.migrationsCount,
      tablesCount: input.tablesCount,
    })
    .where(runningRow(input))
    .returning({ id: backupRuns.id });
  return rows.length === 1;
}

/** Prova finita: riuscita se tutti i controlli sono superati, altrimenti `CHECK_FAILED` con i controlli. */
export async function finishRestoreTest(
  db: Executor,
  input: { organizationId: string; runId: string; now: Date; checks: readonly BackupRestoreCheck[] },
): Promise<boolean> {
  const passed = restoreChecksPassed(input.checks);
  const rows = await db
    .update(backupRuns)
    .set({
      status: passed ? 'completed' : 'failed',
      errorCode: passed ? null : 'CHECK_FAILED',
      finishedAt: input.now.toISOString(),
      leaseUntil: null,
      checks: input.checks.map((check) => ({ code: check.code, ok: check.ok, expected: check.expected, found: check.found })),
    })
    .where(runningRow(input))
    .returning({ id: backupRuns.id });
  return rows.length === 1;
}

/** Esecuzione non riuscita (da in coda o in corso) con il codice chiuso. False se era già finita. */
export async function failBackupRun(
  db: Executor,
  input: { organizationId: string; runId: string; now: Date; errorCode: BackupErrorCode; checks?: readonly BackupRestoreCheck[] },
): Promise<boolean> {
  const rows = await db
    .update(backupRuns)
    .set({
      status: 'failed',
      errorCode: input.errorCode,
      finishedAt: input.now.toISOString(),
      leaseUntil: null,
      ...(input.checks && input.checks.length > 0 ? { checks: input.checks.map((c) => ({ code: c.code, ok: c.ok, expected: c.expected, found: c.found })) } : {}),
    })
    .where(
      and(
        eq(backupRuns.organizationId, input.organizationId),
        eq(backupRuns.id, input.runId),
        sql`${backupRuns.status} in ('queued', 'running')`,
      ),
    )
    .returning({ id: backupRuns.id });
  return rows.length === 1;
}

/**
 * La propria istanza del worker, per `expireBackupRuns` (puntata 109). Solo il processo che ha preso un'esecuzione sa se
 * il computer ha dormito mentre girava: il lease scade anche perché, nel sonno, il rinnovo ogni minuto non è partito.
 */
export interface BackupExpiryOwnInstance {
  /** Istanza registrata dal worker che chiama. */
  id: string;
  /**
   * Il computer non è sveglio da abbastanza (`SYSTEM_AWAKE_MIN_MINUTES`): le esecuzioni della propria istanza non si
   * chiudono ancora, perché al risveglio il rinnovo del lease riparte da solo e la copia può finire.
   */
  hold: boolean;
  /** Un sonno visto dopo l'istante (`SleepWitness.sleptAfter` del worker). */
  sleptAfter: (instant: Date) => boolean;
  /** Durata del lease (predefinita `BACKUP_LEASE_SECONDS`): l'ultimo rinnovo è la scadenza meno questa. */
  leaseSeconds?: number;
}

export interface BackupExpiryResult {
  leaseExpired: number;
  queueExpired: number;
  /** Esecuzioni della propria istanza col lease scaduto per un sonno del computer, chiuse `SYSTEM_SLEPT` (puntata 109). */
  systemSlept: number;
}

/**
 * Chiude le esecuzioni rimaste a metà: in corso con il lease scaduto ⇒ `LEASE_EXPIRED`, in coda da oltre
 * `BACKUP_QUEUE_EXPIRY_MINUTES` ⇒ `QUEUE_EXPIRED`. Mai un secondo tentativo. Restituisce quante ne ha chiuse.
 *
 * Con `own` (puntata 109) le esecuzioni della propria istanza col lease scaduto aspettano finché il computer non è sveglio
 * da abbastanza (`hold`); poi, se un sonno visto cade dopo l'ultimo rinnovo del lease, si chiudono `SYSTEM_SLEPT` (il turno
 * pianificato si riprova lo stesso giorno, nessun avviso), altrimenti `LEASE_EXPIRED` come prima. Quelle di un'altra
 * istanza, o senza istanza, sempre come prima: dei sonni di un altro processo non si sa nulla.
 */
export async function expireBackupRuns(db: Executor, now: Date, own: BackupExpiryOwnInstance | null = null): Promise<BackupExpiryResult> {
  const at = now.toISOString();
  let systemSlept = 0;
  if (own && !own.hold) {
    const leaseMs = (own.leaseSeconds ?? BACKUP_LEASE_SECONDS) * 1000;
    const rows = await db.execute<{ id: string; lease_until: string | Date }>(sql`
      select id, lease_until from backup_runs
      where status = 'running' and lease_until < ${at}::timestamptz and worker_instance_id = ${own.id}::uuid`);
    const slept = [...rows]
      .filter((row) => own.sleptAfter(new Date(new Date(row.lease_until).getTime() - leaseMs)))
      .map((row) => row.id);
    if (slept.length > 0) {
      const closed = await db.execute<{ id: string }>(sql`
        update backup_runs set status = 'failed', error_code = 'SYSTEM_SLEPT', finished_at = ${at}, lease_until = null
        where status = 'running' and lease_until < ${at}::timestamptz and worker_instance_id = ${own.id}::uuid
          and id in (${sql.join(
            slept.map((id) => sql`${id}::uuid`),
            sql`, `,
          )})
        returning id`);
      systemSlept = closed.length;
    }
  }
  const lease = await db.execute<{ id: string }>(sql`
    update backup_runs set status = 'failed', error_code = 'LEASE_EXPIRED', finished_at = ${at}, lease_until = null
    where status = 'running' and lease_until < ${at}::timestamptz
      ${own?.hold ? sql`and worker_instance_id is distinct from ${own.id}::uuid` : sql``}
    returning id`);
  const queueLimit = new Date(now.getTime() - BACKUP_QUEUE_EXPIRY_MINUTES * 60_000).toISOString();
  const queue = await db.execute<{ id: string }>(sql`
    update backup_runs set status = 'failed', error_code = 'QUEUE_EXPIRED', finished_at = ${at}
    where status = 'queued' and queued_at < ${queueLimit}::timestamptz
    returning id`);
  return { leaseExpired: lease.length, queueExpired: queue.length, systemSlept };
}

/** Segna come tolti dalla rotazione i file indicati (copie riuscite il cui file non c'è più). */
export async function markBackupFilesRemoved(db: Executor, input: { fileNames: readonly string[]; now: Date }): Promise<number> {
  if (input.fileNames.length === 0) return 0;
  const rows = await db.execute<{ id: string }>(sql`
    update backup_runs set file_removed_at = ${input.now.toISOString()}
    where kind = 'backup' and status = 'completed' and file_removed_at is null
      and file_name in (${sql.join(input.fileNames.map((name) => sql`${name}`), sql`, `)})
    returning id`);
  return rows.length;
}

/** Nomi dei file delle copie riuscite ancora presenti, di tutto il database (la cartella è una sola). */
export async function listPresentBackupFiles(db: Executor): Promise<string[]> {
  const rows = await db.execute<{ file_name: string }>(sql`
    select file_name from backup_runs where kind = 'backup' and status = 'completed' and file_removed_at is null`);
  return rows.map((row) => row.file_name);
}

export async function listBackupRuns(
  db: Executor,
  input: { organizationId: string; kind?: BackupRunKind; status?: string; limit: number; offset: number },
): Promise<{ rows: BackupRunRow[]; total: number }> {
  const where = and(
    eq(backupRuns.organizationId, input.organizationId),
    input.kind ? eq(backupRuns.kind, input.kind) : undefined,
    input.status ? eq(backupRuns.status, input.status) : undefined,
  );
  const rows = await db.select().from(backupRuns).where(where).orderBy(desc(backupRuns.queuedAt), desc(backupRuns.id)).limit(input.limit).offset(input.offset);
  const [total] = await db.select({ n: sql<number>`count(*)::int` }).from(backupRuns).where(where);
  return { rows, total: total?.n ?? 0 };
}

/** Prove di ripristino di una copia, dalla più recente (al più 20). */
export async function listRestoreTestsOf(db: Executor, organizationId: string, backupId: string): Promise<BackupRunRow[]> {
  return db
    .select()
    .from(backupRuns)
    .where(and(eq(backupRuns.organizationId, organizationId), eq(backupRuns.sourceBackupId, backupId)))
    .orderBy(desc(backupRuns.queuedAt))
    .limit(20);
}

/** Le righe che servono al riepilogo, dell'azienda. */
export interface BackupOverview {
  lastBackup: BackupRunRow | undefined;
  lastRestoreTest: BackupRunRow | undefined;
  lastRestorePassed: BackupRunRow | undefined;
  lastFinished: BackupRunRow | undefined;
  active: BackupRunRow | undefined;
}

export async function readBackupOverview(db: Executor, organizationId: string): Promise<BackupOverview> {
  const one = async (where: SQL | undefined, order: SQL = sql`${backupRuns.finishedAt} desc nulls last`) => {
    const [row] = await db.select().from(backupRuns).where(and(eq(backupRuns.organizationId, organizationId), where)).orderBy(order).limit(1);
    return row;
  };
  const [lastBackup, lastRestoreTest, lastRestorePassed, lastFinished, active] = await Promise.all([
    one(sql`${backupRuns.kind} = 'backup' and ${backupRuns.status} = 'completed'`),
    one(sql`${backupRuns.kind} = 'restore_test' and ${backupRuns.status} in ('completed', 'failed')`),
    one(sql`${backupRuns.kind} = 'restore_test' and ${backupRuns.status} = 'completed'`),
    // un'esecuzione interrotta dal sonno del computer (puntata 107) si riprova da sola: non è «l'ultima non riuscita»
    one(sql`${backupRuns.status} in ('completed', 'failed') and ${backupRuns.errorCode} is distinct from 'SYSTEM_SLEPT'`),
    // l'esecuzione attiva vale per tutto il database: anche di un'altra azienda la si dice solo come «in corso»
    one(sql`${backupRuns.status} in ('queued', 'running')`, sql`${backupRuns.queuedAt} desc`),
  ]);
  return { lastBackup, lastRestoreTest, lastRestorePassed, lastFinished, active };
}

/** Prove di ripristino riuscite dell'azienda, in tutto e dopo un istante (per il gate G5). */
export async function countPassedRestoreTests(db: Executor, organizationId: string, since: Date): Promise<{ passed: number; recent: number }> {
  const [row] = await db.execute<{ passed: number; recent: number }>(sql`
    select count(*)::int as passed, count(*) filter (where finished_at >= ${since.toISOString()}::timestamptz)::int as recent
    from backup_runs where organization_id = ${organizationId} and kind = 'restore_test' and status = 'completed'`);
  return { passed: row?.passed ?? 0, recent: row?.recent ?? 0 };
}

// ---------------------------------------------------------------------------------------------------------------
// Ultimo turno della pianificazione
// ---------------------------------------------------------------------------------------------------------------

/** Ultimo turno, copie e impostazioni dell'azienda: la stessa lettura per il giro, per gli avvisi e per il riepilogo. */
export interface BackupScheduleFacts {
  settings: BackupSettingsVersionRow | undefined;
  /** Copia riuscita più recente. */
  lastBackup: { id: string; finishedAt: Date } | null;
  /** Copia in coda o in corso. */
  activeBackupId: string | null;
  /** Ultimo turno iniziato; null con la pianificazione spenta o mai impostata. */
  turn: (BackupTurn & { state: BackupTurnState; runId: string | null }) | null;
}

export async function readBackupScheduleFacts(db: Executor, input: { organizationId: string; now: Date }): Promise<BackupScheduleFacts> {
  const { organizationId, now } = input;
  const settings = await latestBackupSettings(db, organizationId);
  const turn = settings ? latestBackupTurn(now, settings) : null;
  const rows = await db.execute<{ source: 'last' | 'active' | 'scheduled'; id: string; status: BackupRunStatus; finished_at: string | null }>(sql`
    (select 'last' as source, id, status, finished_at::text from backup_runs
       where organization_id = ${organizationId} and kind = 'backup' and status = 'completed'
       order by backup_runs.finished_at desc limit 1)
    union all
    (select 'active', id, status, null from backup_runs
       where organization_id = ${organizationId} and kind = 'backup' and status in ('queued', 'running') limit 1)
    union all
    select 'scheduled', id, status, null from backup_runs
       where organization_id = ${organizationId} and kind = 'backup' and origin = 'scheduled' and scheduled_for = ${turn?.date ?? null}::date
         and error_code is distinct from 'SYSTEM_SLEPT'`);
  const row = (source: 'last' | 'active' | 'scheduled') => [...rows].find((item) => item.source === source);
  const last = row('last');
  const lastBackup = last?.finished_at ? { id: last.id, finishedAt: new Date(last.finished_at) } : null;
  const activeBackupId = row('active')?.id ?? null;
  if (turn === null) return { settings, lastBackup, activeBackupId, turn: null };
  const scheduled = row('scheduled');
  const state = backupTurnState(turn, { lastBackupAt: lastBackup?.finishedAt ?? null, backupActive: activeBackupId !== null, scheduledStatus: scheduled?.status ?? null });
  const runId = { due: null, running: activeBackupId, done: lastBackup?.id ?? null, failed: scheduled?.id ?? null }[state];
  return { settings, lastBackup, activeBackupId, turn: { ...turn, state, runId } };
}

/** Dalla lettura ai fatti della regola `backupStaleCode`. */
export function backupStaleFacts(facts: BackupScheduleFacts, workerAwakeSince: Date | null): BackupStaleFacts {
  return {
    scheduleEnabled: facts.settings?.enabled ?? false,
    settingsSavedAt: facts.settings ? new Date(facts.settings.createdAt) : null,
    lastBackupAt: facts.lastBackup?.finishedAt ?? null,
    backupActive: facts.activeBackupId !== null,
    turn: facts.turn,
    workerAwakeSince,
  };
}

/**
 * Avvio dell'istanza del worker in funzione adesso (battito entro `WORKER_LOST_AFTER_MS`), oppure null. Non sa se nel
 * frattempo il computer ha dormito: per un minuto dopo il risveglio il riepilogo può dire vecchia una copia che sta per
 * essere rifatta. L'avviso Telegram usa invece la presenza continua misurata dal worker.
 */
export async function readRunningWorkerSince(db: Executor, now: Date): Promise<Date | null> {
  const limit = new Date(now.getTime() - WORKER_LOST_AFTER_MS).toISOString();
  const [row] = await db.execute<{ since: string | null }>(sql`
    select min(started_at)::text as since from worker_instances where stopped_at is null and last_seen_at >= ${limit}::timestamptz`);
  return row?.since ? new Date(row.since) : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Vista
// ---------------------------------------------------------------------------------------------------------------

const iso = (value: string | null): string | null => (value === null ? null : new Date(value).toISOString());

function checksOf(value: unknown): BackupRestoreCheckResponse[] | null {
  if (!Array.isArray(value)) return null;
  return value.map((item: Record<string, unknown>) => ({
    code: item['code'] as BackupRestoreCheckResponse['code'],
    ok: item['ok'] === true,
    expected: typeof item['expected'] === 'number' ? item['expected'] : null,
    found: typeof item['found'] === 'number' ? item['found'] : null,
  }));
}

/** Segno «recuperata» di un'esecuzione pianificata, dall'ora della versione delle impostazioni di quella riga. */
function recoveredTurnOf(row: BackupRunRow, dailyTime: string | undefined): BackupRunResponse['recoveredTurn'] {
  if (row.scheduledFor === null || dailyTime === undefined) return null;
  const turn = recoveredBackupTurn({ scheduledFor: row.scheduledFor, dailyTime, startedAt: new Date(row.startedAt ?? row.queuedAt) });
  return turn ? { dailyTime, startsAt: turn.startsAt.toISOString() } : null;
}

/** Righe → risposte dell'API, nello stesso ordine: l'ora prevista dei turni si legge una volta per tutte. */
export async function loadBackupRunViews(db: Executor, organizationId: string, rows: readonly BackupRunRow[]): Promise<BackupRunResponse[]> {
  const ids = [...new Set(rows.flatMap((row) => (row.settingsVersionId ? [row.settingsVersionId] : [])))];
  const versions =
    ids.length === 0
      ? []
      : await db
          .select({ id: backupSettingsVersions.id, dailyTime: backupSettingsVersions.dailyTime })
          .from(backupSettingsVersions)
          .where(and(eq(backupSettingsVersions.organizationId, organizationId), inArray(backupSettingsVersions.id, ids)));
  const times = new Map(versions.map((version) => [version.id, version.dailyTime]));
  return rows.map((row) => backupRunView(row, row.settingsVersionId ? times.get(row.settingsVersionId) : undefined));
}

/** Riga → risposta dell'API (una sola funzione per elenco, scheda e riepilogo). */
function backupRunView(row: BackupRunRow, dailyTime: string | undefined): BackupRunResponse {
  const startedAt = iso(row.startedAt);
  const finishedAt = iso(row.finishedAt);
  const checks = checksOf(row.checks);
  return {
    id: row.id,
    kind: row.kind as BackupRunResponse['kind'],
    origin: row.origin as BackupRunResponse['origin'],
    status: row.status as BackupRunResponse['status'],
    scheduledFor: row.scheduledFor,
    recoveredTurn: recoveredTurnOf(row, dailyTime),
    queuedAt: new Date(row.queuedAt).toISOString(),
    startedAt,
    finishedAt,
    durationMs: startedAt && finishedAt ? new Date(finishedAt).getTime() - new Date(startedAt).getTime() : null,
    errorCode: row.errorCode as BackupRunResponse['errorCode'],
    fileName: row.fileName,
    sizeBytes: row.sizeBytes,
    fileSha256: row.fileSha256,
    keyFingerprint: row.keyFingerprint,
    migrationsCount: row.migrationsCount,
    tablesCount: row.tablesCount,
    fileRemovedAt: iso(row.fileRemovedAt),
    sourceBackupId: row.sourceBackupId,
    checks,
    passed: row.kind === 'restore_test' && (row.status === 'completed' || row.status === 'failed') ? row.status === 'completed' : null,
  };
}
