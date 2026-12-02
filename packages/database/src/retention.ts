import {
  RETENTION_BATCH_SIZE,
  RETENTION_LEASE_SECONDS,
  RETENTION_QUEUE_EXPIRY_MINUTES,
  WORKER_INSTANCE_RETENTION_DAYS,
  retentionLockKey,
  type RetentionErrorCode,
  type RetentionRunOrigin,
} from '@iconweave/core';
import type { RetentionRunResponse, RetentionSettingsVersionResponse } from '@iconweave/contracts';
import { and, desc, eq, sql, type SQL } from 'drizzle-orm';
import { retentionRuns, retentionSettingsVersions } from './generated/schema.js';
import type { Database } from './index.js';

// Conservazione dei dati (migrazione 0064). Qui le righe e la pulizia vera e propria; chi pianifica e porta avanti le
// pulizie è il worker (`apps/worker/src/retention/`), chi chiede e mostra è l'API.
//
// La pulizia tocca SOLO `domain_events` e `worker_instances` (`RETENTION_TABLES` di core; una prova legge questo file e
// fallisce se compare un'altra tabella dopo un `delete from`). Ogni lotto è una transazione breve: imposta per la sola
// transazione `iconweave.retention_cleanup = on` (senza, il database rifiuta ogni cancellazione), prende il lock
// consultivo dell'azienda (o del sistema), ricontrolla che la pulizia sia ancora in corso e aggiorna i contatori. Il
// database ricontrolla comunque ogni riga: eventi più vecchi dei giorni della versione in uso, istanze chiuse, vecchie e
// non citate. Le date limite le calcola il database con `now()`, come il trigger.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
/** La connessione o una transazione aperta. */
type Executor = Pick<Transaction, 'select' | 'insert' | 'update' | 'execute'>;

export type RetentionRunRow = typeof retentionRuns.$inferSelect;
export type RetentionSettingsVersionRow = typeof retentionSettingsVersions.$inferSelect;

/** Lock consultivo della conservazione dell'azienda (o del sistema), per le impostazioni e per i lotti. */
export async function lockRetention(tx: Executor, organizationId: string | null): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${retentionLockKey(organizationId)}))`);
}

// ---------------------------------------------------------------------------------------------------------------
// Impostazioni
// ---------------------------------------------------------------------------------------------------------------

/** Versione in uso delle impostazioni, oppure undefined (mai salvate: nessuna pulizia degli eventi). */
export async function latestRetentionSettings(db: Executor, organizationId: string): Promise<RetentionSettingsVersionRow | undefined> {
  const [row] = await db
    .select()
    .from(retentionSettingsVersions)
    .where(eq(retentionSettingsVersions.organizationId, organizationId))
    .orderBy(desc(retentionSettingsVersions.version))
    .limit(1);
  return row;
}

export async function insertRetentionSettingsVersion(
  db: Executor,
  input: { organizationId: string; userId: string; version: number; domainEventsDays: number; reason: string | null; now: Date },
): Promise<RetentionSettingsVersionRow> {
  const [row] = await db
    .insert(retentionSettingsVersions)
    .values({
      organizationId: input.organizationId,
      version: input.version,
      domainEventsDays: input.domainEventsDays,
      reason: input.reason,
      createdBy: input.userId,
      createdAt: input.now.toISOString(),
    })
    .returning();
  if (!row) throw new Error('Versione delle impostazioni di conservazione non scritta');
  return row;
}

export async function listRetentionSettingsVersions(
  db: Executor,
  input: { organizationId: string; limit: number; offset: number },
): Promise<{ rows: RetentionSettingsVersionRow[]; total: number }> {
  const rows = await db
    .select()
    .from(retentionSettingsVersions)
    .where(eq(retentionSettingsVersions.organizationId, input.organizationId))
    .orderBy(desc(retentionSettingsVersions.version))
    .limit(input.limit)
    .offset(input.offset);
  const [total] = await db.execute<{ n: number }>(
    sql`select count(*)::int as n from retention_settings_versions where organization_id = ${input.organizationId}`,
  );
  return { rows, total: total?.n ?? 0 };
}

/** Aziende con impostazioni (le sole che il giro pianifica), con la versione in uso. */
export async function listRetentionOrganizations(db: Executor): Promise<Array<{ organizationId: string; settingsVersionId: string }>> {
  const rows = await db.execute<{ organization_id: string; id: string }>(sql`
    select distinct on (organization_id) organization_id, id
    from retention_settings_versions
    order by organization_id, version desc`);
  return rows.map((row) => ({ organizationId: row.organization_id, settingsVersionId: row.id }));
}

// ---------------------------------------------------------------------------------------------------------------
// Esecuzioni
// ---------------------------------------------------------------------------------------------------------------

/** Una pulizia per identificativo, senza filtro d'azienda: solo per il worker (il lavoro porta solo la riga). */
export async function findRetentionRunById(db: Executor, id: string): Promise<RetentionRunRow | undefined> {
  const [row] = await db.select().from(retentionRuns).where(eq(retentionRuns.id, id)).limit(1);
  return row;
}

/** Una pulizia dell'azienda (mai quelle del sistema né di altre aziende). */
export async function findRetentionRun(db: Executor, organizationId: string, id: string): Promise<RetentionRunRow | undefined> {
  const [row] = await db
    .select()
    .from(retentionRuns)
    .where(and(eq(retentionRuns.organizationId, organizationId), eq(retentionRuns.id, id)))
    .limit(1);
  return row;
}

const scopeIs = (organizationId: string | null): SQL =>
  organizationId === null ? sql`${retentionRuns.organizationId} is null` : sql`${retentionRuns.organizationId} = ${organizationId}`;

/** Pulizia in coda o in corso dell'azienda (o del sistema). */
export async function findActiveRetentionRun(db: Executor, organizationId: string | null): Promise<RetentionRunRow | undefined> {
  const [row] = await db
    .select()
    .from(retentionRuns)
    .where(and(scopeIs(organizationId), sql`${retentionRuns.status} in ('queued', 'running')`))
    .limit(1);
  return row;
}

export interface NewRetentionRun {
  organizationId: string | null;
  origin: RetentionRunOrigin;
  requestedBy?: string | null;
  scheduledFor?: string | null;
  settingsVersionId?: string | null;
  now: Date;
}

/**
 * Nuova pulizia in coda. Se un'altra è già in coda o in corso (`retention_runs_active_uq`) o il turno del giorno c'è già
 * (`retention_runs_scheduled_uq`) risponde `conflict` senza far fallire la transazione (`on conflict do nothing`).
 */
export async function insertRetentionRun(db: Executor, input: NewRetentionRun): Promise<{ row: RetentionRunRow } | { conflict: true }> {
  const at = input.now.toISOString();
  const rows = await db.execute<{ id: string }>(sql`
    insert into retention_runs (organization_id, origin, requested_by, scheduled_for, settings_version_id, queued_at, created_at)
    values (${input.organizationId}, ${input.origin}, ${input.requestedBy ?? null}, ${input.scheduledFor ?? null},
            ${input.settingsVersionId ?? null}, ${at}, ${at})
    on conflict do nothing
    returning id`);
  const id = rows[0]?.id;
  if (!id) return { conflict: true };
  const row = await findRetentionRunById(db, id);
  if (!row) throw new Error('Pulizia della conservazione non scritta');
  return { row };
}

/**
 * Presa in carico: `queued → running` con il lease e la data limite, compare-and-set. La data limite la calcola il
 * database: per un'azienda `now()` meno i giorni della versione in uso, per il sistema `now()` meno 90 giorni.
 * Undefined se la pulizia non era più in coda.
 */
export async function claimRetentionRun(
  db: Executor,
  input: { runId: string; now: Date; leaseSeconds?: number; workerInstanceId?: string | null },
): Promise<RetentionRunRow | undefined> {
  const lease = new Date(input.now.getTime() + (input.leaseSeconds ?? RETENTION_LEASE_SECONDS) * 1000).toISOString();
  const rows = await db.execute<{ id: string }>(sql`
    update retention_runs r
       set status = 'running', started_at = ${input.now.toISOString()}::timestamptz, lease_until = ${lease}::timestamptz,
           worker_instance_id = ${input.workerInstanceId ?? null},
           cutoff_at = case
             when r.organization_id is null then now() - make_interval(days => ${WORKER_INSTANCE_RETENTION_DAYS})
             else now() - make_interval(days => (
               select s.domain_events_days from retention_settings_versions s
               where s.organization_id = r.organization_id order by s.version desc limit 1))
           end
     where r.id = ${input.runId} and r.status = 'queued'
     returning r.id`);
  if (rows.length !== 1) return undefined;
  return findRetentionRunById(db, input.runId);
}

/** Esito di un lotto. `stopped`: la pulizia non era più in corso (lease scaduto e chiusa da altri): nulla è stato tolto. */
export type RetentionBatchResult = { stopped: true } | { stopped: false; deleted: number; maxDeletedId: number | null };

/**
 * Un lotto di eventi dell'azienda: al più `limit` (e mai oltre `RETENTION_BATCH_SIZE`) dei più vecchi oltre la data
 * limite, che è la più prudente tra quella della presa in carico e quella dei giorni in uso ADESSO (se il proprietario ha
 * allungato i giorni a pulizia avviata, vale il nuovo valore). In una sola transazione breve, sotto il lock dell'azienda,
 * con il rinnovo del lease e i contatori.
 */
export async function deleteDomainEventsBatch(
  db: Database,
  input: { runId: string; organizationId: string; now: Date; limit: number; leaseSeconds?: number },
): Promise<RetentionBatchResult> {
  const limit = Math.max(0, Math.min(input.limit, RETENTION_BATCH_SIZE));
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('iconweave.retention_cleanup', 'on', true)`);
    await lockRetention(tx, input.organizationId);
    const [run] = await tx.execute<{ cutoff_at: string; days: number | null }>(sql`
      select r.cutoff_at,
             (select s.domain_events_days from retention_settings_versions s
               where s.organization_id = r.organization_id order by s.version desc limit 1) as days
        from retention_runs r
       where r.id = ${input.runId} and r.organization_id = ${input.organizationId} and r.status = 'running'
       for update`);
    if (!run || run.days === null) return { stopped: true } as const;
    let deleted = 0;
    let maxDeletedId: number | null = null;
    if (limit > 0) {
      const [result] = await tx.execute<{ n: number; max_id: string | null }>(sql`
        with doomed as (
          select id from domain_events
           where organization_id = ${input.organizationId}
             and occurred_at < least(${run.cutoff_at}::timestamptz, now() - make_interval(days => ${run.days}))
           order by id
           limit ${limit}
        ), removed as (
          delete from domain_events e using doomed where e.id = doomed.id returning e.id
        )
        select count(*)::int as n, max(id)::text as max_id from removed`);
      deleted = result?.n ?? 0;
      maxDeletedId = result?.max_id ? Number(result.max_id) : null;
    }
    await renewAndCount(tx, { runId: input.runId, now: input.now, leaseSeconds: input.leaseSeconds, domainEvents: deleted, workerInstances: 0, maxDeletedId });
    return { stopped: false, deleted, maxDeletedId } as const;
  });
}

/**
 * Un lotto di istanze del worker (parte di sistema): chiuse (arresto registrato o battito più vecchio di 60 secondi), con
 * l'ultimo segno di vita oltre la data limite e non citate da nessuna esecuzione. Il trigger lo ricontrolla riga per riga.
 */
export async function deleteWorkerInstancesBatch(
  db: Database,
  input: { runId: string; now: Date; limit: number; leaseSeconds?: number },
): Promise<RetentionBatchResult> {
  const limit = Math.max(0, Math.min(input.limit, RETENTION_BATCH_SIZE));
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('iconweave.retention_cleanup', 'on', true)`);
    await lockRetention(tx, null);
    const [run] = await tx.execute<{ cutoff_at: string }>(sql`
      select cutoff_at from retention_runs
       where id = ${input.runId} and organization_id is null and status = 'running'
       for update`);
    if (!run) return { stopped: true } as const;
    let deleted = 0;
    if (limit > 0) {
      const [result] = await tx.execute<{ n: number }>(sql`
        with doomed as (
          select w.id from worker_instances w
           where ${deletableWorkerInstance(sql`${run.cutoff_at}::timestamptz`)}
           order by w.last_seen_at
           limit ${limit}
        ), removed as (
          delete from worker_instances w using doomed where w.id = doomed.id returning w.id
        )
        select count(*)::int as n from removed`);
      deleted = result?.n ?? 0;
    }
    await renewAndCount(tx, { runId: input.runId, now: input.now, leaseSeconds: input.leaseSeconds, domainEvents: 0, workerInstances: deleted, maxDeletedId: null });
    return { stopped: false, deleted, maxDeletedId: null } as const;
  });
}

/** La stessa regola del trigger `worker_instances_guard`, sull'alias `w`. */
function deletableWorkerInstance(cutoff: SQL): SQL {
  return sql`(w.stopped_at is not null or w.last_seen_at < now() - interval '60 seconds')
    and greatest(w.last_seen_at, coalesce(w.stopped_at, w.last_seen_at)) < least(${cutoff}, now() - make_interval(days => ${WORKER_INSTANCE_RETENTION_DAYS}))
    and not exists (select 1 from agent_reports x where x.worker_instance_id = w.id)
    and not exists (select 1 from model_comparison_items x where x.worker_instance_id = w.id)
    and not exists (select 1 from backup_runs x where x.worker_instance_id = w.id)
    and not exists (select 1 from import_runs x where x.worker_instance_id = w.id)
    and not exists (select 1 from mail_runs x where x.worker_instance_id = w.id)
    and not exists (select 1 from calendar_sync_runs x where x.worker_instance_id = w.id)
    and not exists (select 1 from retention_runs x where x.worker_instance_id = w.id)`;
}

async function renewAndCount(
  tx: Executor,
  input: { runId: string; now: Date; leaseSeconds: number | undefined; domainEvents: number; workerInstances: number; maxDeletedId: number | null },
): Promise<void> {
  const lease = new Date(input.now.getTime() + (input.leaseSeconds ?? RETENTION_LEASE_SECONDS) * 1000).toISOString();
  const rows = await tx.execute<{ id: string }>(sql`
    update retention_runs
       set lease_until = ${lease}::timestamptz,
           domain_events_deleted = domain_events_deleted + ${input.domainEvents},
           worker_instances_deleted = worker_instances_deleted + ${input.workerInstances},
           domain_events_max_deleted_id = case
             when ${input.maxDeletedId}::bigint is null then domain_events_max_deleted_id
             else greatest(coalesce(domain_events_max_deleted_id, 0), ${input.maxDeletedId}::bigint) end
     where id = ${input.runId} and status = 'running'
     returning id`);
  if (rows.length !== 1) throw new Error('Pulizia non più in corso');
}

/** Restano righe da togliere oltre la data limite della pulizia? (per `more_remaining`) */
export async function retentionHasMore(db: Executor, run: RetentionRunRow): Promise<boolean> {
  if (!run.cutoffAt) return false;
  if (run.organizationId === null) {
    const rows = await db.execute<{ one: number }>(sql`
      select 1 as one from worker_instances w where ${deletableWorkerInstance(sql`${run.cutoffAt}::timestamptz`)} limit 1`);
    return rows.length > 0;
  }
  const rows = await db.execute<{ one: number }>(sql`
    select 1 as one from domain_events
     where organization_id = ${run.organizationId}
       and occurred_at < least(${run.cutoffAt}::timestamptz, now() - make_interval(days => coalesce((
         select s.domain_events_days from retention_settings_versions s
          where s.organization_id = ${run.organizationId} order by s.version desc limit 1), 0)))
     limit 1`);
  return rows.length > 0;
}

/** Pulizia finita. False se non era più in corso. */
export async function completeRetentionRun(
  db: Executor,
  input: { runId: string; now: Date; moreRemaining: boolean },
): Promise<boolean> {
  const rows = await db
    .update(retentionRuns)
    .set({ status: 'completed', finishedAt: input.now.toISOString(), leaseUntil: null, moreRemaining: input.moreRemaining })
    .where(and(eq(retentionRuns.id, input.runId), eq(retentionRuns.status, 'running')))
    .returning({ id: retentionRuns.id });
  return rows.length === 1;
}

/** Pulizia non riuscita (da in coda o in corso) con il codice chiuso. False se era già finita. */
export async function failRetentionRun(
  db: Executor,
  input: { runId: string; now: Date; errorCode: RetentionErrorCode },
): Promise<boolean> {
  const rows = await db
    .update(retentionRuns)
    .set({ status: 'failed', errorCode: input.errorCode, finishedAt: input.now.toISOString(), leaseUntil: null })
    .where(and(eq(retentionRuns.id, input.runId), sql`${retentionRuns.status} in ('queued', 'running')`))
    .returning({ id: retentionRuns.id });
  return rows.length === 1;
}

/**
 * Chiude le pulizie rimaste a metà: in corso con il lease scaduto ⇒ `LEASE_EXPIRED`, in coda da oltre
 * `RETENTION_QUEUE_EXPIRY_MINUTES` ⇒ `QUEUE_EXPIRED`. Mai un secondo tentativo.
 */
export async function expireRetentionRuns(db: Executor, now: Date): Promise<{ leaseExpired: number; queueExpired: number }> {
  const at = now.toISOString();
  const lease = await db.execute<{ id: string }>(sql`
    update retention_runs set status = 'failed', error_code = 'LEASE_EXPIRED', finished_at = ${at}, lease_until = null
    where status = 'running' and lease_until < ${at}::timestamptz
    returning id`);
  const queueLimit = new Date(now.getTime() - RETENTION_QUEUE_EXPIRY_MINUTES * 60_000).toISOString();
  const queue = await db.execute<{ id: string }>(sql`
    update retention_runs set status = 'failed', error_code = 'QUEUE_EXPIRED', finished_at = ${at}
    where status = 'queued' and queued_at < ${queueLimit}::timestamptz
    returning id`);
  return { leaseExpired: lease.length, queueExpired: queue.length };
}

/** Riga con il numero della versione delle impostazioni (per la vista). */
export type RetentionRunWithVersion = RetentionRunRow & { settingsVersion: number | null };

const withVersion = {
  run: retentionRuns,
  version: retentionSettingsVersions.version,
};

function joinVersion(rows: Array<{ run: RetentionRunRow; version: number | null }>): RetentionRunWithVersion[] {
  return rows.map((row) => ({ ...row.run, settingsVersion: row.version }));
}

export async function listRetentionRuns(
  db: Executor,
  input: { organizationId: string; status?: string; limit: number; offset: number },
): Promise<{ rows: RetentionRunWithVersion[]; total: number }> {
  const where = and(eq(retentionRuns.organizationId, input.organizationId), input.status ? eq(retentionRuns.status, input.status) : undefined);
  const rows = await db
    .select(withVersion)
    .from(retentionRuns)
    .leftJoin(retentionSettingsVersions, eq(retentionSettingsVersions.id, retentionRuns.settingsVersionId))
    .where(where)
    .orderBy(desc(retentionRuns.queuedAt), desc(retentionRuns.id))
    .limit(input.limit)
    .offset(input.offset);
  const [total] = await db.select({ n: sql<number>`count(*)::int` }).from(retentionRuns).where(where);
  return { rows: joinVersion(rows), total: total?.n ?? 0 };
}

export async function findRetentionRunWithVersion(db: Executor, organizationId: string, id: string): Promise<RetentionRunWithVersion | undefined> {
  const rows = await db
    .select(withVersion)
    .from(retentionRuns)
    .leftJoin(retentionSettingsVersions, eq(retentionSettingsVersions.id, retentionRuns.settingsVersionId))
    .where(and(eq(retentionRuns.organizationId, organizationId), eq(retentionRuns.id, id)))
    .limit(1);
  return joinVersion(rows)[0];
}

/** Ciò che serve al riepilogo dell'azienda. */
export interface RetentionOverview {
  settings: RetentionSettingsVersionRow | undefined;
  domainEventsCount: number;
  oldestAt: string | null;
  tableBytes: number;
  /** Eventi che la pulizia toglierebbe oggi con i giorni in uso (null senza impostazioni). */
  wouldDeleteNow: number | null;
  cutoffAt: string | null;
  workerInstancesCount: number;
  workerInstancesDeletable: number;
  lastRun: RetentionRunWithVersion | undefined;
  active: RetentionRunWithVersion | undefined;
  lastSystemRun: RetentionRunWithVersion | undefined;
  /** C'è già una pulizia pianificata per il giorno di Roma indicato. */
  ranOnDay: boolean;
}

export async function readRetentionOverview(db: Executor, input: { organizationId: string; romeDay: string }): Promise<RetentionOverview> {
  const { organizationId } = input;
  const settings = await latestRetentionSettings(db, organizationId);
  const days = settings?.domainEventsDays ?? null;
  const [events] = await db.execute<{ n: number; oldest: string | null; would: number | null; cutoff: string | null; bytes: string }>(sql`
    select count(*)::int as n, min(occurred_at)::text as oldest,
           case when ${days}::int is null then null
                else (count(*) filter (where occurred_at < now() - make_interval(days => ${days}::int)))::int end as would,
           case when ${days}::int is null then null else (now() - make_interval(days => ${days}::int))::text end as cutoff,
           pg_total_relation_size('domain_events')::text as bytes
      from domain_events where organization_id = ${organizationId}`);
  const [instances] = await db.execute<{ n: number; deletable: number }>(sql`
    select count(*)::int as n,
           (count(*) filter (where ${deletableWorkerInstance(sql`now()`)}))::int as deletable
      from worker_instances w`);
  const one = async (where: SQL, order: SQL = sql`${retentionRuns.finishedAt} desc nulls last`) => {
    const rows = await db
      .select(withVersion)
      .from(retentionRuns)
      .leftJoin(retentionSettingsVersions, eq(retentionSettingsVersions.id, retentionRuns.settingsVersionId))
      .where(where)
      .orderBy(order)
      .limit(1);
    return joinVersion(rows)[0];
  };
  const own = eq(retentionRuns.organizationId, organizationId);
  const [lastRun, active, lastSystemRun, ran] = await Promise.all([
    one(and(own, sql`${retentionRuns.status} in ('completed', 'failed')`) as SQL),
    one(and(own, sql`${retentionRuns.status} in ('queued', 'running')`) as SQL, sql`${retentionRuns.queuedAt} desc`),
    one(sql`${retentionRuns.organizationId} is null and ${retentionRuns.status} in ('completed', 'failed')`),
    db.execute<{ one: number }>(sql`
      select 1 as one from retention_runs
       where organization_id = ${organizationId} and origin = 'scheduled' and scheduled_for = ${input.romeDay}::date limit 1`),
  ]);
  return {
    settings,
    domainEventsCount: events?.n ?? 0,
    oldestAt: events?.oldest ? new Date(events.oldest).toISOString() : null,
    tableBytes: Number(events?.bytes ?? 0),
    wouldDeleteNow: events?.would ?? null,
    cutoffAt: events?.cutoff ? new Date(events.cutoff).toISOString() : null,
    workerInstancesCount: instances?.n ?? 0,
    workerInstancesDeletable: instances?.deletable ?? 0,
    lastRun,
    active,
    lastSystemRun,
    ranOnDay: ran.length > 0,
  };
}

/** Anteprima: quanti eventi dell'azienda toglierebbe oggi una scelta di giorni (orologio del database). */
export async function previewDomainEventsRetention(
  db: Executor,
  input: { organizationId: string; days: number },
): Promise<{ cutoffAt: string; wouldDelete: number; total: number }> {
  const [row] = await db.execute<{ cutoff: string; would: number; total: number }>(sql`
    with limit_at as (select now() - make_interval(days => ${input.days}::int) as at)
    select (select at from limit_at)::text as cutoff,
           (count(*) filter (where occurred_at < (select at from limit_at)))::int as would,
           count(*)::int as total
      from domain_events where organization_id = ${input.organizationId}`);
  return { cutoffAt: new Date(row?.cutoff ?? Date.now()).toISOString(), wouldDelete: row?.would ?? 0, total: row?.total ?? 0 };
}

/**
 * Identificativo più alto degli eventi dell'azienda mai tolti dalla pulizia (null se nessuno). Il flusso degli eventi lo
 * confronta con `Last-Event-ID`: chi riprende da prima ha perso eventi che non ci sono più e riceve `reset`.
 */
export async function maxDeletedDomainEventId(db: Executor, organizationId: string): Promise<number | null> {
  const [row] = await db.execute<{ max_id: string | null }>(sql`
    select max(domain_events_max_deleted_id)::text as max_id from retention_runs where organization_id = ${organizationId}`);
  return row?.max_id ? Number(row.max_id) : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Vista
// ---------------------------------------------------------------------------------------------------------------

const iso = (value: string | null): string | null => (value === null ? null : new Date(value).toISOString());

/** Riga → risposta dell'API (una sola funzione per elenco, scheda e riepilogo). */
export function retentionRunView(row: RetentionRunWithVersion): RetentionRunResponse {
  const startedAt = iso(row.startedAt);
  const finishedAt = iso(row.finishedAt);
  return {
    id: row.id,
    scope: row.organizationId === null ? 'system' : 'organization',
    origin: row.origin as RetentionRunResponse['origin'],
    status: row.status as RetentionRunResponse['status'],
    scheduledFor: row.scheduledFor,
    queuedAt: new Date(row.queuedAt).toISOString(),
    startedAt,
    finishedAt,
    durationMs: startedAt && finishedAt ? new Date(finishedAt).getTime() - new Date(startedAt).getTime() : null,
    cutoffAt: iso(row.cutoffAt),
    settingsVersion: row.settingsVersion,
    domainEventsDeleted: row.domainEventsDeleted,
    workerInstancesDeleted: row.workerInstancesDeleted,
    moreRemaining: row.moreRemaining,
    errorCode: row.errorCode as RetentionRunResponse['errorCode'],
  };
}

export function retentionSettingsVersionView(row: RetentionSettingsVersionRow): RetentionSettingsVersionResponse {
  return {
    id: row.id,
    version: row.version,
    domainEventsDays: row.domainEventsDays,
    reason: row.reason,
    createdBy: row.createdBy,
    createdAt: new Date(row.createdAt).toISOString(),
  };
}
