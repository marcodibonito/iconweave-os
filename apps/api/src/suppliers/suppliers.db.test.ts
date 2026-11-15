import { randomUUID } from 'node:crypto';
import type {
  CommissionAgreementDetailResponse,
  CommissionResponse,
  ErrorResponse,
  ListResponse,
  OpportunityResponse,
  SupplierResponse,
} from '@iconweave/contracts';
import { and, count, eq, schema } from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, missingId, startHarness } from '../testing/crm-harness.js';

// Fornitori e agenti umani di vendita via HTTP, su PostgreSQL reale.

let h: Harness;
let api: Api;

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
});

afterAll(async () => {
  await h?.close();
});

async function createSupplier(body: Record<string, unknown>, session?: string): Promise<SupplierResponse> {
  const reply = await api<SupplierResponse>('/suppliers', { body, ...(session ? { session } : {}) });
  expect(reply.status, JSON.stringify(reply.body)).toBe(201);
  return reply.body;
}

describe('fornitori', () => {
  it('senza sessione ⇒ 401', async () => {
    expect((await api('/suppliers', { session: null })).status).toBe(401);
    expect((await api('/suppliers', { session: null, body: { kind: 'supplier', name: 'X' } })).status).toBe(401);
  });

  it('crea un fornitore italiano e uno estero', async () => {
    const italian = await createSupplier({ kind: 'supplier', name: 'Studio Commercialista', vatNumber: 'IT12345678903' });
    expect(italian).toMatchObject({ kind: 'supplier', vatNumber: '12345678903', status: 'active' });
    const foreign = await createSupplier({ kind: 'supplier', name: 'Hosting estero', vatNumber: 'LT100005828017' });
    expect(foreign.vatNumber).toBe('LT100005828017');
  });

  it('crea un agente umano di vendita', async () => {
    const agent = await createSupplier({ kind: 'sales_agent', name: 'Luca Verdi', email: 'luca@example.test' });
    expect(agent).toMatchObject({ kind: 'sales_agent', name: 'Luca Verdi' });
  });

  it('dati non validi ⇒ 400', async () => {
    expect((await api('/suppliers', { body: { kind: 'agente', name: 'X' } })).status).toBe(400);
    expect((await api('/suppliers', { body: { kind: 'supplier', name: 'X', taxCode: 'ABC' } })).status).toBe(400);
    expect((await api('/suppliers', { body: { kind: 'supplier', name: 'X', organizationId: h.organizationB } })).status).toBe(
      400,
    );
  });

  it('identificativo Fatture in Cloud doppio ⇒ 409 con il campo', async () => {
    await createSupplier({ kind: 'supplier', name: 'Fic uno', ficSupplierId: 'S-1' });
    const reply = await api<ErrorResponse>('/suppliers', { body: { kind: 'supplier', name: 'Fic due', ficSupplierId: 'S-1' } });
    expect(reply.status).toBe(409);
    expect(reply.body).toMatchObject({ code: 'DUPLICATE', field: 'ficSupplierId' });
  });

  it('partita IVA doppia nella stessa azienda ⇒ 409 con il campo; in un\'altra azienda è ammessa', async () => {
    const reply = await api<ErrorResponse>('/suppliers', {
      body: { kind: 'supplier', name: 'Doppione', vatNumber: '12345678903' },
    });
    expect(reply.status).toBe(409);
    expect(reply.body).toMatchObject({ code: 'DUPLICATE', field: 'vatNumber' });
    expect(reply.body.message).toMatch(/fornitore con questa partita IVA/);
    await createSupplier({ kind: 'supplier', name: 'Stessa IVA in B', vatNumber: '12345678903' }, h.sessionB);
  });

  it('elenco con ricerca, filtri, paginazione e totale', async () => {
    for (let i = 1; i <= 3; i++) await createSupplier({ kind: 'sales_agent', name: `Agente ${i}` });
    await createSupplier({ kind: 'sales_agent', name: 'Agente di B' }, h.sessionB);
    const agents = await api<ListResponse<SupplierResponse>>('/suppliers?kind=sales_agent&q=agente&limit=2');
    expect(agents.status).toBe(200);
    expect(agents.body).toMatchObject({ total: 3, limit: 2, offset: 0 });
    expect(agents.body.items.map((s) => s.name)).toEqual(['Agente 1', 'Agente 2']);
    const next = await api<ListResponse<SupplierResponse>>('/suppliers?kind=sales_agent&q=agente&limit=2&offset=2');
    expect(next.body.items.map((s) => s.name)).toEqual(['Agente 3']);
    const byVat = await api<ListResponse<SupplierResponse>>('/suppliers?q=12345678903');
    expect(byVat.body.items.map((s) => s.name)).toEqual(['Studio Commercialista']);
    const inactive = await api<ListResponse<SupplierResponse>>('/suppliers?status=inactive');
    expect(inactive.body.total).toBe(0);
  });

  it('modifica e disattivazione; un tipo non valido ⇒ 400', async () => {
    const supplier = await createSupplier({ kind: 'supplier', name: 'Da modificare', phone: '081 1' });
    const reply = await api<SupplierResponse>(`/suppliers/${supplier.id}`, {
      method: 'PATCH',
      body: { name: 'Modificato', phone: '', status: 'inactive' },
    });
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({ name: 'Modificato', phone: null, status: 'inactive', kind: 'supplier' });
    for (const kind of ['agente', '', null]) {
      expect((await api(`/suppliers/${supplier.id}`, { method: 'PATCH', body: { kind } })).status).toBe(400);
    }
    expect((await api<SupplierResponse>(`/suppliers/${supplier.id}`)).body).toMatchObject({ status: 'inactive', kind: 'supplier' });
  });

  it('isolamento: i fornitori dell\'altra azienda non compaiono e rispondono 404', async () => {
    const other = await createSupplier({ kind: 'supplier', name: 'Fornitore di B' }, h.sessionB);
    const list = await api<ListResponse<SupplierResponse>>('/suppliers?limit=100');
    expect(list.body.items.map((s) => s.name)).not.toContain('Fornitore di B');
    expect(list.body.items.map((s) => s.name)).not.toContain('Agente di B');
    for (const id of [other.id, missingId(), 'xyz']) {
      expect((await api(`/suppliers/${id}`)).status).toBe(404);
      expect((await api(`/suppliers/${id}`, { method: 'PATCH', body: { name: 'Preso' } })).status).toBe(404);
    }
    expect((await api<SupplierResponse>(`/suppliers/${other.id}`, { session: h.sessionB })).body.name).toBe('Fornitore di B');
  });
});

// ——— Cambio di tipo ———

const patchKind = (id: string, kind: string, session?: string) =>
  api<SupplierResponse & ErrorResponse>(`/suppliers/${id}`, { method: 'PATCH', body: { kind }, ...(session ? { session } : {}) });

async function newClient(): Promise<string> {
  const [row] = await h.db
    .insert(schema.clients)
    .values({ organizationId: h.organizationA, kind: 'company', name: `Cliente ${randomUUID().slice(0, 4)}`, status: 'active' })
    .returning({ id: schema.clients.id });
  return row?.id ?? '';
}

const agreementBody = (agent: string, client: string, fields: Record<string, unknown> = {}) => ({
  supplierId: agent,
  scope: 'client_invoices',
  clientId: client,
  base: 'invoiced',
  ratePercent: '10',
  validFrom: '2026-01-01',
  ...fields,
});

/** Fattura emessa al cliente, saldata se indicato (come la scrive l'importazione). */
async function issuedInvoice(client: string, paid: boolean): Promise<void> {
  const [invoice] = await h.db
    .insert(schema.invoices)
    .values({
      organizationId: h.organizationA,
      direction: 'issued',
      ficDocumentId: randomUUID(),
      number: `F-${randomUUID().slice(0, 4)}`,
      issueDate: '2026-03-01',
      clientId: client,
      netAmount: '1000.00',
      vatAmount: '220.00',
      totalAmount: '1220.00',
      sourceHash: 'h',
    })
    .returning({ id: schema.invoices.id });
  await h.db.insert(schema.invoicePayments).values({
    organizationId: h.organizationA,
    invoiceId: invoice?.id ?? '',
    ficPaymentId: randomUUID(),
    amount: '1220.00',
    status: paid ? 'paid' : 'not_paid',
    ...(paid ? { paidOn: '2026-03-20' } : {}),
    dueDate: '2026-04-01',
    sourceHash: 'h',
  });
}

/** Tutto ciò che conta per il tipo, letto dal database: righe dell'agente e i suoi dati. */
async function snapshot(id: string) {
  const where = <T extends { organizationId: unknown; supplierId: unknown }>(table: T) =>
    and(eq(table.organizationId as never, h.organizationA), eq(table.supplierId as never, id));
  const [supplier] = await h.db.select().from(schema.suppliers).where(eq(schema.suppliers.id, id));
  const [agreements] = await h.db.select({ n: count() }).from(schema.commissionAgreements).where(where(schema.commissionAgreements));
  const [rows] = await h.db.select({ n: count() }).from(schema.commissions).where(where(schema.commissions));
  const [payments] = await h.db.select({ n: count() }).from(schema.commissionPayments).where(where(schema.commissionPayments));
  const [opportunities] = await h.db
    .select({ n: count() })
    .from(schema.opportunities)
    .where(and(eq(schema.opportunities.organizationId, h.organizationA), eq(schema.opportunities.salesAgentId, id)));
  return { supplier, agreements: agreements?.n, rows: rows?.n, payments: payments?.n, opportunities: opportunities?.n };
}

describe('cambio di tipo', () => {
  it('da fornitore ad agente di vendita: sempre; fatture e abbonamenti restano', async () => {
    const supplier = await createSupplier({ kind: 'supplier', name: 'Diventa agente', vatNumber: '01234567897' });
    await h.db.insert(schema.subscriptions).values({
      organizationId: h.organizationA,
      direction: 'purchased',
      supplierId: supplier.id,
      serviceName: 'Servizio',
      period: 'monthly',
      amount: '10.00',
      startsOn: '2026-11-01',
      nextRenewalOn: '2026-12-01',
    });
    const reply = await patchKind(supplier.id, 'sales_agent');
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({ id: supplier.id, kind: 'sales_agent', name: 'Diventa agente', vatNumber: '01234567897' });
    const subscriptions = await api<ListResponse<unknown>>(`/subscriptions?supplierId=${supplier.id}`);
    expect(subscriptions.body.total).toBe(1);
    // ora può avere un accordo
    const client = await newClient();
    expect((await api('/commission-agreements', { body: agreementBody(supplier.id, client) })).status).toBe(201);
  });

  it('agente senza nulla ⇒ di nuovo fornitore; stesso tipo ⇒ nessun cambio, 200', async () => {
    const agent = await createSupplier({ kind: 'sales_agent', name: 'Torna fornitore' });
    expect((await patchKind(agent.id, 'sales_agent')).body).toMatchObject({ kind: 'sales_agent' });
    const reply = await api<SupplierResponse>(`/suppliers/${agent.id}`, { method: 'PATCH', body: { kind: 'supplier', name: 'Ora fornitore' } });
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({ kind: 'supplier', name: 'Ora fornitore' });
    // e non può più avere accordi
    const client = await newClient();
    expect(await api('/commission-agreements', { body: agreementBody(agent.id, client) })).toMatchObject({
      status: 422,
      body: { field: 'supplierId' },
    });
  });

  it('agente con un accordo aperto ⇒ 409 con codice, campo e conteggi; nulla cambia, nemmeno gli altri campi', async () => {
    const agent = await createSupplier({ kind: 'sales_agent', name: 'Con accordo' });
    const client = await newClient();
    expect((await api('/commission-agreements', { body: agreementBody(agent.id, client) })).status).toBe(201);
    const before = await snapshot(agent.id);
    const reply = await api<ErrorResponse>(`/suppliers/${agent.id}`, { method: 'PATCH', body: { kind: 'supplier', name: 'Non salvato' } });
    expect(reply.status).toBe(409);
    expect(reply.body).toMatchObject({
      code: 'SUPPLIER_KIND_IN_USE',
      field: 'kind',
      counts: { agreements: 1, commissions: 0, payments: 0, reviews: 0, opportunities: 0 },
    });
    expect(reply.body.message).toMatch(/1 accordo di provvigione/);
    expect(await snapshot(agent.id)).toEqual(before);
    expect(before.supplier).toMatchObject({ kind: 'sales_agent', name: 'Con accordo' });
  });

  it('agente con un accordo chiuso ⇒ 409', async () => {
    const agent = await createSupplier({ kind: 'sales_agent', name: 'Accordo chiuso' });
    const client = await newClient();
    const agreement = await api<CommissionAgreementDetailResponse>('/commission-agreements', { body: agreementBody(agent.id, client) });
    const ended = await api(`/commission-agreements/${agreement.body.id}/end`, { body: { validTo: '2026-06-30' } });
    expect(ended.status, JSON.stringify(ended.body)).toBe(200);
    const reply = await patchKind(agent.id, 'supplier');
    expect(reply).toMatchObject({ status: 409, body: { code: 'SUPPLIER_KIND_IN_USE', field: 'kind', counts: { agreements: 1 } } });
    expect((await snapshot(agent.id)).supplier?.kind).toBe('sales_agent');
  });

  it('agente con righe di provvigione e un pagamento ⇒ 409 con i conteggi di ogni cosa', async () => {
    const agent = await createSupplier({ kind: 'sales_agent', name: 'Con provvigioni' });
    const client = await newClient();
    await issuedInvoice(client, true);
    await issuedInvoice(client, false);
    const agreement = await api<CommissionAgreementDetailResponse>('/commission-agreements', { body: agreementBody(agent.id, client) });
    expect(agreement.status).toBe(201);
    const rows = (await api<ListResponse<CommissionResponse>>(`/commissions?agreementId=${agreement.body.id}`)).body.items;
    expect(rows).toHaveLength(2);
    const reply = await patchKind(agent.id, 'supplier');
    expect(reply).toMatchObject({
      status: 409,
      body: { code: 'SUPPLIER_KIND_IN_USE', field: 'kind', counts: { agreements: 1, commissions: 2, payments: 0 } },
    });
    expect(reply.body.message).toMatch(/2 righe di provvigione/);
    const payable = rows.find((row) => row.status === 'payable');
    const payment = await api('/commission-payments', {
      body: {
        supplierId: agent.id,
        paidOn: '2026-11-10',
        amount: '10.00',
        proofRef: `CRO-${randomUUID()}`,
        items: [{ commissionId: payable?.id, amount: '10.00' }],
      },
    });
    expect(payment.status, JSON.stringify(payment.body)).toBe(201);
    const before = await snapshot(agent.id);
    const again = await patchKind(agent.id, 'supplier');
    expect(again).toMatchObject({
      status: 409,
      body: { code: 'SUPPLIER_KIND_IN_USE', field: 'kind', counts: { agreements: 1, commissions: 2, payments: 1 } },
    });
    expect(again.body.message).toMatch(/1 pagamento di provvigioni/);
    expect(await snapshot(agent.id)).toEqual(before);
  });

  it('agente con una trattativa seguita ⇒ 409; la trattativa resta collegata', async () => {
    const agent = await createSupplier({ kind: 'sales_agent', name: 'Con trattativa' });
    const client = await newClient();
    const opportunity = await api<OpportunityResponse>('/opportunities', { body: { clientId: client, title: 'Sito', salesAgentId: agent.id } });
    expect(opportunity.status, JSON.stringify(opportunity.body)).toBe(201);
    const reply = await patchKind(agent.id, 'supplier');
    expect(reply).toMatchObject({
      status: 409,
      body: { code: 'SUPPLIER_KIND_IN_USE', field: 'kind', counts: { agreements: 0, commissions: 0, payments: 0, opportunities: 1 } },
    });
    expect(reply.body.message).toMatch(/1 trattativa/);
    expect((await api<OpportunityResponse>(`/opportunities/${opportunity.body.id}`)).body.salesAgentId).toBe(agent.id);
    expect((await snapshot(agent.id)).supplier?.kind).toBe('sales_agent');
  });

  it('cambio concorrente con la creazione di un accordo: uno solo vince, nessuno stato incoerente', async () => {
    for (let round = 0; round < 8; round += 1) {
      const agent = await createSupplier({ kind: 'sales_agent', name: `Corsa ${round}` });
      const client = await newClient();
      const [change, creation] = await Promise.all([
        patchKind(agent.id, 'supplier'),
        api('/commission-agreements', { body: agreementBody(agent.id, client) }),
      ]);
      const state = await snapshot(agent.id);
      if (change.status === 200) {
        expect(creation.status).toBe(422);
        expect(state).toMatchObject({ supplier: { kind: 'supplier' }, agreements: 0 });
      } else {
        expect(change).toMatchObject({ status: 409, body: { code: 'SUPPLIER_KIND_IN_USE', field: 'kind' } });
        expect(creation.status).toBe(201);
        expect(state).toMatchObject({ supplier: { kind: 'sales_agent' }, agreements: 1 });
      }
    }
  });

  it('fornitore di un\'altra azienda ⇒ 404, e il suo tipo non cambia', async () => {
    const other = await createSupplier({ kind: 'sales_agent', name: 'Agente altrove' }, h.sessionB);
    expect((await patchKind(other.id, 'supplier')).status).toBe(404);
    expect((await patchKind(missingId(), 'supplier')).status).toBe(404);
    expect((await api<SupplierResponse>(`/suppliers/${other.id}`, { session: h.sessionB })).body.kind).toBe('sales_agent');
  });
});
