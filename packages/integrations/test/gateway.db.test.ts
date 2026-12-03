import { and, eq, schema, sql } from '@iconweave/database';
import { evaluate } from '@iconweave/governor';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  changePolicy,
  currentPolicy,
  emergencyStopState,
  GovernanceError,
  loadContext,
  setEmergencyStop,
  ToolGateway,
  type ToolGatewayOptions,
} from '../src/index.js';
import { FakeProvider } from '../src/testing/index.js';
import {
  type Bench,
  calendarEvent,
  emailAction,
  fakeProviders,
  grant,
  ownerGrant,
  startBench,
  uniqueId,
  waitFor,
} from './setup.js';

// Tool Gateway su PostgreSQL reale con fornitori simulati. ID dei test dal catalogo della baseline (sezione 27).

let bench: Bench;
const { externalActionLedger: ledger, auditEvents } = schema;

beforeAll(async () => {
  bench = await startBench();
  for (const operationType of [
    'calendar.event.create',
    'mail.message.send',
    'fic.issued_invoices.list',
    'telegram.notification.send',
  ]) {
    await ownerGrant(bench, bench.orgA, bench.userA, grant({ operationType }));
  }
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

const ledgerRows = (logicalActionId: string) =>
  bench.db.select().from(ledger).where(and(eq(ledger.organizationId, bench.orgA), eq(ledger.logicalActionId, logicalActionId)));

const decisions = (logicalActionId: string) =>
  bench.db
    .select()
    .from(auditEvents)
    .where(and(eq(auditEvents.kind, 'governor_decision'), eq(auditEvents.logicalActionId, logicalActionId)));

const allCalls = (providers: ReturnType<typeof fakeProviders>) =>
  Object.values(providers).reduce((n, p) => n + p.calls.length, 0);

describe('T01: L2 senza consenso', () => {
  it('email ⇒ APPROVAL_REQUIRED, audit, nessuna riga di ledger, zero chiamate al fornitore', async () => {
    const { gw, providers } = gateway();
    const action = emailAction(bench.orgA);
    const result = await gw.execute(bench.orgA, action);
    expect(result.status).toBe('APPROVAL_REQUIRED');
    expect(allCalls(providers)).toBe(0);
    expect(await ledgerRows(action.logicalActionId)).toEqual([]);
    const [audit] = await decisions(action.logicalActionId);
    expect(audit).toMatchObject({ outcome: 'REQUIRE_APPROVAL', ruleCode: 'APPROVAL_REQUIRED', riskLevel: 'L2', agentKey: 'cfo' });
    expect(audit?.payloadHash).toBe(result.decision.payloadHash);
    expect(audit?.policyVersion).toBe((await currentPolicy(bench.db, bench.orgA)).version);
  });

  it('evento con invitati ⇒ L2, nessun effetto; con un identificativo di approvazione inventato ⇒ negato', async () => {
    const { gw, providers } = gateway();
    for (const [approvalId, expected] of [
      [null, 'APPROVAL_REQUIRED'],
      [crypto.randomUUID(), 'DENIED'],
    ] as const) {
      const action = calendarEvent(bench.orgA, { approvalId });
      action.payload = { ...action.payload, attendees: ['cliente@example.test'] };
      const result = await gw.execute(bench.orgA, action);
      expect(result.status).toBe(expected);
      expect(result.decision.level).toBe('L2');
      if (expected === 'DENIED') expect(result.decision.ruleCode).toBe('APPROVAL_NOT_FOUND');
      expect(await ledgerRows(action.logicalActionId)).toEqual([]);
    }
    expect(providers.calendar.calls).toHaveLength(0);
  });

  it('L3 (pagamento, emissione SDI) ⇒ sempre DENY, audit, nessun effetto remoto', async () => {
    const { gw, providers } = gateway();
    const actions = [
      { ...emailAction(bench.orgA), operationType: 'payment.transfer.execute', payload: { beneficiary: 'Fornitore', amount: '100.00' } },
      { ...emailAction(bench.orgA), operationType: 'sdi.invoice.issue', payload: { invoiceId: 'F-1' } },
    ];
    for (const action of actions) {
      const result = await gw.execute(bench.orgA, action);
      expect(result).toMatchObject({ status: 'DENIED', decision: { ruleCode: 'LEVEL_L3_RESERVED', level: 'L3' } });
      const [audit] = await decisions(action.logicalActionId);
      expect(audit).toMatchObject({ outcome: 'DENY', ruleCode: 'LEVEL_L3_RESERVED' });
    }
    expect(providers.bank.calls.length + providers.fic.calls.length).toBe(0);
  });
});

describe('esecuzione e idempotenza', () => {
  it('lettura consentita ⇒ eseguita, audit, nessuna riga di ledger', async () => {
    const { gw, providers } = gateway();
    const action = { ...calendarEvent(bench.orgA), operationType: 'fic.issued_invoices.list', payload: { companyId: 'fic-1' } };
    const result = await gw.execute(bench.orgA, action);
    expect(result.status).toBe('READ_COMPLETED');
    expect(providers.fic.calls).toHaveLength(1);
    expect(providers.fic.calls[0]?.idempotencyKey).toBeNull();
    expect(await ledgerRows(action.logicalActionId)).toEqual([]);
    const audit = await bench.db.select().from(auditEvents).where(eq(auditEvents.logicalActionId, action.logicalActionId));
    expect(audit.map((row) => row.kind).sort()).toEqual(['action_result', 'governor_decision']);
  });

  it('lettura fallita ⇒ READ_FAILED con codice e attesa del fornitore, nell\'esito e nell\'audit', async () => {
    const { gw, providers } = gateway();
    providers.fic.script({ kind: 'fail_certain', code: 'RATE_LIMITED', message: 'Troppe richieste', retryAfterSeconds: 30 });
    const action = { ...calendarEvent(bench.orgA), operationType: 'fic.issued_invoices.list', payload: { companyId: 'fic-1' } };
    const result = await gw.execute(bench.orgA, action);
    expect(result).toMatchObject({ status: 'READ_FAILED', errorCode: 'RATE_LIMITED', retryAfterSeconds: 30 });
    const [audit] = await bench.db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.kind, 'action_result'), eq(auditEvents.logicalActionId, action.logicalActionId)));
    expect(audit?.details).toMatchObject({ status: 'READ_FAILED', errorCode: 'RATE_LIMITED', retryAfterSeconds: 30 });

    // un errore che non è del fornitore non ha codice né attesa
    providers.fic.script({ kind: 'throw_before_effect' });
    const other = { ...action, logicalActionId: uniqueId('lettura') };
    expect(await gw.execute(bench.orgA, other)).toMatchObject({ status: 'READ_FAILED', errorCode: null, retryAfterSeconds: null });
  });

  it('effetto L1 ⇒ prenotazione, un effetto, COMPLETED con risultato e costo', async () => {
    const { gw, providers } = gateway();
    providers.calendar.script({ kind: 'succeed', costCents: 3 });
    const action = calendarEvent(bench.orgA);
    const result = await gw.execute(bench.orgA, action);
    expect(result).toMatchObject({ status: 'COMPLETED', replayed: false, costCents: 3 });
    expect(providers.calendar.effects).toHaveLength(1);
    expect(providers.calendar.calls[0]?.idempotencyKey).toBe(result.decision.idempotencyKey);
    const [row] = await ledgerRows(action.logicalActionId);
    expect(row).toMatchObject({ status: 'COMPLETED', attemptCount: 1, costCents: 3, riskLevel: 'L1', leaseOwner: 'worker-1' });
    expect(row?.idempotencyKey).toBe(result.decision.idempotencyKey);
  });

  it("il reclamo scrive l'ora della presa in carico (orologio del database), che l'esito non cambia", async () => {
    const providers = fakeProviders();
    const { gw } = gateway(providers, { timeoutMs: 30_000 });
    providers.calendar.script({ kind: 'hang', effect: true });
    const action = calendarEvent(bench.orgA);
    const [{ before } = { before: '' }] = await bench.db.execute<{ before: string }>(sql`select clock_timestamp()::text as before`);
    const inFlight = gw.execute(bench.orgA, action);
    await waitFor(() => providers.calendar.calls.length === 1);
    // durante la chiamata la riga è EXECUTING con l'ora del reclamo, presa dal database (l'orologio del Gateway è finto)
    const [executing] = await ledgerRows(action.logicalActionId);
    expect(executing).toMatchObject({ status: 'EXECUTING', attemptCount: 1 });
    expect(executing?.claimedAt).not.toBeNull();
    const claimed = Date.parse(executing?.claimedAt ?? '');
    expect(claimed).toBeGreaterThanOrEqual(Date.parse(before));
    expect(claimed).toBeGreaterThanOrEqual(Date.parse(executing?.createdAt ?? ''));
    expect(claimed).not.toBe(bench.clock.now().getTime());
    providers.calendar.release();
    expect((await inFlight).status).toBe('COMPLETED');
    const [done] = await ledgerRows(action.logicalActionId);
    expect(done?.status).toBe('COMPLETED');
    expect(Date.parse(done?.claimedAt ?? '')).toBe(claimed);
    // il replay non è una nuova presa in carico
    expect(await gw.execute(bench.orgA, structuredClone(action))).toMatchObject({ status: 'COMPLETED', replayed: true });
    const [replayed] = await ledgerRows(action.logicalActionId);
    expect(Date.parse(replayed?.claimedAt ?? '')).toBe(claimed);
  });

  it('replay di una COMPLETED ⇒ risultato salvato, il fornitore non è richiamato', async () => {
    const { gw, providers } = gateway();
    const action = calendarEvent(bench.orgA);
    const first = await gw.execute(bench.orgA, action);
    const second = await gw.execute(bench.orgA, structuredClone(action));
    const { gw: otherWorker } = gateway(providers, { db: bench.db2, executorId: 'worker-2' });
    const third = await otherWorker.execute(bench.orgA, structuredClone(action));
    expect(second).toMatchObject({ status: 'COMPLETED', replayed: true });
    expect(third).toMatchObject({ status: 'COMPLETED', replayed: true });
    if (first.status !== 'COMPLETED' || second.status !== 'COMPLETED') throw new Error('atteso COMPLETED');
    expect(second.result).toEqual(first.result);
    expect(providers.calendar.calls).toHaveLength(1);
    expect(await decisions(action.logicalActionId)).toHaveLength(3);
  });

  it("T07: stessa azione logica, payload diverso ⇒ CONFLICT, nessun secondo effetto, ledger invariato", async () => {
    const { gw, providers } = gateway();
    const action = calendarEvent(bench.orgA);
    await gw.execute(bench.orgA, action);
    const [before] = await ledgerRows(action.logicalActionId);
    const changed = { ...action, payload: { ...action.payload, title: 'Scadenza F24 (modificata)' } };
    const result = await gw.execute(bench.orgA, changed);
    expect(result.status).toBe('CONFLICT');
    expect(providers.calendar.calls).toHaveLength(1);
    expect(await ledgerRows(action.logicalActionId)).toEqual([before]);
    // anche se l'azione precedente è ancora in attesa o incerta: il conflitto vale sempre
    const pending = calendarEvent(bench.orgA);
    providers.calendar.script({ kind: 'throw_after_effect' });
    expect((await gw.execute(bench.orgA, pending)).status).toBe('UNKNOWN');
    const retryWithNewPayload = { ...pending, payload: { ...pending.payload, end: '2026-11-16T10:00:00Z' } };
    expect((await gw.execute(bench.orgA, retryWithNewPayload)).status).toBe('CONFLICT');
    expect(providers.calendar.calls).toHaveLength(2);
  });

  it("l'ordine delle chiavi del payload non cambia l'azione", async () => {
    const { gw, providers } = gateway();
    const action = calendarEvent(bench.orgA);
    await gw.execute(bench.orgA, action);
    const reordered = { ...action, payload: Object.fromEntries(Object.entries(action.payload).reverse()) };
    expect(await gw.execute(bench.orgA, reordered)).toMatchObject({ status: 'COMPLETED', replayed: true });
    expect(providers.calendar.calls).toHaveLength(1);
  });

  it('T04: due esecutori concorrenti con la stessa chiave ⇒ una prenotazione, un solo effetto (50 ripetizioni)', async () => {
    const providers = fakeProviders();
    const { gw: one } = gateway(providers, { executorId: 'worker-1' });
    const { gw: two } = gateway(providers, { db: bench.db2, executorId: 'worker-2' });
    for (let round = 0; round < 50; round++) {
      providers.calendar.script({ kind: 'succeed', delayMs: round % 5 }, { kind: 'succeed', delayMs: round % 5 });
      const action = calendarEvent(bench.orgA);
      const before = providers.calendar.effects.length;
      const results = await Promise.all([one.execute(bench.orgA, action), two.execute(bench.orgA, structuredClone(action))]);
      expect(providers.calendar.effects.length - before, `ripetizione ${round}`).toBe(1);
      expect(await ledgerRows(action.logicalActionId)).toHaveLength(1);
      const statuses = results.map((r) => r.status).sort();
      expect(['COMPLETED', 'IN_PROGRESS']).toEqual(expect.arrayContaining(statuses));
      expect(results.filter((r) => r.status === 'COMPLETED' && !r.replayed)).toHaveLength(1);
    }
  });

  it('T04: otto esecutori concorrenti ⇒ un solo effetto (20 ripetizioni)', async () => {
    const providers = fakeProviders();
    const workers = Array.from({ length: 8 }, (_, index) =>
      gateway(providers, { db: index % 2 ? bench.db2 : bench.db, executorId: `worker-${index}` }).gw,
    );
    for (let round = 0; round < 20; round++) {
      const action = calendarEvent(bench.orgA);
      const before = providers.calendar.effects.length;
      await Promise.all(workers.map((worker) => worker.execute(bench.orgA, structuredClone(action))));
      expect(providers.calendar.effects.length - before, `ripetizione ${round}`).toBe(1);
      const [row] = await ledgerRows(action.logicalActionId);
      expect(row).toMatchObject({ status: 'COMPLETED', attemptCount: 1 });
    }
  });

  it('errore certo ⇒ FAILED; la riconsegna non ritenta', async () => {
    const { gw, providers } = gateway();
    providers.calendar.script({ kind: 'fail_certain', message: 'Calendario inesistente' });
    const action = calendarEvent(bench.orgA);
    expect(await gw.execute(bench.orgA, action)).toMatchObject({ status: 'FAILED', replayed: false });
    expect(await gw.execute(bench.orgA, action)).toMatchObject({ status: 'FAILED', replayed: true });
    expect(providers.calendar.calls).toHaveLength(1);
    expect(providers.calendar.effects).toHaveLength(0);
  });

  it('errore certo ⇒ FAILED con codice e attesa del fornitore, nell\'esito e nell\'audit; la riconsegna rilegge il codice', async () => {
    const { gw, providers } = gateway();
    providers.calendar.script({ kind: 'fail_certain', code: 'RATE_LIMITED', message: 'Rallentare', retryAfterSeconds: 20 });
    const action = calendarEvent(bench.orgA);
    expect(await gw.execute(bench.orgA, action)).toMatchObject({
      status: 'FAILED',
      errorCode: 'RATE_LIMITED',
      retryAfterSeconds: 20,
      replayed: false,
    });
    const [result] = await bench.db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.kind, 'action_result'), eq(auditEvents.logicalActionId, action.logicalActionId)));
    expect(result?.details).toMatchObject({ status: 'FAILED', errorCode: 'RATE_LIMITED', retryAfterSeconds: 20 });
    expect(await gw.execute(bench.orgA, action)).toMatchObject({
      status: 'FAILED',
      errorCode: 'RATE_LIMITED',
      retryAfterSeconds: null,
      replayed: true,
    });
    expect(providers.calendar.calls).toHaveLength(1);
  });
});

describe('esiti incerti: UNKNOWN e riconciliazione', () => {
  it('T05: crash dopo l\'effetto e riconsegna ⇒ UNKNOWN, nessun reinvio cieco, riconciliazione con prova', async () => {
    const providers = fakeProviders();
    const { gw: crashed } = gateway(providers, { executorId: 'worker-crashed', timeoutMs: 30_000 });
    const { gw: redelivery } = gateway(providers, { db: bench.db2, executorId: 'worker-2' });
    providers.calendar.script({ kind: 'hang', effect: true });
    const action = calendarEvent(bench.orgA);
    const inFlight = crashed.execute(bench.orgA, action);
    await waitFor(() => providers.calendar.calls.length === 1);
    // l'esecutore «muore»: il lease scade senza esito registrato
    bench.clock.advance(60_001);
    try {
      const redelivered = await redelivery.execute(bench.orgA, structuredClone(action));
      expect(redelivered).toMatchObject({ status: 'UNKNOWN', replayed: false });
      expect((await redelivery.execute(bench.orgA, structuredClone(action))).status).toBe('UNKNOWN');
      expect(providers.calendar.calls).toHaveLength(1);

      // la risposta del primo esecutore arriva tardi: non chiude l'azione, resta un indizio nell'audit
      providers.calendar.release();
      expect((await inFlight).status).toBe('UNKNOWN');
      const [row] = await ledgerRows(action.logicalActionId);
      expect(row?.status).toBe('UNKNOWN');
      const late = await bench.db
        .select()
        .from(auditEvents)
        .where(and(eq(auditEvents.ledgerId, row?.id ?? ''), sql`${auditEvents.details} ->> 'status' = 'LATE_RESPONSE'`));
      expect(late).toHaveLength(1);

      // riconciliazione: il fornitore trova l'effetto per chiave ⇒ COMPLETED con prova
      const reconciled = await redelivery.reconcile(bench.orgA, row?.id ?? '');
      expect(reconciled).toMatchObject({ status: 'COMPLETED', evidence: { verification: 'found' } });
      expect(await redelivery.execute(bench.orgA, structuredClone(action))).toMatchObject({ status: 'COMPLETED', replayed: true });
      expect(providers.calendar.calls).toHaveLength(1);
      expect(providers.calendar.effects).toHaveLength(1);
      const [after] = await ledgerRows(action.logicalActionId);
      expect(after?.reconciliationEvidence).toMatchObject({ verification: 'found' });
    } finally {
      bench.clock.set(new Date('2026-11-13T08:00:00.000Z'));
    }
  });

  it("T05: eccezione dopo l'invio ⇒ UNKNOWN subito, la riconsegna non richiama", async () => {
    const { gw, providers } = gateway();
    providers.calendar.script({ kind: 'throw_after_effect' });
    const action = calendarEvent(bench.orgA);
    expect((await gw.execute(bench.orgA, action)).status).toBe('UNKNOWN');
    expect((await gw.execute(bench.orgA, action)).status).toBe('UNKNOWN');
    expect(providers.calendar.calls).toHaveLength(1);
    const [row] = await ledgerRows(action.logicalActionId);
    expect(await gw.reconcile(bench.orgA, row?.id ?? '')).toMatchObject({ status: 'COMPLETED' });
    expect(providers.calendar.effects).toHaveLength(1);
  });

  it('T06: timeout ⇒ UNKNOWN e blocco; senza effetto la verifica affidabile porta a FAILED', async () => {
    const { gw, providers } = gateway(fakeProviders(), { timeoutMs: 50 });
    providers.calendar.script({ kind: 'hang', effect: false });
    const action = calendarEvent(bench.orgA);
    const result = await gw.execute(bench.orgA, action);
    expect(result).toMatchObject({ status: 'UNKNOWN', error: expect.stringContaining('ProviderTimeoutError') });
    expect((await gw.execute(bench.orgA, action)).status).toBe('UNKNOWN');
    expect(providers.calendar.calls).toHaveLength(1);
    const [row] = await ledgerRows(action.logicalActionId);
    expect(await gw.reconcile(bench.orgA, row?.id ?? '')).toMatchObject({ status: 'FAILED', evidence: { verification: 'absent' } });
    // FAILED dopo la prova: resta finale, nessun nuovo tentativo automatico
    expect(await gw.execute(bench.orgA, action)).toMatchObject({ status: 'FAILED', replayed: true });
    expect(providers.calendar.calls).toHaveLength(1);
    providers.calendar.release();
  });

  it('T06: fornitore senza verifica ⇒ resta UNKNOWN, bloccato', async () => {
    const { gw, providers } = gateway(fakeProviders({ verification: 'unsupported' }));
    providers.calendar.script({ kind: 'throw_before_effect' });
    const action = calendarEvent(bench.orgA);
    expect((await gw.execute(bench.orgA, action)).status).toBe('UNKNOWN');
    const [row] = await ledgerRows(action.logicalActionId);
    expect(await gw.reconcile(bench.orgA, row?.id ?? '')).toMatchObject({
      status: 'VERIFICATION_UNSUPPORTED',
      ledgerId: row?.id,
      evidence: { verification: 'unsupported', reason: 'VERIFY_NOT_AVAILABLE', manual: false },
    });
    expect((await ledgerRows(action.logicalActionId))[0]?.status).toBe('UNKNOWN');
    expect((await gw.execute(bench.orgA, action)).status).toBe('UNKNOWN');
    expect(providers.calendar.calls).toHaveLength(1);
  });

  it('T06: verifica inconcludente ⇒ torna UNKNOWN con la prova raccolta', async () => {
    const { gw, providers } = gateway(fakeProviders({ verification: 'inconclusive' }));
    providers.calendar.script({ kind: 'throw_after_effect' });
    const action = calendarEvent(bench.orgA);
    await gw.execute(bench.orgA, action);
    const [row] = await ledgerRows(action.logicalActionId);
    expect(await gw.reconcile(bench.orgA, row?.id ?? '')).toMatchObject({ status: 'UNKNOWN' });
    const [after] = await ledgerRows(action.logicalActionId);
    expect(after).toMatchObject({ status: 'UNKNOWN', reconciliationEvidence: { verification: 'inconclusive' } });
    expect((await gw.execute(bench.orgA, action)).status).toBe('UNKNOWN');
    expect(providers.calendar.calls).toHaveLength(1);
  });

  it('T06: nessuna nuova chiave per aggirare il blocco: la chiave dipende solo da azione e payload', async () => {
    const { gw, providers } = gateway();
    providers.calendar.script({ kind: 'throw_after_effect' });
    const action = calendarEvent(bench.orgA);
    const first = await gw.execute(bench.orgA, action);
    const again = await gw.execute(bench.orgA, { ...action, maxCostCents: 1, taskId: 'altro-task' });
    expect(again.status).toBe('UNKNOWN');
    expect(again.decision.idempotencyKey).toBe(first.decision.idempotencyKey);
    expect(providers.calendar.calls).toHaveLength(1);
  });

  it('lease scaduti ⇒ UNKNOWN tramite expireLeases; una riconciliazione già chiusa non si ripete', async () => {
    const providers = fakeProviders();
    const { gw } = gateway(providers, { timeoutMs: 30_000 });
    providers.calendar.script({ kind: 'hang', effect: true });
    const action = calendarEvent(bench.orgA);
    const inFlight = gw.execute(bench.orgA, action);
    await waitFor(() => providers.calendar.calls.length === 1);
    const [row] = await ledgerRows(action.logicalActionId);
    expect(await gw.expireLeases(bench.orgA)).toEqual([]);
    bench.clock.advance(60_000);
    try {
      expect(await gw.expireLeases(bench.orgA)).toEqual([row?.id]);
      providers.calendar.release();
      expect((await inFlight).status).toBe('UNKNOWN');
      // lease scaduto ⇒ UNKNOWN, nessuna nuova presa in carico: l'ora resta quella del reclamo, i tentativi restano 1
      const [expired] = await ledgerRows(action.logicalActionId);
      expect(expired).toMatchObject({ status: 'UNKNOWN', attemptCount: 1, claimedAt: row?.claimedAt });
      expect(row?.claimedAt).not.toBeNull();
      expect((await gw.execute(bench.orgA, structuredClone(action))).status).toBe('UNKNOWN');
      const [still] = await ledgerRows(action.logicalActionId);
      expect(still).toMatchObject({ attemptCount: 1, claimedAt: row?.claimedAt });
      expect((await gw.reconcile(bench.orgA, row?.id ?? '')).status).toBe('COMPLETED');
      expect(await gw.reconcile(bench.orgA, row?.id ?? '')).toMatchObject({ status: 'NOT_RECONCILABLE', current: 'COMPLETED' });
    } finally {
      bench.clock.set(new Date('2026-11-13T08:00:00.000Z'));
    }
  });
});

describe('T16: arresto di emergenza con una chiamata in volo', () => {
  // La parte dei modelli è in model-gateway.db.test.ts («arresto di emergenza»), quella dei worker in
  // apps/worker/src/worker-instance.db.test.ts (arresto del processo con le chiamate in volo).
  it("nessuna nuova azione; la notifica passa; la chiamata in volo resta da riconciliare", async () => {
    const providers = fakeProviders();
    const { gw } = gateway(providers, { timeoutMs: 1_000 });
    providers.calendar.script({ kind: 'hang', effect: true });
    const inFlightAction = calendarEvent(bench.orgA);
    const uncertainBefore = (await emergencyStopState(bench.db, bench.orgA)).uncertainActions;
    const inFlight = gw.execute(bench.orgA, inFlightAction);
    await waitFor(() => providers.calendar.calls.length === 1);

    const state = await setEmergencyStop(bench.db, {
      organizationId: bench.orgA,
      userId: bench.userA,
      active: true,
      reason: 'Prova T16',
      now: bench.clock.now(),
    });
    try {
      // l'inventario degli incerti comprende la chiamata in volo
      expect(state).toMatchObject({ active: true, uncertainActions: uncertainBefore + 1 });
      const fresh = calendarEvent(bench.orgA);
      expect(await gw.execute(bench.orgA, fresh)).toMatchObject({ status: 'DENIED', decision: { ruleCode: 'EMERGENCY_STOP' } });
      const read = { ...calendarEvent(bench.orgA), operationType: 'fic.issued_invoices.list', payload: { companyId: 'fic-1' } };
      expect((await gw.execute(bench.orgA, read)).status).toBe('DENIED');
      const notice = {
        ...calendarEvent(bench.orgA),
        operationType: 'telegram.notification.send',
        payload: { chat: 'telegram:proprietario', text: 'Arresto di emergenza attivo', link: 'https://example.test/stato' },
      };
      expect((await gw.execute(bench.orgA, notice)).status).toBe('COMPLETED');
      expect(providers.telegram.effects).toHaveLength(1);
      expect(providers.calendar.calls).toHaveLength(1);
      expect(providers.fic.calls).toHaveLength(0);

      // la chiamata in volo non è annullata: va in timeout, resta UNKNOWN e si riconcilia (anche durante l'arresto)
      expect((await inFlight).status).toBe('UNKNOWN');
      const [row] = await ledgerRows(inFlightAction.logicalActionId);
      expect((await gw.reconcile(bench.orgA, row?.id ?? '')).status).toBe('COMPLETED');
      expect(providers.calendar.effects).toHaveLength(1);
    } finally {
      providers.calendar.release();
      await setEmergencyStop(bench.db, {
        organizationId: bench.orgA,
        userId: bench.userA,
        active: false,
        reason: 'Fine prova T16',
        now: bench.clock.now(),
      });
    }
    const audit = await bench.db
      .select({ kind: auditEvents.kind, reason: auditEvents.reason })
      .from(auditEvents)
      .where(and(eq(auditEvents.organizationId, bench.orgA), sql`${auditEvents.kind} like 'emergency_stop_%'`));
    expect(audit).toEqual(
      expect.arrayContaining([
        { kind: 'emergency_stop_activated', reason: 'Prova T16' },
        { kind: 'emergency_stop_released', reason: 'Fine prova T16' },
      ]),
    );
  });

  it("una prenotazione PENDING non parte durante l'arresto; dopo la ripresa la riconsegna la esegue una volta", async () => {
    const { gw, providers } = gateway();
    const action = calendarEvent(bench.orgA);
    await reservePending(action);
    await setEmergencyStop(bench.db, { organizationId: bench.orgA, userId: bench.userA, active: true, reason: 'Prova', now: bench.clock.now() });
    try {
      expect(await gw.execute(bench.orgA, action)).toMatchObject({ status: 'DENIED', decision: { ruleCode: 'EMERGENCY_STOP' } });
      expect((await ledgerRows(action.logicalActionId))[0]?.status).toBe('PENDING');
      expect(providers.calendar.calls).toHaveLength(0);
    } finally {
      await setEmergencyStop(bench.db, { organizationId: bench.orgA, userId: bench.userA, active: false, reason: 'Fine', now: bench.clock.now() });
    }
    expect(await gw.execute(bench.orgA, action)).toMatchObject({ status: 'COMPLETED', replayed: false });
    expect(providers.calendar.effects).toHaveLength(1);
  });

  it('arresto e ripresa richiedono un motivo e uno stato coerente', async () => {
    const base = { organizationId: bench.orgB, userId: bench.userB, now: bench.clock.now() };
    await expect(setEmergencyStop(bench.db, { ...base, active: true, reason: '  ' })).rejects.toMatchObject({
      code: 'EMERGENCY_STOP_REASON_REQUIRED',
    });
    await expect(setEmergencyStop(bench.db, { ...base, active: false, reason: 'x' })).rejects.toMatchObject({
      code: 'EMERGENCY_STOP_NOT_ACTIVE',
    });
    await setEmergencyStop(bench.db, { ...base, active: true, reason: 'x' });
    await expect(setEmergencyStop(bench.db, { ...base, active: true, reason: 'x' })).rejects.toMatchObject({
      code: 'EMERGENCY_STOP_ALREADY_ACTIVE',
    });
    await setEmergencyStop(bench.db, { ...base, active: false, reason: 'x' });
  });
});

/** Prenotazione PENDING come quella di un esecutore caduto tra prenotazione e reclamo. */
async function reservePending(action: ReturnType<typeof calendarEvent>) {
  const context = await loadContext(bench.db, bench.orgA, action.agentKey);
  const decision = evaluate({ action, organizationId: bench.orgA, ...context, now: bench.clock.now() });
  if (decision.outcome !== 'ALLOW' || !context.agent) throw new Error(`atteso ALLOW, ricevuto ${decision.ruleCode}`);
  await bench.db.insert(ledger).values({
    organizationId: bench.orgA,
    logicalActionId: action.logicalActionId,
    idempotencyKey: decision.idempotencyKey ?? '',
    operationType: action.operationType,
    provider: decision.provider ?? '',
    agentId: context.agent.id,
    payload: action.payload,
    payloadHash: decision.payloadHash ?? '',
    riskLevel: decision.level ?? 'L0',
    policyVersion: decision.policyVersion,
  });
}

describe('prenotazione orfana e cambi di policy', () => {
  it('PENDING orfana ⇒ la riconsegna la reclama ed esegue una volta', async () => {
    const { gw, providers } = gateway();
    const action = calendarEvent(bench.orgA);
    await reservePending(action);
    expect((await ledgerRows(action.logicalActionId))[0]).toMatchObject({ status: 'PENDING', claimedAt: null });
    expect(await gw.execute(bench.orgA, action)).toMatchObject({ status: 'COMPLETED', replayed: false });
    expect(providers.calendar.effects).toHaveLength(1);
    // la riconsegna è la presa in carico: l'ora la scrive il suo reclamo
    expect((await ledgerRows(action.logicalActionId))[0]?.claimedAt).not.toBeNull();
  });

  it('capability sospesa da un agente (restrizione) ⇒ la prenotazione orfana non parte', async () => {
    const { gw, providers } = gateway();
    const action = calendarEvent(bench.orgA, { agentKey: 'cmo' });
    await ownerGrant(bench, bench.orgA, bench.userA, grant({ agentKey: 'cmo', operationType: 'calendar.event.create' }));
    await reservePending(action);
    const { version } = await currentPolicy(bench.db, bench.orgA);
    await changePolicy(bench.db, {
      organizationId: bench.orgA,
      actor: { kind: 'agent', agentKey: 'cmo' },
      expectedVersion: version,
      command: { kind: 'suspend', agentKey: 'cmo', operationType: 'calendar.event.create', reason: 'Prova' },
      reason: 'Restrizione cautelativa',
      evidence: null,
      now: bench.clock.now(),
    });
    expect(await gw.execute(bench.orgA, action)).toMatchObject({ status: 'DENIED', decision: { ruleCode: 'CAPABILITY_SUSPENDED' } });
    expect((await ledgerRows(action.logicalActionId))[0]?.status).toBe('PENDING');
    expect(providers.calendar.calls).toHaveLength(0);
  });

  it('al reclamo si rivaluta: capability scaduta tra prenotazione e reclamo ⇒ CANCELLED, nessun effetto', async () => {
    const providers = fakeProviders();
    const expiresAt = new Date(bench.clock.now().getTime() + 1_000);
    await ownerGrant(
      bench,
      bench.orgA,
      bench.userA,
      grant({ agentKey: 'cmo', operationType: 'telegram.notification.send', expiresAt: expiresAt.toISOString() }),
    );
    // orologio che avanza tra la prima valutazione (prenotazione) e la seconda (reclamo)
    let reads = 0;
    const clock = { now: () => new Date(bench.clock.now().getTime() + (reads++ === 0 ? 0 : 2_000)) };
    const { gw } = gateway(providers, { clock });
    const action = {
      ...calendarEvent(bench.orgA, { agentKey: 'cmo' }),
      operationType: 'telegram.notification.send',
      payload: { chat: 'telegram:proprietario', text: 'Prova' },
    };
    const result = await gw.execute(bench.orgA, action);
    expect(result).toMatchObject({ status: 'CANCELLED', decision: { ruleCode: 'CAPABILITY_EXPIRED' } });
    // annullata al reclamo: mai presa in carico, quindi nessuna ora della presa in carico
    expect((await ledgerRows(action.logicalActionId))[0]).toMatchObject({ status: 'CANCELLED', attemptCount: 0, claimedAt: null });
    expect(await gw.execute(bench.orgA, action)).toMatchObject({ status: 'DENIED' });
    expect(providers.telegram.calls).toHaveLength(0);
  });
});

describe('rifiuti e audit', () => {
  it('operazione sconosciuta, attributo mancante, agente sconosciuto o inattivo: ogni rifiuto ha il suo codice', async () => {
    const { gw, providers } = gateway();
    const cases: [unknown, string][] = [
      [{ ...calendarEvent(bench.orgA), operationType: 'shell.execute_any_command' }, 'OPERATION_UNKNOWN'],
      [{ ...calendarEvent(bench.orgA), payload: { calendarId: 'c', title: 'x', start: '2026-11-16T09:00:00Z' } }, 'ATTRIBUTE_MISSING'],
      [calendarEvent(bench.orgA, { agentKey: 'fantasma' }), 'AGENT_UNKNOWN'],
      [calendarEvent(bench.orgA, { agentKey: 'notifier' }), 'CAPABILITY_MISSING'],
      [calendarEvent(bench.orgA, { maxCostCents: 1001 }), 'CAPABILITY_COST_EXCEEDED'],
    ];
    for (const [action, code] of cases) {
      const result = await gw.execute(bench.orgA, action);
      expect(result, code).toMatchObject({ status: 'DENIED', decision: { ruleCode: code } });
      const [audit] = await decisions((action as { logicalActionId: string }).logicalActionId);
      expect(audit, code).toMatchObject({ outcome: 'DENY', ruleCode: code });
    }
    await bench.db.update(schema.agents).set({ active: false }).where(and(eq(schema.agents.organizationId, bench.orgA), eq(schema.agents.key, 'cfo')));
    try {
      expect(await gw.execute(bench.orgA, calendarEvent(bench.orgA))).toMatchObject({ decision: { ruleCode: 'AGENT_INACTIVE' } });
    } finally {
      await bench.db.update(schema.agents).set({ active: true }).where(and(eq(schema.agents.organizationId, bench.orgA), eq(schema.agents.key, 'cfo')));
    }
    expect(allCalls(providers)).toBe(0);
    const [unknownAgent] = await bench.db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.ruleCode, 'AGENT_UNKNOWN'), eq(auditEvents.organizationId, bench.orgA)));
    expect(unknownAgent?.agentKey).toBe('fantasma');
  });

  it("l'audit di un rifiuto non si perde in silenzio: se non si scrive, l'operazione fallisce", async () => {
    const { gw, providers } = gateway();
    await bench.db.execute(sql`
      create function test_audit_guasto() returns trigger language plpgsql as $$
      begin raise exception 'audit guasto'; end $$`);
    await bench.db.execute(sql`
      create trigger test_audit_guasto before insert on audit_events
      for each row when (new.kind = 'governor_decision') execute function test_audit_guasto()`);
    try {
      const denied = { ...calendarEvent(bench.orgA), operationType: 'shell.execute_any_command' };
      await expect(gw.execute(bench.orgA, denied)).rejects.toMatchObject({ code: 'AUDIT_WRITE_FAILED' });
      // anche per un'azione consentita: niente audit ⇒ niente prenotazione né effetto
      const allowed = calendarEvent(bench.orgA);
      await expect(gw.execute(bench.orgA, allowed)).rejects.toBeInstanceOf(GovernanceError);
      expect(await ledgerRows(allowed.logicalActionId)).toEqual([]);
      expect(providers.calendar.calls).toHaveLength(0);
    } finally {
      await bench.db.execute(sql`drop trigger test_audit_guasto on audit_events`);
      await bench.db.execute(sql`drop function test_audit_guasto()`);
    }
  });

  it("isolamento: un'azione di un'altra azienda è rifiutata; il ledger di A non si vede da B", async () => {
    const { gw, providers } = gateway();
    const foreign = calendarEvent(bench.orgB);
    expect(await gw.execute(bench.orgA, foreign)).toMatchObject({ status: 'DENIED', decision: { ruleCode: 'ATTRIBUTE_INVALID' } });
    // B non ha capability: le concessioni di A non valgono per B
    expect(await gw.execute(bench.orgB, foreign)).toMatchObject({ status: 'DENIED', decision: { ruleCode: 'CAPABILITY_MISSING' } });
    const own = calendarEvent(bench.orgA);
    const done = await gw.execute(bench.orgA, own);
    if (done.status !== 'COMPLETED') throw new Error('atteso COMPLETED');
    await expect(gw.reconcile(bench.orgB, done.ledgerId)).rejects.toMatchObject({ code: 'LEDGER_NOT_FOUND' });
    // stessa azione logica in B: un'altra azione, non un replay di A
    expect(providers.calendar.calls).toHaveLength(1);
    await expect(gw.execute('non-un-uuid', own)).rejects.toMatchObject({ code: 'ORGANIZATION_INVALID' });
  });
});

describe('registrazione dei fornitori', () => {
  it('nessun comando generico: un fornitore che dichiara operazioni non sue o non registrate è rifiutato', () => {
    const make = (provider: FakeProvider) => () =>
      new ToolGateway({ db: bench.db, providers: [provider], executorId: 'w' });
    expect(make(new FakeProvider({ name: 'shell', operations: ['shell.execute_any_command'] }))).toThrow(/non registrata/);
    expect(make(new FakeProvider({ name: 'gmail', operations: ['calendar.event.create'] }))).toThrow(/non sua/);
    expect(
      () =>
        new ToolGateway({
          db: bench.db,
          providers: [
            new FakeProvider({ name: 'gmail', operations: ['mail.message.send'] }),
            new FakeProvider({ name: 'gmail', operations: ['mail.message.send'] }),
          ],
          executorId: 'w',
        }),
    ).toThrow(/Due fornitori/);
    expect(() => new ToolGateway({ db: bench.db, providers: [], executorId: 'w', timeoutMs: 10, leaseMs: 10 })).toThrow(
      /minore del lease/,
    );
  });

  it('operazione consentita senza fornitore registrato ⇒ errore prima della prenotazione', async () => {
    const gw = new ToolGateway({ db: bench.db, providers: [], executorId: 'w', clock: bench.clock });
    const action = calendarEvent(bench.orgA);
    await expect(gw.execute(bench.orgA, action)).rejects.toMatchObject({ code: 'PROVIDER_NOT_REGISTERED' });
    expect(await ledgerRows(action.logicalActionId)).toEqual([]);
  });
});
