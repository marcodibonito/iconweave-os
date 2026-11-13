import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { createDatabase, sql } from '@iconweave/database';
import { createTestDatabase, type TestDatabase } from '@iconweave/database/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WorkerModule } from './worker.module.js';

// Il worker apre la connessione all'avvio e la chiude all'arresto (PostgreSQL reale, database usa e getta).
let testDb: TestDatabase;
let observer: ReturnType<typeof createDatabase>;

async function workerConnections(): Promise<number> {
  const name = new URL(testDb.url).pathname.slice(1);
  const [row] = await observer.db.execute<{ n: number }>(
    sql`select count(*)::int as n from pg_stat_activity where datname = ${name} and pid <> pg_backend_pid()`,
  );
  return row?.n ?? 0;
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  observer = createDatabase(testDb.url, { max: 1 });
});

afterAll(async () => {
  await observer?.close();
  await testDb?.drop();
});

describe('worker e database', () => {
  it('si collega all\'avvio e chiude la connessione all\'arresto', async () => {
    const app = await NestFactory.createApplicationContext(WorkerModule.register(testDb.url), { logger: false });
    await app.init();
    expect(await workerConnections()).toBeGreaterThan(0);
    await app.close();
    expect(await workerConnections()).toBe(0);
  });

  it('con un database irraggiungibile il worker non parte', async () => {
    const url = new URL(testDb.url);
    url.pathname = '/iconweave_inesistente';
    await expect(
      NestFactory.createApplicationContext(WorkerModule.register(url.toString()), { logger: false, abortOnError: false }).then(
        (app) => app.init(),
      ),
    ).rejects.toThrow();
  });
});
