import { createHash, randomBytes } from 'node:crypto';
import { AUDIT_KINDS } from '@iconweave/contracts';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase } from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Vincoli del governo delle azioni (migrazione 0005), su PostgreSQL reale: sola aggiunta per policy e audit,
// transizioni del ledger, L3 mai nel ledger, L2 solo con consenso, isolamento tra aziende.

let testDb: TestDatabase;
let sql: postgres.Sql;
let closeDb: () => Promise<void>;
const A = { org: '', user: '', agent: '' };
const B = { org: '', user: '', agent: '' };

const hex = () => createHash('sha256').update(randomBytes(16)).digest('hex');

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 1 });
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

const ledgerRow = (fields: Record<string, unknown> = {}) => ({
  organization_id: A.org,
  logical_action_id: `azione-${randomBytes(4).toString('hex')}`,
  idempotency_key: hex(),
  operation_type: 'calendar.event.create',
  provider: 'google-calendar',
  agent_id: A.agent,
  payload: sql.json({ calendarId: 'c' }),
  payload_hash: hex(),
  risk_level: 'L1',
  policy_version: 1,
  ...fields,
});

async function reserve(fields: Record<string, unknown> = {}): Promise<string> {
  const [row] = await sql`insert into external_action_ledger ${sql(ledgerRow(fields))} returning id`;
  return row?.id as string;
}

const setStatus = (id: string, fields: Record<string, unknown>) =>
  sql`update external_action_ledger set ${sql(fields)} where id = ${id}`;

const executing = { status: 'EXECUTING', lease_owner: 'w1', lease_expires_at: new Date(), attempt_count: 1 };

describe('agenti', () => {
  it('ogni azienda ha gli attori di sistema, attivi', async () => {
    const rows = await sql`select key, active from agents where organization_id = ${A.org} order by key`;
    expect(rows).toEqual([
      { key: 'ceo', active: true },
      { key: 'cfo', active: true },
      { key: 'cmo', active: true },
      { key: 'cto', active: true },
      { key: 'notifier', active: true },
      { key: 'rnd', active: true },
    ]);
  });

  it('chiave valida, unica per azienda, immutabile; un agente non si cancella', async () => {
    await expect(sql`insert into agents (organization_id, key, name) values (${A.org}, 'CFO!', 'x')`).rejects.toThrow(
      /agents_key_ck/,
    );
    await expect(sql`insert into agents (organization_id, key, name) values (${A.org}, 'cfo', 'x')`).rejects.toThrow(
      /agents_organization_id_key_uq/,
    );
    await expect(sql`update agents set key = 'altro' where id = ${A.agent}`).rejects.toThrow(/agents_key_immutable/);
    await expect(sql`delete from agents where id = ${A.agent}`).rejects.toThrow(/agents_no_delete/);
    await sql`update agents set active = false where id = ${A.agent}`;
    await sql`update agents set active = true where id = ${A.agent}`;
  });
});

describe('policy a versioni', () => {
  const version = (fields: Record<string, unknown>) => ({
    organization_id: B.org,
    document: sql.json({ capabilities: [] }),
    change_kind: 'restriction',
    actor_kind: 'owner',
    actor_user_id: B.user,
    reason: 'Motivo',
    ...fields,
  });

  it('le versioni sono contigue: la prima è 1, poi +1', async () => {
    await expect(sql`insert into policy_versions ${sql(version({ version: 2 }))}`).rejects.toThrow(/policy_versions_next/);
    await sql`insert into policy_versions ${sql(version({ version: 1 }))}`;
    await expect(sql`insert into policy_versions ${sql(version({ version: 1 }))}`).rejects.toThrow(/policy_versions_next/);
    await sql`insert into policy_versions ${sql(version({ version: 2 }))}`;
  });

  it('sola aggiunta: nessuna modifica né cancellazione', async () => {
    await expect(sql`update policy_versions set reason = 'altro' where organization_id = ${B.org}`).rejects.toThrow(
      /policy_versions_append_only/,
    );
    await expect(sql`delete from policy_versions where organization_id = ${B.org}`).rejects.toThrow(
      /policy_versions_append_only/,
    );
  });

  it("l'allentamento è solo del proprietario, con evidenze", async () => {
    await expect(
      sql`insert into policy_versions ${sql(version({ version: 3, change_kind: 'loosening' }))}`,
    ).rejects.toThrow(/policy_versions_loosening_ck/);
    await expect(
      sql`insert into policy_versions ${sql(
        version({ version: 3, change_kind: 'loosening', actor_kind: 'agent', actor_user_id: null, actor_agent_id: B.agent, evidence: 'x' }),
      )}`,
    ).rejects.toThrow(/policy_versions_loosening_ck/);
  });

  it('una capability L3 non entra nel database', async () => {
    const document = sql.json({ capabilities: [{ agentKey: 'cfo', operationType: 'sdi.invoice.issue', maxLevel: 'L3' }] });
    await expect(
      sql`insert into policy_versions ${sql(version({ version: 3, document, change_kind: 'loosening', evidence: 'x' }))}`,
    ).rejects.toThrow(/policy_versions_no_l3_ck/);
  });

  it("l'autore appartiene all'azienda", async () => {
    await expect(
      sql`insert into policy_versions ${sql(version({ version: 3, actor_user_id: A.user }))}`,
    ).rejects.toMatchObject({ code: '23503', constraint_name: 'policy_versions_actor_user_id_fkey' });
    await expect(
      sql`insert into policy_versions ${sql(
        version({ version: 3, actor_kind: 'agent', actor_user_id: null, actor_agent_id: A.agent }),
      )}`,
    ).rejects.toMatchObject({ code: '23503', constraint_name: 'policy_versions_actor_agent_id_fkey' });
  });
});

describe('ledger', () => {
  it('una prenotazione nasce PENDING, senza esito', async () => {
    await expect(reserve({ status: 'EXECUTING', lease_owner: 'w', lease_expires_at: new Date() })).rejects.toThrow(
      /external_action_ledger_insert_guard/,
    );
    await expect(reserve({ result: sql.json({ ok: true }) })).rejects.toThrow(/external_action_ledger_insert_guard/);
  });

  it('L3 non entra mai; L2 solo con un consenso collegato', async () => {
    await expect(reserve({ risk_level: 'L3' })).rejects.toThrow(/external_action_ledger_level_ck/);
    await expect(reserve({ risk_level: 'L2' })).rejects.toThrow(/external_action_ledger_l2_approval_ck/);
  });

  it('una sola riga per azione logica e per chiave di idempotenza', async () => {
    const row = ledgerRow();
    await sql`insert into external_action_ledger ${sql(row)}`;
    await expect(sql`insert into external_action_ledger ${sql({ ...row, idempotency_key: hex() })}`).rejects.toThrow(
      /external_action_ledger_logical_action_uq/,
    );
    await expect(
      sql`insert into external_action_ledger ${sql({ ...row, logical_action_id: 'altra' })}`,
    ).rejects.toThrow(/external_action_ledger_idempotency_key_uq/);
  });

  it('percorso completo: PENDING → EXECUTING → UNKNOWN → RECONCILING → COMPLETED (con prova)', async () => {
    const id = await reserve();
    await setStatus(id, executing);
    await setStatus(id, { status: 'UNKNOWN', last_error: 'timeout' });
    await setStatus(id, { status: 'RECONCILING' });
    await expect(setStatus(id, { status: 'COMPLETED', result: sql.json({}) })).rejects.toThrow(/richiede una prova/);
    await setStatus(id, { status: 'COMPLETED', result: sql.json({}), reconciliation_evidence: sql.json({ found: true }) });
    await expect(setStatus(id, { status: 'FAILED', last_error: 'x' })).rejects.toThrow(/non ammessa/);
  });

  it('transizioni non ammesse', async () => {
    const id = await reserve();
    await expect(setStatus(id, { status: 'COMPLETED', result: sql.json({}) })).rejects.toThrow(/PENDING → COMPLETED/);
    await expect(setStatus(id, { status: 'UNKNOWN' })).rejects.toThrow(/PENDING → UNKNOWN/);
    await setStatus(id, executing);
    await expect(setStatus(id, { status: 'PENDING' })).rejects.toThrow(/EXECUTING → PENDING/);
    await expect(setStatus(id, { status: 'RECONCILING' })).rejects.toThrow(/EXECUTING → RECONCILING/);
    await setStatus(id, { status: 'UNKNOWN', last_error: 'timeout' });
    // da UNKNOWN non si torna a eseguire né si chiude senza riconciliazione
    await expect(setStatus(id, { ...executing, attempt_count: 2 })).rejects.toThrow(/UNKNOWN → EXECUTING/);
    await expect(setStatus(id, { status: 'FAILED', last_error: 'x' })).rejects.toThrow(/UNKNOWN → FAILED/);
    await expect(setStatus(id, { status: 'COMPLETED', result: sql.json({}) })).rejects.toThrow(/UNKNOWN → COMPLETED/);
  });

  it('il reclamo conta un tentativo; COMPLETED, FAILED e CANCELLED sono finali', async () => {
    const id = await reserve();
    await expect(setStatus(id, { ...executing, attempt_count: 0 })).rejects.toThrow(/conta un tentativo/);
    await setStatus(id, executing);
    await setStatus(id, { status: 'FAILED', last_error: 'rifiutato dal fornitore' });
    await expect(setStatus(id, { status: 'FAILED', last_error: 'altro' })).rejects.toThrow(/non ammessa/);
    const cancelled = await reserve();
    await setStatus(cancelled, { status: 'CANCELLED' });
    await expect(setStatus(cancelled, { status: 'CANCELLED' })).rejects.toThrow(/non ammessa/);
  });

  it("l'identità dell'azione non cambia e nessuna riga si cancella", async () => {
    const id = await reserve();
    await expect(setStatus(id, { ...executing, payload_hash: hex() })).rejects.toThrow(/identità/);
    await expect(setStatus(id, { ...executing, payload: sql.json({ calendarId: 'altro' }) })).rejects.toThrow(/identità/);
    await expect(setStatus(id, { ...executing, approval_id: crypto.randomUUID() })).rejects.toThrow(/identità/);
    await expect(sql`delete from external_action_ledger where id = ${id}`).rejects.toThrow(/append_only/);
  });

  it("l'agente appartiene all'azienda", async () => {
    await expect(reserve({ agent_id: B.agent })).rejects.toMatchObject({
      code: '23503',
      constraint_name: 'external_action_ledger_agent_id_fkey',
    });
  });
});

describe('audit', () => {
  const decision = (fields: Record<string, unknown> = {}) => ({
    organization_id: A.org,
    kind: 'governor_decision',
    actor_kind: 'agent',
    agent_key: 'cfo',
    operation_type: 'mail.message.send',
    outcome: 'DENY',
    rule_code: 'CAPABILITY_MISSING',
    policy_version: 0,
    ...fields,
  });

  it('una decisione registra esito, regola, versione della policy e agente', async () => {
    await sql`insert into audit_events ${sql(decision())}`;
    await expect(sql`insert into audit_events ${sql(decision({ rule_code: null }))}`).rejects.toThrow(
      /audit_events_decision_ck/,
    );
    await expect(sql`insert into audit_events ${sql(decision({ policy_version: null }))}`).rejects.toThrow(
      /audit_events_decision_ck/,
    );
  });

  it('sola aggiunta', async () => {
    await expect(sql`update audit_events set rule_code = 'ALLOWED'`).rejects.toThrow(/audit_events_append_only/);
    await expect(sql`delete from audit_events`).rejects.toThrow(/audit_events_append_only/);
  });

  it("l'arresto e la ripresa sono del proprietario, con motivo", async () => {
    const stop = { organization_id: A.org, kind: 'emergency_stop_activated', actor_kind: 'owner', actor_user_id: A.user };
    await expect(sql`insert into audit_events ${sql(stop)}`).rejects.toThrow(/audit_events_stop_ck/);
    await expect(
      sql`insert into audit_events ${sql({ ...stop, actor_kind: 'agent', actor_user_id: null, reason: 'x' })}`,
    ).rejects.toThrow(/audit_events_stop_ck/);
    await sql`insert into audit_events ${sql({ ...stop, reason: 'Prova' })}`;
  });

  it("riferimenti dentro l'azienda", async () => {
    const otherLedger = await reserve({ organization_id: B.org, agent_id: B.agent });
    await expect(
      sql`insert into audit_events ${sql(decision({ ledger_id: otherLedger }))}`,
    ).rejects.toMatchObject({ code: '23503', constraint_name: 'audit_events_ledger_id_fkey' });
    await expect(
      sql`insert into audit_events ${sql(decision({ actor_kind: 'owner', actor_user_id: B.user }))}`,
    ).rejects.toMatchObject({ code: '23503', constraint_name: 'audit_events_actor_user_id_fkey' });
  });
});

describe('arresto di emergenza', () => {
  it("lo stato è per azienda, cambiato da un utente dell'azienda, con motivo; non si cancella", async () => {
    await expect(
      sql`insert into organization_controls (organization_id, emergency_stop_active, last_change_reason, changed_by)
          values (${A.org}, true, 'Prova', ${B.user})`,
    ).rejects.toMatchObject({ code: '23503', constraint_name: 'organization_controls_changed_by_fkey' });
    await expect(
      sql`insert into organization_controls (organization_id, emergency_stop_active, last_change_reason, changed_by)
          values (${A.org}, true, ' ', ${A.user})`,
    ).rejects.toThrow(/organization_controls_reason_ck/);
    await sql`insert into organization_controls (organization_id, emergency_stop_active, last_change_reason, changed_by)
              values (${A.org}, true, 'Prova', ${A.user})`;
    await expect(sql`delete from organization_controls`).rejects.toThrow(/organization_controls_no_delete/);
  });
});

describe("tipi d'audit", () => {
  it('AUDIT_KINDS dei contratti è lo stesso insieme del CHECK del database', async () => {
    const [row] = await sql`select pg_get_constraintdef(oid) as definition from pg_constraint
      where conname = 'audit_events_kind_ck' and conrelid = 'audit_events'::regclass`;
    const kinds = [...(row?.definition as string).matchAll(/'([a-z0-9_]+)'/g)].map((match) => match[1]);
    expect(kinds.length).toBeGreaterThan(20);
    expect([...AUDIT_KINDS].sort()).toEqual(kinds.sort());
  });
});
