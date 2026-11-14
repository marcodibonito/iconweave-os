import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { LEDGER_VERIFICATION_QUEUE, LEDGER_VERIFICATION_QUEUE_OPTIONS } from '@iconweave/contracts';
import { and, asc, createDatabase, type Database, eq, schema, seedOwner, sql } from '@iconweave/database';
import { createTestDatabase, type TestDatabase } from '@iconweave/database/testing';
import { changePolicy, closeManually, currentPolicy, requestVerification, setEmergencyStop, ToolGateway } from '@iconweave/integrations';
import { FakeProvider } from '@iconweave/integrations/testing';
import { fromDrizzle, PgBoss } from 'pg-boss';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WorkerModule } from '../worker.module.js';
import { LedgerVerifier } from './verifier.js';

// Lavoro di verifica delle azioni incerte, su PostgreSQL reale con un fornitore simulato. Il Governor non si simula;
// si sostituiscono solo fornitore e orologio. ID dal catalogo della baseline (sezione 27).

let testDb: TestDatabase;
let connection: ReturnType<typeof createDatabase>;
let db: Database;
let org = '';
let user = '';
let otherOrg = '';
const clock = { now: () => new Date('2026-11-14T08:00:00.000Z') };

beforeAll(async () => {
  testDb = await createTestDatabase();
  connection = createDatabase(testDb.url, { max: 6 });
  db = connection.db;
  const a = await seedOwner(db, { organizationName: 'Verifiche', email: 'verifiche@example.test', fullName: 'A' });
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
        agentKey: 'cfo',
        operationType: 'calendar.event.create',
        maxLevel: 'L1',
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

function setup(verification: 'supported' | 'inconclusive' | 'unsupported' = 'supported') {
  const calendar = new FakeProvider({ name: 'google-calendar', operations: ['calendar.event.create'], verification });
  const gateway = new ToolGateway({ db, providers: [calendar], executorId: 'worker-prova', clock, leaseMs: 60_000, timeoutMs: 2_000 });
  return { calendar, gateway, verifier: new LedgerVerifier({ db, gateway }) };
}

let sequence = 0;
async function uncertain(gateway: ToolGateway, calendar: FakeProvider, effect = true): Promise<{ ledgerId: string; action: Record<string, unknown> }> {
  calendar.script(effect ? { kind: 'throw_after_effect' } : { kind: 'throw_before_effect' });
  const action = {
    organizationId: org,
    agentKey: 'cfo',
    logicalActionId: `calendar:create:verifica:${++sequence}`,
    operationType: 'calendar.event.create',
    payload: { calendarId: 'calendar:scadenze', title: 'Scadenza', start: '2026-11-20', end: '2026-11-21' },
    maxCostCents: 0,
  };
  const result = await gateway.execute(org, action);
  if (result.status !== 'UNKNOWN') throw new Error(`atteso UNKNOWN, ricevuto ${result.status}`);
  return { ledgerId: result.ledgerId, action };
}

const rowOf = async (id: string) => (await db.select().from(schema.externalActionLedger).where(eq(schema.externalActionLedger.id, id)))[0];
const reconciliations = (id: string) =>
  db
    .select({ details: schema.auditEvents.details, actorKind: schema.auditEvents.actorKind })
    .from(schema.auditEvents)
    .where(and(eq(schema.auditEvents.ledgerId, id), eq(schema.auditEvents.kind, 'reconciliation')))
    .orderBy(asc(schema.auditEvents.createdAt));

describe('verifica presso il fornitore', () => {
  it('T05: la verifica trova la prova ⇒ COMPLETED; la riconsegna (at-least-once) non verifica di nuovo e non riesegue', async () => {
    const { calendar, gateway, verifier } = setup();
    const { ledgerId, action } = await uncertain(gateway, calendar);
    expect(await verifier.run({ organizationId: org, ledgerId })).toMatchObject({ status: 'COMPLETED', evidence: { verification: 'found' } });
    expect(await verifier.run({ organizationId: org, ledgerId })).toMatchObject({ status: 'NOT_RECONCILABLE', current: 'COMPLETED' });
    expect(calendar.verifyCalls).toHaveLength(1);
    expect(calendar.calls).toHaveLength(1);
    expect(await gateway.execute(org, action)).toMatchObject({ status: 'COMPLETED', replayed: true });
    expect(calendar.calls).toHaveLength(1);
    expect(calendar.effects).toHaveLength(1);
    expect(await reconciliations(ledgerId)).toEqual([
      { actorKind: 'system', details: expect.objectContaining({ status: 'COMPLETED', verification: 'found' }) },
    ]);
  });

  it('mancata esecuzione verificata ⇒ FAILED con prova, nessun effetto', async () => {
    const { calendar, gateway, verifier } = setup();
    const { ledgerId } = await uncertain(gateway, calendar, false);
    expect(await verifier.run({ organizationId: org, ledgerId })).toMatchObject({ status: 'FAILED', evidence: { verification: 'absent' } });
    expect(calendar.effects).toHaveLength(0);
  });

  it('T06: non concluso e non verificabile ⇒ resta UNKNOWN, l\'esito è registrato (ripetibile); poi la chiusura a mano è ammessa', async () => {
    for (const verification of ['inconclusive', 'unsupported'] as const) {
      const { calendar, gateway, verifier } = setup(verification);
      const { ledgerId, action } = await uncertain(gateway, calendar);
      const expected = verification === 'inconclusive' ? 'UNKNOWN' : 'VERIFICATION_UNSUPPORTED';
      expect(await verifier.run({ organizationId: org, ledgerId })).toMatchObject({ status: expected });
      expect(await verifier.run({ organizationId: org, ledgerId })).toMatchObject({ status: expected });
      expect(await rowOf(ledgerId)).toMatchObject({ status: 'UNKNOWN', reconciliationEvidence: { verification } });
      expect((await reconciliations(ledgerId)).map((e) => (e.details as { verification: string }).verification)).toEqual([verification, verification]);
      await closeManually(db, {
        organizationId: org,
        userId: user,
        ledgerId,
        outcome: 'occurred',
        checked: 'Calendario dedicato, vista web',
        remoteReference: 'ev-1',
        now: clock.now(),
      });
      expect(await verifier.run({ organizationId: org, ledgerId })).toMatchObject({ status: 'NOT_RECONCILABLE', current: 'COMPLETED' });
      expect(await gateway.execute(org, action)).toMatchObject({ status: 'COMPLETED', replayed: true, manuallyReconciled: true });
      expect(calendar.calls).toHaveLength(1);
    }
  });

  it('identificativi di un\'altra azienda non trovano nulla', async () => {
    const { calendar, gateway, verifier } = setup();
    const { ledgerId } = await uncertain(gateway, calendar);
    expect(await verifier.run({ organizationId: otherOrg, ledgerId })).toEqual({ status: 'MISSING' });
    expect((await rowOf(ledgerId))?.status).toBe('UNKNOWN');
  });

  it('T16: con l\'arresto di emergenza attivo la verifica si fa (è una lettura), le azioni no', async () => {
    const { calendar, gateway, verifier } = setup();
    const { ledgerId } = await uncertain(gateway, calendar);
    await setEmergencyStop(db, { organizationId: org, userId: user, active: true, reason: 'Prova T16', now: clock.now() });
    try {
      expect(await verifier.run({ organizationId: org, ledgerId })).toMatchObject({ status: 'COMPLETED' });
      const fresh = await gateway.execute(org, {
        organizationId: org,
        agentKey: 'cfo',
        logicalActionId: `calendar:create:verifica:${++sequence}`,
        operationType: 'calendar.event.create',
        payload: { calendarId: 'calendar:scadenze', title: 'Altra', start: '2026-11-20', end: '2026-11-21' },
        maxCostCents: 0,
      });
      expect(fresh).toMatchObject({ status: 'DENIED', decision: { ruleCode: 'EMERGENCY_STOP' } });
      expect(calendar.calls).toHaveLength(1);
    } finally {
      await setEmergencyStop(db, { organizationId: org, userId: user, active: false, reason: 'Fine', now: clock.now() });
    }
  });
});

describe('coda pg-boss', () => {
  it('il lavoro accodato con la richiesta arriva al worker e registra l\'esito; una seconda richiesta in coda è rifiutata', async () => {
    // L'azione incerta nasce con il fornitore simulato; la verifica la fa il worker vero, con i suoi fornitori (fetch
    // finto, calendario non configurato): l'esito non è una prova e la riga resta UNKNOWN, con l'esito registrato.
    const { calendar, gateway } = setup();
    const { ledgerId } = await uncertain(gateway, calendar);
    const sender = new PgBoss({ connectionString: testDb.url, supervise: false, schedule: false, migrate: true });
    await sender.start();
    if (!(await sender.getQueue(LEDGER_VERIFICATION_QUEUE))) await sender.createQueue(LEDGER_VERIFICATION_QUEUE, { ...LEDGER_VERIFICATION_QUEUE_OPTIONS });
    const enqueue = async (tx: Parameters<Parameters<Database['transaction']>[0]>[0], job: { organizationId: string; ledgerId: string }) =>
      (await sender.send(LEDGER_VERIFICATION_QUEUE, job, { db: fromDrizzle(tx, sql), singletonKey: job.ledgerId })) !== null;
    try {
      await requestVerification(db, { organizationId: org, userId: user, ledgerId }, enqueue);
      await expect(requestVerification(db, { organizationId: org, userId: user, ledgerId }, enqueue)).rejects.toMatchObject({
        code: 'RECONCILIATION_VERIFICATION_PENDING',
      });
      const app = await NestFactory.createApplicationContext(
        WorkerModule.register({
          databaseUrl: testDb.url,
          env: { FIC_IMPORT_SCHEDULE: 'off', MAIL_IMPORT_SCHEDULE: 'off', CALENDAR_SYNC_SCHEDULE: 'off' },
          fetch: async () => new Response('nessuna rete nelle prove', { status: 599 }),
        }),
        { logger: false },
      );
      await app.init();
      try {
        let events: Awaited<ReturnType<typeof reconciliations>> = [];
        for (let i = 0; i < 200 && events.length === 0; i++) {
          await new Promise((resolve) => setTimeout(resolve, 100));
          events = await reconciliations(ledgerId);
        }
        expect(events).toHaveLength(1);
        expect(['inconclusive', 'unsupported']).toContain((events[0]?.details as { verification: string }).verification);
        expect((await rowOf(ledgerId))?.status).toBe('UNKNOWN');
        // finito il lavoro, se ne può chiedere un altro
        for (let i = 0; i < 50; i++) {
          const pending = await sender.findJobs(LEDGER_VERIFICATION_QUEUE, { key: ledgerId });
          if (pending.every((job) => job.state === 'completed')) break;
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        await requestVerification(db, { organizationId: org, userId: user, ledgerId }, enqueue);
      } finally {
        await app.close();
      }
    } finally {
      await sender.stop({ graceful: true });
    }
    expect(calendar.calls).toHaveLength(1);
  });
});
