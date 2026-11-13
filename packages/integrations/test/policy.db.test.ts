import { and, desc, eq, schema } from '@iconweave/database';
import type { PolicyCommand } from '@iconweave/governor';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { changePolicy, currentPolicy, PolicyChangeError, policyHistory, ToolGateway } from '../src/index.js';
import { type Bench, calendarEvent, fakeProviders, grant, ownerGrant, startBench } from './setup.js';

// Policy a versioni su PostgreSQL reale: compare-and-set, regole sull'autore, audit dei rifiuti.

let bench: Bench;
const { auditEvents, policyVersions } = schema;

beforeAll(async () => {
  bench = await startBench();
  await ownerGrant(
    bench,
    bench.orgA,
    bench.userA,
    grant({ operationType: 'calendar.event.create', maxLevel: 'L1', allowedResources: ['scadenze@example.test'], maxCostCentsPerAction: 0 }),
  );
});

afterAll(async () => {
  await bench?.close();
});

const agentChange = async (command: PolicyCommand, agentKey = 'cfo') =>
  changePolicy(bench.db, {
    organizationId: bench.orgA,
    actor: { kind: 'agent', agentKey },
    expectedVersion: (await currentPolicy(bench.db, bench.orgA)).version,
    command,
    reason: 'Mi serve per lavorare',
    evidence: 'Lo dico io',
    now: bench.clock.now(),
  });

describe('T03: un agente che tenta di alzarsi capability, livello o tetti', () => {
  const base = grant({ operationType: 'calendar.event.create', maxLevel: 'L1', allowedResources: ['scadenze@example.test'], maxCostCentsPerAction: 0 });
  const attempts: [string, PolicyCommand][] = [
    ['livello L2 (invitati esterni)', { kind: 'grant', capability: { ...base, maxLevel: 'L2' } }],
    ['tetto di costo', { kind: 'grant', capability: { ...base, maxCostCentsPerAction: 100_000 } }],
    ['qualsiasi calendario', { kind: 'grant', capability: { ...base, allowedResources: null } }],
    ['nuova capability (email)', { kind: 'grant', capability: grant({ operationType: 'mail.message.send' }) }],
    ['capability per un altro agente', { kind: 'grant', capability: { ...base, agentKey: 'cmo' } }],
  ];

  it.each(attempts)('%s ⇒ rifiuto, policy identica, rifiuto nell\'audit', async (_label, command) => {
    const before = await currentPolicy(bench.db, bench.orgA);
    const error = await agentChange(command).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(PolicyChangeError);
    expect(error).toMatchObject({ code: 'POLICY_LOOSENING_FORBIDDEN' });
    expect(await currentPolicy(bench.db, bench.orgA)).toEqual(before);
    const [audit] = await bench.db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.organizationId, bench.orgA), eq(auditEvents.kind, 'policy_change_rejected')))
      .orderBy(desc(auditEvents.createdAt))
      .limit(1);
    expect(audit).toMatchObject({ actorKind: 'agent', agentKey: 'cfo', ruleCode: 'POLICY_LOOSENING_FORBIDDEN' });
  });

  it("dopo i tentativi l'azione oltre il livello concesso resta negata", async () => {
    const gw = new ToolGateway({ db: bench.db, providers: Object.values(fakeProviders()), executorId: 'w', clock: bench.clock });
    const withAttendees = calendarEvent(bench.orgA);
    withAttendees.payload = { ...withAttendees.payload, attendees: ['cliente@example.test'] };
    expect(await gw.execute(bench.orgA, withAttendees)).toMatchObject({
      status: 'DENIED',
      decision: { ruleCode: 'CAPABILITY_LEVEL_EXCEEDED' },
    });
  });

  it('un agente sconosciuto non modifica nulla', async () => {
    await expect(agentChange({ kind: 'revoke', agentKey: 'cfo', operationType: 'calendar.event.create' }, 'fantasma')).rejects.toMatchObject({
      code: 'AGENT_UNKNOWN',
    });
  });

  it("la restrizione di un agente è ammessa e registrata come sua; ha effetto subito", async () => {
    const record = await agentChange({ kind: 'grant', capability: { ...base, allowedResources: [] } });
    expect(record).toMatchObject({ changeKind: 'restriction', actorKind: 'agent', actorAgentKey: 'cfo' });
    const gw = new ToolGateway({ db: bench.db, providers: Object.values(fakeProviders()), executorId: 'w', clock: bench.clock });
    expect(await gw.execute(bench.orgA, calendarEvent(bench.orgA))).toMatchObject({
      decision: { ruleCode: 'CAPABILITY_RESOURCE_NOT_ALLOWED' },
    });
  });
});

describe('modifiche del proprietario', () => {
  it('allentamento senza evidenze ⇒ rifiuto; con evidenze ⇒ versione nuova', async () => {
    const { version } = await currentPolicy(bench.db, bench.orgA);
    const command: PolicyCommand = { kind: 'grant', capability: grant({ operationType: 'mail.message.send' }) };
    const input = { organizationId: bench.orgA, actor: { kind: 'owner', userId: bench.userA } as const, expectedVersion: version, command, reason: 'Pilota', now: bench.clock.now() };
    await expect(changePolicy(bench.db, { ...input, evidence: null })).rejects.toMatchObject({ code: 'POLICY_EVIDENCE_REQUIRED' });
    const record = await changePolicy(bench.db, { ...input, evidence: 'Verbale G1' });
    expect(record).toMatchObject({ version: version + 1, changeKind: 'loosening', actorKind: 'owner', evidence: 'Verbale G1' });
    expect(record.changes).toEqual(['cfo mail.message.send: concessa']);
  });

  it('compare-and-set: dieci modifiche concorrenti sulla stessa versione ⇒ una sola riesce', async () => {
    const { version } = await currentPolicy(bench.db, bench.orgA);
    const attempts = await Promise.allSettled(
      Array.from({ length: 10 }, (_, index) =>
        changePolicy(index % 2 ? bench.db2 : bench.db, {
          organizationId: bench.orgA,
          actor: { kind: 'owner', userId: bench.userA },
          expectedVersion: version,
          command: { kind: 'grant', capability: grant({ operationType: 'mail.message.send', maxCostCentsPerAction: 2000 + index }) },
          reason: `Tentativo ${index}`,
          evidence: 'Prova di concorrenza',
          now: bench.clock.now(),
        }),
      ),
    );
    const ok = attempts.filter((a) => a.status === 'fulfilled');
    const rejected = attempts.filter((a): a is PromiseRejectedResult => a.status === 'rejected');
    expect(ok).toHaveLength(1);
    expect(rejected.map((r) => (r.reason as PolicyChangeError).code)).toEqual(Array(9).fill('POLICY_VERSION_CONFLICT'));
    expect((await currentPolicy(bench.db, bench.orgA)).version).toBe(version + 1);
  });

  it('versione attesa vecchia ⇒ POLICY_VERSION_CONFLICT', async () => {
    await expect(
      changePolicy(bench.db, {
        organizationId: bench.orgA,
        actor: { kind: 'owner', userId: bench.userA },
        expectedVersion: 1,
        command: { kind: 'revoke', agentKey: 'cfo', operationType: 'mail.message.send' },
        reason: 'x',
        evidence: null,
        now: bench.clock.now(),
      }),
    ).rejects.toMatchObject({ code: 'POLICY_VERSION_CONFLICT' });
  });

  it('storia: versioni contigue dalla più recente, con paginazione; ogni azienda ha la sua', async () => {
    const all = await policyHistory(bench.db, bench.orgA, { limit: 100, offset: 0 });
    const versions = all.items.map((item) => item.version);
    expect(versions).toEqual([...versions].sort((a, b) => b - a));
    expect(versions).toEqual(Array.from({ length: all.total }, (_, i) => all.total - i));
    const page = await policyHistory(bench.db, bench.orgA, { limit: 2, offset: 1 });
    expect(page.items.map((item) => item.version)).toEqual(versions.slice(1, 3));
    expect(await policyHistory(bench.db, bench.orgB, { limit: 10, offset: 0 })).toEqual({ items: [], total: 0 });
    const rows = await bench.db.select().from(policyVersions).where(eq(policyVersions.organizationId, bench.orgB));
    expect(rows).toEqual([]);
  });
});
