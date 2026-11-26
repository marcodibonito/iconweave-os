import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as schema from '../src/generated/schema.js';
import { createDatabase, loadFinanceFacts } from '../src/index.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Lettura dei fatti del cruscotto (`loadFinanceFacts`) su PostgreSQL reale: solo l'azienda indicata, somme esatte senza
// segno per tipo di documento, rate rimosse e stornate fuori, F24 pagati e annullati fuori, giorno di chiusura delle
// trattative a Roma; e la lettura funziona su una connessione di sola lettura, dove nessuna scrittura passa.

let testDb: TestDatabase;
let sql: postgres.Sql;
let org: string;
let otherOrg: string;

const range = { year: 2026, invoicesFrom: '2025-01-01', invoicesTo: '2026-12-31', paidFrom: '2025-01-01', paidTo: '2026-11-13' };

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  [{ id: org }] = await sql`insert into organizations (name) values ('Prova') returning id`;
  [{ id: otherOrg }] = await sql`insert into organizations (name) values ('Altra') returning id`;
  for (const organization of [org, otherOrg]) {
    const [{ id: client }] = await sql`
      insert into clients (organization_id, kind, name) values (${organization}, 'company', 'Cliente') returning id`;
    const amount = organization === org ? '100.10' : '777.00';
    const [{ id: invoice }] = await sql`
      insert into invoices (organization_id, direction, client_id, fic_document_id, number, issue_date, net_amount,
                            vat_amount, total_amount, source_hash)
      values (${organization}, 'issued', ${client}, 'd1', '1', '2026-03-15', ${amount}, '22.02', '122.12', 'h') returning id`;
    await sql`
      insert into invoices (organization_id, direction, document_type, client_id, fic_document_id, number, issue_date,
                            net_amount, vat_amount, total_amount, source_hash)
      values (${organization}, 'issued', 'credit_note', ${client}, 'd2', '1/NC', '2026-03-20', '0.20', '0.04', '0.24', 'h')`;
    await sql`
      insert into invoice_payments (organization_id, invoice_id, fic_payment_id, due_date, amount, status, paid_on, removed_at, source_hash)
      values (${organization}, ${invoice}, 'p1', '2026-04-15', '61.06', 'not_paid', null, null, 'h'),
             (${organization}, ${invoice}, 'p2', '2026-04-15', '61.06', 'paid', '2026-04-20', null, 'h'),
             (${organization}, ${invoice}, 'p3', '2026-04-15', '999.00', 'not_paid', null, now(), 'h'),
             (${organization}, ${invoice}, 'p4', '2026-04-15', '50.00', 'reversed', null, null, 'h')`;
    await sql`
      insert into tax_payments (organization_id, title, reference_year, source, status, amount, due_on)
      values (${organization}, 'F24', 2026, 'manual', 'to_pay', '10.00', '2026-11-16'),
             (${organization}, 'F24', 2026, 'manual', 'cancelled', '20.00', '2026-11-16')`;
    await sql`
      insert into opportunities (organization_id, client_id, title, stage, lost_reason, updated_at)
      values (${organization}, ${client}, 'T', 'lost', 'Prezzo', '2026-03-28T23:30:00Z')`;
  }
});

afterAll(async () => {
  await sql?.end();
  await testDb?.drop();
});

describe('fatti del cruscotto', () => {
  it('solo l’azienda indicata, somme esatte senza segno per tipo di documento', async () => {
    const { db, close } = createDatabase(testDb.url, { max: 1 });
    try {
      const facts = await loadFinanceFacts(db, org, range);
      const months = facts.invoiceMonths.sort((a, b) => a.documentType.localeCompare(b.documentType));
      expect(months).toEqual([
        { direction: 'issued', year: 2026, month: 3, currency: 'EUR', documentType: 'credit_note', count: 1, missing: 0, net: '0.20', vat: '0.04' },
        { direction: 'issued', year: 2026, month: 3, currency: 'EUR', documentType: 'invoice', count: 1, missing: 0, net: '100.10', vat: '22.02' },
      ]);
      expect(facts.counterparties.map((item) => [item.documentType, item.net])).toEqual(
        expect.arrayContaining([
          ['invoice', '100.10'],
          ['credit_note', '0.20'],
        ]),
      );
      // rata rimossa e rata stornata fuori; la nota di credito senza rate è contata a parte
      expect(facts.openInstallments).toEqual([
        expect.objectContaining({ direction: 'issued', documentType: 'invoice', dueDate: '2026-04-15', count: 1, amount: '61.06' }),
      ]);
      expect(facts.paidInstallments).toEqual([
        expect.objectContaining({ issueDate: '2026-03-15', paidOn: '2026-04-20', count: 1, amount: '61.06' }),
      ]);
      expect(facts.withoutInstallments).toEqual([{ direction: 'issued', currency: 'EUR', documentType: 'credit_note', count: 1, total: '0.24' }]);
      expect(facts.taxPayments).toEqual([{ status: 'to_pay', dueOn: '2026-11-16', hasAmount: true, currency: 'EUR', count: 1, amount: '10.00' }]);
      // 23:30 UTC del 28/03/2026 = 00:30 del 29/03 a Roma (giorno del cambio d'ora)
      expect(facts.opportunities).toEqual([{ stage: 'lost', currency: 'EUR', closedOn: '2026-03-29', count: 1, valued: 0, value: '0.00' }]);
      expect(facts.openCommissionReviews).toBe(0);
      expect(facts.subscriptions).toEqual([]);
      expect(facts.leads).toEqual([]);
    } finally {
      await close();
    }
  });

  it('un documento con tutte le rate stornate (0057) non è aperto né «senza rate»; uno senza rate resta contato a parte', async () => {
    const [{ id: third }] = await sql`insert into organizations (name) values ('Stornate') returning id`;
    const [{ id: client }] = await sql`
      insert into clients (organization_id, kind, name) values (${third}, 'company', 'Cliente') returning id`;
    const [{ id: reversed }] = await sql`
      insert into invoices (organization_id, direction, client_id, fic_document_id, number, issue_date, net_amount,
                            vat_amount, total_amount, source_hash)
      values (${third}, 'issued', ${client}, 's1', '1', '2026-05-10', '100.00', '22.00', '122.00', 'h') returning id`;
    const [{ id: reversedNote }] = await sql`
      insert into invoices (organization_id, direction, document_type, client_id, fic_document_id, number, issue_date,
                            net_amount, vat_amount, total_amount, source_hash)
      values (${third}, 'issued', 'credit_note', ${client}, 's2', '1/NC', '2026-05-11', '10.00', '2.20', '12.20', 'h') returning id`;
    await sql`
      insert into invoices (organization_id, direction, client_id, fic_document_id, number, issue_date, net_amount,
                            vat_amount, total_amount, source_hash)
      values (${third}, 'issued', ${client}, 's3', '2', '2026-05-12', '50.00', '11.00', '61.00', 'h')`;
    await sql`
      insert into invoice_payments (organization_id, invoice_id, fic_payment_id, due_date, amount, status, paid_on, removed_at, source_hash)
      values (${third}, ${reversed}, 'r1', '2026-06-10', '122.00', 'reversed', null, null, 'h'),
             (${third}, ${reversed}, 'r2', '2026-06-10', '122.00', 'not_paid', null, now(), 'h'),
             (${third}, ${reversedNote}, 'r3', '2026-06-11', '12.20', 'reversed', null, null, 'h')`;
    const { db, close } = createDatabase(testDb.url, { max: 1 });
    try {
      const facts = await loadFinanceFacts(db, third, range);
      expect(facts.openInstallments).toEqual([]);
      expect(facts.withoutInstallments).toEqual([{ direction: 'issued', currency: 'EUR', documentType: 'invoice', count: 1, total: '61.00' }]);
      // il fatturato per data del documento non dipende dallo stato di pagamento: le stornate restano documenti emessi
      expect(facts.invoiceMonths.map((item) => [item.documentType, item.count])).toEqual(
        expect.arrayContaining([
          ['invoice', 2],
          ['credit_note', 1],
        ]),
      );
      const balances = await sql`
        select payment_status, open_amount from invoice_balances where invoice_id in (${reversed}, ${reversedNote})`;
      expect(balances).toEqual([
        { payment_status: 'reversed', open_amount: '0.00' },
        { payment_status: 'reversed', open_amount: '0.00' },
      ]);
    } finally {
      await close();
    }
  });

  it('funziona su una connessione di sola lettura, dove una scrittura è rifiutata', async () => {
    const client = postgres(testDb.url, { max: 1, onnotice: () => undefined, connection: { default_transaction_read_only: true } });
    try {
      const db = drizzle(client, { schema });
      const facts = await loadFinanceFacts(db, otherOrg, range);
      expect(facts.invoiceMonths.find((item) => item.documentType === 'invoice')?.net).toBe('777.00');
      await expect(client`insert into organizations (name) values ('Scrittura')`).rejects.toThrow(/read-only/);
    } finally {
      await client.end();
    }
  });
});
