import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import {
  FIC_IMPORT_QUEUE,
  FIC_IMPORT_SCHEDULE_QUEUE,
  FIC_QUEUED_EXPIRY_SECONDS,
  FIC_RUN_STALE_SECONDS,
} from '@iconweave/contracts';
import { createDatabase, enqueueImportRun, eq, schema, seedOwner, sql } from '@iconweave/database';
import { createTestDatabase, type TestDatabase } from '@iconweave/database/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeFattureInCloud, issuedDocument } from '@iconweave/integrations/testing';
import { PgBoss } from 'pg-boss';
import { sendInTransaction } from './fic/queue.js';
import { FAKE_COMPANY, FAKE_TOKEN, grantFicReads } from './testing/fic-bench.js';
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
    const app = await NestFactory.createApplicationContext(WorkerModule.register({ databaseUrl: testDb.url, env: {} }), {
      logger: false,
    });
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

describe('coda delle importazioni', () => {
  it('senza credenziali: parte, crea le code, si ferma pulito', async () => {
    const app = await NestFactory.createApplicationContext(
      WorkerModule.register({ databaseUrl: testDb.url, env: { FIC_IMPORT_SCHEDULE: 'off' } }),
      { logger: false },
    );
    await app.init();
    const [row] = await observer.db.execute<{ n: number }>(
      sql`select count(*)::int as n from pgboss.queue where name in (${FIC_IMPORT_QUEUE}, ${FIC_IMPORT_SCHEDULE_QUEUE})`,
    );
    expect(row?.n).toBe(2);
    await app.close();
    expect(await workerConnections()).toBe(0);
  });

  it('un lavoro accodato come fa l’API viene eseguito dal worker (servizio finto)', async () => {
    const seeded = await seedOwner(observer.db, { organizationName: 'Coda', email: 'coda@example.test', fullName: 'C' });
    await grantFicReads({ db: observer.db, clock: { now: () => new Date(), advance: () => undefined, set: () => undefined } }, seeded.organizationId, seeded.userId);
    const service = new FakeFattureInCloud({ token: FAKE_TOKEN, companyId: FAKE_COMPANY }).put('issued', issuedDocument({ id: 1 }));
    const app = await NestFactory.createApplicationContext(
      WorkerModule.register({
        databaseUrl: testDb.url,
        env: { FIC_ACCESS_TOKEN: FAKE_TOKEN, FIC_COMPANY_ID: FAKE_COMPANY, FIC_IMPORT_SCHEDULE: '0 6 * * *' },
        fetch: service.fetch,
      }),
      { logger: false },
    );
    await app.init();
    const sender = new PgBoss({ connectionString: testDb.url, supervise: false, schedule: false, migrate: false });
    await sender.start();
    const { run } = await enqueueImportRun(
      observer.db,
      {
        organizationId: seeded.organizationId,
        source: 'fatture_in_cloud',
        trigger: 'manual',
        requestedBy: seeded.userId,
        now: new Date(),
        staleSeconds: FIC_RUN_STALE_SECONDS,
        queuedExpirySeconds: FIC_QUEUED_EXPIRY_SECONDS,
      },
      sendInTransaction(sender),
    );
    let status = 'queued';
    for (let i = 0; i < 200 && (status === 'queued' || status === 'running'); i++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      const [current] = await observer.db.select().from(schema.importRuns).where(eq(schema.importRuns.id, run.id));
      status = current?.status ?? 'queued';
    }
    expect(status).toBe('completed');
    expect(service.requests.length).toBe(4);
    await sender.stop({ graceful: true });
    await app.close();
  });
});
