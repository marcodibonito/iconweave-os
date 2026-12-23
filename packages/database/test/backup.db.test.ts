import type { BackupRestoreCheck } from '@iconweave/core';
import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  claimBackupRun,
  completeBackup,
  createDatabase,
  declareBackupStatus,
  expireBackupRuns,
  failBackupRun,
  finishRestoreTest,
  insertBackupRun,
  insertBackupSettingsVersion,
  listPresentBackupFiles,
  loadNotificationSettings,
  loadBackupRunViews,
  markBackupFilesRemoved,
  readBackupOverview,
  readBackupStatus,
  readGateFacts,
  renewBackupLease,
  type Database,
} from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Backup cifrati e prova di ripristino (migrazione 0062, prova T12), su PostgreSQL reale: stati e transizioni imposti dal
// trigger, una sola esecuzione in coda o in corso per tutto il database, righe finite immutabili salvo il segno della
// rotazione, prova solo di una copia riuscita della stessa azienda con il file presente, controlli a forma chiusa,
// impostazioni a versioni in sola aggiunta, stato del worker, audit, notifica `backup_failed`, eventi di dominio `backups`
// e fatti del gate G5. Istanti sempre espliciti.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;
const A = { org: '', user: '' };
const B = { org: '', user: '' };
const T0 = new Date('2026-11-30T02:00:00.000Z');
const MIN = 60_000;
const SHA = 'a'.repeat(64);
const FP = '0123456789abcdef';

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 2 });
  db = connection.db;
  closeDb = connection.close;
  for (const [target, name] of [[A, 'A'], [B, 'B']] as const) {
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

// Ogni prova parte senza esecuzioni attive: le chiude (non le cancella, il database non lo permette).
beforeEach(async () => {
  await sql`update backup_runs set status = 'failed', error_code = 'QUEUE_EXPIRED', finished_at = coalesce(started_at, queued_at), lease_until = null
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

let seq = 0;
const fileName = () => `iconweave-20261130-020000-${(seq++).toString(16).padStart(8, '0')}.iwbk`;

async function manual(owner: typeof A, kind: 'backup' | 'restore_test' = 'backup', sourceBackupId: string | null = null) {
  const result = await insertBackupRun(db, { organizationId: owner.org, kind, origin: 'manual', requestedBy: owner.user, sourceBackupId, now: T0 });
  if ('conflict' in result) throw new Error('conflitto inatteso');
  return result.row;
}

/** Copia riuscita dell'azienda. */
async function completedBackup(owner: typeof A, at: Date = T0): Promise<string> {
  const row = await manual(owner);
  await claimBackupRun(db, { organizationId: owner.org, runId: row.id, now: at });
  const ok = await completeBackup(db, {
    organizationId: owner.org,
    runId: row.id,
    now: new Date(at.getTime() + MIN),
    fileName: fileName(),
    sizeBytes: 1234,
    fileSha256: SHA,
    keyFingerprint: FP,
    migrationsCount: 63,
    tablesCount: 88,
  });
  expect(ok).toBe(true);
  return row.id;
}

const allChecks = (ok = true): BackupRestoreCheck[] =>
  (['MIGRATIONS', 'TABLES', 'READ_LEDGER', 'READ_APPROVALS', 'READ_AUDIT', 'READ_DOMAIN_EVENTS', 'RTO'] as const).map((code, index) => ({
    code,
    ok: index === 2 ? ok : true,
    expected: 1,
    found: index === 2 && !ok ? 0 : 1,
  }));

describe('esecuzioni', () => {
  it('nasce in coda, passa in corso, riesce; finita non cambia più (T12)', async () => {
    const row = await manual(A);
    expect(row.status).toBe('queued');
    expect(await rejection(sql`insert into backup_runs (organization_id, kind, origin, requested_by, status) values (${B.org}, 'backup', 'manual', ${B.user}, 'running')`)).toMatch(/nasce in coda|backup_runs_active_uq|duplicate/);
    const claimed = await claimBackupRun(db, { organizationId: A.org, runId: row.id, now: T0 });
    expect(claimed?.status).toBe('running');
    // seconda presa in carico: nulla (compare-and-set)
    expect(await claimBackupRun(db, { organizationId: A.org, runId: row.id, now: T0 })).toBeUndefined();
    expect(await renewBackupLease(db, { organizationId: A.org, runId: row.id, now: new Date(T0.getTime() + MIN) })).toBe(true);
    // in corso cambia solo il lease
    expect(await rejection(sql`update backup_runs set file_name = 'x' where id = ${row.id}`)).toMatch(/cambia solo il lease/);
    // non torna in coda
    expect(await rejection(sql`update backup_runs set status = 'queued', started_at = null, lease_until = null where id = ${row.id}`)).toMatch(/non torna in coda/);
    const name = fileName();
    expect(
      await completeBackup(db, { organizationId: A.org, runId: row.id, now: new Date(T0.getTime() + 2 * MIN), fileName: name, sizeBytes: 10, fileSha256: SHA, keyFingerprint: FP, migrationsCount: 63, tablesCount: 88 }),
    ).toBe(true);
    expect(await rejection(sql`update backup_runs set size_bytes = 11 where id = ${row.id}`)).toMatch(/finita non cambia/);
    expect(await rejection(sql`update backup_runs set status = 'failed', error_code = 'DUMP_FAILED' where id = ${row.id}`)).toMatch(/finita non cambia/);
    expect(await rejection(sql`delete from backup_runs where id = ${row.id}`)).toMatch(/non si cancella/);
    expect(await rejection(sql`truncate backup_runs cascade`)).toMatch(/sola aggiunta|append/i);
    // il segno della rotazione, una sola volta
    expect(await markBackupFilesRemoved(db, { fileNames: [name], now: new Date(T0.getTime() + 3 * MIN) })).toBe(1);
    expect(await markBackupFilesRemoved(db, { fileNames: [name], now: new Date(T0.getTime() + 4 * MIN) })).toBe(0);
    expect(await rejection(sql`update backup_runs set file_removed_at = now() where id = ${row.id}`)).toMatch(/finita non cambia/);
    expect(await listPresentBackupFiles(db)).not.toContain(name);
    const [view] = await loadBackupRunViews(db, A.org, [(await readBackupOverview(db, A.org)).lastBackup!]);
    expect(view).toMatchObject({ status: 'completed', durationMs: 2 * MIN, fileName: name, passed: null });
  });

  it('una sola esecuzione in coda o in corso per TUTTO il database, anche fra aziende', async () => {
    await manual(A);
    const other = await insertBackupRun(db, { organizationId: B.org, kind: 'backup', origin: 'manual', requestedBy: B.user, now: T0 });
    expect(other).toEqual({ conflict: true });
    expect(await rejection(sql`insert into backup_runs (organization_id, kind, origin, requested_by) values (${B.org}, 'backup', 'manual', ${B.user})`)).toMatch(/backup_runs_active_uq/);
  });

  it('vincoli di forma: origine, file solo per una copia riuscita, codici chiusi', async () => {
    expect(await rejection(sql`insert into backup_runs (organization_id, kind, origin) values (${A.org}, 'backup', 'manual')`)).toMatch(/backup_runs_origin_fields_ck/);
    expect(await rejection(sql`insert into backup_runs (organization_id, kind, origin, requested_by) values (${A.org}, 'snapshot', 'manual', ${A.user})`)).toMatch(/backup_runs_kind_ck/);
    expect(await rejection(sql`insert into backup_runs (organization_id, kind, origin, requested_by, file_name) values (${A.org}, 'backup', 'manual', ${A.user}, 'iconweave-20261130-020000-00000000.iwbk')`)).toMatch(/backup_runs_file_ck/);
    expect(await rejection(sql`insert into backup_runs (organization_id, kind, origin, requested_by) values (${A.org}, 'restore_test', 'manual', ${A.user})`)).toMatch(/backup_runs_source_ck|copia riuscita/);
    expect(await rejection(sql`insert into backup_runs (organization_id, kind, origin, requested_by, source_backup_id) values (${A.org}, 'backup', 'manual', ${A.user}, ${A.user})`)).toMatch(/backup_runs_source_ck/);
    const row = await manual(A);
    await claimBackupRun(db, { organizationId: A.org, runId: row.id, now: T0 });
    expect(await rejection(sql`update backup_runs set status = 'failed', error_code = 'BOOM', finished_at = ${T0}, lease_until = null where id = ${row.id}`)).toMatch(/backup_runs_error_ck/);
    expect(await rejection(sql`update backup_runs set status = 'completed', finished_at = ${T0}, lease_until = null, file_name = '../segreto.iwbk',
      size_bytes = 1, file_sha256 = ${SHA}, key_fingerprint = ${FP}, migrations_count = 1, tables_count = 1 where id = ${row.id}`)).toMatch(/backup_runs_file_ck/);
    expect(await failBackupRun(db, { organizationId: A.org, runId: row.id, now: T0, errorCode: 'DUMP_FAILED' })).toBe(true);
    expect(await failBackupRun(db, { organizationId: A.org, runId: row.id, now: T0, errorCode: 'DUMP_FAILED' })).toBe(false);
  });

  it('la prova riguarda solo una copia riuscita della stessa azienda, con il file presente', async () => {
    const good = await completedBackup(A);
    // di un'altra azienda: la chiave esterna composta o la guardia la rifiutano
    expect(await rejection(insertBackupRun(db, { organizationId: B.org, kind: 'restore_test', origin: 'manual', requestedBy: B.user, sourceBackupId: good, now: T0 }))).toMatch(/backup_runs_source_backup_fkey|stessa azienda/);
    // una copia non riuscita
    const bad = await manual(A);
    await failBackupRun(db, { organizationId: A.org, runId: bad.id, now: T0, errorCode: 'KEY_MISSING' });
    expect(await rejection(insertBackupRun(db, { organizationId: A.org, kind: 'restore_test', origin: 'manual', requestedBy: A.user, sourceBackupId: bad.id, now: T0 }))).toMatch(/copia riuscita/);
    // file tolto dalla rotazione
    const removed = await completedBackup(A);
    const [{ file_name: removedName }] = await sql`select file_name from backup_runs where id = ${removed}`;
    await markBackupFilesRemoved(db, { fileNames: [removedName as string], now: T0 });
    expect(await rejection(insertBackupRun(db, { organizationId: A.org, kind: 'restore_test', origin: 'manual', requestedBy: A.user, sourceBackupId: removed, now: T0 }))).toMatch(/file ancora presente/);
    // una prova non si prova
    const test = await manual(A, 'restore_test', good);
    await claimBackupRun(db, { organizationId: A.org, runId: test.id, now: T0 });
    await finishRestoreTest(db, { organizationId: A.org, runId: test.id, now: new Date(T0.getTime() + MIN), checks: allChecks() });
    expect(await rejection(insertBackupRun(db, { organizationId: A.org, kind: 'restore_test', origin: 'manual', requestedBy: A.user, sourceBackupId: test.id, now: T0 }))).toMatch(/copia riuscita/);
  });

  it('controlli: una prova riuscita li ha tutti superati, una non riuscita li conserva', async () => {
    const good = await completedBackup(A);
    const passed = await manual(A, 'restore_test', good);
    await claimBackupRun(db, { organizationId: A.org, runId: passed.id, now: T0 });
    // completata con un controllo non superato: il vincolo la rifiuta
    expect(await rejection(sql`update backup_runs set status = 'completed', finished_at = ${T0}, lease_until = null,
      checks = ${sql.json([{ code: 'TABLES', ok: false, expected: 88, found: 87 }])} where id = ${passed.id}`)).toMatch(/backup_runs_checks_ck/);
    expect(await rejection(sql`update backup_runs set status = 'completed', finished_at = ${T0}, lease_until = null,
      checks = ${sql.json([{ code: 'tables', ok: true }])} where id = ${passed.id}`)).toMatch(/backup_runs_checks_ck/);
    expect(await finishRestoreTest(db, { organizationId: A.org, runId: passed.id, now: new Date(T0.getTime() + 5 * MIN), checks: allChecks() })).toBe(true);
    const failed = await manual(A, 'restore_test', good);
    await claimBackupRun(db, { organizationId: A.org, runId: failed.id, now: T0 });
    await finishRestoreTest(db, { organizationId: A.org, runId: failed.id, now: new Date(T0.getTime() + 6 * MIN), checks: allChecks(false) });
    const [row] = await sql`select status, error_code, checks from backup_runs where id = ${failed.id}`;
    expect(row).toMatchObject({ status: 'failed', error_code: 'CHECK_FAILED' });
    expect((row?.checks as BackupRestoreCheck[])[2]).toMatchObject({ code: 'READ_LEDGER', ok: false });
    const overview = await readBackupOverview(db, A.org);
    expect(overview.lastRestorePassed?.id).toBe(passed.id);
    expect(overview.lastRestoreTest?.id).toBe(failed.id);
    expect((await loadBackupRunViews(db, A.org, [overview.lastRestoreTest!]))[0]?.passed).toBe(false);
  });

  it('lease e coda scaduti: chiusi senza nuovi tentativi', async () => {
    const running = await manual(A);
    await claimBackupRun(db, { organizationId: A.org, runId: running.id, now: T0, leaseSeconds: 60 });
    expect(await expireBackupRuns(db, new Date(T0.getTime() + 30_000))).toEqual({ leaseExpired: 0, queueExpired: 0, systemSlept: 0 });
    expect(await expireBackupRuns(db, new Date(T0.getTime() + 61_000))).toEqual({ leaseExpired: 1, queueExpired: 0, systemSlept: 0 });
    expect((await sql`select error_code from backup_runs where id = ${running.id}`)[0]?.error_code).toBe('LEASE_EXPIRED');
    // chiusa: il lavoro in ritardo non la completa
    expect(await completeBackup(db, { organizationId: A.org, runId: running.id, now: T0, fileName: fileName(), sizeBytes: 1, fileSha256: SHA, keyFingerprint: FP, migrationsCount: 1, tablesCount: 1 })).toBe(false);
    const queued = await manual(A);
    expect(await expireBackupRuns(db, new Date(T0.getTime() + 61 * MIN))).toEqual({ leaseExpired: 0, queueExpired: 1, systemSlept: 0 });
    expect((await sql`select status, error_code from backup_runs where id = ${queued.id}`)[0]).toMatchObject({ status: 'failed', error_code: 'QUEUE_EXPIRED' });
  });
});

describe('impostazioni e pianificazione', () => {
  it('versioni in fila, sola aggiunta, valori nei tetti', async () => {
    const base = { organizationId: B.org, userId: B.user, enabled: true, dailyTime: '03:00', keepCount: 14, restoreTestEveryDays: 7, reason: null, now: T0 };
    expect(await rejection(insertBackupSettingsVersion(db, { ...base, version: 2 }))).toMatch(/versione nuova è 1/);
    const v1 = await insertBackupSettingsVersion(db, { ...base, version: 1 });
    expect(await rejection(insertBackupSettingsVersion(db, { ...base, version: 2, keepCount: 0 }))).toMatch(/backup_settings_versions_keep_ck/);
    expect(await rejection(insertBackupSettingsVersion(db, { ...base, version: 2, restoreTestEveryDays: 91 }))).toMatch(/backup_settings_versions_every_ck/);
    expect(await rejection(insertBackupSettingsVersion(db, { ...base, version: 2, dailyTime: '24:00' }))).toMatch(/backup_settings_versions_time_ck/);
    expect(await rejection(insertBackupSettingsVersion(db, { ...base, version: 2, reason: '   ' }))).toMatch(/backup_settings_versions_reason_ck/);
    expect(await rejection(sql`update backup_settings_versions set keep_count = 3 where id = ${v1.id}`)).toMatch(/non si modifica/);
    expect(await rejection(sql`delete from backup_settings_versions where id = ${v1.id}`)).toMatch(/non si modifica/);
  });

  it('un turno pianificato chiede la versione in uso accesa, uno per azienda, tipo e giorno', async () => {
    const [latest] = await sql`select id, version from backup_settings_versions where organization_id = ${B.org} order by version desc limit 1`;
    const scheduled = { organizationId: B.org, kind: 'backup' as const, origin: 'scheduled' as const, scheduledFor: '2026-11-30', settingsVersionId: latest?.id as string, now: T0 };
    const first = await insertBackupRun(db, scheduled);
    expect('row' in first).toBe(true);
    if ('row' in first) await failBackupRun(db, { organizationId: B.org, runId: first.row.id, now: T0, errorCode: 'KEY_MISSING' });
    // stesso turno: il database non lo ripete
    expect(await insertBackupRun(db, scheduled)).toEqual({ conflict: true });
    // spenta: rifiutata
    const off = await insertBackupSettingsVersion(db, { organizationId: B.org, userId: B.user, version: (latest?.version as number) + 1, enabled: false, dailyTime: '03:00', keepCount: 14, restoreTestEveryDays: 7, reason: 'Spenta', now: T0 });
    expect(await rejection(insertBackupRun(db, { ...scheduled, scheduledFor: '2026-12-01', settingsVersionId: off.id }))).toMatch(/versione in uso/);
    // una versione superata: rifiutata
    expect(await rejection(insertBackupRun(db, { ...scheduled, scheduledFor: '2026-12-01' }))).toMatch(/versione in uso/);
  });
});

describe('stato del worker', () => {
  it('configurato solo senza problemi, codici chiusi, scrittura solo se cambia', async () => {
    await declareBackupStatus(db, { organizationId: A.org, issues: ['KEY_MISSING', 'DIR_MISSING'], keyFingerprint: null, now: T0 });
    expect(await readBackupStatus(db, A.org)).toMatchObject({ configured: false, issues: ['KEY_MISSING', 'DIR_MISSING'] });
    await declareBackupStatus(db, { organizationId: A.org, issues: ['KEY_MISSING', 'DIR_MISSING'], keyFingerprint: null, now: new Date(T0.getTime() + MIN) });
    expect(new Date((await readBackupStatus(db, A.org))!.declaredAt).getTime()).toBe(T0.getTime());
    await declareBackupStatus(db, { organizationId: A.org, issues: [], keyFingerprint: FP, now: T0 });
    expect(await readBackupStatus(db, A.org)).toMatchObject({ configured: true, issues: [], keyFingerprint: FP });
    expect(await rejection(sql`update backup_status set configured = false, issues = '{SEGRETO}', key_fingerprint = null where organization_id = ${A.org}`)).toMatch(/backup_status_issues_ck/);
    expect(await rejection(sql`update backup_status set configured = false where organization_id = ${A.org}`)).toMatch(/backup_status_configured_ck/);
    expect(await rejection(sql`update backup_status set key_fingerprint = 'chiave' where organization_id = ${A.org}`)).toMatch(/backup_status_fingerprint_ck/);
    expect(await rejection(sql`delete from backup_status where organization_id = ${A.org}`)).toMatch(/non si cancella/);
  });
});

describe('audit, notifiche ed eventi', () => {
  it('audit `backup_settings_changed` solo del proprietario', async () => {
    await sql`insert into audit_events (organization_id, kind, actor_kind, actor_user_id, details)
      values (${A.org}, 'backup_settings_changed', 'owner', ${A.user}, ${sql.json({ version: 1 })})`;
    expect(await rejection(sql`insert into audit_events (organization_id, kind, actor_kind, details)
      values (${A.org}, 'backup_settings_changed', 'system', ${sql.json({})})`)).toMatch(/audit_events_backup_settings_ck|audit_events_actor/);
  });

  it('notifica `backup_failed`: chiave del soggetto, esecuzione finita o impostazioni della stessa azienda; gruppo acceso per difetto', async () => {
    const run = await manual(A);
    const notice = (subject: string, org = A.org) => ({ organization_id: org, kind: 'backup_failed', key: `backup-failed:${subject}`, subject_id: subject, status: 'pending', matured_at: T0, due_at: T0 });
    // non ancora finita
    expect(await rejection(sql`insert into notifications ${sql(notice(run.id))}`)).toMatch(/notifications_backup_guard/);
    await failBackupRun(db, { organizationId: A.org, runId: run.id, now: T0, errorCode: 'DUMP_FAILED' });
    expect(await rejection(sql`insert into notifications ${sql({ ...notice(run.id), key: `backup:${run.id}` })}`)).toMatch(/notifications_key_ck/);
    expect(await rejection(sql`insert into notifications ${sql(notice(run.id, B.org))}`)).toMatch(/notifications_backup_guard/);
    await sql`insert into notifications ${sql(notice(run.id))}`;
    const [settings] = await sql`select id from backup_settings_versions where organization_id = ${B.org} limit 1`;
    await sql`insert into notifications ${sql(notice(settings?.id as string, B.org))}`;
    const [column] = await sql`select column_default, is_nullable from information_schema.columns
      where table_name = 'notification_settings' and column_name = 'backups_enabled'`;
    expect(column).toMatchObject({ column_default: 'true', is_nullable: 'NO' });
    expect((await loadNotificationSettings(db, A.org)).settings.enabled.backups).toBe(true);
  });

  it('eventi di dominio sull’argomento `backups`, senza contenuti', async () => {
    const [{ last }] = await sql`select coalesce(max(id), 0)::bigint as last from domain_events`;
    const run = await manual(A);
    await declareBackupStatus(db, { organizationId: A.org, issues: ['DIR_MISSING'], keyFingerprint: null, now: T0 });
    const events = await sql`select topic, entity_type, entity_id from domain_events where id > ${last as string} order by id`;
    expect(events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ topic: 'backups', entity_type: 'backup_run', entity_id: run.id }),
        expect.objectContaining({ topic: 'backups', entity_type: 'backup_status', entity_id: null }),
      ]),
    );
  });
});

describe('gate G5', () => {
  it('conta le prove di ripristino riuscite, tutte e degli ultimi 30 giorni', async () => {
    const facts = await readGateFacts(db, { organizationId: A.org, now: T0 });
    expect(facts.restoreTestsPassed).toBeGreaterThanOrEqual(1);
    expect(facts.restoreTestsPassedRecent).toBe(facts.restoreTestsPassed);
    const later = await readGateFacts(db, { organizationId: A.org, now: new Date(T0.getTime() + 31 * 86_400_000) });
    expect(later.restoreTestsPassedRecent).toBe(0);
    expect((await readGateFacts(db, { organizationId: B.org, now: T0 })).restoreTestsPassed).toBe(0);
  });
});
