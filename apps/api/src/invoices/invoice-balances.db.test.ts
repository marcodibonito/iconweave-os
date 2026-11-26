import type { InvoiceDetailResponse, InvoiceListResponse, InvoiceMonthlySummaryResponse, InvoiceResponse, ListResponse } from '@iconweave/contracts';
import { schema } from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, startHarness } from '../testing/crm-harness.js';

// Saldo delle fatture via HTTP, su PostgreSQL reale: lo stato di pagamento viene dalle rate (vista invoice_balances,
// migrazione 0008), non dal totale lordo. Ritenuta d'acconto e split payment saldati risultano pagati. Dalla 0057 un
// documento con tutte le rate valide stornate è «stornato» (`reversed`), con dovuto e residuo a zero.

let h: Harness;
let api: Api;
let withholding: string;
let splitPayment: string;
let reversedOnly: string;
let partlyReversed: string;
let noInstallments: string;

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
  partlyReversed = await invoice('ST/2');
  await payment(partlyReversed, { amount: '610.00', status: 'reversed', paidOn: null, dueDate: '2026-11-30' });
  await payment(partlyReversed, { amount: '610.00', status: 'not_paid', paidOn: null, dueDate: '2026-12-31' });
  noInstallments = await invoice('SR/1');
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

  it('con la sola rata stornata: stornata, dovuto e residuo a zero, nessuna prossima scadenza', async () => {
    const reply = await api<InvoiceDetailResponse>(`/invoices/${reversedOnly}`);
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({
      totalAmount: '1220.00',
      dueAmount: '0.00',
      paidAmount: '0.00',
      openAmount: '0.00',
      paymentStatus: 'reversed',
      nextDueDate: null,
    });
  });

  it("filtro paymentStatus=reversed: solo gli stornati; tra i da pagare restano lo stornato in parte e quello senza rate", async () => {
    const reversed = await api<InvoiceListResponse>('/invoices?paymentStatus=reversed');
    expect(reversed.status).toBe(200);
    expect(reversed.body.items.map((i) => i.id)).toEqual([reversedOnly]);
    const unpaid = await api<InvoiceListResponse>('/invoices?paymentStatus=unpaid');
    expect(unpaid.body.items.map((i) => i.id).sort()).toEqual([partlyReversed, noInstallments].sort());
    expect(unpaid.body.items.find((i) => i.id === partlyReversed)).toMatchObject({ dueAmount: '610.00', openAmount: '610.00' });
    expect(unpaid.body.items.find((i) => i.id === noInstallments)).toMatchObject({ dueAmount: '1220.00', openAmount: '1220.00' });
  });

  it('totali dell’elenco: lo stornato si conta tra i documenti ma non come dovuto né come residuo', async () => {
    const all = await api<InvoiceListResponse>('/invoices');
    expect(all.body.totals).toEqual({
      count: 5,
      byCurrency: [
        {
          currency: 'EUR',
          count: 5,
          netAmount: '5000.00',
          vatAmount: '1100.00',
          totalAmount: '6100.00',
          dueAmount: '3850.00', // 1020 + 1000 + 0 + 610 + 1220
          openAmount: '1830.00', // 0 + 0 + 0 + 610 + 1220
        },
      ],
    });
    const reversed = await api<InvoiceListResponse>('/invoices?paymentStatus=reversed');
    expect(reversed.body.totals.byCurrency).toEqual([
      { currency: 'EUR', count: 1, netAmount: '1000.00', vatAmount: '220.00', totalAmount: '1220.00', dueAmount: '0.00', openAmount: '0.00' },
    ]);
  });

  it('riepilogo per mese con paymentStatus=reversed: conta il documento nel suo mese', async () => {
    const reply = await api<InvoiceMonthlySummaryResponse>('/invoices/monthly-summary?direction=issued&year=2026&paymentStatus=reversed');
    expect(reply.status).toBe(200);
    expect(reply.body.total).toEqual({ count: 1, byCurrency: [{ currency: 'EUR', count: 1, amount: '1220.00' }] });
    expect(reply.body.months.find((m) => m.month === 11)).toMatchObject({ count: 1 });
  });

  it('uno stato sconosciuto è rifiutato con il messaggio che nomina anche reversed', async () => {
    const reply = await api<{ code: string; field: string; message: string }>('/invoices?paymentStatus=stornata');
    expect(reply.status).toBe(400);
    expect(reply.body).toMatchObject({ code: 'REQUEST_INVALID', field: 'paymentStatus' });
    expect(reply.body.message).toContain('reversed');
  });
});
