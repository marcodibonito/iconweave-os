import { randomUUID } from 'node:crypto';
import type { RetentionJob } from '@iconweave/contracts';
import {
  createDatabase,
  findRetentionRunById,
  insertRetentionRun,
  insertRetentionSettingsVersion,
  registerWorkerInstance,
  seedOwner,
  sql,
  type Database,
} from '@iconweave/database';
import { createTestDatabase, type TestDatabase } from '@iconweave/database/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakePresence } from '../testing/fake-presence.js';
import { RetentionScheduler, type RetentionSend } from './queue.js';
import { RetentionRunner } from './runner.js';

// Pulizia della conservazione su PostgreSQL reale: lotti, tetto per esecuzione con `more_remaining`, parte di sistema
// per le istanze del worker, nessuna pulizia per un'azienda senza impostazioni, giro orario con una pulizia al giorno dopo
// le 03:30 di Roma, scadenze, istanza del worker registrata sulla riga, arresto di emergenza che non ferma la pulizia.

let testDb: TestDatabase;
let connection: ReturnType<typeof createDatabase>;
let db: Database;
const A = { org: '', user: '' };
const B = { org: '', user: '' };
const DAY = 86_400_000;
const logs: string[] = [];
const logger = { log: (m: string) => void logs.push(m), warn: (m: string) => void logs.push(m) };

beforeAll(async () => {
  testDb = await createTestDatabase();
  connection = createDatabase(testDb.url, { max: 3 });
  db = connection.db;
  for (const [target, name] of [[A, 'A'], [B, 'B']] as const) {
    const seeded = await seedOwner(db, { organizationName: `Azienda ${name}`, email: `${name}@example.test`, fullName: name });
    target.org = seeded.organizationId;
    target.user = seeded.userId;
  }
  await insertRetentionSettingsVersion(db, { organizationId: A.org, userId: A.user, version: 1, domainEventsDays: 10, reason: 'Prova', now: new Date() });
});

afterAll(async () => {
  await connection?.close();
  await testDb?.drop();
});

beforeEach(async () => {
  logs.length = 0;
  await db.execute(sql`update retention_runs set status = 'failed', error_code = 'QUEUE_EXPIRED', finished_at = greatest(coalesce(started_at, queued_at), now()), lease_until = null
    where status in ('queued', 'running')`);
});

async function events(org: string, count: number, ageDays: number): Promise<void> {
  const at = new Date(Date.now() - ageDays * DAY).toISOString();
  await db.execute(sql`insert into domain_events (organization_id, topic, entity_type, occurred_at)
    select ${org}, 'approvals', 'approval', ${at}::timestamptz from generate_series(1, ${count})`);
}

async function countEvents(org: string, olderThanDays: number): Promise<number> {
  const [row] = await db.execute<{ n: number }>(sql`select count(*)::int as n from domain_events
    where organization_id = ${org} and occurred_at < now() - make_interval(days => ${olderThanDays})`);
  return row?.n ?? 0;
}

async function manual(org: { org: string; user: string }): Promise<RetentionJob> {
  const [version] = await db.execute<{ id: string }>(sql`select id from retention_settings_versions where organization_id = ${org.org} order by version desc limit 1`);
  const result = await insertRetentionRun(db, { organizationId: org.org, origin: 'manual', requestedBy: org.user, settingsVersionId: version!.id, now: new Date() });
  if ('conflict' in result) throw new Error('pulizia già attiva');
  return { runId: result.row.id };
}

describe('esecuzione', () => {
  it('lotti fino al tetto, poi `more_remaining`; la volta dopo il resto; l’altra azienda non si tocca', async () => {
    await events(A.org, 25, 40);
    await events(A.org, 4, 2);
    await events(B.org, 6, 400);
    const worker = await registerWorkerInstance(db, { now: new Date(), codeVersion: null, hostHash: null });
    const runner = new RetentionRunner({ db, logger, workerInstanceId: worker.id, batchSize: 7, maxRows: 14 });

    const first = await manual(A);
    expect(await runner.run(first)).toEqual({ status: 'completed', deleted: 14, moreRemaining: true });
    const row = await findRetentionRunById(db, first.runId);
    expect(row).toMatchObject({ status: 'completed', domainEventsDeleted: 14, moreRemaining: true, workerInstanceId: worker.id });
    expect(await countEvents(A.org, 10)).toBe(11);

    const second = await manual(A);
    expect(await runner.run(second)).toEqual({ status: 'completed', deleted: 11, moreRemaining: false });
    expect(await countEvents(A.org, 10)).toBe(0);
    // gli eventi recenti e quelli dell'altra azienda restano
    expect(await countEvents(A.org, 1)).toBeGreaterThanOrEqual(4);
    expect(await countEvents(B.org, 10)).toBe(6);
    // una seconda esecuzione dello stesso lavoro non fa nulla
    expect(await runner.run(second)).toEqual({ status: 'skipped' });
    expect(logs.join('\n')).not.toMatch(/insert|delete|select/i);
  });

  it('l’arresto di emergenza non ferma la pulizia', async () => {
    await db.execute(sql`insert into organization_controls (organization_id, emergency_stop_active, last_change_reason, changed_by)
      values (${A.org}, true, 'Prova', ${A.user})
      on conflict (organization_id) do update set emergency_stop_active = true, last_change_reason = 'Prova'`);
    await events(A.org, 3, 30);
    const runner = new RetentionRunner({ db, logger });
    expect(await runner.run(await manual(A))).toMatchObject({ status: 'completed', deleted: 3 });
  });

  it('parte di sistema: istanze chiuse e vecchie tolte, la propria resta', async () => {
    const seen = new Date(Date.now() - 100 * DAY).toISOString();
    const old = randomUUID();
    await db.execute(sql`insert into worker_instances (id, started_at, last_seen_at) values (${old}, ${seen}, ${seen})`);
    const worker = await registerWorkerInstance(db, { now: new Date(), codeVersion: null, hostHash: null });
    const result = await insertRetentionRun(db, { organizationId: null, origin: 'scheduled', scheduledFor: '2026-11-20', now: new Date() });
    if ('conflict' in result) throw new Error('pulizia di sistema già attiva');
    const runner = new RetentionRunner({ db, logger, workerInstanceId: worker.id });
    expect(await runner.run({ runId: result.row.id })).toMatchObject({ status: 'completed', deleted: 1 });
    const left = await db.execute<{ id: string }>(sql`select id from worker_instances where id in (${old}, ${worker.id})`);
    expect(left.map((row) => row.id)).toEqual([worker.id]);
  });

  it('scadenze: in coda da oltre un’ora ⇒ QUEUE_EXPIRED', async () => {
    const [version] = await db.execute<{ id: string }>(sql`select id from retention_settings_versions where organization_id = ${A.org} order by version desc limit 1`);
    const result = await insertRetentionRun(db, { organizationId: A.org, origin: 'manual', requestedBy: A.user, settingsVersionId: version!.id, now: new Date(Date.now() - 2 * 3600_000) });
    if ('conflict' in result) throw new Error('pulizia già attiva');
    const runner = new RetentionRunner({ db, logger });
    expect(await runner.expire()).toMatchObject({ queueExpired: 1 });
    expect(await runner.run({ runId: result.row.id })).toEqual({ status: 'skipped' });
  });
});

describe('giro orario', () => {
  it('risveglio breve del computer: nessuna pulizia accodata (puntata 107)', async () => {
    const sent: RetentionJob[] = [];
    const send: RetentionSend = async (_tx, job) => void sent.push(job);
    const presence = new FakePresence();
    presence.awake = false;
    const scheduler = new RetentionScheduler({ db, runner: new RetentionRunner({ db, logger }), send, logger, presence });
    expect((await scheduler.tick(new Date('2027-01-09T02:30:00.000Z'))).queued).toEqual([]);
    expect(sent).toEqual([]);
  });

  it('prima delle 03:30 di Roma nulla; dopo, una pulizia di sistema e una per azienda con impostazioni, una volta al giorno', async () => {
    const sent: RetentionJob[] = [];
    const send: RetentionSend = async (_tx, job) => void sent.push(job);
    const runner = new RetentionRunner({ db, logger });
    const scheduler = new RetentionScheduler({ db, runner, send, logger });
    expect((await scheduler.tick(new Date('2027-01-10T02:00:00.000Z'))).queued).toEqual([]);
    const tick = await scheduler.tick(new Date('2027-01-10T02:30:00.000Z'));
    expect(tick.day).toBe('2027-01-10');
    expect(tick.queued.map((q) => q.organizationId).sort((a, b) => String(a).localeCompare(String(b)))).toEqual([A.org, null].sort((a, b) => String(a).localeCompare(String(b))));
    expect(sent).toHaveLength(2);
    // B non ha impostazioni: nessuna pulizia
    expect(tick.queued.some((q) => q.organizationId === B.org)).toBe(false);
    // finite le due, il giro successivo dello stesso giorno non ne accoda altre
    const later = new RetentionRunner({ db, logger, clock: { now: () => new Date('2027-01-10T03:00:00.000Z') } });
    for (const job of sent) expect((await later.run(job)).status).toBe('completed');
    expect((await scheduler.tick(new Date('2027-01-10T15:30:00.000Z'))).queued).toEqual([]);
    expect(sent).toHaveLength(2);
  });
});
