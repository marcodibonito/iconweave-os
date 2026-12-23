import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BackupJob } from '@iconweave/contracts';
import { backupKeyFingerprint } from '@iconweave/core';
import {
  claimBackupRun,
  createDatabase,
  type Database,
  findBackupRun,
  insertBackupRun,
  insertBackupSettingsVersion,
  readBackupScheduleFacts,
  readBackupStatus,
  registerWorkerInstance,
  seedOwner,
  sql,
} from '@iconweave/database';
import { createTestDatabase, type TestDatabase } from '@iconweave/database/testing';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { inspectBackupConfig, readBackupConfig, type BackupWorkerConfig } from './config.js';
import { BackupScheduler, declareBackupConfig, type BackupSend } from './queue.js';
import { FakePresence } from '../testing/fake-presence.js';
import { BackupRunner } from './runner.js';

// Backup e prova di ripristino su PostgreSQL reale (T12): `pg_dump` e `pg_restore` VERI, del container di sviluppo (o
// quelli indicati in BACKUP_TEST_PG_DUMP_COMMAND / BACKUP_TEST_PG_RESTORE_COMMAND), su un database usa e getta. Il
// database ripristinato è sempre `iw_restore_<16 esadecimali>` e si cancella alla fine anche quando la prova non riesce.
// Senza docker né i comandi, SOLO le prove che li eseguono si saltano, con il motivo detto.

const CONTAINER = 'iconweaveos-postgres-1';

function detectCommands(): { dump: string[]; restore: string[] } | string {
  const fromEnv = (name: string): string[] | null => {
    const raw = process.env[name];
    return raw ? (JSON.parse(raw) as string[]) : null;
  };
  const dump = fromEnv('BACKUP_TEST_PG_DUMP_COMMAND');
  const restore = fromEnv('BACKUP_TEST_PG_RESTORE_COMMAND');
  if (dump && restore) return { dump, restore };
  const docker = spawnSync('docker', ['exec', CONTAINER, 'pg_dump', '--version'], { encoding: 'utf8' });
  if (docker.status === 0) {
    return {
      dump: ['docker', 'exec', '-i', '-e', 'PGPASSWORD', CONTAINER, 'pg_dump'],
      restore: ['docker', 'exec', '-i', '-e', 'PGPASSWORD', CONTAINER, 'pg_restore'],
    };
  }
  const host = spawnSync('pg_dump', ['--version'], { encoding: 'utf8' });
  if (host.status === 0) return { dump: ['pg_dump'], restore: ['pg_restore'] };
  return `né docker (container ${CONTAINER}) né pg_dump disponibili: copia e ripristino veri non provati`;
}

const commands = detectCommands();
const realCommands = typeof commands === 'string' ? null : commands;
if (typeof commands === 'string') console.warn(`Prove dei backup: ${commands}`);

let testDb: TestDatabase;
let connection: ReturnType<typeof createDatabase>;
let db: Database;
let dir: string;
let owner: { org: string; user: string };
const key = randomBytes(32);
const keyText = key.toString('base64');
const logs: string[] = [];
const logger = { log: (m: string) => void logs.push(m), warn: (m: string) => void logs.push(m) };
const PROJECT_ROOT = '/srv/iconweave-progetto';

function config(fields: Record<string, string> = {}): BackupWorkerConfig {
  return readBackupConfig(
    {
      BACKUP_ENCRYPTION_KEY: keyText,
      BACKUP_DIR: dir,
      BACKUP_PG_DUMP_COMMAND: JSON.stringify(realCommands?.dump ?? ['pg_dump']),
      BACKUP_PG_RESTORE_COMMAND: JSON.stringify(realCommands?.restore ?? ['pg_restore']),
      ...fields,
    },
    PROJECT_ROOT,
  );
}

function runner(cfg: BackupWorkerConfig = config(), extra: Partial<ConstructorParameters<typeof BackupRunner>[0]> = {}): BackupRunner {
  return new BackupRunner({ db, databaseUrl: testDb.url, config: cfg, logger, ...extra });
}

async function queue(kind: 'backup' | 'restore_test' = 'backup', sourceBackupId: string | null = null): Promise<BackupJob> {
  const result = await insertBackupRun(db, { organizationId: owner.org, kind, origin: 'manual', requestedBy: owner.user, sourceBackupId, now: new Date() });
  if ('conflict' in result) throw new Error('esecuzione già attiva');
  return { organizationId: owner.org, runId: result.row.id };
}

async function restoreDatabases(): Promise<string[]> {
  const rows = await db.execute<{ datname: string }>(sql`select datname from pg_database where datname like 'iw_restore_%'`);
  return [...rows].map((row) => row.datname);
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  connection = createDatabase(testDb.url, { max: 3 });
  db = connection.db;
  dir = await mkdtemp(join(tmpdir(), 'iw-backup-test-'));
  const seeded = await seedOwner(db, { organizationName: 'Azienda dei backup', email: 'backup@example.test', fullName: 'Proprietario' });
  owner = { org: seeded.organizationId, user: seeded.userId };
});

afterAll(async () => {
  await connection?.close();
  await testDb?.drop();
  await rm(dir, { recursive: true, force: true });
});

beforeEach(() => {
  logs.length = 0;
});

describe('stato e configurazione', () => {
  it('il worker dichiara lo stato per azienda, solo codici e impronta', async () => {
    const missing = await inspectBackupConfig(readBackupConfig({}, PROJECT_ROOT));
    await declareBackupConfig(db, missing, new Date());
    expect(await readBackupStatus(db, owner.org)).toMatchObject({ configured: false, issues: ['KEY_MISSING', 'DIR_MISSING', 'DUMP_COMMAND_MISSING', 'RESTORE_COMMAND_MISSING'] });
    const full = await inspectBackupConfig(config());
    await declareBackupConfig(db, full, new Date());
    expect(await readBackupStatus(db, owner.org)).toMatchObject({ configured: true, issues: [], keyFingerprint: backupKeyFingerprint(key) });
  });

  it('senza chiave la copia non parte: KEY_MISSING, nessun file', async () => {
    const job = await queue();
    const outcome = await runner(await inspectBackupConfig(config({ BACKUP_ENCRYPTION_KEY: '' }))).run(job);
    expect(outcome).toEqual({ status: 'failed', errorCode: 'KEY_MISSING' });
    expect(await readdir(dir)).toEqual([]);
    // un lavoro ripetuto non fa nulla
    expect(await runner().run(job)).toEqual({ status: 'skipped' });
  });

  it('sonno durante la copia: DUMP_FAILED diventa SYSTEM_SLEPT; un errore certo resta tale (puntata 107)', async () => {
    const presence = new FakePresence();
    presence.slept = true;
    const job = await queue();
    expect(await runner(config({ BACKUP_PG_DUMP_COMMAND: '["false"]' }), { presence }).run(job)).toEqual({ status: 'failed', errorCode: 'SYSTEM_SLEPT' });
    expect((await findBackupRun(db, owner.org, job.runId))?.errorCode).toBe('SYSTEM_SLEPT');
    expect(presence.marks).toBe(1);
    const keyless = await queue();
    expect(await runner(config({ BACKUP_ENCRYPTION_KEY: '' }), { presence }).run(keyless)).toEqual({ status: 'failed', errorCode: 'KEY_MISSING' });
    presence.slept = false;
    const awake = await queue();
    expect(await runner(config({ BACKUP_PG_DUMP_COMMAND: '["false"]' }), { presence }).run(awake)).toEqual({ status: 'failed', errorCode: 'DUMP_FAILED' });
  });

  it('comando della copia che fallisce: DUMP_FAILED, nessun file né `.part`', async () => {
    const job = await queue();
    const outcome = await runner(config({ BACKUP_PG_DUMP_COMMAND: '["false"]' })).run(job);
    expect(outcome).toEqual({ status: 'failed', errorCode: 'DUMP_FAILED' });
    expect(await readdir(dir)).toEqual([]);
    const missing = await queue();
    expect(await runner(config({ BACKUP_PG_DUMP_COMMAND: '["/comando/che/non/esiste"]' })).run(missing)).toEqual({ status: 'failed', errorCode: 'DUMP_FAILED' });
  });
});

describe.skipIf(realCommands === null)('copia e ripristino veri (T12)', () => {
  let backupId = '';

  it('copia: file cifrato 600 in una cartella 700, impronte e conteggi; nessun segreto nel log', async () => {
    const job = await queue();
    expect(await runner().run(job)).toEqual({ status: 'completed' });
    const row = await findBackupRun(db, owner.org, job.runId);
    backupId = job.runId;
    expect(row).toMatchObject({ status: 'completed', keyFingerprint: backupKeyFingerprint(key) });
    expect(row?.tablesCount).toBe(98);
    expect(row?.migrationsCount).toBeGreaterThanOrEqual(63);
    const files = await readdir(dir);
    expect(files).toEqual([row?.fileName]);
    const path = join(dir, row?.fileName as string);
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect((await stat(dir)).mode & 0o777).toBe(0o700);
    expect((await stat(path)).size).toBe(row?.sizeBytes);
    // il file non contiene testo in chiaro del database
    expect((await readFile(path)).includes(Buffer.from('backup@example.test'))).toBe(false);
    const text = logs.join('\n');
    expect(text).not.toContain(keyText);
    expect(text).not.toContain(dir);
    expect(text).not.toContain('iconweave:iconweave');
  });

  it('prova di ripristino: tutti i controlli superati, database usa e getta cancellato, sorgente intatta', async () => {
    const before = await db.execute<{ n: number }>(sql`select count(*)::int as n from audit_events`);
    const job = await queue('restore_test', backupId);
    expect(await runner().run(job)).toEqual({ status: 'completed' });
    const row = await findBackupRun(db, owner.org, job.runId);
    expect(row?.status).toBe('completed');
    const checks = row?.checks as Array<{ code: string; ok: boolean; expected: number | null; found: number | null }>;
    expect(checks.map((check) => check.code)).toEqual(['MIGRATIONS', 'TABLES', 'READ_LEDGER', 'READ_APPROVALS', 'READ_AUDIT', 'READ_DOMAIN_EVENTS', 'RTO']);
    expect(checks.every((check) => check.ok)).toBe(true);
    expect(checks[1]).toMatchObject({ expected: 98, found: 98 });
    expect(await restoreDatabases()).toEqual([]);
    expect((await readdir(dir)).filter((name) => name.startsWith('.restore-'))).toEqual([]);
    const after = await db.execute<{ n: number }>(sql`select count(*)::int as n from audit_events`);
    expect([...after][0]?.n).toBe([...before][0]?.n);
  });

  it('ripristino che non riesce: RESTORE_FAILED e il database usa e getta è cancellato lo stesso', async () => {
    const job = await queue('restore_test', backupId);
    expect(await runner(config({ BACKUP_PG_RESTORE_COMMAND: '["false"]' })).run(job)).toEqual({ status: 'failed', errorCode: 'RESTORE_FAILED' });
    expect(await restoreDatabases()).toEqual([]);
    expect((await readdir(dir)).filter((name) => name.startsWith('.restore-'))).toEqual([]);
  });

  it('chiave diversa: KEY_MISMATCH, nessun database creato', async () => {
    const job = await queue('restore_test', backupId);
    const other = randomBytes(32).toString('base64');
    expect(await runner(config({ BACKUP_ENCRYPTION_KEY: other })).run(job)).toEqual({ status: 'failed', errorCode: 'KEY_MISMATCH' });
    expect(await restoreDatabases()).toEqual([]);
  });

  it('file manomesso: FILE_TAMPERED; file tolto: FILE_MISSING', async () => {
    const row = await findBackupRun(db, owner.org, backupId);
    const path = join(dir, row?.fileName as string);
    const original = await readFile(path);
    const tampered = Buffer.from(original);
    tampered[100] = (tampered[100] ?? 0) ^ 1;
    await writeFile(path, tampered);
    try {
      const job = await queue('restore_test', backupId);
      expect(await runner().run(job)).toEqual({ status: 'failed', errorCode: 'FILE_TAMPERED' });
    } finally {
      await writeFile(path, original);
    }
    await rm(path);
    try {
      const job = await queue('restore_test', backupId);
      expect(await runner().run(job)).toEqual({ status: 'failed', errorCode: 'FILE_MISSING' });
    } finally {
      await writeFile(path, original, { mode: 0o600 });
    }
    expect(await restoreDatabases()).toEqual([]);
  });

  it('rotazione: tiene le ultime copie indicate nelle impostazioni e segna le altre', async () => {
    await insertBackupSettingsVersion(db, {
      organizationId: owner.org,
      userId: owner.user,
      version: 1,
      enabled: false,
      dailyTime: '03:00',
      keepCount: 1,
      restoreTestEveryDays: 7,
      reason: null,
      now: new Date(),
    });
    const first = await findBackupRun(db, owner.org, backupId);
    // nomi con il secondo: la copia nuova deve avere un nome successivo
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const job = await queue();
    expect(await runner().run(job)).toEqual({ status: 'completed' });
    const second = await findBackupRun(db, owner.org, job.runId);
    expect(await readdir(dir)).toEqual([second?.fileName]);
    expect((await findBackupRun(db, owner.org, backupId))?.fileRemovedAt).not.toBeNull();
    expect(first?.fileName).not.toBe(second?.fileName);
  });
});

/** Chiude a mano un'esecuzione in coda: in queste prove non c'è un consumatore. */
async function close(runId: string, status: 'completed' | 'failed', finishedAt: string, errorCode = 'DUMP_FAILED') {
  await db.execute(sql`update backup_runs set status = 'running', started_at = queued_at, lease_until = queued_at + interval '10 minutes' where id = ${runId}`);
  if (status === 'failed') {
    await db.execute(sql`update backup_runs set status = 'failed', error_code = ${errorCode}, finished_at = ${finishedAt}, lease_until = null where id = ${runId}`);
    return;
  }
  await db.execute(sql`update backup_runs set status = 'completed', finished_at = ${finishedAt}, lease_until = null,
    file_name = ${`iconweave-20260101-000000-${runId.slice(0, 8)}.iwbk`}, size_bytes = 10, file_sha256 = ${'b'.repeat(64)},
    key_fingerprint = ${'0'.repeat(16)}, migrations_count = 80, tables_count = 98 where id = ${runId}`);
}

/** Spegne ogni pianificazione e chiude ciò che è rimasto in coda: al più un'esecuzione attiva in tutto il database. */
async function quietAll() {
  await db.execute(sql`update backup_runs set status = 'failed', error_code = 'QUEUE_EXPIRED', finished_at = queued_at where status = 'queued'`);
  await db.execute(sql`insert into backup_settings_versions (organization_id, version, enabled, daily_time, keep_count, restore_test_every_days, reason, created_by)
    select distinct on (organization_id) organization_id, version + 1, false, daily_time, keep_count, restore_test_every_days, 'Fine della prova', created_by
      from backup_settings_versions order by organization_id, version desc`);
}

describe('giro della pianificazione', () => {
  afterEach(quietAll);

  it('accoda la copia del turno una volta, poi la prova se dovuta; il giorno dopo recupera il turno anche fuori dalla vecchia finestra di due ore', async () => {
    const seeded = await seedOwner(db, { organizationName: 'Giro dei backup', email: 'giro-backup@example.test', fullName: 'G' });
    const org = seeded.organizationId;
    const settings = await insertBackupSettingsVersion(db, {
      organizationId: org,
      userId: seeded.userId,
      version: 1,
      enabled: true,
      dailyTime: '03:00',
      keepCount: 14,
      restoreTestEveryDays: 7,
      reason: 'Valori proposti',
      now: new Date('2026-11-01T00:00:00.000Z'),
    });
    const jobs: BackupJob[] = [];
    const send: BackupSend = async (_tx, job) => {
      jobs.push(job);
    };
    const scheduler = new BackupScheduler({ db, runner: { expire: async () => ({ leaseExpired: 0, queueExpired: 0, systemSlept: 0 }) }, send, logger });
    // la copia di ieri c'è (chiesta a mano, dopo l'ora del turno)
    const yesterday = await insertBackupRun(db, { organizationId: org, kind: 'backup', origin: 'manual', requestedBy: seeded.userId, now: new Date('2026-11-29T02:04:00.000Z') });
    if ('conflict' in yesterday) throw new Error('esecuzione già attiva');
    await close(yesterday.row.id, 'completed', '2026-11-29T02:05:00.000Z');
    // 02:59 di Roma (01:59 UTC): non ancora
    const early = await scheduler.tick(new Date('2026-11-30T01:59:00.000Z'));
    // solo la prova di ripristino dovuta dopo quella copia: il turno di oggi non è iniziato
    expect(early.queued.map((item) => item.kind)).toEqual(['restore_test']);
    await close(early.queued[0]?.runId as string, 'failed', '2026-11-30T01:59:30.000Z');
    jobs.length = 0;
    // 03:01 di Roma: la copia del turno
    const first = await scheduler.tick(new Date('2026-11-30T02:01:00.000Z'));
    const queued = first.queued.filter((item) => item.organizationId === org);
    expect(queued).toHaveLength(1);
    expect(queued[0]?.kind).toBe('backup');
    // stesso turno: niente di nuovo
    await scheduler.tick(new Date('2026-11-30T02:02:00.000Z'));
    expect(jobs.filter((job) => job.organizationId === org)).toHaveLength(1);
    const run = await findBackupRun(db, org, queued[0]?.runId as string);
    expect(run).toMatchObject({ origin: 'scheduled', scheduledFor: '2026-11-30', settingsVersionId: settings.id });
    // la copia del turno riesce (a mano qui): la prova è dovuta (mai una prova riuscita)
    await db.execute(sql`update backup_runs set status = 'running', started_at = ${'2026-11-30T02:03:00.000Z'}, lease_until = ${'2026-11-30T02:13:00.000Z'} where id = ${run?.id as string}`);
    await db.execute(sql`update backup_runs set status = 'completed', finished_at = ${'2026-11-30T02:04:00.000Z'}, lease_until = null,
      file_name = 'iconweave-20261130-020300-00000001.iwbk', size_bytes = 10, file_sha256 = ${'b'.repeat(64)},
      key_fingerprint = ${'0'.repeat(16)}, migrations_count = 63, tables_count = 88 where id = ${run?.id as string}`);
    const second = await scheduler.tick(new Date('2026-11-30T02:05:00.000Z'));
    expect(second.queued.filter((item) => item.organizationId === org).map((item) => item.kind)).toEqual(['restore_test']);
    const third = await scheduler.tick(new Date('2026-11-30T02:06:00.000Z'));
    expect(third.queued.filter((item) => item.organizationId === org)).toEqual([]);
    // chiude la prova lasciata in coda (non c'è un consumatore in questa prova)
    await db.execute(sql`update backup_runs set status = 'failed', error_code = 'QUEUE_EXPIRED', finished_at = queued_at where organization_id = ${org} and status = 'queued'`);
    // il giorno dopo il computer si sveglia alle 07:00 di Roma, quattro ore dopo il turno: la copia parte (puntata 100)
    const late = await scheduler.tick(new Date('2026-12-01T06:00:00.000Z'));
    const recovered = late.queued.filter((item) => item.organizationId === org);
    expect(recovered.map((item) => item.kind)).toEqual(['backup']);
    expect(await findBackupRun(db, org, recovered[0]?.runId as string)).toMatchObject({ origin: 'scheduled', scheduledFor: '2026-12-01' });
    await db.execute(sql`update backup_runs set status = 'failed', error_code = 'QUEUE_EXPIRED', finished_at = queued_at where organization_id = ${org} and status = 'queued'`);
  });
});

describe('recupero dell’ultimo turno', () => {
  afterEach(quietAll);
  let n = 0;

  /** Un'azienda con la pianificazione indicata e un giro che non esegue nulla: le righe si chiudono a mano nella prova. */
  async function plan(fields: { enabled?: boolean; dailyTime?: string; restoreTestEveryDays?: number } = {}) {
    n += 1;
    const seeded = await seedOwner(db, { organizationName: `Recupero ${n}`, email: `recupero-${n}@example.test`, fullName: 'R' });
    const org = seeded.organizationId;
    let version = 0;
    const save = async (next: { enabled?: boolean; dailyTime?: string; restoreTestEveryDays?: number }, now = '2026-01-01T00:00:00.000Z') => {
      version += 1;
      await insertBackupSettingsVersion(db, {
        organizationId: org,
        userId: seeded.userId,
        version,
        enabled: next.enabled ?? true,
        dailyTime: next.dailyTime ?? '03:00',
        keepCount: 14,
        restoreTestEveryDays: next.restoreTestEveryDays ?? 7,
        reason: 'Prova',
        now: new Date(now),
      });
    };
    await save(fields);
    const jobs: BackupJob[] = [];
    const send: BackupSend = async (_tx, job) => void jobs.push(job);
    const presence = new FakePresence();
    const scheduler = () => new BackupScheduler({ db, runner: { expire: async () => ({ leaseExpired: 0, queueExpired: 0, systemSlept: 0 }) }, send, logger, presence });
    const tick = async (iso: string) => {
      const { queued } = await scheduler().tick(new Date(iso));
      return queued.filter((item) => item.organizationId === org);
    };
    const runs = async () =>
      [
        ...(await db.execute<{ kind: string; origin: string; status: string; day: string | null }>(sql`
          select kind, origin, status, scheduled_for::text as day from backup_runs where organization_id = ${org} order by queued_at, kind`)),
      ].map((row) => `${row.kind} ${row.origin} ${row.status} ${row.day ?? '-'}`);
    /** Copia chiesta a mano e riuscita all'istante indicato. */
    const manualCopy = async (finishedAt: string) => {
      const now = new Date(Date.parse(finishedAt) - 60_000);
      const run = await insertBackupRun(db, { organizationId: org, kind: 'backup', origin: 'manual', requestedBy: seeded.userId, now });
      if ('conflict' in run) throw new Error('esecuzione già attiva');
      await close(run.row.id, 'completed', finishedAt);
      return run.row.id;
    };
    return { org, user: seeded.userId, save, jobs, scheduler, tick, runs, manualCopy, presence };
  }

  it('il turno della notte si recupera la mattina, poi la prova di ripristino; una volta sola', async () => {
    const p = await plan();
    const [copy] = await p.tick('2026-11-30T08:40:00.000Z');
    expect(await findBackupRun(db, p.org, copy?.runId as string)).toMatchObject({ kind: 'backup', origin: 'scheduled', scheduledFor: '2026-11-30' });
    expect(await p.tick('2026-11-30T08:41:00.000Z')).toEqual([]);
    await close(copy?.runId as string, 'completed', '2026-11-30T08:41:30.000Z');
    const [test] = await p.tick('2026-11-30T08:42:00.000Z');
    expect(await findBackupRun(db, p.org, test?.runId as string)).toMatchObject({ kind: 'restore_test', scheduledFor: '2026-11-30', sourceBackupId: copy?.runId });
    // anche non riuscita, la prova del turno non si ripete
    await close(test?.runId as string, 'failed', '2026-11-30T08:43:00.000Z');
    expect(await p.tick('2026-11-30T20:00:00.000Z')).toEqual([]);
  });

  it('dopo mezzanotte, prima dell’ora di oggi: si recupera il turno di ieri, poi parte quello di oggi', async () => {
    const p = await plan();
    const [copy] = await p.tick('2026-11-30T23:30:00.000Z');
    expect(await findBackupRun(db, p.org, copy?.runId as string)).toMatchObject({ scheduledFor: '2026-11-30' });
    await close(copy?.runId as string, 'completed', '2026-11-30T23:31:00.000Z');
    const [test] = await p.tick('2026-11-30T23:32:00.000Z');
    await close(test?.runId as string, 'failed', '2026-11-30T23:33:00.000Z');
    expect(await p.tick('2026-12-01T01:59:00.000Z')).toEqual([]);
    const [today] = await p.tick('2026-12-01T02:00:00.000Z');
    expect(await findBackupRun(db, p.org, today?.runId as string)).toMatchObject({ kind: 'backup', scheduledFor: '2026-12-01' });
    await close(today?.runId as string, 'failed', '2026-12-01T02:01:00.000Z');
  });

  it('dieci giorni persi ⇒ una copia sola, dell’ultimo turno', async () => {
    const p = await plan({ restoreTestEveryDays: 90 });
    await p.manualCopy('2026-11-20T02:01:00.000Z');
    const [copy] = await p.tick('2026-11-30T09:00:00.000Z');
    await close(copy?.runId as string, 'failed', '2026-11-30T09:01:00.000Z');
    expect(await p.tick('2026-11-30T09:02:00.000Z')).toEqual([]);
    expect(await p.runs()).toEqual(['backup manual completed -', 'backup scheduled failed 2026-11-30']);
  });

  it('copia a mano dopo l’ora del turno ⇒ nessuna copia, ma la prova se dovuta; prima dell’ora ⇒ la copia parte', async () => {
    const after = await plan();
    const manual = await after.manualCopy('2026-11-30T02:30:00.000Z');
    const queued = await after.tick('2026-11-30T09:00:00.000Z');
    expect(queued.map((item) => item.kind)).toEqual(['restore_test']);
    expect(await findBackupRun(db, after.org, queued[0]?.runId as string)).toMatchObject({ sourceBackupId: manual });
    await close(queued[0]?.runId as string, 'failed', '2026-11-30T09:01:00.000Z');
    const before = await plan();
    await before.manualCopy('2026-11-30T01:59:59.000Z');
    const due = await before.tick('2026-11-30T09:00:00.000Z');
    expect(due.map((item) => item.kind)).toEqual(['backup']);
    await close(due[0]?.runId as string, 'failed', '2026-11-30T09:01:00.000Z');
  });

  it('turno non riuscito ⇒ nessun nuovo tentativo fino al turno dopo, e nessuna prova', async () => {
    const p = await plan();
    const [copy] = await p.tick('2026-11-30T02:00:00.000Z');
    await close(copy?.runId as string, 'failed', '2026-11-30T02:01:00.000Z');
    expect((await readBackupScheduleFacts(db, { organizationId: p.org, now: new Date('2026-11-30T12:00:00.000Z') })).turn).toMatchObject({ date: '2026-11-30', state: 'failed', runId: copy?.runId });
    for (const iso of ['2026-11-30T02:02:00.000Z', '2026-11-30T12:00:00.000Z', '2026-12-01T01:59:00.000Z']) expect(await p.tick(iso)).toEqual([]);
    const [next] = await p.tick('2026-12-01T02:00:00.000Z');
    expect(next?.kind).toBe('backup');
    await close(next?.runId as string, 'failed', '2026-12-01T02:01:00.000Z');
  });

  it('risveglio breve: il giro non accoda nulla; da sveglio davvero la copia parte (puntata 107)', async () => {
    const p = await plan();
    p.presence.awake = false;
    for (const iso of ['2026-11-30T03:00:00.000Z', '2026-11-30T03:17:00.000Z', '2026-11-30T03:34:00.000Z']) expect(await p.tick(iso)).toEqual([]);
    expect(await p.runs()).toEqual([]);
    p.presence.awake = true;
    const [copy] = await p.tick('2026-11-30T08:40:00.000Z');
    expect(copy?.kind).toBe('backup');
    await close(copy?.runId as string, 'failed', '2026-11-30T08:41:00.000Z');
  });

  it('copia o prova interrotte dal sonno: il turno resta dovuto e si riprova lo stesso giorno; un errore vero lo chiude', async () => {
    const p = await plan();
    const [first] = await p.tick('2026-11-30T08:40:00.000Z');
    await close(first?.runId as string, 'failed', '2026-11-30T08:45:00.000Z', 'SYSTEM_SLEPT');
    expect((await readBackupScheduleFacts(db, { organizationId: p.org, now: new Date('2026-11-30T09:00:00.000Z') })).turn).toMatchObject({ state: 'due' });
    const [second] = await p.tick('2026-11-30T09:00:00.000Z');
    expect(second?.kind).toBe('backup');
    await close(second?.runId as string, 'completed', '2026-11-30T09:01:00.000Z');
    const [test] = await p.tick('2026-11-30T09:02:00.000Z');
    expect(test?.kind).toBe('restore_test');
    await close(test?.runId as string, 'failed', '2026-11-30T09:03:00.000Z', 'SYSTEM_SLEPT');
    const [again] = await p.tick('2026-11-30T09:04:00.000Z');
    expect(again?.kind).toBe('restore_test');
    await close(again?.runId as string, 'failed', '2026-11-30T09:05:00.000Z', 'RESTORE_FAILED');
    expect(await p.tick('2026-11-30T12:00:00.000Z')).toEqual([]);
    expect(await p.runs()).toEqual([
      'backup scheduled failed 2026-11-30',
      'backup scheduled completed 2026-11-30',
      'restore_test scheduled failed 2026-11-30',
      'restore_test scheduled failed 2026-11-30',
    ]);
  });

  describe('lease scaduto per un sonno lungo (puntata 109)', () => {
    const MIN = 60_000;
    /** Giro con il runner vero (scadenze comprese), l'istanza indicata e la presenza della prova. */
    async function sleepy() {
      const p = await plan();
      const register = async () => (await registerWorkerInstance(db, { now: new Date('2026-11-30T08:00:00.000Z'), codeVersion: null, hostHash: null })).id;
      const mine = await register();
      const other = await register();
      const clock = { at: new Date('2026-11-30T08:40:00.000Z'), now() { return this.at; } };
      const real = runner(config(), { clock, workerInstanceId: mine, presence: p.presence });
      const tick = async () => {
        const result = await new BackupScheduler({ db, runner: real, send: async (_tx, job) => void p.jobs.push(job), logger, presence: p.presence }).tick(clock.now());
        return { expired: result.expired, queued: result.queued.filter((item) => item.organizationId === p.org) };
      };
      /** Copia pianificata accodata e presa in carico dall'istanza indicata (lease di 10 minuti). */
      const start = async (instance: string) => {
        const { queued } = await tick();
        expect(queued.map((item) => item.kind)).toEqual(['backup']);
        const runId = queued[0]?.runId as string;
        await claimBackupRun(db, { organizationId: p.org, runId, now: clock.now(), workerInstanceId: instance });
        return runId;
      };
      const sleepFor = (minutes: number) => {
        const from = clock.at;
        clock.at = new Date(from.getTime() + minutes * MIN);
        p.presence.sleeps.push({ from: new Date(from.getTime() + 5_000), to: clock.at });
      };
      const errorOf = async (runId: string) => (await findBackupRun(db, p.org, runId))?.errorCode ?? null;
      return { p, mine, other, clock, tick, start, sleepFor, errorOf };
    }

    it('propria istanza, sonno di 20 minuti: al risveglio breve aspetta, poi SYSTEM_SLEPT e la copia si riprova lo stesso giorno', async () => {
      const s = await sleepy();
      const first = await s.start(s.mine);
      s.sleepFor(20);
      s.p.presence.awake = false;
      expect((await s.tick()).expired).toEqual({ leaseExpired: 0, queueExpired: 0, systemSlept: 0 });
      expect((await findBackupRun(db, s.p.org, first))?.status).toBe('running');
      s.p.presence.awake = true;
      const { expired, queued } = await s.tick();
      expect(expired).toEqual({ leaseExpired: 0, queueExpired: 0, systemSlept: 1 });
      expect(await s.errorOf(first)).toBe('SYSTEM_SLEPT');
      expect(queued.map((item) => item.kind)).toEqual(['backup']);
      expect(await findBackupRun(db, s.p.org, queued[0]?.runId as string)).toMatchObject({ origin: 'scheduled', scheduledFor: '2026-11-30' });
      expect(logs.some((line) => line.includes('SYSTEM_SLEPT'))).toBe(true);
      await close(queued[0]?.runId as string, 'failed', '2026-11-30T09:01:00.000Z');
    });

    it('propria istanza senza un sonno visto ⇒ LEASE_EXPIRED come prima, e il turno è chiuso', async () => {
      const s = await sleepy();
      const first = await s.start(s.mine);
      s.clock.at = new Date(s.clock.at.getTime() + 11 * MIN);
      expect((await s.tick()).expired).toEqual({ leaseExpired: 1, queueExpired: 0, systemSlept: 0 });
      expect(await s.errorOf(first)).toBe('LEASE_EXPIRED');
      expect((await s.tick()).queued).toEqual([]);
    });

    it('un\'altra istanza, anche con un sonno visto e al risveglio breve ⇒ LEASE_EXPIRED come prima', async () => {
      const s = await sleepy();
      const first = await s.start(s.other);
      s.sleepFor(20);
      s.p.presence.awake = false;
      expect((await s.tick()).expired).toEqual({ leaseExpired: 1, queueExpired: 0, systemSlept: 0 });
      expect(await s.errorOf(first)).toBe('LEASE_EXPIRED');
    });

    it('il rinnovo dopo il risveglio salva la copia: lease di nuovo valido, nulla si chiude', async () => {
      const s = await sleepy();
      const first = await s.start(s.mine);
      s.sleepFor(20);
      s.p.presence.awake = false;
      await s.tick();
      // al risveglio il timer del rinnovo scatta subito (come fa `renewBackupLease` ogni minuto)
      await db.execute(sql`update backup_runs set lease_until = ${new Date(s.clock.at.getTime() + 10 * MIN).toISOString()}::timestamptz where id = ${first}`);
      s.clock.at = new Date(s.clock.at.getTime() + 4 * MIN);
      s.p.presence.awake = true;
      expect((await s.tick()).expired).toEqual({ leaseExpired: 0, queueExpired: 0, systemSlept: 0 });
      expect((await findBackupRun(db, s.p.org, first))?.status).toBe('running');
      await close(first, 'failed', '2026-11-30T09:10:00.000Z');
    });
  });

  it('pianificazione spenta ⇒ nulla; appena accesa con una copia vecchia ⇒ parte subito', async () => {
    const p = await plan({ enabled: false });
    await p.manualCopy('2026-11-21T09:00:00.000Z');
    expect(await p.tick('2026-11-30T09:00:00.000Z')).toEqual([]);
    await p.save({ enabled: true }, '2026-11-30T09:00:30.000Z');
    const [copy] = await p.tick('2026-11-30T09:01:00.000Z');
    expect(copy?.kind).toBe('backup');
    await close(copy?.runId as string, 'failed', '2026-11-30T09:02:00.000Z');
  });

  it.each([
    ['marzo (le 02:30 non esistono)', '2026-03-29', '2026-03-29T01:29:00.000Z', '2026-03-29T01:30:00.000Z', '2026-03-28T01:31:00.000Z'],
    ['ottobre (le 02:30 ci sono due volte)', '2026-10-25', '2026-10-25T00:29:00.000Z', '2026-10-25T00:30:00.000Z', '2026-10-24T00:31:00.000Z'],
  ])('cambio d’ora di %s: un turno solo', async (_name, day, before, at, previousCopy) => {
    const p = await plan({ dailyTime: '02:30', restoreTestEveryDays: 90 });
    await p.manualCopy(previousCopy);
    // la prova di ieri non interessa qui: la si chiude se il giro la chiede
    for (const item of await p.tick(before)) {
      expect(item.kind).toBe('restore_test');
      await close(item.runId, 'failed', before);
    }
    const [copy] = await p.tick(at);
    expect(await findBackupRun(db, p.org, copy?.runId as string)).toMatchObject({ kind: 'backup', scheduledFor: day });
    await close(copy?.runId as string, 'failed', at);
    expect(await p.tick(new Date(Date.parse(at) + 3_600_000).toISOString())).toEqual([]);
  });

  it('due giri insieme ⇒ una sola esecuzione e un solo lavoro', async () => {
    const p = await plan();
    const now = new Date('2026-11-30T09:00:00.000Z');
    await Promise.all([p.scheduler().tick(now), p.scheduler().tick(now)]);
    expect(p.jobs.filter((job) => job.organizationId === p.org)).toHaveLength(1);
    expect(await p.runs()).toEqual(['backup scheduled queued 2026-11-30']);
    await close(p.jobs[0]?.runId as string, 'failed', '2026-11-30T09:01:00.000Z');
  });

  it('altra azienda: la sua copia non copre il mio turno, e con la sua in corso il mio resta dovuto fino al giro dopo', async () => {
    const mine = await plan();
    const other = await plan({ enabled: false });
    await other.manualCopy('2026-11-30T08:00:00.000Z');
    const running = await insertBackupRun(db, { organizationId: other.org, kind: 'backup', origin: 'manual', requestedBy: other.user, now: new Date('2026-11-30T08:59:00.000Z') });
    if ('conflict' in running) throw new Error('esecuzione già attiva');
    expect(await mine.tick('2026-11-30T09:00:00.000Z')).toEqual([]);
    expect(await mine.runs()).toEqual([]);
    await close(running.row.id, 'failed', '2026-11-30T09:00:30.000Z');
    const [copy] = await mine.tick('2026-11-30T09:01:00.000Z');
    expect(copy?.kind).toBe('backup');
    await close(copy?.runId as string, 'failed', '2026-11-30T09:02:00.000Z');
  });
});
