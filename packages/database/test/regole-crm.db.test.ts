import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, migrationsFolder, type TestDatabase } from '../src/testing.js';

// Regole di anagrafiche e CRM portate nel database (migrazione 0003), su PostgreSQL reale.

let testDb: TestDatabase;
let sql: postgres.Sql;
let org: string;
let otherOrg: string;

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  [{ id: org }] = await sql`insert into organizations (name) values ('Prova') returning id`;
  [{ id: otherOrg }] = await sql`insert into organizations (name) values ('Altra') returning id`;
});

afterAll(async () => {
  await sql?.end();
  await testDb?.drop();
});

async function newClient(): Promise<string> {
  const [row] = await sql`insert into clients (organization_id, kind, name) values (${org}, 'company', 'C') returning id`;
  return row?.id as string;
}

const contact = (client: string, primary: boolean) => sql`
  insert into client_contacts (organization_id, client_id, full_name, is_primary)
  values (${org}, ${client}, 'Referente', ${primary}) returning id`;

describe('referente principale', () => {
  it('un solo principale per cliente', async () => {
    const client = await newClient();
    await contact(client, true);
    await expect(contact(client, true)).rejects.toMatchObject({
      code: '23505',
      constraint_name: 'client_contacts_primary_uq',
    });
  });

  it('più referenti non principali, e un principale per ciascun cliente, sono ammessi', async () => {
    const one = await newClient();
    const two = await newClient();
    await contact(one, false);
    await contact(one, false);
    await contact(one, true);
    await expect(contact(two, true)).resolves.toHaveLength(1);
  });
});

describe('stati del lead', () => {
  const lead = (fields: Record<string, unknown>) => sql`
    insert into leads ${sql({ organization_id: org, source: 'manual', received_at: new Date(), legal_basis: 'prova', ...fields })}`;

  it('convertito richiede il cliente', async () => {
    await expect(lead({ status: 'converted' })).rejects.toMatchObject({
      code: '23514',
      constraint_name: 'leads_converted_client_ck',
    });
    await expect(lead({ status: 'converted', client_id: await newClient() })).resolves.toBeDefined();
  });

  it('scartato richiede il motivo, non vuoto', async () => {
    for (const reason of [null, '', '   ']) {
      await expect(lead({ status: 'discarded', discarded_reason: reason })).rejects.toMatchObject({
        code: '23514',
        constraint_name: 'leads_discarded_reason_ck',
      });
    }
    await expect(lead({ status: 'discarded', discarded_reason: 'Fuori target' })).resolves.toBeDefined();
  });
});

describe('trattativa persa', () => {
  const opportunity = async (fields: Record<string, unknown>) =>
    sql`insert into opportunities ${sql({ organization_id: org, client_id: await newClient(), title: 'T', ...fields })}`;

  it('persa richiede il motivo, non vuoto', async () => {
    for (const reason of [null, ' ']) {
      await expect(opportunity({ stage: 'lost', lost_reason: reason })).rejects.toMatchObject({
        code: '23514',
        constraint_name: 'opportunities_lost_reason_ck',
      });
    }
    await expect(opportunity({ stage: 'lost', lost_reason: 'Prezzo' })).resolves.toBeDefined();
    await expect(opportunity({ stage: 'won' })).resolves.toBeDefined();
  });
});

describe('partita IVA del fornitore', () => {
  const supplier = (organization: string, vat: string | null) => sql`
    insert into suppliers (organization_id, kind, name, vat_number) values (${organization}, 'supplier', 'F', ${vat})`;

  it('unica dentro l\'azienda quando presente', async () => {
    await supplier(org, '12345678903');
    await expect(supplier(org, '12345678903')).rejects.toMatchObject({ code: '23505', constraint_name: 'suppliers_vat_uq' });
  });

  it('ammessa in un\'altra azienda; più fornitori senza partita IVA ammessi', async () => {
    await expect(supplier(otherOrg, '12345678903')).resolves.toBeDefined();
    await supplier(org, null);
    await expect(supplier(org, null)).resolves.toBeDefined();
  });
});

describe('migrazione 0003 su dati già presenti', () => {
  it('si applica a un database con dati validi creati dalle migrazioni precedenti', async () => {
    const journal = JSON.parse(await readFile(join(migrationsFolder, 'meta', '_journal.json'), 'utf8')) as {
      entries: Array<{ idx: number; tag: string }>;
    };
    const target = journal.entries.find((entry) => entry.tag.startsWith('0003_'));
    expect(target).toBeDefined();

    // cartella con le sole migrazioni precedenti alla 0003
    const partial = await mkdtemp(join(tmpdir(), 'iconweave-migrazioni-'));
    await mkdir(join(partial, 'meta'));
    const earlier = journal.entries.filter((entry) => entry.idx < (target?.idx ?? 0));
    await writeFile(join(partial, 'meta', '_journal.json'), JSON.stringify({ ...journal, entries: earlier }));
    for (const entry of earlier) await copyFile(join(migrationsFolder, `${entry.tag}.sql`), join(partial, `${entry.tag}.sql`));

    const admin = postgres(new URL(testDb.url).toString(), { max: 1, onnotice: () => undefined });
    const name = `iconweave_test_m${Date.now().toString(36)}`;
    await admin.unsafe(`create database ${name}`);
    const url = new URL(testDb.url);
    url.pathname = `/${name}`;
    const db = postgres(url.toString(), { max: 1, onnotice: () => undefined });
    try {
      await migrate(drizzle(db), { migrationsFolder: partial });
      const [{ id: o }] = await db`insert into organizations (name) values ('Esistente') returning id`;
      const [{ id: u }] = await db`
        insert into users (organization_id, email, full_name) values (${o}, 'e@example.test', 'E') returning id`;
      await db`
        insert into owner_sessions (organization_id, user_id, token_hash, status, verified_at, expires_at)
        values (${o}, ${u}, ${'a'.repeat(64)}, 'active', now(), now() + interval '1 hour')`;
      const [{ id: c }] = await db`insert into clients (organization_id, kind, name) values (${o}, 'person', 'C') returning id`;
      const [{ id: s }] = await db`
        insert into suppliers (organization_id, kind, name) values (${o}, 'sales_agent', 'A') returning id`;
      await db`insert into client_contacts (organization_id, client_id, full_name, is_primary) values (${o}, ${c}, 'R', true)`;
      const [{ id: l }] = await db`
        insert into leads (organization_id, source, received_at, legal_basis, status, client_id)
        values (${o}, 'manual', now(), 'x', 'converted', ${c}) returning id`;
      const [{ id: op }] = await db`
        insert into opportunities (organization_id, client_id, lead_id, sales_agent_id, title)
        values (${o}, ${c}, ${l}, ${s}, 'T') returning id`;
      await db`insert into proposals (organization_id, opportunity_id, version, amount) values (${o}, ${op}, 1, 10)`;

      await migrate(drizzle(db), { migrationsFolder });
      const [{ n }] = await db`select count(*)::int as n from client_contacts where is_primary`;
      expect(n).toBe(1);
      const [fk] = await db`select 1 from pg_constraint where conname = 'opportunities_client_id_fkey' and array_length(conkey, 1) = 2`;
      expect(fk).toBeDefined();
    } finally {
      await db.end();
      await admin.unsafe(`drop database if exists ${name} with (force)`);
      await admin.end();
      await rm(partial, { recursive: true, force: true });
    }
  });
});
