import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CALENDAR_OUTCOME_CODES, IMPORT_OUTCOME_CODES, MAIL_OUTCOME_CODES } from '@iconweave/contracts';
import { createDatabase, type Database } from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Richiesta mai partita (puntata 112, migrazione 0086) su PostgreSQL reale: i tre CHECK dei codici d'esito accettano
// NOT_SENT, rifiutano ancora un codice ignoto, e ammettono esattamente i codici dei contratti (nessuno in più o in meno).

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;
let org: string;
const T0 = new Date('2026-12-29T08:00:00.000Z');

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 4 });
  db = connection.db;
  closeDb = connection.close;
  const seeded = await seedOwner(db, { organizationName: 'Rete', email: 'rete@example.test', fullName: 'R' });
  org = seeded.organizationId;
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

describe('codici d’esito delle esecuzioni', () => {
  const runs = {
    import_runs: { fields: { source: 'fatture_in_cloud', window_from: '2026-01-01' }, codes: IMPORT_OUTCOME_CODES },
    mail_runs: {
      fields: { purpose: 'leads', window_from: '2026-12-28T08:00:00.000Z', window_to: T0.toISOString(), scan_before: T0.toISOString() },
      codes: MAIL_OUTCOME_CODES,
    },
    calendar_sync_runs: { fields: {}, codes: CALENDAR_OUTCOME_CODES },
  } as const;

  for (const [table, { fields, codes }] of Object.entries(runs)) {
    it(`${table}: NOT_SENT ammesso, un codice ignoto no, e ogni codice dei contratti ammesso`, async () => {
      const insert = (code: string) => sql`insert into ${sql(table)} ${sql({
        organization_id: org, trigger: 'schedule', status: 'failed', outcome_code: code, message: 'Prova',
        requested_at: T0.toISOString(), started_at: T0.toISOString(), finished_at: T0.toISOString(), ...fields,
      } as never)} returning id`;
      await sql`alter table ${sql(table)} disable trigger user`;
      try {
        expect(await rejection(insert('NOT_SENT'))).toBe('accettata');
        expect(await rejection(insert('NOT_SEND'))).toBe(`${table}_outcome_code_ck`);
        for (const code of codes) expect(await rejection(insert(code)), code).toBe('accettata');
      } finally {
        await sql`alter table ${sql(table)} enable trigger user`;
      }
    });
  }
});
