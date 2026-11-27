import { createHash, randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, type Database, readLogicalActionDetail, readLogicalActionRecords } from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Azioni logiche (puntata 61): al più una riga del registro e un consenso per azione logica (vincoli del database), e
// la lettura aggregata `readLogicalActionRecords` come unione di registro, consensi e audit di una sola azienda.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;
const A = { org: '', user: '', agent: '' };
const B = { org: '', user: '', agent: '' };

const hex = () => createHash('sha256').update(randomBytes(16)).digest('hex');
const lid = (prefix: string) => `${prefix}:${randomBytes(4).toString('hex')}`;

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 2 });
  db = connection.db;
  closeDb = connection.close;
  for (const [target, name] of [[A, 'A'], [B, 'B']] as const) {
    const seeded = await seedOwner(connection.db, { organizationName: `Azienda ${name}`, email: `${name}@example.test`, fullName: name });
    target.org = seeded.organizationId;
    target.user = seeded.userId;
    const [agent] = await sql`select id from agents where organization_id = ${target.org} and key = 'cfo'`;
    target.agent = agent?.id as string;
  }
});

afterAll(async () => {
  await sql?.end();
  await closeDb?.();
  await testDb?.drop();
});

const ledgerRow = (org: typeof A, logicalActionId: string) => ({
  organization_id: org.org,
  logical_action_id: logicalActionId,
  idempotency_key: hex(),
  operation_type: 'calendar.event.create',
  provider: 'google-calendar',
  agent_id: org.agent,
  payload: sql.json({ calendarId: 'calendar:scadenze' }),
  payload_hash: hex(),
  risk_level: 'L1',
  policy_version: 1,
});

const decision = (org: typeof A, logicalActionId: string, outcome: 'ALLOW' | 'DENY', fields: Record<string, unknown> = {}) =>
  sql`insert into audit_events ${sql({
    organization_id: org.org,
    kind: 'governor_decision',
    actor_kind: 'agent',
    agent_key: 'cfo',
    operation_type: 'calendar.event.create',
    risk_level: 'L1',
    outcome,
    rule_code: outcome === 'DENY' ? 'CAPABILITY_MISSING' : 'ALLOWED',
    payload_hash: hex(),
    policy_version: 1,
    logical_action_id: logicalActionId,
    reason: 'prova',
    details: sql.json({ effect: 'effect', resource: 'calendar:scadenze' }),
    ...fields,
  })}`;

describe('al più una riga del registro e un consenso per azione logica', () => {
  it('i vincoli unici stanno nel catalogo su (organization_id, logical_action_id)', async () => {
    const rows = await sql<{ conname: string; def: string }[]>`
      select conname, pg_get_constraintdef(oid) as def from pg_constraint
       where conname in ('external_action_ledger_logical_action_uq', 'approvals_logical_action_uq') order by conname`;
    expect(rows.map((row) => [row.conname, row.def])).toEqual([
      ['approvals_logical_action_uq', 'UNIQUE (organization_id, logical_action_id)'],
      ['external_action_ledger_logical_action_uq', 'UNIQUE (organization_id, logical_action_id)'],
    ]);
  });

  it('una seconda riga per la stessa azione logica è rifiutata; in un\'altra azienda è un\'altra azione', async () => {
    const id = lid('calendar:create');
    await sql`insert into external_action_ledger ${sql(ledgerRow(A, id))}`;
    await expect(sql`insert into external_action_ledger ${sql(ledgerRow(A, id))}`).rejects.toThrow(/external_action_ledger_logical_action_uq/);
    await sql`insert into external_action_ledger ${sql(ledgerRow(B, id))}`;
    const [count] = await sql<{ n: number }[]>`select count(*)::int as n from external_action_ledger where logical_action_id = ${id}`;
    expect(count?.n).toBe(2);
  });
});

describe('lettura aggregata', () => {
  it('unione di registro e audit, ultima decisione, una sola azienda, solo forme ammesse', async () => {
    const denied = lid('calendar:create');
    await decision(A, denied, 'ALLOW');
    await decision(A, denied, 'DENY');
    const reserved = lid('calendar:create');
    await sql`insert into external_action_ledger ${sql(ledgerRow(A, reserved))}`;
    const otherOrg = lid('calendar:create');
    await decision(B, otherOrg, 'DENY');
    await decision(A, 'forma non ammessa', 'DENY');

    const records = await readLogicalActionRecords(db, A.org);
    const byId = new Map(records.map((record) => [record.logicalActionId, record]));
    expect(byId.get(denied)).toMatchObject({
      ledger: null,
      approval: null,
      agentKey: 'cfo',
      resource: 'calendar:scadenze',
      decisionEffect: 'effect',
      lastDecision: { outcome: 'DENY', ruleCode: 'CAPABILITY_MISSING' },
    });
    expect(byId.get(reserved)).toMatchObject({
      ledger: { status: 'PENDING', manual: false },
      agentKey: 'cfo',
      operationType: 'calendar.event.create',
      lastDecision: null,
    });
    expect(byId.get(reserved)?.startedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(byId.has(otherOrg)).toBe(false);
    expect(byId.has('forma non ammessa')).toBe(false);
    expect(new Set(records.map((record) => record.logicalActionId)).size).toBe(records.length);
  });

  it('scheda: storia in ordine, righe intere, null per un\'altra azienda o una forma non ammessa', async () => {
    const id = lid('calendar:create');
    await decision(A, id, 'ALLOW');
    await sql`insert into external_action_ledger ${sql(ledgerRow(A, id))}`;
    const found = await readLogicalActionDetail(db, { organizationId: A.org, logicalActionId: id });
    expect(found?.events.map((event) => event.kind)).toEqual(['governor_decision']);
    expect(found?.ledger?.agentKey).toBe('cfo');
    expect(found?.approval).toBeNull();
    expect(found?.subject).toBeNull();
    expect(await readLogicalActionDetail(db, { organizationId: B.org, logicalActionId: id })).toBeNull();
    expect(await readLogicalActionDetail(db, { organizationId: A.org, logicalActionId: 'a b' })).toBeNull();
  });
});
