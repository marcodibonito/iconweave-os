import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Stesso file CSV o Excel ricaricato con un profilo nuovo (migrazione 0055), su PostgreSQL reale: lo stesso file entra
// di nuovo solo con un profilo che nessun caricamento precedente del file ha usato; con lo stesso profilo resta un
// doppione (anche in corsa); il CAMT.053 come prima; lo stesso file mai su due conti. File e conti inventati.

let testDb: TestDatabase;
let sql: postgres.Sql;

interface Org {
  org: string;
  user: string;
}
let A: Org;
let B: Org;
let account: string;
let account2: string;
let accountB: string;

const sha = () => createHash('sha256').update(randomBytes(16)).digest('hex');

async function newOrg(name: string): Promise<Org> {
  const [{ id: org }] = await sql`insert into organizations (name) values (${name}) returning id`;
  const [{ id: user }] = await sql`
    insert into users (organization_id, email, full_name) values (${org}, ${`${randomBytes(4).toString('hex')}@example.test`}, 'Prova')
    returning id`;
  return { org, user };
}

async function newAccount(o: Org, iban: string): Promise<string> {
  const [row] = await sql`
    insert into bank_accounts (organization_id, name, iban, created_by) values (${o.org}, 'Conto', ${iban}, ${o.user}) returning id`;
  return row.id;
}

const csvConfig = (): Record<string, unknown> => ({
  format: 'csv',
  delimiter: ';',
  encoding: 'utf-8',
  headerRow: 1,
  skipTop: 0,
  skipBottom: 0,
  dateFormat: 'dd/mm/yyyy',
  decimalSeparator: ',',
  thousandsSeparator: '.',
  columns: {
    bookingDate: { kind: 'header', header: 'Data' },
    valueDate: null,
    amount: { mode: 'single', amount: { kind: 'header', header: 'Importo' } },
    description: null,
    counterparty: null,
    reference: null,
  },
});

/** Versione nuova del profilo CSV del conto (la prossima in fila). */
async function nextProfile(o: Org, acc: string): Promise<string> {
  const [{ next }] = await sql`
    select coalesce(max(version), 0) + 1 as next from bank_import_profiles
    where organization_id = ${o.org} and account_id = ${acc} and format = 'csv'`;
  const [row] = await sql`
    insert into bank_import_profiles (organization_id, account_id, format, version, config, created_by)
    values (${o.org}, ${acc}, 'csv', ${next}, ${sql.json(csvConfig() as postgres.JSONValue)}, ${o.user}) returning id`;
  return row.id;
}

/** Caricamento CSV di un file (senza movimenti): conto, impronta e profilo indicati. */
function csvImport(o: Org, acc: string, fileSha: string, profileId: string) {
  return sql`
    insert into bank_statement_imports (
      organization_id, account_id, file_name, file_sha256, statement_index, statement_count, period_from, period_to,
      entries_read, entries_new, entries_existing, pending_skipped, uploaded_by, format, profile_id)
    values (${o.org}, ${acc}, 'movimenti.csv', ${fileSha}, 0, 1, '2026-10-01', '2026-10-31', 0, 0, 0, 0, ${o.user}, 'csv', ${profileId})
    returning id`;
}

/** Caricamento CAMT.053 (senza profilo) di un file. */
function camtImport(o: Org, acc: string, fileSha: string, index = 0, count = 1) {
  return sql`
    insert into bank_statement_imports (
      organization_id, account_id, file_name, file_sha256, statement_index, statement_count, camt_version,
      period_from, period_to, opening_balance, closing_balance, entries_read, entries_new, entries_existing,
      pending_skipped, uploaded_by)
    values (${o.org}, ${acc}, 'estratto.xml', ${fileSha}, ${index}, ${count}, '001.02', '2026-10-01', '2026-10-31',
            '0.00', '0.00', 0, 0, 0, 0, ${o.user})
    returning id`;
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 4, onnotice: () => undefined });
  A = await newOrg('Azienda A');
  B = await newOrg('Azienda B');
  account = await newAccount(A, 'IT60X0542811101000000123456');
  account2 = await newAccount(A, 'DE89370400440532013000');
  accountB = await newAccount(B, 'NL91ABNA0417164300');
});

afterAll(async () => {
  await sql?.end();
  await testDb?.drop();
});

describe('migrazione 0055', () => {
  it('applicata (le successive possono seguirla), nessuna tabella nuova (72)', async () => {
    const [{ n }] = await sql`select count(*)::int as n from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`;
    expect(n).toBeGreaterThanOrEqual(72);
    const journal = JSON.parse(readFileSync(fileURLToPath(new URL('../drizzle/meta/_journal.json', import.meta.url)), 'utf8')) as {
      entries: Array<{ when: number; tag: string }>;
    };
    const entry = journal.entries.find((item) => item.tag === '0055_ricarica_profilo');
    expect(entry).toBeDefined();
    const [{ applied }] = await sql`select count(*)::int as applied from drizzle.__drizzle_migrations where created_at = ${String(entry?.when)}`;
    expect(applied).toBe(1);
  });

  it('l’unicità della 0049 è diventata due indici parziali, più l’esclusione sul conto', async () => {
    const constraints = await sql`
      select conname, contype from pg_constraint
      where conrelid = 'bank_statement_imports'::regclass and conname in ('bank_statement_imports_file_uq', 'bank_statement_imports_file_profile_uq', 'bank_statement_imports_file_account_ex')
      order by conname`;
    expect(constraints.map((row) => [row.conname, row.contype])).toEqual([['bank_statement_imports_file_account_ex', 'x']]);
    const indexes = await sql`
      select indexname, indexdef from pg_indexes
      where tablename = 'bank_statement_imports' and indexname in ('bank_statement_imports_file_uq', 'bank_statement_imports_file_profile_uq')
      order by indexname`;
    expect(indexes).toHaveLength(2);
    expect(indexes[0]?.indexdef).toMatch(/UNIQUE INDEX .*\(organization_id, file_sha256, statement_index, profile_id\) WHERE \(profile_id IS NOT NULL\)/);
    expect(indexes[1]?.indexdef).toMatch(/UNIQUE INDEX .*\(organization_id, file_sha256, statement_index\) WHERE \(profile_id IS NULL\)/);
  });
});

describe('stesso file CSV o Excel con un profilo nuovo', () => {
  it('stesso file e stesso profilo ⇒ doppione; profilo nuovo ⇒ entra; di nuovo con il profilo nuovo ⇒ doppione', async () => {
    const fileSha = sha();
    const first = await nextProfile(A, account);
    await csvImport(A, account, fileSha, first);
    await expect(csvImport(A, account, fileSha, first)).rejects.toMatchObject({
      code: '23505',
      constraint_name: 'bank_statement_imports_file_profile_uq',
    });
    const second = await nextProfile(A, account);
    await expect(csvImport(A, account, fileSha, second)).resolves.toHaveLength(1);
    await expect(csvImport(A, account, fileSha, second)).rejects.toMatchObject({
      code: '23505',
      constraint_name: 'bank_statement_imports_file_profile_uq',
    });
    const [{ n }] = await sql`select count(*)::int as n from bank_statement_imports where organization_id = ${A.org} and file_sha256 = ${fileSha}`;
    expect(n).toBe(2);
  });

  it('un profilo superato non torna: resta solo l’ultima versione (0050)', async () => {
    const fileSha = sha();
    const old = await nextProfile(A, account);
    await nextProfile(A, account);
    await expect(csvImport(A, account, fileSha, old)).rejects.toThrow(/bank_statement_imports_profile_stale/);
  });

  it('due caricamenti in corsa dello stesso file con lo stesso profilo ⇒ ne entra uno solo', async () => {
    const fileSha = sha();
    const profile = await nextProfile(A, account);
    const results = await Promise.allSettled([csvImport(A, account, fileSha, profile), csvImport(A, account, fileSha, profile)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(rejected?.reason).toMatchObject({ code: '23505', constraint_name: 'bank_statement_imports_file_profile_uq' });
  });

  it('lo stesso file non entra su un altro conto, nemmeno con il profilo di quel conto', async () => {
    const fileSha = sha();
    await csvImport(A, account, fileSha, await nextProfile(A, account));
    await expect(csvImport(A, account2, fileSha, await nextProfile(A, account2))).rejects.toMatchObject({
      code: '23P01',
      constraint_name: 'bank_statement_imports_file_account_ex',
    });
  });

  it('un’altra azienda con lo stesso file non è toccata', async () => {
    const fileSha = sha();
    await csvImport(A, account, fileSha, await nextProfile(A, account));
    await expect(csvImport(B, accountB, fileSha, await nextProfile(B, accountB))).resolves.toHaveLength(1);
  });
});

describe('CAMT.053 come prima', () => {
  it('lo stesso file mai due volte; il secondo estratto dello stesso file su un altro conto sì', async () => {
    const fileSha = sha();
    await camtImport(A, account, fileSha, 0, 2);
    await expect(camtImport(A, account, fileSha, 0, 2)).rejects.toMatchObject({ code: '23505', constraint_name: 'bank_statement_imports_file_uq' });
    await expect(camtImport(A, account2, fileSha, 1, 2)).resolves.toHaveLength(1);
    // lo stesso estratto del file su un altro conto: lo fermano l'unicità e l'esclusione (una delle due)
    await expect(camtImport(A, account2, fileSha, 0, 2)).rejects.toThrow(/bank_statement_imports_file_(uq|account_ex)/);
  });

  it('due caricamenti in corsa dello stesso CAMT.053 ⇒ ne entra uno solo', async () => {
    const fileSha = sha();
    const results = await Promise.allSettled([camtImport(A, account, fileSha), camtImport(A, account, fileSha)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });
});
