import { and, asc, eq, schema } from '@iconweave/database';
import { APPROVAL_TTL_MS } from '@iconweave/governor';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  approvedActionRequest,
  changePolicy,
  currentPolicy,
  decideApproval,
  type EnqueueApproved,
  expireApprovals,
  type GatewayResult,
  requeueApproval,
  revokeApproval,
  setEmergencyStop,
  ToolGateway,
  type ToolGatewayOptions,
} from '../src/index.js';
import {
  type Bench,
  calendarEvent,
  emailAction,
  fakeProviders,
  grant,
  ownerGrant,
  presentIfQueued,
  START,
  startBench,
  uniqueId,
  waitFor,
} from './setup.js';

// Motore delle approvazioni nel Tool Gateway, su PostgreSQL reale con fornitori simulati. Il Governor non si simula.
// ID dei test dal catalogo della baseline (sezione 27): T01, T02, T04, T05, T07.

let bench: Bench;
const { approvals, auditEvents, externalActionLedger: ledger } = schema;

beforeAll(async () => {
  bench = await startBench();
  for (const operationType of ['mail.message.send', 'calendar.event.create']) {
    await ownerGrant(bench, bench.orgA, bench.userA, grant({ operationType }));
  }
});

afterEach(() => {
  bench.clock.set(START);
});

afterAll(async () => {
  await bench?.close();
});

function gateway(providers = fakeProviders(), options: Partial<ToolGatewayOptions> = {}) {
  const gw = new ToolGateway({
    db: bench.db,
    providers: Object.values(providers),
    executorId: 'worker-1',
    clock: bench.clock,
    leaseMs: 60_000,
    timeoutMs: 5_000,
    ...options,
  });
  return { gw, providers };
}

/** Lavori accodati dalle decisioni (al posto di pg-boss): stessa transazione della decisione. */
const queued: { organizationId: string; approvalId: string }[] = [];
const enqueue: EnqueueApproved = async (_tx, job) => {
  queued.push(job);
};

const approvalRow = async (id: string) => {
  const [row] = await bench.db.select().from(approvals).where(eq(approvals.id, id));
  if (!row) throw new Error('consenso non trovato');
  return row;
};

const ledgerRows = (logicalActionId: string) =>
  bench.db.select().from(ledger).where(and(eq(ledger.organizationId, bench.orgA), eq(ledger.logicalActionId, logicalActionId)));

const approvalEvents = (approvalId: string) =>
  bench.db.select().from(auditEvents).where(eq(auditEvents.approvalId, approvalId)).orderBy(asc(auditEvents.createdAt));

function expectStatus<S extends GatewayResult['status']>(result: GatewayResult, status: S): Extract<GatewayResult, { status: S }> {
  expect(result.status).toBe(status);
  return result as Extract<GatewayResult, { status: S }>;
}

/** L'agente chiede l'azione L2: nasce (o si ritrova) la richiesta di consenso. */
async function request(gw: ToolGateway, action = emailAction(bench.orgA)) {
  const result = expectStatus(await gw.execute(bench.orgA, action), 'APPROVAL_REQUIRED');
  await presentIfQueued(bench.db, bench.orgA, bench.userA, result.approvalId, bench.clock.now());
  return { action, approvalId: result.approvalId, result };
}

/** Il proprietario approva sulla versione e sull'impronta lette. */
async function approve(approvalId: string, organizationId = bench.orgA, userId = bench.userA) {
  const row = await approvalRow(approvalId);
  return decideApproval(
    bench.db,
    {
      organizationId,
      userId,
      approvalId,
      decision: 'approve',
      expectedPayloadHash: row.payloadHash,
      expectedVersion: row.version,
      reason: null,
      now: bench.clock.now(),
    },
    enqueue,
  );
}

/** Il lavoro del worker: azione ricostruita dalla richiesta salvata, passata al Gateway con il consenso. */
async function runApproved(gw: ToolGateway, approvalId: string, organizationId = bench.orgA) {
  const action = await approvedActionRequest(bench.db, organizationId, approvalId);
  if (!action) throw new Error('azione approvata non trovata');
  return gw.execute(organizationId, action);
}

describe('T01: richiesta di consenso, nessun effetto senza consenso', () => {
  it('L2 ⇒ APPROVAL_REQUIRED con una richiesta PENDING sul contenuto esatto, audit, nessun ledger, zero chiamate', async () => {
    const { gw, providers } = gateway();
    const { action, approvalId, result } = await request(gw);
    expect(result).toMatchObject({ approvalStatus: 'PENDING', created: true, decision: { level: 'L2' } });
    const row = await approvalRow(approvalId);
    expect(row).toMatchObject({
      organizationId: bench.orgA,
      logicalActionId: action.logicalActionId,
      operationType: 'mail.message.send',
      provider: 'gmail',
      payload: action.payload,
      payloadHash: result.decision.payloadHash,
      idempotencyKey: result.decision.idempotencyKey,
      riskLevel: 'L2',
      policyVersion: (await currentPolicy(bench.db, bench.orgA)).version,
      maxCostCents: 0,
      resource: 'info@example.test',
      recipients: ['cliente@example.test'],
      status: 'PENDING',
      version: 1,
    });
    expect(await ledgerRows(action.logicalActionId)).toEqual([]);
    expect(providers.gmail.calls).toHaveLength(0);
    const events = await approvalEvents(approvalId);
    expect(events.map((e) => e.kind).sort()).toEqual(['approval_requested', 'governor_decision']);
    expect(events.find((e) => e.kind === 'governor_decision')).toMatchObject({ outcome: 'REQUIRE_APPROVAL', ruleCode: 'APPROVAL_REQUIRED' });
    expect(events.find((e) => e.kind === 'approval_requested')).toMatchObject({ actorKind: 'agent', agentKey: 'cfo' });
  });

  it('la stessa azione (riconsegna) ritrova la stessa richiesta, senza crearne un\'altra', async () => {
    const { gw } = gateway();
    const { action, approvalId } = await request(gw);
    const again = await request(gw, structuredClone(action));
    expect(again.approvalId).toBe(approvalId);
    expect(again.result.created).toBe(false);
    const rows = await bench.db.select().from(approvals).where(eq(approvals.logicalActionId, action.logicalActionId));
    expect(rows).toHaveLength(1);
  });

  it("nessuna auto-approvazione: l'agente con l'identificativo di una richiesta in attesa è negato; campi inventati pure", async () => {
    const { gw, providers } = gateway();
    const { action, approvalId } = await request(gw);
    const denied = expectStatus(await gw.execute(bench.orgA, { ...action, approvalId }), 'DENIED');
    expect(denied.decision.ruleCode).toBe('APPROVAL_PENDING');
    const forged = expectStatus(await gw.execute(bench.orgA, { ...action, approvalId, approved: true }), 'DENIED');
    expect(forged.decision.ruleCode).toBe('ATTRIBUTE_INVALID');
    const inPayload = await gw.execute(bench.orgA, { ...action, payload: { ...action.payload, approvalStatus: 'APPROVED' } });
    expect(inPayload.status).toBe('APPROVAL_CONFLICT');
    expect(providers.gmail.calls).toHaveLength(0);
    expect((await approvalRow(approvalId)).status).toBe('PENDING');
  });

  it('un\'azione negata dal Governor non crea richieste; L3 mai richiedibile', async () => {
    const { gw } = gateway();
    const noCapability = emailAction(bench.orgA, { agentKey: 'cmo' });
    expect(expectStatus(await gw.execute(bench.orgA, noCapability), 'DENIED').decision.ruleCode).toBe('CAPABILITY_MISSING');
    const payment = { ...emailAction(bench.orgA), operationType: 'payment.transfer.execute', payload: { beneficiary: 'F', amount: '1.00' } };
    expect(expectStatus(await gw.execute(bench.orgA, payment), 'DENIED').decision.ruleCode).toBe('LEVEL_L3_RESERVED');
    const missing = { ...emailAction(bench.orgA), payload: { mailbox: 'info@example.test', to: ['c@example.test'], subject: 'x' } };
    expect(expectStatus(await gw.execute(bench.orgA, missing), 'DENIED').decision.ruleCode).toBe('ATTRIBUTE_MISSING');
    for (const a of [noCapability, payment, missing]) {
      expect(await bench.db.select().from(approvals).where(eq(approvals.logicalActionId, a.logicalActionId))).toEqual([]);
    }
  });

  it('un consenso su un\'azione L1 è negato (APPROVAL_NOT_APPLICABLE)', async () => {
    const { gw, providers } = gateway();
    const { approvalId } = await request(gw);
    await approve(approvalId);
    const l1 = calendarEvent(bench.orgA, { approvalId });
    expect(expectStatus(await gw.execute(bench.orgA, l1), 'DENIED').decision.ruleCode).toBe('APPROVAL_NOT_APPLICABLE');
    expect(providers.calendar.calls).toHaveLength(0);
  });
});

describe('approvazione ed esecuzione', () => {
  it('approvare accoda, non esegue; il lavoro esegue una volta e consuma il consenso con la prenotazione', async () => {
    const { gw, providers } = gateway();
    const { action, approvalId } = await request(gw);
    const before = queued.length;
    const approved = await approve(approvalId);
    expect(approved).toMatchObject({ status: 'APPROVED', version: 2, decidedBy: bench.userA });
    expect(new Date(approved.expiresAt ?? '').getTime() - bench.clock.now().getTime()).toBe(APPROVAL_TTL_MS);
    expect(queued.slice(before)).toEqual([{ organizationId: bench.orgA, approvalId }]);
    expect(providers.gmail.calls).toHaveLength(0);

    const result = expectStatus(await runApproved(gw, approvalId), 'COMPLETED');
    expect(result).toMatchObject({ replayed: false, decision: { ruleCode: 'ALLOWED_WITH_APPROVAL' } });
    expect(providers.gmail.effects).toHaveLength(1);
    const [row] = await ledgerRows(action.logicalActionId);
    expect(row).toMatchObject({ approvalId, riskLevel: 'L2', status: 'COMPLETED', attemptCount: 1 });
    expect(await approvalRow(approvalId)).toMatchObject({ status: 'CONSUMED', version: 3 });
    const kinds = (await approvalEvents(approvalId)).map((e) => e.kind);
    expect(kinds.filter((k) => k === 'approval_consumed')).toHaveLength(1);
    expect(kinds).toEqual(expect.arrayContaining(['approval_requested', 'approval_approved', 'approval_consumed', 'action_result']));

    // riconsegna dello stesso lavoro: replay del risultato, nessun secondo consumo né chiamata
    expect(await runApproved(gw, approvalId)).toMatchObject({ status: 'COMPLETED', replayed: true });
    expect(providers.gmail.calls).toHaveLength(1);
    expect(await approvalRow(approvalId)).toMatchObject({ status: 'CONSUMED', version: 3 });
  });

  it('se la transazione della decisione non accoda, non resta nessuna decisione', async () => {
    const { gw } = gateway();
    const { approvalId } = await request(gw);
    const row = await approvalRow(approvalId);
    await expect(
      decideApproval(
        bench.db,
        {
          organizationId: bench.orgA,
          userId: bench.userA,
          approvalId,
          decision: 'approve',
          expectedPayloadHash: row.payloadHash,
          expectedVersion: 1,
          reason: null,
          now: bench.clock.now(),
        },
        async () => {
          throw new Error('coda non raggiungibile');
        },
      ),
    ).rejects.toThrow(/coda non raggiungibile/);
    expect(await approvalRow(approvalId)).toMatchObject({ status: 'PENDING', version: 1 });
    expect((await approvalEvents(approvalId)).map((e) => e.kind)).not.toContain('approval_approved');
  });

  it('decisione concorrente sulla stessa versione: una vince, l\'altra è un conflitto di versione', async () => {
    const { gw } = gateway();
    for (let round = 0; round < 10; round++) {
      const { approvalId } = await request(gw);
      const row = await approvalRow(approvalId);
      const base = {
        organizationId: bench.orgA,
        userId: bench.userA,
        approvalId,
        expectedPayloadHash: row.payloadHash,
        expectedVersion: 1,
        now: bench.clock.now(),
      };
      const before = queued.length;
      const results = await Promise.allSettled([
        decideApproval(bench.db, { ...base, decision: 'approve', reason: null }, enqueue),
        decideApproval(bench.db2, { ...base, decision: 'reject', reason: 'No' }, enqueue),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const failed = results.find((r) => r.status === 'rejected');
      expect((failed as PromiseRejectedResult).reason).toMatchObject({ code: 'APPROVAL_VERSION_CONFLICT' });
      const final = await approvalRow(approvalId);
      expect(final.version).toBe(2);
      expect(queued.length - before).toBe(final.status === 'APPROVED' ? 1 : 0);
    }
  });

  it('compare-and-set: impronta o versione diverse ⇒ conflitto; stato non in attesa ⇒ conflitto; rifiuto senza motivo ⇒ errore', async () => {
    const { gw } = gateway();
    const { approvalId } = await request(gw);
    const row = await approvalRow(approvalId);
    const base = {
      organizationId: bench.orgA,
      userId: bench.userA,
      approvalId,
      expectedPayloadHash: row.payloadHash,
      expectedVersion: 1,
      reason: null,
      now: bench.clock.now(),
    };
    await expect(decideApproval(bench.db, { ...base, decision: 'approve', expectedPayloadHash: '0'.repeat(64) }, enqueue)).rejects.toMatchObject({
      code: 'APPROVAL_HASH_MISMATCH',
    });
    await expect(decideApproval(bench.db, { ...base, decision: 'approve', expectedVersion: 2 }, enqueue)).rejects.toMatchObject({
      code: 'APPROVAL_VERSION_CONFLICT',
    });
    await expect(decideApproval(bench.db, { ...base, decision: 'reject', reason: '  ' }, enqueue)).rejects.toMatchObject({
      code: 'APPROVAL_REASON_REQUIRED',
    });
    await decideApproval(bench.db, { ...base, decision: 'reject', reason: 'Non ora' }, enqueue);
    await expect(decideApproval(bench.db, { ...base, decision: 'approve', expectedVersion: 2 }, enqueue)).rejects.toMatchObject({
      code: 'APPROVAL_STATE_CONFLICT',
    });
    expect(await approvalRow(approvalId)).toMatchObject({ status: 'REJECTED', decisionReason: 'Non ora', version: 2 });
  });
});

describe('T02: consenso che non autorizza', () => {
  it('hash modificato ⇒ DENIED APPROVAL_HASH_MISMATCH, consenso intatto, nessun effetto', async () => {
    const { gw, providers } = gateway();
    const { action, approvalId } = await request(gw);
    await approve(approvalId);
    const changed = { ...action, approvalId, payload: { ...action.payload, body: 'Testo diverso' } };
    expect(expectStatus(await gw.execute(bench.orgA, changed), 'DENIED').decision.ruleCode).toBe('APPROVAL_HASH_MISMATCH');
    expect(await approvalRow(approvalId)).toMatchObject({ status: 'APPROVED', version: 2 });
    expect(providers.gmail.calls).toHaveLength(0);
  });

  it('consenso scaduto a 48 ore (orologio sostituito) ⇒ DENIED, non consumato; la scadenza lo segna una volta', async () => {
    const { gw, providers } = gateway();
    const { approvalId } = await request(gw);
    await approve(approvalId);
    bench.clock.advance(APPROVAL_TTL_MS - 1);
    expect(await expireApprovals(bench.db, { now: bench.clock.now() })).not.toContain(approvalId);
    bench.clock.advance(1);
    const denied = expectStatus(await runApproved(gw, approvalId), 'DENIED');
    expect(denied.decision.ruleCode).toBe('APPROVAL_EXPIRED');
    expect(await approvalRow(approvalId)).toMatchObject({ status: 'APPROVED', version: 2 });
    // (anche altri consensi lasciati approvati dalle prove precedenti arrivano alla scadenza nello stesso istante)
    expect(await expireApprovals(bench.db, { now: bench.clock.now(), organizationId: bench.orgA })).toContain(approvalId);
    expect(await expireApprovals(bench.db, { now: bench.clock.now() })).toEqual([]);
    expect(await approvalRow(approvalId)).toMatchObject({ status: 'EXPIRED', version: 3 });
    expect(expectStatus(await runApproved(gw, approvalId), 'DENIED').decision.ruleCode).toBe('APPROVAL_EXPIRED');
    expect((await approvalEvents(approvalId)).filter((e) => e.kind === 'approval_expired')).toHaveLength(1);
    expect(providers.gmail.calls).toHaveLength(0);
  });

  it('un consenso appena dentro le 48 ore si usa', async () => {
    const { gw, providers } = gateway();
    const { approvalId } = await request(gw);
    await approve(approvalId);
    bench.clock.advance(APPROVAL_TTL_MS - 1);
    expect(await runApproved(gw, approvalId)).toMatchObject({ status: 'COMPLETED' });
    expect(providers.gmail.effects).toHaveLength(1);
  });

  it('consenso revocato ⇒ DENIED APPROVAL_REVOKED; la revoca vale solo su APPROVED, con motivo, entro la scadenza', async () => {
    const { gw, providers } = gateway();
    const { approvalId } = await request(gw);
    const revoke = (fields: Partial<Parameters<typeof revokeApproval>[1]> = {}) =>
      revokeApproval(bench.db, {
        organizationId: bench.orgA,
        userId: bench.userA,
        approvalId,
        expectedVersion: 2,
        reason: 'Cambiato idea',
        now: bench.clock.now(),
        ...fields,
      });
    await expect(revoke({ expectedVersion: 1 })).rejects.toMatchObject({ code: 'APPROVAL_STATE_CONFLICT' });
    await approve(approvalId);
    await expect(revoke({ reason: ' ' })).rejects.toMatchObject({ code: 'APPROVAL_REASON_REQUIRED' });
    await expect(revoke({ expectedVersion: 1 })).rejects.toMatchObject({ code: 'APPROVAL_VERSION_CONFLICT' });
    await expect(revoke({ now: new Date(bench.clock.now().getTime() + APPROVAL_TTL_MS) })).rejects.toMatchObject({
      code: 'APPROVAL_STATE_CONFLICT',
    });
    expect(await revoke()).toMatchObject({ status: 'REVOKED', version: 3, revokedBy: bench.userA, revocationReason: 'Cambiato idea' });
    expect(expectStatus(await runApproved(gw, approvalId), 'DENIED').decision.ruleCode).toBe('APPROVAL_REVOKED');
    await expect(revoke({ expectedVersion: 3 })).rejects.toMatchObject({ code: 'APPROVAL_STATE_CONFLICT' });
    expect(providers.gmail.calls).toHaveLength(0);
    expect((await approvalEvents(approvalId)).filter((e) => e.kind === 'approval_revoked')).toMatchObject([
      { actorKind: 'owner', actorUserId: bench.userA, reason: 'Cambiato idea' },
    ]);
  });

  it('un consenso consumato non si revoca e non si riusa per un\'altra azione', async () => {
    const { gw, providers } = gateway();
    const { action, approvalId } = await request(gw);
    await approve(approvalId);
    await runApproved(gw, approvalId);
    await expect(
      revokeApproval(bench.db, {
        organizationId: bench.orgA,
        userId: bench.userA,
        approvalId,
        expectedVersion: 3,
        reason: 'Tardi',
        now: bench.clock.now(),
      }),
    ).rejects.toMatchObject({ code: 'APPROVAL_STATE_CONFLICT' });
    const other = { ...emailAction(bench.orgA), payload: action.payload, approvalId };
    expect(expectStatus(await gw.execute(bench.orgA, other), 'DENIED').decision.ruleCode).toBe('APPROVAL_ACTION_MISMATCH');
    const sameLogicalOtherPayload = { ...action, approvalId, payload: { ...action.payload, subject: 'Altro' } };
    expect(expectStatus(await gw.execute(bench.orgA, sameLogicalOtherPayload), 'DENIED').decision.ruleCode).toBe('APPROVAL_HASH_MISMATCH');
    expect(providers.gmail.calls).toHaveLength(1);
  });

  it('richiesta rifiutata ⇒ DENIED APPROVAL_REJECTED; per chiedere di nuovo serve una nuova azione logica', async () => {
    const { gw, providers } = gateway();
    const { action, approvalId } = await request(gw);
    const row = await approvalRow(approvalId);
    await decideApproval(
      bench.db,
      {
        organizationId: bench.orgA,
        userId: bench.userA,
        approvalId,
        decision: 'reject',
        expectedPayloadHash: row.payloadHash,
        expectedVersion: 1,
        reason: 'Testo da rivedere',
        now: bench.clock.now(),
      },
      enqueue,
    );
    expect(expectStatus(await runApproved(gw, approvalId), 'DENIED').decision.ruleCode).toBe('APPROVAL_REJECTED');
    // la stessa azione logica ritrova la richiesta rifiutata, mai una nuova
    expect((await request(gw, action)).result).toMatchObject({ approvalId, approvalStatus: 'REJECTED', created: false });
    const fresh = await request(gw, { ...action, logicalActionId: uniqueId('email') });
    expect(fresh.approvalId).not.toBe(approvalId);
    expect(providers.gmail.calls).toHaveLength(0);
  });
});

describe('T04: due esecutori con lo stesso consenso', () => {
  it('una prenotazione, un consumo, un solo effetto (20 ripetizioni)', async () => {
    const providers = fakeProviders();
    const { gw: one } = gateway(providers, { executorId: 'worker-1' });
    const { gw: two } = gateway(providers, { db: bench.db2, executorId: 'worker-2' });
    for (let round = 0; round < 20; round++) {
      providers.gmail.script({ kind: 'succeed', delayMs: round % 4 }, { kind: 'succeed', delayMs: round % 4 });
      const { action, approvalId } = await request(one);
      await approve(approvalId);
      const before = providers.gmail.effects.length;
      const results = await Promise.all([runApproved(one, approvalId), runApproved(two, approvalId)]);
      expect(providers.gmail.effects.length - before, `ripetizione ${round}`).toBe(1);
      expect(await ledgerRows(action.logicalActionId)).toHaveLength(1);
      expect(await approvalRow(approvalId)).toMatchObject({ status: 'CONSUMED', version: 3 });
      expect((await approvalEvents(approvalId)).filter((e) => e.kind === 'approval_consumed')).toHaveLength(1);
      expect(results.filter((r) => r.status === 'COMPLETED' && !r.replayed)).toHaveLength(1);
      expect(results.every((r) => r.status === 'COMPLETED' || r.status === 'IN_PROGRESS')).toBe(true);
    }
  });
});

describe('T05: crash dopo l\'effetto e riconsegna con consenso consumato', () => {
  it('UNKNOWN, nessun reinvio, nessun secondo consumo; la riconciliazione porta la prova', async () => {
    const providers = fakeProviders();
    const { gw: crashed } = gateway(providers, { executorId: 'worker-crashed', timeoutMs: 30_000 });
    const { gw: redelivery } = gateway(providers, { db: bench.db2, executorId: 'worker-2' });
    const { action, approvalId } = await request(crashed);
    await approve(approvalId);
    providers.gmail.script({ kind: 'hang', effect: true });
    const inFlight = runApproved(crashed, approvalId);
    await waitFor(() => providers.gmail.calls.length === 1);
    bench.clock.advance(60_001);
    const redelivered = expectStatus(await runApproved(redelivery, approvalId), 'UNKNOWN');
    expect(redelivered.replayed).toBe(false);
    expect((await runApproved(redelivery, approvalId)).status).toBe('UNKNOWN');
    expect(providers.gmail.calls).toHaveLength(1);
    expect(await approvalRow(approvalId)).toMatchObject({ status: 'CONSUMED', version: 3 });
    expect((await approvalEvents(approvalId)).filter((e) => e.kind === 'approval_consumed')).toHaveLength(1);
    providers.gmail.release();
    expect((await inFlight).status).toBe('UNKNOWN');
    const [row] = await ledgerRows(action.logicalActionId);
    expect(await redelivery.reconcile(bench.orgA, row?.id ?? '')).toMatchObject({ status: 'COMPLETED' });
    expect(await runApproved(redelivery, approvalId)).toMatchObject({ status: 'COMPLETED', replayed: true });
    expect(providers.gmail.effects).toHaveLength(1);
  });
});

describe('T07: stessa azione logica, payload diverso', () => {
  it('con una richiesta in attesa ⇒ APPROVAL_CONFLICT, richiesta invariata, nessuna nuova richiesta', async () => {
    const { gw, providers } = gateway();
    const { action, approvalId } = await request(gw);
    const before = await approvalRow(approvalId);
    const changed = { ...action, payload: { ...action.payload, to: ['altro@example.test'] } };
    const conflict = expectStatus(await gw.execute(bench.orgA, changed), 'APPROVAL_CONFLICT');
    expect(conflict).toMatchObject({ approvalId, ledgerId: null });
    expect(await approvalRow(approvalId)).toEqual(before);
    expect(await bench.db.select().from(approvals).where(eq(approvals.logicalActionId, action.logicalActionId))).toHaveLength(1);
    // anche dopo l'approvazione: il contenuto approvato non si sostituisce
    await approve(approvalId);
    expect((await gw.execute(bench.orgA, changed)).status).toBe('APPROVAL_CONFLICT');
    expect(providers.gmail.calls).toHaveLength(0);
  });

  it("un'azione logica già nel ledger (L1) non diventa una richiesta L2", async () => {
    const { gw, providers } = gateway();
    const event = calendarEvent(bench.orgA);
    expect((await gw.execute(bench.orgA, event)).status).toBe('COMPLETED');
    const withAttendees = { ...event, payload: { ...event.payload, attendees: ['cliente@example.test'] } };
    const conflict = expectStatus(await gw.execute(bench.orgA, withAttendees), 'APPROVAL_CONFLICT');
    expect(conflict.approvalId).toBeNull();
    expect(conflict.ledgerId).toBe((await ledgerRows(event.logicalActionId))[0]?.id);
    expect(await bench.db.select().from(approvals).where(eq(approvals.logicalActionId, event.logicalActionId))).toEqual([]);
    expect(providers.calendar.calls).toHaveLength(1);
  });
});

describe('tra approvazione ed esecuzione', () => {
  it("arresto di emergenza ⇒ DENIED, consenso NON consumato; dopo la ripresa l'esecuzione parte una volta", async () => {
    const { gw, providers } = gateway();
    const { approvalId } = await request(gw);
    await approve(approvalId);
    await setEmergencyStop(bench.db, { organizationId: bench.orgA, userId: bench.userA, active: true, reason: 'Prova', now: bench.clock.now() });
    try {
      expect(expectStatus(await runApproved(gw, approvalId), 'DENIED').decision.ruleCode).toBe('EMERGENCY_STOP');
      expect(await approvalRow(approvalId)).toMatchObject({ status: 'APPROVED', version: 2 });
    } finally {
      await setEmergencyStop(bench.db, { organizationId: bench.orgA, userId: bench.userA, active: false, reason: 'Fine', now: bench.clock.now() });
    }
    expect(await runApproved(gw, approvalId)).toMatchObject({ status: 'COMPLETED', replayed: false });
    expect(providers.gmail.effects).toHaveLength(1);
  });

  it('capability sospesa o revocata ⇒ DENIED, consenso NON consumato, nessun effetto', async () => {
    const { gw, providers } = gateway();
    await ownerGrant(bench, bench.orgA, bench.userA, grant({ agentKey: 'cmo', operationType: 'mail.message.send' }));
    const { approvalId } = await request(gw, emailAction(bench.orgA, { agentKey: 'cmo' }));
    await approve(approvalId);
    const suspend = async (kind: 'suspend' | 'revoke') => {
      const { version } = await currentPolicy(bench.db, bench.orgA);
      await changePolicy(bench.db, {
        organizationId: bench.orgA,
        actor: { kind: 'agent', agentKey: 'cmo' },
        expectedVersion: version,
        command:
          kind === 'suspend'
            ? { kind, agentKey: 'cmo', operationType: 'mail.message.send', reason: 'Prova' }
            : { kind, agentKey: 'cmo', operationType: 'mail.message.send' },
        reason: 'Restrizione',
        evidence: null,
        now: bench.clock.now(),
      });
    };
    await suspend('suspend');
    expect(expectStatus(await runApproved(gw, approvalId), 'DENIED').decision.ruleCode).toBe('CAPABILITY_SUSPENDED');
    await suspend('revoke');
    expect(expectStatus(await runApproved(gw, approvalId), 'DENIED').decision.ruleCode).toBe('CAPABILITY_MISSING');
    expect(await approvalRow(approvalId)).toMatchObject({ status: 'APPROVED', version: 2 });
    expect(providers.gmail.calls).toHaveLength(0);
  });

  it('senza fornitore registrato: nessuna prenotazione, consenso NON consumato, esito leggibile nell\'audit', async () => {
    const { gw: requester } = gateway();
    const { action, approvalId } = await request(requester);
    await approve(approvalId);
    const bare = new ToolGateway({ db: bench.db, providers: [], executorId: 'w', clock: bench.clock });
    await expect(runApproved(bare, approvalId)).rejects.toMatchObject({ code: 'PROVIDER_NOT_REGISTERED' });
    expect(await approvalRow(approvalId)).toMatchObject({ status: 'APPROVED', version: 2 });
    expect(await ledgerRows(action.logicalActionId)).toEqual([]);
    const events = await approvalEvents(approvalId);
    expect(events.find((e) => e.kind === 'action_result')?.details).toMatchObject({ status: 'PROVIDER_NOT_REGISTERED' });
    // con il fornitore, più tardi, il consenso ancora valido si usa
    expect(await runApproved(requester, approvalId)).toMatchObject({ status: 'COMPLETED' });
  });
});

describe('isolamento tra aziende', () => {
  it("il consenso di un'azienda non vale, non si decide e non si ricostruisce da un'altra", async () => {
    const { gw, providers } = gateway();
    const { action, approvalId } = await request(gw);
    const row = await approvalRow(approvalId);
    await expect(
      decideApproval(
        bench.db,
        {
          organizationId: bench.orgB,
          userId: bench.userB,
          approvalId,
          decision: 'approve',
          expectedPayloadHash: row.payloadHash,
          expectedVersion: 1,
          reason: null,
          now: bench.clock.now(),
        },
        enqueue,
      ),
    ).rejects.toMatchObject({ code: 'APPROVAL_NOT_FOUND' });
    // un utente di un'altra azienda non può decidere nemmeno indicando l'azienda giusta: lo ferma il database
    await expect(approve(approvalId, bench.orgA, bench.userB)).rejects.toThrow();
    expect((await approvalRow(approvalId)).status).toBe('PENDING');
    await approve(approvalId);
    expect(await approvedActionRequest(bench.db, bench.orgB, approvalId)).toBeNull();
    const foreign = { ...action, organizationId: bench.orgB, approvalId };
    expect(expectStatus(await gw.execute(bench.orgB, foreign), 'DENIED').decision.ruleCode).toBe('CAPABILITY_MISSING');
    await ownerGrant(bench, bench.orgB, bench.userB, grant({ operationType: 'mail.message.send' }));
    expect(expectStatus(await gw.execute(bench.orgB, foreign), 'DENIED').decision.ruleCode).toBe('APPROVAL_NOT_FOUND');
    await expect(
      revokeApproval(bench.db, { organizationId: bench.orgB, userId: bench.userB, approvalId, expectedVersion: 2, reason: 'x', now: bench.clock.now() }),
    ).rejects.toMatchObject({ code: 'APPROVAL_NOT_FOUND' });
    expect(await expireApprovals(bench.db, { now: new Date(START.getTime() + 2 * APPROVAL_TTL_MS), organizationId: bench.orgB })).not.toContain(
      approvalId,
    );
    expect(providers.gmail.calls).toHaveLength(0);
  });
});

describe("rilancio dell'esecuzione di un consenso dato", () => {
  const stop = (active: boolean) =>
    setEmergencyStop(bench.db, { organizationId: bench.orgA, userId: bench.userA, active, reason: active ? 'Prova' : 'Fine', now: bench.clock.now() });

  const requeue = async (approvalId: string, fields: Partial<Parameters<typeof requeueApproval>[1]> = {}) => {
    const row = await approvalRow(approvalId);
    return requeueApproval(
      bench.db,
      { organizationId: bench.orgA, userId: bench.userA, approvalId, expectedVersion: row.version, now: bench.clock.now(), ...fields },
      enqueue,
    );
  };

  const requeuedEvents = async (approvalId: string) => (await approvalEvents(approvalId)).filter((e) => e.kind === 'approval_requeued');
  const jobsOf = (approvalId: string) => queued.filter((job) => job.approvalId === approvalId);

  /** Consenso dato la cui prima esecuzione è stata negata dall'arresto di emergenza (poi tolto). */
  async function blockedByStop(gw: ToolGateway) {
    const { approvalId } = await request(gw);
    await approve(approvalId);
    await stop(true);
    try {
      expect(expectStatus(await runApproved(gw, approvalId), 'DENIED').decision.ruleCode).toBe('EMERGENCY_STOP');
    } finally {
      await stop(false);
    }
    return approvalId;
  }

  it('arresto tolto ⇒ il rilancio riaccoda lo stesso lavoro senza toccare il consenso; poi un solo effetto e un solo consumo', async () => {
    const { gw, providers } = gateway();
    const approvalId = await blockedByStop(gw);
    const before = await approvalRow(approvalId);
    expect(jobsOf(approvalId)).toHaveLength(1);

    const returned = await requeue(approvalId);
    expect(returned).toEqual(before);
    expect(await approvalRow(approvalId)).toEqual(before);
    expect(before).toMatchObject({ status: 'APPROVED', version: 2 });
    expect(jobsOf(approvalId)).toEqual([
      { organizationId: bench.orgA, approvalId },
      { organizationId: bench.orgA, approvalId },
    ]);
    const [event] = await requeuedEvents(approvalId);
    expect(event).toMatchObject({
      actorKind: 'owner',
      actorUserId: bench.userA,
      approvalId,
      operationType: 'mail.message.send',
      payloadHash: before.payloadHash,
      logicalActionId: before.logicalActionId,
      ledgerId: null,
    });
    expect(event?.details).toMatchObject({ status: 'APPROVED', version: 2, expiresAt: new Date(before.expiresAt as string).toISOString() });
    expect(providers.gmail.calls).toHaveLength(0);

    // il lavoro rilanciato: il Governor rivaluta e questa volta consente
    expect(await runApproved(gw, approvalId)).toMatchObject({ status: 'COMPLETED', replayed: false });
    expect(providers.gmail.effects).toHaveLength(1);
    expect(await approvalRow(approvalId)).toMatchObject({ status: 'CONSUMED', version: 3 });
    expect((await approvalEvents(approvalId)).filter((e) => e.kind === 'approval_consumed')).toHaveLength(1);
    // usato: non si rilancia più
    await expect(requeue(approvalId)).rejects.toMatchObject({ code: 'APPROVAL_NOT_REQUEUEABLE' });
    expect(jobsOf(approvalId)).toHaveLength(2);
  });

  it('arresto ancora attivo ⇒ il rilancio accoda, ma il Governor nega di nuovo: consenso ancora approvato, nulla consumato', async () => {
    const { gw, providers } = gateway();
    const { approvalId } = await request(gw);
    await approve(approvalId);
    await stop(true);
    try {
      expect(expectStatus(await runApproved(gw, approvalId), 'DENIED').decision.ruleCode).toBe('EMERGENCY_STOP');
      await requeue(approvalId);
      expect(expectStatus(await runApproved(gw, approvalId), 'DENIED').decision.ruleCode).toBe('EMERGENCY_STOP');
    } finally {
      await stop(false);
    }
    expect(await approvalRow(approvalId)).toMatchObject({ status: 'APPROVED', version: 2 });
    expect(await ledgerRows((await approvalRow(approvalId)).logicalActionId)).toEqual([]);
    expect(providers.gmail.calls).toHaveLength(0);
    expect(await requeuedEvents(approvalId)).toHaveLength(1);
  });

  it('in attesa, rifiutato, revocato, scaduto (segnato o di fatto) ⇒ APPROVAL_NOT_REQUEUEABLE, nulla accodato né scritto', async () => {
    const { gw } = gateway();
    const pending = (await request(gw)).approvalId;

    const rejected = (await request(gw)).approvalId;
    const r = await approvalRow(rejected);
    await decideApproval(
      bench.db,
      { organizationId: bench.orgA, userId: bench.userA, approvalId: rejected, decision: 'reject', expectedPayloadHash: r.payloadHash, expectedVersion: 1, reason: 'No', now: bench.clock.now() },
      enqueue,
    );

    const revoked = (await request(gw)).approvalId;
    await approve(revoked);
    await revokeApproval(bench.db, { organizationId: bench.orgA, userId: bench.userA, approvalId: revoked, expectedVersion: 2, reason: 'Ripensato', now: bench.clock.now() });

    const pastExpiry = (await request(gw)).approvalId;
    await approve(pastExpiry);

    const jobsBefore = queued.length;
    for (const approvalId of [pending, rejected, revoked]) {
      await expect(requeue(approvalId), approvalId).rejects.toMatchObject({ code: 'APPROVAL_NOT_REQUEUEABLE' });
    }
    bench.clock.advance(APPROVAL_TTL_MS - 1);
    // appena dentro la scadenza si rilancia ancora
    await requeue(pastExpiry);
    bench.clock.advance(1);
    await expect(requeue(pastExpiry)).rejects.toMatchObject({ code: 'APPROVAL_NOT_REQUEUEABLE', message: expect.stringMatching(/scadenza/) });
    expect(await approvalRow(pastExpiry)).toMatchObject({ status: 'APPROVED', version: 2 });
    await expireApprovals(bench.db, { now: bench.clock.now(), organizationId: bench.orgA });
    await expect(requeue(pastExpiry)).rejects.toMatchObject({ code: 'APPROVAL_NOT_REQUEUEABLE' });
    expect(queued.length).toBe(jobsBefore + 1);
    for (const approvalId of [pending, rejected, revoked]) expect(await requeuedEvents(approvalId)).toEqual([]);
    expect(await requeuedEvents(pastExpiry)).toHaveLength(1);
  });

  it('versione diversa ⇒ APPROVAL_VERSION_CONFLICT; altra azienda ⇒ APPROVAL_NOT_FOUND; nulla accodato', async () => {
    const { gw } = gateway();
    const approvalId = await blockedByStop(gw);
    const jobsBefore = queued.length;
    await expect(requeue(approvalId, { expectedVersion: 1 })).rejects.toMatchObject({ code: 'APPROVAL_VERSION_CONFLICT' });
    await expect(requeue(approvalId, { expectedVersion: 3 })).rejects.toMatchObject({ code: 'APPROVAL_VERSION_CONFLICT' });
    await expect(requeue(approvalId, { organizationId: bench.orgB, userId: bench.userB })).rejects.toMatchObject({ code: 'APPROVAL_NOT_FOUND' });
    await expect(requeue(approvalId, { approvalId: 'non-un-id' })).rejects.toMatchObject({ code: 'APPROVAL_NOT_FOUND' });
    // un utente di un'altra azienda non scrive l'audit di questa: lo ferma il database
    await expect(requeue(approvalId, { userId: bench.userB })).rejects.toThrow();
    expect(queued.length).toBe(jobsBefore);
    expect(await requeuedEvents(approvalId)).toEqual([]);
  });

  it("un errore nell'accodamento annulla il rilancio: nessun evento senza lavoro", async () => {
    const { gw } = gateway();
    const approvalId = await blockedByStop(gw);
    const row = await approvalRow(approvalId);
    await expect(
      requeueApproval(
        bench.db,
        { organizationId: bench.orgA, userId: bench.userA, approvalId, expectedVersion: row.version, now: bench.clock.now() },
        async () => {
          throw new Error('coda non disponibile');
        },
      ),
    ).rejects.toThrow(/coda non disponibile/);
    expect(await requeuedEvents(approvalId)).toEqual([]);
  });

  it('rilanci ripetuti e concorrenti, lavori eseguiti in parallelo ⇒ un solo effetto, un solo consumo', async () => {
    const { gw, providers } = gateway();
    const approvalId = await blockedByStop(gw);
    await Promise.all(Array.from({ length: 5 }, () => requeue(approvalId)));
    expect(jobsOf(approvalId)).toHaveLength(6);
    expect(await requeuedEvents(approvalId)).toHaveLength(5);
    // ogni lavoro accodato arriva al worker (anche in parallelo): il Gateway prenota e consuma una volta sola
    const results = await Promise.all(jobsOf(approvalId).map(() => runApproved(gw, approvalId)));
    expect(results.filter((r) => r.status === 'COMPLETED' && !r.replayed)).toHaveLength(1);
    for (const result of results) expect(['COMPLETED', 'IN_PROGRESS']).toContain(result.status);
    expect(providers.gmail.calls).toHaveLength(1);
    expect(providers.gmail.effects).toHaveLength(1);
    expect(await approvalRow(approvalId)).toMatchObject({ status: 'CONSUMED', version: 3 });
    expect((await approvalEvents(approvalId)).filter((e) => e.kind === 'approval_consumed')).toHaveLength(1);
    expect(await ledgerRows((await approvalRow(approvalId)).logicalActionId)).toHaveLength(1);
  });
});
