import { createHash, randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Conto PayPal, commissioni e giroconti (migrazione 0051), su PostgreSQL reale: tipo del conto (IBAN solo per la banca,
// nome e identificativo PayPal unici, tipo fisso), CAMT.053 solo sui conti bancari, righe saltate per motivo e per
// stato; movimenti con la commissione collegata al lordo dello stesso conto, valuta d'origine, riferimenti PayPal e chiave
// `txid:`; giroconti tra conti diversi con importi opposti, un movimento in al più un giroconto confermato, scarto unico
// per coppia, sola aggiunta con l'annullamento come unica modifica.

let testDb: TestDatabase;
let sql: postgres.Sql;

interface Org {
  org: string;
  user: string;
}
let A: Org;
let B: Org;

type Tx = postgres.TransactionSql;

const sha = () => createHash('sha256').update(randomBytes(16)).digest('hex');
const hashKey = () => `hash:${sha()}`;
let ibanCounter = 10;
/** IBAN di forma valida (il controllo del modulo 97 lo fa l'API, non il database). */
const nextIban = () => `IT${String(ibanCounter++).padStart(2, '0')}A0000000000000000${String(ibanCounter).padStart(6, '0')}`;

async function newOrg(name: string): Promise<Org> {
  const [{ id: org }] = await sql`insert into organizations (name) values (${name}) returning id`;
  const [{ id: user }] = await sql`
    insert into users (organization_id, email, full_name) values (${org}, ${`${randomBytes(4).toString('hex')}@example.test`}, 'Prova')
    returning id`;
  return { org, user };
}

async function bankAccount(o: Org): Promise<string> {
  const [row] = await sql`
    insert into bank_accounts (organization_id, name, iban, created_by) values (${o.org}, 'Conto', ${nextIban()}, ${o.user}) returning id`;
  return row.id;
}

async function paypalAccount(o: Org, name = `PayPal ${randomBytes(3).toString('hex')}`, ref: string | null = null): Promise<string> {
  const [row] = await sql`
    insert into bank_accounts (organization_id, name, kind, provider_account_ref, created_by)
    values (${o.org}, ${name}, 'paypal', ${ref}, ${o.user}) returning id`;
  return row.id;
}

const CSV_CONFIG = {
  format: 'csv',
  delimiter: ',',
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
    amount: { mode: 'single', amount: { kind: 'header', header: 'Lordo' } },
    description: null,
    counterparty: null,
    reference: null,
  },
};

const profiles = new Map<string, string>();

async function csvProfile(o: Org, account: string): Promise<string> {
  const known = profiles.get(account);
  if (known) return known;
  const [row] = await sql`
    insert into bank_import_profiles (organization_id, account_id, format, version, config, created_by)
    values (${o.org}, ${account}, 'csv', 1, ${sql.json(CSV_CONFIG as postgres.JSONValue)}, ${o.user}) returning id`;
  profiles.set(account, row.id);
  return row.id;
}

interface ImportOptions {
  entriesNew?: number;
  skippedRows?: Record<string, unknown>;
  skippedStatuses?: Record<string, unknown>;
}

async function insertCsvImport(tx: Tx | postgres.Sql, o: Org, account: string, profileId: string, options: ImportOptions = {}): Promise<string> {
  const entriesNew = options.entriesNew ?? 0;
  const [row] = await tx`
    insert into bank_statement_imports (
      organization_id, account_id, file_name, file_sha256, statement_index, statement_count, period_from, period_to,
      entries_read, entries_new, entries_existing, pending_skipped, uploaded_by, format, profile_id, skipped_rows, skipped_statuses)
    values (${o.org}, ${account}, 'attivita.csv', ${sha()}, 0, 1, '2026-10-01', '2026-10-31', ${entriesNew}, ${entriesNew}, 0, 0,
            ${o.user}, 'csv', ${profileId}, ${sql.json((options.skippedRows ?? {}) as postgres.JSONValue)},
            ${sql.json((options.skippedStatuses ?? {}) as postgres.JSONValue)})
    returning id`;
  return row.id;
}

interface MovementOptions {
  amount: string;
  kind?: 'transaction' | 'fee';
  parent?: string | null;
  account?: string;
  dedup?: string;
  originalAmount?: string | null;
  originalCurrency?: string | null;
  providerTransactionId?: string | null;
  providerReferenceId?: string | null;
  providerType?: string | null;
  bookingDate?: string;
}

async function insertMovement(tx: Tx | postgres.Sql, o: Org, account: string, importId: string, m: MovementOptions): Promise<string> {
  const [row] = await tx`
    insert into bank_transactions (organization_id, account_id, import_id, booking_date, amount, direction, dedup_key,
      entry_kind, parent_transaction_id, original_amount, original_currency, provider_transaction_id, provider_reference_id,
      provider_type)
    values (${o.org}, ${m.account ?? account}, ${importId}, ${m.bookingDate ?? '2026-10-15'}, ${m.amount},
            ${m.amount.startsWith('-') ? 'outgoing' : 'incoming'}, ${m.dedup ?? hashKey()}, ${m.kind ?? 'transaction'},
            ${m.parent ?? null}, ${m.originalAmount ?? null}, ${m.originalCurrency ?? null}, ${m.providerTransactionId ?? null},
            ${m.providerReferenceId ?? null}, ${m.providerType ?? null})
    returning id`;
  return row.id;
}

/** Un caricamento CSV con i suoi movimenti, in una transazione; i movimenti possono riferirsi ai precedenti (`parent: 0`). */
async function upload(
  o: Org,
  account: string,
  movements: Array<Omit<MovementOptions, 'parent'> & { parent?: string | number | null }>,
): Promise<string[]> {
  const profileId = await csvProfile(o, account);
  return sql.begin(async (tx) => {
    const importId = await insertCsvImport(tx, o, account, profileId, { entriesNew: movements.length });
    const ids: string[] = [];
    for (const m of movements) {
      const parent = typeof m.parent === 'number' ? ids[m.parent] : m.parent;
      ids.push(await insertMovement(tx, o, account, importId, { ...m, parent: parent ?? null }));
    }
    return ids;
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

describe('schema', () => {
  it('le migrazioni creano 72 tabelle', async () => {
    const [{ n }] = await sql`select count(*)::int as n from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`;
    expect(n).toBeGreaterThanOrEqual(72);
  });
});

describe('tipo del conto', () => {
  it('i conti di prima sono bancari; l\'IBAN è obbligatorio per la banca e vietato per PayPal', async () => {
    const [row] = await sql`
      insert into bank_accounts (organization_id, name, iban, created_by) values (${A.org}, 'Conto', ${nextIban()}, ${A.user})
      returning kind, provider_account_ref`;
    expect(row).toMatchObject({ kind: 'bank', provider_account_ref: null });
    await expect(sql`insert into bank_accounts (organization_id, name, created_by) values (${A.org}, 'Senza IBAN', ${A.user})`).rejects.toMatchObject({
      constraint_name: 'bank_accounts_kind_ck',
    });
    await expect(sql`
      insert into bank_accounts (organization_id, name, kind, iban, created_by) values (${A.org}, 'PayPal', 'paypal', ${nextIban()}, ${A.user})`,
    ).rejects.toMatchObject({ constraint_name: 'bank_accounts_kind_ck' });
    await expect(sql`
      insert into bank_accounts (organization_id, name, kind, created_by) values (${A.org}, 'Altro', 'stripe', ${A.user})`,
    ).rejects.toMatchObject({ constraint_name: 'bank_accounts_kind_ck' });
    // l'identificativo PayPal solo per PayPal
    await expect(sql`
      insert into bank_accounts (organization_id, name, iban, provider_account_ref, created_by)
      values (${A.org}, 'Conto', ${nextIban()}, 'ABCDE12345', ${A.user})`).rejects.toMatchObject({ constraint_name: 'bank_accounts_kind_ck' });
  });

  it('nome unico tra i conti PayPal (maiuscole e spazi ai bordi non contano); in un\'altra azienda ammesso', async () => {
    await paypalAccount(A, 'PayPal aziendale');
    await expect(paypalAccount(A, '  paypal AZIENDALE ')).rejects.toMatchObject({ code: '23505', constraint_name: 'bank_accounts_paypal_name_uq' });
    await expect(paypalAccount(B, 'PayPal aziendale')).resolves.toBeTypeOf('string');
    // un conto bancario con lo stesso nome non conta
    await expect(sql`
      insert into bank_accounts (organization_id, name, iban, created_by) values (${A.org}, 'PayPal aziendale', ${nextIban()}, ${A.user})`,
    ).resolves.toBeDefined();
  });

  it('identificativo del conto commerciante: lettere maiuscole e cifre, unico tra i conti PayPal', async () => {
    await expect(paypalAccount(A, undefined, 'mario@example.test')).rejects.toMatchObject({ constraint_name: 'bank_accounts_provider_ref_ck' });
    await expect(paypalAccount(A, undefined, 'abc12345')).rejects.toMatchObject({ constraint_name: 'bank_accounts_provider_ref_ck' });
    await expect(paypalAccount(A, undefined, 'AB1')).rejects.toMatchObject({ constraint_name: 'bank_accounts_provider_ref_ck' });
    await paypalAccount(A, undefined, 'MERCHANT123A');
    await expect(paypalAccount(A, undefined, 'MERCHANT123A')).rejects.toMatchObject({ code: '23505', constraint_name: 'bank_accounts_paypal_ref_uq' });
  });

  it('il tipo non cambia dopo la creazione; l\'identificativo è fisso dopo il primo caricamento', async () => {
    const account = await paypalAccount(A, undefined, 'FIXEDREF001');
    await expect(sql`update bank_accounts set kind = 'bank', iban = ${nextIban()}, provider_account_ref = null where id = ${account}`).rejects.toMatchObject({
      code: '23001',
    });
    await sql`update bank_accounts set provider_account_ref = 'FIXEDREF002' where id = ${account}`;
    await upload(A, account, [{ amount: '5.00' }]);
    await expect(sql`update bank_accounts set provider_account_ref = 'FIXEDREF003' where id = ${account}`).rejects.toMatchObject({ code: '23001' });
    await sql`update bank_accounts set name = 'PayPal rinominato', active = false where id = ${account}`;
  });
});

describe('caricamenti', () => {
  it('il CAMT.053 si carica solo su un conto bancario', async () => {
    const account = await paypalAccount(A);
    await expect(sql`
      insert into bank_statement_imports (organization_id, account_id, file_name, file_sha256, statement_index, statement_count,
        camt_version, period_from, period_to, opening_balance, closing_balance, entries_read, entries_new, entries_existing,
        pending_skipped, uploaded_by)
      values (${A.org}, ${account}, 'e.xml', ${sha()}, 0, 1, '001.02', '2026-10-01', '2026-10-31', 0, 0, 0, 0, 0, 0, ${A.user})`,
    ).rejects.toThrow(/bank_statement_imports_camt_kind/);
    const bank = await bankAccount(A);
    await sql`
      insert into bank_statement_imports (organization_id, account_id, file_name, file_sha256, statement_index, statement_count,
        camt_version, period_from, period_to, opening_balance, closing_balance, entries_read, entries_new, entries_existing,
        pending_skipped, uploaded_by)
      values (${A.org}, ${bank}, 'e.xml', ${sha()}, 0, 1, '001.02', '2026-10-01', '2026-10-31', 0, 0, 0, 0, 0, 0, ${A.user})`;
  });

  it('righe saltate per motivo e per stato: oggetti di conteggi positivi; vuoti per il CAMT.053', async () => {
    const account = await paypalAccount(A);
    const profileId = await csvProfile(A, account);
    const ok = await insertCsvImport(sql, A, account, profileId, {
      skippedRows: { STATUS_NOT_COMPLETED: 2, FOREIGN_CURRENCY_NOT_CONVERTED: 1 },
      skippedStatuses: { 'In sospeso': 2 },
    });
    expect(ok).toBeTypeOf('string');
    const bad = (rows: Record<string, unknown>, statuses: Record<string, unknown> = {}) =>
      expect(insertCsvImport(sql, A, account, profileId, { skippedRows: rows, skippedStatuses: statuses })).rejects.toMatchObject({
        constraint_name: 'bank_statement_imports_skipped_ck',
      });
    await bad({ status_not_completed: 1 });
    await bad({ STATUS_NOT_COMPLETED: 0 });
    await bad({ STATUS_NOT_COMPLETED: -1 });
    await bad({ STATUS_NOT_COMPLETED: 1.5 });
    await bad({ STATUS_NOT_COMPLETED: '1' });
    await bad({}, { '   ': 1 });
    await bad({}, { ['x'.repeat(121)]: 1 });
    await expect(sql`
      insert into bank_statement_imports (organization_id, account_id, file_name, file_sha256, statement_index, statement_count,
        period_from, period_to, entries_read, entries_new, entries_existing, pending_skipped, uploaded_by, format, profile_id, skipped_rows)
      values (${A.org}, ${account}, 'a.csv', ${sha()}, 0, 1, '2026-10-01', '2026-10-31', 0, 0, 0, 0, ${A.user}, 'csv', ${profileId}, '[]'::jsonb)`,
    ).rejects.toMatchObject({ constraint_name: 'bank_statement_imports_skipped_ck' });
    const bank = await bankAccount(A);
    await expect(sql`
      insert into bank_statement_imports (organization_id, account_id, file_name, file_sha256, statement_index, statement_count,
        camt_version, period_from, period_to, opening_balance, closing_balance, entries_read, entries_new, entries_existing,
        pending_skipped, uploaded_by, skipped_rows)
      values (${A.org}, ${bank}, 'e.xml', ${sha()}, 0, 1, '001.02', '2026-10-01', '2026-10-31', 0, 0, 0, 0, 0, 0, ${A.user},
              '{"STATUS_NOT_COMPLETED": 1}'::jsonb)`,
    ).rejects.toMatchObject({ constraint_name: 'bank_statement_imports_skipped_ck' });
  });

  it('saldi dal saldo progressivo del file (`file`) ammessi solo per CSV ed Excel', async () => {
    const account = await paypalAccount(A);
    const profileId = await csvProfile(A, account);
    const bank = await bankAccount(A);
    const insert = (declared: string, format: 'csv' | 'camt053') =>
      format === 'csv'
        ? sql`
          insert into bank_statement_imports (organization_id, account_id, file_name, file_sha256, statement_index, statement_count,
            period_from, period_to, opening_balance, closing_balance, declared_balances, entries_read, entries_new, entries_existing,
            pending_skipped, uploaded_by, format, profile_id)
          values (${A.org}, ${account}, 'a.csv', ${sha()}, 0, 1, '2026-10-01', '2026-10-31', 100, 27.75, ${declared}, 0, 0, 0, 0,
                  ${A.user}, 'csv', ${profileId})`
        : sql`
          insert into bank_statement_imports (organization_id, account_id, file_name, file_sha256, statement_index, statement_count,
            camt_version, period_from, period_to, opening_balance, closing_balance, declared_balances, entries_read, entries_new,
            entries_existing, pending_skipped, uploaded_by)
          values (${A.org}, ${bank}, 'e.xml', ${sha()}, 0, 1, '001.02', '2026-10-01', '2026-10-31', 0, 0, ${declared},
                  0, 0, 0, 0, ${A.user})`;
    await expect(insert('file', 'csv')).resolves.toBeDefined();
    await expect(insert('progressivo', 'csv')).rejects.toMatchObject({ constraint_name: 'bank_statement_imports_format_ck' });
    await expect(insert('file', 'camt053')).rejects.toMatchObject({ constraint_name: 'bank_statement_imports_format_ck' });
  });
});

describe('movimenti: commissioni, valuta d\'origine, riferimenti', () => {
  it('commissione collegata al lordo dello stesso conto; la somma torna col netto', async () => {
    const account = await paypalAccount(A);
    const [gross, fee] = await upload(A, account, [
      { amount: '100.00', providerTransactionId: '1AB23456CD789012E', dedup: 'txid:1AB23456CD789012E', providerType: 'Pagamento Express Checkout' },
      { amount: '-3.75', kind: 'fee', parent: 0, dedup: 'txid:1AB23456CD789012E:fee', providerTransactionId: '1AB23456CD789012E' },
    ]);
    const [row] = await sql`select entry_kind, parent_transaction_id from bank_transactions where id = ${fee}`;
    expect(row).toMatchObject({ entry_kind: 'fee', parent_transaction_id: gross });
    const [{ net }] = await sql`select sum(amount)::text as net from bank_transactions where account_id = ${account}`;
    expect(net).toBe('96.25');
  });

  it('una commissione senza lordo, di un altro conto o collegata a un\'altra commissione è rifiutata', async () => {
    const account = await paypalAccount(A);
    const other = await paypalAccount(A);
    await expect(upload(A, account, [{ amount: '-1.00', kind: 'fee' }])).rejects.toMatchObject({ constraint_name: 'bank_transactions_entry_kind_ck' });
    await expect(upload(A, account, [{ amount: '5.00', parent: null, kind: 'transaction', dedup: hashKey() }, { amount: '-1.00', parent: 0 }])).rejects.toMatchObject({
      constraint_name: 'bank_transactions_entry_kind_ck',
    });
    const [grossOther] = await upload(A, other, [{ amount: '50.00' }]);
    await expect(upload(A, account, [{ amount: '-1.00', kind: 'fee', parent: grossOther }])).rejects.toMatchObject({
      code: '23503',
      constraint_name: 'bank_transactions_parent_fkey',
    });
    await expect(upload(A, account, [{ amount: '20.00' }, { amount: '-1.00', kind: 'fee', parent: 0 }, { amount: '-0.50', kind: 'fee', parent: 1 }])).rejects.toThrow(
      /bank_transactions_fee_parent/,
    );
  });

  it('valuta d\'origine: entrambi o nessuno, mai EUR, importo diverso da zero', async () => {
    const account = await paypalAccount(A);
    await upload(A, account, [{ amount: '-9.20', originalAmount: '-10.00', originalCurrency: 'USD', providerType: 'Conversione di valuta generica' }]);
    const bad = (originalAmount: string | null, originalCurrency: string | null) =>
      expect(upload(A, account, [{ amount: '-9.20', originalAmount, originalCurrency }])).rejects.toMatchObject({
        constraint_name: 'bank_transactions_original_ck',
      });
    await bad('-10.00', null);
    await bad(null, 'USD');
    await bad('-10.00', 'EUR');
    await bad('0', 'USD');
    await bad('-10.00', 'usd');
  });

  it('riferimenti PayPal e chiave `txid:`', async () => {
    const account = await paypalAccount(A);
    await upload(A, account, [{ amount: '1.00', dedup: 'txid:9XY', providerTransactionId: '9XY', providerReferenceId: '8ZZ' }]);
    await upload(A, account, [{ amount: '-1.00', kind: 'transaction', dedup: 'txid:9XZ:fee' }]);
    const badKey = (dedup: string) => expect(upload(A, account, [{ amount: '1.00', dedup }])).rejects.toMatchObject({ constraint_name: 'bank_transactions_dedup_key_ck' });
    await badKey('txid:');
    await badKey('txid:a b');
    await badKey('txid:a:b');
    await badKey('txid:a:tax');
    const badProvider = (m: Partial<MovementOptions>) =>
      expect(upload(A, account, [{ amount: '1.00', ...m }])).rejects.toMatchObject({ constraint_name: 'bank_transactions_provider_ck' });
    await badProvider({ providerTransactionId: 'con spazio' });
    await badProvider({ providerReferenceId: 'a:b' });
    await badProvider({ providerType: '  ' });
    await badProvider({ providerType: 'x'.repeat(121) });
    // la stessa chiave nello stesso conto non entra due volte
    await expect(upload(A, account, [{ amount: '1.00', dedup: 'txid:9XY' }])).rejects.toMatchObject({ constraint_name: 'bank_transactions_dedup_uq' });
  });

  it('i movimenti restano immutabili anche con i campi nuovi', async () => {
    const account = await paypalAccount(A);
    const [id] = await upload(A, account, [{ amount: '2.00' }]);
    await expect(sql`update bank_transactions set provider_type = 'x' where id = ${id}`).rejects.toThrow(/non si modifica né si cancella/);
  });
});

describe('giroconti', () => {
  let bank: string;
  let paypal: string;

  beforeAll(async () => {
    bank = await bankAccount(A);
    paypal = await paypalAccount(A);
  });

  async function pair(amount = '200.00'): Promise<{ out: string; in: string }> {
    const [out] = await upload(A, bank, [{ amount: `-${amount}` }]);
    const [incoming] = await upload(A, paypal, [{ amount }]);
    return { out: out as string, in: incoming as string };
  }

  function insertTransfer(
    p: { out: string; in: string },
    options: Partial<{ amount: string; status: string; reason: string | null; outAccount: string; inAccount: string; org: Org; by: string }> = {},
  ) {
    const o = options.org ?? A;
    return sql`
      insert into internal_transfers (organization_id, outgoing_transaction_id, outgoing_account_id, incoming_transaction_id,
        incoming_account_id, amount, status, discard_reason, created_by)
      values (${o.org}, ${p.out}, ${options.outAccount ?? bank}, ${p.in}, ${options.inAccount ?? paypal}, ${options.amount ?? '200.00'},
              ${options.status ?? 'confirmed'}, ${options.reason ?? null}, ${options.by ?? o.user})
      returning id`;
  }

  it('una conferma tra due conti dell\'azienda, uscita e entrata dello stesso importo', async () => {
    const p = await pair();
    const [row] = await insertTransfer(p);
    expect(row?.id).toBeTypeOf('string');
  });

  it('importo, segno, conti, commissioni e valuta controllati', async () => {
    const p = await pair('150.00');
    await expect(insertTransfer(p, { amount: '149.99' })).rejects.toThrow(/stesso importo/);
    await expect(insertTransfer({ out: p.in, in: p.out }, { outAccount: paypal, inAccount: bank, amount: '150.00' })).rejects.toThrow(/uscita e uno in entrata/);
    // il guardiano parla prima del CHECK dell'importo positivo
    await expect(insertTransfer(p, { amount: '-150.00' })).rejects.toThrow(/stesso importo/);
    // stesso conto
    const [a, b] = await upload(A, bank, [{ amount: '-30.00' }, { amount: '30.00' }]);
    await expect(insertTransfer({ out: a as string, in: b as string }, { outAccount: bank, inAccount: bank, amount: '30.00' })).rejects.toMatchObject({
      constraint_name: 'internal_transfers_accounts_ck',
    });
    // conto sbagliato per il movimento ⇒ chiave esterna composta
    await expect(insertTransfer(p, { outAccount: paypal, inAccount: bank, amount: '150.00' })).rejects.toMatchObject({ code: '23503' });
    // una commissione non è un giroconto
    const [, fee] = await upload(A, paypal, [{ amount: '40.00' }, { amount: '-40.00', kind: 'fee', parent: 0 }]);
    const [incoming] = await upload(A, bank, [{ amount: '40.00' }]);
    await expect(insertTransfer({ out: fee as string, in: incoming as string }, { outAccount: paypal, inAccount: bank, amount: '40.00' })).rejects.toThrow(
      /commissione non è un giroconto/,
    );
  });

  it('movimenti di un\'altra azienda ⇒ chiave esterna composta; autore della stessa azienda', async () => {
    const p = await pair('77.00');
    await expect(insertTransfer(p, { org: B, amount: '77.00' })).rejects.toMatchObject({ code: '23503' });
    await expect(insertTransfer(p, { by: B.user, amount: '77.00' })).rejects.toMatchObject({ constraint_name: 'internal_transfers_created_by_fkey' });
  });

  it('un movimento in al più un giroconto confermato, su ciascun lato', async () => {
    const p = await pair('60.00');
    const [incoming2] = await upload(A, paypal, [{ amount: '60.00' }]);
    const [out2] = await upload(A, bank, [{ amount: '-60.00' }]);
    await insertTransfer(p, { amount: '60.00' });
    await expect(insertTransfer({ out: p.out, in: incoming2 as string }, { amount: '60.00' })).rejects.toMatchObject({
      code: '23505',
      constraint_name: 'internal_transfers_outgoing_confirmed_uq',
    });
    await expect(insertTransfer({ out: out2 as string, in: p.in }, { amount: '60.00' })).rejects.toMatchObject({
      code: '23505',
      constraint_name: 'internal_transfers_incoming_confirmed_uq',
    });
  });

  it('due conferme in corsa dello stesso movimento: una sola entra', async () => {
    const p = await pair('61.00');
    const [incoming2] = await upload(A, paypal, [{ amount: '61.00' }]);
    const results = await Promise.allSettled([insertTransfer(p, { amount: '61.00' }), insertTransfer({ out: p.out, in: incoming2 as string }, { amount: '61.00' })]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });

  it('scarto: una volta per coppia, col motivo facoltativo; non vale come conferma', async () => {
    const p = await pair('80.00');
    await insertTransfer(p, { amount: '80.00', status: 'discarded', reason: 'Sono due operazioni diverse' });
    await expect(insertTransfer(p, { amount: '80.00', status: 'discarded' })).rejects.toMatchObject({ constraint_name: 'internal_transfers_discarded_uq' });
    await expect(insertTransfer(p, { amount: '80.00', status: 'confirmed', reason: 'motivo' })).rejects.toMatchObject({
      constraint_name: 'internal_transfers_discard_reason_ck',
    });
    // il proprietario può comunque confermare la coppia scartata
    await insertTransfer(p, { amount: '80.00' });
  });

  it('nasce confermato o scartato; l\'unica modifica è l\'annullamento di una conferma, con autore e motivo; nessuna cancellazione', async () => {
    const p = await pair('90.00');
    await expect(insertTransfer(p, { amount: '90.00', status: 'cancelled' })).rejects.toThrow(/nasce confermato o scartato/);
    const [row] = await insertTransfer(p, { amount: '90.00' });
    const id = row?.id as string;
    await expect(sql`update internal_transfers set amount = 91 where id = ${id}`).rejects.toThrow(/si annulla solo un giroconto confermato|non si modifica/);
    await expect(sql`update internal_transfers set status = 'cancelled' where id = ${id}`).rejects.toMatchObject({ constraint_name: 'internal_transfers_status_ck' });
    await expect(sql`update internal_transfers set status = 'cancelled', cancelled_by = ${A.user}, cancel_reason = '  ' where id = ${id}`).rejects.toMatchObject({
      constraint_name: 'internal_transfers_cancel_reason_ck',
    });
    await expect(sql`update internal_transfers set status = 'cancelled', cancelled_by = ${B.user}, cancel_reason = 'errore' where id = ${id}`).rejects.toMatchObject({
      constraint_name: 'internal_transfers_cancelled_by_fkey',
    });
    await expect(
      sql`update internal_transfers set status = 'cancelled', cancelled_by = ${A.user}, cancel_reason = 'errore', created_at = now() - interval '1 day' where id = ${id}`,
    ).rejects.toThrow(/non si modifica/);
    const [cancelled] = await sql`
      update internal_transfers set status = 'cancelled', cancelled_by = ${A.user}, cancel_reason = 'Confermato per sbaglio'
      where id = ${id} returning cancelled_at`;
    expect(cancelled?.cancelled_at).toBeInstanceOf(Date);
    await expect(sql`update internal_transfers set status = 'confirmed', cancelled_by = null, cancelled_at = null, cancel_reason = null where id = ${id}`).rejects.toThrow(
      /si annulla solo un giroconto confermato/,
    );
    await expect(sql`delete from internal_transfers where id = ${id}`).rejects.toThrow(/non si cancella/);
    // annullato: la stessa coppia si può confermare di nuovo
    await insertTransfer(p, { amount: '90.00' });
    // uno scarto non si annulla
    const q = await pair('95.00');
    const [discarded] = await insertTransfer(q, { amount: '95.00', status: 'discarded' });
    await expect(
      sql`update internal_transfers set status = 'cancelled', cancelled_by = ${A.user}, cancel_reason = 'x' where id = ${discarded?.id as string}`,
    ).rejects.toThrow(/si annulla solo un giroconto confermato/);
  });
});
