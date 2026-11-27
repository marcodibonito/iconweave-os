import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { composeManagementYear, composeOpenPositions, monthCoverage, monthEndBalances } from '@iconweave/core';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, insertCategoryVatRate, loadManagementFacts, readCategoryVatRateHistory, readLatestCategoryVatRates } from '../src/index.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Bilancio gestionale (migrazione 0059 e letture), su PostgreSQL reale: aliquote presunte per categoria in sola aggiunta
// con le versioni in fila (aliquota tra quelle ammesse, motivo facoltativo, categoria e autore della stessa azienda);
// fatti del bilancio letti nella stessa transazione di sola lettura e composti senza doppioni (abbinamento parziale,
// giroconto, spesa a mano col movimento), copertura e saldi dai caricamenti, residui aperti; isolamento tra aziende.
// Dati inventati.

let testDb: TestDatabase;
let sql: postgres.Sql;
let closeDb: () => Promise<void>;
let drizzle: ReturnType<typeof createDatabase>['db'];

interface Org {
  org: string;
  user: string;
  client: string;
  supplier: string;
  account: string;
  account2: string;
}
let A: Org;
let B: Org;

const sha = () => createHash('sha256').update(randomBytes(16)).digest('hex');
let ibanCounter = 10;
const nextIban = () => `IT${String(ibanCounter++).padStart(2, '0')}C0000000000000000${String(ibanCounter).padStart(6, '0')}`;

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
    amount: { mode: 'single', amount: { kind: 'header', header: 'Importo' } },
    description: null,
    counterparty: null,
    reference: null,
  },
};

async function newOrg(name: string): Promise<Org> {
  const [{ id: org }] = await sql`insert into organizations (name) values (${name}) returning id`;
  const [{ id: user }] = await sql`
    insert into users (organization_id, email, full_name) values (${org}, ${`${randomBytes(4).toString('hex')}@example.test`}, 'Prova')
    returning id`;
  const [{ id: client }] = await sql`insert into clients (organization_id, kind, name) values (${org}, 'company', 'Cliente Prova') returning id`;
  const [{ id: supplier }] = await sql`insert into suppliers (organization_id, kind, name) values (${org}, 'supplier', 'Fornitore Prova') returning id`;
  const account = await bankAccount(org, user);
  const account2 = await bankAccount(org, user);
  return { org, user, client, supplier, account, account2 };
}

async function bankAccount(org: string, user: string): Promise<string> {
  const [row] = await sql`insert into bank_accounts (organization_id, name, iban, created_by) values (${org}, ${`Conto ${ibanCounter}`}, ${nextIban()}, ${user}) returning id`;
  await sql`
    insert into bank_import_profiles (organization_id, account_id, format, version, config, created_by)
    values (${org}, ${row.id}, 'csv', 1, ${sql.json(CSV_CONFIG as postgres.JSONValue)}, ${user})`;
  return row.id;
}

interface StatementInput {
  account: string;
  from: string;
  to: string;
  opening?: string;
  closing?: string;
  movements: { date: string; amount: string; kind?: 'transaction' | 'fee' }[];
}

/** Un caricamento CSV con i suoi movimenti (saldi facoltativi), in una transazione; restituisce gli id dei movimenti. */
async function statement(o: Org, input: StatementInput): Promise<string[]> {
  return sql.begin(async (tx) => {
    const [profile] = await tx`select id from bank_import_profiles where organization_id = ${o.org} and account_id = ${input.account} and format = 'csv'`;
    const balances = input.closing !== undefined;
    const [imp] = await tx`
      insert into bank_statement_imports (
        organization_id, account_id, file_name, file_sha256, statement_index, statement_count, period_from, period_to,
        opening_balance, closing_balance, declared_balances,
        entries_read, entries_new, entries_existing, pending_skipped, uploaded_by, format, profile_id)
      values (${o.org}, ${input.account}, 'estratto.csv', ${sha()}, 0, 1, ${input.from}, ${input.to},
              ${balances ? (input.opening ?? '0.00') : null}, ${balances ? (input.closing as string) : null}, ${balances ? 'both' : null},
              ${input.movements.length}, ${input.movements.length}, 0, 0, ${o.user}, 'csv', ${profile.id})
      returning id`;
    const ids: string[] = [];
    for (const m of input.movements) {
      const [row] = await tx`
        insert into bank_transactions (organization_id, account_id, import_id, booking_date, amount, direction, dedup_key, entry_kind)
        values (${o.org}, ${input.account}, ${imp.id}, ${m.date}, ${m.amount}, ${m.amount.startsWith('-') ? 'outgoing' : 'incoming'},
          ${`hash:${sha()}`}, ${m.kind ?? 'transaction'})
        returning id`;
      ids.push(row.id);
    }
    return ids;
  });
}

interface InvoiceInput {
  direction: 'issued' | 'received';
  type?: 'invoice' | 'credit_note';
  issueDate?: string;
  net: string;
  vat?: string;
  category?: string | null;
  installments?: { amount: string; due: string; status?: 'paid' | 'not_paid' | 'reversed' }[];
  missing?: boolean;
}

/** Una fattura con le sue rate; restituisce la fattura e le rate. */
async function invoice(o: Org, input: InvoiceInput): Promise<{ id: string; installments: string[] }> {
  const vat = input.vat ?? '0.00';
  const total = ((Math.round(Number(input.net) * 100) + Math.round(Number(vat) * 100)) / 100).toFixed(2);
  const [row] = await sql`
    insert into invoices ${sql({
      organization_id: o.org,
      direction: input.direction,
      document_type: input.type ?? 'invoice',
      fic_document_id: randomUUID(),
      number: `F${randomBytes(2).toString('hex')}`,
      issue_date: input.issueDate ?? '2026-03-01',
      net_amount: input.net,
      vat_amount: vat,
      total_amount: total,
      currency: 'EUR',
      source_hash: 'h',
      missing_since: input.missing ? new Date() : null,
      category: input.direction === 'received' ? (input.category ?? null) : null,
      ...(input.direction === 'issued' ? { client_id: o.client } : { supplier_id: o.supplier }),
    })} returning id`;
  const installments: string[] = [];
  for (const item of input.installments ?? [{ amount: total, due: '2026-03-31' }]) {
    const status = item.status ?? 'not_paid';
    const [p] = await sql`
      insert into invoice_payments ${sql({
        organization_id: o.org,
        invoice_id: row.id,
        fic_payment_id: randomUUID(),
        due_date: item.due,
        amount: item.amount,
        currency: 'EUR',
        status,
        paid_on: status === 'paid' ? item.due : null,
        source_hash: 'h',
      })} returning id`;
    installments.push(p.id);
  }
  return { id: row.id, installments };
}

async function match(o: Org, allocations: { tx: string; pay: string; amount: string }[]): Promise<void> {
  await sql.begin(async (tx) => {
    const [m] = await tx`insert into payment_matches (organization_id, confirmed_by) values (${o.org}, ${o.user}) returning id`;
    for (const a of allocations) {
      await tx`
        insert into payment_match_allocations (organization_id, match_id, bank_transaction_id, invoice_payment_id, amount, currency)
        values (${o.org}, ${m.id}, ${a.tx}, ${a.pay}, ${a.amount}, 'EUR')`;
    }
  });
}

async function category(o: Org, name: string): Promise<string> {
  const [row] = await sql`insert into fic_expense_categories (organization_id, name) values (${o.org}, ${name}) returning id`;
  return row.id;
}

async function classify(o: Org, tx: string, input: { kind: 'expense' | 'not_expense'; category?: string; reason?: string }) {
  await sql`
    insert into bank_transaction_classifications ${sql({
      organization_id: o.org,
      bank_transaction_id: tx,
      version: 1,
      kind: input.kind,
      category_id: input.category ?? null,
      reason: input.reason ?? null,
      created_by: o.user,
    })}`;
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 4, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 1 });
  closeDb = connection.close;
  drizzle = connection.db;
  A = await newOrg('Azienda A');
  B = await newOrg('Azienda B');
});

afterAll(async () => {
  await sql?.end();
  await closeDb?.();
  await testDb?.drop();
});

describe('aliquote presunte per categoria (0059)', () => {
  const insert = (o: Org, cat: string, version: number, rate: string | number, reason: string | null = null, user = o.user) =>
    sql`insert into expense_category_vat_rates (organization_id, category_id, version, vat_rate, reason, created_by)
        values (${o.org}, ${cat}, ${version}, ${rate}, ${reason}, ${user}) returning id`;

  it('versioni in fila per categoria, vale l’ultima; aliquote solo tra quelle ammesse', async () => {
    const cat = await category(A, 'Servizi bancari');
    await insert(A, cat, 1, 22);
    await expect(insert(A, cat, 3, 0)).rejects.toThrow(/expense_category_vat_rates_version/);
    await expect(insert(A, cat, 1, 0)).rejects.toThrow(/expense_category_vat_rates_version/);
    await insert(A, cat, 2, 0, 'Esenti, art. 10');
    await expect(insert(A, cat, 3, 3)).rejects.toThrow(/expense_category_vat_rates_rate_ck/);
    await expect(insert(A, cat, 3, 21.5)).rejects.toThrow(/expense_category_vat_rates_rate_ck/);
    await expect(insert(A, cat, 3, 10, '  ')).rejects.toThrow(/expense_category_vat_rates_reason_ck/);
    await expect(insert(A, cat, 3, 10, 'x'.repeat(501))).rejects.toThrow(/expense_category_vat_rates_reason_ck/);
    for (const rate of [10, 5, 4, 22]) {
      const [{ next }] = await sql`select max(version) + 1 as next from expense_category_vat_rates where category_id = ${cat}`;
      await insert(A, cat, Number(next), rate);
    }
    const history = await readCategoryVatRateHistory(drizzle, A.org, cat);
    expect(history.map((row) => [row.version, row.vatRate])).toEqual([
      [6, '22'],
      [5, '4'],
      [4, '5'],
      [3, '10'],
      [2, '0'],
      [1, '22'],
    ]);
    expect(history[4]?.reason).toBe('Esenti, art. 10');
    const latest = await readLatestCategoryVatRates(drizzle, A.org);
    expect(latest.find((row) => row.categoryId === cat)?.vatRate).toBe('22');
  });

  it('sola aggiunta: nessuna modifica né cancellazione', async () => {
    const cat = await category(A, 'Cancelleria varia');
    const [row] = await insert(A, cat, 1, 22);
    await expect(sql`update expense_category_vat_rates set vat_rate = 10 where id = ${row.id}`).rejects.toThrow(/non si modifica/);
    await expect(sql`delete from expense_category_vat_rates where id = ${row.id}`).rejects.toThrow(/non si modifica/);
  });

  it('categoria e autore della stessa azienda (chiavi esterne composte)', async () => {
    const catB = await category(B, 'Di B');
    await expect(insert(A, catB, 1, 22)).rejects.toThrow(/expense_category_vat_rates_category_fkey/);
    const catA = await category(A, 'Di A');
    await expect(insert(A, catA, 1, 22, null, B.user)).rejects.toThrow(/expense_category_vat_rates_created_by_fkey/);
    const saved = await insertCategoryVatRate(drizzle, { organizationId: A.org, categoryId: catA, version: 1, vatRate: '10', reason: null, createdBy: A.user });
    expect(saved).toMatchObject({ version: 1, vatRate: '10', reason: null });
    expect(await readCategoryVatRateHistory(drizzle, B.org, catA)).toEqual([]);
  });
});

describe('fatti del bilancio', () => {
  it('competenza e cassa sugli stessi dati, senza doppioni; copertura, saldi e residui; isolamento', async () => {
    const o = await newOrg('Azienda bilancio');
    const viaggi = await category(o, 'Viaggi');
    const banca = await category(o, 'Banca');
    await insertCategoryVatRate(drizzle, { organizationId: o.org, categoryId: banca, version: 1, vatRate: '0', reason: 'Esenti', createdBy: o.user });

    // fatture: emessa da 500 (rata aperta in parte incassata), nota di credito emessa da 100, emessa stornata, ricevuta da 200 + 44
    const sale = await invoice(o, { direction: 'issued', net: '500.00', installments: [{ amount: '500.00', due: '2026-03-31' }] });
    await invoice(o, { direction: 'issued', type: 'credit_note', net: '100.00', installments: [{ amount: '100.00', due: '2026-12-31' }] });
    await invoice(o, { direction: 'issued', net: '999.00', installments: [{ amount: '999.00', due: '2026-03-31', status: 'reversed' }] });
    const purchase = await invoice(o, { direction: 'received', net: '200.00', vat: '44.00', category: 'Software', installments: [{ amount: '244.00', due: '2026-03-15' }] });

    // gennaio–marzo sul primo conto con i saldi; il secondo conto solo marzo, senza saldi
    const [incasso, pagamento, canone, taxi, giroOut, nonSpesa, libero] = await statement(o, {
      account: o.account,
      from: '2026-01-01',
      to: '2026-03-31',
      opening: '1000.00',
      closing: '1346.00',
      movements: [
        { date: '2026-03-05', amount: '610.00' },
        { date: '2026-03-10', amount: '-300.00' },
        { date: '2026-02-01', amount: '-10.00' },
        { date: '2026-03-12', amount: '-61.00' },
        { date: '2026-03-20', amount: '-1000.00' },
        { date: '2026-01-15', amount: '-50.00' },
        { date: '2026-01-20', amount: '-43.00' },
      ],
    });
    const [giroIn] = await statement(o, { account: o.account2, from: '2026-03-01', to: '2026-03-31', movements: [{ date: '2026-03-20', amount: '1000.00' }] });
    await match(o, [{ tx: incasso as string, pay: sale.installments[0] as string, amount: '500.00' }]);
    await match(o, [{ tx: pagamento as string, pay: purchase.installments[0] as string, amount: '244.00' }]);
    await classify(o, canone as string, { kind: 'expense', category: banca });
    await classify(o, nonSpesa as string, { kind: 'not_expense', reason: 'Prelievo del socio' });
    await sql`
      insert into manual_expenses (organization_id, spent_on, amount, counterparty, category_id, description, receipt_number,
        bank_transaction_id, created_by)
      values (${o.org}, '2026-03-12', '61.00', 'Taxi', ${viaggi}, 'Corsa', '45', ${taxi}, ${o.user})`;
    await sql`
      insert into internal_transfers (organization_id, outgoing_transaction_id, outgoing_account_id, incoming_transaction_id,
        incoming_account_id, amount, currency, status, created_by)
      values (${o.org}, ${giroOut}, ${o.account}, ${giroIn}, ${o.account2}, '1000.00', 'EUR', 'confirmed', ${o.user})`;
    // dati di un'altra azienda nello stesso periodo: non devono comparire
    await statement(B, { account: B.account, from: '2026-03-01', to: '2026-03-31', closing: '5.00', movements: [{ date: '2026-03-05', amount: '777.00' }] });
    await invoice(B, { direction: 'issued', net: '777.00' });

    const facts = await loadManagementFacts(drizzle, o.org, 2026);
    expect(facts.organizationName).toBe('Azienda bilancio');
    expect(facts.categoryRates.get('Banca')).toBe('0');
    const year = composeManagementYear({ year: 2026, ...facts });
    const line = (key: string) => year.cash.lines.find((entry) => entry.key === key)?.total;
    expect(line('matched_issued')).toBe('500.00');
    expect(line('other_income')).toBe('110.00');
    expect(line('matched_received')).toBe('244.00');
    expect(line('unclassified')).toBe('99.00'); // 56 resto del pagamento + 43 libero
    expect(line('expense')).toBe('71.00'); // canone 10 + taxi 61
    expect(line('not_expense')).toBe('50.00');
    expect(year.cash.transferMovements).toBe(2);
    expect(year.cash.net.total).toBe('146.00'); // 610 − (300 + 10 + 61 + 50 + 43)
    expect(year.cash.notExpenseReasons).toEqual([expect.objectContaining({ name: 'Prelievo del socio', total: '50.00' })]);
    // ricavi 500 − 100, stornata esclusa; costi: 200 vero + canone 10 al 0% + taxi 61/1,22 = 50
    expect(year.competence.revenue.total).toBe('400.00');
    expect(year.competence.excluded.issuedReversed).toBe(1);
    expect(year.competence.costs.total).toBe('260.00');
    expect(year.competence.presumed).toEqual({ lines: 2, ownerRate: 1, defaultRate: 1, fee: 0 });
    expect(year.unclassifiedOutflows.total).toBe('99.00');

    // copertura: il primo conto da gennaio a marzo, il secondo solo marzo; aprile scoperto per entrambi
    const [first, second] = facts.accounts;
    expect(facts.accounts).toHaveLength(2);
    expect(monthCoverage(first?.statements ?? [], 2026, 2, '2026-11-27')).toBe('covered');
    expect(monthCoverage(second?.statements ?? [], 2026, 2, '2026-11-27')).toBe('none');
    expect(monthCoverage(second?.statements ?? [], 2026, 3, '2026-11-27')).toBe('covered');
    expect(monthCoverage(first?.statements ?? [], 2026, 4, '2026-11-27')).toBe('none');

    // saldi: fine gennaio = 1346 − (movimenti di febbraio e marzo) = 1346 − (−10 + 610 − 300 − 61 − 1000) = 2107
    const balances = monthEndBalances(
      facts.accounts.map((account) => ({ accountId: account.id, statements: account.statements.map((s) => ({ importId: s.importId, periodFrom: s.from, periodTo: s.to, closingBalance: s.closingBalance, uploadedAt: s.uploadedAt })), daily: facts.daily.get(account.id) ?? [] })),
      2026,
      '2026-11-27',
    );
    const firstBalances = balances.accounts.find((entry) => entry.accountId === o.account);
    expect(firstBalances?.months[0]?.balance).toBe('2107.00');
    expect(firstBalances?.months[2]?.balance).toBe('1346.00');
    expect(firstBalances?.months[3]).toEqual({ balance: null, reason: 'NO_COVERING_STATEMENT', importId: null });
    expect(balances.total[2]).toEqual({ balance: null, reason: 'NO_COVERING_STATEMENT', missingAccountIds: [o.account2] });

    // residui: emessa aperta 500 (scaduta), nota di credito −100 (non scaduta), stornata esclusa; ricevuta 244 scaduta
    const open = composeOpenPositions(facts.open, '2026-11-27');
    expect(open.receivables).toMatchObject({ open: '400.00', overdue: '500.00', documents: 2 });
    expect(open.payables).toMatchObject({ open: '244.00', overdue: '244.00', documents: 1 });
  });
});
