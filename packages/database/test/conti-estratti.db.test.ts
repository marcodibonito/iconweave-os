import { createHash, randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Conti bancari ed estratti conto (migrazione 0049), su PostgreSQL reale: forma dei conti, IBAN unico per azienda e
// fisso dopo il primo estratto, nessuna cancellazione; caricamenti solo su un conto attivo, immutabili, conteggi che
// tornano, stesso file mai due volte; movimenti immutabili, solo nella transazione del loro caricamento, segno e verso
// coerenti, chiave di deduplica unica per conto; chiavi esterne composte tra aziende.

let testDb: TestDatabase;
let sql: postgres.Sql;

interface Org {
  org: string;
  user: string;
}
let A: Org;
let B: Org;

const IBAN_IT = 'IT60X0542811101000000123456';
const IBAN_DE = 'DE89370400440532013000';
const IBAN_NL = 'NL91ABNA0417164300';

const sha = () => createHash('sha256').update(randomBytes(16)).digest('hex');
const hashKey = () => `hash:${sha()}`;

async function newOrg(name: string): Promise<Org> {
  const [{ id: org }] = await sql`insert into organizations (name) values (${name}) returning id`;
  const [{ id: user }] = await sql`
    insert into users (organization_id, email, full_name) values (${org}, ${`${randomBytes(4).toString('hex')}@example.test`}, 'Prova')
    returning id`;
  return { org, user };
}

async function newAccount(o: Org, iban: string, active = true): Promise<string> {
  const [row] = await sql`
    insert into bank_accounts (organization_id, name, iban, active, created_by)
    values (${o.org}, 'Conto di prova', ${iban}, ${active}, ${o.user}) returning id`;
  return row.id;
}

interface ImportOptions {
  entriesNew?: number;
  entriesExisting?: number;
  fileSha?: string;
  index?: number;
  count?: number;
}

type Tx = postgres.TransactionSql;

async function insertImport(tx: Tx | postgres.Sql, o: Org, account: string, options: ImportOptions = {}): Promise<string> {
  const entriesNew = options.entriesNew ?? 0;
  const entriesExisting = options.entriesExisting ?? 0;
  const [row] = await tx`
    insert into bank_statement_imports (
      organization_id, account_id, file_name, file_sha256, statement_index, statement_count, camt_version,
      period_from, period_to, opening_balance, closing_balance, entries_read, entries_new, entries_existing,
      pending_skipped, uploaded_by)
    values (${o.org}, ${account}, 'estratto.xml', ${options.fileSha ?? sha()}, ${options.index ?? 0}, ${options.count ?? 1},
            '001.02', '2026-10-01', '2026-10-31', '100.00', '110.00', ${entriesNew + entriesExisting}, ${entriesNew},
            ${entriesExisting}, 0, ${o.user})
    returning id`;
  return row.id;
}

async function insertTransaction(
  tx: Tx | postgres.Sql,
  o: Org,
  account: string,
  importId: string,
  overrides: Partial<{ amount: string; direction: string; dedup: string; counterpartyIban: string | null; remittance: string | null }> = {},
): Promise<string> {
  const amount = overrides.amount ?? '10.00';
  const direction = overrides.direction ?? (amount.startsWith('-') ? 'outgoing' : 'incoming');
  const [row] = await tx`
    insert into bank_transactions (organization_id, account_id, import_id, booking_date, amount, direction, dedup_key,
                                   counterparty_iban, remittance)
    values (${o.org}, ${account}, ${importId}, '2026-10-15', ${amount}, ${direction}, ${overrides.dedup ?? hashKey()},
            ${overrides.counterpartyIban ?? null}, ${overrides.remittance === undefined ? 'Causale' : overrides.remittance})
    returning id`;
  return row.id;
}

/** Caricamento con i suoi movimenti nuovi, in una transazione. */
async function upload(o: Org, account: string, amounts: string[], options: ImportOptions = {}): Promise<{ importId: string; ids: string[] }> {
  return sql.begin(async (tx) => {
    const importId = await insertImport(tx, o, account, { ...options, entriesNew: amounts.length });
    const ids: string[] = [];
    for (const amount of amounts) ids.push(await insertTransaction(tx, o, account, importId, { amount }));
    return { importId, ids };
  });
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 4, onnotice: () => undefined });
  A = await newOrg('Azienda A');
  B = await newOrg('Azienda B');
});

afterAll(async () => {
  await sql?.end();
  await testDb?.drop();
});

describe('conti', () => {
  it('forma: nome, IBAN normalizzato, solo euro', async () => {
    const insert = (name: string, iban: string, currency = 'EUR') => sql`
      insert into bank_accounts (organization_id, name, iban, currency, created_by)
      values (${A.org}, ${name}, ${iban}, ${currency}, ${A.user})`;
    await expect(insert('  ', 'IT02A0000000000000000000001')).rejects.toMatchObject({ constraint_name: 'bank_accounts_name_ck' });
    await expect(insert('x'.repeat(121), 'IT02A0000000000000000000001')).rejects.toMatchObject({ constraint_name: 'bank_accounts_name_ck' });
    await expect(insert('Conto', 'it60 x054 2811')).rejects.toMatchObject({ constraint_name: 'bank_accounts_iban_ck' });
    await expect(insert('Conto', 'IT60X05428111010000001234-6')).rejects.toMatchObject({ constraint_name: 'bank_accounts_iban_ck' });
    await expect(insert('Conto', IBAN_NL, 'USD')).rejects.toMatchObject({ constraint_name: 'bank_accounts_currency_ck' });
  });

  it('IBAN unico per azienda, lo stesso IBAN in un\'altra azienda è ammesso', async () => {
    await newAccount(A, IBAN_DE);
    await expect(newAccount(A, IBAN_DE)).rejects.toMatchObject({ code: '23505', constraint_name: 'bank_accounts_iban_uq' });
    await expect(newAccount(B, IBAN_DE)).resolves.toBeTypeOf('string');
  });

  it('autore di un\'altra azienda ⇒ chiave esterna composta', async () => {
    await expect(sql`
      insert into bank_accounts (organization_id, name, iban, created_by) values (${A.org}, 'Conto', 'BE68539007547034', ${B.user})`,
    ).rejects.toMatchObject({ code: '23503', constraint_name: 'bank_accounts_created_by_fkey' });
  });

  it('nessuna cancellazione; azienda e autore fissi', async () => {
    const account = await newAccount(A, 'AT611904300234573201');
    await expect(sql`delete from bank_accounts where id = ${account}`).rejects.toThrow(/bank_accounts_guard/);
    await expect(sql`update bank_accounts set created_by = ${A.user}, created_at = now() - interval '1 day' where id = ${account}`)
      .rejects.toThrow(/bank_accounts_guard/);
  });

  it('IBAN cambiabile prima del primo estratto, poi fisso (23001); nome e stato sempre', async () => {
    const account = await newAccount(A, 'ES9121000418450200051332');
    await sql`update bank_accounts set iban = 'CH9300762011623852957' where id = ${account}`;
    await upload(A, account, ['5.00']);
    await expect(sql`update bank_accounts set iban = 'ES9121000418450200051332' where id = ${account}`)
      .rejects.toMatchObject({ code: '23001' });
    await sql`update bank_accounts set name = 'Rinominato', active = false where id = ${account}`;
    const [row] = await sql`select name, active, iban from bank_accounts where id = ${account}`;
    expect(row).toMatchObject({ name: 'Rinominato', active: false, iban: 'CH9300762011623852957' });
  });
});

describe('caricamenti', () => {
  let account: string;
  beforeAll(async () => {
    account = await newAccount(A, IBAN_IT);
  });

  it('caricamento con i suoi movimenti: conteggi che tornano', async () => {
    const { importId, ids } = await upload(A, account, ['150.00', '-100.50']);
    expect(ids).toHaveLength(2);
    const [row] = await sql`select entries_new, inserted_xact from bank_statement_imports where id = ${importId}`;
    expect(row.entries_new).toBe(2);
    expect(BigInt(row.inserted_xact)).toBeGreaterThan(0n);
  });

  it('movimenti nuovi diversi da quelli dichiarati ⇒ rifiutato a fine transazione', async () => {
    await expect(
      sql.begin(async (tx) => {
        const importId = await insertImport(tx, A, account, { entriesNew: 2 });
        await insertTransaction(tx, A, account, importId);
      }),
    ).rejects.toThrow(/bank_statement_imports_count_check/);
  });

  it('conteggi: nuovi + già presenti = letti, mai negativi', async () => {
    await expect(sql`
      insert into bank_statement_imports (organization_id, account_id, file_name, file_sha256, statement_index, statement_count,
        camt_version, period_from, period_to, opening_balance, closing_balance, entries_read, entries_new, entries_existing,
        pending_skipped, uploaded_by)
      values (${A.org}, ${account}, 'e.xml', ${sha()}, 0, 1, '001.02', '2026-10-01', '2026-10-31', 0, 0, 3, 1, 1, 0, ${A.user})`,
    ).rejects.toMatchObject({ constraint_name: 'bank_statement_imports_counts_ck' });
  });

  it('nome del file senza percorso, impronta esadecimale, versione nota, periodo ordinato, posizione nel file', async () => {
    const base = (fields: { name?: string; sha?: string; version?: string; from?: string; index?: number; count?: number }) => sql`
      insert into bank_statement_imports (organization_id, account_id, file_name, file_sha256, statement_index, statement_count,
        camt_version, period_from, period_to, opening_balance, closing_balance, entries_read, entries_new, entries_existing,
        pending_skipped, uploaded_by)
      values (${A.org}, ${account}, ${fields.name ?? 'e.xml'}, ${fields.sha ?? sha()}, ${fields.index ?? 0}, ${fields.count ?? 1},
              ${fields.version ?? '001.02'}, ${fields.from ?? '2026-10-01'}, '2026-10-31', 0, 0, 0, 0, 0, 0, ${A.user})`;
    await expect(base({ name: '../etc/passwd' })).rejects.toMatchObject({ constraint_name: 'bank_statement_imports_file_name_ck' });
    await expect(base({ name: 'c:\\estratto.xml' })).rejects.toMatchObject({ constraint_name: 'bank_statement_imports_file_name_ck' });
    await expect(base({ name: 'a\nb.xml' })).rejects.toMatchObject({ constraint_name: 'bank_statement_imports_file_name_ck' });
    await expect(base({ sha: 'ABC' })).rejects.toMatchObject({ constraint_name: 'bank_statement_imports_sha_ck' });
    await expect(base({ version: '001.09' })).rejects.toMatchObject({ constraint_name: 'bank_statement_imports_version_ck' });
    await expect(base({ from: '2026-11-01' })).rejects.toMatchObject({ constraint_name: 'bank_statement_imports_period_ck' });
    await expect(base({ index: 1, count: 1 })).rejects.toMatchObject({ constraint_name: 'bank_statement_imports_index_ck' });
  });

  it('lo stesso file non entra due volte (anche con il secondo estratto dello stesso file)', async () => {
    const fileSha = sha();
    await upload(A, account, [], { fileSha, index: 0, count: 2 });
    await expect(upload(A, account, [], { fileSha, index: 0, count: 2 }))
      .rejects.toMatchObject({ code: '23505', constraint_name: 'bank_statement_imports_file_uq' });
    await expect(upload(A, account, [], { fileSha, index: 1, count: 2 })).resolves.toBeDefined();
  });

  it('due caricamenti dello stesso file in corsa: ne entra uno solo', async () => {
    const fileSha = sha();
    const results = await Promise.allSettled([upload(A, account, ['1.00'], { fileSha }), upload(A, account, ['1.00'], { fileSha })]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });

  it('solo su un conto attivo', async () => {
    const inactive = await newAccount(A, 'FR1420041010050500013M02606', false);
    await expect(upload(A, inactive, [])).rejects.toMatchObject({ code: '23514' });
    await expect(upload(A, inactive, [])).rejects.toThrow(/bank_statement_imports_guard/);
  });

  it('immutabili e mai cancellati', async () => {
    const { importId } = await upload(A, account, []);
    await expect(sql`update bank_statement_imports set file_name = 'altro.xml' where id = ${importId}`).rejects.toThrow(/bank_statement_imports_guard/);
    await expect(sql`delete from bank_statement_imports where id = ${importId}`).rejects.toThrow(/bank_statement_imports_guard/);
  });

  it('inserted_xact lo scrive il trigger, mai il chiamante', async () => {
    const importId = await sql.begin(async (tx) => {
      const [row] = await tx`
        insert into bank_statement_imports (organization_id, account_id, file_name, file_sha256, statement_index, statement_count,
          camt_version, period_from, period_to, opening_balance, closing_balance, entries_read, entries_new, entries_existing,
          pending_skipped, uploaded_by, inserted_xact)
        values (${A.org}, ${account}, 'e.xml', ${sha()}, 0, 1, '001.02', '2026-10-01', '2026-10-31', 0, 0, 0, 0, 0, 0, ${A.user}, 42)
        returning id, inserted_xact, pg_current_xact_id()::text::bigint as xact`;
      expect(row.inserted_xact).toBe(row.xact);
      return row.id as string;
    });
    expect(importId).toBeTypeOf('string');
  });

  it('conto o autore di un\'altra azienda ⇒ chiavi esterne composte', async () => {
    const other = await newAccount(B, IBAN_IT);
    // il guardiano non trova il conto nell'azienda A (prima ancora della chiave esterna): come un conto non attivo
    await expect(upload(A, other, [])).rejects.toMatchObject({ code: '23514' });
    await sql`alter table bank_statement_imports disable trigger bank_statement_imports_guard`;
    try {
      await expect(insertImport(sql, A, other)).rejects.toMatchObject({ code: '23503', constraint_name: 'bank_statement_imports_account_id_fkey' });
    } finally {
      await sql`alter table bank_statement_imports enable trigger bank_statement_imports_guard`;
    }
    await expect(sql`
      insert into bank_statement_imports (organization_id, account_id, file_name, file_sha256, statement_index, statement_count,
        camt_version, period_from, period_to, opening_balance, closing_balance, entries_read, entries_new, entries_existing,
        pending_skipped, uploaded_by)
      values (${A.org}, ${account}, 'e.xml', ${sha()}, 0, 1, '001.02', '2026-10-01', '2026-10-31', 0, 0, 0, 0, 0, 0, ${B.user})`,
    ).rejects.toMatchObject({ code: '23503', constraint_name: 'bank_statement_imports_uploaded_by_fkey' });
  });
});

describe('movimenti', () => {
  let account: string;
  let otherAccount: string;
  beforeAll(async () => {
    account = await newAccount(A, 'SM86U0322509800000000270100');
    otherAccount = await newAccount(A, 'GB82WEST12345698765432');
  });

  it('un movimento entra solo nella transazione del suo caricamento', async () => {
    const { importId } = await upload(A, account, []);
    await expect(insertTransaction(sql, A, account, importId)).rejects.toThrow(/bank_transactions_guard/);
    await expect(
      sql.begin(async (tx) => {
        await insertTransaction(tx, A, account, importId);
      }),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('immutabili e mai cancellati', async () => {
    const { ids } = await upload(A, account, ['7.00']);
    await expect(sql`update bank_transactions set remittance = 'cambiata' where id = ${ids[0] ?? ''}`).rejects.toThrow(/bank_transactions_guard/);
    await expect(sql`delete from bank_transactions where id = ${ids[0] ?? ''}`).rejects.toThrow(/bank_transactions_guard/);
  });

  it('importo mai zero, verso coerente con il segno', async () => {
    const attempt = (amount: string, direction: string) =>
      sql.begin(async (tx) => {
        const importId = await insertImport(tx, A, account, { entriesNew: 1 });
        await insertTransaction(tx, A, account, importId, { amount, direction });
      });
    await expect(attempt('0.00', 'incoming')).rejects.toMatchObject({ constraint_name: 'bank_transactions_amount_ck' });
    await expect(attempt('-5.00', 'incoming')).rejects.toMatchObject({ constraint_name: 'bank_transactions_direction_ck' });
    await expect(attempt('5.00', 'outgoing')).rejects.toMatchObject({ constraint_name: 'bank_transactions_direction_ck' });
    await expect(attempt('5.00', 'in')).rejects.toMatchObject({ constraint_name: 'bank_transactions_direction_ck' });
  });

  it('chiave di deduplica: forma e unicità per conto', async () => {
    const attempt = (target: string, dedup: string) =>
      sql.begin(async (tx) => {
        const importId = await insertImport(tx, A, target, { entriesNew: 1 });
        await insertTransaction(tx, A, target, importId, { dedup });
      });
    await expect(attempt(account, 'svcr: spazio')).rejects.toMatchObject({ constraint_name: 'bank_transactions_dedup_key_ck' });
    await expect(attempt(account, 'hash:XYZ')).rejects.toMatchObject({ constraint_name: 'bank_transactions_dedup_key_ck' });
    await expect(attempt(account, 'libero')).rejects.toMatchObject({ constraint_name: 'bank_transactions_dedup_key_ck' });
    await attempt(account, 'svcr:RIF-1');
    await expect(attempt(account, 'svcr:RIF-1')).rejects.toMatchObject({ code: '23505', constraint_name: 'bank_transactions_dedup_uq' });
    // stesso riferimento su un altro conto della stessa azienda: ammesso
    await attempt(otherAccount, 'svcr:RIF-1');
  });

  it('il movimento e il suo caricamento sono dello stesso conto e della stessa azienda', async () => {
    await expect(
      sql.begin(async (tx) => {
        const importId = await insertImport(tx, A, otherAccount, { entriesNew: 1 });
        await insertTransaction(tx, A, account, importId);
      }),
    ).rejects.toMatchObject({ code: '23503', constraint_name: 'bank_transactions_import_id_fkey' });
    const otherOrgAccount = await newAccount(B, 'BE68539007547034');
    await expect(
      sql.begin(async (tx) => {
        const importId = await insertImport(tx, A, account, { entriesNew: 1 });
        await insertTransaction(tx, A, otherOrgAccount, importId);
      }),
    ).rejects.toMatchObject({ code: '23503' });
  });

  it('IBAN della controparte normalizzato, testi non vuoti e con tetti', async () => {
    const attempt = (overrides: { counterpartyIban?: string | null; remittance?: string | null }) =>
      sql.begin(async (tx) => {
        const importId = await insertImport(tx, A, account, { entriesNew: 1 });
        await insertTransaction(tx, A, account, importId, overrides);
      });
    await expect(attempt({ counterpartyIban: 'de89 3704' })).rejects.toMatchObject({ constraint_name: 'bank_transactions_counterparty_iban_ck' });
    await expect(attempt({ remittance: '   ' })).rejects.toMatchObject({ constraint_name: 'bank_transactions_texts_ck' });
    await expect(attempt({ remittance: 'x'.repeat(2001) })).rejects.toMatchObject({ constraint_name: 'bank_transactions_texts_ck' });
    await attempt({ counterpartyIban: IBAN_DE, remittance: null });
  });

  it('solo euro', async () => {
    await expect(
      sql.begin(async (tx) => {
        const importId = await insertImport(tx, A, account, { entriesNew: 1 });
        await tx`
          insert into bank_transactions (organization_id, account_id, import_id, booking_date, amount, currency, direction, dedup_key)
          values (${A.org}, ${account}, ${importId}, '2026-10-15', 1, 'USD', 'incoming', ${hashKey()})`;
      }),
    ).rejects.toMatchObject({ constraint_name: 'bank_transactions_currency_ck' });
  });
});
