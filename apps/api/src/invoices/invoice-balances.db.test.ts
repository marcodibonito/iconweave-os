import type { InvoiceDetailResponse, InvoiceResponse, ListResponse } from '@iconweave/contracts';
import { schema } from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, startHarness } from '../testing/crm-harness.js';

// Saldo delle fatture via HTTP, su PostgreSQL reale: lo stato di pagamento viene dalle rate (vista invoice_balances,
// migrazione 0008), non dal totale lordo. Ritenuta d'acconto e split payment saldati risultano pagati.

let h: Harness;
let api: Api;
let withholding: string;
let splitPayment: string;
let reversedOnly: string;

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
  const org = h.organizationA;
  const db = h.db;
  const [client] = await db
    .insert(schema.clients)
    .values({ organizationId: org, kind: 'company', name: 'Ente Pubblico' })
    .returning({ id: schema.clients.id });
  const invoice = async (number: string) => {
    const [row] = await db
      .insert(schema.invoices)
      .values({
        organizationId: org,
        direction: 'issued',
        clientId: client?.id ?? '',
        ficDocumentId: number,
        number,
        issueDate: '2026-11-01',
        netAmount: '1000.00',
        vatAmount: '220.00',
        totalAmount: '1220.00',
        sourceHash: 'h',
      })
      .returning({ id: schema.invoices.id });
    return row?.id ?? '';
  };
  const payment = (invoiceId: string, fields: Partial<typeof schema.invoicePayments.$inferInsert>) =>
    db.insert(schema.invoicePayments).values({
      organizationId: org,
      invoiceId,
      ficPaymentId: String(Math.random()),
      amount: '0.00',
      status: 'paid',
      paidOn: '2026-11-20',
      sourceHash: 'h',
      ...fields,
    });
  withholding = await invoice('RA/1');
  await payment(withholding, { amount: '1020.00' });
  splitPayment = await invoice('SP/1');
  await payment(splitPayment, { amount: '1000.00' });
  reversedOnly = await invoice('ST/1');
  await payment(reversedOnly, { amount: '1220.00', status: 'reversed', paidOn: null, dueDate: '2026-11-30' });
});

afterAll(async () => {
  await h?.close();
});

describe('saldo dalle rate', () => {
  it("ritenuta d'acconto saldata: pagata, dovuto 1020,00, residuo zero", async () => {
    const reply = await api<InvoiceDetailResponse>(`/invoices/${withholding}`);
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({
      totalAmount: '1220.00',
      dueAmount: '1020.00',
      paidAmount: '1020.00',
      openAmount: '0.00',
      paymentStatus: 'paid',
      lastPaidOn: '2026-11-20',
      nextDueDate: null,
    });
  });

  it('split payment saldato: pagata, dovuto 1000,00', async () => {
    const reply = await api<ListResponse<InvoiceResponse>>('/invoices?paymentStatus=paid');
    expect(reply.status).toBe(200);
    expect(reply.body.items.map((i) => i.id).sort()).toEqual([withholding, splitPayment].sort());
    expect(reply.body.items.find((i) => i.id === splitPayment)).toMatchObject({
      dueAmount: '1000.00',
      paidAmount: '1000.00',
      openAmount: '0.00',
    });
  });

  it('con la sola rata stornata: non pagata, residuo pari al totale', async () => {
    const reply = await api<ListResponse<InvoiceResponse>>('/invoices?paymentStatus=unpaid');
    expect(reply.body.items.map((i) => i.id)).toEqual([reversedOnly]);
    expect(reply.body.items[0]).toMatchObject({ dueAmount: '1220.00', paidAmount: '0.00', openAmount: '1220.00' });
  });
});
