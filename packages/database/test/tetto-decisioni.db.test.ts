import { createHash, randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase } from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Tetto giornaliero delle richieste di consenso presentate (migrazione 0042), su PostgreSQL reale: si presenta una
// volta sola e solo da PENDING, non si torna in coda, una decisione solo su una richiesta presentata, «guardata prima»
// non nasce con la richiesta, il tetto del giorno di Roma (dalla policy, 5 se non indicato) non si supera nemmeno in
// corsa, eventi d'audit della presentazione.

let testDb: TestDatabase;
let sql: postgres.Sql;
let closeDb: () => Promise<void>;
const A = { org: '', user: '', agent: '' };

const hex = () => createHash('sha256').update(randomBytes(16)).digest('hex');
// 21/11/2026 alle 10:00 a Roma (09:00 UTC): il giorno di Roma va dalle 23:00 UTC del 20 alle 23:00 UTC del 21.
const T0 = new Date('2026-11-21T09:00:00.000Z');
const at = (hours: number) => new Date(T0.getTime() + hours * 3_600_000);

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 4, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 1 });
  closeDb = connection.close;
  const seeded = await seedOwner(connection.db, { organizationName: 'Azienda A', email: 'a@example.test', fullName: 'A' });
  A.org = seeded.organizationId;
  A.user = seeded.userId;
  const rows = await sql`select id from agents where organization_id = ${A.org} and key = 'cmo'`;
  A.agent = rows[0]?.id as string;
});

afterAll(async () => {
  await sql?.end();
  await closeDb?.();
  await testDb?.drop();
});

/** Azienda nuova per ogni prova che conta il tetto: i conteggi non si mescolano. */
async function freshOrg(): Promise<{ org: string; user: string; agent: string }> {
  const connection = createDatabase(testDb.url, { max: 1 });
  try {
    const seeded = await seedOwner(connection.db, {
      organizationName: `Azienda ${randomBytes(3).toString('hex')}`,
      email: `${randomBytes(4).toString('hex')}@example.test`,
      fullName: 'X',
    });
    const [agent] = await sql`select id from agents where organization_id = ${seeded.organizationId} and key = 'cmo'`;
    return { org: seeded.organizationId, user: seeded.userId, agent: agent?.id as string };
  } finally {
    await connection.close();
  }
}

const row = (org: { org: string; agent: string }, fields: Record<string, unknown> = {}) => ({
  organization_id: org.org,
  logical_action_id: `email-${randomBytes(4).toString('hex')}`,
  idempotency_key: hex(),
  operation_type: 'mail.message.send',
  provider: 'gmail',
  agent_id: org.agent,
  payload: sql.json({ mailbox: 'info@example.test', to: ['cliente@example.test'], subject: 'Offerta', body: 'Testo' }),
  payload_hash: hex(),
  risk_level: 'L2',
  policy_version: 1,
  max_cost_cents: 0,
  requested_at: T0,
  ...fields,
});

async function insert(org: { org: string; agent: string } = A, fields: Record<string, unknown> = {}) {
  const [created] = await sql`insert into approvals ${sql(row(org, fields))} returning *`;
  return created as postgres.Row & { id: string; version: number };
}

const queued = (org: { org: string; agent: string } = A, fields: Record<string, unknown> = {}) => insert(org, fields);
const presentedCap = (org: { org: string; agent: string }, presentedAt: Date = T0, fields: Record<string, unknown> = {}) =>
  insert(org, { presented_at: presentedAt, presentation: 'cap', ...fields });

const update = (id: string, fields: Record<string, unknown>) => sql`update approvals set ${sql(fields)} where id = ${id}`;
const present = (id: string, version: number, presentation: string, presentedAt: Date = at(1)) =>
  update(id, { presented_at: presentedAt, presentation, version });
const approve = (id: string, version: number, user = A.user) =>
  update(id, { status: 'APPROVED', version: version + 1, decided_by: user, decided_at: at(2), expires_at: at(50) });

async function setCap(org: { org: string; user: string }, cap: unknown) {
  const [last] = await sql`select coalesce(max(version), 0)::int as v from policy_versions where organization_id = ${org.org}`;
  await sql`insert into policy_versions ${sql({
    organization_id: org.org,
    version: (last?.v as number) + 1,
    document: sql.json({ capabilities: [], limits: { dailyDecisionCap: cap } } as never),
    change_kind: 'restriction',
    actor_kind: 'owner',
    actor_user_id: org.user,
    reason: 'Prova',
  })}`;
}

describe('presentazione di una richiesta', () => {
  it('nasce in coda (senza presentazione) o presentata, mai «guardata prima»', async () => {
    const q = await queued();
    expect(q).toMatchObject({ status: 'PENDING', presented_at: null, presentation: null });
    const u = await insert(A, { presented_at: T0, presentation: 'urgent' });
    expect(u.presentation).toBe('urgent');
    await expect(insert(A, { presented_at: T0, presentation: 'owner_early' })).rejects.toThrow(/approvals_insert_guard/);
  });

  it('istante e modo vanno insieme, il modo è tra quelli ammessi, non prima della richiesta', async () => {
    await expect(insert(A, { presented_at: T0 })).rejects.toThrow(/approvals_presented_pair_ck/);
    await expect(insert(A, { presentation: 'urgent' })).rejects.toThrow(/approvals_presented_pair_ck/);
    await expect(insert(A, { presented_at: T0, presentation: 'subito' })).rejects.toThrow(/approvals_presentation_ck/);
    await expect(insert(A, { presented_at: at(-1), presentation: 'urgent' })).rejects.toThrow(/approvals_presented_after_request_ck/);
  });

  it('dalla coda si presenta una volta sola, senza cambiare la versione, e non si torna in coda', async () => {
    const q = await queued();
    await expect(update(q.id, { presented_at: at(1), presentation: 'owner_early', version: 2 })).rejects.toThrow(/non cambia la versione/);
    await present(q.id, q.version, 'owner_early');
    const [after] = await sql`select presentation, version, status from approvals where id = ${q.id}`;
    expect(after).toMatchObject({ presentation: 'owner_early', version: 1, status: 'PENDING' });
    await expect(update(q.id, { presented_at: null, presentation: null, version: 2 })).rejects.toThrow(/non torna in coda/);
    await expect(update(q.id, { presented_at: at(3), presentation: 'owner_early', version: 2 })).rejects.toThrow(/non cambia/);
    await expect(update(q.id, { presentation: 'urgent', version: 2 })).rejects.toThrow(/non cambia/);
  });

  it('presentare e decidere insieme non si può; una richiesta già decisa non si presenta di nuovo', async () => {
    const q = await queued();
    await expect(
      update(q.id, { presented_at: at(1), presentation: 'owner_early', status: 'APPROVED', version: 2, decided_by: A.user, decided_at: at(2), expires_at: at(50) }),
    ).rejects.toThrow(/senza deciderla insieme/);
  });
});

describe('decisione solo su una richiesta presentata', () => {
  it('approvare o rifiutare una richiesta in coda è rifiutato dal database', async () => {
    const q = await queued();
    await expect(approve(q.id, q.version)).rejects.toThrow(/in coda non si decide/);
    await expect(
      update(q.id, { status: 'REJECTED', version: q.version + 1, decided_by: A.user, decided_at: at(2), decision_reason: 'No' }),
    ).rejects.toThrow(/in coda non si decide/);
  });

  it('anche senza il trigger regge il vincolo: nessuno stato oltre PENDING senza presentazione', async () => {
    const q = await queued();
    await sql`alter table approvals disable trigger approvals_transition`;
    try {
      await expect(approve(q.id, q.version)).rejects.toThrow(/approvals_decided_presented_ck/);
    } finally {
      await sql`alter table approvals enable trigger approvals_transition`;
    }
  });

  it('dopo la presentazione si decide come sempre', async () => {
    const q = await queued();
    await present(q.id, q.version, 'owner_early');
    await approve(q.id, q.version);
    const [after] = await sql`select status, version from approvals where id = ${q.id}`;
    expect(after).toMatchObject({ status: 'APPROVED', version: 2 });
  });
});

describe('tetto del giorno nel database', () => {
  it('senza tetto nella policy vale 5: la sesta presentazione entro il tetto dello stesso giorno di Roma è rifiutata', async () => {
    const org = await freshOrg();
    for (let i = 0; i < 5; i++) await presentedCap(org, at(i * 0.1));
    await expect(presentedCap(org, at(1))).rejects.toThrow(/approvals_daily_cap/);
    // urgenti e «guardate prima» non contano
    await insert(org, { presented_at: at(1), presentation: 'urgent' });
    const q = await queued(org);
    await present(q.id, q.version, 'owner_early');
    // dalla coda entro il tetto: anche l'aggiornamento è controllato
    const q2 = await queued(org);
    await expect(present(q2.id, q2.version, 'cap')).rejects.toThrow(/approvals_daily_cap/);
    // il giorno dopo a Roma (dalle 23:00 UTC) c'è di nuovo posto
    await present(q2.id, q2.version, 'cap', new Date('2026-11-21T23:00:00.000Z'));
    await expect(presentedCap(org, new Date('2026-11-21T22:59:59.000Z'))).rejects.toThrow(/approvals_daily_cap/);
  });

  it('il tetto viene dalla versione più recente della policy; un valore fuori da 1–50 non si salva', async () => {
    const org = await freshOrg();
    const [initial] = await sql`select approvals_daily_decision_cap(${org.org}) as cap`;
    expect(initial?.cap).toBe(5);
    await setCap(org, 2);
    await presentedCap(org, at(0));
    await presentedCap(org, at(0.1));
    await expect(presentedCap(org, at(0.2))).rejects.toThrow(/tetto di 2/);
    for (const bad of [0, 51, 2.5, '3', null]) {
      await expect(setCap(org, bad)).rejects.toThrow(/policy_versions_daily_decision_cap_ck/);
    }
    await setCap(org, 3);
    await presentedCap(org, at(0.3));
    await expect(presentedCap(org, at(0.4))).rejects.toThrow(/tetto di 3/);
  });

  it('due presentazioni in corsa con il tetto a 1: ne passa una sola', async () => {
    const org = await freshOrg();
    await setCap(org, 1);
    const results = await Promise.allSettled([
      sql.begin(async (tx) => {
        await tx`insert into approvals ${tx(row(org, { presented_at: T0, presentation: 'cap' }))}`;
        await tx`select pg_sleep(0.2)`;
      }),
      sql.begin(async (tx) => {
        await tx`select pg_sleep(0.05)`;
        await tx`insert into approvals ${tx(row(org, { presented_at: T0, presentation: 'cap' }))}`;
      }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const [n] = await sql`select count(*)::int as n from approvals where organization_id = ${org.org} and presentation = 'cap'`;
    expect(n?.n).toBe(1);
  });
});

describe('audit della presentazione', () => {
  const audit = (approvalId: string, actor: 'owner' | 'system', presentation: string) =>
    sql`insert into audit_events ${sql({
      organization_id: A.org,
      kind: 'approval_presented',
      actor_kind: actor,
      actor_user_id: actor === 'owner' ? A.user : null,
      approval_id: approvalId,
      reason: 'Presentata',
      details: sql.json({ presentation } as never),
    })}`;

  it('«guardata prima» è del proprietario, dalla coda è del sistema; serve il consenso collegato', async () => {
    const q = await queued();
    await audit(q.id, 'owner', 'owner_early');
    await audit(q.id, 'system', 'cap');
    await expect(audit(q.id, 'system', 'owner_early')).rejects.toThrow(/audit_events_approval_presented_ck/);
    await expect(audit(q.id, 'owner', 'cap')).rejects.toThrow(/audit_events_approval_presented_ck/);
    await expect(audit(q.id, 'system', 'altro')).rejects.toThrow(/audit_events_approval_presented_ck/);
    await expect(
      sql`insert into audit_events ${sql({ organization_id: A.org, kind: 'approval_presented', actor_kind: 'system', reason: 'x', details: sql.json({ presentation: 'cap' } as never) })}`,
    ).rejects.toThrow(/audit_events_approval_ck/);
  });
});
