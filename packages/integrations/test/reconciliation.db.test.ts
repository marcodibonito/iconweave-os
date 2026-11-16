import { and, eq, schema, sql } from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeManually,
  lastVerificationOf,
  manualCloseBlock,
  type ManualCloseInput,
  manualEvidenceOf,
  requestVerification,
  setEmergencyStop,
  ToolGateway,
  type ToolGatewayOptions,
  uncertainSince,
} from '../src/index.js';
import { type Bench, calendarEvent, fakeProviders, grant, ownerGrant, startBench, waitFor } from './setup.js';

// Riconciliazione del proprietario su PostgreSQL reale con fornitori simulati: verifica (che registra sempre l'esito),
// chiusura a mano con prova, nessuna riesecuzione della stessa azione logica. ID dal catalogo (sezione 27).

let bench: Bench;
const { externalActionLedger: ledger, auditEvents } = schema;

beforeAll(async () => {
  bench = await startBench();
  for (const [org, user] of [
    [bench.orgA, bench.userA],
    [bench.orgB, bench.userB],
  ] as const) {
    await ownerGrant(bench, org, user, grant({ operationType: 'calendar.event.create' }));
    await ownerGrant(bench, org, user, grant({ operationType: 'telegram.notification.send' }));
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

const rowOf = async (logicalActionId: string, org = bench.orgA) => {
  const [row] = await bench.db.select().from(ledger).where(and(eq(ledger.organizationId, org), eq(ledger.logicalActionId, logicalActionId)));
  if (!row) throw new Error('Riga non trovata');
  return row;
};

const auditOf = (ledgerId: string) =>
  bench.db.select().from(auditEvents).where(eq(auditEvents.ledgerId, ledgerId)).orderBy(auditEvents.createdAt);

/** Un'azione rimasta incerta: l'effetto avviene, la risposta si perde (o no, con `effect: false`). */
async function uncertainAction(gw: ToolGateway, providers: ReturnType<typeof fakeProviders>, org = bench.orgA, effect = true) {
  providers.calendar.script(effect ? { kind: 'throw_after_effect' } : { kind: 'throw_before_effect' });
  const action = calendarEvent(org);
  expect((await gw.execute(org, action)).status).toBe('UNKNOWN');
  return { action, row: await rowOf(action.logicalActionId, org) };
}

const occurred = (ledgerId: string, fields: Partial<ManualCloseInput> = {}): ManualCloseInput => ({
  organizationId: bench.orgA,
  userId: bench.userA,
  ledgerId,
  outcome: 'occurred',
  checked: 'Calendario dedicato: evento cercato per identificativo nella vista web',
  remoteReference: 'evento-trovato-123',
  now: bench.clock.now(),
  ...fields,
});

const notOccurred = (ledgerId: string, fields: Partial<ManualCloseInput> = {}): ManualCloseInput => ({
  ...occurred(ledgerId),
  outcome: 'not_occurred',
  remoteReference: null,
  duplicatePrevention: "L'identificativo dell'evento è derivato dalla scadenza: un secondo inserimento sarebbe rifiutato",
  ...fields,
});

describe('verifica presso il fornitore', () => {
  it('T05: crash dopo l\'effetto ⇒ UNKNOWN; la verifica trova la prova ⇒ COMPLETED, nessuna seconda chiamata di esecuzione', async () => {
    const { gw, providers } = gateway();
    const { action, row } = await uncertainAction(gw, providers);
    expect(manualCloseBlock(row, false)).toBe('VERIFICATION_NEVER_ATTEMPTED');
    expect(await gw.reconcile(bench.orgA, row.id)).toMatchObject({ status: 'COMPLETED', evidence: { verification: 'found', manual: false } });
    // il fornitore riceve l'istante della prenotazione, per limitare la ricerca (invio di email)
    expect(providers.calendar.verifyCalls.at(-1)?.reservedAt).toBe(new Date(row.createdAt).toISOString());
    const after = await rowOf(action.logicalActionId);
    expect(lastVerificationOf(after)).toMatchObject({ outcome: 'found' });
    expect(manualCloseBlock(after, false)).toBe('NOT_UNCERTAIN');
    expect(await gw.execute(bench.orgA, action)).toMatchObject({ status: 'COMPLETED', replayed: true, manuallyReconciled: false });
    expect(providers.calendar.calls).toHaveLength(1);
    expect(providers.calendar.effects).toHaveLength(1);
    expect((await auditOf(row.id)).filter((e) => e.kind === 'reconciliation').map((e) => e.details)).toEqual([
      expect.objectContaining({ status: 'COMPLETED', verification: 'found' }),
    ]);
  });

  it('T06: fornitore senza verifica ⇒ resta incerta e bloccata, la verifica registra «non verificabile» nella riga e nell\'audit', async () => {
    const { gw, providers } = gateway(fakeProviders({ verification: 'unsupported' }));
    const { action, row } = await uncertainAction(gw, providers);
    const result = await gw.reconcile(bench.orgA, row.id);
    expect(result).toMatchObject({ status: 'VERIFICATION_UNSUPPORTED', evidence: { verification: 'unsupported', reason: 'VERIFY_NOT_AVAILABLE' } });
    const after = await rowOf(action.logicalActionId);
    expect(after).toMatchObject({ status: 'UNKNOWN', reconciliationEvidence: { verification: 'unsupported', manual: false } });
    expect(manualCloseBlock(after, false)).toBeNull();
    expect((await gw.execute(bench.orgA, action)).status).toBe('UNKNOWN');
    expect(providers.calendar.calls).toHaveLength(1);
    const [audit] = (await auditOf(row.id)).filter((e) => e.kind === 'reconciliation');
    expect(audit).toMatchObject({ actorKind: 'system', details: { status: 'VERIFICATION_UNSUPPORTED', verification: 'unsupported' } });
  });

  it('T06: nessun fornitore registrato per l\'operazione ⇒ «non verificabile» (PROVIDER_NOT_REGISTERED)', async () => {
    const { gw, providers } = gateway();
    const { row } = await uncertainAction(gw, providers);
    const { calendar: _calendar, ...withoutCalendar } = fakeProviders();
    const other = new ToolGateway({ db: bench.db, providers: Object.values(withoutCalendar), executorId: 'worker-2', clock: bench.clock });
    expect(await other.reconcile(bench.orgA, row.id)).toMatchObject({
      status: 'VERIFICATION_UNSUPPORTED',
      evidence: { verification: 'unsupported', reason: 'PROVIDER_NOT_REGISTERED' },
    });
  });

  it('verifica inconcludente ⇒ «non concluso» nella riga; la chiusura a mano diventa ammessa', async () => {
    const { gw, providers } = gateway(fakeProviders({ verification: 'inconclusive' }));
    const { action, row } = await uncertainAction(gw, providers);
    expect((await gw.reconcile(bench.orgA, row.id)).status).toBe('UNKNOWN');
    const after = await rowOf(action.logicalActionId);
    expect(lastVerificationOf(after)?.outcome).toBe('inconclusive');
    expect(manualCloseBlock(after, false)).toBeNull();
    expect(manualCloseBlock(after, true)).toBe('VERIFICATION_PENDING');
  });

  it('una verifica rimasta a metà (RECONCILING oltre il lease) torna incerta con «non concluso» e si ripete', async () => {
    const { gw, providers } = gateway(fakeProviders({ verification: 'inconclusive' }), { leaseMs: 1_000, timeoutMs: 500 });
    const { action, row } = await uncertainAction(gw, providers);
    await bench.db.update(ledger).set({ status: 'RECONCILING' }).where(eq(ledger.id, row.id));
    expect(await gw.reconcile(bench.orgA, row.id)).toMatchObject({ status: 'NOT_RECONCILABLE', current: 'RECONCILING' });
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    expect((await gw.reconcile(bench.orgA, row.id)).status).toBe('UNKNOWN');
    const kinds = (await auditOf(row.id)).filter((e) => e.kind === 'reconciliation').map((e) => (e.details as { evidence?: { interrupted?: boolean } }).evidence?.interrupted ?? false);
    expect(kinds).toEqual([true, false]);
    expect((await rowOf(action.logicalActionId)).status).toBe('UNKNOWN');
  });

  it('richiesta di verifica: audit del proprietario e lavoro nella stessa transazione; rifiutata se non incerta o già in coda', async () => {
    const { gw, providers } = gateway();
    const { row } = await uncertainAction(gw, providers);
    const jobs: Array<{ organizationId: string; ledgerId: string }> = [];
    await requestVerification(bench.db, { organizationId: bench.orgA, userId: bench.userA, ledgerId: row.id }, async (_tx, job) => {
      jobs.push(job);
      return true;
    });
    expect(jobs).toEqual([{ organizationId: bench.orgA, ledgerId: row.id }]);
    // la coda dice «già in coda»: niente audit, 409
    await expect(
      requestVerification(bench.db, { organizationId: bench.orgA, userId: bench.userA, ledgerId: row.id }, async () => false),
    ).rejects.toMatchObject({ code: 'RECONCILIATION_VERIFICATION_PENDING' });
    const requested = (await auditOf(row.id)).filter((e) => e.kind === 'reconciliation_requested');
    expect(requested).toHaveLength(1);
    expect(requested[0]).toMatchObject({ actorKind: 'owner', actorUserId: bench.userA });
    // la riga non cambia con la richiesta
    expect((await rowOf(row.logicalActionId)).status).toBe('UNKNOWN');
    await gw.reconcile(bench.orgA, row.id);
    await expect(
      requestVerification(bench.db, { organizationId: bench.orgA, userId: bench.userA, ledgerId: row.id }, async () => true),
    ).rejects.toMatchObject({ code: 'RECONCILIATION_NOT_UNCERTAIN' });
    // altra azienda ⇒ non trovata
    await expect(
      requestVerification(bench.db, { organizationId: bench.orgB, userId: bench.userB, ledgerId: row.id }, async () => true),
    ).rejects.toMatchObject({ code: 'LEDGER_NOT_FOUND' });
  });
});

describe('chiusura a mano', () => {
  it('rifiutata se la verifica non è mai stata tentata; ammessa dopo «non verificabile»; «avvenuto» con riferimento', async () => {
    const { gw, providers } = gateway(fakeProviders({ verification: 'unsupported' }));
    const { action, row } = await uncertainAction(gw, providers);
    await expect(closeManually(bench.db, occurred(row.id))).rejects.toMatchObject({ code: 'RECONCILIATION_VERIFICATION_REQUIRED' });
    await gw.reconcile(bench.orgA, row.id);
    await expect(closeManually(bench.db, occurred(row.id), { verificationPending: async () => true })).rejects.toMatchObject({
      code: 'RECONCILIATION_VERIFICATION_PENDING',
    });
    const closed = await closeManually(bench.db, occurred(row.id));
    expect(closed).toMatchObject({ status: 'COMPLETED', result: null, remoteOperationId: 'evento-trovato-123', reconciledBy: bench.userA });
    const evidence = manualEvidenceOf(closed);
    expect(evidence).toMatchObject({
      manual: true,
      outcome: 'occurred',
      checked: expect.stringContaining('Calendario dedicato'),
      decidedBy: bench.userA,
      previousVerification: { verification: 'unsupported' },
    });
    expect(lastVerificationOf(closed)?.outcome).toBe('unsupported');
    const [audit] = (await auditOf(row.id)).filter((e) => e.kind === 'reconciliation_manual');
    expect(audit).toMatchObject({ actorKind: 'owner', actorUserId: bench.userA, details: { status: 'COMPLETED', outcome: 'occurred' } });

    // dopo la chiusura un nuovo execute della stessa azione logica non richiama il fornitore e regge il risultato assente
    expect(await gw.execute(bench.orgA, action)).toMatchObject({
      status: 'COMPLETED',
      replayed: true,
      manuallyReconciled: true,
      result: null,
      remoteOperationId: 'evento-trovato-123',
    });
    expect(providers.calendar.calls).toHaveLength(1);
    // una seconda chiusura o una nuova verifica non toccano più la riga
    await expect(closeManually(bench.db, notOccurred(row.id))).rejects.toMatchObject({ code: 'RECONCILIATION_NOT_UNCERTAIN' });
    expect(await gw.reconcile(bench.orgA, row.id)).toMatchObject({ status: 'NOT_RECONCILABLE', current: 'COMPLETED' });
  });

  it('«non avvenuto» ⇒ FAILED finale con la prevenzione del doppio effetto; l\'azione logica non si riesegue', async () => {
    const { gw, providers } = gateway(fakeProviders({ verification: 'inconclusive' }));
    const { action, row } = await uncertainAction(gw, providers, bench.orgA, false);
    await gw.reconcile(bench.orgA, row.id);
    const closed = await closeManually(bench.db, notOccurred(row.id));
    expect(closed).toMatchObject({ status: 'FAILED', reconciledBy: bench.userA, lastError: expect.stringMatching(/^MANUAL_RECONCILIATION: /) });
    expect(manualEvidenceOf(closed)).toMatchObject({ outcome: 'not_occurred', duplicatePrevention: expect.stringContaining('identificativo') });
    expect(await gw.execute(bench.orgA, action)).toMatchObject({ status: 'FAILED', replayed: true, errorCode: 'MANUAL_RECONCILIATION' });
    expect(providers.calendar.calls).toHaveLength(1);
    expect(providers.calendar.effects).toHaveLength(0);
  });

  it('rifiutata senza prova o senza il campo richiesto dall\'esito; tetti di lunghezza', async () => {
    const { gw, providers } = gateway(fakeProviders({ verification: 'unsupported' }));
    const { row } = await uncertainAction(gw, providers);
    await gw.reconcile(bench.orgA, row.id);
    for (const input of [
      occurred(row.id, { checked: '   ' }),
      occurred(row.id, { remoteReference: '' }),
      occurred(row.id, { remoteReference: null }),
      notOccurred(row.id, { duplicatePrevention: ' ' }),
      occurred(row.id, { checked: 'x'.repeat(2001) }),
      occurred(row.id, { remoteReference: 'r'.repeat(501) }),
      { ...occurred(row.id), outcome: 'forse' as never },
    ]) {
      await expect(closeManually(bench.db, input)).rejects.toMatchObject({ code: 'RECONCILIATION_EVIDENCE_INVALID' });
    }
    expect((await rowOf(row.logicalActionId)).status).toBe('UNKNOWN');
    expect((await auditOf(row.id)).filter((e) => e.kind === 'reconciliation_manual')).toHaveLength(0);
  });

  it('chiusure concorrenti: una sola vince, l\'altra trova la riga già chiusa', async () => {
    const { gw, providers } = gateway(fakeProviders({ verification: 'unsupported' }));
    const { row } = await uncertainAction(gw, providers);
    await gw.reconcile(bench.orgA, row.id);
    const results = await Promise.allSettled([
      closeManually(bench.db, occurred(row.id)),
      closeManually(bench.db2, notOccurred(row.id)),
    ]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.reason).toMatchObject({ code: 'RECONCILIATION_NOT_UNCERTAIN' });
    expect((await auditOf(row.id)).filter((e) => e.kind === 'reconciliation_manual')).toHaveLength(1);
  });

  it('isolamento: un\'altra azienda non chiude né verifica la riga', async () => {
    const { gw, providers } = gateway(fakeProviders({ verification: 'unsupported' }));
    const { row } = await uncertainAction(gw, providers);
    await gw.reconcile(bench.orgA, row.id);
    await expect(closeManually(bench.db, occurred(row.id, { organizationId: bench.orgB, userId: bench.userB }))).rejects.toMatchObject({
      code: 'LEDGER_NOT_FOUND',
    });
    await expect(gw.reconcile(bench.orgB, row.id)).rejects.toMatchObject({ code: 'LEDGER_NOT_FOUND' });
    // l'utente di un'altra azienda sulla riga giusta: lo rifiuta il database (chiave esterna composta)
    await expect(closeManually(bench.db, occurred(row.id, { userId: bench.userB }))).rejects.toThrow();
    expect((await rowOf(row.logicalActionId)).status).toBe('UNKNOWN');
  });

  it('«incerta da»: l\'ingresso nello stato incerto registrato nell\'audit, in una lettura per tutte le righe', async () => {
    const { gw, providers } = gateway(fakeProviders({ verification: 'inconclusive' }));
    const first = await uncertainAction(gw, providers);
    const second = await uncertainAction(gw, providers);
    await gw.reconcile(bench.orgA, first.row.id);
    const since = await uncertainSince(bench.db, bench.orgA, [first.row.id, second.row.id, crypto.randomUUID()]);
    expect([...since.keys()].sort()).toEqual([first.row.id, second.row.id].sort());
    const [entered] = (await auditOf(first.row.id)).filter((e) => e.kind === 'action_result' && (e.details as { status?: string }).status === 'UNKNOWN');
    expect(since.get(first.row.id)).toBe(new Date(entered?.createdAt ?? '').toISOString());
    expect((await uncertainSince(bench.db, bench.orgB, [first.row.id])).size).toBe(0);
  });
});

describe('T16: arresto di emergenza durante una chiamata', () => {
  it('nessuna nuova azione; la chiamata in volo si verifica e si chiude a mano anche con l\'arresto attivo', async () => {
    const providers = fakeProviders({ verification: 'unsupported' });
    const { gw } = gateway(providers, { timeoutMs: 300 });
    providers.calendar.script({ kind: 'hang', effect: true });
    const inFlightAction = calendarEvent(bench.orgB);
    const inFlight = gw.execute(bench.orgB, inFlightAction);
    await waitFor(() => providers.calendar.calls.length === 1);
    await setEmergencyStop(bench.db, { organizationId: bench.orgB, userId: bench.userB, active: true, reason: 'Prova T16', now: bench.clock.now() });
    try {
      expect(await gw.execute(bench.orgB, calendarEvent(bench.orgB))).toMatchObject({ status: 'DENIED', decision: { ruleCode: 'EMERGENCY_STOP' } });
      expect((await inFlight).status).toBe('UNKNOWN');
      const row = await rowOf(inFlightAction.logicalActionId, bench.orgB);
      await requestVerification(bench.db, { organizationId: bench.orgB, userId: bench.userB, ledgerId: row.id }, async () => true);
      expect((await gw.reconcile(bench.orgB, row.id)).status).toBe('VERIFICATION_UNSUPPORTED');
      const closed = await closeManually(bench.db, occurred(row.id, { organizationId: bench.orgB, userId: bench.userB }));
      expect(closed.status).toBe('COMPLETED');
      // la ripetizione della stessa azione resta un replay, anche durante l'arresto (il Governor la nega prima)
      expect((await gw.execute(bench.orgB, inFlightAction)).status).toBe('DENIED');
      expect(providers.calendar.calls).toHaveLength(1);
      expect(providers.calendar.effects).toHaveLength(1);
    } finally {
      providers.calendar.release();
      await setEmergencyStop(bench.db, { organizationId: bench.orgB, userId: bench.userB, active: false, reason: 'Fine prova', now: bench.clock.now() });
    }
    expect(await gw.execute(bench.orgB, inFlightAction)).toMatchObject({ status: 'COMPLETED', replayed: true, manuallyReconciled: true });
    expect(providers.calendar.calls).toHaveLength(1);
    const ledgerKinds = await bench.db.execute<{ kind: string }>(
      sql`select kind from audit_events where organization_id = ${bench.orgB} and kind like 'reconciliation%' order by created_at`,
    );
    expect(ledgerKinds.map((e) => e.kind)).toEqual(['reconciliation_requested', 'reconciliation', 'reconciliation_manual']);
  });
});
