import type { InvoiceMonthlySummaryResponse, InvoicePeriodTotals, InvoiceResponse, ListResponse } from '@iconweave/contracts';
import { schema } from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, startHarness } from '../testing/crm-harness.js';

// Riepilogo per mese delle fatture (fascia dei mesi), via HTTP su PostgreSQL reale: dodici mesi sempre presenti,
// confini dei mesi e dell'anno, febbraio bisestile, note di credito sottratte, centesimi esatti, valute separate,
// gli stessi filtri dell'elenco (con la verifica che ogni mese coincide con GET /invoices filtrato su quel mese),
// anno precedente e successivo, isolamento tra aziende, anno non valido.

let h: Harness;
let api: Api;
let client: string;
let otherClient: string;

/** Centesimi esatti da un importo dell'API, anche negativo ("-49.70"): solo per confrontare nelle prove. */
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

const summary = (query: string, session?: string) =>
  api<InvoiceMonthlySummaryResponse>(`/invoices/monthly-summary?${query}`, session ? { session } : undefined);

const amountIn = (totals: InvoicePeriodTotals, currency: string) => totals.byCurrency.find((item) => item.currency === currency)?.amount;

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
  const org = h.organizationA;
  const db = h.db;
  const id = (rows: { id: string }[]) => rows[0]?.id ?? '';
  client = id(
    await db.insert(schema.clients).values({ organizationId: org, kind: 'company', name: 'Rossi Srl' }).returning({ id: schema.clients.id }),
  );
  otherClient = id(
    await db.insert(schema.clients).values({ organizationId: org, kind: 'company', name: 'Bianchi Spa' }).returning({ id: schema.clients.id }),
  );
  const supplier = id(
    await db.insert(schema.suppliers).values({ organizationId: org, kind: 'supplier', name: 'Hosting Spa' }).returning({ id: schema.suppliers.id }),
  );
  let n = 0;
  const invoice = async (fields: Partial<typeof schema.invoices.$inferInsert>) => {
    n += 1;
    const [row] = await db
      .insert(schema.invoices)
      .values({
        organizationId: org,
        direction: 'issued',
        clientId: client,
        ficDocumentId: `doc-${n}`,
        number: `${n}/A`,
        issueDate: '2026-01-01',
        netAmount: '0.00',
        vatAmount: '0.00',
        totalAmount: '0.00',
        sourceHash: 'h',
        ...fields,
      })
      .returning();
    return row?.id ?? '';
  };
  // 2026, emesse in euro
  await invoice({ issueDate: '2026-01-01', totalAmount: '100.00' }); // primo giorno dell'anno e del mese
  const paid = await invoice({ issueDate: '2026-01-31', totalAmount: '200.10', clientId: otherClient }); // ultimo giorno del mese
  await db
    .insert(schema.invoicePayments)
    .values({ organizationId: org, invoiceId: paid, ficPaymentId: 'p-1', amount: '200.10', status: 'paid', paidOn: '2026-02-10', sourceHash: 'h' });
  await invoice({ issueDate: '2026-03-01', totalAmount: '0.10' });
  await invoice({ issueDate: '2026-03-31', totalAmount: '0.20' });
  await invoice({ issueDate: '2026-03-15', totalAmount: '50.00', documentType: 'credit_note', number: '1/NC' });
  // aprile vuoto
  await invoice({ issueDate: '2026-05-20', totalAmount: '33.33', missingSince: '2026-11-10T00:00:00Z' }); // non più in FIC: contato come nell'elenco
  await invoice({ issueDate: '2026-06-10', totalAmount: '99.99', currency: 'USD' });
  await invoice({ issueDate: '2026-06-11', totalAmount: '10.00' });
  await invoice({ issueDate: '2026-12-31', totalAmount: '1000.00' }); // ultimo giorno dell'anno
  // anni vicini
  await invoice({ issueDate: '2025-12-31', totalAmount: '10.00' });
  await invoice({ issueDate: '2025-07-01', totalAmount: '5.00', documentType: 'credit_note', number: '2/NC' });
  await invoice({ issueDate: '2027-01-01', totalAmount: '20.00' });
  await invoice({ issueDate: '2024-12-31', totalAmount: '1.00' }); // due anni prima: fuori da tutto
  // anno bisestile
  await invoice({ issueDate: '2028-02-29', totalAmount: '29.00' });
  await invoice({ issueDate: '2028-03-01', totalAmount: '1.00' });
  // ricevute
  await invoice({ direction: 'received', clientId: null, supplierId: supplier, issueDate: '2026-01-15', totalAmount: '70.00', number: 'R-1' });
  // altra azienda, stesso mese
  const clientB = id(
    await db
      .insert(schema.clients)
      .values({ organizationId: h.organizationB, kind: 'company', name: 'Rossi di B' })
      .returning({ id: schema.clients.id }),
  );
  await db.insert(schema.invoices).values({
    organizationId: h.organizationB,
    direction: 'issued',
    clientId: clientB,
    ficDocumentId: 'b-1',
    number: 'B/1',
    issueDate: '2026-01-10',
    netAmount: '0.00',
    vatAmount: '0.00',
    totalAmount: '999.00',
    sourceHash: 'h',
  });
});

afterAll(async () => {
  await h?.close();
});

describe('riepilogo per mese', () => {
  it('dodici mesi sempre presenti, anche a zero; confini del mese e dell’anno nel mese giusto', async () => {
    const reply = await summary('direction=issued&year=2026');
    expect(reply.status).toBe(200);
    const body = reply.body;
    expect(body.direction).toBe('issued');
    expect(body.year).toBe(2026);
    expect(body.months.map((m) => m.month)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(body.months[0]).toEqual({ month: 1, count: 2, byCurrency: [{ currency: 'EUR', count: 2, amount: '300.10' }] });
    expect(body.months[1]).toEqual({ month: 2, count: 0, byCurrency: [] });
    expect(body.months[3]).toEqual({ month: 4, count: 0, byCurrency: [] });
    expect(body.months[11]).toEqual({ month: 12, count: 1, byCurrency: [{ currency: 'EUR', count: 1, amount: '1000.00' }] });
    // il documento non più presente in Fatture in Cloud conta, come nell'elenco
    expect(body.months[4]).toEqual({ month: 5, count: 1, byCurrency: [{ currency: 'EUR', count: 1, amount: '33.33' }] });
  });

  it('nota di credito sottratta e contata come documento; centesimi esatti', async () => {
    const { body } = await summary('direction=issued&year=2026');
    // 0.10 + 0.20 − 50.00 (in virgola mobile 0.1 + 0.2 non fa 0.3)
    expect(body.months[2]).toEqual({ month: 3, count: 3, byCurrency: [{ currency: 'EUR', count: 3, amount: '-49.70' }] });
  });

  it('valute diverse non si sommano: un totale per valuta, nel mese e nell’anno', async () => {
    const { body } = await summary('direction=issued&year=2026');
    expect(body.months[5]).toEqual({
      month: 6,
      count: 2,
      byCurrency: [
        { currency: 'EUR', count: 1, amount: '10.00' },
        { currency: 'USD', count: 1, amount: '99.99' },
      ],
    });
    expect(body.total).toEqual({
      count: 9,
      byCurrency: [
        { currency: 'EUR', count: 8, amount: '1293.73' },
        { currency: 'USD', count: 1, amount: '99.99' },
      ],
    });
  });

  it('il totale dell’anno è la somma dei mesi, valuta per valuta', async () => {
    const { body } = await summary('direction=issued&year=2026');
    expect(body.months.reduce((sum, m) => sum + m.count, 0)).toBe(body.total.count);
    for (const { currency, amount } of body.total.byCurrency) {
      const sum = body.months.reduce((acc, m) => acc + cents(amountIn(m, currency) ?? '0.00'), 0n);
      expect(formatCents(sum)).toBe(amount);
    }
  });

  it('anno precedente e successivo: interi anni, con i loro confini; due anni prima fuori', async () => {
    const { body } = await summary('direction=issued&year=2026');
    expect(body.previousYear).toEqual({ year: 2025, count: 2, byCurrency: [{ currency: 'EUR', count: 2, amount: '5.00' }] });
    expect(body.nextYear).toEqual({ year: 2027, count: 1, byCurrency: [{ currency: 'EUR', count: 1, amount: '20.00' }] });
    const earlier = await summary('direction=issued&year=2025');
    expect(earlier.body.months[11]).toMatchObject({ month: 12, count: 1 });
    expect(earlier.body.previousYear).toMatchObject({ year: 2024, count: 1 });
    expect(earlier.body.nextYear).toMatchObject({ year: 2026, count: 9 });
  });

  it('febbraio bisestile: il 29 è in febbraio, il primo marzo in marzo', async () => {
    const { body } = await summary('direction=issued&year=2028');
    expect(body.months[1]).toMatchObject({ month: 2, count: 1, byCurrency: [{ currency: 'EUR', count: 1, amount: '29.00' }] });
    expect(body.months[2]).toMatchObject({ month: 3, count: 1, byCurrency: [{ currency: 'EUR', count: 1, amount: '1.00' }] });
    expect(body.previousYear).toMatchObject({ year: 2027, count: 1 });
  });

  it('verso: le ricevute hanno il loro riepilogo', async () => {
    const { body } = await summary('direction=received&year=2026');
    expect(body.total).toEqual({ count: 1, byCurrency: [{ currency: 'EUR', count: 1, amount: '70.00' }] });
    expect(body.months[0]).toMatchObject({ count: 1 });
    expect(body.previousYear.count).toBe(0);
  });

  it('ogni filtro dell’elenco vale anche per il riepilogo: ogni mese coincide con GET /invoices filtrato su quel mese', async () => {
    const filters = [
      '',
      'paymentStatus=paid',
      'paymentStatus=unpaid',
      'paymentStatus=partial',
      'documentType=credit_note',
      'documentType=invoice',
      'q=rossi',
      'q=bianchi',
      'q=nc',
      `clientId=${otherClient}`,
      'documentType=invoice&paymentStatus=unpaid&q=rossi',
    ];
    for (const direction of ['issued', 'received']) {
      for (const filter of filters) {
        const extra = filter ? `&${filter}` : '';
        const reply = await summary(`direction=${direction}&year=2026${extra}`);
        expect(reply.status, filter).toBe(200);
        for (const month of reply.body.months) {
          const mm = String(month.month).padStart(2, '0');
          const last = new Date(Date.UTC(2026, month.month, 0)).getUTCDate();
          const list = await api<ListResponse<InvoiceResponse>>(
            `/invoices?direction=${direction}&from=2026-${mm}-01&to=2026-${mm}-${last}&limit=100${extra}`,
          );
          expect(list.body.total, `${direction} ${filter} mese ${month.month}`).toBe(month.count);
          const expected = new Map<string, bigint>();
          for (const item of list.body.items) {
            const signed = item.documentType === 'credit_note' ? -cents(item.totalAmount) : cents(item.totalAmount);
            expected.set(item.currency, (expected.get(item.currency) ?? 0n) + signed);
          }
          expect(
            month.byCurrency.map((c) => [c.currency, c.amount]),
            `${direction} ${filter} mese ${month.month}`,
          ).toEqual([...expected.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([currency, value]) => [currency, formatCents(value)]));
        }
      }
    }
  });

  it('filtri: esempi espliciti', async () => {
    const paidOnly = await summary('direction=issued&year=2026&paymentStatus=paid');
    expect(paidOnly.body.total).toEqual({ count: 1, byCurrency: [{ currency: 'EUR', count: 1, amount: '200.10' }] });
    const creditNotes = await summary('direction=issued&year=2026&documentType=credit_note');
    expect(creditNotes.body.months[2]).toMatchObject({ count: 1, byCurrency: [{ currency: 'EUR', count: 1, amount: '-50.00' }] });
    expect(creditNotes.body.previousYear).toMatchObject({ count: 1, byCurrency: [{ currency: 'EUR', count: 1, amount: '-5.00' }] });
    const search = await summary('direction=issued&year=2026&q=bianchi');
    expect(search.body.total.count).toBe(1);
  });

  it('isolamento tra aziende: ognuna vede solo i suoi documenti', async () => {
    const own = await summary('direction=issued&year=2026');
    expect(amountIn(own.body.months[0] as InvoicePeriodTotals, 'EUR')).toBe('300.10');
    const other = await summary('direction=issued&year=2026', h.sessionB);
    expect(other.status).toBe(200);
    expect(other.body.total).toEqual({ count: 1, byCurrency: [{ currency: 'EUR', count: 1, amount: '999.00' }] });
    expect(other.body.previousYear.count).toBe(0);
    expect((await summary('direction=issued&year=2026', undefined)).body.total.count).toBe(9);
    expect((await api('/invoices/monthly-summary?direction=issued&year=2026', { session: null })).status).toBe(401);
  });

  it('richiesta non valida ⇒ 400 con il campo; la rotta non si confonde con un identificativo', async () => {
    for (const year of ['1999', '2100', '26', 'anno', '2026.5']) {
      const reply = await summary(`direction=issued&year=${year}`);
      expect(reply.status, year).toBe(400);
      expect(reply.body).toMatchObject({ code: 'REQUEST_INVALID', field: 'year' });
    }
    expect((await api('/invoices/monthly-summary?direction=issued')).body).toMatchObject({ code: 'REQUEST_INVALID', field: 'year' });
    expect((await api('/invoices/monthly-summary?year=2026')).body).toMatchObject({ code: 'REQUEST_INVALID', field: 'direction' });
    expect((await api('/invoices/monthly-summary?direction=issued&year=2026&paymentStatus=forse')).body).toMatchObject({ field: 'paymentStatus' });
    expect((await api('/invoices/monthly-summary?direction=issued&year=2026&limit=5')).status).toBe(400);
  });
});
