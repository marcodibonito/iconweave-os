import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { claimBackupRun, createDatabase, type Database, failBackupRun, insertBackupRun, insertBackupSettingsVersion, readBackupScheduleFacts } from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Esecuzioni interrotte dal sonno del computer (puntata 107, migrazione 0085) su PostgreSQL reale: i quattro CHECK dei codici
// accettano SYSTEM_SLEPT e rifiutano ancora un codice ignoto; l'indice della copia pianificata del giorno non conta una
// esecuzione interrotta dal sonno, così il turno si riprova; un errore vero chiude il turno come prima.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;
let org: string;
let user: string;
const T0 = new Date('2026-12-22T02:00:00.000Z');

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 4 });
  db = connection.db;
  closeDb = connection.close;
  const seeded = await seedOwner(db, { organizationName: 'Sonno', email: 'sonno@example.test', fullName: 'S' });
  org = seeded.organizationId;
  user = seeded.userId;
});
afterAll(async () => {
  await sql?.end();
  await closeDb?.();
  await testDb?.drop();
});

async function rejection(query: PromiseLike<unknown>): Promise<string> {
  try {
    await query;
  } catch (error) {
    return String((error as { constraint_name?: string }).constraint_name ?? (error as Error).message);
  }
  return 'accettata';
}

describe('codici delle letture', () => {
  const runs = {
    import_runs: { source: 'fatture_in_cloud', window_from: '2026-01-01' },
    mail_runs: { purpose: 'leads', window_from: '2026-12-21T02:00:00.000Z', window_to: T0.toISOString(), scan_before: T0.toISOString() },
    calendar_sync_runs: {},
  } as const;

  for (const [table, fields] of Object.entries(runs)) {
    it(`${table}: SYSTEM_SLEPT ammesso, un codice ignoto no`, async () => {
      const insert = (code: string) => sql`insert into ${sql(table)} ${sql({
        organization_id: org, trigger: 'schedule', status: 'failed', outcome_code: code, message: 'Prova',
        requested_at: T0.toISOString(), started_at: T0.toISOString(), finished_at: T0.toISOString(), ...fields,
      } as never)} returning id`;
      await sql`alter table ${sql(table)} disable trigger user`;
      try {
        expect(await rejection(insert('SYSTEM_SLEPT'))).toBe('accettata');
        expect(await rejection(insert('SYSTEM_SLEEPING'))).toBe(`${table}_outcome_code_ck`);
      } finally {
        await sql`alter table ${sql(table)} enable trigger user`;
      }
    });
  }
});

describe('backup', () => {
  async function settings() {
    const row = await insertBackupSettingsVersion(db, {
      organizationId: org, userId: user, version: 1, enabled: true, dailyTime: '03:00', keepCount: 14, restoreTestEveryDays: 7, reason: 'Prova', now: new Date('2026-12-01T00:00:00.000Z'),
    });
    return row.id;
  }
  async function scheduled(settingsVersionId: string, now: Date) {
    return insertBackupRun(db, { organizationId: org, kind: 'backup', origin: 'scheduled', scheduledFor: '2026-12-22', settingsVersionId, now });
  }
  async function fail(runId: string, now: Date, errorCode: 'SYSTEM_SLEPT' | 'DUMP_FAILED') {
    await claimBackupRun(db, { organizationId: org, runId, now });
    expect(await failBackupRun(db, { organizationId: org, runId, now: new Date(now.getTime() + 60_000), errorCode })).toBe(true);
  }

  it('codice ammesso dal CHECK, un codice ignoto no', async () => {
    const run = await insertBackupRun(db, { organizationId: org, kind: 'backup', origin: 'manual', requestedBy: user, now: T0 });
    if ('conflict' in run) throw new Error('esecuzione già attiva');
    await claimBackupRun(db, { organizationId: org, runId: run.row.id, now: T0 });
    expect(await rejection(sql`update backup_runs set status = 'failed', error_code = 'SLEPT', finished_at = ${T0}, lease_until = null where id = ${run.row.id}`)).toBe('backup_runs_error_ck');
    expect(await failBackupRun(db, { organizationId: org, runId: run.row.id, now: T0, errorCode: 'SYSTEM_SLEPT' })).toBe(true);
  });

  it('turno del giorno: dopo un sonno si riprova, dopo un errore vero no', async () => {
    const version = await settings();
    const first = await scheduled(version, new Date('2026-12-22T08:00:00.000Z'));
    if ('conflict' in first) throw new Error('prima copia rifiutata');
    await fail(first.row.id, new Date('2026-12-22T08:00:00.000Z'), 'SYSTEM_SLEPT');
    expect((await readBackupScheduleFacts(db, { organizationId: org, now: new Date('2026-12-22T08:10:00.000Z') })).turn).toMatchObject({ state: 'due' });
    const second = await scheduled(version, new Date('2026-12-22T08:10:00.000Z'));
    if ('conflict' in second) throw new Error('il turno interrotto dal sonno non si riprova');
    await fail(second.row.id, new Date('2026-12-22T08:10:00.000Z'), 'DUMP_FAILED');
    expect((await readBackupScheduleFacts(db, { organizationId: org, now: new Date('2026-12-22T08:20:00.000Z') })).turn).toMatchObject({ state: 'failed', runId: second.row.id });
    expect(await scheduled(version, new Date('2026-12-22T08:20:00.000Z'))).toEqual({ conflict: true });
  });
});
