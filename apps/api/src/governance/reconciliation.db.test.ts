import {
  type ApprovalDetailResponse,
  type ErrorResponse,
  LEDGER_VERIFICATION_QUEUE,
  type LedgerEntryDetailResponse,
  type LedgerEntryResponse,
  type LedgerSummaryResponse,
  type ListResponse,
} from '@iconweave/contracts';
import { approvedActionRequest, changePolicy, currentPolicy, setEmergencyStop, ToolGateway } from '@iconweave/integrations';
import { FakeProvider, presentIfQueuedForTests } from '@iconweave/integrations/testing';
import { PgBoss } from 'pg-boss';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, missingId, NOW, startHarness } from '../testing/crm-harness.js';

// Riconciliazione delle azioni incerte vista dal proprietario, via HTTP su PostgreSQL reale. Le azioni incerte nascono
// dal Tool Gateway vero (Governor non simulato) con un fornitore finto; la verifica accodata la esegue qui una coda
// pg-boss che fa da worker, con il `reconcile` del Gateway. ID dal catalogo della baseline (sezione 27).

let h: Harness;
let api: Api;
let boss: PgBoss;
const clock = { now: () => new Date(NOW) };

const grant = async (organizationId: string, userId: string, agentKey: string, operationType: string, maxLevel: 'L1' | 'L2') => {
  const { version } = await currentPolicy(h.db, organizationId);
  await changePolicy(h.db, {
    organizationId,
    actor: { kind: 'owner', userId },
    expectedVersion: version,
    command: {
      kind: 'grant',
      capability: { agentKey, operationType, maxLevel, allowedResources: null, allowedRecipients: null, maxCostCentsPerAction: 0, expiresAt: null },
    },
    reason: 'Prova',
    evidence: 'Banco di prova',
    now: new Date(NOW),
  });
};

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
  for (const [organizationId, userId] of [
    [h.organizationA, h.userA],
    [h.organizationB, h.userB],
  ] as const) {
    await grant(organizationId, userId, 'cfo', 'calendar.event.create', 'L1');
    await grant(organizationId, userId, 'cmo', 'mail.message.send', 'L2');
  }
  boss = new PgBoss({ connectionString: h.databaseUrl, supervise: false, schedule: false, migrate: true });
  await boss.start();
});

afterAll(async () => {
  await boss?.stop({ graceful: true });
  await h?.close();
});

afterEach(async () => {
  await h.resetNow();
});

type Verification = 'supported' | 'inconclusive' | 'unsupported';
const calendarProvider = (verification: Verification = 'unsupported') =>
  new FakeProvider({ name: 'google-calendar', operations: ['calendar.event.create'], verification });
const gatewayWith = (provider: FakeProvider) =>
  new ToolGateway({ db: h.db, providers: [provider], executorId: 'api-prova', clock, leaseMs: 60_000, timeoutMs: 5_000 });

let sequence = 0;
/** Azione di calendario con esito incerto (eccezione dopo l'effetto, o prima con `effect = false`). */
async function uncertain(organizationId = h.organizationA, verification: Verification = 'unsupported', effect = true) {
  const provider = calendarProvider(verification);
  provider.script(effect ? { kind: 'throw_after_effect' } : { kind: 'throw_before_effect' });
  const gateway = gatewayWith(provider);
  const action = {
    organizationId,
    agentKey: 'cfo',
    logicalActionId: `calendar:create:riconciliazione:${++sequence}`,
    operationType: 'calendar.event.create',
    payload: { calendarId: 'calendar:scadenze', title: 'Scadenza', start: '2026-11-20', end: '2026-11-21' },
    maxCostCents: 0,
  };
  const result = await gateway.execute(organizationId, action);
  if (result.status !== 'UNKNOWN') throw new Error(`atteso UNKNOWN, ricevuto ${result.status}`);
  return { ledgerId: result.ledgerId, action, provider, gateway };
}

/** Fa da worker: prende i lavori di verifica in coda e li esegue con il Gateway dato. */
async function runVerifications(gateway: ToolGateway) {
  const jobs = await boss.fetch<{ organizationId: string; ledgerId: string }>(LEDGER_VERIFICATION_QUEUE, { batchSize: 20 });
  for (const job of jobs) {
    await gateway.reconcile(job.data.organizationId, job.data.ledgerId);
    await boss.complete(LEDGER_VERIFICATION_QUEUE, job.id);
  }
  return jobs.length;
}

const detail = async (id: string, session?: string) => {
  const reply = await api<LedgerEntryDetailResponse>(`/ledger/${id}`, session ? { session } : {});
  expect(reply.status).toBe(200);
  return reply.body;
};
const verify = (id: string, session?: string) =>
  api<LedgerEntryDetailResponse & ErrorResponse & { field?: string }>(`/ledger/${id}/verification`, {
    method: 'POST',
    body: {},
    ...(session ? { session } : {}),
  });
const closeByHand = (id: string, body: Record<string, unknown>, session?: string) =>
  api<LedgerEntryDetailResponse & ErrorResponse & { field?: string }>(`/ledger/${id}/manual-reconciliation`, {
    method: 'POST',
    body,
    ...(session ? { session } : {}),
  });
const occurred = { outcome: 'occurred', checked: 'Calendario dedicato, vista web', remoteReference: 'evento-123' };
const notOccurred = { outcome: 'not_occurred', checked: 'Calendario dedicato, nessun evento', duplicatePrevention: 'La sincronizzazione riscrive con una nuova azione' };

/** Azione incerta con una verifica già fatta che non ha concluso (o non è possibile): da qui si chiude a mano. */
async function verifiedInconclusively(organizationId = h.organizationA, session?: string, verification: Verification = 'unsupported') {
  const made = await uncertain(organizationId, verification);
  expect((await verify(made.ledgerId, session)).status).toBe(200);
  expect(await runVerifications(made.gateway)).toBe(1);
  return made;
}

describe('accesso', () => {
  it('senza sessione ⇒ 401 sui nuovi indirizzi', async () => {
    const id = missingId();
    for (const [path, method] of [
      ['/ledger/summary', 'GET'],
      [`/ledger/${id}/verification`, 'POST'],
      [`/ledger/${id}/manual-reconciliation`, 'POST'],
    ] as const) {
      const reply = await api<ErrorResponse>(path, { method, session: null, ...(method === 'POST' ? { body: {} } : {}) });
      expect(reply.status, `${method} ${path}`).toBe(401);
    }
  });
});

describe('stato della riconciliazione', () => {
  it("azione appena incerta: da quando, nessuna verifica, verifica ammessa, chiusura a mano non ancora (409 col perché)", async () => {
    const { ledgerId } = await uncertain();
    const one = await detail(ledgerId);
    expect(one.status).toBe('UNKNOWN');
    expect(one.reconciliation).toMatchObject({
      overdue: false,
      lastVerification: null,
      verificationPending: false,
      verificationAllowed: true,
      manualCloseAllowed: false,
      manualCloseBlockedBy: 'VERIFICATION_NEVER_ATTEMPTED',
      manual: null,
    });
    expect(one.reconciliation.uncertainSince).not.toBeNull();
    expect(one.reconciliationHistory.map((e) => [e.kind, e.details.status])).toEqual([['action_result', 'UNKNOWN']]);
    const refused = await closeByHand(ledgerId, occurred);
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('RECONCILIATION_VERIFICATION_REQUIRED');
    expect((await detail(ledgerId)).status).toBe('UNKNOWN');
  });

  it('T06: incerta da oltre 24 ore (orologio sostituito) ⇒ segnalata nella scheda, nell\'elenco e nel riepilogo', async () => {
    const { ledgerId } = await uncertain();
    const since = (await detail(ledgerId)).reconciliation.uncertainSince;
    if (!since) throw new Error('manca da quando');
    await h.setNow(new Date(Date.parse(since) + 23 * 3_600_000).toISOString());
    expect((await detail(ledgerId)).reconciliation.overdue).toBe(false);
    const before = (await api<LedgerSummaryResponse>('/ledger/summary')).body.overdue;
    await h.setNow(new Date(Date.parse(since) + 25 * 3_600_000).toISOString());
    expect((await detail(ledgerId)).reconciliation.overdue).toBe(true);
    const listed = (await api<ListResponse<LedgerEntryResponse>>('/ledger?status=UNKNOWN&limit=100')).body.items.find((e) => e.id === ledgerId);
    expect(listed?.reconciliation.overdue).toBe(true);
    expect((await api<LedgerSummaryResponse>('/ledger/summary')).body.overdue).toBeGreaterThan(before);
  });

  it('le righe non incerte hanno lo stato vuoto: niente da verificare né da chiudere', async () => {
    const provider = calendarProvider('supported');
    const result = await gatewayWith(provider).execute(h.organizationA, {
      organizationId: h.organizationA,
      agentKey: 'cfo',
      logicalActionId: `calendar:create:riconciliazione:${++sequence}`,
      operationType: 'calendar.event.create',
      payload: { calendarId: 'calendar:scadenze', title: 'Riuscita', start: '2026-11-20', end: '2026-11-21' },
      maxCostCents: 0,
    });
    if (result.status !== 'COMPLETED') throw new Error('attesa COMPLETED');
    const one = await detail(result.ledgerId);
    expect(one.reconciliation).toEqual({
      uncertainSince: null,
      overdue: false,
      lastVerification: null,
      verificationPending: false,
      verificationAllowed: false,
      manualCloseAllowed: false,
      manualCloseBlockedBy: 'NOT_UNCERTAIN',
      manual: null,
    });
    expect(one.reconciliationHistory).toEqual([]);
    expect((await verify(result.ledgerId)).body.code).toBe('RECONCILIATION_NOT_UNCERTAIN');
    expect((await closeByHand(result.ledgerId, occurred)).body.code).toBe('RECONCILIATION_NOT_UNCERTAIN');
  });
});

describe('verifica presso il fornitore', () => {
  it('accodata con l\'audit del proprietario; seconda richiesta e chiusura a mano mentre aspetta ⇒ 409; poi l\'esito apre la chiusura', async () => {
    const { ledgerId, gateway, provider } = await uncertain();
    const started = await verify(ledgerId);
    expect(started.status).toBe(200);
    expect(started.body.reconciliation).toMatchObject({ verificationPending: true, verificationAllowed: false, manualCloseBlockedBy: 'VERIFICATION_PENDING' });
    expect(started.body.reconciliationHistory.at(-1)).toMatchObject({ kind: 'reconciliation_requested', actorKind: 'owner', actorUserId: h.userA });
    const again = await verify(ledgerId);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('RECONCILIATION_VERIFICATION_PENDING');
    // la richiesta rifiutata non lascia audit
    expect((await detail(ledgerId)).reconciliationHistory.filter((e) => e.kind === 'reconciliation_requested')).toHaveLength(1);
    const early = await closeByHand(ledgerId, occurred);
    expect(early.status).toBe(409);
    expect(early.body.code).toBe('RECONCILIATION_VERIFICATION_PENDING');

    expect(await runVerifications(gateway)).toBe(1);
    const after = await detail(ledgerId);
    expect(after.status).toBe('UNKNOWN');
    expect(after.reconciliation).toMatchObject({
      lastVerification: { outcome: 'unsupported' },
      verificationPending: false,
      verificationAllowed: true,
      manualCloseAllowed: true,
      manualCloseBlockedBy: null,
    });
    expect(after.reconciliationHistory.map((e) => e.kind)).toEqual(['action_result', 'reconciliation_requested', 'reconciliation']);
    expect(provider.calls).toHaveLength(1);
  });

  it('T05: la verifica trova la prova da sola ⇒ COMPLETED senza chiusura a mano, senza rieseguire', async () => {
    const { ledgerId, gateway, provider, action } = await uncertain(h.organizationA, 'supported');
    expect((await verify(ledgerId)).status).toBe(200);
    expect(await runVerifications(gateway)).toBe(1);
    const one = await detail(ledgerId);
    expect(one.status).toBe('COMPLETED');
    expect(one.reconciliation).toMatchObject({ lastVerification: { outcome: 'found' }, manual: null, manualCloseBlockedBy: 'NOT_UNCERTAIN' });
    expect(await gateway.execute(h.organizationA, action)).toMatchObject({ status: 'COMPLETED', replayed: true, manuallyReconciled: false });
    expect(provider.calls).toHaveLength(1);
  });

  it('mancata esecuzione verificata ⇒ FAILED con prova automatica', async () => {
    const { ledgerId, gateway } = await uncertain(h.organizationA, 'supported', false);
    expect((await verify(ledgerId)).status).toBe(200);
    await runVerifications(gateway);
    expect(await detail(ledgerId)).toMatchObject({ status: 'FAILED', reconciliation: { lastVerification: { outcome: 'absent' }, manual: null } });
  });
});

describe('chiusura a mano', () => {
  it('campi mancanti o di troppo ⇒ 400 con il campo; la riga non cambia', async () => {
    const { ledgerId } = await verifiedInconclusively();
    const cases: [Record<string, unknown>, string][] = [
      [{}, 'outcome'],
      [{ outcome: 'forse', checked: 'x' }, 'outcome'],
      [{ outcome: 'occurred', remoteReference: 'r' }, 'checked'],
      [{ outcome: 'occurred', checked: '   ', remoteReference: 'r' }, 'checked'],
      [{ outcome: 'occurred', checked: 'Calendario' }, 'remoteReference'],
      [{ outcome: 'not_occurred', checked: 'Calendario' }, 'duplicatePrevention'],
      [{ outcome: 'not_occurred', checked: 'Calendario', duplicatePrevention: '  ' }, 'duplicatePrevention'],
      [{ outcome: 'occurred', checked: 'x'.repeat(2001), remoteReference: 'r' }, 'checked'],
      [{ outcome: 'occurred', checked: 'x', remoteReference: 'r'.repeat(501) }, 'remoteReference'],
    ];
    for (const [body, field] of cases) {
      const reply = await closeByHand(ledgerId, body);
      expect(reply.status, JSON.stringify(body).slice(0, 60)).toBe(400);
      expect(reply.body).toMatchObject({ code: 'REQUEST_INVALID', field });
    }
    // campi estranei (autore, azienda) non ammessi
    const extra = await closeByHand(ledgerId, { ...occurred, decidedBy: h.userB });
    expect(extra.status).toBe(400);
    expect((await detail(ledgerId)).status).toBe('UNKNOWN');
  });

  it('«avvenuto» ⇒ COMPLETED con il riferimento remoto e la prova (autore, quando); il replay non chiama il fornitore', async () => {
    const { ledgerId, action, provider, gateway } = await verifiedInconclusively(h.organizationA, undefined, 'inconclusive');
    const reply = await closeByHand(ledgerId, { ...occurred, checked: '  <b>Calendario</b> https://calendar.google.com/x  ' });
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({
      status: 'COMPLETED',
      remoteOperationId: 'evento-123',
      result: null,
      reconciliation: {
        lastVerification: { outcome: 'inconclusive' },
        manualCloseAllowed: false,
        manualCloseBlockedBy: 'NOT_UNCERTAIN',
        manual: {
          outcome: 'occurred',
          checked: '<b>Calendario</b> https://calendar.google.com/x',
          remoteReference: 'evento-123',
          duplicatePrevention: null,
          decidedBy: h.userA,
          decidedAt: NOW,
        },
      },
    });
    expect(reply.body.reconciliationHistory.at(-1)).toMatchObject({
      kind: 'reconciliation_manual',
      actorKind: 'owner',
      actorUserId: h.userA,
      details: { status: 'COMPLETED', outcome: 'occurred' },
    });
    expect(await gateway.execute(h.organizationA, action)).toMatchObject({ status: 'COMPLETED', replayed: true, manuallyReconciled: true, result: null });
    expect(provider.calls).toHaveLength(1);
    // finita: né un'altra chiusura né una verifica
    expect((await closeByHand(ledgerId, notOccurred)).body.code).toBe('RECONCILIATION_NOT_UNCERTAIN');
    expect((await verify(ledgerId)).body.code).toBe('RECONCILIATION_NOT_UNCERTAIN');
  });

  it('«non avvenuto» ⇒ FAILED con come si evita un secondo effetto; il replay resta FAILED senza chiamate', async () => {
    const { ledgerId, action, provider, gateway } = await verifiedInconclusively();
    const reply = await closeByHand(ledgerId, notOccurred);
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({
      status: 'FAILED',
      remoteOperationId: null,
      reconciliation: { manual: { outcome: 'not_occurred', remoteReference: null, duplicatePrevention: notOccurred.duplicatePrevention } },
    });
    expect(reply.body.lastError).toMatch(/^MANUAL_RECONCILIATION/);
    expect(await gateway.execute(h.organizationA, action)).toMatchObject({ status: 'FAILED', replayed: true, errorCode: 'MANUAL_RECONCILIATION' });
    expect(provider.calls).toHaveLength(1);
  });

  it('chiusure concorrenti: una sola vince, l\'altra 409', async () => {
    const { ledgerId } = await verifiedInconclusively();
    const replies = await Promise.all([closeByHand(ledgerId, occurred), closeByHand(ledgerId, notOccurred), closeByHand(ledgerId, occurred)]);
    expect(replies.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    expect(replies.filter((r) => r.status === 409).every((r) => r.body.code === 'RECONCILIATION_NOT_UNCERTAIN')).toBe(true);
    const one = await detail(ledgerId);
    expect(one.reconciliationHistory.filter((e) => e.kind === 'reconciliation_manual')).toHaveLength(1);
  });

  it('T16: con l\'arresto di emergenza attivo verifica e chiusura a mano restano possibili', async () => {
    const { ledgerId, gateway } = await uncertain();
    await setEmergencyStop(h.db, { organizationId: h.organizationA, userId: h.userA, active: true, reason: 'Prova T16', now: new Date(NOW) });
    try {
      expect((await verify(ledgerId)).status).toBe(200);
      await runVerifications(gateway);
      expect((await closeByHand(ledgerId, occurred)).status).toBe(200);
    } finally {
      await setEmergencyStop(h.db, { organizationId: h.organizationA, userId: h.userA, active: false, reason: 'Fine', now: new Date(NOW) });
    }
  });
});

describe('isolamento tra aziende', () => {
  it("le righe dell'altra azienda rispondono 404 a scheda, verifica e chiusura; il riepilogo conta le proprie", async () => {
    const own = await verifiedInconclusively(h.organizationB, h.sessionB);
    const { ledgerId } = await verifiedInconclusively();
    const summaryB = (await api<LedgerSummaryResponse>('/ledger/summary', { session: h.sessionB })).body;
    for (const reply of [
      await api<ErrorResponse>(`/ledger/${ledgerId}`, { session: h.sessionB }),
      await verify(ledgerId, h.sessionB),
      await closeByHand(ledgerId, occurred, h.sessionB),
      await verify('non-un-id'),
      await closeByHand('non-un-id', occurred),
      await verify(missingId()),
    ]) {
      expect(reply.status).toBe(404);
    }
    expect((await detail(ledgerId)).status).toBe('UNKNOWN');
    expect(summaryB).toMatchObject({ uncertain: 1, manualCloseAllowed: 1 });
    expect((await closeByHand(own.ledgerId, occurred, h.sessionB)).body.reconciliation.manual?.decidedBy).toBe(h.userB);
    expect((await api<LedgerSummaryResponse>('/ledger/summary', { session: h.sessionB })).body).toMatchObject({ uncertain: 0, manualCloseAllowed: 0 });
  });
});

describe('riepilogo', () => {
  it('conta le incerte, quelle da chiudere a mano e le esecuzioni in corso', async () => {
    const before = (await api<LedgerSummaryResponse>('/ledger/summary')).body;
    await uncertain();
    await verifiedInconclusively();
    const after = (await api<LedgerSummaryResponse>('/ledger/summary')).body;
    expect(after.uncertain).toBe(before.uncertain + 2);
    expect(after.manualCloseAllowed).toBe(before.manualCloseAllowed + 1);
    expect(after.executing).toBe(0);
  });
});

describe('consenso usato con esito incerto', () => {
  it('la scheda del consenso mostra la riga chiusa a mano dal proprietario', async () => {
    const gmail = new FakeProvider({ name: 'gmail', operations: ['mail.message.send'], verification: 'unsupported' });
    const gateway = new ToolGateway({ db: h.db, providers: [gmail], executorId: 'api-prova', clock, leaseMs: 60_000, timeoutMs: 5_000 });
    const requested = await gateway.execute(h.organizationA, {
      organizationId: h.organizationA,
      agentKey: 'cmo',
      logicalActionId: `email-riconciliazione-${++sequence}`,
      operationType: 'mail.message.send',
      payload: { mailbox: 'info@example.test', to: ['cliente@example.test'], subject: 'Offerta', body: 'Testo' },
      maxCostCents: 0,
    });
    if (requested.status !== 'APPROVAL_REQUIRED') throw new Error('atteso APPROVAL_REQUIRED');
    const approvalId = requested.approvalId;
    await presentIfQueuedForTests(h.db, approvalId); // fuori dal tetto giornaliero, che qui non si prova
    const current = (await api<ApprovalDetailResponse>(`/approvals/${approvalId}`)).body;
    const decided = await api(`/approvals/${approvalId}/decision`, {
      method: 'POST',
      body: { decision: 'approve', expectedPayloadHash: current.payloadHash, expectedVersion: current.version },
    });
    expect(decided.status).toBe(200);
    const action = await approvedActionRequest(h.db, h.organizationA, approvalId);
    if (!action) throw new Error('azione approvata non trovata');
    gmail.script({ kind: 'throw_after_effect' });
    const outcome = await gateway.execute(h.organizationA, action);
    if (outcome.status !== 'UNKNOWN') throw new Error(`atteso UNKNOWN, ricevuto ${outcome.status}`);
    expect((await verify(outcome.ledgerId)).status).toBe(200);
    expect(await runVerifications(gateway)).toBe(1);
    expect((await closeByHand(outcome.ledgerId, { ...occurred, remoteReference: 'messaggio-42' })).status).toBe(200);
    const approval = (await api<ApprovalDetailResponse>(`/approvals/${approvalId}`)).body;
    expect(approval).toMatchObject({ status: 'CONSUMED', ledgerStatus: 'COMPLETED' });
    expect(approval.ledger).toMatchObject({
      status: 'COMPLETED',
      remoteOperationId: 'messaggio-42',
      reconciliation: { manual: { outcome: 'occurred', decidedBy: h.userA } },
    });
    expect(gmail.calls).toHaveLength(1);
  });
});
