import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BackupJob } from '@iconweave/contracts';
import { backupKeyFingerprint } from '@iconweave/core';
import {
  createDatabase,
  type Database,
  findBackupRun,
  insertBackupRun,
  insertBackupSettingsVersion,
  readBackupStatus,
  seedOwner,
  sql,
} from '@iconweave/database';
import { createTestDatabase, type TestDatabase } from '@iconweave/database/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { inspectBackupConfig, readBackupConfig, type BackupWorkerConfig } from './config.js';
import { BackupScheduler, declareBackupConfig, type BackupSend } from './queue.js';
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
    expect(row?.tablesCount).toBe(88);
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
    expect(checks[1]).toMatchObject({ expected: 88, found: 88 });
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

describe('giro della pianificazione', () => {
  it('accoda la copia del turno una volta, poi la prova se dovuta; nessun recupero fuori dalla finestra', async () => {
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
    const scheduler = new BackupScheduler({ db, runner: { expire: async () => ({ leaseExpired: 0, queueExpired: 0 }) }, send, logger });
    // 02:59 di Roma (01:59 UTC): non ancora
    await scheduler.tick(new Date('2026-11-30T01:59:00.000Z'));
    expect(jobs.filter((job) => job.organizationId === org)).toEqual([]);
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
    // fuori dalla finestra del turno del giorno dopo: nulla
    const late = await scheduler.tick(new Date('2026-12-01T06:00:00.000Z'));
    expect(late.queued.filter((item) => item.organizationId === org)).toEqual([]);
  });
});
