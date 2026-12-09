import type { ErrorResponse, PolicyChangeInput, PolicyResponse, PolicyVersionResponse } from '@iconweave/contracts';
import { schema } from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, startHarness } from '../testing/crm-harness.js';

// Confini dei permessi in GET /policy (puntata 78): la stessa lettura dei fatti dei gate, solo sui permessi attivi.
// Restringere un permesso senza confini è una concessione sulla stessa operazione con le risorse elencate: la nuova
// versione è una restrizione, senza evidenze. La lettura non cambia nulla.

let h: Harness;
let api: Api;

const unbounded = {
  agentKey: 'cmo',
  operationType: 'mail.messages.list',
  maxLevel: 'L0' as const,
  allowedResources: null,
  allowedRecipients: null,
  maxCostCentsPerAction: 0,
  expiresAt: '2099-01-01T00:00:00.000Z',
  suspension: null,
};
const suspended = { ...unbounded, agentKey: 'cfo', operationType: 'fic.issued_invoices.list', suspension: { reason: 'Verifica', at: '2026-11-01T00:00:00.000Z' } };

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
  await h.db.insert(schema.policyVersions).values({
    organizationId: h.organizationA,
    version: 1,
    document: { capabilities: [unbounded, suspended] },
    changeKind: 'loosening',
    actorKind: 'owner',
    actorUserId: h.userA,
    reason: 'Prova dei confini',
    evidence: 'Prova',
    changes: ['cmo mail.messages.list: concessa'],
  });
});

afterAll(async () => {
  await h?.close();
});

describe('GET /policy: confini dei permessi', () => {
  it('il permesso attivo senza confini sulla risorsa; il sospeso non conta; la lettura non crea versioni', async () => {
    const policy = await api<PolicyResponse>('/policy');
    expect(policy.status).toBe(200);
    expect(policy.body.access).toMatchObject({
      unusedDays: 30,
      counts: { active: 1, unboundedResource: 1, unboundedRecipients: 0, unboundedCapabilities: 1, noExpiry: 0, unusedRecently: 1 },
      unbounded: [{ agentKey: 'cmo', operationType: 'mail.messages.list', maxLevel: 'L0', reason: 'UNBOUNDED_RESOURCE' }],
      informative: [{ agentKey: 'cmo', operationType: 'mail.messages.list', maxLevel: 'L0', reason: 'UNUSED_RECENTLY' }],
    });
    expect((await api<PolicyResponse>('/policy')).body.version).toBe(1);
  });

  it('restringerlo con la concessione sulla stessa operazione ⇒ restrizione senza evidenze; poi delimitato', async () => {
    const { suspension: _s, ...fields } = unbounded;
    const body: PolicyChangeInput = {
      expectedVersion: 1,
      reason: 'Solo la casella configurata',
      evidence: null,
      command: { kind: 'grant', capability: { ...fields, allowedResources: ['mail:casella-configurata'] } },
    };
    const reply = await api<PolicyVersionResponse & ErrorResponse>('/policy/changes', { body });
    expect(reply.status).toBe(201);
    expect(reply.body.changeKind).toBe('restriction');
    const policy = await api<PolicyResponse>('/policy');
    expect(policy.body.access.counts).toMatchObject({ active: 1, unboundedCapabilities: 0 });
    expect(policy.body.access.unbounded).toEqual([]);
  });

  it('un’altra azienda ha i suoi permessi: nessuno', async () => {
    const reply = await api<PolicyResponse>('/policy', { session: h.sessionB });
    expect(reply.body.access.counts.active).toBe(0);
  });
});
