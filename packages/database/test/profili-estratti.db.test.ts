import { createHash, randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Profili di lettura degli estratti CSV ed Excel (migrazione 0050), su PostgreSQL reale: forma essenziale della
// configurazione, versioni in fila per conto e formato, sola aggiunta, chiavi esterne composte tra aziende e conti;
// caricamenti per formato (CAMT come prima; CSV ed Excel con il profilo dello stesso conto e formato, ultima versione,
// saldi nulli o entrambi presenti), immutabili.

let testDb: TestDatabase;
let sql: postgres.Sql;

interface Org {
  org: string;
  user: string;
}
let A: Org;
let B: Org;
let accountA: string;
let accountA2: string;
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

const csvConfig = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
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
  ...overrides,
});

const xlsxConfig = (overrides: Record<string, unknown> = {}): Record<string, unknown> => {
  const { delimiter: _d, encoding: _e, ...rest } = csvConfig();
  return { ...rest, format: 'xlsx', sheet: { kind: 'index', index: 1 }, ...overrides };
};

async function insertProfile(o: Org, account: string, format: string, version: number, config: Record<string, unknown>): Promise<string> {
  const [row] = await sql`
    insert into bank_import_profiles (organization_id, account_id, format, version, config, created_by)
    values (${o.org}, ${account}, ${format}, ${version}, ${sql.json(config as postgres.JSONValue)}, ${o.user}) returning id`;
  return row.id;
}

interface FileImport {
  format?: string;
  profileId?: string | null;
  camtVersion?: string | null;
  opening?: string | null;
  closing?: string | null;
  declared?: string | null;
  index?: number;
  count?: number;
  messageId?: string | null;
  pending?: number;
  account?: string;
  org?: Org;
}

function insertFileImport(options: FileImport) {
  const o = options.org ?? A;
  return sql`
    insert into bank_statement_imports (
      organization_id, account_id, file_name, file_sha256, statement_index, statement_count, camt_version, message_id,
      period_from, period_to, opening_balance, closing_balance, entries_read, entries_new, entries_existing,
      pending_skipped, uploaded_by, format, profile_id, declared_balances)
    values (${o.org}, ${options.account ?? accountA}, 'estratto.csv', ${sha()}, ${options.index ?? 0}, ${options.count ?? 1},
            ${options.camtVersion ?? null}, ${options.messageId ?? null}, '2026-10-01', '2026-10-31',
            ${options.opening === undefined ? null : options.opening}, ${options.closing === undefined ? null : options.closing},
            0, 0, 0, ${options.pending ?? 0}, ${o.user}, ${options.format ?? 'csv'}, ${options.profileId ?? null},
            ${options.declared ?? null})
    returning id`;
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 4, onnotice: () => undefined });
  A = await newOrg('Azienda A');
  B = await newOrg('Azienda B');
  accountA = await newAccount(A, 'IT60X0542811101000000123456');
  accountA2 = await newAccount(A, 'DE89370400440532013000');
  accountB = await newAccount(B, 'NL91ABNA0417164300');
});

afterAll(async () => {
  await sql?.end();
  await testDb?.drop();
});

describe('profili di lettura', () => {
  it('forma essenziale della configurazione', async () => {
    const bad = async (format: string, config: Record<string, unknown>) =>
      expect(insertProfile(A, accountA2, format, 1, config)).rejects.toMatchObject({ constraint_name: 'bank_import_profiles_config_ck' });
    await bad('csv', { ...csvConfig(), format: 'xlsx' });
    await bad('csv', { ...csvConfig(), delimiter: ':' });
    await bad('csv', { ...csvConfig(), encoding: 'utf-16' });
    const { encoding: _e, ...withoutEncoding } = csvConfig();
    await bad('csv', withoutEncoding);
    await bad('csv', { ...csvConfig(), dateFormat: 'mm/dd/yyyy' });
    await bad('csv', { ...csvConfig(), decimalSeparator: ';' });
    await bad('csv', { ...csvConfig(), thousandsSeparator: '_' });
    await bad('csv', { ...csvConfig(), headerRow: '1' });
    const { skipTop: _s, ...withoutSkip } = csvConfig();
    await bad('csv', withoutSkip);
    await bad('csv', { ...csvConfig(), columns: { amount: { mode: 'single' } } });
    await bad('csv', { ...csvConfig(), columns: { bookingDate: { kind: 'letter', letter: 'A' }, amount: { mode: 'sum' } } });
    await bad('csv', { ...csvConfig(), note: 'x'.repeat(20000) });
    await bad('xlsx', xlsxConfig({ sheet: 'Foglio1' }));
    await bad('xlsx', xlsxConfig({ sheet: { kind: 'tutti' } }));
    await expect(sql`
      insert into bank_import_profiles (organization_id, account_id, format, version, config, created_by)
      values (${A.org}, ${accountA2}, 'csv', 1, '[]'::jsonb, ${A.user})`).rejects.toMatchObject({ constraint_name: 'bank_import_profiles_config_ck' });
    await expect(insertProfile(A, accountA2, 'ofx', 1, { ...csvConfig(), format: 'ofx' })).rejects.toMatchObject({
      constraint_name: 'bank_import_profiles_format_ck',
    });
    // tabulazione come separatore e intestazioni assenti: ammessi
    await insertProfile(A, accountA2, 'csv', 1, csvConfig({ delimiter: '\t', headerRow: null }));
    await insertProfile(A, accountA2, 'xlsx', 1, xlsxConfig({ thousandsSeparator: "'" }));
  });

  it('versioni in fila per conto e formato, indipendenti tra formati e conti', async () => {
    await insertProfile(A, accountA, 'csv', 1, csvConfig());
    await expect(insertProfile(A, accountA, 'csv', 3, csvConfig())).rejects.toThrow(/bank_import_profiles_guard: versione 3 fuori fila/);
    await expect(insertProfile(A, accountA, 'csv', 1, csvConfig())).rejects.toThrow(/fuori fila/);
    await insertProfile(A, accountA, 'csv', 2, csvConfig({ skipTop: 1 }));
    await insertProfile(A, accountA, 'xlsx', 1, xlsxConfig());
    await insertProfile(B, accountB, 'csv', 1, csvConfig());
  });

  it('due versioni nuove in corsa: una sola entra', async () => {
    const account = await newAccount(A, 'IT02A0000000000000000000001');
    const results = await Promise.allSettled([
      insertProfile(A, account, 'csv', 1, csvConfig()),
      insertProfile(A, account, 'csv', 1, csvConfig({ skipTop: 2 })),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });

  it('sola aggiunta: nessuna modifica né cancellazione', async () => {
    const id = await insertProfile(A, accountA2, 'csv', 2, csvConfig());
    await expect(sql`update bank_import_profiles set config = config where id = ${id}`).rejects.toThrow(/non si modifica né si cancella/);
    await expect(sql`delete from bank_import_profiles where id = ${id}`).rejects.toThrow(/non si modifica né si cancella/);
  });

  it('conto e autore della stessa azienda', async () => {
    await expect(insertProfile(A, accountB, 'csv', 1, csvConfig())).rejects.toMatchObject({ constraint_name: 'bank_import_profiles_account_id_fkey' });
    await expect(sql`
      insert into bank_import_profiles (organization_id, account_id, format, version, config, created_by)
      values (${A.org}, ${accountA}, 'csv', 3, ${sql.json(csvConfig() as postgres.JSONValue)}, ${B.user})`).rejects.toMatchObject({
      constraint_name: 'bank_import_profiles_created_by_fkey',
    });
  });
});

describe('caricamenti per formato', () => {
  let csvProfile: string;
  let xlsxProfile: string;

  beforeAll(async () => {
    const account = await newAccount(A, 'IT02A0000000000000000000002');
    accountA = account;
    csvProfile = await insertProfile(A, account, 'csv', 1, csvConfig());
    xlsxProfile = await insertProfile(A, account, 'xlsx', 1, xlsxConfig());
  });

  it('le righe di prima restano CAMT (formato predefinito)', async () => {
    const [row] = await sql`
      insert into bank_statement_imports (organization_id, account_id, file_name, file_sha256, statement_index, statement_count,
        camt_version, period_from, period_to, opening_balance, closing_balance, entries_read, entries_new, entries_existing,
        pending_skipped, uploaded_by)
      values (${A.org}, ${accountA}, 'e.xml', ${sha()}, 0, 1, '001.02', '2026-10-01', '2026-10-31', 0, 0, 0, 0, 0, 0, ${A.user})
      returning format, profile_id, declared_balances`;
    expect(row).toEqual({ format: 'camt053', profile_id: null, declared_balances: null });
  });

  it('CAMT: versione, saldi, niente profilo', async () => {
    const ck = { constraint_name: 'bank_statement_imports_format_ck' };
    await expect(insertFileImport({ format: 'camt053', camtVersion: null, opening: '0', closing: '0' })).rejects.toMatchObject(ck);
    await expect(insertFileImport({ format: 'camt053', camtVersion: '001.02', opening: null, closing: '0' })).rejects.toMatchObject(ck);
    await expect(insertFileImport({ format: 'camt053', camtVersion: '001.02', opening: '0', closing: '0', declared: 'both' })).rejects.toMatchObject(ck);
    await expect(insertFileImport({ format: 'camt053', camtVersion: '001.02', opening: '0', closing: '0', profileId: csvProfile })).rejects.toMatchObject(ck);
  });

  it('CSV ed Excel: profilo, un estratto, niente versione, saldi entrambi nulli o entrambi presenti', async () => {
    const ck = { constraint_name: 'bank_statement_imports_format_ck' };
    await insertFileImport({ profileId: csvProfile });
    await insertFileImport({ format: 'xlsx', profileId: xlsxProfile, opening: '100.00', closing: '90.00', declared: 'both' });
    await insertFileImport({ profileId: csvProfile, opening: '100.00', closing: '90.00', declared: 'opening' });
    await expect(insertFileImport({ profileId: null })).rejects.toMatchObject(ck);
    await expect(insertFileImport({ profileId: csvProfile, camtVersion: '001.02' })).rejects.toMatchObject(ck);
    await expect(insertFileImport({ profileId: csvProfile, opening: '1.00' , declared: 'opening'})).rejects.toMatchObject(ck);
    await expect(insertFileImport({ profileId: csvProfile, opening: '1.00', closing: '2.00' })).rejects.toMatchObject(ck);
    await expect(insertFileImport({ profileId: csvProfile, declared: 'both' })).rejects.toMatchObject(ck);
    await expect(insertFileImport({ profileId: csvProfile, opening: '1.00', closing: '2.00', declared: 'tutti' })).rejects.toMatchObject(ck);
    await expect(insertFileImport({ profileId: csvProfile, index: 1, count: 2 })).rejects.toMatchObject(ck);
    await expect(insertFileImport({ profileId: csvProfile, messageId: 'MSG-1' })).rejects.toMatchObject(ck);
    await expect(insertFileImport({ profileId: csvProfile, pending: 1 })).rejects.toMatchObject(ck);
    await expect(insertFileImport({ format: 'ofx', profileId: csvProfile })).rejects.toMatchObject(ck);
  });

  it('il profilo è dello stesso conto, dello stesso formato e della stessa azienda', async () => {
    const fk = { constraint_name: 'bank_statement_imports_profile_id_fkey' };
    await expect(insertFileImport({ format: 'xlsx', profileId: csvProfile })).rejects.toMatchObject(fk);
    await expect(insertFileImport({ profileId: csvProfile, account: accountA2 })).rejects.toMatchObject(fk);
    const [{ id: otherProfile }] = await sql`
      select id from bank_import_profiles where organization_id = ${B.org} and account_id = ${accountB} and format = 'csv'`;
    await expect(insertFileImport({ profileId: otherProfile })).rejects.toMatchObject(fk);
  });

  it('solo l\'ultima versione del profilo', async () => {
    const account = await newAccount(A, 'IT02A0000000000000000000003');
    const first = await insertProfile(A, account, 'csv', 1, csvConfig());
    await insertFileImport({ account, profileId: first });
    const second = await insertProfile(A, account, 'csv', 2, csvConfig({ skipBottom: 1 }));
    await expect(insertFileImport({ account, profileId: first })).rejects.toMatchObject({
      code: '23514',
      message: expect.stringMatching(/^bank_statement_imports_profile_stale:/),
    });
    await insertFileImport({ account, profileId: second });
  });

  it('i caricamenti restano immutabili', async () => {
    const [{ id }] = await insertFileImport({ profileId: csvProfile });
    await expect(sql`update bank_statement_imports set declared_balances = 'both' where id = ${id}`).rejects.toThrow(/non si modifica né si cancella/);
    await expect(sql`delete from bank_statement_imports where id = ${id}`).rejects.toThrow(/non si modifica né si cancella/);
  });
});
