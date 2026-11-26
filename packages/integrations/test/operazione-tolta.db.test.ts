import { and, desc, eq, schema } from '@iconweave/database';
import type { PolicyDocument } from '@iconweave/governor';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { changePolicy, currentPolicy, GovernanceError, PolicyChangeError, policyHistory, ToolGateway } from '../src/index.js';
import { FakeProvider } from '../src/testing/index.js';
import { type Bench, calendarEvent, fakeProviders, grant, ownerGrant, startBench, uniqueId } from './setup.js';

// Un'operazione tolta dal registro (`fic.payments.list`, puntata 58) ma rimasta in una versione salvata della policy,
// come le versioni 14 e 20 dell'azienda vera. La storia è in sola aggiunta: la versione si scrive qui direttamente, come
// era stata salvata quando l'operazione esisteva. Il Gateway rilegge la policy dal database e il Governor la valuta.

const GONE = 'fic.payments.list';
let bench: Bench;
const { auditEvents, policyVersions } = schema;

beforeAll(async () => {
  bench = await startBench();
  await ownerGrant(bench, bench.orgA, bench.userA, grant({ operationType: 'fic.issued_invoices.list', maxLevel: 'L0' }));
  const current = await currentPolicy(bench.db, bench.orgA);
  const document: PolicyDocument = {
    ...current.document,
    capabilities: [
      ...current.document.capabilities,
      { ...grant({ operationType: GONE, maxLevel: 'L0', allowedResources: ['fic:azienda-configurata'] }), suspension: null },
    ],
  };
  await bench.db.insert(policyVersions).values({
    organizationId: bench.orgA,
    version: current.version + 1,
    document,
    changeKind: 'loosening',
    actorKind: 'owner',
    actorUserId: bench.userA,
    reason: 'Concessa quando l’operazione era nel registro',
    evidence: 'Versione storica',
    changes: [`cfo ${GONE}: concessa`],
  });
});

afterAll(async () => {
  await bench?.close();
});

const gateway = (providers = fakeProviders()) =>
  new ToolGateway({
    db: bench.db,
    providers: Object.values(providers),
    executorId: 'worker-1',
    clock: bench.clock,
    leaseMs: 60_000,
    timeoutMs: 5_000,
  });

const latestRejection = async () => {
  const [row] = await bench.db
    .select()
    .from(auditEvents)
    .where(and(eq(auditEvents.organizationId, bench.orgA), eq(auditEvents.kind, 'policy_change_rejected')))
    .orderBy(desc(auditEvents.createdAt))
    .limit(1);
  return row;
};

const ownerChange = async (command: Parameters<typeof changePolicy>[1]['command']) =>
  changePolicy(bench.db, {
    organizationId: bench.orgA,
    actor: { kind: 'owner', userId: bench.userA },
    expectedVersion: (await currentPolicy(bench.db, bench.orgA)).version,
    command,
    reason: 'Prova',
    evidence: 'Banco di prova',
    now: bench.clock.now(),
  });

describe('capability salvata su un’operazione non più nel registro', () => {
  it('il Gateway non si rompe: le altre letture partono, l’operazione tolta è negata con OPERATION_UNKNOWN e audit', async () => {
    const providers = fakeProviders();
    const gw = gateway(providers);
    const read = { ...calendarEvent(bench.orgA), operationType: 'fic.issued_invoices.list', payload: { companyId: 'fic-1' } };
    expect((await gw.execute(bench.orgA, read)).status).toBe('READ_COMPLETED');

    const gone = {
      ...calendarEvent(bench.orgA),
      logicalActionId: uniqueId('rate'),
      operationType: GONE,
      payload: { companyId: 'fic:azienda-configurata' },
    };
    const result = await gw.execute(bench.orgA, gone);
    expect(result).toMatchObject({ status: 'DENIED', decision: { outcome: 'DENY', ruleCode: 'OPERATION_UNKNOWN', level: null } });
    const [audit] = await bench.db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.kind, 'governor_decision'), eq(auditEvents.logicalActionId, gone.logicalActionId)));
    expect(audit).toMatchObject({ outcome: 'DENY', ruleCode: 'OPERATION_UNKNOWN', operationType: GONE });
    expect(providers.fic.calls).toHaveLength(1);
  });

  it('nessun fornitore la può dichiarare', () => {
    const fic = new FakeProvider({ name: 'fatture-in-cloud', operations: [GONE] });
    expect(() => gateway({ ...fakeProviders(), fic })).toThrow(GovernanceError);
  });

  it('concederla o riattivarla ⇒ OPERATION_UNKNOWN in parole, rifiuto nell’audit, policy invariata', async () => {
    for (const command of [
      { kind: 'grant', capability: grant({ operationType: GONE, maxLevel: 'L0' }) },
      { kind: 'reactivate', agentKey: 'cfo', operationType: GONE },
      { kind: 'suspend', agentKey: 'cfo', operationType: GONE, reason: 'x' },
    ] as const) {
      const before = await currentPolicy(bench.db, bench.orgA);
      const error = await ownerChange(command).catch((caught: unknown) => caught);
      expect(error, command.kind).toBeInstanceOf(PolicyChangeError);
      expect(error, command.kind).toMatchObject({ code: 'OPERATION_UNKNOWN' });
      expect((error as Error).message).toContain(GONE);
      expect(await currentPolicy(bench.db, bench.orgA)).toEqual(before);
      expect(await latestRejection()).toMatchObject({ ruleCode: 'OPERATION_UNKNOWN', actorKind: 'owner' });
    }
  });

  it('revocarla è una restrizione; la storia conserva la versione che la conteneva', async () => {
    const before = await currentPolicy(bench.db, bench.orgA);
    const record = await ownerChange({ kind: 'revoke', agentKey: 'cfo', operationType: GONE });
    expect(record).toMatchObject({ version: before.version + 1, changeKind: 'restriction', changes: [`cfo ${GONE}: revocata`] });
    expect(record.document.capabilities.map((c) => c.operationType)).toEqual(['fic.issued_invoices.list']);
    const history = await policyHistory(bench.db, bench.orgA, { limit: 10, offset: 0 });
    const old = history.items.find((item) => item.version === before.version);
    expect(old?.document.capabilities.map((c) => c.operationType)).toContain(GONE);
    expect(old?.changes).toEqual([`cfo ${GONE}: concessa`]);
  });
});
