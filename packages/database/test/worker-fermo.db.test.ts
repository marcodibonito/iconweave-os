import { randomBytes, randomUUID } from 'node:crypto';
import { WORKER_LOST_AFTER_MS } from '@iconweave/core';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, type Database, readWorkerStatus, registerWorkerInstance, stopWorkerInstance, touchWorkerInstance } from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Worker fermo (puntata 113, migrazione 0087) su PostgreSQL reale: stato del worker dalle istanze (mai avviato, in
// funzione, fermo, silenzioso), conteggi dei lavori in attesa solo dell'azienda chiesta, eventi di dominio `worker` uno
// per azienda all'avvio e all'arresto ordinato, nessuno al battito.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;
const A = { org: '', user: '', cto: '', cmo: '', ceo: '' };
const B = { org: '', user: '', cto: '', cmo: '', ceo: '' };
const hex = () => randomBytes(32).toString('hex');

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 4 });
  db = connection.db;
  closeDb = connection.close;
  for (const [target, name] of [[A, 'A'], [B, 'B']] as const) {
    const seeded = await seedOwner(db, { organizationName: `Worker ${name}`, email: `worker-${name}@example.test`, fullName: name });
    target.org = seeded.organizationId;
    target.user = seeded.userId;
    const agents = await sql`select id, key from agents where organization_id = ${target.org} and key in ('cto', 'cmo', 'ceo')`;
    target.cto = agents.find((row) => row.key === 'cto')?.id as string;
    target.cmo = agents.find((row) => row.key === 'cmo')?.id as string;
    target.ceo = agents.find((row) => row.key === 'ceo')?.id as string;
  }
});

afterAll(async () => {
  await sql?.end();
  await closeDb?.();
  await testDb?.drop();
});

const workerEvents = async () =>
  (await sql`select organization_id, topic, entity_type, entity_id from domain_events where topic = 'worker' order by id`).map((row) => ({
    org: row.organization_id as string,
    entityType: row.entity_type as string,
    entityId: row.entity_id as string | null,
  }));

type Owner = typeof A;

async function seedWaiting(owner: Owner): Promise<void> {
  await sql`insert into import_runs (organization_id, source, trigger, requested_by) values (${owner.org}, 'fatture_in_cloud', 'manual', ${owner.user})`;
  await sql`insert into mail_runs (organization_id, purpose, trigger, requested_by) values (${owner.org}, 'leads', 'manual', ${owner.user})`;
  await sql`insert into calendar_sync_runs (organization_id, trigger, requested_by) values (${owner.org}, 'manual', ${owner.user})`;
  await sql`insert into agent_reports ${sql({ organization_id: owner.org, agent_id: owner.cto, task_key: 'cto.system_report', requested_by: owner.user })}`;
  await sql`insert into agent_reports ${sql({ organization_id: owner.org, agent_id: owner.ceo, task_key: 'ceo.briefing', requested_by: owner.user })}`;
  const [running] = await sql`select id from agent_reports where organization_id = ${owner.org} and task_key = 'cto.system_report'`;
  await sql`update agent_reports set status = 'running', started_at = now(), lease_until = now() + interval '5 minutes',
    input = '{"schemaVersion":1}'::jsonb, input_hash = ${'a'.repeat(64)} where id = ${running?.id as string}`;
}

/** Consenso dato, non scaduto e non ancora partito (nessuna riga nel registro). */
async function approvedApproval(owner: Owner): Promise<void> {
  const [row] = await sql`insert into approvals ${sql({
    organization_id: owner.org,
    logical_action_id: `email-${randomBytes(4).toString('hex')}`,
    idempotency_key: hex(),
    operation_type: 'mail.message.send',
    provider: 'gmail',
    agent_id: owner.cmo,
    payload: sql.json({ mailbox: 'info@example.test', to: ['cliente@example.test'], subject: 'Offerta', body: 'Testo' }),
    payload_hash: hex(),
    risk_level: 'L2',
    policy_version: 1,
    max_cost_cents: 0,
    requested_at: new Date(Date.now() - 3_600_000),
    presented_at: new Date(Date.now() - 3_600_000),
    presentation: 'urgent',
  })} returning id, version`;
  const decidedAt = new Date(Date.now() - 1_800_000);
  await sql`update approvals set ${sql({
    status: 'APPROVED',
    version: (row?.version as number) + 1,
    decided_by: owner.user,
    decided_at: decidedAt,
    expires_at: new Date(decidedAt.getTime() + 48 * 3_600_000),
  })} where id = ${row?.id as string}`;
}

describe('stato del worker', () => {
  it('mai avviato, poi in funzione, silenzioso oltre la soglia, fermo dopo l\'arresto ordinato', async () => {
    const now = new Date();
    const never = await readWorkerStatus(db, { organizationId: A.org, now });
    expect(never).toMatchObject({ state: 'never', since: null, lastSeenAt: null, codeVersion: null, startsLast24h: 0, lostAfterSeconds: WORKER_LOST_AFTER_MS / 1000 });

    const startedAt = new Date(now.getTime() - 10 * 60_000);
    const { id } = await registerWorkerInstance(db, { now: startedAt, codeVersion: '0087_worker_fermo', hostHash: 'abcdefabcdef' });
    await touchWorkerInstance(db, { id, now: new Date(now.getTime() - 5_000) });
    const running = await readWorkerStatus(db, { organizationId: A.org, now });
    expect(running).toMatchObject({ state: 'running', since: startedAt.toISOString(), codeVersion: '0087_worker_fermo', startsLast24h: 1 });
    expect(JSON.stringify(running)).not.toContain(id);
    expect(JSON.stringify(running)).not.toContain('abcdefabcdef');

    const later = new Date(now.getTime() + WORKER_LOST_AFTER_MS + 10_000);
    const silent = await readWorkerStatus(db, { organizationId: A.org, now: later });
    expect(silent).toMatchObject({ state: 'silent', since: new Date(now.getTime() - 5_000).toISOString() });

    const stoppedAt = new Date(now.getTime() - 1_000);
    await stopWorkerInstance(db, { id, now: stoppedAt });
    const stopped = await readWorkerStatus(db, { organizationId: A.org, now });
    expect(stopped).toMatchObject({ state: 'stopped', since: stoppedAt.toISOString() });
  });

  it('un\'istanza in funzione vince su una più recente già ferma; gli avvii contano nelle 24 ore', async () => {
    const now = new Date(Date.now() + 60_000);
    const { id: old } = await registerWorkerInstance(db, { now: new Date(now.getTime() - 30 * 60_000), codeVersion: 'vecchia', hostHash: null });
    const { id: recent } = await registerWorkerInstance(db, { now: new Date(now.getTime() - 60_000), codeVersion: 'nuova', hostHash: null });
    await touchWorkerInstance(db, { id: old, now });
    await stopWorkerInstance(db, { id: recent, now: new Date(now.getTime() - 30_000) });
    const status = await readWorkerStatus(db, { organizationId: A.org, now });
    expect(status).toMatchObject({ state: 'running', codeVersion: 'vecchia', startsLast24h: 3 });
    await stopWorkerInstance(db, { id: old, now });
  });
});

describe('lavori che aspettano il worker', () => {
  it('solo dell\'azienda chiesta: in coda e in corso per tipo, consensi approvati non partiti', async () => {
    await seedWaiting(A);
    await approvedApproval(A);
    await sql`insert into import_runs (organization_id, source, trigger, requested_by) values (${B.org}, 'fatture_in_cloud', 'manual', ${B.user})`;
    await sql`insert into backup_runs (organization_id, kind, origin, requested_by) values (${B.org}, 'backup', 'manual', ${B.user})`;
    const a = await readWorkerStatus(db, { organizationId: A.org, now: new Date() });
    expect(a.waiting).toEqual({
      imports: { queued: 1, running: 0 },
      mail: { queued: 1, running: 0 },
      calendar: { queued: 1, running: 0 },
      reports: { queued: 1, running: 1 },
      backups: { queued: 0, running: 0 },
      retention: { queued: 0, running: 0 },
      approvedNotStarted: 1,
    });
    const b = await readWorkerStatus(db, { organizationId: B.org, now: new Date() });
    expect(b.waiting).toMatchObject({ imports: { queued: 1, running: 0 }, backups: { queued: 1, running: 0 }, reports: { queued: 0, running: 0 }, approvedNotStarted: 0 });
    const other = await readWorkerStatus(db, { organizationId: randomUUID(), now: new Date() });
    expect(other.waiting.imports).toEqual({ queued: 0, running: 0 });
  });

  it('un consenso scaduto non conta', async () => {
    const later = new Date(Date.now() + 49 * 3_600_000);
    expect((await readWorkerStatus(db, { organizationId: A.org, now: later })).waiting.approvedNotStarted).toBe(0);
  });
});

describe('eventi di dominio `worker` (migrazione 0087)', () => {
  it('uno per azienda all\'avvio e all\'arresto ordinato, nessuno al battito, senza l\'identificativo dell\'istanza', async () => {
    const before = (await workerEvents()).length;
    const now = new Date(Date.now() + 120_000);
    const { id } = await registerWorkerInstance(db, { now, codeVersion: null, hostHash: null });
    const afterStart = (await workerEvents()).slice(before);
    expect(afterStart.map((event) => event.org).sort()).toEqual([A.org, B.org].sort());
    expect(afterStart.every((event) => event.entityType === 'worker_instance' && event.entityId === null)).toBe(true);
    await touchWorkerInstance(db, { id, now: new Date(now.getTime() + 15_000) });
    expect((await workerEvents()).length).toBe(before + 2);
    await stopWorkerInstance(db, { id, now: new Date(now.getTime() + 20_000) });
    expect((await workerEvents()).length).toBe(before + 4);
  });

  it('l\'argomento è ammesso dal CHECK', async () => {
    const [check] = await sql`select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'domain_events_topic_ck'`;
    expect(check?.def as string).toContain("'worker'");
  });
});
