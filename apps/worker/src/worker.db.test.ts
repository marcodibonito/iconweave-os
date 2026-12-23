import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import {
  CALENDAR_QUEUED_EXPIRY_SECONDS,
  CALENDAR_RUN_STALE_SECONDS,
  FIC_IMPORT_QUEUE,
  FIC_QUEUED_EXPIRY_SECONDS,
  FIC_RUN_STALE_SECONDS,
  SCHEDULED_READS_QUEUE,
} from '@iconweave/contracts';
import { and, createDatabase, enqueueCalendarSyncRun, enqueueImportRun, eq, schema, seedOwner, sql } from '@iconweave/database';
import { createTestDatabase, type TestDatabase } from '@iconweave/database/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { reauthorizationRecord, writeCredentialsFile } from '@iconweave/integrations';
import { FakeFattureInCloud, FakeGoogleCalendar, issuedDocument } from '@iconweave/integrations/testing';
import { PgBoss } from 'pg-boss';
import { sendCalendarInTransaction } from './calendar/queue.js';
import { sendInTransaction } from './fic/queue.js';
import { CALENDAR_CREDENTIALS, grantCalendar } from './testing/calendar-bench.js';
import { FAKE_COMPANY, FAKE_TOKEN, grantFicReads } from './testing/fic-bench.js';
import { WorkerModule } from './worker.module.js';

// Il worker apre la connessione all'avvio e la chiude all'arresto (PostgreSQL reale, database usa e getta).
let testDb: TestDatabase;
let observer: ReturnType<typeof createDatabase>;

// Solo connessioni client: l'autovacuum di PostgreSQL può passare su questo database e non è una connessione del worker.
async function workerConnections(): Promise<number> {
  const name = new URL(testDb.url).pathname.slice(1);
  const [row] = await observer.db.execute<{ n: number }>(
    sql`select count(*)::int as n from pg_stat_activity where datname = ${name} and pid <> pg_backend_pid() and backend_type = 'client backend'`,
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
    const [started] = await observer.db.execute<{ n: number }>(sql`select count(*)::int as n from worker_instances where stopped_at is null`);
    expect(started?.n).toBe(1);
    await app.close();
    expect(await workerConnections()).toBe(0);
    // arresto ordinato (puntata 65): l'istanza si è segnata ferma prima di chiudere la coda
    const [stopped] = await observer.db.execute<{ open: number; closed: number }>(
      sql`select count(*) filter (where stopped_at is null)::int as open, count(*) filter (where stopped_at is not null)::int as closed from worker_instances`,
    );
    expect(stopped).toEqual({ open: 0, closed: 1 });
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

describe('strade dei modelli', () => {
  it('all\'avvio dichiara per ogni azienda le strade configurate, scrivendo solo se cambiano; nessun valore salvato', async () => {
    // File delle credenziali di ChatGPT in una cartella temporanea (mai quello vero del proprietario): qui non esiste.
    const chatgptDir = await mkdtemp(join(tmpdir(), 'iconweave-worker-db-'));
    const chatgptFile = join(chatgptDir, 'iconweave', 'chatgpt-credentials.json');
    const seeded = await seedOwner(observer.db, { organizationName: 'Azienda modelli', email: 'modelli@example.test', fullName: 'M' });
    const routes = async () =>
      observer.db
        .select()
        .from(schema.modelProviderStatus)
        .where(eq(schema.modelProviderStatus.organizationId, seeded.organizationId))
        .orderBy(schema.modelProviderStatus.route);
    const start = async (env: Record<string, string>) => {
      const app = await NestFactory.createApplicationContext(
        WorkerModule.register({ databaseUrl: testDb.url, env: { FIC_IMPORT_SCHEDULE: 'off', CHATGPT_CREDENTIALS_FILE: chatgptFile, ...env } }),
        { logger: false },
      );
      await app.init();
      await app.close();
    };
    await start({});
    const first = await routes();
    expect(first.map((r) => [r.route, r.configured, r.endpoints])).toEqual([
      ['anthropic_api', false, []],
      ['anthropic_bedrock', false, []],
      ['lmstudio', false, []],
      ['openai', false, []],
      ['openai_chatgpt', false, []],
      ['openrouter', false, []],
    ]);
    await start({});
    expect((await routes()).map((r) => r.declaredAt)).toEqual(first.map((r) => r.declaredAt));
    await start({ ANTHROPIC_API_KEY: 'chiave-finta-solo-per-le-prove' });
    const second = await routes();
    expect(second.map((r) => [r.route, r.configured])).toEqual([
      ['anthropic_api', true],
      ['anthropic_bedrock', false],
      ['lmstudio', false],
      ['openai', false],
      ['openai_chatgpt', false],
      ['openrouter', false],
    ]);
    expect(second[1]?.declaredAt).toBe(first[1]?.declaredAt);
    expect(JSON.stringify(second)).not.toContain('chiave-finta');
    // OpenAI solo globale, poi anche europeo; LM Studio solo locale (un host diverso fa rifiutare la strada)
    await start({ OPENAI_API_KEY: 'chiave-finta-solo-per-le-prove', LMSTUDIO_BASE_URL: 'http://192.168.1.20:1234/v1' });
    const third = await routes();
    expect(third.map((r) => [r.route, r.configured, r.endpoints])).toEqual([
      ['anthropic_api', false, []],
      ['anthropic_bedrock', false, []],
      ['lmstudio', false, []],
      ['openai', true, ['global']],
      ['openai_chatgpt', false, []],
      ['openrouter', false, []],
    ]);
    await start({
      OPENAI_API_KEY: 'chiave-finta-solo-per-le-prove',
      OPENAI_EU_API_KEY: 'chiave-finta-europea',
      OPENROUTER_API_KEY: 'chiave-finta-solo-per-le-prove',
      LMSTUDIO_BASE_URL: 'http://127.0.0.1:1234/v1',
    });
    const fourth = await routes();
    expect(fourth.map((r) => [r.route, r.configured, r.endpoints])).toEqual([
      ['anthropic_api', false, []],
      ['anthropic_bedrock', false, []],
      ['lmstudio', true, []],
      ['openai', true, ['eu', 'global']],
      ['openai_chatgpt', false, []],
      ['openrouter', true, ['eu', 'global']],
    ]);
    expect(JSON.stringify(fourth)).not.toContain('chiave-finta');
    expect(JSON.stringify(fourth)).not.toContain('127.0.0.1');
    // ChatGPT con l'abbonamento: file valido ⇒ configurata; da riautorizzare ⇒ dichiarata così; mai token nel database
    const valid = {
      email: 'proprietario@example.test',
      issuer: 'https://auth.openai.com',
      subject: 'utente-opaco-1',
      client_id: 'oaiapp_finto_123',
      ext_agent_host_id: 'urn:uuid:3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b',
      id_token: 'id.token.finto',
      access_token: 'accesso-segreto-finto',
      refresh_token: 'rinnovo-segreto-finto',
      token_type: 'Bearer' as const,
      expires_at: new Date(Date.now() + 3600_000).toISOString(),
      scopes: ['chatgpt.tokens.use.direct', 'openid'],
      saved_at: new Date().toISOString(),
      reauthorization_required: false,
    };
    await writeCredentialsFile(chatgptFile, valid);
    await start({});
    const chatgpt = async () => (await routes()).find((r) => r.route === 'openai_chatgpt');
    expect(await chatgpt()).toMatchObject({ configured: true, reauthorizationRequired: false, endpoints: [] });
    await writeCredentialsFile(chatgptFile, reauthorizationRecord(valid));
    await start({});
    expect(await chatgpt()).toMatchObject({ configured: true, reauthorizationRequired: true });
    expect(JSON.stringify(await routes())).not.toContain('segreto');
    await rm(chatgptDir, { recursive: true, force: true });
    await start({});
    expect(await chatgpt()).toMatchObject({ configured: false, reauthorizationRequired: false });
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
      sql`select count(*)::int as n from pgboss.queue where name in (${FIC_IMPORT_QUEUE}, ${SCHEDULED_READS_QUEUE})`,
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
    expect(service.requests.length).toBe(8); // quattro elenchi di documenti, conti di pagamento (58), categorie delle spese (59), clienti e fornitori (102)
    await sender.stop({ graceful: true });
    await app.close();
  });
});

describe('coda del calendario', () => {
  const waitFor = async (runId: string) => {
    let current: typeof schema.calendarSyncRuns.$inferSelect | undefined;
    for (let i = 0; i < 200; i++) {
      [current] = await observer.db.select().from(schema.calendarSyncRuns).where(eq(schema.calendarSyncRuns.id, runId));
      if (current && current.status !== 'queued' && current.status !== 'running') return current;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return current;
  };
  const enqueue = async (sender: PgBoss, organizationId: string, userId: string) =>
    (
      await enqueueCalendarSyncRun(
        observer.db,
        {
          organizationId,
          trigger: 'manual',
          requestedBy: userId,
          now: new Date(),
          staleSeconds: CALENDAR_RUN_STALE_SECONDS,
          queuedExpirySeconds: CALENDAR_QUEUED_EXPIRY_SECONDS,
        },
        sendCalendarInTransaction(sender),
      )
    ).run;

  it('senza le variabili GCAL_*: nessuna pianificazione; una richiesta a mano chiude «non configurato» senza richieste', async () => {
    const seeded = await seedOwner(observer.db, { organizationName: 'Cal spento', email: 'cal-off@example.test', fullName: 'C' });
    const service = new FakeGoogleCalendar(CALENDAR_CREDENTIALS);
    const app = await NestFactory.createApplicationContext(
      WorkerModule.register({ databaseUrl: testDb.url, env: { FIC_IMPORT_SCHEDULE: 'off', MAIL_IMPORT_SCHEDULE: 'off' }, fetch: service.fetch }),
      { logger: false },
    );
    await app.init();
    const [scheduled] = await observer.db.execute<{ n: number }>(
      sql`select count(*)::int as n from pgboss.schedule where name = ${SCHEDULED_READS_QUEUE}`,
    );
    expect(scheduled?.n).toBe(0);
    const sender = new PgBoss({ connectionString: testDb.url, supervise: false, schedule: false, migrate: false });
    await sender.start();
    const run = await enqueue(sender, seeded.organizationId, seeded.userId);
    expect(await waitFor(run.id)).toMatchObject({ status: 'failed', outcomeCode: 'NOT_CONFIGURED' });
    expect(service.requests).toHaveLength(0);
    await sender.stop({ graceful: true });
    await app.close();
  });

  it('configurato: la richiesta a mano scrive l\'evento, la pianificazione c\'è, dopo un\'importazione si riallinea', async () => {
    const seeded = await seedOwner(observer.db, { organizationName: 'Cal acceso', email: 'cal-on@example.test', fullName: 'C' });
    const clock = { now: () => new Date(), advance: () => undefined, set: () => undefined };
    await grantFicReads({ db: observer.db, clock }, seeded.organizationId, seeded.userId);
    await grantCalendar({ db: observer.db, clock }, seeded.organizationId, seeded.userId);
    const now = new Date().toISOString();
    await observer.db.insert(schema.deadlines).values({
      organizationId: seeded.organizationId,
      kind: 'manual',
      title: 'Rinnovo',
      dueOn: '2026-12-01',
      createdAt: now,
      updatedAt: now,
    });
    const calendar = new FakeGoogleCalendar(CALENDAR_CREDENTIALS);
    const fic = new FakeFattureInCloud({ token: FAKE_TOKEN, companyId: FAKE_COMPANY }).put('issued', issuedDocument({ id: 7 }));
    const fetch = (input: string, init: RequestInit) =>
      input.startsWith(calendar.apiBaseUrl) || (input.startsWith(calendar.tokenUrl) && String(init.body).includes(CALENDAR_CREDENTIALS.clientId))
        ? calendar.fetch(input, init)
        : fic.fetch(input, init);
    const app = await NestFactory.createApplicationContext(
      WorkerModule.register({
        databaseUrl: testDb.url,
        env: {
          FIC_ACCESS_TOKEN: FAKE_TOKEN,
          FIC_COMPANY_ID: FAKE_COMPANY,
          FIC_IMPORT_SCHEDULE: 'off',
          MAIL_IMPORT_SCHEDULE: 'off',
          GCAL_CLIENT_ID: CALENDAR_CREDENTIALS.clientId,
          GCAL_CLIENT_SECRET: CALENDAR_CREDENTIALS.clientSecret,
          GCAL_REFRESH_TOKEN: CALENDAR_CREDENTIALS.refreshToken,
          GCAL_CALENDAR_ID: CALENDAR_CREDENTIALS.calendarId,
        },
        fetch,
      }),
      { logger: false },
    );
    await app.init();
    const [scheduled] = await observer.db.execute<{ n: number }>(
      sql`select count(*)::int as n from pgboss.schedule where name = ${SCHEDULED_READS_QUEUE}`,
    );
    expect(scheduled?.n).toBe(1);
    const sender = new PgBoss({ connectionString: testDb.url, supervise: false, schedule: false, migrate: false });
    await sender.start();
    const run = await enqueue(sender, seeded.organizationId, seeded.userId);
    expect(await waitFor(run.id)).toMatchObject({ status: 'completed', eventsCreated: 1 });
    expect(calendar.activeEvents).toHaveLength(1);

    const { run: imported } = await enqueueImportRun(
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
    let after: typeof schema.calendarSyncRuns.$inferSelect | undefined;
    for (let i = 0; i < 200 && !after; i++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      [after] = await observer.db
        .select()
        .from(schema.calendarSyncRuns)
        .where(and(eq(schema.calendarSyncRuns.organizationId, seeded.organizationId), eq(schema.calendarSyncRuns.trigger, 'import')));
    }
    const [importRow] = await observer.db.select().from(schema.importRuns).where(eq(schema.importRuns.id, imported.id));
    expect(importRow?.status).toBe('completed');
    expect(after).toBeDefined();
    // La rata importata ha creato una scadenza d'incasso: la sincronizzazione dopo l'importazione la porta sul calendario.
    expect(await waitFor(after!.id)).toMatchObject({ status: 'completed' });
    expect(calendar.activeEvents.length).toBeGreaterThanOrEqual(1);
    await sender.stop({ graceful: true });
    await app.close();
    expect(await workerConnections()).toBe(0);
  });
});

describe('letture pianificate', () => {
  it('turno perso: il giro del worker importa le fatture, poi il calendario si riallinea; le vecchie pianificazioni spariscono', async () => {
    const seeded = await seedOwner(observer.db, { organizationName: 'Risveglio', email: 'risveglio@example.test', fullName: 'R' });
    const clock = { now: () => new Date(), advance: () => undefined, set: () => undefined };
    await grantFicReads({ db: observer.db, clock }, seeded.organizationId, seeded.userId);
    await grantCalendar({ db: observer.db, clock }, seeded.organizationId, seeded.userId);
    // ultime letture riuscite dieci giorni fa
    await observer.db.execute(sql`insert into import_runs (organization_id, source, trigger, requested_by, requested_at)
      values (${seeded.organizationId}, 'fatture_in_cloud', 'manual', ${seeded.userId}, now() - interval '10 days')`);
    await observer.db.execute(sql`insert into calendar_sync_runs (organization_id, trigger, requested_by, requested_at)
      values (${seeded.organizationId}, 'manual', ${seeded.userId}, now() - interval '10 days')`);
    const sender = new PgBoss({ connectionString: testDb.url, supervise: false, schedule: false, migrate: false });
    await sender.start();
    await sender.createQueue('mail-import-daily');
    await sender.schedule('mail-import-daily', '30 6 * * *', null, { tz: 'Europe/Rome' });
    await sender.send('mail-import-daily', {});

    const calendar = new FakeGoogleCalendar(CALENDAR_CREDENTIALS);
    const fic = new FakeFattureInCloud({ token: FAKE_TOKEN, companyId: FAKE_COMPANY }).put('issued', issuedDocument({ id: 11 }));
    const fetch = (input: string, init: RequestInit) =>
      input.startsWith(calendar.apiBaseUrl) || (input.startsWith(calendar.tokenUrl) && String(init.body).includes(CALENDAR_CREDENTIALS.clientId))
        ? calendar.fetch(input, init)
        : fic.fetch(input, init);
    const app = await NestFactory.createApplicationContext(
      WorkerModule.register({
        databaseUrl: testDb.url,
        env: {
          FIC_ACCESS_TOKEN: FAKE_TOKEN,
          FIC_COMPANY_ID: FAKE_COMPANY,
          GCAL_CLIENT_ID: CALENDAR_CREDENTIALS.clientId,
          GCAL_CLIENT_SECRET: CALENDAR_CREDENTIALS.clientSecret,
          GCAL_REFRESH_TOKEN: CALENDAR_CREDENTIALS.refreshToken,
          GCAL_CALENDAR_ID: CALENDAR_CREDENTIALS.calendarId,
        },
        fetch,
        // il computer delle prove è sveglio da subito: senza, i lavori pianificati aspetterebbero tre minuti (puntata 107)
        awakeMinMinutes: 0,
      }),
      { logger: false },
    );
    await app.init();
    const [old] = await observer.db.execute<{ n: number }>(sql`select (select count(*) from pgboss.schedule where name like '%-daily')::int
      + (select count(*) from pgboss.queue where name like '%-daily')::int as n`);
    expect(old?.n).toBe(0);
    // il giro di un minuto, chiesto adesso
    await sender.send(SCHEDULED_READS_QUEUE, {});
    const recovered = async () => {
      const rows = await observer.db.execute<{ trigger: string; status: string }>(sql`
        select trigger, status from import_runs where organization_id = ${seeded.organizationId} and requested_at > now() - interval '1 day'
        union all
        select trigger, status from calendar_sync_runs where organization_id = ${seeded.organizationId} and requested_at > now() - interval '1 day'`);
      return [...rows].map((row) => `${row.trigger}:${row.status}`);
    };
    for (let i = 0; i < 300 && (await recovered()).filter((row) => row.endsWith(':completed')).length < 2; i++) await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await recovered()).toEqual(['schedule:completed', 'import:completed']);
    await sender.stop({ graceful: true });
    await app.close();
  }, 60_000);
});
