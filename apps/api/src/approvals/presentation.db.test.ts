import {
  APPROVAL_PRESENTATIONS,
  DAILY_DECISION_CAP_MAX,
  DAILY_DECISION_CAP_MIN,
  PROPOSED_DAILY_DECISION_CAP,
  type ApprovalDetailResponse,
  type ApprovalResponse,
  type ApprovalSummaryResponse,
  type ListResponse,
  type PolicyResponse,
} from '@iconweave/contracts';
import {
  APPROVAL_PRESENTATIONS as GOVERNOR_APPROVAL_PRESENTATIONS,
  DAILY_DECISION_CAP_MAX as GOVERNOR_CAP_MAX,
  DAILY_DECISION_CAP_MIN as GOVERNOR_CAP_MIN,
  PROPOSED_DAILY_DECISION_CAP as GOVERNOR_PROPOSED_CAP,
} from '@iconweave/governor';
import { changePolicy, currentPolicy, ToolGateway } from '@iconweave/integrations';
import { FakeProvider } from '@iconweave/integrations/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, NOW, startHarness } from '../testing/crm-harness.js';

// Tetto giornaliero delle richieste di consenso presentate al proprietario, via HTTP su PostgreSQL reale: tetto dalla
// policy (cambiato con il flusso di sempre), richieste in coda oltre il tetto, «Guarda adesso», decisione negata su una
// richiesta in coda, riepilogo ed elenco filtrato per presentazione.

let h: Harness;
let api: Api;
// ogni richiesta nasce un minuto dopo la precedente, nello stesso giorno di Roma: l'ordine di arrivo è quello di creazione
let minutes = 0;
const clock = { now: () => new Date(Date.parse(NOW) + minutes * 60_000) };

const gmail = new FakeProvider({ name: 'gmail', operations: ['mail.message.send'] });
const gateway = () => new ToolGateway({ db: h.db, providers: [gmail], executorId: 'api-prova', clock, leaseMs: 60_000, timeoutMs: 5_000 });

let sequence = 0;
async function requested(): Promise<string> {
  minutes += 1;
  const result = await gateway().execute(h.organizationA, {
    organizationId: h.organizationA,
    agentKey: 'cmo',
    logicalActionId: `email-tetto-${++sequence}`,
    operationType: 'mail.message.send',
    payload: { mailbox: 'info@example.test', to: ['cliente@example.test'], subject: `Offerta ${sequence}`, body: 'Testo' },
    maxCostCents: 0,
  });
  if (result.status !== 'APPROVAL_REQUIRED') throw new Error(`atteso APPROVAL_REQUIRED, ricevuto ${result.status}`);
  return result.approvalId;
}

const detail = async (id: string) => (await api<ApprovalDetailResponse>(`/approvals/${id}`)).body;
const summary = async () => (await api<ApprovalSummaryResponse>('/approvals/summary')).body;

const policyChange = async (body: Record<string, unknown>) =>
  api<PolicyResponse & { code?: string }>('/policy/changes', { method: 'POST', body });

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
  const { version } = await currentPolicy(h.db, h.organizationA);
  await changePolicy(h.db, {
    organizationId: h.organizationA,
    actor: { kind: 'owner', userId: h.userA },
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
});

afterAll(async () => {
  await h?.close();
});

describe('contratti', () => {
  it('presentazioni e valore proposto sono gli stessi del Governor', () => {
    expect([...APPROVAL_PRESENTATIONS]).toEqual([...GOVERNOR_APPROVAL_PRESENTATIONS]);
    expect(PROPOSED_DAILY_DECISION_CAP).toBe(GOVERNOR_PROPOSED_CAP);
    expect([DAILY_DECISION_CAP_MIN, DAILY_DECISION_CAP_MAX]).toEqual([GOVERNOR_CAP_MIN, GOVERNOR_CAP_MAX]);
  });

  it('senza sessione ⇒ 401 su «Guarda adesso»', async () => {
    expect((await api(`/approvals/${crypto.randomUUID()}/present`, { method: 'POST', session: null, body: { expectedVersion: 1 } })).status).toBe(401);
  });
});

describe('tetto nella policy', () => {
  it('non indicato ⇒ 5 proposto; abbassarlo non chiede evidenze, alzarlo sì', async () => {
    const before = (await api<PolicyResponse>('/policy')).body;
    expect(before.limits).toEqual({ dailyDecisionCap: 5, dailyDecisionCapIsProposed: true, dailyInitiativeCap: 3, dailyInitiativeCapIsProposed: true, concurrentResearchCap: 2, concurrentResearchCapIsProposed: true, dailyTaskProposalCap: 3, dailyTaskProposalCapIsProposed: true });
    expect((await summary()).capIsProposed).toBe(true);

    const lowered = await policyChange({
      expectedVersion: before.version,
      reason: 'Meno richieste al giorno',
      command: { kind: 'set_daily_decision_cap', cap: 2 },
    });
    expect(lowered.status, JSON.stringify(lowered.body)).toBe(201);
    const after = (await api<PolicyResponse>('/policy')).body;
    expect(after.limits).toEqual({ dailyDecisionCap: 2, dailyDecisionCapIsProposed: false, dailyInitiativeCap: 3, dailyInitiativeCapIsProposed: true, concurrentResearchCap: 2, concurrentResearchCapIsProposed: true, dailyTaskProposalCap: 3, dailyTaskProposalCapIsProposed: true });

    const raised = await policyChange({
      expectedVersion: after.version,
      reason: 'Più richieste al giorno',
      command: { kind: 'set_daily_decision_cap', cap: 3 },
    });
    expect(raised.status).toBe(422);
    expect(raised.body.code).toBe('POLICY_EVIDENCE_REQUIRED');

    const invalid = await policyChange({
      expectedVersion: after.version,
      reason: 'Fuori misura',
      evidence: 'Prova',
      command: { kind: 'set_daily_decision_cap', cap: 51 },
    });
    expect(invalid.status).toBe(400);
    expect((await summary()).dailyCap).toBe(2);
  });
});

describe('coda oltre il tetto', () => {
  let first: string;
  let second: string;
  let third: string;
  let fourth: string;

  beforeAll(async () => {
    first = await requested();
    second = await requested();
    third = await requested();
    fourth = await requested();
    // l'API legge un'ora dopo NOW, stesso giorno di Roma: decisioni e presentazioni vengono dopo le richieste
    await h.setNow(new Date(Date.parse(NOW) + 60 * 60_000).toISOString());
  });

  it('le prime due presentate entro il tetto, le altre in coda con posizione e giorno previsto', async () => {
    expect((await detail(first)).presentation).toBe('cap');
    expect((await detail(second)).presentation).toBe('cap');
    const queuedThird = await detail(third);
    expect(queuedThird).toMatchObject({ presentation: null, presentedAt: null, queuePosition: 1, expectedPresentationDay: '2026-11-14' });
    expect(await detail(fourth)).toMatchObject({ queuePosition: 2, expectedPresentationDay: '2026-11-14' });

    const s = await summary();
    expect(s).toMatchObject({ pending: 2, queued: 2, presentedToday: 2, presentedTodayOutsideCap: 0, dailyCap: 2, capIsProposed: false, today: '2026-11-13' });
    expect(s.byStatus.PENDING).toBe(4);
  });

  it('elenco filtrato per presentazione; la coda in ordine di arrivo', async () => {
    const queued = (await api<ListResponse<ApprovalResponse>>('/approvals?status=PENDING&presentationState=queued')).body;
    expect(queued.items.map((a) => a.id)).toEqual([third, fourth]);
    const presented = (await api<ListResponse<ApprovalResponse>>('/approvals?status=PENDING&presentationState=presented')).body;
    expect(presented.items.map((a) => a.id).sort()).toEqual([first, second].sort());
    expect((await api('/approvals?presentationState=altro')).status).toBe(400);
  });

  it('una richiesta in coda non si decide ⇒ 409 APPROVAL_NOT_PRESENTED', async () => {
    const current = await detail(third);
    const reply = await api<{ code: string }>(`/approvals/${third}/decision`, {
      method: 'POST',
      body: { decision: 'approve', expectedPayloadHash: current.payloadHash, expectedVersion: current.version },
    });
    expect(reply.status).toBe(409);
    expect(reply.body.code).toBe('APPROVAL_NOT_PRESENTED');
    expect((await detail(third)).status).toBe('PENDING');
  });

  it('«Guarda adesso»: versione sbagliata 409, poi presentata fuori dal tetto, poi 409 APPROVAL_ALREADY_PRESENTED', async () => {
    const current = await detail(fourth);
    const wrong = await api<{ code: string }>(`/approvals/${fourth}/present`, { method: 'POST', body: { expectedVersion: current.version + 1 } });
    expect(wrong.status).toBe(409);
    expect(wrong.body.code).toBe('APPROVAL_VERSION_CONFLICT');

    const presented = await api<ApprovalDetailResponse>(`/approvals/${fourth}/present`, { method: 'POST', body: { expectedVersion: current.version } });
    expect(presented.status, JSON.stringify(presented.body)).toBe(200);
    expect(presented.body).toMatchObject({ presentation: 'owner_early', version: current.version, status: 'PENDING', queuePosition: null });
    expect(presented.body.history.some((e) => e.kind === 'approval_presented')).toBe(true);

    const again = await api<{ code: string }>(`/approvals/${fourth}/present`, { method: 'POST', body: { expectedVersion: current.version } });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('APPROVAL_ALREADY_PRESENTED');

    // la terza resta prima in coda; il tetto del giorno non è stato consumato
    expect((await detail(third)).queuePosition).toBe(1);
    expect(await summary()).toMatchObject({ pending: 3, queued: 1, presentedToday: 2, presentedTodayOutsideCap: 1 });

    // e adesso si decide come sempre
    const decided = await api<ApprovalDetailResponse>(`/approvals/${fourth}/decision`, {
      method: 'POST',
      body: { decision: 'reject', reason: 'Non ora', expectedPayloadHash: presented.body.payloadHash, expectedVersion: presented.body.version },
    });
    expect(decided.status).toBe(200);
    expect(decided.body.status).toBe('REJECTED');
  });

  it('«Guarda adesso» su una richiesta di un\'altra azienda o inesistente ⇒ 404', async () => {
    expect((await api(`/approvals/${third}/present`, { method: 'POST', session: h.sessionB, body: { expectedVersion: 1 } })).status).toBe(404);
    expect((await api(`/approvals/${crypto.randomUUID()}/present`, { method: 'POST', body: { expectedVersion: 1 } })).status).toBe(404);
  });
});
