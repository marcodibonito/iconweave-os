import type {
  ClientResponse,
  ErrorResponse,
  LeadResponse,
  ListResponse,
  OpportunityDetailResponse,
  OpportunityResponse,
  ProposalResponse,
  SupplierResponse,
} from '@iconweave/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, missingId, NOW, startHarness } from '../testing/crm-harness.js';

// Trattative e offerte a versioni via HTTP, su PostgreSQL reale.

let h: Harness;
let api: Api;
let client: ClientResponse;
let clientB: ClientResponse;
let agent: SupplierResponse;

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
  client = (await api<ClientResponse>('/clients', { body: { kind: 'company', name: 'Cliente trattative' } })).body;
  clientB = (await api<ClientResponse>('/clients', { body: { kind: 'company', name: 'Cliente di B' }, session: h.sessionB }))
    .body;
  agent = (await api<SupplierResponse>('/suppliers', { body: { kind: 'sales_agent', name: 'Agente' } })).body;
});

afterAll(async () => {
  await h?.close();
});

async function createOpportunity(body: Record<string, unknown> = {}, session?: string): Promise<OpportunityResponse> {
  const reply = await api<OpportunityResponse>('/opportunities', {
    body: { clientId: client.id, title: 'Trattativa', ...body },
    ...(session ? { session } : {}),
  });
  expect(reply.status, JSON.stringify(reply.body)).toBe(201);
  return reply.body;
}

async function newProposal(opportunityId: string, body: Record<string, unknown>): Promise<ProposalResponse> {
  const reply = await api<ProposalResponse>(`/opportunities/${opportunityId}/proposals`, { body });
  expect(reply.status, JSON.stringify(reply.body)).toBe(201);
  return reply.body;
}

const setStatus = (opportunityId: string, proposalId: string, body: Record<string, unknown>) =>
  api<ProposalResponse & ErrorResponse>(`/opportunities/${opportunityId}/proposals/${proposalId}/status`, {
    method: 'PATCH',
    body,
  });

describe('trattative', () => {
  it('senza sessione ⇒ 401', async () => {
    expect((await api('/opportunities', { session: null })).status).toBe(401);
    expect((await api('/opportunities', { session: null, body: { clientId: client.id, title: 'X' } })).status).toBe(401);
    expect((await api(`/opportunities/${missingId()}/proposals`, { session: null, body: { amount: '1' } })).status).toBe(401);
  });

  it('crea una trattativa valida con importo stringa e valuta', async () => {
    const opportunity = await createOpportunity({
      title: ' Gestionale su misura ',
      estimatedValue: '12000.5',
      expectedCloseDate: '2026-12-31',
      salesAgentId: agent.id,
    });
    expect(opportunity).toMatchObject({
      clientId: client.id,
      salesAgentId: agent.id,
      title: 'Gestionale su misura',
      stage: 'open',
      estimatedValue: '12000.50',
      currency: 'EUR',
      expectedCloseDate: '2026-12-31',
      lostReason: null,
      createdAt: NOW,
    });
  });

  it('dati non validi ⇒ 400', async () => {
    expect((await api('/opportunities', { body: { clientId: client.id, title: 'X', estimatedValue: 100.5 } })).status).toBe(400);
    expect((await api('/opportunities', { body: { clientId: client.id, title: 'X', expectedCloseDate: '31/12/2026' } })).status).toBe(
      400,
    );
    expect((await api('/opportunities', { body: { title: 'Senza cliente' } })).status).toBe(400);
    expect((await api('/opportunities', { body: { clientId: client.id, title: 'X', stage: 'won' } })).status).toBe(400);
  });

  it('riferimenti di un\'altra azienda, inesistenti o del tipo sbagliato ⇒ 422', async () => {
    const supplier = (await api<SupplierResponse>('/suppliers', { body: { kind: 'supplier', name: 'Non agente' } })).body;
    const leadB = (
      await api<LeadResponse>('/leads', { body: { legalBasis: 'x', contactName: 'Lead di B' }, session: h.sessionB })
    ).body;
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ clientId: clientB.id }, 'clientId'],
      [{ clientId: missingId() }, 'clientId'],
      [{ salesAgentId: supplier.id }, 'salesAgentId'],
      [{ salesAgentId: missingId() }, 'salesAgentId'],
      [{ leadId: leadB.id }, 'leadId'],
    ];
    for (const [body, field] of cases) {
      const reply = await api<ErrorResponse>('/opportunities', { body: { clientId: client.id, title: 'X', ...body } });
      expect(reply.status, JSON.stringify(body)).toBe(422);
      expect(reply.body).toMatchObject({ code: 'REFERENCE_INVALID', field });
    }
  });

  it('un cliente disattivato non riceve trattative nuove ⇒ 422', async () => {
    const inactive = (await api<ClientResponse>('/clients', { body: { kind: 'person', name: 'Inattivo' } })).body;
    await api(`/clients/${inactive.id}`, { method: 'PATCH', body: { status: 'inactive' } });
    const reply = await api<ErrorResponse>('/opportunities', { body: { clientId: inactive.id, title: 'X' } });
    expect(reply.status).toBe(422);
  });

  it('elenco con ricerca, filtri, paginazione e totale', async () => {
    const other = (await api<ClientResponse>('/clients', { body: { kind: 'company', name: 'Altro cliente' } })).body;
    await createOpportunity({ title: 'Elenco A' });
    await createOpportunity({ title: 'Elenco B', salesAgentId: agent.id });
    await createOpportunity({ title: 'Elenco C', clientId: other.id });
    await createOpportunity({ title: 'Elenco di B', clientId: clientB.id }, h.sessionB);
    const all = await api<ListResponse<OpportunityResponse>>('/opportunities?q=elenco');
    expect(all.body.total).toBe(3);
    const page = await api<ListResponse<OpportunityResponse>>('/opportunities?q=elenco&limit=2&offset=0');
    expect(page.body).toMatchObject({ total: 3, limit: 2, offset: 0 });
    expect(page.body.items).toHaveLength(2);
    const rest = await api<ListResponse<OpportunityResponse>>('/opportunities?q=elenco&limit=2&offset=2');
    expect(rest.body.items).toHaveLength(1);
    const seen = [...page.body.items, ...rest.body.items].map((o) => o.title).sort();
    expect(seen).toEqual(['Elenco A', 'Elenco B', 'Elenco C']);
    expect((await api<ListResponse<OpportunityResponse>>(`/opportunities?q=elenco&clientId=${other.id}`)).body.total).toBe(1);
    expect((await api<ListResponse<OpportunityResponse>>(`/opportunities?q=elenco&salesAgentId=${agent.id}`)).body.total).toBe(1);
    expect((await api<ListResponse<OpportunityResponse>>('/opportunities?q=elenco&stage=won')).body.total).toBe(0);
    expect((await api('/opportunities?stage=chiusa')).status).toBe(400);
  });

  it('modifica parziale di una trattativa aperta', async () => {
    const opportunity = await createOpportunity({ estimatedValue: '100', salesAgentId: agent.id });
    const reply = await api<OpportunityResponse>(`/opportunities/${opportunity.id}`, {
      method: 'PATCH',
      body: { title: 'Rinominata', estimatedValue: '250.75', salesAgentId: null },
    });
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({ title: 'Rinominata', estimatedValue: '250.75', salesAgentId: null, stage: 'open' });
    expect((await api(`/opportunities/${opportunity.id}`, { method: 'PATCH', body: { clientId: clientB.id } })).status).toBe(400);
    expect((await api(`/opportunities/${opportunity.id}`, { method: 'PATCH', body: { stage: 'won' } })).status).toBe(400);
  });

  it('chiusura: persa richiede il motivo; chiusa non si modifica né si richiude', async () => {
    const lost = await createOpportunity();
    expect((await api(`/opportunities/${lost.id}/close`, { body: { outcome: 'lost' } })).status).toBe(400);
    const reply = await api<OpportunityResponse>(`/opportunities/${lost.id}/close`, {
      body: { outcome: 'lost', reason: 'Budget non disponibile' },
    });
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({ stage: 'lost', lostReason: 'Budget non disponibile' });
    expect((await api<ErrorResponse>(`/opportunities/${lost.id}/close`, { body: { outcome: 'won' } })).status).toBe(409);
    expect((await api(`/opportunities/${lost.id}`, { method: 'PATCH', body: { title: 'X' } })).status).toBe(409);
    expect((await api(`/opportunities/${lost.id}/proposals`, { body: { amount: '10' } })).status).toBe(409);

    const won = await createOpportunity();
    const winning = await api<OpportunityResponse>(`/opportunities/${won.id}/close`, { body: { outcome: 'won' } });
    expect(winning.body).toMatchObject({ stage: 'won', lostReason: null });
  });

  it('isolamento: trattative dell\'altra azienda non compaiono e rispondono 404', async () => {
    const other = await createOpportunity({ clientId: clientB.id, title: 'Di B' }, h.sessionB);
    const list = await api<ListResponse<OpportunityResponse>>('/opportunities?limit=100');
    expect(list.body.items.map((o) => o.title)).not.toContain('Di B');
    expect(list.body.items.map((o) => o.title)).not.toContain('Elenco di B');
    for (const id of [other.id, missingId(), '123']) {
      expect((await api(`/opportunities/${id}`)).status).toBe(404);
      expect((await api(`/opportunities/${id}`, { method: 'PATCH', body: { title: 'X' } })).status).toBe(404);
      expect((await api(`/opportunities/${id}/close`, { body: { outcome: 'won' } })).status).toBe(404);
      expect((await api(`/opportunities/${id}/proposals`, { body: { amount: '1' } })).status).toBe(404);
    }
    expect((await api<OpportunityResponse>(`/opportunities/${other.id}`, { session: h.sessionB })).body.stage).toBe('open');
  });
});

describe('offerte a versioni', () => {
  it('ogni nuova offerta è una versione successiva; le precedenti non cambiano', async () => {
    const opportunity = await createOpportunity({ title: 'Con offerte' });
    const v1 = await newProposal(opportunity.id, { amount: '1000', validUntil: '2026-12-15', documentRef: 'drive://v1' });
    expect(v1).toMatchObject({ version: 1, status: 'draft', amount: '1000.00', currency: 'EUR', validUntil: '2026-12-15' });
    const v2 = await newProposal(opportunity.id, { amount: '900.00' });
    const v3 = await newProposal(opportunity.id, { amount: '950.5', currency: 'usd' });
    expect([v2.version, v3.version]).toEqual([2, 3]);
    expect(v3.currency).toBe('USD');

    const detail = (await api<OpportunityDetailResponse>(`/opportunities/${opportunity.id}`)).body;
    expect(detail.stage).toBe('proposal');
    expect(detail.proposals.map((p) => [p.version, p.amount, p.documentRef])).toEqual([
      [1, '1000.00', 'drive://v1'],
      [2, '900.00', null],
      [3, '950.50', null],
    ]);
    expect(detail.proposals[0]).toEqual(v1);
  });

  it('la valuta predefinita è quella della trattativa', async () => {
    const opportunity = await createOpportunity({ currency: 'CHF' });
    expect((await newProposal(opportunity.id, { amount: '10' })).currency).toBe('CHF');
  });

  it('offerta non valida ⇒ 400', async () => {
    const opportunity = await createOpportunity();
    expect((await api(`/opportunities/${opportunity.id}/proposals`, { body: { amount: 10 } })).status).toBe(400);
    expect((await api(`/opportunities/${opportunity.id}/proposals`, { body: { amount: '10,5' } })).status).toBe(400);
    expect((await api(`/opportunities/${opportunity.id}/proposals`, { body: { amount: '10', version: 7 } })).status).toBe(400);
  });

  it('stati riservati alle approvazioni ⇒ 422 con messaggio chiaro', async () => {
    const opportunity = await createOpportunity();
    const proposal = await newProposal(opportunity.id, { amount: '500' });
    for (const status of ['pending_approval', 'approved']) {
      const reply = await setStatus(opportunity.id, proposal.id, { status });
      expect(reply.status).toBe(422);
      expect(reply.body.code).toBe('PROPOSAL_STATUS_RESERVED');
      expect(reply.body.message).toMatch(/approvazion/);
    }
  });

  it('transizioni manuali: bozza → inviata → accettata; nessun ritorno', async () => {
    const opportunity = await createOpportunity();
    const proposal = await newProposal(opportunity.id, { amount: '500' });
    expect((await setStatus(opportunity.id, proposal.id, { status: 'accepted' })).status).toBe(409);
    const sent = await setStatus(opportunity.id, proposal.id, { status: 'sent', sentAt: '2026-11-12T15:00:00Z' });
    expect(sent.status).toBe(200);
    expect(sent.body).toMatchObject({ status: 'sent', sentAt: '2026-11-12T15:00:00.000Z' });
    const accepted = await setStatus(opportunity.id, proposal.id, { status: 'accepted' });
    expect(accepted.body).toMatchObject({ status: 'accepted', sentAt: '2026-11-12T15:00:00.000Z' });
    const back = await setStatus(opportunity.id, proposal.id, { status: 'sent' });
    expect(back.status).toBe(409);
    expect(back.body.code).toBe('STATE_CONFLICT');
  });

  it('inviata senza data: vale il momento della registrazione; rifiutata e scaduta', async () => {
    const opportunity = await createOpportunity();
    const one = await newProposal(opportunity.id, { amount: '1' });
    expect((await setStatus(opportunity.id, one.id, { status: 'sent' })).body.sentAt).toBe(NOW);
    expect((await setStatus(opportunity.id, one.id, { status: 'rejected' })).body.status).toBe('rejected');
    const two = await newProposal(opportunity.id, { amount: '2' });
    expect((await setStatus(opportunity.id, two.id, { status: 'expired' })).body.status).toBe('expired');
    expect((await setStatus(opportunity.id, two.id, { status: 'draft', sentAt: NOW })).status).toBe(400);
  });

  it('isolamento: offerte di altre trattative o dell\'altra azienda ⇒ 404', async () => {
    const mine = await createOpportunity();
    const proposal = await newProposal(mine.id, { amount: '5' });
    const another = await createOpportunity();
    expect((await setStatus(another.id, proposal.id, { status: 'sent' })).status).toBe(404);
    expect((await setStatus(mine.id, missingId(), { status: 'sent' })).status).toBe(404);
    const fromB = await api(`/opportunities/${mine.id}/proposals/${proposal.id}/status`, {
      method: 'PATCH',
      body: { status: 'sent' },
      session: h.sessionB,
    });
    expect(fromB.status).toBe(404);
    expect((await api(`/opportunities/${mine.id}/proposals`, { body: { amount: '1' }, session: h.sessionB })).status).toBe(404);
    const detail = (await api<OpportunityDetailResponse>(`/opportunities/${mine.id}`)).body;
    expect(detail.proposals.map((p) => p.status)).toEqual(['draft']);
  });
});
