import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrationsFolder } from '../src/testing.js';

// Solo le rate ancora aperte si abbinano (migrazione 0053), su PostgreSQL reale. Il database usa e getta nasce fermo
// alla 0052: lì si confermano abbinamenti su una rata pagata e su rate di documenti stornati o non più presenti (allora
// ammessi); poi si applica la 0053. Gli abbinamenti di prima restano validi e si annullano come prima; le assegnazioni
// nuove vogliono una rata `not_paid`, non rimossa, di un documento presente e non stornato, con un importo. Dati inventati.

const adminUrl = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? 'postgres://iconweave:iconweave@localhost:5432/iconweave';
const name = `iconweave_test_${randomBytes(6).toString('hex')}`;
let admin: postgres.Sql;
let sql: postgres.Sql;
let folderUntil0052: string;
const ctx = { org: '', user: '', client: '', supplier: '', account: '', profile: '' };

const sha = () => createHash('sha256').update(randomBytes(16)).digest('hex');

/** Migra il database con la cartella indicata (tutte le migrazioni del suo registro). */
async function migrateWith(url: string, folder: string) {
  const client = postgres(url, { max: 1, onnotice: () => undefined });
  try {
    await migrate(drizzle(client), { migrationsFolder: folder });
  } finally {
    await client.end();
  }
}

/** Copia della cartella delle migrazioni con il registro fermo alla 0052. */
function folderUpTo0052(): string {
  const dir = mkdtempSync(join(tmpdir(), 'iconweave-0052-'));
  cpSync(migrationsFolder, dir, { recursive: true });
  const journalPath = join(dir, 'meta', '_journal.json');
  const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: Array<{ idx: number; tag: string }> };
  journal.entries = journal.entries.filter((entry) => entry.idx <= 52);
  expect(journal.entries.at(-1)?.tag).toBe('0052_riconciliazione');
  writeFileSync(journalPath, JSON.stringify(journal));
  return dir;
}

async function movement(amount: string): Promise<string> {
  return sql.begin(async (tx) => {
    const [imp] = await tx`
      insert into bank_statement_imports (organization_id, account_id, file_name, file_sha256, statement_index, statement_count,
        period_from, period_to, entries_read, entries_new, entries_existing, pending_skipped, uploaded_by, format, profile_id)
      values (${ctx.org}, ${ctx.account}, 'e.csv', ${sha()}, 0, 1, '2026-10-01', '2026-10-31', 1, 1, 0, 0, ${ctx.user}, 'csv', ${ctx.profile})
      returning id`;
    const [row] = await tx`
      insert into bank_transactions (organization_id, account_id, import_id, booking_date, amount, direction, dedup_key, entry_kind)
      values (${ctx.org}, ${ctx.account}, ${imp.id}, '2026-10-15', ${amount}, ${amount.startsWith('-') ? 'outgoing' : 'incoming'},
        ${`hash:${sha()}`}, 'transaction')
      returning id`;
    return row.id as string;
  });
}

interface RateInput {
  amount: string;
  status?: 'paid' | 'not_paid' | 'reversed';
  removed?: boolean;
}

/** Una fattura (o nota di credito) con le sue rate; restituisce la fattura e le rate. */
async function document(rates: RateInput[], options: { type?: 'invoice' | 'credit_note'; direction?: 'issued' | 'received' } = {}) {
  const direction = options.direction ?? 'issued';
  const total = rates.reduce((sum, rate) => sum + Number(rate.amount), 0).toFixed(2);
  const [invoice] = await sql`
    insert into invoices ${sql({
      organization_id: ctx.org,
      direction,
      document_type: options.type ?? 'invoice',
      fic_document_id: randomUUID(),
      number: `F${randomBytes(2).toString('hex')}`,
      issue_date: '2026-10-01',
      net_amount: total,
      vat_amount: '0',
      total_amount: total,
      currency: 'EUR',
      source_hash: 'h',
      ...(direction === 'issued' ? { client_id: ctx.client } : { supplier_id: ctx.supplier }),
    })} returning id`;
  const ids: string[] = [];
  for (const rate of rates) {
    const status = rate.status ?? 'not_paid';
    const [row] = await sql`
      insert into invoice_payments ${sql({
        organization_id: ctx.org,
        invoice_id: invoice.id,
        fic_payment_id: randomUUID(),
        due_date: '2026-10-20',
        amount: rate.amount,
        currency: 'EUR',
        status,
        paid_on: status === 'paid' ? '2026-10-15' : null,
        source_hash: 'h',
        removed_at: rate.removed ? new Date() : null,
      })} returning id`;
    ids.push(row.id as string);
  }
  return { invoice: invoice.id as string, rates: ids };
}

/** Abbinamento confermato con un'assegnazione, in una transazione. */
const confirm = (tx: string, pay: string, amount: string) =>
  sql.begin(async (db) => {
    const [match] = await db`insert into payment_matches (organization_id, confirmed_by) values (${ctx.org}, ${ctx.user}) returning id`;
    await db`insert into payment_match_allocations (organization_id, match_id, bank_transaction_id, invoice_payment_id, amount, currency)
      values (${ctx.org}, ${match.id}, ${tx}, ${pay}, ${amount}, 'EUR')`;
    return match.id as string;
  });

const cancel = (id: string) =>
  sql`update payment_matches set status = 'cancelled', cancelled_by = ${ctx.user}, cancelled_at = now(), cancel_reason = 'Prova'
    where organization_id = ${ctx.org} and id = ${id}`;

/** Abbinamenti confermati sotto la 0052, prima della 0053. */
const before = { paid: '', reversedSibling: '', missing: '', paidRate: '', paidMovement: '' };

beforeAll(async () => {
  admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
  await admin.unsafe(`create database ${name}`);
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  folderUntil0052 = folderUpTo0052();
  await migrateWith(url.toString(), folderUntil0052);
  sql = postgres(url.toString(), { max: 2, onnotice: () => undefined });

  [{ id: ctx.org }] = await sql`insert into organizations (name) values ('Prova') returning id`;
  [{ id: ctx.user }] = await sql`insert into users (organization_id, email, full_name) values (${ctx.org}, 'prova@example.test', 'Prova') returning id`;
  [{ id: ctx.client }] = await sql`insert into clients (organization_id, kind, name) values (${ctx.org}, 'company', 'Cliente') returning id`;
  [{ id: ctx.supplier }] = await sql`insert into suppliers (organization_id, kind, name) values (${ctx.org}, 'supplier', 'Fornitore') returning id`;
  [{ id: ctx.account }] = await sql`
    insert into bank_accounts (organization_id, name, iban, created_by) values (${ctx.org}, 'Conto', 'IT60X0542811101000000123456', ${ctx.user}) returning id`;
  const config = {
    format: 'csv', delimiter: ',', encoding: 'utf-8', headerRow: 1, skipTop: 0, skipBottom: 0, dateFormat: 'dd/mm/yyyy',
    decimalSeparator: ',', thousandsSeparator: '.',
    columns: { bookingDate: { kind: 'header', header: 'Data' }, valueDate: null, amount: { mode: 'single', amount: { kind: 'header', header: 'Importo' } }, description: null, counterparty: null, reference: null },
  };
  [{ id: ctx.profile }] = await sql`
    insert into bank_import_profiles (organization_id, account_id, format, version, config, created_by)
    values (${ctx.org}, ${ctx.account}, 'csv', 1, ${sql.json(config as postgres.JSONValue)}, ${ctx.user}) returning id`;

  // Sotto la 0052 una rata pagata in Fatture in Cloud, una rata «da pagare» di un documento stornato e una di un
  // documento non più presente si abbinavano.
  const paid = await document([{ amount: '100.00', status: 'paid' }]);
  before.paidRate = paid.rates[0] as string;
  before.paidMovement = await movement('100.00');
  before.paid = await confirm(before.paidMovement, before.paidRate, '100.00');
  const reversed = await document([{ amount: '40.00' }, { amount: '10.00', status: 'reversed' }]);
  before.reversedSibling = await confirm(await movement('40.00'), reversed.rates[0] as string, '40.00');
  const missing = await document([{ amount: '30.00' }]);
  await sql`update invoices set missing_since = now() where id = ${missing.invoice}`;
  before.missing = await confirm(await movement('30.00'), missing.rates[0] as string, '30.00');

  await migrateWith(url.toString(), migrationsFolder);
});

afterAll(async () => {
  await sql?.end();
  if (admin) {
    await admin.unsafe(`drop database if exists ${name} with (force)`);
    await admin.end();
  }
  if (folderUntil0052) rmSync(folderUntil0052, { recursive: true, force: true });
});

describe('migrazione 0053', () => {
  it('applicata sopra la 0052: nessuna tabella nuova (72)', async () => {
    const [{ n }] = await sql`select count(*)::int as n from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`;
    expect(n).toBeGreaterThanOrEqual(72);
    const journal = JSON.parse(readFileSync(join(migrationsFolder, 'meta', '_journal.json'), 'utf8')) as { entries: Array<{ when: number; tag: string }> };
    const entry = journal.entries.find((item) => item.tag === '0053_rate_aperte');
    // applicata (le migrazioni successive, dalla 0054, possono seguirla)
    const [{ n: applied }] = await sql`select count(*)::int as n from drizzle.__drizzle_migrations where created_at = ${String(entry?.when)}`;
    expect(applied).toBe(1);
  });

  it('gli abbinamenti confermati prima restano validi e si annullano come prima', async () => {
    const rows = await sql`select id, status from payment_matches where id in ${sql([before.paid, before.reversedSibling, before.missing])}`;
    expect(rows.map((row) => row.status)).toEqual(['confirmed', 'confirmed', 'confirmed']);
    for (const id of [before.paid, before.reversedSibling, before.missing]) await cancel(id);
    const after = await sql`select status from payment_matches where id in ${sql([before.paid, before.reversedSibling, before.missing])}`;
    expect(after.map((row) => row.status)).toEqual(['cancelled', 'cancelled', 'cancelled']);
    // annullato, la rata pagata non si riabbina più
    await expect(confirm(before.paidMovement, before.paidRate, '100.00')).rejects.toThrow(/payment_match_installment_not_allowed: la rata è già pagata/);
  });
});

describe('guardiano delle assegnazioni: solo rate aperte', () => {
  it('rata «da pagare» di un documento presente e non stornato: ammessa', async () => {
    const open = await document([{ amount: '25.00' }]);
    await confirm(await movement('25.00'), open.rates[0] as string, '25.00');
  });

  it('rata pagata in Fatture in Cloud: rifiutata', async () => {
    const paid = await document([{ amount: '26.00', status: 'paid' }]);
    await expect(confirm(await movement('26.00'), paid.rates[0] as string, '26.00')).rejects.toThrow(
      /payment_match_installment_not_allowed: la rata è già pagata in Fatture in Cloud/,
    );
  });

  it('rata stornata o rimossa: rifiutata come prima', async () => {
    const reversed = await document([{ amount: '27.00', status: 'reversed' }]);
    const removed = await document([{ amount: '27.00', removed: true }]);
    const tx = await movement('27.00');
    for (const rate of [reversed.rates[0], removed.rates[0]]) {
      await expect(confirm(tx, rate as string, '27.00')).rejects.toThrow(/payment_match_installment_not_allowed: la rata è rimossa/);
    }
  });

  it('documento con una sola rata stornata: nessuna delle sue rate si abbina', async () => {
    const doc = await document([{ amount: '28.00' }, { amount: '28.00' }, { amount: '5.00', status: 'reversed' }]);
    const tx = await movement('28.00');
    for (const rate of doc.rates.slice(0, 2)) {
      await expect(confirm(tx, rate, '28.00')).rejects.toThrow(/payment_match_installment_not_allowed: il documento è stornato/);
    }
  });

  it('nota di credito stornata: rifiutata (rimborso al cliente in uscita)', async () => {
    const credit = await document([{ amount: '29.00' }, { amount: '1.00', status: 'reversed' }], { type: 'credit_note' });
    await expect(confirm(await movement('-29.00'), credit.rates[0] as string, '29.00')).rejects.toThrow(/il documento è stornato/);
    const freeCredit = await document([{ amount: '29.00' }], { type: 'credit_note' });
    await confirm(await movement('-29.00'), freeCredit.rates[0] as string, '29.00');
  });

  it('una rata stornata ma rimossa da Fatture in Cloud non rende stornato il documento', async () => {
    const doc = await document([{ amount: '31.00' }, { amount: '31.00', status: 'reversed', removed: true }]);
    await confirm(await movement('31.00'), doc.rates[0] as string, '31.00');
  });

  it('documento non più presente in Fatture in Cloud: rifiutato; tornato presente: ammesso', async () => {
    const doc = await document([{ amount: '32.00' }]);
    await sql`update invoices set missing_since = now() where id = ${doc.invoice}`;
    const tx = await movement('32.00');
    await expect(confirm(tx, doc.rates[0] as string, '32.00')).rejects.toThrow(/il documento non è più presente in Fatture in Cloud/);
    await sql`update invoices set missing_since = null where id = ${doc.invoice}`;
    await confirm(tx, doc.rates[0] as string, '32.00');
  });

  it('rata a importo zero o con il residuo esaurito: rifiutata', async () => {
    const zero = await document([{ amount: '0.00' }]);
    await expect(confirm(await movement('33.00'), zero.rates[0] as string, '0.01')).rejects.toThrow(
      /payment_match_installment_not_allowed: la rata non ha un importo/,
    );
    const full = await document([{ amount: '34.00' }]);
    await confirm(await movement('34.00'), full.rates[0] as string, '34.00');
    await expect(confirm(await movement('34.00'), full.rates[0] as string, '0.01')).rejects.toThrow(/payment_match_installment_exceeded/);
  });

  it('il messaggio resta tradotto dall\'API (prefisso invariato) e il codice è una violazione di controllo', async () => {
    const paid = await document([{ amount: '35.00', status: 'paid' }]);
    await expect(confirm(await movement('35.00'), paid.rates[0] as string, '35.00')).rejects.toMatchObject({ code: '23514' });
  });
});
