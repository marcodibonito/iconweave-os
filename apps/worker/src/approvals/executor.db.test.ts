import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { APPROVAL_EXECUTION_QUEUE, APPROVAL_EXPIRY_QUEUE } from '@iconweave/contracts';
import { and, asc, createDatabase, type Database, eq, schema, seedOwner, sql } from '@iconweave/database';
import { createTestDatabase, type TestDatabase } from '@iconweave/database/testing';
import {
  changePolicy,
  currentPolicy,
  decideApproval,
  type EnqueueApproved,
  requeueApproval,
  setEmergencyStop,
  ToolGateway,
} from '@iconweave/integrations';
import { FakeProvider, presentIfQueuedForTests } from '@iconweave/integrations/testing';
import { fromDrizzle, PgBoss } from 'pg-boss';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WorkerModule } from '../worker.module.js';
import { ApprovalExecutor } from './executor.js';

// Lavoro che fa ripartire un'azione approvata, su PostgreSQL reale con un fornitore simulato. Il Governor non si
// simula; si sostituiscono solo fornitore e orologio.

/** 48 ore (`APPROVAL_TTL_MS` del Governor, che il worker non importa direttamente). */
const APPROVAL_TTL_MS = 48 * 3_600_000;

let testDb: TestDatabase;
let connection: ReturnType<typeof createDatabase>;
let db: Database;
let org = '';
let user = '';
let otherOrg = '';
let now = new Date('2026-11-13T08:00:00.000Z');
const clock = { now: () => new Date(now) };

beforeAll(async () => {
  testDb = await createTestDatabase();
  connection = createDatabase(testDb.url, { max: 6 });
  db = connection.db;
  const a = await seedOwner(db, { organizationName: 'Approvazioni', email: 'appr@example.test', fullName: 'A' });
  const b = await seedOwner(db, { organizationName: 'Altra', email: 'altra@example.test', fullName: 'B' });
  org = a.organizationId;
  user = a.userId;
  otherOrg = b.organizationId;
  const { version } = await currentPolicy(db, org);
  await changePolicy(db, {
    organizationId: org,
    actor: { kind: 'owner', userId: user },
    expectedVersion: version,
    command: {
      kind: 'grant',
      capability: {
        agentKey: 'cmo',
        operationType: 'mail.message.send',
        maxLevel: 'L2',
        allowedResources: null,
        allowedRecipients: null,
        maxCostCentsPerAction: 0,
        expiresAt: null,
      },
    },
    reason: 'Prova',
    evidence: 'Banco di prova',
    now: clock.now(),
  });
});

afterAll(async () => {
  await connection?.close();
  await testDb?.drop();
});

let sequence = 0;
const emailAction = () => ({
  organizationId: org,
  agentKey: 'cmo',
  logicalActionId: `email-${++sequence}-${Math.random().toString(36).slice(2, 8)}`,
  operationType: 'mail.message.send',
  payload: { mailbox: 'info@example.test', to: ['cliente@example.test'], subject: 'Offerta', body: 'Testo' },
  maxCostCents: 0,
});

function setup() {
  const gmail = new FakeProvider({ name: 'gmail', operations: ['mail.message.send'] });
  const gateway = new ToolGateway({ db, providers: [gmail], executorId: 'worker-prova', clock, leaseMs: 60_000, timeoutMs: 5_000 });
  return { gmail, gateway, executor: new ApprovalExecutor({ db, gateway }) };
}

async function requested(gateway: ToolGateway): Promise<string> {
  const result = await gateway.execute(org, emailAction());
  if (result.status !== 'APPROVAL_REQUIRED') throw new Error(`atteso APPROVAL_REQUIRED, ricevuto ${result.status}`);
  return result.approvalId;
}

async function approve(approvalId: string, enqueue: EnqueueApproved = async () => undefined) {
  await presentIfQueuedForTests(db, approvalId, clock.now());
  const [row] = await db.select().from(schema.approvals).where(eq(schema.approvals.id, approvalId));
  if (!row) throw new Error('consenso non trovato');
  return decideApproval(
    db,
    {
      organizationId: org,
      userId: user,
      approvalId,
      decision: 'approve',
      expectedPayloadHash: row.payloadHash,
      expectedVersion: row.version,
      reason: null,
      now: clock.now(),
    },
    enqueue,
  );
}

const statusOf = async (approvalId: string) =>
  (await db.select({ status: schema.approvals.status, version: schema.approvals.version }).from(schema.approvals).where(eq(schema.approvals.id, approvalId)))[0];

describe('esecuzione di un\'azione approvata', () => {
  it('esegue una volta; la riconsegna (at-least-once) non consuma di nuovo e non richiama il fornitore', async () => {
    const { gmail, gateway, executor } = setup();
    const approvalId = await requested(gateway);
    await approve(approvalId);
    const job = { organizationId: org, approvalId };
    expect(await executor.run(job)).toMatchObject({ status: 'COMPLETED', approvalStatus: 'APPROVED', result: { replayed: false } });
    expect(await executor.run(job)).toMatchObject({ status: 'COMPLETED', approvalStatus: 'CONSUMED', result: { replayed: true } });
    expect(gmail.effects).toHaveLength(1);
    expect(await statusOf(approvalId)).toEqual({ status: 'CONSUMED', version: 3 });
  });

  it("l'azione si ricostruisce dalla richiesta salvata: identificativi del lavoro di un'altra azienda non trovano nulla", async () => {
    const { gmail, gateway, executor } = setup();
    const approvalId = await requested(gateway);
    await approve(approvalId);
    expect(await executor.run({ organizationId: otherOrg, approvalId })).toEqual({ status: 'MISSING', approvalStatus: null });
    expect(await executor.run({ organizationId: org, approvalId: crypto.randomUUID() })).toEqual({ status: 'MISSING', approvalStatus: null });
    expect(gmail.calls).toHaveLength(0);
  });

  it('un consenso in attesa o rifiutato non fa partire nulla', async () => {
    const { gmail, gateway, executor } = setup();
    const pending = await requested(gateway);
    expect(await executor.run({ organizationId: org, approvalId: pending })).toEqual({ status: 'NOT_APPROVED', approvalStatus: 'PENDING' });
    expect(gmail.calls).toHaveLength(0);
  });

  it("arresto di emergenza tra approvazione ed esecuzione: negata, consenso non consumato", async () => {
    const { gmail, gateway, executor } = setup();
    const approvalId = await requested(gateway);
    await approve(approvalId);
    await setEmergencyStop(db, { organizationId: org, userId: user, active: true, reason: 'Prova', now: clock.now() });
    try {
      const outcome = await executor.run({ organizationId: org, approvalId });
      expect(outcome).toMatchObject({ status: 'DENIED', result: { decision: { ruleCode: 'EMERGENCY_STOP' } } });
    } finally {
      await setEmergencyStop(db, { organizationId: org, userId: user, active: false, reason: 'Fine', now: clock.now() });
    }
    expect(await statusOf(approvalId)).toEqual({ status: 'APPROVED', version: 2 });
    expect(gmail.calls).toHaveLength(0);
  });

  it('senza fornitore registrato: consenso non consumato, esito leggibile nell\'audit del consenso', async () => {
    const { gateway } = setup();
    const approvalId = await requested(gateway);
    await approve(approvalId);
    const bare = new ApprovalExecutor({ db, gateway: new ToolGateway({ db, providers: [], executorId: 'w', clock }) });
    expect(await bare.run({ organizationId: org, approvalId })).toEqual({ status: 'PROVIDER_NOT_REGISTERED', approvalStatus: 'APPROVED' });
    expect(await statusOf(approvalId)).toEqual({ status: 'APPROVED', version: 2 });
    const results = await db
      .select({ details: schema.auditEvents.details })
      .from(schema.auditEvents)
      .where(and(eq(schema.auditEvents.approvalId, approvalId), eq(schema.auditEvents.kind, 'action_result')));
    expect(results).toEqual([{ details: { status: 'PROVIDER_NOT_REGISTERED' } }]);
  });

  it('scadenza periodica: segna scaduti i consensi oltre le 48 ore, ripetibile', async () => {
    const { gateway, executor } = setup();
    const approvalId = await requested(gateway);
    await approve(approvalId);
    const later = new Date(clock.now().getTime() + APPROVAL_TTL_MS);
    expect(await executor.expire(later)).toContain(approvalId);
    expect(await executor.expire(later)).toEqual([]);
    expect(await statusOf(approvalId)).toEqual({ status: 'EXPIRED', version: 3 });
    expect(await executor.run({ organizationId: org, approvalId })).toEqual({ status: 'NOT_APPROVED', approvalStatus: 'EXPIRED' });
  });
});

const ledgerRowOf = async (approvalId: string) =>
  (await db.select().from(schema.externalActionLedger).where(eq(schema.externalActionLedger.approvalId, approvalId)))[0];

describe('T05: esito perso dopo l\'effetto su un\'azione approvata', () => {
  it('UNKNOWN; la riconsegna non richiama il fornitore né consuma di nuovo; riconciliazione con prova ⇒ COMPLETED', async () => {
    const { gmail, gateway, executor } = setup();
    const approvalId = await requested(gateway);
    await approve(approvalId);
    gmail.script({ kind: 'throw_after_effect' });
    const job = { organizationId: org, approvalId };

    const first = await executor.run(job);
    expect(first).toMatchObject({ status: 'UNKNOWN', approvalStatus: 'APPROVED', result: { replayed: false } });
    expect(gmail.effects).toHaveLength(1);
    expect(await statusOf(approvalId)).toEqual({ status: 'CONSUMED', version: 3 });
    const row = await ledgerRowOf(approvalId);
    expect(row).toMatchObject({ status: 'UNKNOWN', riskLevel: 'L2', attemptCount: 1 });
    if (!row) throw new Error('riga mancante');

    // riconsegna at-least-once del lavoro `approval-execution`
    for (let i = 0; i < 3; i++) {
      expect(await executor.run(job)).toMatchObject({ status: 'UNKNOWN', approvalStatus: 'CONSUMED', result: { replayed: true, ledgerId: row.id } });
    }
    expect(gmail.calls).toHaveLength(1);
    expect(await statusOf(approvalId)).toEqual({ status: 'CONSUMED', version: 3 });
    expect(await ledgerRowOf(approvalId)).toEqual(row);
    const consumed = await db
      .select({ id: schema.auditEvents.id })
      .from(schema.auditEvents)
      .where(and(eq(schema.auditEvents.approvalId, approvalId), eq(schema.auditEvents.kind, 'approval_consumed')));
    expect(consumed).toHaveLength(1);

    // riconciliazione con prova (il fornitore trova l'effetto per chiave)
    expect(await gateway.reconcile(org, row.id)).toMatchObject({ status: 'COMPLETED', ledgerId: row.id });
    expect(await ledgerRowOf(approvalId)).toMatchObject({ status: 'COMPLETED', remoteOperationId: gmail.effects[0]?.remoteOperationId });
    expect(await executor.run(job)).toMatchObject({ status: 'COMPLETED', approvalStatus: 'CONSUMED', result: { replayed: true } });
    expect(gmail.calls).toHaveLength(1);
    expect(gmail.effects).toHaveLength(1);
  });
});

describe('riconsegna dopo le 48 ore', () => {
  const afterTtl = () => new Date(clock.now().getTime() + APPROVAL_TTL_MS + 1);

  it('riga COMPLETED: la riconsegna è negata (APPROVAL_EXPIRED) e il risultato registrato non cambia', async () => {
    const { gmail, gateway, executor } = setup();
    const approvalId = await requested(gateway);
    await approve(approvalId);
    const job = { organizationId: org, approvalId };
    expect(await executor.run(job)).toMatchObject({ status: 'COMPLETED' });
    const before = await ledgerRowOf(approvalId);
    const saved = now;
    now = afterTtl();
    try {
      expect(await executor.run(job)).toMatchObject({ status: 'DENIED', result: { decision: { ruleCode: 'APPROVAL_EXPIRED' } } });
      expect(await executor.expire(clock.now())).not.toContain(approvalId);
    } finally {
      now = saved;
    }
    expect(await ledgerRowOf(approvalId)).toEqual(before);
    expect(before).toMatchObject({ status: 'COMPLETED' });
    expect(await statusOf(approvalId)).toEqual({ status: 'CONSUMED', version: 3 });
    expect(gmail.calls).toHaveLength(1);
  });

  it('riga UNKNOWN: resta UNKNOWN e non diventa eseguibile; la riconciliazione con prova resta possibile', async () => {
    const { gmail, gateway, executor } = setup();
    const approvalId = await requested(gateway);
    await approve(approvalId);
    gmail.script({ kind: 'throw_after_effect' });
    const job = { organizationId: org, approvalId };
    expect(await executor.run(job)).toMatchObject({ status: 'UNKNOWN' });
    const before = await ledgerRowOf(approvalId);
    if (!before) throw new Error('riga mancante');
    const saved = now;
    now = afterTtl();
    try {
      for (let i = 0; i < 2; i++) {
        expect(await executor.run(job)).toMatchObject({ status: 'DENIED', result: { decision: { ruleCode: 'APPROVAL_EXPIRED' } } });
      }
      expect(await ledgerRowOf(approvalId)).toEqual(before);
      expect(gmail.calls).toHaveLength(1);
      expect(await gateway.reconcile(org, before.id)).toMatchObject({ status: 'COMPLETED' });
    } finally {
      now = saved;
    }
    expect(gmail.calls).toHaveLength(1);
    expect(gmail.effects).toHaveLength(1);
    expect(await statusOf(approvalId)).toEqual({ status: 'CONSUMED', version: 3 });
  });
});

describe("rilancio dell'esecuzione chiesto dal proprietario", () => {
  const stop = (active: boolean) =>
    setEmergencyStop(db, { organizationId: org, userId: user, active, reason: active ? 'Prova' : 'Fine', now: clock.now() });

  /** Lavori accodati (al posto di pg-boss), nella transazione di approvazione e rilancio. */
  function queue() {
    const jobs: { organizationId: string; approvalId: string }[] = [];
    const enqueue: EnqueueApproved = async (_tx, job) => {
      jobs.push(job);
    };
    return { jobs, enqueue };
  }

  const requeue = async (approvalId: string, enqueue: EnqueueApproved) => {
    const current = await statusOf(approvalId);
    if (!current) throw new Error('consenso non trovato');
    return requeueApproval(db, { organizationId: org, userId: user, approvalId, expectedVersion: current.version, now: clock.now() }, enqueue);
  };

  it('approvata con arresto attivo ⇒ negata; arresto tolto e rilancio ⇒ il lavoro riaccodato esegue una volta', async () => {
    const { gmail, gateway, executor } = setup();
    const { jobs, enqueue } = queue();
    const approvalId = await requested(gateway);
    await stop(true);
    try {
      await approve(approvalId, enqueue);
      expect(await executor.run(jobs[0] as { organizationId: string; approvalId: string })).toMatchObject({
        status: 'DENIED',
        result: { decision: { ruleCode: 'EMERGENCY_STOP' } },
      });
    } finally {
      await stop(false);
    }
    // il lavoro si è chiuso: senza rilancio l'azione non riparte da sola
    expect(await statusOf(approvalId)).toEqual({ status: 'APPROVED', version: 2 });
    await requeue(approvalId, enqueue);
    expect(jobs).toEqual([
      { organizationId: org, approvalId },
      { organizationId: org, approvalId },
    ]);
    expect(await statusOf(approvalId)).toEqual({ status: 'APPROVED', version: 2 });
    expect(await executor.run(jobs[1] as { organizationId: string; approvalId: string })).toMatchObject({
      status: 'COMPLETED',
      approvalStatus: 'APPROVED',
      result: { replayed: false },
    });
    expect(gmail.effects).toHaveLength(1);
    expect(await statusOf(approvalId)).toEqual({ status: 'CONSUMED', version: 3 });
    // una riconsegna del primo lavoro dopo l'esecuzione non fa nulla di nuovo
    expect(await executor.run(jobs[0] as { organizationId: string; approvalId: string })).toMatchObject({ status: 'COMPLETED', result: { replayed: true } });
    expect(gmail.calls).toHaveLength(1);
  });

  it('rilancio con arresto ancora attivo ⇒ di nuovo negata, consenso approvato e non consumato', async () => {
    const { gmail, gateway, executor } = setup();
    const { jobs, enqueue } = queue();
    const approvalId = await requested(gateway);
    await approve(approvalId, enqueue);
    await stop(true);
    try {
      expect(await executor.run({ organizationId: org, approvalId })).toMatchObject({ status: 'DENIED' });
      await requeue(approvalId, enqueue);
      expect(await executor.run(jobs[1] as { organizationId: string; approvalId: string })).toMatchObject({
        status: 'DENIED',
        result: { decision: { ruleCode: 'EMERGENCY_STOP' } },
      });
    } finally {
      await stop(false);
    }
    expect(await statusOf(approvalId)).toEqual({ status: 'APPROVED', version: 2 });
    expect(gmail.calls).toHaveLength(0);
  });

  it('rilanci concorrenti e lavori eseguiti in parallelo ⇒ un solo effetto, un solo consumo', async () => {
    const { gmail, gateway, executor } = setup();
    const { jobs, enqueue } = queue();
    const approvalId = await requested(gateway);
    await stop(true);
    try {
      await approve(approvalId, enqueue);
      expect(await executor.run({ organizationId: org, approvalId })).toMatchObject({ status: 'DENIED' });
    } finally {
      await stop(false);
    }
    await Promise.all(Array.from({ length: 4 }, () => requeue(approvalId, enqueue)));
    expect(jobs).toHaveLength(5);
    const outcomes = await Promise.all(jobs.map((job) => executor.run(job)));
    for (const outcome of outcomes) expect(['COMPLETED', 'IN_PROGRESS']).toContain(outcome.status);
    expect(gmail.calls).toHaveLength(1);
    expect(gmail.effects).toHaveLength(1);
    expect(await statusOf(approvalId)).toEqual({ status: 'CONSUMED', version: 3 });
    const consumed = await db
      .select({ id: schema.auditEvents.id })
      .from(schema.auditEvents)
      .where(and(eq(schema.auditEvents.approvalId, approvalId), eq(schema.auditEvents.kind, 'approval_consumed')));
    expect(consumed).toHaveLength(1);
    await expect(requeue(approvalId, enqueue)).rejects.toMatchObject({ code: 'APPROVAL_NOT_REQUEUEABLE' });
    expect(jobs).toHaveLength(5);
  });
});

describe('coda pg-boss', () => {
  it("il lavoro accodato nella transazione dell'approvazione arriva al worker; la scadenza è pianificata", async () => {
    // Il worker vero usa i fornitori veri (con `fetch` finto): l'invio di email non c'è ⇒ il consenso resta APPROVED.
    const { gateway } = setup();
    const approvalId = await requested(gateway);
    const app = await NestFactory.createApplicationContext(
      WorkerModule.register({
        databaseUrl: testDb.url,
        env: { FIC_IMPORT_SCHEDULE: 'off', MAIL_IMPORT_SCHEDULE: 'off', CALENDAR_SYNC_SCHEDULE: 'off' },
        fetch: async () => new Response('nessuna rete nelle prove', { status: 599 }),
      }),
      { logger: false },
    );
    await app.init();
    const sender = new PgBoss({ connectionString: testDb.url, supervise: false, schedule: false, migrate: false });
    await sender.start();
    try {
      const [scheduled] = await db.execute<{ n: number }>(sql`select count(*)::int as n from pgboss.schedule where name = ${APPROVAL_EXPIRY_QUEUE}`);
      expect(scheduled?.n).toBe(1);
      // l'approvazione è stata decisa ora (orologio reale del worker): il consenso è valido
      now = new Date();
      await approve(approvalId, async (tx, job) => {
        await sender.send(APPROVAL_EXECUTION_QUEUE, job, { db: fromDrizzle(tx, sql) });
      });
      let events: { details: unknown }[] = [];
      for (let i = 0; i < 200 && events.length === 0; i++) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        events = await db
          .select({ details: schema.auditEvents.details })
          .from(schema.auditEvents)
          .where(and(eq(schema.auditEvents.approvalId, approvalId), eq(schema.auditEvents.kind, 'action_result')))
          .orderBy(asc(schema.auditEvents.createdAt));
      }
      expect(events).toEqual([{ details: { status: 'PROVIDER_NOT_REGISTERED' } }]);
      expect((await statusOf(approvalId))?.status).toBe('APPROVED');
    } finally {
      now = new Date('2026-11-13T08:00:00.000Z');
      await sender.stop({ graceful: true });
      await app.close();
    }
  });
});

describe('tetto giornaliero: presentazione dalla coda nel controllo periodico', () => {
  it('il giorno dopo presenta in ordine di arrivo fino al tetto; ripetibile; mai una decisione', async () => {
    now = new Date('2026-11-13T08:00:00.000Z');
    const seeded = await seedOwner(db, { organizationName: 'Tetto', email: 'tetto@example.test', fullName: 'T' });
    const target = seeded.organizationId;
    const policyChange = async (command: Parameters<typeof changePolicy>[1]['command']) => {
      const { version } = await currentPolicy(db, target);
      await changePolicy(db, {
        organizationId: target,
        actor: { kind: 'owner', userId: seeded.userId },
        expectedVersion: version,
        command,
        reason: 'Prova',
        evidence: 'Banco di prova',
        now: clock.now(),
      });
    };
    await policyChange({
      kind: 'grant',
      capability: { agentKey: 'cmo', operationType: 'mail.message.send', maxLevel: 'L2', allowedResources: null, allowedRecipients: null, maxCostCentsPerAction: 0, expiresAt: null },
    });
    await policyChange({ kind: 'set_daily_decision_cap', cap: 1 });
    const { gateway, executor } = setup();
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      // un minuto fra una richiesta e l'altra: l'ordine di arrivo è quello di creazione (a parità di istante decide l'id)
      now = new Date(Date.parse('2026-11-13T08:00:00.000Z') + (i + 1) * 60_000);
      const result = await gateway.execute(target, { ...emailAction(), organizationId: target });
      if (result.status !== 'APPROVAL_REQUIRED') throw new Error(result.status);
      ids.push(result.approvalId);
    }
    const presentation = async (id: string) =>
      (await db.select({ p: schema.approvals.presentation, s: schema.approvals.status }).from(schema.approvals).where(eq(schema.approvals.id, id)))[0];
    expect(await presentation(ids[0] as string)).toEqual({ p: 'cap', s: 'PENDING' });
    expect(await presentation(ids[1] as string)).toEqual({ p: null, s: 'PENDING' });
    // stesso giorno: niente; il giorno dopo a Roma (dalle 23:00 UTC): la seconda, una volta sola
    expect((await executor.present(clock.now())).filter((id) => ids.includes(id))).toEqual([]);
    const nextDay = new Date('2026-11-13T23:10:00.000Z');
    expect((await executor.present(nextDay)).filter((id) => ids.includes(id))).toEqual([ids[1]]);
    expect((await executor.present(nextDay)).filter((id) => ids.includes(id))).toEqual([]);
    expect(await presentation(ids[1] as string)).toEqual({ p: 'cap', s: 'PENDING' });
    expect(await presentation(ids[2] as string)).toEqual({ p: null, s: 'PENDING' });
    const [event] = await db
      .select()
      .from(schema.auditEvents)
      .where(and(eq(schema.auditEvents.approvalId, ids[1] as string), eq(schema.auditEvents.kind, 'approval_presented')));
    expect(event).toMatchObject({ actorKind: 'system', details: { presentation: 'cap' } });
  });
});
