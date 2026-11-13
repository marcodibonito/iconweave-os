import type { ErrorResponse, ListResponse, SupplierResponse } from '@iconweave/contracts';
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

  it('modifica e disattivazione; il tipo non si cambia', async () => {
    const supplier = await createSupplier({ kind: 'supplier', name: 'Da modificare', phone: '081 1' });
    const reply = await api<SupplierResponse>(`/suppliers/${supplier.id}`, {
      method: 'PATCH',
      body: { name: 'Modificato', phone: '', status: 'inactive' },
    });
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({ name: 'Modificato', phone: null, status: 'inactive', kind: 'supplier' });
    expect((await api(`/suppliers/${supplier.id}`, { method: 'PATCH', body: { kind: 'sales_agent' } })).status).toBe(400);
    expect((await api<SupplierResponse>(`/suppliers/${supplier.id}`)).body.status).toBe('inactive');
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
