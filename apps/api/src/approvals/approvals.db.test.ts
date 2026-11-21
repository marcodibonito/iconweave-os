import {
  APPROVAL_EXECUTION_QUEUE,
  APPROVAL_STATUSES,
  type ApprovalDetailResponse,
  type ApprovalResponse,
  type ApprovalSummaryResponse,
  type AuditEventResponse,
  type ListResponse,
} from '@iconweave/contracts';
import { eq, schema, sql } from '@iconweave/database';
import { APPROVAL_STATUSES as GOVERNOR_APPROVAL_STATUSES, APPROVAL_TTL_MS } from '@iconweave/governor';
import { approvedActionRequest, changePolicy, currentPolicy, setEmergencyStop, ToolGateway } from '@iconweave/integrations';
import { FakeProvider, presentIfQueuedForTests } from '@iconweave/integrations/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, missingId, NOW, startHarness } from '../testing/crm-harness.js';

// Consensi del proprietario via HTTP, su PostgreSQL reale. Le richieste nascono dal Tool Gateway vero (Governor non
// simulato) con un fornitore finto; l'API decide, revoca e accoda, ma non esegue mai l'azione.

let h: Harness;
let api: Api;
const clock = { now: () => new Date(NOW) };

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
  for (const [organizationId, userId] of [
    [h.organizationA, h.userA],
    [h.organizationB, h.userB],
  ] as const) {
    const { version } = await currentPolicy(h.db, organizationId);
    await changePolicy(h.db, {
      organizationId,
      actor: { kind: 'owner', userId },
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
      now: new Date(NOW),
    });
  }
});

afterAll(async () => {
  await h?.close();
});

afterEach(async () => {
  await h.resetNow();
});

const gmail = new FakeProvider({ name: 'gmail', operations: ['mail.message.send'] });
const gateway = () => new ToolGateway({ db: h.db, providers: [gmail], executorId: 'api-prova', clock, leaseMs: 60_000, timeoutMs: 5_000 });

let sequence = 0;
async function requested(organizationId = h.organizationA, subject = 'Offerta'): Promise<string> {
  const result = await gateway().execute(organizationId, {
    organizationId,
    agentKey: 'cmo',
    logicalActionId: `email-api-${++sequence}`,
    operationType: 'mail.message.send',
    payload: { mailbox: 'info@example.test', to: ['cliente@example.test'], subject, body: 'Testo' },
    maxCostCents: 0,
  });
  if (result.status !== 'APPROVAL_REQUIRED') throw new Error(`atteso APPROVAL_REQUIRED, ricevuto ${result.status}`);
  // queste prove non riguardano il tetto giornaliero: la richiesta in coda la si guarda subito
  await presentIfQueuedForTests(h.db, result.approvalId, new Date(NOW));
  return result.approvalId;
}

async function detail(id: string, session?: string) {
  const reply = await api<ApprovalDetailResponse>(`/approvals/${id}`, session ? { session } : {});
  expect(reply.status).toBe(200);
  return reply.body;
}

async function decide(id: string, decision: 'approve' | 'reject', extra: Record<string, unknown> = {}, session?: string) {
  const current = await detail(id, session);
  return api<ApprovalDetailResponse>(`/approvals/${id}/decision`, {
    method: 'POST',
    body: { decision, expectedPayloadHash: current.payloadHash, expectedVersion: current.version, ...extra },
    ...(session ? { session } : {}),
  });
}

/** Lavori accodati per il consenso; lo schema di pg-boss nasce al primo accodamento, prima non ci sono lavori. */
async function jobsFor(approvalId: string) {
  const [exists] = await h.db.execute<{ ok: boolean }>(sql`select to_regclass('pgboss.job') is not null as ok`);
  if (!exists?.ok) return [];
  const rows = await h.db.execute<{ data: Record<string, unknown> }>(
    sql`select data from pgboss.job where name = ${APPROVAL_EXECUTION_QUEUE} and data->>'approvalId' = ${approvalId}`,
  );
  return rows.map((j) => j.data);
}

describe('sessione e contratti', () => {
  it('senza sessione ⇒ 401 su ogni indirizzo', async () => {
    const id = missingId();
    for (const [path, method] of [
      ['/approvals', 'GET'],
      ['/approvals/summary', 'GET'],
      [`/approvals/${id}`, 'GET'],
      [`/approvals/${id}/decision`, 'POST'],
      [`/approvals/${id}/revoke`, 'POST'],
      [`/approvals/${id}/requeue`, 'POST'],
    ] as const) {
      expect((await api(path, { method, session: null })).status, `${method} ${path}`).toBe(401);
    }
  });

  it('gli stati dei contratti sono gli stessi del Governor', () => {
    expect([...APPROVAL_STATUSES]).toEqual([...GOVERNOR_APPROVAL_STATUSES]);
  });
});

describe('elenco, riepilogo e scheda', () => {
  it('scheda con payload esatto, impronta, agente, livello, costo, policy e storia; nessuna riga nel ledger', async () => {
    const id = await requested();
    const one = await detail(id);
    expect(one).toMatchObject({
      id,
      status: 'PENDING',
      version: 1,
      expiredByTime: false,
      agentKey: 'cmo',
      operationType: 'mail.message.send',
      provider: 'gmail',
      riskLevel: 'L2',
      maxCostCents: 0,
      recipients: ['cliente@example.test'],
      payload: { mailbox: 'info@example.test', to: ['cliente@example.test'], subject: 'Offerta', body: 'Testo' },
      decidedBy: null,
      expiresAt: null,
      ledgerId: null,
      ledger: null,
    });
    expect(one.payloadHash).toMatch(/^[0-9a-f]{64}$/);
    expect(one.policyVersion).toBeGreaterThanOrEqual(1);
    expect(one.history.map((e) => e.kind)).toEqual(['governor_decision', 'approval_requested']);
    expect(await jobsFor(id)).toEqual([]);
  });

  it('elenco: filtro per stato, pagine con totale, ordine stabile (più recenti prima); riepilogo per stato', async () => {
    const ids = [await requested(), await requested(), await requested()];
    const all = await api<ListResponse<ApprovalResponse>>('/approvals?status=PENDING&limit=100');
    expect(all.status).toBe(200);
    for (const id of ids) expect(all.body.items.map((a) => a.id)).toContain(id);
    const first = await api<ListResponse<ApprovalResponse>>('/approvals?status=PENDING&limit=2&offset=0');
    const second = await api<ListResponse<ApprovalResponse>>('/approvals?status=PENDING&limit=2&offset=2');
    expect(first.body.total).toBe(all.body.total);
    expect([...first.body.items, ...second.body.items].map((a) => a.id)).toEqual(all.body.items.slice(0, 4).map((a) => a.id));
    expect((await api<ListResponse<ApprovalResponse>>('/approvals?status=PENDING&limit=100')).body.items.map((a) => a.id)).toEqual(
      all.body.items.map((a) => a.id),
    );
    expect((await api('/approvals?status=ALTRO')).status).toBe(400);
    expect((await api('/approvals?limit=0')).status).toBe(400);

    const summary = await api<ApprovalSummaryResponse>('/approvals/summary');
    expect(summary.status).toBe(200);
    expect(summary.body.pending).toBe(all.body.total);
    expect(summary.body.byStatus.PENDING).toBe(all.body.total);
    expect(Object.keys(summary.body.byStatus).sort()).toEqual([...APPROVAL_STATUSES].sort());
  });
});

describe('decisione', () => {
  it('approvare accoda il lavoro (soli identificativi) e non esegue; 48 ore di validità', async () => {
    const id = await requested();
    const reply = await decide(id, 'approve');
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({ status: 'APPROVED', version: 2, decidedBy: h.userA, decidedAt: NOW, expiredByTime: false });
    expect(reply.body.expiresAt).toBe(new Date(Date.parse(NOW) + APPROVAL_TTL_MS).toISOString());
    expect(reply.body.history.map((e) => e.kind)).toContain('approval_approved');
    expect(await jobsFor(id)).toEqual([{ organizationId: h.organizationA, approvalId: id }]);
    expect(gmail.calls.filter((c) => JSON.stringify(c).includes(id))).toEqual([]);
    const summary = (await api<ApprovalSummaryResponse>('/approvals/summary')).body;
    expect(summary.approvedUsable).toBeGreaterThanOrEqual(1);
  });

  it('rifiutare richiede il motivo (400), non accoda; poi nessuna nuova decisione (409)', async () => {
    const id = await requested();
    expect((await decide(id, 'reject')).status).toBe(400);
    expect((await decide(id, 'reject', { reason: '   ' })).status).toBe(400);
    const rejected = await decide(id, 'reject', { reason: 'Non ora' });
    expect(rejected.status).toBe(200);
    expect(rejected.body).toMatchObject({ status: 'REJECTED', decisionReason: 'Non ora', expiresAt: null });
    expect(await jobsFor(id)).toEqual([]);
    const again = await decide(id, 'approve');
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: 'APPROVAL_STATE_CONFLICT' });
  });

  it('impronta o versione diverse ⇒ 409 e nulla cambia; corpo malformato ⇒ 400', async () => {
    const id = await requested();
    const current = await detail(id);
    const wrongHash = await api(`/approvals/${id}/decision`, {
      method: 'POST',
      body: { decision: 'approve', expectedPayloadHash: '0'.repeat(64), expectedVersion: current.version },
    });
    expect(wrongHash.status).toBe(409);
    expect(wrongHash.body).toMatchObject({ code: 'APPROVAL_HASH_MISMATCH' });
    const wrongVersion = await api(`/approvals/${id}/decision`, {
      method: 'POST',
      body: { decision: 'approve', expectedPayloadHash: current.payloadHash, expectedVersion: current.version + 1 },
    });
    expect(wrongVersion.status).toBe(409);
    expect(wrongVersion.body).toMatchObject({ code: 'APPROVAL_VERSION_CONFLICT' });
    for (const body of [
      {},
      { decision: 'maybe', expectedPayloadHash: current.payloadHash, expectedVersion: 1 },
      { decision: 'approve', expectedPayloadHash: 'abc', expectedVersion: 1 },
      { decision: 'approve', expectedPayloadHash: current.payloadHash, expectedVersion: 0 },
      { decision: 'approve', expectedPayloadHash: current.payloadHash, expectedVersion: 1, organizationId: h.organizationB },
      { decision: 'approve', expectedPayloadHash: current.payloadHash, expectedVersion: 1, decidedBy: h.userB },
    ]) {
      expect((await api(`/approvals/${id}/decision`, { method: 'POST', body })).status, JSON.stringify(body)).toBe(400);
    }
    expect((await detail(id)).status).toBe('PENDING');
    expect(await jobsFor(id)).toEqual([]);
  });

  it('decisioni concorrenti: una sola vince, le altre 409; un solo lavoro accodato', async () => {
    const id = await requested();
    const current = await detail(id);
    const body = { decision: 'approve', expectedPayloadHash: current.payloadHash, expectedVersion: current.version };
    const replies = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        api(`/approvals/${id}/decision`, { method: 'POST', body: i % 2 ? { ...body, decision: 'reject', reason: 'No' } : body }),
      ),
    );
    expect(replies.filter((r) => r.status === 200)).toHaveLength(1);
    expect(replies.filter((r) => r.status === 409)).toHaveLength(5);
    const final = await detail(id);
    expect(await jobsFor(id)).toHaveLength(final.status === 'APPROVED' ? 1 : 0);
  });
});

describe('revoca e scadenza', () => {
  it('revoca solo un consenso dato, con motivo; poi non si decide né si revoca più', async () => {
    const pending = await requested();
    const p = await detail(pending);
    const onPending = await api(`/approvals/${pending}/revoke`, { method: 'POST', body: { expectedVersion: p.version, reason: 'No' } });
    expect(onPending.status).toBe(409);
    expect(onPending.body).toMatchObject({ code: 'APPROVAL_STATE_CONFLICT' });

    const id = await requested();
    const approved = (await decide(id, 'approve')).body;
    expect((await api(`/approvals/${id}/revoke`, { method: 'POST', body: { expectedVersion: approved.version } })).status).toBe(400);
    const stale = await api(`/approvals/${id}/revoke`, { method: 'POST', body: { expectedVersion: 1, reason: 'Ci ho ripensato' } });
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({ code: 'APPROVAL_VERSION_CONFLICT' });
    const revoked = await api<ApprovalDetailResponse>(`/approvals/${id}/revoke`, {
      method: 'POST',
      body: { expectedVersion: approved.version, reason: 'Ci ho ripensato' },
    });
    expect(revoked.status).toBe(200);
    expect(revoked.body).toMatchObject({ status: 'REVOKED', revokedBy: h.userA, revocationReason: 'Ci ho ripensato' });
    expect(revoked.body.history.map((e) => e.kind)).toContain('approval_revoked');
    expect((await api(`/approvals/${id}/revoke`, { method: 'POST', body: { expectedVersion: revoked.body.version, reason: 'Di nuovo' } })).status).toBe(409);
    expect((await decide(id, 'approve')).status).toBe(409);
  });

  it('oltre le 48 ore il consenso dato risulta scaduto e non si revoca più', async () => {
    const id = await requested();
    const approved = (await decide(id, 'approve')).body;
    await h.setNow(new Date(Date.parse(NOW) + APPROVAL_TTL_MS - 1).toISOString());
    expect((await detail(id)).expiredByTime).toBe(false);
    await h.setNow(new Date(Date.parse(NOW) + APPROVAL_TTL_MS).toISOString());
    const later = await detail(id);
    expect(later).toMatchObject({ status: 'APPROVED', expiredByTime: true });
    const listed = (await api<ListResponse<ApprovalResponse>>('/approvals?status=APPROVED&limit=100')).body.items.find((a) => a.id === id);
    expect(listed?.expiredByTime).toBe(true);
    const revoke = await api(`/approvals/${id}/revoke`, { method: 'POST', body: { expectedVersion: approved.version, reason: 'Tardi' } });
    expect(revoke.status).toBe(409);
  });
});

describe('dopo l\'esecuzione', () => {
  it('la scheda mostra il consumo e la riga del ledger collegata', async () => {
    const id = await requested();
    await decide(id, 'approve');
    const [row] = await h.db.select().from(schema.approvals).where(eq(schema.approvals.id, id));
    if (!row) throw new Error('consenso non trovato');
    const outcome = await gateway().execute(h.organizationA, {
      organizationId: h.organizationA,
      agentKey: 'cmo',
      logicalActionId: row.logicalActionId,
      operationType: row.operationType,
      payload: row.payload as Record<string, unknown>,
      maxCostCents: row.maxCostCents,
      approvalId: id,
    });
    expect(outcome.status).toBe('COMPLETED');
    const one = await detail(id);
    expect(one).toMatchObject({ status: 'CONSUMED', consumedAt: NOW });
    expect(one.ledgerId).not.toBeNull();
    expect(one.ledger).toMatchObject({ id: one.ledgerId, status: 'COMPLETED', riskLevel: 'L2' });
    expect(one.history.map((e) => e.kind)).toContain('approval_consumed');
    expect((await api(`/approvals/${id}/revoke`, { method: 'POST', body: { expectedVersion: one.version, reason: 'Tardi' } })).status).toBe(409);
  });
});

describe('corsa tra prenotazione e reclamo', () => {
  it('consenso consumato, poi scaduto prima del reclamo ⇒ riga CANCELLED senza effetto; la scheda lo dice', async () => {
    const id = await requested();
    await decide(id, 'approve');
    const [row] = await h.db.select().from(schema.approvals).where(eq(schema.approvals.id, id));
    if (!row) throw new Error('consenso non trovato');
    // Orologio del Gateway in due tempi, deterministico: la prima lettura (valutazione, prenotazione e consumo) cade
    // 1 ms prima della scadenza delle 48 ore, ogni lettura successiva (il reclamo) cade sulla scadenza.
    const expiry = Date.parse(NOW) + APPROVAL_TTL_MS;
    let reads = 0;
    const stepping = { now: () => new Date(reads++ === 0 ? expiry - 1 : expiry) };
    const provider = new FakeProvider({ name: 'gmail', operations: ['mail.message.send'] });
    const racing = new ToolGateway({ db: h.db, providers: [provider], executorId: 'api-corsa', clock: stepping, leaseMs: 60_000, timeoutMs: 5_000 });
    const outcome = await racing.execute(h.organizationA, {
      organizationId: h.organizationA,
      agentKey: 'cmo',
      logicalActionId: row.logicalActionId,
      operationType: row.operationType,
      payload: row.payload as Record<string, unknown>,
      maxCostCents: row.maxCostCents,
      approvalId: id,
    });
    expect(outcome).toMatchObject({ status: 'CANCELLED', decision: { outcome: 'DENY', ruleCode: 'APPROVAL_EXPIRED' } });
    expect(provider.calls).toHaveLength(0);
    expect(provider.effects).toHaveLength(0);

    // Riconsegna: nessun effetto, nessun nuovo consumo, la riga resta CANCELLED.
    expect((await racing.execute(h.organizationA, {
      organizationId: h.organizationA,
      agentKey: 'cmo',
      logicalActionId: row.logicalActionId,
      operationType: row.operationType,
      payload: row.payload as Record<string, unknown>,
      maxCostCents: row.maxCostCents,
      approvalId: id,
    })).status).toBe('DENIED');
    expect(provider.calls).toHaveLength(0);

    const one = await detail(id);
    expect(one).toMatchObject({ status: 'CONSUMED', consumedAt: new Date(expiry - 1).toISOString(), expiredByTime: false });
    expect(one.ledger).toMatchObject({
      id: one.ledgerId,
      approvalId: id,
      status: 'CANCELLED',
      attemptCount: 0,
      remoteOperationId: null,
      result: null,
      lastError: "Annullata prima dell'effetto: APPROVAL_EXPIRED",
    });
    const kinds = one.history.map((e) => [e.kind, (e.details as { status?: string } | null)?.status ?? null]);
    expect(kinds).toContainEqual(['approval_consumed', 'CONSUMED']);
    expect(kinds).toContainEqual(['action_result', 'CANCELLED']);
    // il consumo viene prima dell'annullamento nella storia
    const consumedAt = kinds.findIndex(([k]) => k === 'approval_consumed');
    const cancelledAt = kinds.findIndex(([k, s]) => k === 'action_result' && s === 'CANCELLED');
    expect(consumedAt).toBeLessThan(cancelledAt);
  });
});

describe('isolamento tra aziende', () => {
  it("le richieste dell'altra azienda non compaiono e rispondono 404 anche a decisione e revoca", async () => {
    const idB = await requested(h.organizationB);
    expect((await api<ListResponse<ApprovalResponse>>('/approvals?limit=100')).body.items.map((a) => a.id)).not.toContain(idB);
    const b = await detail(idB, h.sessionB);
    for (const path of [idB, missingId(), '123', 'non-un-id']) expect((await api(`/approvals/${path}`)).status).toBe(404);
    const decision = await api(`/approvals/${idB}/decision`, {
      method: 'POST',
      body: { decision: 'approve', expectedPayloadHash: b.payloadHash, expectedVersion: b.version },
    });
    expect(decision.status).toBe(404);
    expect((await api(`/approvals/${idB}/revoke`, { method: 'POST', body: { expectedVersion: 1, reason: 'No' } })).status).toBe(404);
    expect((await detail(idB, h.sessionB)).status).toBe('PENDING');
    expect(await jobsFor(idB)).toEqual([]);
    const approvedB = await decide(idB, 'approve', {}, h.sessionB);
    expect(approvedB.body).toMatchObject({ status: 'APPROVED', decidedBy: h.userB });
    expect(await jobsFor(idB)).toEqual([{ organizationId: h.organizationB, approvalId: idB }]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Rilancio dell'esecuzione, stato nel registro e ultima rivalutazione nell'elenco
// ---------------------------------------------------------------------------------------------------------------

/** Il lavoro del worker, qui eseguito a mano: azione ricostruita dalla richiesta salvata, Gateway con il consenso. */
async function runApproved(id: string, gw = gateway(), organizationId = h.organizationA) {
  const action = await approvedActionRequest(h.db, organizationId, id);
  if (!action) throw new Error('azione approvata non trovata');
  return gw.execute(organizationId, action);
}

const stop = (active: boolean, organizationId = h.organizationA, userId = h.userA) =>
  setEmergencyStop(h.db, { organizationId, userId, active, reason: active ? 'Prova' : 'Fine', now: new Date(NOW) });

/** Consenso dato la cui prima esecuzione è stata negata dall'arresto di emergenza, poi tolto. */
async function blockedByStop(organizationId = h.organizationA, session?: string, userId = h.userA): Promise<ApprovalDetailResponse> {
  const id = await requested(organizationId);
  await decide(id, 'approve', {}, session);
  await stop(true, organizationId, userId);
  try {
    expect(await runApproved(id, gateway(), organizationId)).toMatchObject({ status: 'DENIED', decision: { ruleCode: 'EMERGENCY_STOP' } });
  } finally {
    await stop(false, organizationId, userId);
  }
  return detail(id, session);
}

const requeue = (id: string, expectedVersion: number, session?: string) =>
  api<ApprovalDetailResponse>(`/approvals/${id}/requeue`, { method: 'POST', body: { expectedVersion }, ...(session ? { session } : {}) });

async function listed(id: string): Promise<ApprovalResponse> {
  const list = await api<ListResponse<ApprovalResponse>>('/approvals?limit=100');
  expect(list.status).toBe(200);
  const item = list.body.items.find((a) => a.id === id);
  if (!item) throw new Error(`consenso ${id} non nell'elenco`);
  return item;
}

/** Stesso stato nel registro e stessa rivalutazione nell'elenco e nella scheda. */
async function situation(id: string) {
  const [item, one] = [await listed(id), await detail(id)];
  const pick = (a: ApprovalResponse) => ({ ledgerStatus: a.ledgerStatus, lastEvaluation: a.lastEvaluation, lastRequeuedAt: a.lastRequeuedAt });
  expect(pick(item)).toEqual(pick(one));
  return item;
}

describe('rilancio dell\'esecuzione', () => {
  it('arresto tolto ⇒ 200, consenso invariato, lo stesso lavoro riaccodato, evento con l\'utente; poi eseguita una volta', async () => {
    const before = await blockedByStop();
    expect(await jobsFor(before.id)).toHaveLength(1);
    const reply = await requeue(before.id, before.version);
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({
      status: 'APPROVED',
      version: before.version,
      expiresAt: before.expiresAt,
      decidedAt: before.decidedAt,
      decidedBy: before.decidedBy,
      ledgerId: null,
      ledgerStatus: null,
    });
    expect(await jobsFor(before.id)).toEqual([
      { organizationId: h.organizationA, approvalId: before.id },
      { organizationId: h.organizationA, approvalId: before.id },
    ]);
    const requeued = reply.body.history.filter((e) => e.kind === 'approval_requeued');
    expect(requeued).toHaveLength(1);
    expect(requeued[0]).toMatchObject({ actorKind: 'owner', actorUserId: h.userA, approvalId: before.id });
    expect(reply.body.lastRequeuedAt).toBe(requeued[0]?.createdAt);
    expect(gmail.calls.filter((c) => JSON.stringify(c).includes(before.logicalActionId))).toEqual([]);

    const effects = gmail.effects.length;
    expect(await runApproved(before.id)).toMatchObject({ status: 'COMPLETED', replayed: false });
    expect(gmail.effects.length).toBe(effects + 1);
    const after = await detail(before.id);
    expect(after).toMatchObject({ status: 'CONSUMED', version: before.version + 1, ledgerStatus: 'COMPLETED' });
    expect(after.history.filter((e) => e.kind === 'approval_consumed')).toHaveLength(1);
    // usato: il rilancio è rifiutato, nulla accodato
    const again = await requeue(before.id, after.version);
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: 'APPROVAL_NOT_REQUEUEABLE' });
    expect(await jobsFor(before.id)).toHaveLength(2);
  });

  it('arresto ancora attivo ⇒ il rilancio accoda, la rivalutazione nega di nuovo; il consenso resta approvato', async () => {
    const id = await requested();
    const approved = (await decide(id, 'approve')).body;
    await stop(true);
    try {
      expect(await runApproved(id)).toMatchObject({ status: 'DENIED' });
      expect((await requeue(id, approved.version)).status).toBe(200);
      expect(await runApproved(id)).toMatchObject({ status: 'DENIED', decision: { ruleCode: 'EMERGENCY_STOP' } });
    } finally {
      await stop(false);
    }
    const one = await situation(id);
    expect(one).toMatchObject({ status: 'APPROVED', version: approved.version, ledgerStatus: null, lastEvaluation: { outcome: 'DENY', ruleCode: 'EMERGENCY_STOP' } });
    // la rivalutazione dopo il rilancio è più recente del rilancio
    expect(Date.parse(one.lastEvaluation?.at ?? '')).toBeGreaterThan(Date.parse(one.lastRequeuedAt ?? ''));
  });

  it('in attesa, rifiutato, revocato, usato, scaduto di fatto o segnato ⇒ 409 APPROVAL_NOT_REQUEUEABLE; versione diversa ⇒ 409; corpo ⇒ 400', async () => {
    const pending = await detail(await requested());
    const rejectedId = await requested();
    const rejected = (await decide(rejectedId, 'reject', { reason: 'No' })).body;
    const revokedId = await requested();
    const approvedToRevoke = (await decide(revokedId, 'approve')).body;
    const revoked = (
      await api<ApprovalDetailResponse>(`/approvals/${revokedId}/revoke`, { method: 'POST', body: { expectedVersion: approvedToRevoke.version, reason: 'No' } })
    ).body;
    const blocked = await blockedByStop();
    for (const one of [pending, rejected, revoked]) {
      const reply = await requeue(one.id, one.version);
      expect(reply.status, one.status).toBe(409);
      expect(reply.body).toMatchObject({ code: 'APPROVAL_NOT_REQUEUEABLE' });
    }
    const stale = await requeue(blocked.id, blocked.version - 1);
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({ code: 'APPROVAL_VERSION_CONFLICT' });
    for (const body of [{}, { expectedVersion: 0 }, { expectedVersion: '2' }, { expectedVersion: 2, organizationId: h.organizationB }]) {
      expect((await api(`/approvals/${blocked.id}/requeue`, { method: 'POST', body })).status, JSON.stringify(body)).toBe(400);
    }
    // oltre la scadenza (di fatto, non ancora segnato)
    await h.setNow(new Date(Date.parse(NOW) + APPROVAL_TTL_MS).toISOString());
    const late = await requeue(blocked.id, blocked.version);
    expect(late.status).toBe(409);
    expect(late.body).toMatchObject({ code: 'APPROVAL_NOT_REQUEUEABLE' });
    expect(String((late.body as unknown as { message: string }).message)).toMatch(/scadenza/);
    expect(await jobsFor(blocked.id)).toHaveLength(1);
    for (const one of [pending, rejected, revoked]) {
      expect((await detail(one.id)).history.filter((e) => e.kind === 'approval_requeued')).toEqual([]);
    }
  });

  it('rilanci concorrenti ⇒ tutti accodati, consenso invariato; eseguiti in parallelo ⇒ un solo effetto e un solo consumo', async () => {
    const blocked = await blockedByStop();
    const replies = await Promise.all(Array.from({ length: 4 }, () => requeue(blocked.id, blocked.version)));
    expect(replies.map((r) => r.status)).toEqual([200, 200, 200, 200]);
    expect(await jobsFor(blocked.id)).toHaveLength(5);
    expect((await detail(blocked.id)).version).toBe(blocked.version);
    const provider = new FakeProvider({ name: 'gmail', operations: ['mail.message.send'] });
    const gw = new ToolGateway({ db: h.db, providers: [provider], executorId: 'api-concorrenti', clock, leaseMs: 60_000, timeoutMs: 5_000 });
    await Promise.all((await jobsFor(blocked.id)).map(() => runApproved(blocked.id, gw)));
    expect(provider.calls).toHaveLength(1);
    expect(provider.effects).toHaveLength(1);
    const after = await detail(blocked.id);
    expect(after).toMatchObject({ status: 'CONSUMED', version: blocked.version + 1, ledgerStatus: 'COMPLETED' });
    expect(after.history.filter((e) => e.kind === 'approval_consumed')).toHaveLength(1);
  });

  it("altra azienda ⇒ 404 e nulla accodato; ciascuna rilancia i propri", async () => {
    const blockedB = await blockedByStop(h.organizationB, h.sessionB, h.userB);
    for (const path of [blockedB.id, missingId(), 'non-un-id']) {
      expect((await requeue(path, blockedB.version)).status, path).toBe(404);
    }
    expect(await jobsFor(blockedB.id)).toHaveLength(1);
    const own = await requeue(blockedB.id, blockedB.version, h.sessionB);
    expect(own.status).toBe(200);
    expect(own.body.history.find((e) => e.kind === 'approval_requeued')).toMatchObject({ actorUserId: h.userB });
    expect(await jobsFor(blockedB.id)).toHaveLength(2);
  });
});

describe('elenco completo: stato nel registro e ultima rivalutazione', () => {
  it('in attesa e approvata non ancora rivalutata: niente registro, niente rivalutazione (quella prima del consenso non conta)', async () => {
    const id = await requested();
    expect(await situation(id)).toMatchObject({ status: 'PENDING', ledgerStatus: null, lastEvaluation: null, lastRequeuedAt: null });
    await decide(id, 'approve');
    expect(await situation(id)).toMatchObject({ status: 'APPROVED', ledgerStatus: null, lastEvaluation: null, lastRequeuedAt: null });
  });

  it('approvata e negata alla rivalutazione: la regola; poi il rilancio è più recente della rivalutazione', async () => {
    const blocked = await blockedByStop();
    const before = await situation(blocked.id);
    expect(before).toMatchObject({
      status: 'APPROVED',
      ledgerStatus: null,
      lastEvaluation: { outcome: 'DENY', ruleCode: 'EMERGENCY_STOP', providerNotRegistered: false },
      lastRequeuedAt: null,
    });
    expect(before.lastEvaluation?.at).toMatch(/Z$/);
    await requeue(blocked.id, blocked.version);
    const after = await situation(blocked.id);
    expect(after.lastEvaluation).toEqual(before.lastEvaluation);
    expect(Date.parse(after.lastRequeuedAt ?? '')).toBeGreaterThan(Date.parse(before.lastEvaluation?.at ?? ''));
  });

  it('approvata, consentita ma senza fornitore nel worker: lo dice la rivalutazione', async () => {
    const id = await requested();
    await decide(id, 'approve');
    await expect(runApproved(id, new ToolGateway({ db: h.db, providers: [], executorId: 'nudo', clock }))).rejects.toMatchObject({
      code: 'PROVIDER_NOT_REGISTERED',
    });
    expect(await situation(id)).toMatchObject({
      status: 'APPROVED',
      ledgerStatus: null,
      lastEvaluation: { outcome: 'ALLOW', ruleCode: 'ALLOWED_WITH_APPROVAL', providerNotRegistered: true },
    });
    // la volta dopo il fornitore c'è: la rivalutazione nuova non porta più il fornitore mancante
    expect(await runApproved(id)).toMatchObject({ status: 'COMPLETED' });
    expect(await situation(id)).toMatchObject({
      status: 'CONSUMED',
      ledgerStatus: 'COMPLETED',
      lastEvaluation: { outcome: 'ALLOW', ruleCode: 'ALLOWED_WITH_APPROVAL', providerNotRegistered: false },
    });
  });

  it('usata con esito incerto: UNKNOWN nell\'elenco', async () => {
    const id = await requested();
    await decide(id, 'approve');
    const provider = new FakeProvider({ name: 'gmail', operations: ['mail.message.send'] });
    provider.script({ kind: 'throw_after_effect' });
    const gw = new ToolGateway({ db: h.db, providers: [provider], executorId: 'api-incerta', clock, leaseMs: 60_000, timeoutMs: 5_000 });
    expect(await runApproved(id, gw)).toMatchObject({ status: 'UNKNOWN' });
    expect(await situation(id)).toMatchObject({ status: 'CONSUMED', ledgerStatus: 'UNKNOWN', lastEvaluation: { outcome: 'ALLOW' } });
  });

  it('usata con azione annullata senza effetto: CANCELLED e la regola che ha negato al reclamo', async () => {
    const id = await requested();
    await decide(id, 'approve');
    const expiry = Date.parse(NOW) + APPROVAL_TTL_MS;
    let reads = 0;
    const stepping = { now: () => new Date(reads++ === 0 ? expiry - 1 : expiry) };
    const provider = new FakeProvider({ name: 'gmail', operations: ['mail.message.send'] });
    const racing = new ToolGateway({ db: h.db, providers: [provider], executorId: 'api-annullata', clock: stepping, leaseMs: 60_000, timeoutMs: 5_000 });
    expect(await runApproved(id, racing)).toMatchObject({ status: 'CANCELLED' });
    expect(await situation(id)).toMatchObject({
      status: 'CONSUMED',
      ledgerStatus: 'CANCELLED',
      lastEvaluation: { outcome: 'DENY', ruleCode: 'APPROVAL_EXPIRED', providerNotRegistered: false },
    });
  });

  it("l'audit espone il consenso collegato a ogni evento (e a nessun evento senza consenso)", async () => {
    const blocked = await blockedByStop();
    const events = await api<ListResponse<AuditEventResponse>>('/audit-events?limit=100');
    expect(events.status).toBe(200);
    const linked = events.body.items.filter((e) => e.approvalId === blocked.id).map((e) => e.kind);
    expect(linked).toEqual(expect.arrayContaining(['approval_requested', 'approval_approved', 'governor_decision']));
    const stops = events.body.items.filter((e) => e.kind === 'emergency_stop_activated');
    expect(stops.length).toBeGreaterThan(0);
    for (const event of stops) expect(event.approvalId).toBeNull();
    const requeueKind = await api<ListResponse<AuditEventResponse>>('/audit-events?kind=approval_requeued&limit=100');
    expect(requeueKind.status).toBe(200);
  });
});
