import type { InvoiceListResponse, InvoiceMonthlySummaryResponse } from '@iconweave/contracts';
import { schema } from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, startHarness } from '../testing/crm-harness.js';

// Totali sotto l'elenco delle fatture (`totals` di GET /invoices), via HTTP su PostgreSQL reale: coprono tutte le pagine,
// sottraggono le note di credito in totale, dovuto e residuo, separano le valute, valgono zero su un elenco vuoto,
// seguono ogni filtro e coincidono con il riepilogo per mese.

let h: Harness;
let api: Api;

function cents(amount: string): bigint {
  const match = /^(-?)(\d+)\.(\d{2})$/.exec(amount);
  if (!match) throw new Error(`Importo inatteso: ${amount}`);
  const value = BigInt(match[2] ?? '0') * 100n + BigInt(match[3] ?? '0');
  return match[1] === '-' ? -value : value;
}

const formatCents = (value: bigint): string => {
  const negative = value < 0n;
  const abs = negative ? -value : value;
  return `${negative ? '-' : ''}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
};

const list = (query: string, session?: string) => api<InvoiceListResponse>(`/invoices?${query}`, session ? { session } : undefined);

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
  const org = h.organizationA;
  const db = h.db;
  const id = (rows: { id: string }[]) => rows[0]?.id ?? '';
  const rossi = id(await db.insert(schema.clients).values({ organizationId: org, kind: 'company', name: 'Rossi Srl' }).returning({ id: schema.clients.id }));
  const bianchi = id(await db.insert(schema.clients).values({ organizationId: org, kind: 'company', name: 'Bianchi Spa' }).returning({ id: schema.clients.id }));
  const supplier = id(await db.insert(schema.suppliers).values({ organizationId: org, kind: 'supplier', name: 'Hosting Spa' }).returning({ id: schema.suppliers.id }));
  let n = 0;
  const invoice = async (fields: Partial<typeof schema.invoices.$inferInsert>) => {
    n += 1;
    const [row] = await db
      .insert(schema.invoices)
      .values({
        organizationId: org,
        direction: 'issued',
        clientId: rossi,
        ficDocumentId: `doc-${n}`,
        number: `${n}/A`,
        issueDate: '2026-02-10',
        netAmount: '0.00',
        vatAmount: '0.00',
        totalAmount: '0.00',
        sourceHash: 'h',
        ...fields,
      })
      .returning();
    return row?.id ?? '';
  };
  const payment = (invoiceId: string, fields: Partial<typeof schema.invoicePayments.$inferInsert>) =>
    db.insert(schema.invoicePayments).values({ organizationId: org, invoiceId, ficPaymentId: `p-${Math.random()}`, amount: '0.00', status: 'not_paid', sourceHash: 'h', ...fields });

  // Ritenuta d'acconto saldata: totale 1220, dovuto 1020, residuo 0
  const withholding = await invoice({ netAmount: '1000.00', vatAmount: '220.00', totalAmount: '1220.00', issueDate: '2026-02-01' });
  await payment(withholding, { amount: '1020.00', status: 'paid', paidOn: '2026-02-20' });
  // Pagata in parte: residuo 305
  const partial = await invoice({ netAmount: '500.00', vatAmount: '110.00', totalAmount: '610.00', clientId: bianchi, issueDate: '2026-02-14' });
  await payment(partial, { amount: '305.00', status: 'paid', paidOn: '2026-02-20' });
  await payment(partial, { amount: '305.00' });
  // Senza rate: dovuto e residuo pari al totale. Imponibile + IVA ≠ totale (come arriva da FIC): resta com'è
  await invoice({ netAmount: '90.00', vatAmount: '19.80', totalAmount: '100.10', number: 'RIT/1', issueDate: '2026-02-28' });
  // Nota di credito: si sottrae in tutte e tre le somme
  await invoice({ netAmount: '100.00', vatAmount: '22.00', totalAmount: '122.00', documentType: 'credit_note', number: '1/NC', issueDate: '2026-02-20' });
  // Altra valuta
  await invoice({ netAmount: '99.99', totalAmount: '99.99', currency: 'USD', issueDate: '2026-02-05' });
  // Altro mese
  await invoice({ totalAmount: '50.00', issueDate: '2026-03-03' });
  // Ricevuta
  await invoice({ direction: 'received', clientId: null, supplierId: supplier, totalAmount: '70.00', number: 'R-1', issueDate: '2026-02-11' });
  // Altra azienda
  const clientB = id(await db.insert(schema.clients).values({ organizationId: h.organizationB, kind: 'company', name: 'Rossi di B' }).returning({ id: schema.clients.id }));
  await db.insert(schema.invoices).values({
    organizationId: h.organizationB,
    direction: 'issued',
    clientId: clientB,
    ficDocumentId: 'b-1',
    number: 'B/1',
    issueDate: '2026-02-10',
    netAmount: '0.00',
    vatAmount: '0.00',
    totalAmount: '999.00',
    sourceHash: 'h',
  });
});

afterAll(async () => {
  await h?.close();
});

const FEB = 'direction=issued&from=2026-02-01&to=2026-02-28';

describe('totali sotto l’elenco', () => {
  it('totale, dovuto e residuo esatti; nota di credito sottratta; valute separate', async () => {
    const reply = await list(FEB);
    expect(reply.status).toBe(200);
    expect(reply.body.total).toBe(5);
    expect(reply.body.totals).toEqual({
      count: 5,
      byCurrency: [
        // 1220 + 610 + 100.10 − 122 / 1020 + 610 + 100.10 − 122 / 0 + 305 + 100.10 − 122
        // imponibile 1000 + 500 + 90 − 100; IVA 220 + 110 + 19.80 − 22 (somme dei valori letti, nessuna correzione)
        { currency: 'EUR', count: 4, netAmount: '1490.00', vatAmount: '327.80', totalAmount: '1808.10', dueAmount: '1608.10', openAmount: '283.10' },
        { currency: 'USD', count: 1, netAmount: '99.99', vatAmount: '0.00', totalAmount: '99.99', dueAmount: '99.99', openAmount: '99.99' },
      ],
    });
  });

  it('coprono tutte le pagine: con limit piccolo restano uguali pagina per pagina', async () => {
    const all = (await list(FEB)).body.totals;
    for (const offset of [0, 2, 4, 10]) {
      const page = await list(`${FEB}&limit=2&offset=${offset}`);
      expect(page.body.items.length).toBeLessThanOrEqual(2);
      expect(page.body.totals, `offset ${offset}`).toEqual(all);
      expect(page.body.total).toBe(5);
    }
  });

  it('imponibile + IVA ≠ totale: la riga resta com’è, nessuna sottrazione né correzione', async () => {
    const reply = await list(`${FEB}&q=RIT`);
    expect(reply.body.items).toHaveLength(1);
    expect(reply.body.items[0]).toMatchObject({ netAmount: '90.00', vatAmount: '19.80', totalAmount: '100.10' });
    expect(reply.body.totals.byCurrency).toEqual([
      { currency: 'EUR', count: 1, netAmount: '90.00', vatAmount: '19.80', totalAmount: '100.10', dueAmount: '100.10', openAmount: '100.10' },
    ]);
  });

  it('elenco vuoto ⇒ zero documenti e nessuna valuta', async () => {
    const reply = await list('direction=issued&from=2030-01-01&to=2030-12-31');
    expect(reply.body).toMatchObject({ items: [], total: 0, totals: { count: 0, byCurrency: [] } });
  });

  it('ogni filtro dell’elenco vale anche per i totali: coincidono con la somma di tutte le righe filtrate', async () => {
    const filters = ['', 'paymentStatus=paid', 'paymentStatus=partial', 'paymentStatus=unpaid', 'documentType=credit_note', 'documentType=invoice', 'q=bianchi', 'q=nc', 'from=2026-03-01&to=2026-03-31'];
    for (const direction of ['issued', 'received']) {
      for (const filter of filters) {
        const query = `direction=${direction}${filter ? `&${filter}` : ''}`;
        const reply = await list(`${query}&limit=100`);
        expect(reply.status, query).toBe(200);
        const expected = new Map<string, { count: number; net: bigint; vat: bigint; total: bigint; due: bigint; open: bigint }>();
        for (const item of reply.body.items) {
          const sign = item.documentType === 'credit_note' ? -1n : 1n;
          const row = expected.get(item.currency) ?? { count: 0, net: 0n, vat: 0n, total: 0n, due: 0n, open: 0n };
          row.count += 1;
          row.net += sign * cents(item.netAmount);
          row.vat += sign * cents(item.vatAmount);
          row.total += sign * cents(item.totalAmount);
          row.due += sign * cents(item.dueAmount);
          row.open += sign * cents(item.openAmount);
          expected.set(item.currency, row);
        }
        expect(reply.body.totals, query).toEqual({
          count: reply.body.items.length,
          byCurrency: [...expected.entries()]
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([currency, row]) => ({
              currency,
              count: row.count,
              netAmount: formatCents(row.net),
              vatAmount: formatCents(row.vat),
              totalAmount: formatCents(row.total),
              dueAmount: formatCents(row.due),
              openAmount: formatCents(row.open),
            })),
        });
      }
    }
  });

  it('coincidono con il riepilogo per mese: stesso periodo, stessi filtri', async () => {
    for (const filter of ['', 'paymentStatus=unpaid', 'documentType=credit_note', 'q=rossi']) {
      const extra = filter ? `&${filter}` : '';
      const summary = (await api<InvoiceMonthlySummaryResponse>(`/invoices/monthly-summary?direction=issued&year=2026${extra}`)).body;
      const month = (await list(`${FEB}${extra}`)).body.totals;
      const year = (await list(`direction=issued&from=2026-01-01&to=2026-12-31${extra}`)).body.totals;
      const amounts = (totals: { byCurrency: { currency: string; totalAmount: string }[] }) => totals.byCurrency.map((c) => [c.currency, c.totalAmount]);
      expect(amounts(month), filter).toEqual(summary.months[1]?.byCurrency.map((c) => [c.currency, c.amount]));
      expect(month.count, filter).toBe(summary.months[1]?.count);
      expect(amounts(year), filter).toEqual(summary.total.byCurrency.map((c) => [c.currency, c.amount]));
      expect(year.count, filter).toBe(summary.total.count);
    }
  });

  it('isolamento tra aziende', async () => {
    const other = await list('direction=issued', h.sessionB);
    expect(other.body.totals).toEqual({ count: 1, byCurrency: [{ currency: 'EUR', count: 1, netAmount: '0.00', vatAmount: '0.00', totalAmount: '999.00', dueAmount: '999.00', openAmount: '999.00' }] });
    const own = await list('direction=issued&from=2026-01-01&to=2026-12-31');
    expect(own.body.totals.byCurrency.map((c) => c.totalAmount)).toEqual(['1858.10', '99.99']);
  });
});
