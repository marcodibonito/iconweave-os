import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Vista invoice_balances (migrazione 0008), su PostgreSQL reale: lo stato di pagamento si calcola dalle rate valide
// (non rimosse, non stornate), mai dal totale lordo. Così una fattura con ritenuta d'acconto o in split payment,
// dove il dovuto è minore del totale, risulta pagata quando tutte le sue rate sono pagate. Dalla 0057 un documento con
// tutte le rate non rimosse stornate è «stornato» (`reversed`), con dovuto e residuo a zero.

let testDb: TestDatabase;
let sql: postgres.Sql;
let org: string;
let otherOrg: string;
let client: string;
let otherClient: string;
let supplier: string;

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  [{ id: org }] = await sql`insert into organizations (name) values ('Prova') returning id`;
  [{ id: otherOrg }] = await sql`insert into organizations (name) values ('Altra') returning id`;
  [{ id: client }] = await sql`
    insert into clients (organization_id, kind, name) values (${org}, 'company', 'Cliente') returning id`;
  [{ id: otherClient }] = await sql`
    insert into clients (organization_id, kind, name) values (${otherOrg}, 'company', 'Cliente altrui') returning id`;
  [{ id: supplier }] = await sql`
    insert into suppliers (organization_id, kind, name) values (${org}, 'supplier', 'Fornitore') returning id`;
});

afterAll(async () => {
  await sql?.end();
  await testDb?.drop();
});

type Doc = { total: string; direction?: 'issued' | 'received'; type?: 'invoice' | 'credit_note'; organization?: string };

async function invoice({ total, direction = 'issued', type = 'invoice', organization = org }: Doc): Promise<string> {
  const counterpart =
    direction === 'issued'
      ? { client_id: organization === org ? client : otherClient }
      : { supplier_id: supplier };
  const [row] = await sql`
    insert into invoices ${sql({
      organization_id: organization,
      direction,
      document_type: type,
      fic_document_id: randomUUID(),
      number: '1',
      issue_date: '2026-11-01',
      net_amount: total,
      vat_amount: '0',
      total_amount: total,
      source_hash: 'h',
      ...counterpart,
    })} returning id`;
  return row?.id as string;
}

type Instalment = {
  amount: string;
  status: 'paid' | 'not_paid' | 'reversed';
  due?: string;
  paidOn?: string;
  removed?: boolean;
};

async function instalments(invoiceId: string, rows: Instalment[], organization = org): Promise<void> {
  for (const r of rows) {
    await sql`
      insert into invoice_payments ${sql({
        organization_id: organization,
        invoice_id: invoiceId,
        fic_payment_id: randomUUID(),
        due_date: r.due ?? '2026-11-30',
        amount: r.amount,
        status: r.status,
        paid_on: r.status === 'paid' ? (r.paidOn ?? '2026-11-20') : null,
        source_hash: 'h',
        removed_at: r.removed ? new Date() : null,
      })}`;
  }
}

async function balance(invoiceId: string) {
  const [row] = await sql`
    select payment_status, total_amount, due_amount, paid_amount, open_amount,
           last_paid_on::text as last_paid_on, next_due_date::text as next_due_date
    from invoice_balances where invoice_id = ${invoiceId}`;
  return row;
}

describe('saldo calcolato dalle rate', () => {
  it("ritenuta d'acconto saldata: totale 1220,00, rata unica 1020,00 pagata ⇒ pagata, residuo zero", async () => {
    const id = await invoice({ total: '1220.00' });
    await instalments(id, [{ amount: '1020.00', status: 'paid', paidOn: '2026-11-15' }]);
    expect(await balance(id)).toMatchObject({
      payment_status: 'paid',
      total_amount: '1220.00',
      due_amount: '1020.00',
      paid_amount: '1020.00',
      open_amount: '0.00',
      last_paid_on: '2026-11-15',
      next_due_date: null,
    });
  });

  it('split payment saldato: totale 1220,00, rata 1000,00 pagata ⇒ pagata', async () => {
    const id = await invoice({ total: '1220.00' });
    await instalments(id, [{ amount: '1000.00', status: 'paid' }]);
    expect(await balance(id)).toMatchObject({
      payment_status: 'paid',
      due_amount: '1000.00',
      paid_amount: '1000.00',
      open_amount: '0.00',
    });
  });

  it('due rate, una pagata ⇒ parziale, con il residuo della rata aperta', async () => {
    const id = await invoice({ total: '1220.00' });
    await instalments(id, [
      { amount: '510.00', status: 'paid', due: '2026-11-30', paidOn: '2026-11-28' },
      { amount: '510.00', status: 'not_paid', due: '2026-12-31' },
    ]);
    expect(await balance(id)).toMatchObject({
      payment_status: 'partial',
      due_amount: '1020.00',
      paid_amount: '510.00',
      open_amount: '510.00',
      last_paid_on: '2026-11-28',
      next_due_date: '2026-12-31',
    });
  });

  it('una rata stornata è ignorata', async () => {
    const id = await invoice({ total: '1220.00' });
    await instalments(id, [
      { amount: '1220.00', status: 'reversed', due: '2026-10-31' },
      { amount: '1020.00', status: 'paid' },
    ]);
    expect(await balance(id)).toMatchObject({
      payment_status: 'paid',
      due_amount: '1020.00',
      paid_amount: '1020.00',
      open_amount: '0.00',
    });
  });

  it('una rata stornata non pagata non tiene aperta la fattura né decide la prossima scadenza', async () => {
    const id = await invoice({ total: '500.00' });
    await instalments(id, [
      { amount: '500.00', status: 'reversed', due: '2026-11-01' },
      { amount: '500.00', status: 'not_paid', due: '2026-12-15' },
    ]);
    expect(await balance(id)).toMatchObject({ payment_status: 'unpaid', open_amount: '500.00', next_due_date: '2026-12-15' });
  });

  it('una rata rimossa da Fatture in Cloud è ignorata', async () => {
    const id = await invoice({ total: '1220.00' });
    await instalments(id, [
      { amount: '200.00', status: 'not_paid', due: '2026-11-25', removed: true },
      { amount: '300.00', status: 'paid', paidOn: '2026-12-01', removed: true },
      { amount: '1020.00', status: 'paid', paidOn: '2026-11-20' },
    ]);
    expect(await balance(id)).toMatchObject({
      payment_status: 'paid',
      due_amount: '1020.00',
      paid_amount: '1020.00',
      open_amount: '0.00',
      last_paid_on: '2026-11-20',
      next_due_date: null,
    });
  });

  it('senza rate ⇒ non pagata, residuo e dovuto pari al totale', async () => {
    const id = await invoice({ total: '1220.00' });
    expect(await balance(id)).toMatchObject({
      payment_status: 'unpaid',
      due_amount: '1220.00',
      paid_amount: '0.00',
      open_amount: '1220.00',
      last_paid_on: null,
      next_due_date: null,
    });
  });

  it('con sole rate rimosse vale come senza rate', async () => {
    const id = await invoice({ total: '300.00' });
    await instalments(id, [
      { amount: '300.00', status: 'not_paid', removed: true },
      { amount: '300.00', status: 'paid', removed: true },
    ]);
    expect(await balance(id)).toMatchObject({
      payment_status: 'unpaid',
      due_amount: '300.00',
      paid_amount: '0.00',
      open_amount: '300.00',
    });
  });

  it('importi con i centesimi, senza arrotondamenti', async () => {
    const id = await invoice({ total: '1000.01' });
    await instalments(id, [
      { amount: '333.33', status: 'paid' },
      { amount: '333.33', status: 'paid' },
      { amount: '333.35', status: 'not_paid', due: '2027-01-31' },
    ]);
    expect(await balance(id)).toMatchObject({
      payment_status: 'partial',
      due_amount: '1000.01',
      paid_amount: '666.66',
      open_amount: '333.35',
    });
  });

  it('lo stato si decide sul numero di rate: una rata pagata a importo zero rende la fattura pagata', async () => {
    const id = await invoice({ total: '0.00' });
    await instalments(id, [{ amount: '0.00', status: 'paid' }]);
    expect(await balance(id)).toMatchObject({ payment_status: 'paid', paid_amount: '0.00', open_amount: '0.00' });
  });

  it('una rata aperta a importo zero tiene la fattura parziale, non pagata', async () => {
    const id = await invoice({ total: '100.00' });
    await instalments(id, [
      { amount: '100.00', status: 'paid' },
      { amount: '0.00', status: 'not_paid', due: '2026-12-31' },
    ]);
    expect(await balance(id)).toMatchObject({ payment_status: 'partial', paid_amount: '100.00', open_amount: '0.00' });
  });

  it('fatture ricevute: stessa regola', async () => {
    const id = await invoice({ total: '122.00', direction: 'received' });
    await instalments(id, [{ amount: '100.00', status: 'paid' }]);
    expect(await balance(id)).toMatchObject({ payment_status: 'paid', open_amount: '0.00' });
  });

  it('nota di credito: importi positivi come la fattura, stessa regola, nessuna compensazione', async () => {
    const original = await invoice({ total: '1220.00' });
    await instalments(original, [{ amount: '1220.00', status: 'not_paid', due: '2026-12-31' }]);
    const credit = await invoice({ total: '1220.00', type: 'credit_note' });
    expect(await balance(credit)).toMatchObject({ payment_status: 'unpaid', open_amount: '1220.00' });
    await instalments(credit, [{ amount: '1220.00', status: 'paid' }]);
    expect(await balance(credit)).toMatchObject({ payment_status: 'paid', open_amount: '0.00' });
    expect(await balance(original)).toMatchObject({ payment_status: 'unpaid', open_amount: '1220.00' });
  });
});

describe('documenti stornati (migrazione 0057)', () => {
  it("fattura con l'unica rata stornata ⇒ stornata, dovuto e residuo a zero, nessuna scadenza", async () => {
    const id = await invoice({ total: '1220.00' });
    await instalments(id, [{ amount: '1220.00', status: 'reversed', due: '2026-10-31' }]);
    expect(await balance(id)).toMatchObject({
      payment_status: 'reversed',
      total_amount: '1220.00',
      due_amount: '0.00',
      paid_amount: '0.00',
      open_amount: '0.00',
      last_paid_on: null,
      next_due_date: null,
    });
  });

  it('fattura con tutte le rate stornate ⇒ stornata', async () => {
    const id = await invoice({ total: '1000.00' });
    await instalments(id, [
      { amount: '500.00', status: 'reversed', due: '2026-11-30' },
      { amount: '500.00', status: 'reversed', due: '2026-12-31' },
    ]);
    expect(await balance(id)).toMatchObject({ payment_status: 'reversed', due_amount: '0.00', open_amount: '0.00' });
  });

  it('nota di credito emessa con la rata stornata ⇒ stornata, stessa regola', async () => {
    const id = await invoice({ total: '244.00', type: 'credit_note' });
    await instalments(id, [{ amount: '244.00', status: 'reversed' }]);
    expect(await balance(id)).toMatchObject({ payment_status: 'reversed', due_amount: '0.00', open_amount: '0.00' });
  });

  it('nota di credito ricevuta con la rata stornata ⇒ stornata', async () => {
    const id = await invoice({ total: '50.00', type: 'credit_note', direction: 'received' });
    await instalments(id, [{ amount: '50.00', status: 'reversed' }]);
    expect(await balance(id)).toMatchObject({ payment_status: 'reversed', due_amount: '0.00', open_amount: '0.00' });
  });

  it('fattura ricevuta con la rata stornata ⇒ stornata', async () => {
    const id = await invoice({ total: '122.00', direction: 'received' });
    await instalments(id, [{ amount: '122.00', status: 'reversed' }]);
    expect(await balance(id)).toMatchObject({ payment_status: 'reversed', due_amount: '0.00', open_amount: '0.00' });
  });

  it('stornata in parte con una rata da pagare ⇒ come prima: da pagare, le stornate non contano', async () => {
    const id = await invoice({ total: '600.00' });
    await instalments(id, [
      { amount: '300.00', status: 'reversed', due: '2026-11-01' },
      { amount: '300.00', status: 'not_paid', due: '2026-12-01' },
    ]);
    expect(await balance(id)).toMatchObject({
      payment_status: 'unpaid',
      due_amount: '300.00',
      paid_amount: '0.00',
      open_amount: '300.00',
      next_due_date: '2026-12-01',
    });
  });

  it('stornata in parte con rate pagate e da pagare ⇒ parziale', async () => {
    const id = await invoice({ total: '900.00' });
    await instalments(id, [
      { amount: '300.00', status: 'reversed' },
      { amount: '300.00', status: 'paid', paidOn: '2026-11-10' },
      { amount: '300.00', status: 'not_paid', due: '2026-12-31' },
    ]);
    expect(await balance(id)).toMatchObject({
      payment_status: 'partial',
      due_amount: '600.00',
      paid_amount: '300.00',
      open_amount: '300.00',
    });
  });

  it('nota di credito stornata in parte con la rata valida pagata ⇒ pagata', async () => {
    const id = await invoice({ total: '200.00', type: 'credit_note' });
    await instalments(id, [
      { amount: '100.00', status: 'reversed' },
      { amount: '100.00', status: 'paid' },
    ]);
    expect(await balance(id)).toMatchObject({ payment_status: 'paid', due_amount: '100.00', open_amount: '0.00' });
  });

  it('una rata stornata e una rimossa da pagare ⇒ stornata: le rimosse non contano mai', async () => {
    const id = await invoice({ total: '300.00' });
    await instalments(id, [
      { amount: '300.00', status: 'reversed' },
      { amount: '300.00', status: 'not_paid', removed: true },
      { amount: '300.00', status: 'paid', removed: true },
    ]);
    expect(await balance(id)).toMatchObject({
      payment_status: 'reversed',
      due_amount: '0.00',
      paid_amount: '0.00',
      open_amount: '0.00',
    });
  });

  it('nota di credito senza rate ⇒ non pagata con il totale, come prima', async () => {
    const id = await invoice({ total: '80.00', type: 'credit_note' });
    expect(await balance(id)).toMatchObject({ payment_status: 'unpaid', due_amount: '80.00', open_amount: '80.00' });
  });

  it('la vista ha le stesse colonne di prima, nello stesso ordine', async () => {
    const columns = await sql`
      select column_name from information_schema.columns
      where table_schema = 'public' and table_name = 'invoice_balances' order by ordinal_position`;
    expect(columns.map((c) => c.column_name)).toEqual([
      'invoice_id',
      'organization_id',
      'direction',
      'total_amount',
      'due_amount',
      'paid_amount',
      'open_amount',
      'last_paid_on',
      'next_due_date',
      'payment_status',
    ]);
  });
});

describe('isolamento tra aziende', () => {
  it("una rata non si collega a una fattura di un'altra azienda", async () => {
    const id = await invoice({ total: '100.00' });
    await expect(instalments(id, [{ amount: '100.00', status: 'paid' }], otherOrg)).rejects.toMatchObject({
      code: '23503',
    });
    expect(await balance(id)).toMatchObject({ payment_status: 'unpaid', open_amount: '100.00' });
  });

  it("ogni riga della vista porta l'azienda della fattura e conta solo le sue rate", async () => {
    const mine = await invoice({ total: '100.00' });
    const theirs = await invoice({ total: '100.00', organization: otherOrg });
    await instalments(theirs, [{ amount: '100.00', status: 'paid' }], otherOrg);
    const rows = await sql`
      select invoice_id, organization_id, payment_status from invoice_balances where invoice_id in (${mine}, ${theirs})`;
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.invoice_id === mine)).toMatchObject({ organization_id: org, payment_status: 'unpaid' });
    expect(rows.find((r) => r.invoice_id === theirs)).toMatchObject({ organization_id: otherOrg, payment_status: 'paid' });
  });
});
