import type { ErrorResponse, ListResponse, PolicyChangeInput, PolicyResponse, PolicyVersionResponse } from '@iconweave/contracts';
import { schema } from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, startHarness } from '../testing/crm-harness.js';

// Un'operazione tolta dal registro (`fic.payments.list`, puntata 58) ma presente in una versione salvata della policy,
// come le versioni 14 e 20 dell'azienda vera: la storia è in sola aggiunta e qui la versione si scrive direttamente,
// com'era stata salvata. Lettura della policy, della storia, rifiuto della concessione e revoca, via HTTP.

const GONE = 'fic.payments.list';
let h: Harness;
let api: Api;

const staleCapability = {
  agentKey: 'cfo',
  operationType: GONE,
  maxLevel: 'L0' as const,
  allowedResources: ['fic:azienda-configurata'],
  allowedRecipients: null,
  maxCostCentsPerAction: 0,
  expiresAt: null,
  suspension: null,
};
const kept = { ...staleCapability, operationType: 'fic.issued_invoices.list' };
const { suspension: _suspension, ...grantFields } = kept;

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
  await h.db.insert(schema.policyVersions).values({
    organizationId: h.organizationA,
    version: 1,
    document: { capabilities: [kept, staleCapability] },
    changeKind: 'loosening',
    actorKind: 'owner',
    actorUserId: h.userA,
    reason: 'Concessa quando l’operazione era nel registro',
    evidence: 'Versione storica',
    changes: [`cfo fic.issued_invoices.list: concessa`, `cfo ${GONE}: concessa`],
  });
});

afterAll(async () => {
  await h?.close();
});

const change = (body: PolicyChangeInput) => api<PolicyVersionResponse & ErrorResponse>('/policy/changes', { body });

describe('policy con una capability su un’operazione non più nel registro', () => {
  it('GET /policy e GET /policy/versions la leggono senza errori, così com’è salvata', async () => {
    const policy = await api<PolicyResponse>('/policy');
    expect(policy.status).toBe(200);
    expect(policy.body.version).toBe(1);
    expect(policy.body.capabilities).toEqual([kept, staleCapability]);
    const history = await api<ListResponse<PolicyVersionResponse>>('/policy/versions');
    expect(history.status).toBe(200);
    expect(history.body.items[0]?.capabilities.map((c) => c.operationType)).toEqual(['fic.issued_invoices.list', GONE]);
  });

  it('concederla ⇒ 422 OPERATION_UNKNOWN con il motivo in parole; riattivarla ⇒ lo stesso; policy invariata', async () => {
    const grant = await change({
      expectedVersion: 1,
      reason: 'Per errore',
      evidence: 'x',
      command: { kind: 'grant', capability: { ...grantFields, operationType: GONE } },
    });
    expect(grant.status).toBe(422);
    expect(grant.body.code).toBe('OPERATION_UNKNOWN');
    expect(grant.body.message).toBe(`L'operazione ${GONE} non è nel registro delle operazioni: non si può concedere.`);
    const reactivate = await change({
      expectedVersion: 1,
      reason: 'x',
      evidence: 'x',
      command: { kind: 'reactivate', agentKey: 'cfo', operationType: GONE },
    });
    expect(reactivate.status).toBe(422);
    expect(reactivate.body.message).toContain('si può solo revocare');
    expect((await api<PolicyResponse>('/policy')).body.version).toBe(1);
  });

  it('revocarla ⇒ 201, restrizione; la versione vecchia resta nella storia', async () => {
    const revoked = await change({ expectedVersion: 1, reason: 'Operazione tolta', command: { kind: 'revoke', agentKey: 'cfo', operationType: GONE } });
    expect(revoked.status, JSON.stringify(revoked.body)).toBe(201);
    expect(revoked.body).toMatchObject({ version: 2, changeKind: 'restriction', changes: [`cfo ${GONE}: revocata`] });
    expect(revoked.body.capabilities).toEqual([kept]);
    const history = await api<ListResponse<PolicyVersionResponse>>('/policy/versions');
    expect(history.body.items.map((v) => v.version)).toEqual([2, 1]);
    expect(history.body.items[1]?.capabilities.map((c) => c.operationType)).toContain(GONE);
  });
});
