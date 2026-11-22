import { and, asc, eq, schema, seedOwner, sql } from '@iconweave/database';
import { PROPOSED_DAILY_DECISION_CAP } from '@iconweave/governor';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  approvalQueueState,
  changePolicy,
  currentPolicy,
  decideApproval,
  expireApprovals,
  type GatewayResult,
  presentApprovalEarly,
  presentQueuedApprovals,
  ToolGateway,
} from '../src/index.js';
import { type Bench, emailAction, fakeProviders, grant, ownerGrant, START, startBench } from './setup.js';

// Tetto giornaliero delle richieste di consenso presentate al proprietario (regola 6), su PostgreSQL reale con
// fornitori simulati: decisione alla nascita sotto il lock per azienda, coda in ordine di arrivo, presentazione nei
// giorni successivi (orologio sostituito), «guarda adesso» del proprietario, nessuna decisione su una richiesta in coda.
// START = 13/11/2026 alle 09:00 a Roma; il giorno dopo a Roma comincia alle 23:00 UTC del 13.

let bench: Bench;
const { approvals, auditEvents } = schema;
const NEXT_DAY = new Date('2026-11-13T23:05:00.000Z');
const DAY_AFTER = new Date('2026-11-14T23:05:00.000Z');

beforeAll(async () => {
  bench = await startBench();
});

afterEach(() => {
  bench.clock.set(START);
});

afterAll(async () => {
  await bench?.close();
});

let orgCount = 0;
/** Azienda nuova con il permesso d'invio dell'agente `cfo`: ogni prova conta il suo tetto. */
async function freshOrg(): Promise<{ org: string; user: string }> {
  orgCount += 1;
  const seeded = await seedOwner(bench.db, { organizationName: `Tetto ${orgCount}`, email: `tetto${orgCount}@example.test`, fullName: 'T' });
  await ownerGrant(bench, seeded.organizationId, seeded.userId, grant({ operationType: 'mail.message.send' }));
  return { org: seeded.organizationId, user: seeded.userId };
}

async function setCap(target: { org: string; user: string }, cap: number, actor: 'owner' | 'agent' = 'owner') {
  const { version } = await currentPolicy(bench.db, target.org);
  return changePolicy(bench.db, {
    organizationId: target.org,
    actor: actor === 'owner' ? { kind: 'owner', userId: target.user } : { kind: 'agent', agentKey: 'cfo' },
    expectedVersion: version,
    command: { kind: 'set_daily_decision_cap', cap },
    reason: 'Prova del tetto',
    evidence: actor === 'owner' ? 'Banco di prova' : null,
    now: bench.clock.now(),
  });
}

function gateway(db = bench.db) {
  return new ToolGateway({ db, providers: Object.values(fakeProviders()), executorId: 'worker-1', clock: bench.clock, leaseMs: 60_000, timeoutMs: 5_000 });
}

async function ask(org: string, gw = gateway()): Promise<string> {
  const result: GatewayResult = await gw.execute(org, emailAction(org));
  if (result.status !== 'APPROVAL_REQUIRED') throw new Error(`esito inatteso: ${result.status}`);
  return result.approvalId;
}

const rowOf = async (id: string) => {
  const [row] = await bench.db.select().from(approvals).where(eq(approvals.id, id));
  if (!row) throw new Error('consenso non trovato');
  return row;
};

const presentedEvents = (id: string) =>
  bench.db
    .select()
    .from(auditEvents)
    .where(and(eq(auditEvents.approvalId, id), eq(auditEvents.kind, 'approval_presented')))
    .orderBy(asc(auditEvents.createdAt));

const decide = (target: { org: string; user: string }, id: string, row: { payloadHash: string; version: number }) =>
  decideApproval(
    bench.db,
    {
      organizationId: target.org,
      userId: target.user,
      approvalId: id,
      decision: 'approve',
      expectedPayloadHash: row.payloadHash,
      expectedVersion: row.version,
      reason: null,
      now: bench.clock.now(),
    },
    async () => undefined,
  );

describe('richiesta alla nascita', () => {
  it('il valore proposto del database coincide con quello del Governor', async () => {
    const target = await freshOrg();
    const rows = await bench.db.execute<{ cap: number }>(sql`select approvals_daily_decision_cap(${target.org}) as cap`);
    expect(rows[0]?.cap).toBe(PROPOSED_DAILY_DECISION_CAP);
  });

  it('senza tetto nella policy: le prime cinque presentate subito, dalla sesta in coda, in attesa e non approvate', async () => {
    const target = await freshOrg();
    const ids: string[] = [];
    for (let i = 0; i < 7; i++) {
      bench.clock.advance(1000);
      ids.push(await ask(target.org));
    }
    const rows = await Promise.all(ids.map(rowOf));
    expect(rows.slice(0, 5).every((r) => r.presentation === 'cap' && r.presentedAt !== null)).toBe(true);
    expect(rows.slice(5).every((r) => r.presentation === null && r.presentedAt === null && r.status === 'PENDING')).toBe(true);
    const [requested] = await bench.db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.approvalId, ids[6] as string), eq(auditEvents.kind, 'approval_requested')));
    expect(requested?.details).toMatchObject({ presentation: null });

    const state = await approvalQueueState(bench.db, target.org, bench.clock.now());
    expect(state).toMatchObject({ today: '2026-11-13', dailyCap: 5, capIsProposed: true, presentedToday: 5, presentedTodayOutsideCap: 0, queued: 2 });
    expect(state.positions.get(ids[5] as string)).toBe(1);
    expect(state.positions.get(ids[6] as string)).toBe(2);

    // una richiesta in coda non si decide e non scade
    const queued = rows[5];
    if (!queued) throw new Error('manca');
    await expect(decide(target, queued.id, queued)).rejects.toMatchObject({ code: 'APPROVAL_NOT_PRESENTED' });
    bench.clock.advance(30 * 24 * 3_600_000);
    await expireApprovals(bench.db, { now: bench.clock.now(), organizationId: target.org });
    expect(await rowOf(queued.id)).toMatchObject({ status: 'PENDING', version: 1, presentedAt: null });
  });

  it('due richieste in corsa con il tetto a 1: ne viene presentata una sola', async () => {
    const target = await freshOrg();
    await setCap(target, 1);
    for (let round = 0; round < 5; round++) {
      const ids = await Promise.all([ask(target.org, gateway(bench.db)), ask(target.org, gateway(bench.db2))]);
      const rows = await Promise.all(ids.map(rowOf));
      expect(rows.filter((r) => r.presentation === 'cap')).toHaveLength(round === 0 ? 1 : 0);
    }
    expect((await approvalQueueState(bench.db, target.org, bench.clock.now())).presentedToday).toBe(1);
  });

  it('un tetto più alto nella policy vale subito; il cambio è un allentamento del proprietario', async () => {
    const target = await freshOrg();
    await expect(setCap(target, 8, 'agent')).rejects.toMatchObject({ code: 'POLICY_LOOSENING_FORBIDDEN' });
    await setCap(target, 2, 'agent');
    const raised = await setCap(target, 3);
    expect(raised).toMatchObject({ changeKind: 'loosening', document: { limits: { dailyDecisionCap: 3 } } });
    const ids = [await ask(target.org), await ask(target.org), await ask(target.org), await ask(target.org)];
    const rows = await Promise.all(ids.map(rowOf));
    expect(rows.map((r) => r.presentation)).toEqual(['cap', 'cap', 'cap', null]);
    expect(await approvalQueueState(bench.db, target.org, bench.clock.now())).toMatchObject({ dailyCap: 3, capIsProposed: false });
  });
});

describe('presentazione dalla coda nei giorni successivi', () => {
  it('in ordine di arrivo fino al tetto del giorno, con l\'audit del sistema; ripetibile', async () => {
    const target = await freshOrg();
    await setCap(target, 2);
    const ids: string[] = [];
    for (let i = 0; i < 7; i++) {
      bench.clock.advance(1000);
      ids.push(await ask(target.org));
    }
    // oggi: due presentate, cinque in coda; lo stesso giorno il controllo non presenta nulla
    expect(await presentQueuedApprovals(bench.db, { now: bench.clock.now(), organizationId: target.org })).toEqual([]);

    // il giorno dopo a Roma: le prime due della coda, una volta sola anche con giri ripetuti e concorrenti
    const [first, second] = await Promise.all([
      presentQueuedApprovals(bench.db, { now: NEXT_DAY, organizationId: target.org }),
      presentQueuedApprovals(bench.db2, { now: NEXT_DAY, organizationId: target.org }),
    ]);
    expect([...(first ?? []), ...(second ?? [])].sort()).toEqual([ids[2], ids[3]].sort());
    expect(await presentQueuedApprovals(bench.db, { now: NEXT_DAY })).not.toContain(ids[4]);
    const promoted = await rowOf(ids[2] as string);
    expect(promoted).toMatchObject({ status: 'PENDING', version: 1, presentation: 'cap', presentedAt: expect.any(String) });
    const events = await presentedEvents(ids[2] as string);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ actorKind: 'system', details: { presentation: 'cap', dailyDecisionCap: 2 } });

    // dopodomani le due successive
    expect(await presentQueuedApprovals(bench.db, { now: DAY_AFTER, organizationId: target.org })).toEqual([ids[4], ids[5]]);
    expect((await approvalQueueState(bench.db, target.org, DAY_AFTER)).queued).toBe(1);

    // una presentata dalla coda si decide come sempre
    bench.clock.set(DAY_AFTER);
    await decide(target, promoted.id, promoted);
    expect(await rowOf(promoted.id)).toMatchObject({ status: 'APPROVED', version: 2 });
  });
});

describe('«guarda adesso» del proprietario', () => {
  it('presenta oltre il tetto senza consumarlo, una volta sola, con l\'audit del proprietario', async () => {
    const target = await freshOrg();
    await setCap(target, 1);
    await ask(target.org);
    const queuedId = await ask(target.org);
    const later = await ask(target.org);
    const row = await rowOf(queuedId);
    await expect(
      presentApprovalEarly(bench.db, { organizationId: target.org, userId: target.user, approvalId: queuedId, expectedVersion: 7, now: bench.clock.now() }),
    ).rejects.toMatchObject({ code: 'APPROVAL_VERSION_CONFLICT' });
    await expect(
      presentApprovalEarly(bench.db, { organizationId: bench.orgB, userId: bench.userB, approvalId: queuedId, expectedVersion: 1, now: bench.clock.now() }),
    ).rejects.toMatchObject({ code: 'APPROVAL_NOT_FOUND' });

    const presented = await presentApprovalEarly(bench.db, {
      organizationId: target.org,
      userId: target.user,
      approvalId: queuedId,
      expectedVersion: row.version,
      now: bench.clock.now(),
    });
    expect(presented).toMatchObject({ presentation: 'owner_early', version: 1, status: 'PENDING' });
    const events = await presentedEvents(queuedId);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ actorKind: 'owner', actorUserId: target.user, details: { presentation: 'owner_early' } });
    await expect(
      presentApprovalEarly(bench.db, { organizationId: target.org, userId: target.user, approvalId: queuedId, expectedVersion: 1, now: bench.clock.now() }),
    ).rejects.toMatchObject({ code: 'APPROVAL_ALREADY_PRESENTED' });

    const state = await approvalQueueState(bench.db, target.org, bench.clock.now());
    expect(state).toMatchObject({ presentedToday: 1, presentedTodayOutsideCap: 1, queued: 1 });
    expect(state.positions.get(later)).toBe(1);

    // ora si decide; l'approvazione non è automatica
    expect(await rowOf(queuedId)).toMatchObject({ status: 'PENDING' });
    await decide(target, queuedId, presented);
    expect(await rowOf(queuedId)).toMatchObject({ status: 'APPROVED' });
    // già decisa ⇒ già presentata
    await expect(
      presentApprovalEarly(bench.db, { organizationId: target.org, userId: target.user, approvalId: queuedId, expectedVersion: 2, now: bench.clock.now() }),
    ).rejects.toMatchObject({ code: 'APPROVAL_ALREADY_PRESENTED' });
  });
});
