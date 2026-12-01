import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RETENTION_TABLES, WORKER_INSTANCE_RETENTION_DAYS, WORKER_LOST_AFTER_MS } from '@iconweave/core';
import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  claimRetentionRun,
  completeRetentionRun,
  createDatabase,
  deleteDomainEventsBatch,
  deleteWorkerInstancesBatch,
  expireRetentionRuns,
  failRetentionRun,
  findRetentionRunById,
  insertRetentionRun,
  insertRetentionSettingsVersion,
  latestRetentionSettings,
  listRetentionOrganizations,
  listRetentionRuns,
  maxDeletedDomainEventId,
  previewDomainEventsRetention,
  readRetentionOverview,
  registerWorkerInstance,
  retentionHasMore,
  retentionRunView,
  stopWorkerInstance,
  type Database,
} from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Conservazione dei dati (migrazione 0064) su PostgreSQL reale: impostazioni a versioni in sola aggiunta, cancellazione
// degli eventi di dominio solo dalla pulizia e solo oltre i giorni della versione in uso della stessa azienda, istanze del
// worker tolte solo se chiuse, vecchie e non citate, pulizie con stati, contatori e lease imposti dal trigger, chiusura
// all'arresto del worker, eventi `retention` e audit del proprietario.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;
const A = { org: '', user: '' };
const B = { org: '', user: '' };
const C = { org: '', user: '' };
const NOW = new Date();
const DAY = 86_400_000;

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 2 });
  db = connection.db;
  closeDb = connection.close;
  for (const [target, name] of [[A, 'A'], [B, 'B'], [C, 'C']] as const) {
    const seeded = await seedOwner(db, { organizationName: `Azienda ${name}`, email: `${name}@example.test`, fullName: name });
    target.org = seeded.organizationId;
    target.user = seeded.userId;
  }
});

afterAll(async () => {
  await sql?.end();
  await closeDb?.();
  await testDb?.drop();
});

// Ogni prova parte senza pulizie attive (le chiude: il database non permette di cancellarle).
beforeEach(async () => {
  await sql`update retention_runs set status = 'failed', error_code = 'QUEUE_EXPIRED', finished_at = greatest(coalesce(started_at, queued_at), now()), lease_until = null
    where status in ('queued', 'running')`;
});

async function rejection(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    const inner = (error as { cause?: unknown }).cause ?? error;
    const { message, constraint_name: constraint } = inner as { message?: string; constraint_name?: string };
    return `${message ?? ''} ${constraint ?? ''}`;
  }
  throw new Error('Nessun errore: era atteso un rifiuto');
}

/** Un evento di dominio con l'ora indicata (l'inserimento è libero, la cancellazione no). */
async function event(org: string, ageDays: number): Promise<number> {
  const at = new Date(Date.now() - ageDays * DAY).toISOString();
  const [row] = await sql`insert into domain_events (organization_id, topic, entity_type, occurred_at)
    values (${org}, 'approvals', 'approval', ${at}) returning id`;
  return Number(row?.id);
}

/** Cancellazione dalla pulizia: la sola strada ammessa (impostazione della transazione). */
function cleanupDelete(table: 'domain_events' | 'worker_instances', id: number | string) {
  return sql.begin(async (tx) => {
    await tx`select set_config('iconweave.retention_cleanup', 'on', true)`;
    return table === 'domain_events'
      ? tx`delete from domain_events where id = ${id as number} returning id`
      : tx`delete from worker_instances where id = ${id as string} returning id`;
  });
}

let settingsVersions = new Map<string, number>();
async function settings(target: { org: string; user: string }, days: number) {
  const next = (settingsVersions.get(target.org) ?? 0) + 1;
  settingsVersions.set(target.org, next);
  return insertRetentionSettingsVersion(db, { organizationId: target.org, userId: target.user, version: next, domainEventsDays: days, reason: null, now: new Date() });
}

/** Istanza del worker con avvio, battito ed eventuale arresto nel passato. */
async function instance(input: { lastSeenDaysAgo: number; stopped: boolean }): Promise<string> {
  const id = randomUUID();
  const seen = new Date(Date.now() - input.lastSeenDaysAgo * DAY).toISOString();
  await sql`insert into worker_instances (id, started_at, last_seen_at) values (${id}, ${seen}, ${seen})`;
  if (input.stopped) await sql`update worker_instances set stopped_at = ${seen} where id = ${id}`;
  return id;
}

describe('impostazioni a versioni', () => {
  it('versione in fila, giorni da 1 a 365, motivo facoltativo, sola aggiunta', async () => {
    expect(await rejection(sql`insert into retention_settings_versions (organization_id, version, domain_events_days, created_by)
      values (${C.org}, 2, 30, ${C.user})`)).toMatch(/versione nuova è 1/);
    expect(await rejection(sql`insert into retention_settings_versions (organization_id, version, domain_events_days, created_by)
      values (${C.org}, 1, 0, ${C.user})`)).toMatch(/retention_settings_versions_days_ck/);
    expect(await rejection(sql`insert into retention_settings_versions (organization_id, version, domain_events_days, created_by)
      values (${C.org}, 1, 366, ${C.user})`)).toMatch(/retention_settings_versions_days_ck/);
    expect(await rejection(sql`insert into retention_settings_versions (organization_id, version, domain_events_days, reason, created_by)
      values (${C.org}, 1, 30, '  ', ${C.user})`)).toMatch(/retention_settings_versions_reason_ck/);
    // autore di un'altra azienda
    expect(await rejection(sql`insert into retention_settings_versions (organization_id, version, domain_events_days, created_by)
      values (${C.org}, 1, 30, ${A.user})`)).toMatch(/retention_settings_versions_created_by_fkey/);
    const row = await settings(C, 120);
    expect(row.version).toBe(1);
    expect(await rejection(sql`update retention_settings_versions set domain_events_days = 1 where id = ${row.id}`)).toMatch(/non si modifica/);
    expect(await rejection(sql`delete from retention_settings_versions where id = ${row.id}`)).toMatch(/non si modifica/);
    expect(await rejection(sql`truncate retention_settings_versions`)).toMatch(/sola aggiunta|truncate/i);
    expect((await latestRetentionSettings(db, C.org))?.domainEventsDays).toBe(120);
    expect(await latestRetentionSettings(db, B.org)).toBeUndefined();
  });
});

describe('eventi di dominio: cancellazione solo dalla pulizia', () => {
  it('senza l’impostazione della pulizia ogni cancellazione è rifiutata, la modifica sempre, TRUNCATE sempre', async () => {
    const id = await event(A.org, 400);
    expect(await rejection(sql`delete from domain_events where id = ${id}`)).toMatch(/sola aggiunta/);
    expect(await rejection(sql`update domain_events set topic = 'mail' where id = ${id}`)).toMatch(/sola aggiunta/);
    expect(await rejection(sql`truncate domain_events`)).toMatch(/sola aggiunta/);
  });

  it('con l’impostazione ma senza versione delle impostazioni: nulla si toglie', async () => {
    const id = await event(B.org, 400);
    expect(await rejection(cleanupDelete('domain_events', id))).toMatch(/non ha impostazioni di conservazione/);
  });

  it('con la versione: solo gli eventi più vecchi dei giorni in uso, solo dell’azienda indicata', async () => {
    await settings(A, 10);
    const recent = await event(A.org, 5);
    const old = await event(A.org, 11);
    const otherOld = await event(B.org, 400);
    expect(await rejection(cleanupDelete('domain_events', recent))).toMatch(/più recente dei 10 giorni/);
    expect(await cleanupDelete('domain_events', old)).toHaveLength(1);
    // un'altra azienda senza impostazioni resta intatta anche con la pulizia attiva
    expect(await rejection(cleanupDelete('domain_events', otherOld))).toMatch(/non ha impostazioni/);
    // vale la versione in uso: allungati i giorni, l'evento di 11 giorni non si toglie più
    await settings(A, 30);
    const eleven = await event(A.org, 11);
    expect(await rejection(cleanupDelete('domain_events', eleven))).toMatch(/più recente dei 30 giorni/);
  });
});

describe('istanze del worker: cancellazione solo se chiuse, vecchie e non citate', () => {
  it('senza l’impostazione rifiutata; in funzione, recente o citata resta; chiusa e vecchia si toglie', async () => {
    const old = WORKER_INSTANCE_RETENTION_DAYS + 5;
    const stopped = await instance({ lastSeenDaysAgo: old, stopped: true });
    expect(await rejection(sql`delete from worker_instances where id = ${stopped}`)).toMatch(/solo dalla pulizia/);
    expect(await rejection(sql`truncate worker_instances`)).toMatch(/sola aggiunta|truncate/i);
    // in funzione: battito adesso
    const alive = randomUUID();
    await sql`insert into worker_instances (id) values (${alive})`;
    expect(await rejection(cleanupDelete('worker_instances', alive))).toMatch(/ancora in funzione/);
    // chiusa ma recente
    const recent = await instance({ lastSeenDaysAgo: 10, stopped: true });
    expect(await rejection(cleanupDelete('worker_instances', recent))).toMatch(/non ha ancora 90 giorni/);
    // persa (senza arresto, battito vecchio) ma citata da un'esecuzione
    const cited = await instance({ lastSeenDaysAgo: old, stopped: false });
    await settings(B, 30);
    const run = await insertRetentionRun(db, { organizationId: B.org, origin: 'manual', requestedBy: B.user, settingsVersionId: (await latestRetentionSettings(db, B.org))!.id, now: new Date() });
    if (!('row' in run)) throw new Error('pulizia non creata');
    await claimRetentionRun(db, { runId: run.row.id, now: new Date(), workerInstanceId: cited });
    expect(await rejection(cleanupDelete('worker_instances', cited))).toMatch(/citata da un'esecuzione/);
    await failRetentionRun(db, { runId: run.row.id, now: new Date(), errorCode: 'CLEANUP_FAILED' });
    // chiusa, vecchia, non citata
    expect(await cleanupDelete('worker_instances', stopped)).toHaveLength(1);
  });

  it('le soglie del trigger sono quelle di core', () => {
    const migration = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../drizzle/0064_conservazione.sql'), 'utf8');
    expect(migration).toContain(`interval '${WORKER_INSTANCE_RETENTION_DAYS} days'`);
    expect(migration).toContain(`interval '${WORKER_LOST_AFTER_MS / 1000} seconds'`);
  });
});

describe('pulizie', () => {
  it('nasce in coda solo con la versione in uso; una sola attiva per azienda; una pianificata al giorno', async () => {
    const stale = await settings(C, 60);
    await settings(C, 90);
    expect(await rejection(sql`insert into retention_runs (organization_id, origin, requested_by, settings_version_id)
      values (${C.org}, 'manual', ${C.user}, ${stale.id})`)).toMatch(/versione in uso/);
    // senza impostazioni (azienda senza versioni): la chiave esterna o il guardiano la rifiutano
    const latest = (await latestRetentionSettings(db, C.org))!;
    const first = await insertRetentionRun(db, { organizationId: C.org, origin: 'manual', requestedBy: C.user, settingsVersionId: latest.id, now: new Date() });
    expect('row' in first).toBe(true);
    const second = await insertRetentionRun(db, { organizationId: C.org, origin: 'manual', requestedBy: C.user, settingsVersionId: latest.id, now: new Date() });
    expect(second).toEqual({ conflict: true });
    // nasce in coda, senza righe tolte
    expect(await rejection(sql`insert into retention_runs (organization_id, origin, requested_by, settings_version_id, status)
      values (${C.org}, 'manual', ${C.user}, ${latest.id}, 'running')`)).toMatch(/nasce in coda|retention_runs_/);
    // a mano solo per un'azienda
    expect(await rejection(sql`insert into retention_runs (origin, requested_by) values ('manual', ${C.user})`)).toMatch(/retention_runs_/);
    if ('row' in first) await failRetentionRun(db, { runId: first.row.id, now: new Date(), errorCode: 'QUEUE_EXPIRED' });
    const day = '2026-12-01';
    const s1 = await insertRetentionRun(db, { organizationId: C.org, origin: 'scheduled', scheduledFor: day, settingsVersionId: latest.id, now: new Date() });
    if (!('row' in s1)) throw new Error('pianificata non creata');
    await failRetentionRun(db, { runId: s1.row.id, now: new Date(), errorCode: 'QUEUE_EXPIRED' });
    expect(await insertRetentionRun(db, { organizationId: C.org, origin: 'scheduled', scheduledFor: day, settingsVersionId: latest.id, now: new Date() })).toEqual({ conflict: true });
    // sistema: un turno al giorno, uno solo attivo
    const sys = await insertRetentionRun(db, { organizationId: null, origin: 'scheduled', scheduledFor: day, now: new Date() });
    expect('row' in sys).toBe(true);
    expect(await insertRetentionRun(db, { organizationId: null, origin: 'scheduled', scheduledFor: '2026-12-02', now: new Date() })).toEqual({ conflict: true });
    expect(await rejection(sql`delete from retention_runs where organization_id = ${C.org}`)).toMatch(/non si cancella/);
    expect(await rejection(sql`truncate retention_runs`)).toMatch(/sola aggiunta/);
  });

  it('presa in carico con la data limite del database, lotti, contatori, fine immutabile', async () => {
    const D = { org: '', user: '' };
    const seeded = await seedOwner(db, { organizationName: 'Azienda D', email: 'd@example.test', fullName: 'D' });
    D.org = seeded.organizationId;
    D.user = seeded.userId;
    const version = await settings(D, 7);
    const oldIds = [await event(D.org, 30), await event(D.org, 20), await event(D.org, 8)];
    const keep = await event(D.org, 2);
    const otherOrg = await event(A.org, 400);
    const inserted = await insertRetentionRun(db, { organizationId: D.org, origin: 'manual', requestedBy: D.user, settingsVersionId: version.id, now: new Date() });
    if (!('row' in inserted)) throw new Error('pulizia non creata');
    const worker = await registerWorkerInstance(db, { now: new Date(), codeVersion: null, hostHash: null });
    const claimed = await claimRetentionRun(db, { runId: inserted.row.id, now: new Date(), workerInstanceId: worker.id });
    expect(claimed?.status).toBe('running');
    const cutoff = new Date(claimed!.cutoffAt!).getTime();
    expect(Math.abs(cutoff - (Date.now() - 7 * DAY))).toBeLessThan(60_000);
    // seconda presa: niente
    expect(await claimRetentionRun(db, { runId: inserted.row.id, now: new Date() })).toBeUndefined();

    const preview = await previewDomainEventsRetention(db, { organizationId: D.org, days: 7 });
    expect(preview.wouldDelete).toBe(3);

    const first = await deleteDomainEventsBatch(db, { runId: inserted.row.id, organizationId: D.org, now: new Date(), limit: 2 });
    expect(first).toMatchObject({ stopped: false, deleted: 2 });
    const run1 = (await findRetentionRunById(db, inserted.row.id))!;
    expect(await retentionHasMore(db, run1)).toBe(true);
    const second = await deleteDomainEventsBatch(db, { runId: inserted.row.id, organizationId: D.org, now: new Date(), limit: 5000 });
    expect(second).toMatchObject({ stopped: false, deleted: 1 });
    const run2 = (await findRetentionRunById(db, inserted.row.id))!;
    expect(run2.domainEventsDeleted).toBe(3);
    expect(run2.domainEventsMaxDeletedId).toBe(Math.max(...oldIds));
    expect(await retentionHasMore(db, run2)).toBe(false);
    const remaining = await sql`select id from domain_events where id = any(${[...oldIds, keep, otherOrg]})`;
    expect(remaining.map((row) => Number(row.id)).sort()).toEqual([keep, otherOrg].sort());

    // in corso cambiano solo lease e contatori; i contatori non tornano indietro
    expect(await rejection(sql`update retention_runs set cutoff_at = now() where id = ${inserted.row.id}`)).toMatch(/non cambiano/);
    expect(await rejection(sql`update retention_runs set domain_events_deleted = 0, domain_events_max_deleted_id = null where id = ${inserted.row.id}`)).toMatch(/non tornano indietro/);

    expect(await completeRetentionRun(db, { runId: inserted.row.id, now: new Date(), moreRemaining: false })).toBe(true);
    expect(await rejection(sql`update retention_runs set more_remaining = true where id = ${inserted.row.id}`)).toMatch(/finita non cambia/);
    // un lotto dopo la fine non fa nulla
    expect(await deleteDomainEventsBatch(db, { runId: inserted.row.id, organizationId: D.org, now: new Date(), limit: 10 })).toEqual({ stopped: true });

    expect(await maxDeletedDomainEventId(db, D.org)).toBe(Math.max(...oldIds));
    expect(await maxDeletedDomainEventId(db, B.org)).toBeNull();
    const listed = await listRetentionRuns(db, { organizationId: D.org, limit: 10, offset: 0 });
    expect(listed.total).toBe(1);
    expect(retentionRunView(listed.rows[0]!)).toMatchObject({ scope: 'organization', status: 'completed', domainEventsDeleted: 3, settingsVersion: 1, moreRemaining: false });

    const overview = await readRetentionOverview(db, { organizationId: D.org, romeDay: '2026-12-01' });
    expect(overview).toMatchObject({ domainEventsCount: expect.any(Number), wouldDeleteNow: 0, ranOnDay: false });
    expect(overview.lastRun?.id).toBe(inserted.row.id);
    expect(overview.tableBytes).toBeGreaterThan(0);
  });

  it('parte di sistema: toglie solo le istanze chiuse, vecchie e non citate', async () => {
    const old = WORKER_INSTANCE_RETENTION_DAYS + 3;
    const removable = await instance({ lastSeenDaysAgo: old, stopped: true });
    const lost = await instance({ lastSeenDaysAgo: old + 1, stopped: false });
    const young = await instance({ lastSeenDaysAgo: 3, stopped: true });
    const cited = await instance({ lastSeenDaysAgo: old, stopped: false });
    // citata da una pulizia dell'azienda C (presa in carico da lei, poi non riuscita)
    const cVersion = (await latestRetentionSettings(db, C.org))!;
    const citing = await insertRetentionRun(db, { organizationId: C.org, origin: 'manual', requestedBy: C.user, settingsVersionId: cVersion.id, now: new Date() });
    if (!('row' in citing)) throw new Error('pulizia non creata');
    await claimRetentionRun(db, { runId: citing.row.id, now: new Date(), workerInstanceId: cited });
    await failRetentionRun(db, { runId: citing.row.id, now: new Date(), errorCode: 'CLEANUP_FAILED' });

    const run = await insertRetentionRun(db, { organizationId: null, origin: 'scheduled', scheduledFor: '2026-11-15', now: new Date() });
    if (!('row' in run)) throw new Error('pulizia di sistema non creata');
    await claimRetentionRun(db, { runId: run.row.id, now: new Date() });
    const result = await deleteWorkerInstancesBatch(db, { runId: run.row.id, now: new Date(), limit: 5000 });
    expect(result.stopped).toBe(false);
    const left = await sql`select id from worker_instances where id = any(${[removable, lost, young, cited]})`;
    expect(left.map((row) => row.id as string).sort()).toEqual([young, cited].sort());
    const finished = (await findRetentionRunById(db, run.row.id))!;
    expect(finished.workerInstancesDeleted).toBeGreaterThanOrEqual(2);
    expect(finished.domainEventsDeleted).toBe(0);
    expect(await completeRetentionRun(db, { runId: run.row.id, now: new Date(), moreRemaining: false })).toBe(true);
    // nessun evento per la parte di sistema
    const events = await sql`select 1 from domain_events where entity_id = ${run.row.id}`;
    expect(events).toHaveLength(0);
  });

  it('scadenze del lease e della coda; arresto del worker chiude la pulizia in corso', async () => {
    const version = (await latestRetentionSettings(db, A.org))!;
    const queued = await insertRetentionRun(db, { organizationId: A.org, origin: 'manual', requestedBy: A.user, settingsVersionId: version.id, now: new Date(Date.now() - 2 * 3600_000) });
    if (!('row' in queued)) throw new Error('pulizia non creata');
    expect(await expireRetentionRuns(db, new Date())).toMatchObject({ queueExpired: 1 });
    expect((await findRetentionRunById(db, queued.row.id))?.errorCode).toBe('QUEUE_EXPIRED');

    const worker = await registerWorkerInstance(db, { now: new Date(), codeVersion: null, hostHash: null });
    const running = await insertRetentionRun(db, { organizationId: A.org, origin: 'manual', requestedBy: A.user, settingsVersionId: version.id, now: new Date() });
    if (!('row' in running)) throw new Error('pulizia non creata');
    await claimRetentionRun(db, { runId: running.row.id, now: new Date(), workerInstanceId: worker.id });
    const closed = await stopWorkerInstance(db, { id: worker.id, now: new Date() });
    expect(closed.retention).toBe(1);
    expect((await findRetentionRunById(db, running.row.id))?.errorCode).toBe('WORKER_STOPPED');

    const leased = await insertRetentionRun(db, { organizationId: A.org, origin: 'manual', requestedBy: A.user, settingsVersionId: version.id, now: new Date(Date.now() - 1800_000) });
    if (!('row' in leased)) throw new Error('pulizia non creata');
    await claimRetentionRun(db, { runId: leased.row.id, now: new Date(Date.now() - 1700_000), leaseSeconds: 10 });
    expect(await expireRetentionRuns(db, new Date())).toMatchObject({ leaseExpired: 1 });
  });

  it('elenco delle aziende con impostazioni, con la versione in uso', async () => {
    const orgs = await listRetentionOrganizations(db);
    const ids = orgs.map((row) => row.organizationId);
    expect(ids).toContain(A.org);
    const a = orgs.find((row) => row.organizationId === A.org);
    expect(a?.settingsVersionId).toBe((await latestRetentionSettings(db, A.org))?.id);
  });
});

describe('audit ed eventi', () => {
  it('audit `retention_settings_changed` solo del proprietario', async () => {
    await sql`insert into audit_events (organization_id, kind, actor_kind, actor_user_id, details)
      values (${A.org}, 'retention_settings_changed', 'owner', ${A.user}, ${sql.json({ version: 1 })})`;
    expect(await rejection(sql`insert into audit_events (organization_id, kind, actor_kind, details)
      values (${A.org}, 'retention_settings_changed', 'system', ${sql.json({})})`)).toMatch(/audit_events_retention_settings_ck|audit_events_actor/);
  });

  it('eventi di dominio sull’argomento `retention` per impostazioni e pulizie dell’azienda', async () => {
    const [{ last }] = await sql`select coalesce(max(id), 0)::bigint as last from domain_events`;
    const version = await settings(A, 45);
    const run = await insertRetentionRun(db, { organizationId: A.org, origin: 'manual', requestedBy: A.user, settingsVersionId: version.id, now: new Date() });
    if (!('row' in run)) throw new Error('pulizia non creata');
    const events = await sql`select topic, entity_type from domain_events where id > ${last as string} and organization_id = ${A.org} order by id`;
    expect(events).toEqual([
      { topic: 'retention', entity_type: 'retention_settings' },
      { topic: 'retention', entity_type: 'retention_run' },
    ]);
  });
});

describe('elenco chiuso delle tabelle', () => {
  it('i sorgenti della pulizia cancellano solo da `domain_events` e `worker_instances`', () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const sources = [join(here, '../src/retention.ts')];
    const workerDir = join(here, '../../../apps/worker/src/retention');
    for (const name of readdirSync(workerDir)) if (name.endsWith('.ts')) sources.push(join(workerDir, name));
    const tables = new Set<string>();
    for (const file of sources) {
      for (const match of readFileSync(file, 'utf8').matchAll(/delete\s+from\s+([a-z_]+)/gi)) tables.add(match[1]!.toLowerCase());
    }
    expect(tables.size).toBeGreaterThan(0);
    for (const table of tables) expect(RETENTION_TABLES as readonly string[]).toContain(table);
  });
});
