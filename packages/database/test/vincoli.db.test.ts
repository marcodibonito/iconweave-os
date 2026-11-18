import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Prove su PostgreSQL reale: un database usa e getta, creato e poi eliminato. Mai quello di sviluppo.
const adminUrl =
  process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? 'postgres://iconweave:iconweave@localhost:5432/iconweave';
const testDbName = `iconweave_test_${randomBytes(6).toString('hex')}`;
const migrationsFolder = fileURLToPath(new URL('../drizzle', import.meta.url));

let admin: postgres.Sql;
let sql: postgres.Sql;
let org: string;
let user: string;

beforeAll(async () => {
  admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
  await admin.unsafe(`create database ${testDbName}`);
  const testUrl = new URL(adminUrl);
  testUrl.pathname = `/${testDbName}`;
  sql = postgres(testUrl.toString(), { max: 1, onnotice: () => undefined });
  await migrate(drizzle(sql), { migrationsFolder });
  [{ id: org }] = await sql`insert into organizations (name) values ('Prova') returning id`;
  [{ id: user }] = await sql`
    insert into users (organization_id, email, full_name) values (${org}, 'prova@example.test', 'Utente di prova')
    returning id`;
});

afterAll(async () => {
  await sql?.end();
  await admin?.unsafe(`drop database if exists ${testDbName}`);
  await admin?.end();
});

async function newClient(vat: string | null = null): Promise<string> {
  const [row] = await sql`
    insert into clients (organization_id, kind, name, vat_number) values (${org}, 'company', 'Cliente', ${vat})
    returning id`;
  return row.id;
}

async function newSupplier(kind = 'supplier'): Promise<string> {
  const [row] = await sql`
    insert into suppliers (organization_id, kind, name) values (${org}, ${kind}, 'Fornitore') returning id`;
  return row.id;
}

async function newIssuedInvoice(client: string, total: string): Promise<string> {
  const ref = randomBytes(6).toString('hex');
  const [row] = await sql`
    insert into invoices (organization_id, direction, fic_document_id, number, issue_date, client_id,
                          net_amount, vat_amount, total_amount, source_hash)
    values (${org}, 'issued', ${ref}, ${ref}, '2026-11-01', ${client}, ${total}, 0, ${total}, 'h')
    returning id`;
  return row.id;
}

describe('schema', () => {
  it('le migrazioni creano 47 tabelle e la vista dei saldi', async () => {
    const rows = await sql`
      select table_type, count(*)::int as n from information_schema.tables
      where table_schema = 'public' group by table_type order by table_type`;
    expect(rows.map((r) => [r.table_type, r.n])).toEqual([
      ['BASE TABLE', 47],
      ['VIEW', 1],
    ]);
  });

  it('riapplicare le migrazioni non cambia nulla', async () => {
    await migrate(drizzle(sql), { migrationsFolder });
    const [{ n }] = await sql`select count(*)::int as n from organizations`;
    expect(n).toBe(1);
  });
});

describe('clienti e fatture', () => {
  it('la stessa partita IVA non entra due volte nella stessa azienda', async () => {
    await newClient('IT00000000001');
    await expect(newClient('IT00000000001')).rejects.toThrow(/clients_vat_uq/);
  });

  it('due clienti senza partita IVA sono ammessi', async () => {
    await newClient(null);
    await expect(newClient(null)).resolves.toBeTypeOf('string');
  });

  it('una fattura emessa senza cliente è rifiutata', async () => {
    await expect(sql`
      insert into invoices (organization_id, direction, fic_document_id, number, issue_date,
                            net_amount, vat_amount, total_amount, source_hash)
      values (${org}, 'issued', 'senza-cliente', '1', '2026-11-01', 100, 22, 122, 'h')`).rejects.toThrow(/check/);
  });

  it('la stessa fattura importata due volte resta una sola', async () => {
    const client = await newClient();
    const insert = () => sql`
      insert into invoices (organization_id, direction, fic_document_id, number, issue_date, client_id,
                            net_amount, vat_amount, total_amount, source_hash)
      values (${org}, 'issued', 'doppia', '2', '2026-11-01', ${client}, 100, 22, 122, 'h')`;
    await insert();
    await expect(insert()).rejects.toThrow(/duplicate key/);
  });
});

describe('pagamenti sulle fatture', () => {
  it('lo stato di pagamento si calcola dalle rate', async () => {
    const invoice = await newIssuedInvoice(await newClient(), '1000.00');
    const balance = async () =>
      (await sql`select payment_status, paid_amount, open_amount from invoice_balances where invoice_id = ${invoice}`)[0];

    expect(await balance()).toMatchObject({ payment_status: 'unpaid', paid_amount: '0.00', open_amount: '1000.00' });

    await sql`
      insert into invoice_payments (organization_id, invoice_id, fic_payment_id, due_date, amount, status, paid_on, source_hash)
      values (${org}, ${invoice}, ${`${invoice}-1`}, '2026-11-30', 400, 'paid', '2026-11-20', 'h'),
             (${org}, ${invoice}, ${`${invoice}-2`}, '2026-12-31', 600, 'not_paid', null, 'h')`;
    expect(await balance()).toMatchObject({ payment_status: 'partial', paid_amount: '400.00', open_amount: '600.00' });

    await sql`update invoice_payments set status = 'paid', paid_on = '2026-12-28' where fic_payment_id = ${`${invoice}-2`}`;
    expect(await balance()).toMatchObject({ payment_status: 'paid', paid_amount: '1000.00', open_amount: '0.00' });
  });

  it('una rata pagata senza data di pagamento è rifiutata', async () => {
    const invoice = await newIssuedInvoice(await newClient(), '100.00');
    await expect(sql`
      insert into invoice_payments (organization_id, invoice_id, fic_payment_id, amount, status, source_hash)
      values (${org}, ${invoice}, ${`${invoice}-x`}, 100, 'paid', 'h')`).rejects.toThrow(/check/);
  });

  it('una rata rimossa da Fatture in Cloud esce dal calcolo', async () => {
    const invoice = await newIssuedInvoice(await newClient(), '100.00');
    await sql`
      insert into invoice_payments (organization_id, invoice_id, fic_payment_id, amount, status, paid_on, source_hash, removed_at)
      values (${org}, ${invoice}, ${`${invoice}-r`}, 100, 'paid', '2026-11-20', 'h', now())`;
    const [row] = await sql`select payment_status from invoice_balances where invoice_id = ${invoice}`;
    expect(row.payment_status).toBe('unpaid');
  });
});

describe('abbonamenti', () => {
  it('un abbonamento acquistato richiede il fornitore e non il cliente', async () => {
    const supplier = await newSupplier();
    await expect(sql`
      insert into subscriptions (organization_id, direction, supplier_id, service_name, period, amount, starts_on, next_renewal_on)
      values (${org}, 'purchased', ${supplier}, 'Fatture in Cloud', 'yearly', 200, '2026-01-01', '2027-01-01')
      returning id`).resolves.toHaveLength(1);
    await expect(sql`
      insert into subscriptions (organization_id, direction, service_name, period, amount, starts_on, next_renewal_on)
      values (${org}, 'purchased', 'Senza fornitore', 'yearly', 200, '2026-01-01', '2027-01-01')`).rejects.toThrow(/check/);
  });

  it('un abbonamento venduto richiede cliente e contratto', async () => {
    const client = await newClient();
    await expect(sql`
      insert into subscriptions (organization_id, direction, client_id, service_name, period, amount, starts_on, next_renewal_on)
      values (${org}, 'sold', ${client}, 'Manutenzione', 'monthly', 100, '2026-01-01', '2026-02-01')`).rejects.toThrow(/check/);
  });
});

describe('provvigioni', () => {
  it('un accordo ha una percentuale oppure un importo fisso, non entrambi', async () => {
    const agent = await newSupplier('sales_agent');
    const client = await newClient();
    await expect(sql`
      insert into commission_agreements (organization_id, supplier_id, scope, client_id, base, rate_percent, fixed_amount, valid_from)
      values (${org}, ${agent}, 'client_invoices', ${client}, 'invoiced', 10, 50, '2026-01-01')`).rejects.toThrow(/check/);
  });

  it('una sola maturazione per accordo e fattura', async () => {
    const agent = await newSupplier('sales_agent');
    const client = await newClient();
    const invoice = await newIssuedInvoice(client, '1000.00');
    const [{ id: agreement }] = await sql`
      insert into commission_agreements (organization_id, supplier_id, scope, client_id, base, rate_percent, valid_from)
      values (${org}, ${agent}, 'client_invoices', ${client}, 'invoiced', 10, '2026-01-01') returning id`;
    const accrue = () => sql`
      insert into commissions (organization_id, agreement_id, supplier_id, kind, invoice_id, base_amount, amount, accrued_on)
      values (${org}, ${agreement}, ${agent}, 'accrual', ${invoice}, 1000, 100, '2026-11-01')`;
    await accrue();
    await expect(accrue()).rejects.toThrow(/commissions_accrual_uq/);
  });

  it('lo stesso pagamento con la stessa prova si registra una volta sola', async () => {
    const agent = await newSupplier('sales_agent');
    const client = await newClient();
    const [{ id: agreement }] = await sql`
      insert into commission_agreements (organization_id, supplier_id, scope, client_id, base, rate_percent, valid_from)
      values (${org}, ${agent}, 'client_invoices', ${client}, 'invoiced', 10, '2026-01-01') returning id`;
    const [{ id: commission }] = await sql`
      insert into commissions (organization_id, agreement_id, supplier_id, kind, invoice_id, base_amount, amount, accrued_on, status)
      values (${org}, ${agreement}, ${agent}, 'accrual', ${await newIssuedInvoice(client, '1000.00')}, 1000, 200, '2026-11-01', 'payable')
      returning id`;
    // pagamento e righe coperte insieme (migrazione 0009: la somma delle righe è l'importo)
    const pay = () =>
      sql.begin(async (tx) => {
        const [payment] = await tx`
          insert into commission_payments (organization_id, supplier_id, paid_on, amount, proof_ref, confirmed_by)
          values (${org}, ${agent}, '2026-11-10', 100, 'bonifico-123', ${user}) returning id`;
        await tx`
          insert into commission_payment_items (organization_id, payment_id, commission_id, amount)
          values (${org}, ${payment?.id ?? null}, ${commission}, 100)`;
      });
    await pay();
    await expect(pay()).rejects.toThrow(/duplicate key/);
  });
});

describe('scadenze e F24', () => {
  it('una scadenza non si chiude senza evidenza', async () => {
    const [{ id }] = await sql`
      insert into deadlines (organization_id, kind, title, due_on) values (${org}, 'manual', 'Prova', '2026-12-01')
      returning id`;
    await expect(sql`update deadlines set status = 'closed', closed_at = now() where id = ${id}`).rejects.toThrow(/check/);
    await expect(sql`
      update deadlines set status = 'closed', closed_at = now(), closed_by = ${user}, closure_evidence = 'ricevuta'
      where id = ${id} returning id`).resolves.toHaveLength(1);
  });

  it('la stessa origine non genera due scadenze uguali', async () => {
    const origin = await newClient();
    const insert = () => sql`
      insert into deadlines (organization_id, kind, title, due_on, origin_table, origin_id)
      values (${org}, 'contract_renewal', 'Rinnovo', '2027-01-01', 'contracts', ${origin})`;
    await insert();
    await expect(insert()).rejects.toThrow(/deadlines_origin_uq/);
  });

  it('un F24 risulta pagato solo con data, quietanza e conferma', async () => {
    const [{ id }] = await sql`
      insert into tax_payments (organization_id, title, reference_year, due_on, amount, source, status)
      values (${org}, 'IVA terzo trimestre', 2026, '2026-11-16', 1500, 'manual', 'to_pay') returning id`;
    await expect(sql`update tax_payments set status = 'paid', paid_on = '2026-11-16' where id = ${id}`).rejects.toThrow(/check/);
    await expect(sql`
      update tax_payments set status = 'paid', paid_on = '2026-11-16', receipt_ref = 'quietanza', confirmed_by = ${user}
      where id = ${id} returning id`).resolves.toHaveLength(1);
  });

  it('un F24 arrivato per email richiede il riferimento all\'email', async () => {
    await expect(sql`
      insert into tax_payments (organization_id, title, reference_year, due_on, amount, source)
      values (${org}, 'Da email', 2026, '2026-12-16', 100, 'email')`).rejects.toThrow(/check/);
  });
});
