import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { installmentSituation, movementSituation } from '@iconweave/core';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase } from '../src/index.js';
import {
  INSTALLMENT_SITUATION_SQL,
  MOVEMENT_SITUATION_SQL,
  readPaymentMatchInstallments,
  readPaymentMatchMovements,
} from '../src/payment-matches.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';
import { sql as dsql } from 'drizzle-orm';

// Le situazioni di rate e movimenti calcolate in SQL (riepilogo, filtri, paginazione) sono le stesse delle regole pure
// di core: questa prova costruisce un caso per situazione e le confronta riga per riga. Dati inventati.

let testDb: TestDatabase;
let raw: postgres.Sql;
let handle: ReturnType<typeof createDatabase>;
let org: string;
let user: string;
let client: string;
let account: string;
let account2: string;

const sha = () => createHash('sha256').update(randomBytes(16)).digest('hex');

async function upload(target: string, list: Array<{ amount: string; kind?: 'fee'; parent?: number; originalAmount?: string; originalCurrency?: string }>) {
  const [profile] = await raw`select id from bank_import_profiles where account_id = ${target}`;
  return raw.begin(async (tx) => {
    const [imp] = await tx`
      insert into bank_statement_imports (organization_id, account_id, file_name, file_sha256, statement_index, statement_count,
        period_from, period_to, entries_read, entries_new, entries_existing, pending_skipped, uploaded_by, format, profile_id)
      values (${org}, ${target}, 'e.csv', ${sha()}, 0, 1, '2026-10-01', '2026-10-31', ${list.length}, ${list.length}, 0, 0, ${user}, 'csv', ${profile.id})
      returning id`;
    const ids: string[] = [];
    for (const m of list) {
      const [row] = await tx`
        insert into bank_transactions (organization_id, account_id, import_id, booking_date, amount, direction, dedup_key, entry_kind,
          parent_transaction_id, original_amount, original_currency)
        values (${org}, ${target}, ${imp.id}, '2026-10-10', ${m.amount}, ${m.amount.startsWith('-') ? 'outgoing' : 'incoming'}, ${`hash:${sha()}`},
          ${m.kind ?? 'transaction'}, ${m.parent === undefined ? null : ids[m.parent]}, ${m.originalAmount ?? null}, ${m.originalCurrency ?? null})
        returning id`;
      ids.push(row.id);
    }
    return ids;
  });
}

async function rate(amount: string, status: 'paid' | 'not_paid' | 'reversed' = 'not_paid', options: { removed?: boolean; currency?: string } = {}) {
  const currency = options.currency ?? 'EUR';
  const [invoice] = await raw`
    insert into invoices (organization_id, direction, fic_document_id, number, issue_date, client_id, net_amount, vat_amount, total_amount, currency, source_hash)
    values (${org}, 'issued', ${randomUUID()}, 'F1', '2026-10-01', ${client}, ${amount}, 0, ${amount}, ${currency}, 'h') returning id`;
  const [row] = await raw`
    insert into invoice_payments (organization_id, invoice_id, fic_payment_id, due_date, amount, currency, status, paid_on, source_hash, removed_at)
    values (${org}, ${invoice.id}, ${randomUUID()}, '2026-10-20', ${amount}, ${currency}, ${status}, ${status === 'paid' ? '2026-10-10' : null}, 'h',
      ${options.removed ? new Date() : null})
    returning id`;
  return row.id as string;
}

async function match(allocations: Array<{ tx: string; pay: string; amount: string; currency?: string }>) {
  await raw.begin(async (tx) => {
    const [m] = await tx`insert into payment_matches (organization_id, confirmed_by) values (${org}, ${user}) returning id`;
    for (const a of allocations) {
      await tx`insert into payment_match_allocations (organization_id, match_id, bank_transaction_id, invoice_payment_id, amount, currency)
        values (${org}, ${m.id}, ${a.tx}, ${a.pay}, ${a.amount}, ${a.currency ?? 'EUR'})`;
    }
  });
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  raw = postgres(testDb.url, { max: 2, onnotice: () => undefined });
  handle = createDatabase(testDb.url);
  [{ id: org }] = await raw`insert into organizations (name) values ('Prova') returning id`;
  [{ id: user }] = await raw`insert into users (organization_id, email, full_name) values (${org}, 'prova@example.test', 'Prova') returning id`;
  [{ id: client }] = await raw`insert into clients (organization_id, kind, name) values (${org}, 'company', 'Cliente') returning id`;
  const config = {
    format: 'csv', delimiter: ',', encoding: 'utf-8', headerRow: 1, skipTop: 0, skipBottom: 0, dateFormat: 'dd/mm/yyyy',
    decimalSeparator: ',', thousandsSeparator: '.',
    columns: { bookingDate: { kind: 'header', header: 'Data' }, valueDate: null, amount: { mode: 'single', amount: { kind: 'header', header: 'Importo' } }, description: null, counterparty: null, reference: null },
  };
  for (const iban of ['IT60X0542811101000000123456', 'IT60X0542811101000000654321']) {
    const [row] = await raw`insert into bank_accounts (organization_id, name, iban, created_by) values (${org}, 'Conto', ${iban}, ${user}) returning id`;
    await raw`insert into bank_import_profiles (organization_id, account_id, format, version, config, created_by)
      values (${org}, ${row.id}, 'csv', 1, ${raw.json(config as postgres.JSONValue)}, ${user})`;
    if (account === undefined) account = row.id;
    else account2 = row.id;
  }
});

afterAll(async () => {
  await raw?.end();
  await handle?.close();
  await testDb?.drop();
});

describe('situazioni in SQL = regole di core', () => {
  it('rate: aperta, pagata senza movimento, abbinata, in parte, pagata in banca e non in FIC, rimossa, stornata', async () => {
    const [m1, m2, m3] = await upload(account, [{ amount: '100.00' }, { amount: '30.00' }, { amount: '50.00' }]);
    const open = await rate('10.00');
    const paidNoMovement = await rate('20.00', 'paid');
    const matched = await rate('100.00', 'paid');
    const partial = await rate('60.00', 'paid');
    const atBank = await rate('50.00');
    await rate('5.00', 'reversed');
    await rate('6.00', 'not_paid', { removed: true });
    await match([{ tx: m1 as string, pay: matched, amount: '100.00' }]);
    await match([{ tx: m2 as string, pay: partial, amount: '30.00' }]);
    await match([{ tx: m3 as string, pay: atBank, amount: '50.00' }]);
    const rows = await readPaymentMatchInstallments(handle.db, org);
    const bySql = await handle.db.execute<{ id: string; situation: string | null }>(dsql`
      select p.id, ${INSTALLMENT_SITUATION_SQL} as situation
      from invoice_payments p
      left join lateral (select coalesce(sum(al.amount), 0)::text as allocated from payment_match_allocations al
        join payment_matches m on m.id = al.match_id and m.status = 'confirmed' where al.invoice_payment_id = p.id) alloc on true
      where p.organization_id = ${org}`);
    const sqlMap = new Map(bySql.map((row) => [row.id, row.situation]));
    expect(rows).toHaveLength(7);
    for (const row of rows) expect(sqlMap.get(row.id) ?? null).toBe(installmentSituation(row));
    const situations = new Set(rows.map((row) => installmentSituation(row)));
    for (const expected of ['open', 'paid_in_fic_without_movement', 'matched', 'partially_matched', 'paid_at_bank_not_in_fic', null]) {
      expect(situations.has(expected as never)).toBe(true);
    }
    expect(installmentSituation(rows.find((row) => row.id === open) as never)).toBe('open');
    expect(installmentSituation(rows.find((row) => row.id === paidNoMovement) as never)).toBe('paid_in_fic_without_movement');
  });

  it('movimenti: senza abbinamenti, abbinati, in parte, commissione, giroconto, in altra valuta', async () => {
    const [gross, fee, free, part, usd] = await upload(account, [
      { amount: '80.00' },
      { amount: '-2.00', kind: 'fee', parent: 0 },
      { amount: '40.00' },
      { amount: '90.00' },
      { amount: '100.00', originalAmount: '110.00', originalCurrency: 'USD' },
    ]);
    const [inc] = await upload(account2, [{ amount: '15.00' }]);
    const [out] = await upload(account, [{ amount: '-15.00' }]);
    await raw`insert into internal_transfers (organization_id, outgoing_transaction_id, outgoing_account_id, incoming_transaction_id,
      incoming_account_id, amount, currency, status, created_by)
      values (${org}, ${out}, ${account}, ${inc}, ${account2}, '15.00', 'EUR', 'confirmed', ${user})`;
    await match([{ tx: gross as string, pay: await rate('80.00'), amount: '80.00' }]);
    await match([{ tx: part as string, pay: await rate('45.00'), amount: '45.00' }]);
    await match([{ tx: usd as string, pay: await rate('110.00', 'not_paid', { currency: 'USD' }), amount: '110.00', currency: 'USD' }]);
    const rows = await readPaymentMatchMovements(handle.db, org);
    const bySql = await handle.db.execute<{ id: string; situation: string }>(dsql`
      select t.id, ${MOVEMENT_SITUATION_SQL} as situation from bank_transactions t
      left join lateral (select coalesce(sum(al.amount), 0)::text as allocated, min(al.currency) as allocated_currency
        from payment_match_allocations al join payment_matches m on m.id = al.match_id and m.status = 'confirmed'
        where al.bank_transaction_id = t.id) alloc on true
      where t.organization_id = ${org}`);
    const sqlMap = new Map(bySql.map((row) => [row.id, row.situation]));
    for (const row of rows) expect(sqlMap.get(row.id)).toBe(movementSituation(row));
    const situationOf = (id: string | undefined) => movementSituation(rows.find((row) => row.id === id) as never);
    expect(situationOf(gross)).toBe('matched');
    expect(situationOf(fee)).toBe('fee');
    expect(situationOf(free)).toBe('unmatched');
    expect(situationOf(part)).toBe('partially_matched');
    expect(situationOf(usd)).toBe('matched');
    expect(situationOf(inc)).toBe('internal_transfer');
  });
});
