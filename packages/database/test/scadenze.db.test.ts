import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Regole dello scadenzario nel database (migrazione 0004), su PostgreSQL reale.

let testDb: TestDatabase;
let sql: postgres.Sql;
let org: string;

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  [{ id: org }] = await sql`insert into organizations (name) values ('Prova') returning id`;
});

afterAll(async () => {
  await sql?.end();
  await testDb?.drop();
});

const deadline = (fields: Record<string, unknown>) => sql`
  insert into deadlines ${sql({ organization_id: org, kind: 'contract_renewal', title: 'Scadenza', due_on: '2027-01-31', ...fields })}
  returning id`;

describe('scadenze generate dai record', () => {
  it('una sola scadenza non annullata per origine, tipo e data', async () => {
    const origin = { origin_table: 'contracts', origin_id: randomUUID() };
    await deadline(origin);
    await expect(deadline(origin)).rejects.toMatchObject({ code: '23505', constraint_name: 'deadlines_origin_uq' });
  });

  it('una scadenza annullata non impedisce di rigenerarla alla stessa data', async () => {
    const origin = { origin_table: 'contracts', origin_id: randomUUID() };
    const [first] = await deadline(origin);
    await sql`update deadlines set status = 'cancelled' where id = ${first?.id as string}`;
    await expect(deadline(origin)).resolves.toHaveLength(1);
    await sql`update deadlines set status = 'cancelled' where origin_id = ${origin.origin_id} and status = 'open'`;
    await expect(deadline(origin)).resolves.toHaveLength(1);
  });

  it('una scadenza chiusa impedisce di rigenerarla alla stessa data', async () => {
    const origin = { origin_table: 'subscriptions', origin_id: randomUUID(), kind: 'subscription_renewal' };
    await deadline({ ...origin, status: 'closed', closed_at: new Date(), closure_evidence: 'Rinnovato' });
    await expect(deadline(origin)).rejects.toMatchObject({ code: '23505', constraint_name: 'deadlines_origin_uq' });
  });
});

describe('coerenza dell\'origine', () => {
  it('tabella e identificativo di origine vanno insieme', async () => {
    await expect(deadline({ origin_table: 'contracts' })).rejects.toMatchObject({
      code: '23514',
      constraint_name: 'deadlines_origin_pair_ck',
    });
    await expect(deadline({ origin_id: randomUUID() })).rejects.toMatchObject({
      code: '23514',
      constraint_name: 'deadlines_origin_pair_ck',
    });
  });

  it('una scadenza manuale non ha origine; una derivata sì', async () => {
    await expect(
      deadline({ kind: 'manual', origin_table: 'contracts', origin_id: randomUUID() }),
    ).rejects.toMatchObject({ code: '23514', constraint_name: 'deadlines_manual_origin_ck' });
    await expect(deadline({ kind: 'manual' })).resolves.toHaveLength(1);
  });
});

describe('chiusura', () => {
  it('l\'evidenza della chiusura non può essere vuota', async () => {
    await expect(
      deadline({ kind: 'manual', status: 'closed', closed_at: new Date(), closure_evidence: '  ' }),
    ).rejects.toMatchObject({ code: '23514', constraint_name: 'deadlines_closure_evidence_ck' });
  });
});
