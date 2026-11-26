import { createHash, randomBytes, randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Riconciliazione delle rate con i movimenti (migrazione 0052), su PostgreSQL reale: abbinamento confermato con le
// assegnazioni solo nella transazione che lo crea, forma «un movimento e N rate» o «N movimenti e una rata», verso e
// valuta coerenti, niente commissioni né movimenti in un giroconto, rate rimosse o stornate escluse, somme entro il
// movimento e la rata, annullamento con il motivo come unica modifica, scarti unici e ordinati, giroconto rifiutato su
// un movimento abbinato. Dati inventati.

let testDb: TestDatabase;
let sql: postgres.Sql;

interface Org {
  org: string;
  user: string;
  client: string;
  supplier: string;
  account: string;
  account2: string;
  profile: string;
  profile2: string;
}
let A: Org;
let B: Org;

type Tx = postgres.TransactionSql;
type Db = Tx | postgres.Sql;

const sha = () => createHash('sha256').update(randomBytes(16)).digest('hex');
let ibanCounter = 40;
const nextIban = () => `IT${String(ibanCounter++).padStart(2, '0')}B0000000000000000${String(ibanCounter).padStart(6, '0')}`;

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
  const profile = await csvProfile(org, user, account);
  const profile2 = await csvProfile(org, user, account2);
  return { org, user, client, supplier, account, account2, profile, profile2 };
}

async function bankAccount(org: string, user: string): Promise<string> {
  const [row] = await sql`insert into bank_accounts (organization_id, name, iban, created_by) values (${org}, 'Conto', ${nextIban()}, ${user}) returning id`;
  return row.id;
}

async function csvProfile(org: string, user: string, account: string): Promise<string> {
  const [row] = await sql`
    insert into bank_import_profiles (organization_id, account_id, format, version, config, created_by)
    values (${org}, ${account}, 'csv', 1, ${sql.json(CSV_CONFIG as postgres.JSONValue)}, ${user}) returning id`;
  return row.id;
}

interface MovementInput {
  amount: string;
  kind?: 'transaction' | 'fee';
  parent?: number;
  second?: boolean;
  originalAmount?: string;
  originalCurrency?: string;
}

/** Movimenti di un caricamento CSV (sul primo conto, o sul secondo con `second`), in una transazione. */
async function movements(o: Org, list: MovementInput[]): Promise<string[]> {
  const second = list[0]?.second === true;
  const account = second ? o.account2 : o.account;
  return sql.begin(async (tx) => {
    const [imp] = await tx`
      insert into bank_statement_imports (
        organization_id, account_id, file_name, file_sha256, statement_index, statement_count, period_from, period_to,
        entries_read, entries_new, entries_existing, pending_skipped, uploaded_by, format, profile_id)
      values (${o.org}, ${account}, 'estratto.csv', ${sha()}, 0, 1, '2026-10-01', '2026-10-31', ${list.length}, ${list.length}, 0, 0,
              ${o.user}, 'csv', ${second ? o.profile2 : o.profile})
      returning id`;
    const ids: string[] = [];
    for (const m of list) {
      const [row] = await tx`
        insert into bank_transactions (organization_id, account_id, import_id, booking_date, amount, direction, dedup_key,
          entry_kind, parent_transaction_id, original_amount, original_currency)
        values (${o.org}, ${account}, ${imp.id}, '2026-10-15', ${m.amount}, ${m.amount.startsWith('-') ? 'outgoing' : 'incoming'},
          ${`hash:${sha()}`}, ${m.kind ?? 'transaction'}, ${m.parent === undefined ? null : ids[m.parent]},
          ${m.originalAmount ?? null}, ${m.originalCurrency ?? null})
        returning id`;
      ids.push(row.id);
    }
    return ids;
  });
}

const movement = async (o: Org, m: MovementInput) => (await movements(o, [m]))[0] as string;

interface InstallmentInput {
  amount: string;
  direction?: 'issued' | 'received';
  type?: 'invoice' | 'credit_note';
  currency?: string;
  status?: 'paid' | 'not_paid' | 'reversed';
  removed?: boolean;
}

/** Una fattura con una rata; restituisce l'id della rata. */
async function installment(o: Org, input: InstallmentInput): Promise<string> {
  const direction = input.direction ?? 'issued';
  const currency = input.currency ?? 'EUR';
  const [invoice] = await sql`
    insert into invoices ${sql({
      organization_id: o.org,
      direction,
      document_type: input.type ?? 'invoice',
      fic_document_id: randomUUID(),
      number: `F${randomBytes(2).toString('hex')}`,
      issue_date: '2026-10-01',
      net_amount: input.amount,
      vat_amount: '0',
      total_amount: input.amount,
      currency,
      source_hash: 'h',
      ...(direction === 'issued' ? { client_id: o.client } : { supplier_id: o.supplier }),
    })} returning id`;
  const status = input.status ?? 'not_paid';
  const [row] = await sql`
    insert into invoice_payments ${sql({
      organization_id: o.org,
      invoice_id: invoice.id,
      fic_payment_id: randomUUID(),
      due_date: '2026-10-20',
      amount: input.amount,
      currency,
      status,
      paid_on: status === 'paid' ? '2026-10-15' : null,
      source_hash: 'h',
      removed_at: input.removed ? new Date() : null,
    })} returning id`;
  return row.id;
}

interface AllocationInput {
  tx: string;
  pay: string;
  amount: string;
  currency?: string;
}

async function insertMatch(db: Db, o: Org, allocations: AllocationInput[]): Promise<string> {
  const [match] = await db`insert into payment_matches (organization_id, confirmed_by) values (${o.org}, ${o.user}) returning id`;
  for (const a of allocations) {
    await db`
      insert into payment_match_allocations (organization_id, match_id, bank_transaction_id, invoice_payment_id, amount, currency)
      values (${o.org}, ${match.id}, ${a.tx}, ${a.pay}, ${a.amount}, ${a.currency ?? 'EUR'})`;
  }
  return match.id;
}

/** Abbinamento confermato con le sue assegnazioni, in una transazione. */
const confirm = (o: Org, allocations: AllocationInput[]) => sql.begin((tx) => insertMatch(tx, o, allocations));

async function cancel(o: Org, id: string, reason = 'Abbinamento sbagliato') {
  await sql`update payment_matches set status = 'cancelled', cancelled_by = ${o.user}, cancelled_at = now(), cancel_reason = ${reason}
    where organization_id = ${o.org} and id = ${id}`;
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

describe('abbinamento e assegnazioni', () => {
  it('un movimento in entrata copre una rata di una fattura emessa; le assegnazioni non si modificano né si cancellano', async () => {
    const tx = await movement(A, { amount: '100.00' });
    const pay = await installment(A, { amount: '100.00' });
    const id = await confirm(A, [{ tx, pay, amount: '100.00' }]);
    const [row] = await sql`select status, confirmed_by, inserted_xact from payment_matches where id = ${id}`;
    expect(row).toMatchObject({ status: 'confirmed', confirmed_by: A.user });
    expect(Number(row.inserted_xact)).toBeGreaterThan(0);
    await expect(sql`update payment_match_allocations set amount = 50 where match_id = ${id}`).rejects.toThrow(/payment_match_allocations_guard/);
    await expect(sql`delete from payment_match_allocations where match_id = ${id}`).rejects.toThrow(/payment_match_allocations_guard/);
    await expect(sql`delete from payment_matches where id = ${id}`).rejects.toThrow(/payment_matches_guard/);
    await expect(sql`update payment_matches set note = 'altro' where id = ${id}`).rejects.toThrow(/payment_matches_guard/);
  });

  it('un abbinamento nasce confermato e ha almeno un\'assegnazione (alla fine della transazione)', async () => {
    await expect(sql`insert into payment_matches (organization_id, status, confirmed_by) values (${A.org}, 'cancelled', ${A.user})`).rejects.toThrow(
      /payment_matches_guard|payment_matches_status_ck/,
    );
    await expect(sql`insert into payment_matches (organization_id, confirmed_by) values (${A.org}, ${A.user})`).rejects.toThrow(/payment_matches_complete/);
  });

  it('le assegnazioni entrano solo nella transazione che crea l\'abbinamento', async () => {
    const tx = await movement(A, { amount: '80.00' });
    const pay = await installment(A, { amount: '40.00' });
    const pay2 = await installment(A, { amount: '40.00' });
    const id = await confirm(A, [{ tx, pay, amount: '40.00' }]);
    await expect(sql`
      insert into payment_match_allocations (organization_id, match_id, bank_transaction_id, invoice_payment_id, amount, currency)
      values (${A.org}, ${id}, ${tx}, ${pay2}, '40.00', 'EUR')`).rejects.toThrow(/payment_match_allocations_guard/);
  });

  it('forma: un movimento e più rate, o più movimenti e una rata; mai più movimenti con più rate', async () => {
    const [t1, t2] = await movements(A, [{ amount: '60.00' }, { amount: '40.00' }]);
    const p1 = await installment(A, { amount: '100.00' });
    await confirm(A, [
      { tx: t1 as string, pay: p1, amount: '60.00' },
      { tx: t2 as string, pay: p1, amount: '40.00' },
    ]);
    const [t3, t4] = await movements(A, [{ amount: '50.00' }, { amount: '50.00' }]);
    const p2 = await installment(A, { amount: '50.00' });
    const p3 = await installment(A, { amount: '50.00' });
    await expect(
      confirm(A, [
        { tx: t3 as string, pay: p2, amount: '25.00' },
        { tx: t4 as string, pay: p3, amount: '25.00' },
        { tx: t3 as string, pay: p3, amount: '25.00' },
      ]),
    ).rejects.toThrow(/payment_matches_complete/);
  });

  it('le fatture di un abbinamento sono tutte emesse o tutte ricevute; la coppia non si ripete', async () => {
    const tx = await movement(A, { amount: '30.00' });
    const issued = await installment(A, { amount: '20.00' });
    const credit = await installment(A, { amount: '10.00', direction: 'received', type: 'credit_note' });
    await expect(
      confirm(A, [
        { tx, pay: issued, amount: '20.00' },
        { tx, pay: credit, amount: '10.00' },
      ]),
    ).rejects.toThrow(/payment_matches_complete/);
    await expect(
      confirm(A, [
        { tx, pay: issued, amount: '10.00' },
        { tx, pay: issued, amount: '10.00' },
      ]),
    ).rejects.toMatchObject({ constraint_name: 'payment_match_allocations_pair_uq' });
  });

  it('verso: emessa ⇒ entrata, ricevuta ⇒ uscita, nota di credito al contrario', async () => {
    const outgoing = await movement(A, { amount: '-70.00' });
    const issued = await installment(A, { amount: '70.00' });
    await expect(confirm(A, [{ tx: outgoing, pay: issued, amount: '70.00' }])).rejects.toThrow(/payment_match_direction/);
    const received = await installment(A, { amount: '70.00', direction: 'received' });
    await confirm(A, [{ tx: outgoing, pay: received, amount: '70.00' }]);
    const refund = await movement(A, { amount: '-15.00' });
    const issuedCredit = await installment(A, { amount: '15.00', type: 'credit_note' });
    await confirm(A, [{ tx: refund, pay: issuedCredit, amount: '15.00' }]);
  });

  it('niente commissioni, movimenti in un giroconto confermato, rate rimosse o stornate', async () => {
    const [gross, fee] = await movements(A, [{ amount: '100.00' }, { amount: '-3.00', kind: 'fee', parent: 0 }]);
    const refundable = await installment(A, { amount: '3.00', direction: 'received' });
    await expect(confirm(A, [{ tx: fee as string, pay: refundable, amount: '3.00' }])).rejects.toThrow(/payment_match_movement_not_allowed/);
    expect(gross).toBeDefined();

    const out = await movement(A, { amount: '-250.00' });
    const inc = await movement(A, { amount: '250.00', second: true });
    await sql`
      insert into internal_transfers (organization_id, outgoing_transaction_id, outgoing_account_id, incoming_transaction_id,
        incoming_account_id, amount, currency, status, created_by)
      values (${A.org}, ${out}, ${A.account}, ${inc}, ${A.account2}, '250.00', 'EUR', 'confirmed', ${A.user})`;
    const pay = await installment(A, { amount: '250.00' });
    await expect(confirm(A, [{ tx: inc, pay, amount: '250.00' }])).rejects.toThrow(/payment_match_movement_not_allowed/);

    const tx = await movement(A, { amount: '20.00' });
    const removed = await installment(A, { amount: '20.00', removed: true });
    const reversed = await installment(A, { amount: '20.00', status: 'reversed' });
    await expect(confirm(A, [{ tx, pay: removed, amount: '20.00' }])).rejects.toThrow(/payment_match_installment_not_allowed/);
    await expect(confirm(A, [{ tx, pay: reversed, amount: '20.00' }])).rejects.toThrow(/payment_match_installment_not_allowed/);
  });

  it('valuta: l\'assegnazione è nella valuta della rata; in un\'altra valuta conta l\'importo d\'origine del movimento', async () => {
    const eur = await movement(A, { amount: '50.00' });
    const pay = await installment(A, { amount: '50.00' });
    await expect(confirm(A, [{ tx: eur, pay, amount: '50.00', currency: 'USD' }])).rejects.toThrow(/payment_match_currency/);
    const usdPay = await installment(A, { amount: '110.00', currency: 'USD' });
    await expect(confirm(A, [{ tx: eur, pay: usdPay, amount: '50.00', currency: 'USD' }])).rejects.toThrow(/payment_match_currency/);
    const converted = await movement(A, { amount: '100.00', originalAmount: '110.00', originalCurrency: 'USD' });
    await expect(confirm(A, [{ tx: converted, pay: usdPay, amount: '110.01', currency: 'USD' }])).rejects.toThrow(/payment_match_movement_exceeded|payment_match_installment_exceeded/);
    await confirm(A, [{ tx: converted, pay: usdPay, amount: '60.00', currency: 'USD' }]);
    // già abbinato in dollari: non si abbina anche in euro
    const eurPay = await installment(A, { amount: '40.00' });
    await expect(confirm(A, [{ tx: converted, pay: eurPay, amount: '40.00' }])).rejects.toThrow(/payment_match_currency/);
  });

  it('somme entro il movimento e la rata; l\'annullamento libera il residuo', async () => {
    const tx = await movement(A, { amount: '100.00' });
    const pay = await installment(A, { amount: '100.00' });
    const first = await confirm(A, [{ tx, pay, amount: '70.00' }]);
    await expect(confirm(A, [{ tx, pay, amount: '30.01' }])).rejects.toThrow(/payment_match_movement_exceeded|payment_match_installment_exceeded/);
    const pay2 = await installment(A, { amount: '50.00' });
    await expect(confirm(A, [{ tx, pay: pay2, amount: '30.01' }])).rejects.toThrow(/payment_match_movement_exceeded/);
    const tx2 = await movement(A, { amount: '200.00' });
    await expect(confirm(A, [{ tx: tx2, pay, amount: '30.01' }])).rejects.toThrow(/payment_match_installment_exceeded/);
    await confirm(A, [{ tx, pay, amount: '30.00' }]);
    await cancel(A, first);
    await confirm(A, [{ tx: tx2, pay, amount: '70.00' }]);
  });

  it('annullamento: una volta sola, con motivo; mai di nuovo confermato', async () => {
    const tx = await movement(A, { amount: '12.00' });
    const pay = await installment(A, { amount: '12.00' });
    const id = await confirm(A, [{ tx, pay, amount: '12.00' }]);
    await expect(sql`update payment_matches set status = 'cancelled', cancelled_by = ${A.user}, cancelled_at = now() where id = ${id}`).rejects.toThrow(
      /payment_matches_status_ck/,
    );
    await expect(sql`update payment_matches set status = 'cancelled', cancelled_by = ${A.user}, cancelled_at = now(), cancel_reason = '  ' where id = ${id}`).rejects.toThrow(
      /payment_matches_cancel_reason_ck/,
    );
    await cancel(A, id);
    const [row] = await sql`select status, cancelled_at is not null as at from payment_matches where id = ${id}`;
    expect(row).toMatchObject({ status: 'cancelled', at: true });
    await expect(cancel(A, id, 'di nuovo')).rejects.toThrow(/payment_matches_guard/);
    await expect(sql`update payment_matches set status = 'confirmed', cancelled_by = null, cancelled_at = null, cancel_reason = null where id = ${id}`).rejects.toThrow(
      /payment_matches_guard/,
    );
  });

  it('movimento, rata e abbinamento della stessa azienda (chiavi esterne composte)', async () => {
    const otherTx = await movement(B, { amount: '10.00' });
    const pay = await installment(A, { amount: '10.00' });
    await expect(confirm(A, [{ tx: otherTx, pay, amount: '10.00' }])).rejects.toMatchObject({ code: '23503' });
    const tx = await movement(A, { amount: '10.00' });
    const otherPay = await installment(B, { amount: '10.00' });
    await expect(confirm(A, [{ tx, pay: otherPay, amount: '10.00' }])).rejects.toMatchObject({ code: '23503' });
    await expect(
      sql`insert into payment_matches (organization_id, confirmed_by) values (${A.org}, ${B.user})`,
    ).rejects.toMatchObject({ code: '23503' });
  });

  it('due conferme in corsa sullo stesso movimento: il secondo supera il residuo e non entra', async () => {
    const tx = await movement(A, { amount: '90.00' });
    const p1 = await installment(A, { amount: '90.00' });
    const p2 = await installment(A, { amount: '90.00' });
    const results = await Promise.allSettled([confirm(A, [{ tx, pay: p1, amount: '90.00' }]), confirm(A, [{ tx, pay: p2, amount: '90.00' }])]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const [{ n }] = await sql`
      select count(*)::int as n from payment_match_allocations al join payment_matches m on m.id = al.match_id
      where al.bank_transaction_id = ${tx} and m.status = 'confirmed'`;
    expect(n).toBe(1);
  });
});

describe('scarti delle proposte', () => {
  it('unici per movimento e rate, in ordine e senza ripetizioni, mai modificati', async () => {
    const tx = await movement(A, { amount: '44.00' });
    const p1 = await installment(A, { amount: '22.00' });
    const p2 = await installment(A, { amount: '22.00' });
    const ids = [p1, p2].sort();
    const array = (values: string[]) => sql`${values}::uuid[]`;
    const [row] = await sql`
      insert into payment_match_discards (organization_id, bank_transaction_id, invoice_payment_ids, reason, created_by)
      values (${A.org}, ${tx}, ${array(ids)}, 'Non è questa fattura', ${A.user}) returning id`;
    await expect(sql`
      insert into payment_match_discards (organization_id, bank_transaction_id, invoice_payment_ids, reason, created_by)
      values (${A.org}, ${tx}, ${array(ids)}, 'Di nuovo', ${A.user})`).rejects.toMatchObject({ constraint_name: 'payment_match_discards_uq' });
    await expect(sql`
      insert into payment_match_discards (organization_id, bank_transaction_id, invoice_payment_ids, reason, created_by)
      values (${A.org}, ${tx}, ${array([...ids].reverse())}, 'Fuori ordine', ${A.user})`).rejects.toThrow(/payment_match_discards_guard/);
    await expect(sql`
      insert into payment_match_discards (organization_id, bank_transaction_id, invoice_payment_ids, reason, created_by)
      values (${A.org}, ${tx}, ${array([p1, p1])}, 'Ripetuta', ${A.user})`).rejects.toThrow(/payment_match_discards_guard/);
    await expect(sql`
      insert into payment_match_discards (organization_id, bank_transaction_id, invoice_payment_ids, reason, created_by)
      values (${A.org}, ${tx}, ${array([p1])}, '   ', ${A.user})`).rejects.toMatchObject({ code: '23514' });
    const otherPay = await installment(B, { amount: '22.00' });
    await expect(sql`
      insert into payment_match_discards (organization_id, bank_transaction_id, invoice_payment_ids, reason, created_by)
      values (${A.org}, ${tx}, ${array([otherPay])}, 'Altra azienda', ${A.user})`).rejects.toMatchObject({ code: '23503' });
    await expect(sql`update payment_match_discards set reason = 'altro' where id = ${row.id}`).rejects.toThrow(/payment_match_discards_guard/);
    await expect(sql`delete from payment_match_discards where id = ${row.id}`).rejects.toThrow(/payment_match_discards_guard/);
  });
});

describe('giroconti e abbinamenti', () => {
  it('un movimento abbinato a una fattura non entra in un giroconto; dopo l\'annullamento sì', async () => {
    const out = await movement(A, { amount: '-300.00' });
    const inc = await movement(A, { amount: '300.00', second: true });
    const pay = await installment(A, { amount: '300.00' });
    const id = await confirm(A, [{ tx: inc, pay, amount: '300.00' }]);
    const transfer = () => sql`
      insert into internal_transfers (organization_id, outgoing_transaction_id, outgoing_account_id, incoming_transaction_id,
        incoming_account_id, amount, currency, status, created_by)
      values (${A.org}, ${out}, ${A.account}, ${inc}, ${A.account2}, '300.00', 'EUR', 'confirmed', ${A.user})`;
    await expect(transfer()).rejects.toThrow(/internal_transfers_matched/);
    // lo scarto di una coppia resta ammesso anche su un movimento abbinato
    await sql`
      insert into internal_transfers (organization_id, outgoing_transaction_id, outgoing_account_id, incoming_transaction_id,
        incoming_account_id, amount, currency, status, discard_reason, created_by)
      values (${A.org}, ${out}, ${A.account}, ${inc}, ${A.account2}, '300.00', 'EUR', 'discarded', 'Non è un giroconto', ${A.user})`;
    await cancel(A, id);
    await transfer();
  });
});
