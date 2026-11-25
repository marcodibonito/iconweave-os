import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Dettagli dell'operazione dei movimenti (migrazione 0054), su PostgreSQL reale: testo non vuoto fino a 2000 caratteri;
// arricchimento di un movimento già presente una volta sola, da null a un valore, con il caricamento dello stesso conto
// inserito nella stessa transazione, il resto del movimento invariato; conteggio `entries_enriched` controllato a fine
// transazione e mai oltre i movimenti già presenti; colonna `details` del profilo oggetto o null.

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

type Tx = postgres.TransactionSql;

const sha = () => createHash('sha256').update(randomBytes(16)).digest('hex');
const hashKey = () => `hash:${sha()}`;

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

interface ImportCounts {
  entriesNew?: number;
  entriesExisting?: number;
  entriesEnriched?: number;
}

async function insertImport(tx: Tx | postgres.Sql, o: Org, acc: string, counts: ImportCounts = {}): Promise<string> {
  const entriesNew = counts.entriesNew ?? 0;
  const entriesExisting = counts.entriesExisting ?? 0;
  const [row] = await tx`
    insert into bank_statement_imports (
      organization_id, account_id, file_name, file_sha256, statement_index, statement_count, camt_version,
      period_from, period_to, opening_balance, closing_balance, entries_read, entries_new, entries_existing,
      entries_enriched, pending_skipped, uploaded_by)
    values (${o.org}, ${acc}, 'estratto.xml', ${sha()}, 0, 1, '001.02', '2026-10-01', '2026-10-31', '100.00', '110.00',
            ${entriesNew + entriesExisting}, ${entriesNew}, ${entriesExisting}, ${counts.entriesEnriched ?? 0}, 0, ${o.user})
    returning id`;
  return row.id;
}

async function insertTransaction(
  tx: Tx,
  o: Org,
  acc: string,
  importId: string,
  overrides: Partial<{ details: string | null; detailsImportId: string | null; dedup: string }> = {},
): Promise<string> {
  const [row] = await tx`
    insert into bank_transactions (organization_id, account_id, import_id, booking_date, amount, direction, dedup_key,
                                   remittance, details, details_import_id)
    values (${o.org}, ${acc}, ${importId}, '2026-10-15', '10.00', 'incoming', ${overrides.dedup ?? hashKey()}, 'Bonifico',
            ${overrides.details ?? null}, ${overrides.detailsImportId ?? null})
    returning id`;
  return row.id;
}

/** Caricamento con un movimento nuovo, con o senza dettagli. */
async function uploadOne(o: Org, acc: string, details: string | null = null): Promise<{ importId: string; id: string }> {
  return sql.begin(async (tx) => {
    const importId = await insertImport(tx, o, acc, { entriesNew: 1 });
    const id = await insertTransaction(tx, o, acc, importId, { details });
    return { importId, id };
  });
}

/** Secondo caricamento dello stesso conto che riconosce il movimento e gli porta i dettagli. */
async function enrich(o: Org, acc: string, id: string, details: string, enriched = 1): Promise<string> {
  return sql.begin(async (tx) => {
    const importId = await insertImport(tx, o, acc, { entriesExisting: 1, entriesEnriched: enriched });
    await tx`update bank_transactions set details = ${details}, details_import_id = ${importId}
             where organization_id = ${o.org} and id = ${id}`;
    return importId;
  });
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

describe('migrazione 0054', () => {
  it('applicata (le successive, dalla 0055, possono seguirla), nessuna tabella nuova (72)', async () => {
    const [{ n }] = await sql`select count(*)::int as n from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`;
    expect(n).toBeGreaterThanOrEqual(72);
    const journal = JSON.parse(readFileSync(fileURLToPath(new URL('../drizzle/meta/_journal.json', import.meta.url)), 'utf8')) as {
      entries: Array<{ when: number; tag: string }>;
    };
    const entry = journal.entries.find((item) => item.tag === '0054_dettagli_operazione');
    expect(entry).toBeDefined();
    const [{ applied }] = await sql`select count(*)::int as applied from drizzle.__drizzle_migrations where created_at = ${String(entry?.when)}`;
    expect(applied).toBe(1);
  });
});

describe('dettagli dell’operazione', () => {
  it('fino a 2000 caratteri, mai vuoti', async () => {
    const { id } = await uploadOne(A, account, 'x'.repeat(2000));
    const [row] = await sql`select char_length(details) as length, details_import_id from bank_transactions where id = ${id}`;
    expect(row).toEqual({ length: 2000, details_import_id: null });
    await expect(uploadOne(A, account, 'x'.repeat(2001))).rejects.toMatchObject({ constraint_name: 'bank_transactions_details_ck' });
    await expect(uploadOne(A, account, '   ')).rejects.toMatchObject({ constraint_name: 'bank_transactions_details_ck' });
  });

  it('un movimento nuovo non porta un caricamento di arricchimento', async () => {
    await expect(
      sql.begin(async (tx) => {
        const importId = await insertImport(tx, A, account, { entriesNew: 1 });
        await insertTransaction(tx, A, account, importId, { details: 'Dettagli', detailsImportId: importId });
      }),
    ).rejects.toThrow(/prende i dettagli dal suo caricamento/);
    const previous = await uploadOne(A, account);
    await expect(
      sql.begin(async (tx) => {
        const importId = await insertImport(tx, A, account, { entriesNew: 1 });
        await insertTransaction(tx, A, account, importId, { details: 'Dettagli', detailsImportId: previous.importId });
      }),
    ).rejects.toThrow(/bank_transactions_details_import/);
  });
});

describe('arricchimento', () => {
  it('una volta sola, da null a un valore, il resto invariato', async () => {
    const { id, importId } = await uploadOne(A, account);
    const [before] = await sql`select * from bank_transactions where id = ${id}`;
    const enrichImport = await enrich(A, account, id, 'SALDO FT 42 ORDINANTE ALFA SRL');
    const [after] = await sql`select * from bank_transactions where id = ${id}`;
    expect(after.details).toBe('SALDO FT 42 ORDINANTE ALFA SRL');
    expect(after.details_import_id).toBe(enrichImport);
    expect(after.import_id).toBe(importId);
    const { details: _d, details_import_id: _i, ...rest } = after;
    const { details: _bd, details_import_id: _bi, ...restBefore } = before;
    expect(rest).toEqual(restBefore);
    const [imp] = await sql`select entries_enriched from bank_statement_imports where id = ${enrichImport}`;
    expect(imp.entries_enriched).toBe(1);
    // una seconda volta no, nemmeno con lo stesso testo
    await expect(enrich(A, account, id, 'Altro testo')).rejects.toThrow(/bank_transactions_details_once/);
    await expect(enrich(A, account, id, 'SALDO FT 42 ORDINANTE ALFA SRL')).rejects.toThrow(/bank_transactions_details_once/);
  });

  it('un movimento caricato con i dettagli non si arricchisce', async () => {
    const { id } = await uploadOne(A, account, 'Dettagli dal primo file');
    await expect(enrich(A, account, id, 'Altri dettagli')).rejects.toThrow(/bank_transactions_details_once/);
  });

  it('nessun’altra colonna cambia insieme ai dettagli', async () => {
    const { id } = await uploadOne(A, account);
    await expect(
      sql.begin(async (tx) => {
        const importId = await insertImport(tx, A, account, { entriesExisting: 1, entriesEnriched: 1 });
        await tx`update bank_transactions set details = 'Dettagli', details_import_id = ${importId}, remittance = 'Cambiata'
                 where id = ${id}`;
      }),
    ).rejects.toThrow(/non si modifica/);
    await expect(sql`update bank_transactions set remittance = 'Cambiata' where id = ${id}`).rejects.toThrow(/non si modifica/);
    // dettagli senza il caricamento che li porta
    await expect(sql`update bank_transactions set details = 'Dettagli' where id = ${id}`).rejects.toThrow(/non si modifica/);
    await expect(sql`delete from bank_transactions where id = ${id}`).rejects.toThrow(/non si modifica/);
  });

  it('solo con un caricamento dello stesso conto, nella sua transazione', async () => {
    const { id, importId } = await uploadOne(A, account);
    // caricamento di un altro conto della stessa azienda: la chiave esterna composta lo rifiuta
    await expect(
      sql.begin(async (tx) => {
        const other = await insertImport(tx, A, account2, { entriesExisting: 1, entriesEnriched: 0 });
        await tx`update bank_transactions set details = 'Dettagli', details_import_id = ${other} where id = ${id}`;
      }),
    ).rejects.toThrow(/bank_transactions_details_import/);
    // caricamento dello stesso conto ma di una transazione precedente
    const earlier = await uploadOne(A, account);
    await expect(
      sql`update bank_transactions set details = 'Dettagli', details_import_id = ${earlier.importId} where id = ${id}`,
    ).rejects.toThrow(/bank_transactions_details_import/);
    // il caricamento del movimento stesso
    await expect(
      sql.begin(async (tx) => {
        await insertImport(tx, A, account, { entriesExisting: 1, entriesEnriched: 1 });
        await tx`update bank_transactions set details = 'Dettagli', details_import_id = ${importId} where id = ${id}`;
      }),
    ).rejects.toThrow(/bank_transactions_details_import/);
    // caricamento di un'altra azienda
    await expect(
      sql.begin(async (tx) => {
        const other = await insertImport(tx, B, accountB, { entriesExisting: 1, entriesEnriched: 0 });
        await tx`update bank_transactions set details = 'Dettagli', details_import_id = ${other} where id = ${id}`;
      }),
    ).rejects.toThrow(/bank_transactions_details_import/);
    const [row] = await sql`select details, details_import_id from bank_transactions where id = ${id}`;
    expect(row).toEqual({ details: null, details_import_id: null });
  });

  it('il conteggio dei movimenti arricchiti torna a fine transazione', async () => {
    const { id } = await uploadOne(A, account);
    // dichiarati 0, arricchito 1
    await expect(enrich(A, account, id, 'Dettagli', 0)).rejects.toThrow(/movimenti arricchiti/);
    // dichiarato 1, arricchiti 0
    await expect(
      sql.begin(async (tx) => {
        await insertImport(tx, A, account, { entriesExisting: 1, entriesEnriched: 1 });
      }),
    ).rejects.toThrow(/movimenti arricchiti/);
    const [row] = await sql`select details from bank_transactions where id = ${id}`;
    expect(row.details).toBeNull();
  });

  it('mai più arricchiti dei già presenti, mai negativi', async () => {
    await expect(
      sql.begin(async (tx) => {
        await insertImport(tx, A, account, { entriesExisting: 0, entriesEnriched: 1 });
      }),
    ).rejects.toMatchObject({ constraint_name: 'bank_statement_imports_enriched_ck' });
    await expect(
      sql.begin(async (tx) => {
        await insertImport(tx, A, account, { entriesExisting: 1, entriesEnriched: -1 });
      }),
    ).rejects.toMatchObject({ constraint_name: 'bank_statement_imports_enriched_ck' });
  });

  it('i caricamenti restano immutabili, anche nel conteggio degli arricchiti', async () => {
    const { importId } = await uploadOne(A, account);
    await expect(sql`update bank_statement_imports set entries_enriched = 0 where id = ${importId}`).rejects.toThrow();
  });
});

describe('profilo di lettura', () => {
  const config = (details: unknown): Record<string, unknown> => ({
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
      amount: { mode: 'single', amount: { kind: 'header', header: 'Importo' } },
      ...(details === undefined ? {} : { details }),
    },
  });
  let version = 0;
  const insert = (details: unknown) => {
    version += 1;
    return sql`
      insert into bank_import_profiles (organization_id, account_id, format, version, config, created_by)
      values (${A.org}, ${account2}, 'csv', ${version}, ${sql.json(config(details) as postgres.JSONValue)}, ${A.user})`;
  };

  it('la colonna dei dettagli è assente, null o un oggetto', async () => {
    await insert(undefined);
    await insert(null);
    await insert({ kind: 'header', header: 'Dettagli' });
    await expect(insert('Dettagli')).rejects.toMatchObject({ constraint_name: 'bank_import_profiles_details_ck' });
    version -= 1;
    await expect(insert(['C'])).rejects.toMatchObject({ constraint_name: 'bank_import_profiles_details_ck' });
  });
});
