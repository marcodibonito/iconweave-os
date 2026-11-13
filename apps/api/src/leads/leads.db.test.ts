import type {
  ClientDetailResponse,
  ClientResponse,
  ErrorResponse,
  LeadConvertResponse,
  LeadResponse,
  ListResponse,
  OpportunityDetailResponse,
  SupplierResponse,
} from '@iconweave/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, missingId, NOW, startHarness } from '../testing/crm-harness.js';

// Lead via HTTP, su PostgreSQL reale: inserimento, scarto e conversione in transazione.

let h: Harness;
let api: Api;

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
});

afterAll(async () => {
  await h?.close();
});

const legalBasis = 'Richiesta di preventivo arrivata dal sito';

async function createLead(body: Record<string, unknown>, session?: string): Promise<LeadResponse> {
  const reply = await api<LeadResponse>('/leads', { body: { legalBasis, ...body }, ...(session ? { session } : {}) });
  expect(reply.status, JSON.stringify(reply.body)).toBe(201);
  return reply.body;
}

async function clientCount(): Promise<number> {
  return (await api<ListResponse<ClientResponse>>('/clients?limit=1')).body.total;
}

describe('inserimento e consultazione', () => {
  it('senza sessione ⇒ 401', async () => {
    expect((await api('/leads', { session: null })).status).toBe(401);
    expect((await api('/leads', { session: null, body: { legalBasis, contactName: 'X' } })).status).toBe(401);
    expect((await api(`/leads/${missingId()}/convert`, { session: null, body: { clientId: missingId() } })).status).toBe(401);
  });

  it('crea un lead manuale: origine e data predefinite', async () => {
    const lead = await createLead({ contactName: ' Paolo Neri ', companyName: 'Neri Spa', email: 'paolo@neri.example.test' });
    expect(lead).toMatchObject({
      source: 'manual',
      sourceRef: null,
      receivedAt: NOW,
      contactName: 'Paolo Neri',
      status: 'new',
      clientId: null,
      legalBasis,
    });
  });

  it('crea un lead con origine e data indicate', async () => {
    const lead = await createLead({
      source: 'site_form',
      sourceRef: 'form-1',
      receivedAt: '2026-11-10T09:30:00+01:00',
      email: 'lead@example.test',
    });
    expect(lead).toMatchObject({ source: 'site_form', sourceRef: 'form-1', receivedAt: '2026-11-10T08:30:00.000Z' });
  });

  it('dati non validi ⇒ 400', async () => {
    expect((await api('/leads', { body: { contactName: 'Senza base' } })).status).toBe(400);
    expect((await api('/leads', { body: { legalBasis, message: 'solo messaggio' } })).status).toBe(400);
    expect((await api('/leads', { body: { legalBasis, email: 'non-email' } })).status).toBe(400);
    expect((await api('/leads', { body: { legalBasis, contactName: 'X', status: 'converted' } })).status).toBe(400);
  });

  it('stessa origine e stesso riferimento ⇒ 409 con il campo', async () => {
    await createLead({ source: 'email', sourceRef: 'msg-42', contactName: 'Primo' });
    const reply = await api<ErrorResponse>('/leads', {
      body: { legalBasis, source: 'email', sourceRef: 'msg-42', contactName: 'Doppione' },
    });
    expect(reply.status).toBe(409);
    expect(reply.body).toMatchObject({ code: 'DUPLICATE', field: 'sourceRef' });
    // stesso riferimento ma altra origine, o altra azienda: ammesso
    await createLead({ source: 'site_form', sourceRef: 'msg-42', contactName: 'Altra origine' });
    await createLead({ source: 'email', sourceRef: 'msg-42', contactName: 'Altra azienda' }, h.sessionB);
  });

  it('elenco con ricerca, filtri, paginazione e totale; più recenti per primi', async () => {
    await createLead({ contactName: 'Ricerca Uno', receivedAt: '2026-11-01T10:00:00Z' });
    await createLead({ contactName: 'Ricerca Due', receivedAt: '2026-11-02T10:00:00Z' });
    await createLead({ contactName: 'Ricerca Tre', receivedAt: '2026-11-03T10:00:00Z', source: 'referral' });
    await createLead({ contactName: 'Ricerca di B' }, h.sessionB);
    const page = await api<ListResponse<LeadResponse>>('/leads?q=ricerca&limit=2');
    expect(page.body).toMatchObject({ total: 3, limit: 2, offset: 0 });
    expect(page.body.items.map((l) => l.contactName)).toEqual(['Ricerca Tre', 'Ricerca Due']);
    const rest = await api<ListResponse<LeadResponse>>('/leads?q=ricerca&limit=2&offset=2');
    expect(rest.body.items.map((l) => l.contactName)).toEqual(['Ricerca Uno']);
    expect((await api<ListResponse<LeadResponse>>('/leads?q=ricerca&source=referral')).body.total).toBe(1);
    expect((await api<ListResponse<LeadResponse>>('/leads?q=neri.example')).body.total).toBe(1);
    expect((await api<ListResponse<LeadResponse>>('/leads?q=neri%20spa')).body.total).toBe(1);
    expect((await api<ListResponse<LeadResponse>>('/leads?status=converted')).body.total).toBe(0);
    expect((await api('/leads?status=perso')).status).toBe(400);
  });

  it('modifica e qualificazione', async () => {
    const lead = await createLead({ contactName: 'Da qualificare', phone: '081 2' });
    const reply = await api<LeadResponse>(`/leads/${lead.id}`, {
      method: 'PATCH',
      body: { status: 'qualifying', companyName: 'Nuova Srl', phone: '' },
    });
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({ status: 'qualifying', companyName: 'Nuova Srl', phone: null, contactName: 'Da qualificare' });
    expect((await api(`/leads/${lead.id}`, { method: 'PATCH', body: { status: 'discarded' } })).status).toBe(400);
  });

  it('una modifica non può togliere tutti i riferimenti ⇒ 422', async () => {
    const lead = await createLead({ email: 'solo@example.test' });
    const reply = await api<ErrorResponse>(`/leads/${lead.id}`, { method: 'PATCH', body: { email: '' } });
    expect(reply.status).toBe(422);
  });

  it('isolamento: i lead dell\'altra azienda non compaiono e rispondono 404', async () => {
    const other = await createLead({ contactName: 'Lead di B' }, h.sessionB);
    const list = await api<ListResponse<LeadResponse>>('/leads?limit=100');
    expect(list.body.items.map((l) => l.contactName)).not.toContain('Lead di B');
    for (const id of [other.id, missingId(), 'abc']) {
      expect((await api(`/leads/${id}`)).status).toBe(404);
      expect((await api(`/leads/${id}`, { method: 'PATCH', body: { contactName: 'X' } })).status).toBe(404);
      expect((await api(`/leads/${id}/discard`, { body: { reason: 'X' } })).status).toBe(404);
      expect((await api(`/leads/${id}/convert`, { body: { client: { kind: 'person', name: 'X' } } })).status).toBe(404);
    }
    expect((await api<LeadResponse>(`/leads/${other.id}`, { session: h.sessionB })).body.status).toBe('new');
  });
});

describe('scarto', () => {
  it('richiede il motivo; il lead scartato non si modifica né si converte', async () => {
    const lead = await createLead({ contactName: 'Da scartare' });
    expect((await api(`/leads/${lead.id}/discard`, { body: {} })).status).toBe(400);
    expect((await api(`/leads/${lead.id}/discard`, { body: { reason: '   ' } })).status).toBe(400);
    const reply = await api<LeadResponse>(`/leads/${lead.id}/discard`, { body: { reason: 'Fuori target' } });
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({ status: 'discarded', discardedReason: 'Fuori target' });
    expect((await api<ErrorResponse>(`/leads/${lead.id}/discard`, { body: { reason: 'Ancora' } })).status).toBe(409);
    expect((await api(`/leads/${lead.id}`, { method: 'PATCH', body: { contactName: 'X' } })).status).toBe(409);
    const convert = await api<ErrorResponse>(`/leads/${lead.id}/convert`, { body: { client: { kind: 'person', name: 'X' } } });
    expect(convert.status).toBe(409);
    expect(convert.body.code).toBe('STATE_CONFLICT');
  });
});

describe('conversione', () => {
  it('con un cliente nuovo: crea cliente e referente, apre la trattativa, porta il lead a convertito', async () => {
    const agent = (
      await api<SupplierResponse>('/suppliers', { body: { kind: 'sales_agent', name: 'Agente conversione' } })
    ).body;
    const lead = await createLead({
      contactName: 'Giulia Russo',
      companyName: 'Russo Srl',
      email: 'giulia@russo.example.test',
      phone: '333 1',
    });
    const reply = await api<LeadConvertResponse>(`/leads/${lead.id}/convert`, {
      body: {
        client: { kind: 'company', name: 'Russo Srl', vatNumber: '12345678903' },
        opportunity: { title: 'Sito vetrina', estimatedValue: '3500.00', salesAgentId: agent.id },
      },
    });
    expect(reply.status, JSON.stringify(reply.body)).toBe(200);
    const { lead: converted, client, opportunity } = reply.body;
    expect(converted).toMatchObject({ status: 'converted', clientId: client.id });
    expect(client).toMatchObject({ name: 'Russo Srl', vatNumber: '12345678903', status: 'prospect' });
    expect(opportunity).toMatchObject({
      clientId: client.id,
      leadId: lead.id,
      salesAgentId: agent.id,
      title: 'Sito vetrina',
      stage: 'open',
      estimatedValue: '3500.00',
      currency: 'EUR',
    });
    const detail = (await api<ClientDetailResponse>(`/clients/${client.id}`)).body;
    expect(detail.contacts).toMatchObject([
      { fullName: 'Giulia Russo', email: 'giulia@russo.example.test', phone: '333 1', isPrimary: true },
    ]);
    expect((await api<OpportunityDetailResponse>(`/opportunities/${opportunity?.id}`)).status).toBe(200);

    const again = await api<ErrorResponse>(`/leads/${lead.id}/convert`, { body: { clientId: client.id } });
    expect(again.status).toBe(409);
    expect((await api(`/leads/${lead.id}`, { method: 'PATCH', body: { contactName: 'X' } })).status).toBe(409);
  });

  it('con un cliente esistente e senza trattativa', async () => {
    const existing = (await api<ClientResponse>('/clients', { body: { kind: 'company', name: 'Esistente Spa' } })).body;
    const lead = await createLead({ contactName: 'Mario Esposito' });
    const reply = await api<LeadConvertResponse>(`/leads/${lead.id}/convert`, { body: { clientId: existing.id } });
    expect(reply.status).toBe(200);
    expect(reply.body.client.id).toBe(existing.id);
    expect(reply.body.opportunity).toBeNull();
    expect(reply.body.lead).toMatchObject({ status: 'converted', clientId: existing.id });
    // nessun referente aggiunto a un cliente esistente
    expect((await api<ClientDetailResponse>(`/clients/${existing.id}`)).body.contacts).toEqual([]);
  });

  it('un cliente dell\'altra azienda o inesistente ⇒ 422, il lead resta com\'era', async () => {
    const otherClient = (
      await api<ClientResponse>('/clients', { body: { kind: 'person', name: 'Cliente di B' }, session: h.sessionB })
    ).body;
    const lead = await createLead({ contactName: 'Riferimento sbagliato' });
    for (const clientId of [otherClient.id, missingId()]) {
      const reply = await api<ErrorResponse>(`/leads/${lead.id}/convert`, { body: { clientId } });
      expect(reply.status).toBe(422);
      expect(reply.body).toMatchObject({ code: 'REFERENCE_INVALID', field: 'clientId' });
    }
    expect((await api<LeadResponse>(`/leads/${lead.id}`)).body.status).toBe('new');
  });

  it('transazione: se la trattativa non si può aprire, il cliente nuovo non resta e il lead non cambia', async () => {
    const before = await clientCount();
    const lead = await createLead({ contactName: 'Annullata' });
    const otherAgent = (
      await api<SupplierResponse>('/suppliers', { body: { kind: 'sales_agent', name: 'Agente di B' }, session: h.sessionB })
    ).body;
    const reply = await api<ErrorResponse>(`/leads/${lead.id}/convert`, {
      body: { client: { kind: 'company', name: 'Mai creato Srl' }, opportunity: { title: 'X', salesAgentId: otherAgent.id } },
    });
    expect(reply.status).toBe(422);
    expect(reply.body.field).toBe('salesAgentId');
    expect(await clientCount()).toBe(before);
    expect((await api<LeadResponse>(`/leads/${lead.id}`)).body).toMatchObject({ status: 'new', clientId: null });
  });

  it('transazione: partita IVA doppia ⇒ 409, nessun cliente creato e lead invariato', async () => {
    const before = await clientCount();
    const lead = await createLead({ contactName: 'Doppione IVA' });
    const reply = await api<ErrorResponse>(`/leads/${lead.id}/convert`, {
      body: { client: { kind: 'company', name: 'Doppione Srl', vatNumber: '12345678903' }, opportunity: { title: 'Y' } },
    });
    expect(reply.status).toBe(409);
    expect(reply.body.field).toBe('vatNumber');
    expect(await clientCount()).toBe(before);
    expect((await api<LeadResponse>(`/leads/${lead.id}`)).body.status).toBe('new');
  });

  it('corpo non valido ⇒ 400', async () => {
    const lead = await createLead({ contactName: 'Corpo errato' });
    expect((await api(`/leads/${lead.id}/convert`, { body: {} })).status).toBe(400);
    expect((await api(`/leads/${lead.id}/convert`, { body: { client: { kind: 'company' } } })).status).toBe(400);
  });
});
