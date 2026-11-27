import {
  type ActionDetailResponse,
  type ActionResponse,
  type ApprovalDetailResponse,
  type ErrorResponse,
  LEDGER_VERIFICATION_QUEUE,
  type ListResponse,
} from '@iconweave/contracts';
import { sql } from '@iconweave/database';
import { changePolicy, currentPolicy, setEmergencyStop, ToolGateway } from '@iconweave/integrations';
import { FakeProvider, presentIfQueuedForTests } from '@iconweave/integrations/testing';
import { PgBoss } from 'pg-boss';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, NOW, startHarness } from '../testing/crm-harness.js';

// Azioni logiche viste dal proprietario (puntata 61), via HTTP su PostgreSQL reale. Le azioni nascono dal Tool Gateway
// vero (Governor non simulato) con fornitori finti; la verifica accodata la esegue qui una coda pg-boss che fa da worker.
// ID dal catalogo della baseline (sezione 27).

let h: Harness;
let api: Api;
let boss: PgBoss;
const clock = { now: () => new Date(NOW) };

const grant = async (organizationId: string, userId: string, agentKey: string, operationType: string, maxLevel: 'L0' | 'L1' | 'L2') => {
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
    await grant(organizationId, userId, 'cfo', 'calendar.events.list', 'L0');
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

const calendar = (verification: 'supported' | 'inconclusive' | 'unsupported' = 'unsupported') =>
  new FakeProvider({ name: 'google-calendar', operations: ['calendar.event.create', 'calendar.events.list'], verification });
const gmail = () => new FakeProvider({ name: 'gmail', operations: ['mail.message.send'], verification: 'unsupported' });
const gatewayWith = (...providers: FakeProvider[]) =>
  new ToolGateway({ db: h.db, providers, executorId: 'api-prova', clock, leaseMs: 60_000, timeoutMs: 5_000 });

let sequence = 0;
const nextId = (prefix: string) => `${prefix}:azioni:${++sequence}`;

const calendarAction = (organizationId: string, logicalActionId: string, agentKey = 'cfo') => ({
  organizationId,
  agentKey,
  logicalActionId,
  operationType: 'calendar.event.create',
  payload: { calendarId: 'calendar:scadenze', title: 'Scadenza', start: '2026-11-20', end: '2026-11-21' },
  maxCostCents: 0,
});

/** Azione di calendario con esito incerto (eccezione dopo l'effetto). */
async function uncertain(organizationId = h.organizationA) {
  const provider = calendar();
  provider.script({ kind: 'throw_after_effect' });
  const gateway = gatewayWith(provider);
  const action = calendarAction(organizationId, nextId('calendar:create'));
  const result = await gateway.execute(organizationId, action);
  if (result.status !== 'UNKNOWN') throw new Error(`atteso UNKNOWN, ricevuto ${result.status}`);
  return { ledgerId: result.ledgerId, logicalActionId: action.logicalActionId, provider, gateway };
}

/** Email che chiede il consenso, presentata (fuori dal tetto giornaliero, che qui non si prova). */
async function emailAwaitingApproval(organizationId = h.organizationA) {
  const provider = gmail();
  const gateway = gatewayWith(provider);
  const logicalActionId = nextId('mail-prova');
  const requested = await gateway.execute(organizationId, {
    organizationId,
    agentKey: 'cmo',
    logicalActionId,
    operationType: 'mail.message.send',
    payload: { mailbox: 'info@example.test', to: ['cliente@example.test'], subject: 'Offerta <b>', body: 'Testo <script>x</script>' },
    maxCostCents: 0,
  });
  if (requested.status !== 'APPROVAL_REQUIRED') throw new Error('atteso APPROVAL_REQUIRED');
  await presentIfQueuedForTests(h.db, requested.approvalId);
  return { approvalId: requested.approvalId, logicalActionId, provider, gateway };
}

async function decide(approvalId: string, decision: 'approve' | 'reject') {
  const current = (await api<ApprovalDetailResponse>(`/approvals/${approvalId}`)).body;
  const reply = await api(`/approvals/${approvalId}/decision`, {
    method: 'POST',
    body: {
      decision,
      expectedPayloadHash: current.payloadHash,
      expectedVersion: current.version,
      ...(decision === 'reject' ? { reason: 'Non ora' } : {}),
    },
  });
  expect(reply.status).toBe(200);
}

const path = (id: string) => `/actions/${encodeURIComponent(id)}`;
const detail = async (id: string, session?: string) => {
  const reply = await api<ActionDetailResponse>(path(id), session ? { session } : {});
  expect(reply.status, id).toBe(200);
  return reply.body;
};
const reconcile = (id: string, session?: string) =>
  api<ActionDetailResponse & ErrorResponse>(`${path(id)}/reconcile`, { method: 'POST', body: {}, ...(session ? { session } : {}) });

/** Fa da worker: prende i lavori di verifica in coda e li esegue con il Gateway dato. */
async function runVerifications(gateway: ToolGateway) {
  const jobs = await boss.fetch<{ organizationId: string; ledgerId: string }>(LEDGER_VERIFICATION_QUEUE, { batchSize: 20 });
  for (const job of jobs) {
    await gateway.reconcile(job.data.organizationId, job.data.ledgerId);
    await boss.complete(LEDGER_VERIFICATION_QUEUE, job.id);
  }
  return jobs.length;
}

const counts = async () => {
  const [row] = await h.db.execute<{ audit: number; ledger: number; approvals: number; jobs: number }>(sql`
    select (select count(*) from audit_events)::int as audit,
           (select count(*) from external_action_ledger)::int as ledger,
           (select count(*) from approvals)::int as approvals,
           (select count(*) from pgboss.job where name = ${LEDGER_VERIFICATION_QUEUE})::int as jobs`);
  return row;
};

describe('accesso', () => {
  it('senza sessione ⇒ 401', async () => {
    for (const [target, method] of [
      ['/actions', 'GET'],
      ['/actions/calendar:x', 'GET'],
      ['/actions/calendar:x/reconcile', 'POST'],
    ] as const) {
      const reply = await api<ErrorResponse>(target, { method, session: null, ...(method === 'POST' ? { body: {} } : {}) });
      expect(reply.status, `${method} ${target}`).toBe(401);
    }
  });
});

describe('stato composto da registro, consenso e audit', () => {
  it('azione negata dal Governor senza riga nel registro ⇒ denied, con la regola', async () => {
    const id = nextId('calendar:create');
    const result = await gatewayWith(calendar()).execute(h.organizationA, calendarAction(h.organizationA, id, 'cmo'));
    expect(result.status).toBe('DENIED');
    const action = await detail(id);
    expect(action).toMatchObject({
      state: 'denied',
      ledgerId: null,
      approvalId: null,
      agentKey: 'cmo',
      operationType: 'calendar.event.create',
      operationKnown: true,
      effect: 'effect',
      riskLevel: 'L1',
      resource: 'calendar:scadenze',
      payload: null,
      payloadSource: null,
      ledger: null,
      approval: null,
      verification: { allowed: false, blockedBy: 'NOT_EXECUTED' },
    });
    expect(action.lastDecision?.outcome).toBe('DENY');
    expect(action.history.map((event) => event.kind)).toEqual(['governor_decision']);
    expect(action.history[0]?.phase).toBe('decision');
  });

  it('eseguita ⇒ completed, con payload dal registro, storia in ordine e riga del registro', async () => {
    const provider = calendar();
    const id = nextId('calendar:create');
    expect((await gatewayWith(provider).execute(h.organizationA, calendarAction(h.organizationA, id))).status).toBe('COMPLETED');
    const action = await detail(id);
    expect(action).toMatchObject({ state: 'completed', payloadSource: 'ledger', ledgerStatus: 'COMPLETED', policyVersion: expect.any(Number) });
    expect(action.payload).toMatchObject({ calendarId: 'calendar:scadenze', title: 'Scadenza' });
    expect(action.payloadHash).toBe(action.ledger?.payloadHash);
    expect(action.history.map((event) => event.kind)).toEqual(['governor_decision', 'action_result']);
    expect(action.verification.blockedBy).toBe('NOT_UNCERTAIN');
  });

  it('lettura senza riga nel registro ⇒ completed, effetto «read»', async () => {
    const id = nextId('calendar');
    const result = await gatewayWith(calendar()).execute(h.organizationA, {
      organizationId: h.organizationA,
      agentKey: 'cfo',
      logicalActionId: id,
      operationType: 'calendar.events.list',
      payload: { calendarId: 'calendar:scadenze', from: '2026-11-01', to: '2026-11-30' },
      maxCostCents: 0,
    });
    expect(result.status).toBe('READ_COMPLETED');
    expect(await detail(id)).toMatchObject({ state: 'completed', effect: 'read', ledgerId: null, riskLevel: 'L0' });
  });

  it('consenso in attesa, rifiutato, dato e non usato', async () => {
    const waiting = await emailAwaitingApproval();
    const pending = await detail(waiting.logicalActionId);
    expect(pending).toMatchObject({
      state: 'awaiting_approval',
      payloadSource: 'approval',
      approvalId: waiting.approvalId,
      riskLevel: 'L2',
      resource: 'info@example.test',
    });
    expect(pending.payload).toMatchObject({ subject: 'Offerta <b>' });
    expect(pending.approval).toMatchObject({ id: waiting.approvalId, status: 'PENDING', expiredByTime: false });

    const toReject = await emailAwaitingApproval();
    await decide(toReject.approvalId, 'reject');
    expect((await detail(toReject.logicalActionId)).state).toBe('rejected');

    const toApprove = await emailAwaitingApproval();
    await decide(toApprove.approvalId, 'approve');
    expect((await detail(toApprove.logicalActionId)).state).toBe('approved_not_executed');
    await h.setNow(new Date(Date.parse(NOW) + 49 * 3_600_000).toISOString());
    expect((await detail(toApprove.logicalActionId)).state).toBe('approval_expired');
  });

  it('incerta ⇒ uncertain, con la verifica ammessa', async () => {
    const made = await uncertain();
    const action = await detail(made.logicalActionId);
    expect(action).toMatchObject({ state: 'uncertain', verification: { allowed: true, blockedBy: null } });
    expect(action.reconciliation?.verificationAllowed).toBe(true);
  });
});

describe('elenco', () => {
  it('prima le incerte, filtri per stato, operazione, agente, livello, effetto e periodo', async () => {
    const made = await uncertain();
    const denied = nextId('calendar:create');
    await gatewayWith(calendar()).execute(h.organizationA, calendarAction(h.organizationA, denied, 'cmo'));

    const all = await api<ListResponse<ActionResponse>>('/actions?limit=1000');
    expect(all.status).toBe(200);
    const states = all.body.items.map((item) => item.state);
    const firstOther = states.findIndex((state) => state !== 'uncertain' && state !== 'reconciling');
    expect(states.slice(firstOther).some((state) => state === 'uncertain' || state === 'reconciling')).toBe(false);
    const listed = all.body.items.find((item) => item.logicalActionId === made.logicalActionId);
    expect(listed).toMatchObject({ state: 'uncertain', ledgerId: made.ledgerId });
    expect(listed?.reconciliation?.verificationAllowed).toBe(true);
    expect(all.body.items.find((item) => item.logicalActionId === denied)?.reconciliation).toBeNull();

    const query = async (q: string) => (await api<ListResponse<ActionResponse>>(`/actions?${q}`)).body.items.map((item) => item.logicalActionId);
    expect(await query('state=denied')).toContain(denied);
    expect(await query('state=uncertain')).not.toContain(denied);
    expect(await query('agentKey=cmo&operationType=calendar.event.create')).toContain(denied);
    expect(await query('agentKey=cfo&operationType=calendar.event.create')).not.toContain(denied);
    expect(await query('level=L1&effect=effect')).toContain(made.logicalActionId);
    expect(await query('effect=read')).not.toContain(made.logicalActionId);
    // Il giorno d'inizio è quello del primo evento (orologio del database) nel fuso Europe/Rome.
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(new Date(listed?.startedAt ?? ''));
    const nextDay = new Date(Date.parse(`${day}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    expect(await query(`from=${day}&to=${day}`)).toContain(made.logicalActionId);
    expect(await query(`from=${nextDay}`)).not.toContain(made.logicalActionId);
    expect(await query(`to=2000-01-01`)).not.toContain(made.logicalActionId);

    const paged = await api<ListResponse<ActionResponse>>('/actions?limit=1&offset=1');
    expect(paged.body).toMatchObject({ limit: 1, offset: 1, total: all.body.total });
    expect(paged.body.items).toHaveLength(1);
  });

  it('filtri non validi ⇒ 400 col campo', async () => {
    for (const [q, field] of [
      ['state=boh', 'state'],
      ['level=L9', 'level'],
      ['effect=x', 'effect'],
      ['from=2026-11-20&to=2026-11-19', 'to'],
      ['limit=1001', 'limit'],
      ['q=testo', undefined],
    ] as const) {
      const reply = await api<ErrorResponse & { field?: string }>(`/actions?${q}`);
      expect(reply.status, q).toBe(400);
      if (field) expect(reply.body.field, q).toBe(field);
    }
  });
});

describe('verifica presso il fornitore', () => {
  it('202, poi la verifica del worker; nessuna nuova esecuzione né chiave nuova', async () => {
    const made = await uncertain();
    const before = await detail(made.logicalActionId);
    const reply = await reconcile(made.logicalActionId);
    expect(reply.status).toBe(202);
    expect(reply.body).toMatchObject({ state: 'uncertain', verification: { allowed: false, blockedBy: 'VERIFICATION_PENDING' } });
    expect(reply.body.history.at(-1)?.kind).toBe('reconciliation_requested');
    expect(await runVerifications(made.gateway)).toBe(1);
    const after = await detail(made.logicalActionId);
    expect(after.ledger?.idempotencyKey).toBe(before.ledger?.idempotencyKey);
    expect(after.ledger?.attemptCount).toBe(before.ledger?.attemptCount);
    expect(made.provider.calls).toHaveLength(1);
    expect(after.history.some((event) => event.kind === 'reconciliation')).toBe(true);
  });

  it('due richieste in corsa ⇒ una sola verifica accodata, l\'altra 409', async () => {
    const made = await uncertain();
    const jobsBefore = (await counts())?.jobs ?? 0;
    const replies = await Promise.all([reconcile(made.logicalActionId), reconcile(made.logicalActionId), reconcile(made.logicalActionId)]);
    expect(replies.map((reply) => reply.status).sort()).toEqual([202, 409, 409]);
    for (const reply of replies.filter((r) => r.status === 409)) expect(reply.body.code).toBe('RECONCILIATION_VERIFICATION_PENDING');
    const [requested] = await h.db.execute<{ n: number }>(sql`
      select count(*)::int as n from audit_events where ledger_id = ${made.ledgerId} and kind = 'reconciliation_requested'`);
    expect(requested?.n).toBe(1);
    expect((await counts())?.jobs).toBe(jobsBefore + 1);
    await runVerifications(made.gateway);
  });

  it('nessuna riga ⇒ 409 ACTION_NOT_EXECUTED; riga non incerta ⇒ 409 RECONCILIATION_NOT_UNCERTAIN', async () => {
    const denied = nextId('calendar:create');
    await gatewayWith(calendar()).execute(h.organizationA, calendarAction(h.organizationA, denied, 'cmo'));
    const notExecuted = await reconcile(denied);
    expect(notExecuted.status).toBe(409);
    expect(notExecuted.body.code).toBe('ACTION_NOT_EXECUTED');

    const done = nextId('calendar:create');
    await gatewayWith(calendar()).execute(h.organizationA, calendarAction(h.organizationA, done));
    const notUncertain = await reconcile(done);
    expect(notUncertain.status).toBe(409);
    expect(notUncertain.body.code).toBe('RECONCILIATION_NOT_UNCERTAIN');
  });

  it('corpo con campi ⇒ 400', async () => {
    const made = await uncertain();
    const reply = await api<ErrorResponse>(`${path(made.logicalActionId)}/reconcile`, { method: 'POST', body: { retry: true } });
    expect(reply.status).toBe(400);
    expect((await detail(made.logicalActionId)).verification.allowed).toBe(true);
  });

  it('T16: ammessa anche con l\'arresto di emergenza attivo', async () => {
    const made = await uncertain();
    await setEmergencyStop(h.db, { organizationId: h.organizationA, userId: h.userA, active: true, reason: 'Prova T16', now: new Date(NOW) });
    try {
      expect((await reconcile(made.logicalActionId)).status).toBe(202);
    } finally {
      await setEmergencyStop(h.db, { organizationId: h.organizationA, userId: h.userA, active: false, reason: 'Fine', now: new Date(NOW) });
    }
    await runVerifications(made.gateway);
  });
});

describe('isolamento e forma dell\'identificativo', () => {
  it('un\'azione di un\'altra azienda ⇒ 404 a scheda e verifica; l\'elenco mostra solo le proprie', async () => {
    const other = await uncertain(h.organizationB);
    expect((await api<ErrorResponse>(path(other.logicalActionId))).status).toBe(404);
    expect((await reconcile(other.logicalActionId)).status).toBe(404);
    const listA = (await api<ListResponse<ActionResponse>>('/actions?limit=1000')).body.items.map((item) => item.logicalActionId);
    expect(listA).not.toContain(other.logicalActionId);
    expect((await detail(other.logicalActionId, h.sessionB)).state).toBe('uncertain');
    expect((await reconcile(other.logicalActionId, h.sessionB)).status).toBe(202);
    await runVerifications(other.gateway);
  });

  it('forma non valida, troppo lunga o inesistente ⇒ 404', async () => {
    for (const id of ['a b', 'a/b', 'x'.repeat(201), 'non:esiste:1', '%']) {
      expect((await api<ErrorResponse>(path(id))).status, id).toBe(404);
      expect((await reconcile(id)).status, id).toBe(404);
    }
    expect((await api<ErrorResponse>(path('x'.repeat(200)))).status).toBe(404);
  });
});

describe('le letture non chiamano fornitori', () => {
  it('GET di elenco e scheda: nessuna chiamata, nessun evento, nessuna riga, nessun lavoro', async () => {
    const made = await uncertain();
    const waiting = await emailAwaitingApproval();
    const before = await counts();
    const callsBefore = [made.provider.calls.length, made.provider.verifyCalls.length, waiting.provider.calls.length];
    for (let i = 0; i < 2; i += 1) {
      expect((await api('/actions?limit=1000')).status).toBe(200);
      await detail(made.logicalActionId);
      await detail(waiting.logicalActionId);
    }
    expect(await counts()).toEqual(before);
    expect([made.provider.calls.length, made.provider.verifyCalls.length, waiting.provider.calls.length]).toEqual(callsBefore);
  });
});
