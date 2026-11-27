import { createHash, randomBytes, randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, readExpenseSources, readUnclassifiedMovements, saveFicExpenseCategories } from '../src/index.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Spese (migrazione 0058), su PostgreSQL reale: categorie di Fatture in Cloud mai cancellate né rinominate, categoria
// solo sui documenti ricevuti, classificazione delle uscite a versioni in fila in sola aggiunta (esito solo su un'uscita
// fuori da giroconti, abbinamenti e spese a mano, con una categoria non sparita; annullamento solo dopo un esito), spese
// a mano in sola aggiunta con il riferimento della ricevuta, il giorno non nel futuro e il pagamento ammesso; giroconti e
// abbinamenti rifiutati su un movimento che è già una spesa; isolamento tra aziende. Dati inventati.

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


let closeDb: () => Promise<void>;
let drizzle: ReturnType<typeof createDatabase>['db'];

async function category(o: Org, name = `Cat ${randomBytes(3).toString('hex')}`): Promise<string> {
  const [row] = await sql`insert into fic_expense_categories (organization_id, name) values (${o.org}, ${name}) returning id`;
  return row.id;
}

interface ClassifyInput {
  version?: number;
  kind?: 'expense' | 'not_expense' | 'cancelled';
  category?: string | null;
  note?: string | null;
  reason?: string | null;
}

async function classify(o: Org, tx: string, input: ClassifyInput = {}): Promise<string> {
  const kind = input.kind ?? 'expense';
  const [{ next }] = await sql`
    select coalesce(max(version), 0) + 1 as next from bank_transaction_classifications
    where organization_id = ${o.org} and bank_transaction_id = ${tx}`;
  const [row] = await sql`
    insert into bank_transaction_classifications ${sql({
      organization_id: o.org,
      bank_transaction_id: tx,
      version: input.version ?? Number(next),
      kind,
      category_id: input.category === undefined ? null : input.category,
      note: input.note ?? null,
      reason: input.reason === undefined ? (kind === 'expense' ? null : 'Motivo') : input.reason,
      created_by: o.user,
    })} returning id`;
  return row.id;
}

interface ManualInput {
  amount?: string;
  category: string;
  spentOn?: string;
  tx?: string | null;
  receiptNumber?: string | null;
  receiptDate?: string | null;
  receiptIssuer?: string | null;
}

async function manual(o: Org, input: ManualInput): Promise<string> {
  const [row] = await sql`
    insert into manual_expenses ${sql({
      organization_id: o.org,
      spent_on: input.spentOn ?? '2026-10-16',
      amount: input.amount ?? '20.00',
      counterparty: 'Cartoleria',
      category_id: input.category,
      description: 'Penne e quaderni',
      receipt_number: input.receiptNumber === undefined ? '45' : input.receiptNumber,
      receipt_date: input.receiptDate ?? null,
      receipt_issuer: input.receiptIssuer ?? null,
      bank_transaction_id: input.tx ?? null,
      created_by: o.user,
    })} returning id`;
  return row.id;
}

async function transfer(o: Org, out: string, inc: string, amount: string) {
  await sql`
    insert into internal_transfers (organization_id, outgoing_transaction_id, outgoing_account_id, incoming_transaction_id,
      incoming_account_id, amount, currency, status, created_by)
    values (${o.org}, ${out}, ${o.account}, ${inc}, ${o.account2}, ${amount}, 'EUR', 'confirmed', ${o.user})`;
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

describe('categorie di Fatture in Cloud', () => {
  it('nome unico per azienda, non vuoto, al più 200 caratteri; mai cancellata né rinominata', async () => {
    const id = await category(A, 'Software');
    await expect(category(A, 'Software')).rejects.toThrow(/fic_expense_categories_name_uq/);
    await category(B, 'Software');
    await expect(category(A, '  ')).rejects.toThrow(/fic_expense_categories_name_ck/);
    await expect(category(A, 'x'.repeat(201))).rejects.toThrow(/fic_expense_categories_name_ck/);
    await expect(sql`delete from fic_expense_categories where id = ${id}`).rejects.toThrow(/non si cancella/);
    await expect(sql`update fic_expense_categories set name = 'Altro' where id = ${id}`).rejects.toThrow(/fic_expense_categories_guard/);
    await expect(sql`update fic_expense_categories set organization_id = ${B.org} where id = ${id}`).rejects.toThrow(/fic_expense_categories_guard/);
    await sql`update fic_expense_categories set missing_since = now(), last_seen_at = now() where id = ${id}`;
  });

  it('il salvataggio segna quelle che non tornano e riprende quelle che tornano, senza cancellare', async () => {
    const o = await newOrg('Azienda categorie');
    const first = await saveFicExpenseCategories(drizzle, o.org, ['Utenze', 'Viaggi'], new Date('2026-11-01T10:00:00Z'));
    expect(first).toEqual({ created: 2, updated: 0, missing: 0 });
    const second = await saveFicExpenseCategories(drizzle, o.org, ['Utenze'], new Date('2026-11-02T10:00:00Z'));
    expect(second).toEqual({ created: 0, updated: 1, missing: 1 });
    const third = await saveFicExpenseCategories(drizzle, o.org, ['Utenze', 'Viaggi', 'Utenze'], new Date('2026-11-03T10:00:00Z'));
    expect(third).toEqual({ created: 0, updated: 2, missing: 0 });
    const rows = await sql`select name, missing_since, first_seen_at from fic_expense_categories where organization_id = ${o.org} order by name`;
    expect(rows.map((r) => [r.name, r.missing_since])).toEqual([
      ['Utenze', null],
      ['Viaggi', null],
    ]);
    expect(new Date(rows[1]?.first_seen_at as string).toISOString()).toBe('2026-11-01T10:00:00.000Z');
  });

  it('la categoria sta solo sui documenti ricevuti, non vuota', async () => {
    const pay = await installment(A, { amount: '10.00', direction: 'received' });
    const [{ invoice_id: invoice }] = await sql`select invoice_id from invoice_payments where id = ${pay}`;
    await sql`update invoices set category = 'Servizi' where id = ${invoice}`;
    await expect(sql`update invoices set category = ' ' where id = ${invoice}`).rejects.toThrow(/invoices_category_ck/);
    const issued = await installment(A, { amount: '10.00', direction: 'issued' });
    const [{ invoice_id: issuedInvoice }] = await sql`select invoice_id from invoice_payments where id = ${issued}`;
    await expect(sql`update invoices set category = 'Servizi' where id = ${issuedInvoice}`).rejects.toThrow(/invoices_category_ck/);
  });
});

describe('classificazione delle uscite', () => {
  it('versioni in fila dalla 1, sola aggiunta; forma dell’esito', async () => {
    const cat = await category(A);
    const tx = await movement(A, { amount: '-15.50' });
    await expect(classify(A, tx, { category: cat, version: 2 })).rejects.toThrow(/bank_transaction_classifications_version/);
    const first = await classify(A, tx, { category: cat, note: 'Caffè coi clienti' });
    await expect(classify(A, tx, { category: cat, version: 1 })).rejects.toThrow(/bank_transaction_classifications_version/);
    await expect(sql`update bank_transaction_classifications set note = 'altro' where id = ${first}`).rejects.toThrow(/non si modifica/);
    await expect(sql`delete from bank_transaction_classifications where id = ${first}`).rejects.toThrow(/non si modifica/);
    // spesa senza categoria, non spesa senza motivo, motivo vuoto: rifiutati
    await expect(classify(A, tx, { kind: 'expense', category: null })).rejects.toThrow(/bank_transaction_classifications_kind_ck/);
    await expect(classify(A, tx, { kind: 'not_expense', reason: null })).rejects.toThrow(/bank_transaction_classifications_kind_ck/);
    await expect(classify(A, tx, { kind: 'not_expense', category: cat })).rejects.toThrow(/bank_transaction_classifications_kind_ck/);
    await expect(classify(A, tx, { kind: 'cancelled', reason: ' ' })).rejects.toThrow(/bank_transaction_classifications_reason_ck/);
    // l'ultima vale: annullamento, poi non spesa, poi annullamento
    await classify(A, tx, { kind: 'cancelled', reason: 'Categoria sbagliata' });
    await classify(A, tx, { kind: 'not_expense', reason: 'Prelievo personale' });
    await classify(A, tx, { kind: 'cancelled', reason: 'Ripensamento' });
    const versions = await sql`select version, kind from bank_transaction_classifications where bank_transaction_id = ${tx} order by version`;
    expect(versions.map((v) => [v.version, v.kind])).toEqual([
      [1, 'expense'],
      [2, 'cancelled'],
      [3, 'not_expense'],
      [4, 'cancelled'],
    ]);
  });

  it('annullamento solo dopo un esito', async () => {
    const tx = await movement(A, { amount: '-3.00' });
    await expect(classify(A, tx, { kind: 'cancelled' })).rejects.toThrow(/bank_transaction_classifications_not_classified/);
    await classify(A, tx, { kind: 'not_expense' });
    await classify(A, tx, { kind: 'cancelled' });
    await expect(classify(A, tx, { kind: 'cancelled' })).rejects.toThrow(/bank_transaction_classifications_not_classified/);
  });

  it('esito solo su un’uscita (anche una commissione), mai su un’entrata', async () => {
    const cat = await category(A);
    const [gross, fee] = await movements(A, [{ amount: '-100.00' }, { amount: '-0.35', kind: 'fee', parent: 0 }]);
    await classify(A, fee as string, { category: cat });
    await classify(A, gross as string, { kind: 'not_expense' });
    const incoming = await movement(A, { amount: '100.00' });
    await expect(classify(A, incoming, { category: cat })).rejects.toThrow(/bank_transaction_classifications_not_allowed/);
    await expect(classify(A, incoming, { kind: 'not_expense' })).rejects.toThrow(/bank_transaction_classifications_not_allowed/);
  });

  it('niente esito su un movimento in un giroconto confermato, abbinato o pagamento di una spesa a mano', async () => {
    const cat = await category(A);
    const out = await movement(A, { amount: '-250.00' });
    const inc = await movement(A, { amount: '250.00', second: true });
    await transfer(A, out, inc, '250.00');
    await expect(classify(A, out, { category: cat })).rejects.toThrow(/giroconto confermato/);
    await expect(classify(A, out, { kind: 'not_expense' })).rejects.toThrow(/giroconto confermato/);

    const paid = await movement(A, { amount: '-61.00' });
    const pay = await installment(A, { amount: '61.00', direction: 'received' });
    await confirm(A, [{ tx: paid, pay, amount: '61.00' }]);
    await expect(classify(A, paid, { category: cat })).rejects.toThrow(/abbinato a una fattura/);

    const forManual = await movement(A, { amount: '-20.00' });
    await manual(A, { category: cat, tx: forManual });
    await expect(classify(A, forManual, { category: cat })).rejects.toThrow(/spesa inserita a mano/);
  });

  it('categoria sparita da Fatture in Cloud o di un’altra azienda: rifiutata', async () => {
    const gone = await category(A);
    await sql`update fic_expense_categories set missing_since = now() where id = ${gone}`;
    const tx = await movement(A, { amount: '-8.00' });
    await expect(classify(A, tx, { category: gone })).rejects.toThrow(/bank_transaction_classifications_category/);
    const other = await category(B);
    await expect(classify(A, tx, { category: other })).rejects.toThrow(/bank_transaction_classifications_category_fkey/);
  });

  it('movimento di un’altra azienda: rifiutato dalla chiave esterna', async () => {
    const tx = await movement(B, { amount: '-9.00' });
    await expect(classify(A, tx, { kind: 'not_expense' })).rejects.toThrow(/bank_transaction_classifications_transaction_fkey/);
  });
});

describe('spese a mano', () => {
  it('riferimento della ricevuta obbligatorio, importo positivo, giorno non nel futuro a Roma', async () => {
    const cat = await category(A);
    await manual(A, { category: cat });
    await manual(A, { category: cat, receiptNumber: null, receiptIssuer: 'Bar Roma' });
    await expect(manual(A, { category: cat, receiptNumber: null })).rejects.toThrow(/manual_expenses_receipt_ck/);
    await expect(manual(A, { category: cat, amount: '0.00' })).rejects.toThrow(/manual_expenses_amount_ck/);
    const [{ tomorrow }] = await sql`select ((now() at time zone 'Europe/Rome')::date + 1)::text as tomorrow`;
    await expect(manual(A, { category: cat, spentOn: tomorrow })).rejects.toThrow(/manual_expenses_date/);
    const [{ today }] = await sql`select ((now() at time zone 'Europe/Rome')::date)::text as today`;
    await manual(A, { category: cat, spentOn: today });
  });

  it('categoria sparita o di un’altra azienda: rifiutata', async () => {
    const gone = await category(A);
    await sql`update fic_expense_categories set missing_since = now() where id = ${gone}`;
    await expect(manual(A, { category: gone })).rejects.toThrow(/manual_expenses_category/);
    await expect(manual(A, { category: await category(B) })).rejects.toThrow(/manual_expenses_category_fkey/);
  });

  it('sola aggiunta: si annulla una volta sola con il motivo, mai modificata né cancellata', async () => {
    const cat = await category(A);
    const id = await manual(A, { category: cat });
    await expect(sql`update manual_expenses set amount = '30.00' where id = ${id}`).rejects.toThrow(/manual_expenses_guard/);
    await expect(sql`delete from manual_expenses where id = ${id}`).rejects.toThrow(/non si cancella/);
    await expect(sql`update manual_expenses set status = 'cancelled' where id = ${id}`).rejects.toThrow(/manual_expenses_status_ck/);
    await expect(
      sql`update manual_expenses set status = 'cancelled', cancelled_by = ${A.user}, cancelled_at = now(), cancel_reason = ${'Doppione'}, description = 'altro' where id = ${id}`,
    ).rejects.toThrow(/non si modifica/);
    await sql`update manual_expenses set status = 'cancelled', cancelled_by = ${A.user}, cancelled_at = now(), cancel_reason = ${'Doppione'} where id = ${id}`;
    await expect(
      sql`update manual_expenses set cancel_reason = ${'Altro'}, cancelled_at = now() where id = ${id}`,
    ).rejects.toThrow(/si annulla solo una spesa attiva/);
    await expect(
      sql`insert into manual_expenses (organization_id, spent_on, amount, counterparty, category_id, description, receipt_number, status, cancelled_by, cancelled_at, cancel_reason, created_by)
        values (${A.org}, '2026-10-01', '5.00', 'X', ${cat}, 'Y', '1', 'cancelled', ${A.user}, now(), 'Z', ${A.user})`,
    ).rejects.toThrow(/nasce attiva/);
  });

  it('pagamento: uscita lorda in euro dello stesso importo, non classificata, non abbinata, fuori dai giroconti, una sola spesa attiva', async () => {
    const cat = await category(A);
    const tx = await movement(A, { amount: '-20.00' });
    await expect(manual(A, { category: cat, tx, amount: '20.01' })).rejects.toThrow(/manual_expenses_payment/);
    const incoming = await movement(A, { amount: '20.00' });
    await expect(manual(A, { category: cat, tx: incoming })).rejects.toThrow(/manual_expenses_payment/);
    const [gross, fee] = await movements(A, [{ amount: '-40.00' }, { amount: '-20.00', kind: 'fee', parent: 0 }]);
    await expect(manual(A, { category: cat, tx: fee as string })).rejects.toThrow(/manual_expenses_payment/);
    expect(gross).toBeDefined();
    const first = await manual(A, { category: cat, tx });
    await expect(manual(A, { category: cat, tx })).rejects.toThrow(/manual_expenses_transaction_active_uq/);
    // annullata la prima, il movimento torna libero per un'altra spesa
    await sql`update manual_expenses set status = 'cancelled', cancelled_by = ${A.user}, cancelled_at = now(), cancel_reason = 'Errore' where id = ${first}`;
    await manual(A, { category: cat, tx });

    const classified = await movement(A, { amount: '-20.00' });
    await classify(A, classified, { kind: 'not_expense' });
    await expect(manual(A, { category: cat, tx: classified })).rejects.toThrow(/già classificato/);
    await classify(A, classified, { kind: 'cancelled' });
    await manual(A, { category: cat, tx: classified });

    const matched = await movement(A, { amount: '-20.00' });
    const pay = await installment(A, { amount: '20.00', direction: 'received' });
    await confirm(A, [{ tx: matched, pay, amount: '20.00' }]);
    await expect(manual(A, { category: cat, tx: matched })).rejects.toThrow(/abbinato a una fattura/);

    const out = await movement(A, { amount: '-20.00' });
    const inc = await movement(A, { amount: '20.00', second: true });
    await transfer(A, out, inc, '20.00');
    await expect(manual(A, { category: cat, tx: out })).rejects.toThrow(/giroconto confermato/);

    const otherOrg = await movement(B, { amount: '-20.00' });
    await expect(manual(A, { category: cat, tx: otherOrg })).rejects.toThrow(/manual_expenses_transaction_fkey/);
  });
});

describe('giroconti e abbinamenti su un movimento che è già una spesa', () => {
  it('classificato come spesa: niente giroconto né abbinamento; annullato, di nuovo ammessi', async () => {
    const cat = await category(A);
    const out = await movement(A, { amount: '-70.00' });
    const inc = await movement(A, { amount: '70.00', second: true });
    await classify(A, out, { category: cat });
    await expect(transfer(A, out, inc, '70.00')).rejects.toThrow(/internal_transfers_expense/);
    const pay = await installment(A, { amount: '70.00', direction: 'received' });
    await expect(confirm(A, [{ tx: out, pay, amount: '70.00' }])).rejects.toThrow(/payment_match_movement_not_allowed/);
    await classify(A, out, { kind: 'cancelled' });
    await confirm(A, [{ tx: out, pay, amount: '70.00' }]);
  });

  it('«non è una spesa» non blocca il giroconto', async () => {
    const out = await movement(A, { amount: '-80.00' });
    const inc = await movement(A, { amount: '80.00', second: true });
    await classify(A, out, { kind: 'not_expense' });
    await transfer(A, out, inc, '80.00');
  });

  it('pagamento di una spesa a mano: niente giroconto né abbinamento', async () => {
    const cat = await category(A);
    const out = await movement(A, { amount: '-90.00' });
    const inc = await movement(A, { amount: '90.00', second: true });
    await manual(A, { category: cat, tx: out, amount: '90.00' });
    await expect(transfer(A, out, inc, '90.00')).rejects.toThrow(/internal_transfers_expense/);
    const pay = await installment(A, { amount: '90.00', direction: 'received' });
    await expect(confirm(A, [{ tx: out, pay, amount: '90.00' }])).rejects.toThrow(/payment_match_movement_not_allowed/);
  });
});

describe('letture', () => {
  it('fonti dell’elenco e uscite da classificare: lo stesso movimento mai in entrambe, nulla di un’altra azienda', async () => {
    const o = await newOrg('Azienda letture');
    const cat = await category(o, 'Banca');
    const [classified, free, paidByManual] = await movements(o, [{ amount: '-12.00' }, { amount: '-7.00' }, { amount: '-30.00' }]);
    await classify(o, classified as string, { category: cat, note: 'Canone' });
    await manual(o, { category: cat, tx: paidByManual as string, amount: '30.00' });
    await movement(B, { amount: '-5.00' });
    const sources = await readExpenseSources(drizzle, o.org);
    expect(sources.movements.map((m) => [m.id, m.category, m.note])).toEqual([[classified, 'Banca', 'Canone']]);
    expect(sources.manual.map((m) => m.bankTransactionId)).toEqual([paidByManual]);
    const unclassified = await readUnclassifiedMovements(drizzle, o.org, {}, { limit: 50, offset: 0 });
    expect(unclassified.rows.map((r) => r.id)).toEqual([free]);
    expect(unclassified).toMatchObject({ total: 1, amount: '-7.00' });
    const byAmount = await readUnclassifiedMovements(drizzle, o.org, { amount: '7.00', entryKind: 'transaction' }, { limit: 50, offset: 0 });
    expect(byAmount.total).toBe(1);
    expect((await readUnclassifiedMovements(drizzle, o.org, { amount: '7.01' }, { limit: 50, offset: 0 })).total).toBe(0);
  });
});
