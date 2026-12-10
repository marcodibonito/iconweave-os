import type {
  AgentResponse,
  AuditEventResponse,
  EmergencyStopResponse,
  ErrorResponse,
  LedgerEntryResponse,
  ListResponse,
  PolicyChangeInput,
  PolicyResponse,
  PolicyVersionResponse,
} from '@iconweave/contracts';
import { ToolGateway } from '@iconweave/integrations';
import { FakeProvider } from '@iconweave/integrations/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, missingId, NOW, startHarness } from '../testing/crm-harness.js';

// Indirizzi del proprietario per il governo delle azioni, via HTTP su PostgreSQL reale.

let h: Harness;
let api: Api;

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
});

afterAll(async () => {
  await h?.close();
});

type CapabilityInput = Extract<PolicyChangeInput['command'], { kind: 'grant' }>['capability'];

const capability = (fields: Record<string, unknown> = {}): CapabilityInput => ({
  agentKey: 'cfo',
  operationType: 'calendar.event.create',
  maxLevel: 'L1',
  allowedResources: ['scadenze@example.test'],
  allowedRecipients: null,
  maxCostCentsPerAction: 0,
  expiresAt: null,
  ...(fields as Partial<CapabilityInput>),
});

async function policyVersion(session?: string): Promise<number> {
  return (await api<PolicyResponse>('/policy', session ? { session } : {})).body.version;
}

const change = (body: PolicyChangeInput, session?: string) =>
  api<PolicyVersionResponse & ErrorResponse>('/policy/changes', { body, ...(session ? { session } : {}) });

describe('accesso', () => {
  const routes: [string, string][] = [
    ['GET', '/company/emergency-stop'],
    ['POST', '/company/emergency-stop'],
    ['POST', '/company/emergency-stop/resume'],
    ['GET', '/policy'],
    ['GET', '/policy/versions'],
    ['POST', '/policy/changes'],
    ['GET', '/agents'],
    ['GET', '/audit-events'],
    ['GET', '/ledger'],
    ['GET', `/ledger/${missingId()}`],
  ];

  it.each(routes)('%s %s senza sessione ⇒ 401', async (method, path) => {
    const reply = await api<ErrorResponse>(path, { method, session: null, ...(method === 'POST' ? { body: { reason: 'x' } } : {}) });
    expect(reply.status).toBe(401);
    expect(reply.body.code).toBe('AUTH_SESSION_REQUIRED');
  });
});

describe('agenti', () => {
  it('elenco degli attori di sistema della propria azienda', async () => {
    const reply = await api<ListResponse<AgentResponse>>('/agents');
    expect(reply.status).toBe(200);
    expect(reply.body.items.map((a) => [a.key, a.active])).toEqual([
      ['ceo', true],
      ['cfo', true],
      ['cmo', true],
      ['cto', true],
      ['notifier', true],
      ['rnd', true],
    ]);
    const other = await api<ListResponse<AgentResponse>>('/agents', { session: h.sessionB });
    expect(other.body.items.map((a) => a.id)).not.toContain(reply.body.items[0]?.id);
  });
});

describe('policy', () => {
  it('nessuna versione salvata ⇒ versione 0, nessuna capability', async () => {
    const reply = await api<PolicyResponse>('/policy', { session: h.sessionB });
    expect(reply.body).toEqual({ version: 0, capabilities: [], limits: { dailyDecisionCap: 5, dailyDecisionCapIsProposed: true, dailyInitiativeCap: 3, dailyInitiativeCapIsProposed: true, concurrentResearchCap: 2, concurrentResearchCapIsProposed: true, dailyTaskProposalCap: 3, dailyTaskProposalCapIsProposed: true },
      access: {
        evaluatedAt: expect.any(String),
        unusedDays: 30,
        counts: { active: 0, unboundedResource: 0, unboundedRecipients: 0, unboundedCapabilities: 0, noExpiry: 0, unusedRecently: 0 },
        unbounded: [],
        informative: [],
      },
      delegations: [],
    });
  });

  it('concessione: senza evidenze 422, con evidenze 201 e versione nuova', async () => {
    const version = await policyVersion();
    const body = { expectedVersion: version, reason: 'Scadenze sul calendario', command: { kind: 'grant' as const, capability: capability() } };
    const without = await change(body);
    expect(without.status).toBe(422);
    expect(without.body.code).toBe('POLICY_EVIDENCE_REQUIRED');
    const created = await change({ ...body, evidence: 'Verbale del 13/11/2026' });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body).toMatchObject({ version: version + 1, changeKind: 'loosening', actorKind: 'owner', actorUserId: h.userA });
    expect((await api<PolicyResponse>('/policy')).body.capabilities).toEqual([{ ...capability(), suspension: null }]);
  });

  it('versione attesa superata ⇒ 409; modifiche concorrenti ⇒ una sola riesce', async () => {
    const version = await policyVersion();
    const stale = await change({
      expectedVersion: version - 1,
      reason: 'x',
      command: { kind: 'suspend', agentKey: 'cfo', operationType: 'calendar.event.create', reason: 'Verifica' },
    });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe('POLICY_VERSION_CONFLICT');
    const replies = await Promise.all(
      [10, 20, 30, 40, 50].map((cost) =>
        change({
          expectedVersion: version,
          reason: 'Tetto',
          evidence: 'Prova',
          command: { kind: 'grant', capability: capability({ maxCostCentsPerAction: cost }) },
        }),
      ),
    );
    expect(replies.map((r) => r.status).sort()).toEqual([201, 409, 409, 409, 409]);
    expect(await policyVersion()).toBe(version + 1);
  });

  it('L3, operazione sconosciuta, agente sconosciuto ⇒ rifiuto; la policy non cambia', async () => {
    const version = await policyVersion();
    const cases: [Record<string, unknown>, number, string][] = [
      [capability({ maxLevel: 'L3' }), 400, 'REQUEST_INVALID'],
      [capability({ operationType: 'sdi.invoice.issue', maxLevel: 'L2' }), 422, 'L3_NOT_GRANTABLE'],
      [capability({ operationType: 'payment.transfer.execute', maxLevel: 'L2' }), 422, 'L3_NOT_GRANTABLE'],
      [capability({ operationType: 'shell.execute_any_command' }), 422, 'OPERATION_UNKNOWN'],
      [capability({ agentKey: 'fantasma' }), 422, 'AGENT_UNKNOWN'],
    ];
    for (const [cap, status, code] of cases) {
      const reply = await change({ expectedVersion: version, reason: 'x', evidence: 'x', command: { kind: 'grant', capability: cap as never } });
      expect(reply.status, code).toBe(status);
      expect(reply.body.code, code).toBe(code);
    }
    expect(await policyVersion()).toBe(version);
    const rejected = await api<ListResponse<AuditEventResponse>>('/audit-events?kind=policy_change_rejected&ruleCode=L3_NOT_GRANTABLE');
    expect(rejected.body.total).toBe(2);
    expect(rejected.body.items[0]).toMatchObject({ actorKind: 'owner', actorUserId: h.userA });
  });

  it("l'azienda e l'autore vengono dalla sessione: campi in più ⇒ 400", async () => {
    const reply = await change({
      expectedVersion: await policyVersion(),
      reason: 'x',
      command: { kind: 'revoke', agentKey: 'cfo', operationType: 'calendar.event.create' },
      organizationId: h.organizationB,
    } as never);
    expect(reply.status).toBe(400);
  });

  it('sospensione, riattivazione e revoca; storia paginata dalla più recente', async () => {
    let version = await policyVersion();
    const ref = { agentKey: 'cfo', operationType: 'calendar.event.create' };
    const suspended = await change({ expectedVersion: version, reason: 'Verifica', command: { kind: 'suspend', ...ref, reason: 'Verifica' } });
    expect(suspended.body).toMatchObject({ changeKind: 'restriction' });
    version += 1;
    const reactivateWithout = await change({ expectedVersion: version, reason: 'Ok', command: { kind: 'reactivate', ...ref } });
    expect(reactivateWithout.body.code).toBe('POLICY_EVIDENCE_REQUIRED');
    const reactivated = await change({ expectedVersion: version, reason: 'Ok', evidence: 'Controllo fatto', command: { kind: 'reactivate', ...ref } });
    expect(reactivated.body).toMatchObject({ changeKind: 'loosening', version: version + 1 });
    version += 1;
    const missing = await change({ expectedVersion: version, reason: 'x', command: { kind: 'revoke', agentKey: 'cmo', operationType: 'mail.message.send' } });
    expect(missing.status).toBe(404);
    const history = await api<ListResponse<PolicyVersionResponse>>('/policy/versions?limit=2&offset=0');
    expect(history.body.items.map((v) => v.version)).toEqual([version, version - 1]);
    expect(history.body.total).toBe(version);
    expect((await api<ListResponse<PolicyVersionResponse>>('/policy/versions', { session: h.sessionB })).body.total).toBe(0);
  });
});

describe('arresto di emergenza', () => {
  it('attivazione e ripresa del proprietario, con motivo, nell\'audit; stato per azienda', async () => {
    expect((await api<EmergencyStopResponse>('/company/emergency-stop')).body).toMatchObject({ active: false });
    expect((await api<ErrorResponse>('/company/emergency-stop', { body: {} })).status).toBe(400);
    const stop = await api<EmergencyStopResponse>('/company/emergency-stop', { body: { reason: 'Comportamento anomalo' } });
    expect(stop.status).toBe(200);
    expect(stop.body).toMatchObject({ active: true, lastChangeReason: 'Comportamento anomalo', changedBy: h.userA, changedAt: NOW });
    expect((await api<ErrorResponse>('/company/emergency-stop', { body: { reason: 'Di nuovo' } })).status).toBe(409);
    expect((await api<EmergencyStopResponse>('/company/emergency-stop', { session: h.sessionB })).body.active).toBe(false);

    // con l'arresto attivo il Gateway nega le nuove azioni
    const calendar = new FakeProvider({ name: 'google-calendar', operations: ['calendar.event.create'] });
    const gw = new ToolGateway({ db: h.db, providers: [calendar], executorId: 'prova', clock: { now: () => new Date(NOW) } });
    const action = {
      organizationId: h.organizationA,
      agentKey: 'cfo',
      logicalActionId: 'evento-durante-arresto',
      operationType: 'calendar.event.create',
      payload: { calendarId: 'scadenze@example.test', title: 'x', start: '2026-11-16T09:00:00Z', end: '2026-11-16T10:00:00Z' },
      maxCostCents: 0,
    };
    expect(await gw.execute(h.organizationA, action)).toMatchObject({ status: 'DENIED', decision: { ruleCode: 'EMERGENCY_STOP' } });
    expect(calendar.calls).toHaveLength(0);

    const resumed = await api<EmergencyStopResponse>('/company/emergency-stop/resume', { body: { reason: 'Verificato' } });
    expect(resumed.status).toBe(200);
    expect(resumed.body).toMatchObject({ active: false, lastChangeReason: 'Verificato' });
    expect((await api<ErrorResponse>('/company/emergency-stop/resume', { body: { reason: 'x' } })).status).toBe(409);
    const audit = await api<ListResponse<AuditEventResponse>>('/audit-events?kind=emergency_stop_activated');
    expect(audit.body.items[0]).toMatchObject({ actorKind: 'owner', actorUserId: h.userA, reason: 'Comportamento anomalo' });
    const otherAudit = await api<ListResponse<AuditEventResponse>>('/audit-events', { session: h.sessionB });
    expect(otherAudit.body.items.some((e) => e.kind === 'emergency_stop_activated')).toBe(false);
  });
});

describe('audit e ledger', () => {
  it('le azioni del Gateway compaiono nel ledger e nell\'audit, con filtri, paginazione e isolamento', async () => {
    const calendar = new FakeProvider({ name: 'google-calendar', operations: ['calendar.event.create'] });
    const gw = new ToolGateway({ db: h.db, providers: [calendar], executorId: 'prova', clock: { now: () => new Date(NOW) } });
    const action = (logicalActionId: string, fields: Record<string, unknown> = {}) => ({
      organizationId: h.organizationA,
      agentKey: 'cfo',
      logicalActionId,
      operationType: 'calendar.event.create',
      payload: { calendarId: 'scadenze@example.test', title: logicalActionId, start: '2026-11-16T09:00:00Z', end: '2026-11-16T10:00:00Z' },
      maxCostCents: 0,
      ...fields,
    });
    const done = await gw.execute(h.organizationA, action('evento-1'));
    expect(done.status).toBe('COMPLETED');
    calendar.script({ kind: 'throw_after_effect' });
    expect((await gw.execute(h.organizationA, action('evento-2'))).status).toBe('UNKNOWN');
    expect((await gw.execute(h.organizationA, action('evento-3', { agentKey: 'cmo' }))).status).toBe('DENIED');

    const all = await api<ListResponse<LedgerEntryResponse>>('/ledger');
    expect(all.body.items.map((e) => [e.logicalActionId, e.status, e.agentKey])).toEqual([
      ['evento-2', 'UNKNOWN', 'cfo'],
      ['evento-1', 'COMPLETED', 'cfo'],
    ]);
    const unknown = await api<ListResponse<LedgerEntryResponse>>('/ledger?status=UNKNOWN');
    expect(unknown.body.total).toBe(1);
    const page = await api<ListResponse<LedgerEntryResponse>>('/ledger?limit=1&offset=1');
    expect(page.body).toMatchObject({ total: 2, limit: 1, offset: 1 });
    expect(page.body.items[0]?.logicalActionId).toBe('evento-1');
    if (done.status !== 'COMPLETED') throw new Error('atteso COMPLETED');
    const entry = await api<LedgerEntryResponse>(`/ledger/${done.ledgerId}`);
    expect(entry.body).toMatchObject({ status: 'COMPLETED', riskLevel: 'L1', attemptCount: 1, approvalId: null });
    // ora della presa in carico (0065): scritta dal reclamo, in ISO, mai prima della prenotazione
    expect(entry.body.claimedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(Date.parse(entry.body.claimedAt ?? '')).toBeGreaterThanOrEqual(Date.parse(entry.body.createdAt));
    expect((await api(`/ledger/${done.ledgerId}`, { session: h.sessionB })).status).toBe(404);
    expect((await api('/ledger/non-un-id')).status).toBe(404);
    expect((await api<ListResponse<LedgerEntryResponse>>('/ledger', { session: h.sessionB })).body.total).toBe(0);
    expect((await api<ErrorResponse>('/ledger?status=FORSE')).status).toBe(400);

    const denied = await api<ListResponse<AuditEventResponse>>('/audit-events?outcome=DENY&ruleCode=CAPABILITY_MISSING&agentKey=cmo');
    expect(denied.body.items).toHaveLength(1);
    expect(denied.body.items[0]).toMatchObject({ kind: 'governor_decision', logicalActionId: 'evento-3', operationType: 'calendar.event.create' });
    const forLedger = await api<ListResponse<AuditEventResponse>>(`/audit-events?ledgerId=${done.ledgerId}`);
    expect(forLedger.body.items.map((e) => e.kind).sort()).toEqual(['action_result', 'governor_decision']);
  });
});
