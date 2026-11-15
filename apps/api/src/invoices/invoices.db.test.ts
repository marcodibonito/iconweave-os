import type { InvoiceDetailResponse, InvoiceResponse, ListResponse } from '@iconweave/contracts';
import { eq, schema } from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, missingId, startHarness } from '../testing/crm-harness.js';

// Fatture importate via HTTP, su PostgreSQL reale. I dati si inseriscono come li scrive l'importazione (che ha le sue
// prove nel worker): elenco con filtri e saldo, dettaglio con rate e scadenze, collegamento a contratto e abbonamento.

let h: Harness;
let api: Api;
let client: string;
let otherClient: string;
let supplier: string;
let issued: string;
let received: string;
let creditNote: string;
let paidPayment: string;
let openPayment: string;

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
  const org = h.organizationA;
  const db = h.db;
  const id = (rows: { id: string }[]) => rows[0]?.id ?? '';
  client = id(
    await db
      .insert(schema.clients)
      .values({ organizationId: org, kind: 'company', name: 'Rossi Srl', vatNumber: '12345678903', status: 'active' })
      .returning({ id: schema.clients.id }),
  );
  otherClient = id(
    await db.insert(schema.clients).values({ organizationId: org, kind: 'company', name: 'Bianchi' }).returning({ id: schema.clients.id }),
  );
  supplier = id(
    await db
      .insert(schema.suppliers)
      .values({ organizationId: org, kind: 'supplier', name: 'Hosting Spa' })
      .returning({ id: schema.suppliers.id }),
  );
  const invoice = async (fields: Partial<typeof schema.invoices.$inferInsert>) => {
    const [row] = await db
      .insert(schema.invoices)
      .values({
        organizationId: org,
        direction: 'issued',
        ficDocumentId: String(Math.random()),
        number: '1/A',
        issueDate: '2026-11-01',
        netAmount: '100.00',
        vatAmount: '22.00',
        totalAmount: '122.00',
        sourceHash: 'h',
        ...fields,
      })
      .returning();
    return row?.id ?? '';
  };
  issued = await invoice({ clientId: client, number: '12/A' });
  received = await invoice({ direction: 'received', supplierId: supplier, number: 'R-9', issueDate: '2026-10-15', totalAmount: '61.00' });
  creditNote = await invoice({ clientId: client, documentType: 'credit_note', number: '3/NC', issueDate: '2026-09-01' });
  const payment = async (invoiceId: string, fields: Partial<typeof schema.invoicePayments.$inferInsert>) => {
    const [row] = await db
      .insert(schema.invoicePayments)
      .values({ organizationId: org, invoiceId, ficPaymentId: String(Math.random()), amount: '61.00', status: 'not_paid', sourceHash: 'h', ...fields })
      .returning();
    return row?.id ?? '';
  };
  paidPayment = await payment(issued, { status: 'paid', paidOn: '2026-11-10', dueDate: '2026-11-30' });
  openPayment = await payment(issued, { dueDate: '2026-12-31' });
  await payment(issued, { dueDate: '2027-01-31', removedAt: '2026-11-12T00:00:00Z' });
  await payment(received, { dueDate: '2026-11-30' });
  await db.insert(schema.deadlines).values({
    organizationId: org,
    kind: 'invoice_collection',
    title: 'Incasso fattura 12/A · Rossi Srl',
    dueOn: '2026-12-31',
    originTable: 'invoice_payments',
    originId: openPayment,
  });
  // Nota di credito: una rata rimossa (fuori dal saldo) con una scadenza, per vedere il nome del documento nell'origine.
  const creditNotePayment = await payment(creditNote, { dueDate: '2026-12-15', removedAt: '2026-11-12T00:00:00Z' });
  await db.insert(schema.deadlines).values({
    organizationId: org,
    kind: 'invoice_collection',
    title: 'Nota di credito emessa 3/NC · Rossi Srl',
    dueOn: '2026-12-15',
    originTable: 'invoice_payments',
    originId: creditNotePayment,
  });
  // Azienda B: una scadenza che indica come origine la rata dell'azienda A. Non deve vederne né fattura né dati.
  await db.insert(schema.deadlines).values({
    organizationId: h.organizationB,
    kind: 'invoice_collection',
    title: 'Origine di un’altra azienda',
    dueOn: '2026-12-31',
    originTable: 'invoice_payments',
    originId: openPayment,
  });
});

afterAll(async () => {
  await h?.close();
});

describe('elenco e dettaglio', () => {
  it('saldo dalla vista: rate pagate, residuo, prossima scadenza; la rata rimossa non conta', async () => {
    const reply = await api<ListResponse<InvoiceResponse>>('/invoices');
    expect(reply.status).toBe(200);
    expect(reply.body.total).toBe(3);
    const row = reply.body.items.find((i) => i.id === issued);
    expect(row).toMatchObject({
      number: '12/A',
      totalAmount: '122.00',
      dueAmount: '122.00',
      paidAmount: '61.00',
      openAmount: '61.00',
      paymentStatus: 'partial',
      nextDueDate: '2026-12-31',
      lastPaidOn: '2026-11-10',
      client: { id: client, name: 'Rossi Srl', vatNumber: '12345678903', createdByImport: false },
      supplier: null,
      missingSince: null,
    });
    expect(reply.body.items.find((i) => i.id === received)).toMatchObject({
      dueAmount: '61.00',
      paidAmount: '0.00',
      openAmount: '61.00',
      paymentStatus: 'unpaid',
    });
    // Nota di credito senza rate: dovuto e residuo pari al totale, importi positivi, nessuna compensazione.
    expect(reply.body.items.find((i) => i.id === creditNote)).toMatchObject({
      dueAmount: '122.00',
      paidAmount: '0.00',
      openAmount: '122.00',
      paymentStatus: 'unpaid',
    });
  });

  it('filtri: verso, tipo, stato di pagamento, cliente, fornitore, date, numero; pagine', async () => {
    const ids = async (query: string) => (await api<ListResponse<InvoiceResponse>>(`/invoices?${query}`)).body.items.map((i) => i.id);
    expect(await ids('direction=received')).toEqual([received]);
    expect(await ids('documentType=credit_note')).toEqual([creditNote]);
    expect(await ids('paymentStatus=partial')).toEqual([issued]);
    expect((await ids('paymentStatus=unpaid')).sort()).toEqual([received, creditNote].sort());
    expect(await ids(`supplierId=${supplier}`)).toEqual([received]);
    expect((await ids(`clientId=${client}`)).length).toBe(2);
    expect(await ids('from=2026-10-01&to=2026-10-31')).toEqual([received]);
    expect(await ids('q=nc')).toEqual([creditNote]);
    // anche per nome della controparte: cliente per le emesse, fornitore per le ricevute
    expect((await ids('q=rossi')).sort()).toEqual([issued, creditNote].sort());
    expect(await ids('q=hosting')).toEqual([received]);
    expect(await ids('q=hosting&direction=issued')).toEqual([]);
    expect((await api<ListResponse<InvoiceResponse>>('/invoices?q=rossi')).body.total).toBe(2);
    expect(await ids('limit=1&offset=0')).toEqual([issued]);
    expect((await api('/invoices?from=2026-12-01&to=2026-01-01')).status).toBe(400);
    expect((await api('/invoices?paymentStatus=forse')).status).toBe(400);
  });

  it('dettaglio: rate (anche la rimossa) con le loro scadenze', async () => {
    const reply = await api<InvoiceDetailResponse>(`/invoices/${issued}`);
    expect(reply.status).toBe(200);
    expect(reply.body.payments.map((p) => [p.status, p.dueDate, p.removedAt !== null])).toEqual([
      ['paid', '2026-11-30', false],
      ['not_paid', '2026-12-31', false],
      ['not_paid', '2027-01-31', true],
    ]);
    const open = reply.body.payments.find((p) => p.id === openPayment);
    expect(open?.deadlines).toEqual([
      expect.objectContaining({
        kind: 'invoice_collection',
        dueOn: '2026-12-31',
        origin: expect.objectContaining({
          table: 'invoice_payments',
          found: true,
          label: 'Fattura emessa 12/A',
          counterparty: 'Rossi Srl',
          invoiceId: issued,
        }),
      }),
    ]);
    expect(reply.body.payments.find((p) => p.id === paidPayment)?.deadlines).toEqual([]);
    expect(reply.body).toMatchObject({ contract: null, subscription: null });
  });

  it('scadenzario: l’origine della scadenza è la rata della fattura', async () => {
    const reply = await api<ListResponse<{ origin: { label: string | null; found: boolean } | null }>>('/deadlines');
    expect(reply.body.items.map((d) => d.origin)).toContainEqual(
      expect.objectContaining({ found: true, label: 'Fattura emessa 12/A', invoiceId: issued }),
    );
  });

  it('scadenzario: la rata di una nota di credito porta il nome «Nota di credito», non «Fattura»', async () => {
    const reply = await api<ListResponse<{ origin: { label: string | null; invoiceId?: string } | null }>>('/deadlines?view=all');
    expect(reply.body.items.map((d) => d.origin)).toContainEqual(
      expect.objectContaining({ label: 'Nota di credito emessa 3/NC', invoiceId: creditNote }),
    );
  });

  it('scadenzario: le altre origini non hanno la fattura', async () => {
    const reply = await api<ListResponse<{ origin: { table: string; invoiceId?: string } | null }>>('/deadlines?view=all');
    for (const origin of reply.body.items.map((d) => d.origin)) {
      if (origin && origin.table !== 'invoice_payments') expect(origin).not.toHaveProperty('invoiceId');
    }
  });

  it('altra azienda: una scadenza che indica la rata di un’altra azienda non ne riceve fattura né dati', async () => {
    const reply = await api<ListResponse<{ title: string; origin: Record<string, unknown> | null }>>('/deadlines?view=all', {
      session: h.sessionB,
    });
    const foreign = reply.body.items.find((d) => d.title === 'Origine di un’altra azienda');
    expect(foreign?.origin).toMatchObject({ table: 'invoice_payments', id: openPayment, found: false, label: null, counterparty: null });
    expect(foreign?.origin).not.toHaveProperty('invoiceId');
    // e l'azienda A non vede la scadenza dell'azienda B
    const own = await api<ListResponse<{ title: string }>>('/deadlines?view=all');
    expect(own.body.items.map((d) => d.title)).not.toContain('Origine di un’altra azienda');
  });

  it('altra azienda: non vede né modifica', async () => {
    expect((await api<ListResponse<InvoiceResponse>>('/invoices', { session: h.sessionB })).body.total).toBe(0);
    expect((await api<ListResponse<InvoiceResponse>>('/invoices?q=rossi', { session: h.sessionB })).body.total).toBe(0);
    expect((await api(`/invoices/${issued}`, { session: h.sessionB })).status).toBe(404);
    expect((await api(`/invoices/${issued}`, { method: 'PATCH', body: { contractId: null }, session: h.sessionB })).status).toBe(404);
    expect((await api(`/invoices/${missingId()}`)).status).toBe(404);
  });
});

describe('fatture di una controparte (schede di clienti e fornitori, filtro di /fatture)', () => {
  it('dalla più recente, con i totali di tutte anche con limit=1', async () => {
    const reply = await api<ListResponse<InvoiceResponse> & { totals: { count: number } }>(`/invoices?direction=issued&clientId=${client}&limit=1&offset=0`);
    expect(reply.status).toBe(200);
    expect(reply.body.items.map((i) => i.id)).toEqual([issued]);
    expect(reply.body.total).toBe(2);
    expect(reply.body.totals.count).toBe(2);
    const all = await api<ListResponse<InvoiceResponse>>(`/invoices?direction=issued&clientId=${client}`);
    expect(all.body.items.map((i) => i.id)).toEqual([issued, creditNote]);
  });

  it('altra azienda: il cliente o il fornitore di un’altra azienda non restituisce nulla, né righe né totali né mesi', async () => {
    for (const filter of [`clientId=${client}`, `direction=issued&clientId=${client}`, `direction=received&supplierId=${supplier}`]) {
      const reply = await api<ListResponse<InvoiceResponse> & { totals: { count: number; byCurrency: unknown[] } }>(`/invoices?${filter}`, { session: h.sessionB });
      expect(reply.status, filter).toBe(200);
      expect(reply.body.items, filter).toEqual([]);
      expect(reply.body.totals, filter).toEqual({ count: 0, byCurrency: [] });
    }
    const summary = await api<{ total: { count: number }; months: Array<{ count: number }> }>(`/invoices/monthly-summary?direction=issued&year=2026&clientId=${client}`, {
      session: h.sessionB,
    });
    expect(summary.status).toBe(200);
    expect(summary.body.total.count).toBe(0);
    expect(summary.body.months.every((m) => m.count === 0)).toBe(true);
    // e dalla propria azienda il riepilogo li conta
    const own = await api<{ total: { count: number } }>(`/invoices/monthly-summary?direction=issued&year=2026&clientId=${client}`);
    expect(own.body.total.count).toBe(2);
  });

  it('il cliente di un’altra azienda non si legge per nome (la pagina delle fatture ignora il filtro)', async () => {
    expect((await api(`/clients/${client}`, { session: h.sessionB })).status).toBe(404);
    expect((await api(`/suppliers/${supplier}`, { session: h.sessionB })).status).toBe(404);
  });
});

describe('collegamento a contratto e abbonamento', () => {
  it('l’unica modifica ammessa: contratto del cliente, abbonamento coerente; null lo toglie', async () => {
    const [contract] = await h.db
      .insert(schema.contracts)
      .values({ organizationId: h.organizationA, clientId: client, code: 'C-1', title: 'Sviluppo', kind: 'recurring' })
      .returning();
    const [subscription] = await h.db
      .insert(schema.subscriptions)
      .values({
        organizationId: h.organizationA,
        direction: 'sold',
        clientId: client,
        contractId: contract?.id,
        serviceName: 'Manutenzione',
        period: 'monthly',
        amount: '100.00',
        startsOn: '2026-01-01',
        nextRenewalOn: '2026-12-01',
      })
      .returning();
    const linked = await api<InvoiceDetailResponse>(`/invoices/${issued}`, {
      method: 'PATCH',
      body: { contractId: contract?.id, subscriptionId: subscription?.id },
    });
    expect(linked.status).toBe(200);
    expect(linked.body).toMatchObject({
      contractId: contract?.id,
      contract: { code: 'C-1', title: 'Sviluppo' },
      subscription: { serviceName: 'Manutenzione' },
      totalAmount: '122.00',
    });
    const unlinked = await api<InvoiceDetailResponse>(`/invoices/${issued}`, { method: 'PATCH', body: { subscriptionId: null } });
    expect(unlinked.body).toMatchObject({ contractId: contract?.id, subscriptionId: null });
  });

  it('incoerenze rifiutate: contratto di un altro cliente, contratto su fattura ricevuta, abbonamento del verso sbagliato', async () => {
    const [foreign] = await h.db
      .insert(schema.contracts)
      .values({ organizationId: h.organizationA, clientId: otherClient, code: 'C-2', title: 'Altro', kind: 'one_off' })
      .returning();
    expect((await api(`/invoices/${issued}`, { method: 'PATCH', body: { contractId: foreign?.id } })).status).toBe(422);
    expect((await api(`/invoices/${received}`, { method: 'PATCH', body: { contractId: foreign?.id } })).status).toBe(422);
    expect((await api(`/invoices/${issued}`, { method: 'PATCH', body: { contractId: missingId() } })).status).toBe(422);
    const [purchased] = await h.db
      .insert(schema.subscriptions)
      .values({
        organizationId: h.organizationA,
        direction: 'purchased',
        supplierId: supplier,
        serviceName: 'Hosting',
        period: 'yearly',
        amount: '50.00',
        startsOn: '2026-01-01',
        nextRenewalOn: '2027-01-01',
      })
      .returning();
    expect((await api(`/invoices/${issued}`, { method: 'PATCH', body: { subscriptionId: purchased?.id } })).status).toBe(422);
    expect((await api(`/invoices/${received}`, { method: 'PATCH', body: { subscriptionId: purchased?.id } })).status).toBe(200);
  });

  it('nessun altro campo modificabile; nessuna cancellazione', async () => {
    expect((await api(`/invoices/${issued}`, { method: 'PATCH', body: { totalAmount: '1.00' } })).status).toBe(400);
    expect((await api(`/invoices/${issued}`, { method: 'PATCH', body: {} })).status).toBe(400);
    expect((await api(`/invoices/${issued}`, { method: 'DELETE' })).status).toBe(404);
    const [row] = await h.db.select().from(schema.invoices).where(eq(schema.invoices.id, issued));
    expect(row?.totalAmount).toBe('122.00');
  });
});
