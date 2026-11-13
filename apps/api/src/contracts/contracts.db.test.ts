import type {
  ClientResponse,
  ContractDetailResponse,
  ContractResponse,
  ErrorResponse,
  ListResponse,
  OpportunityResponse,
  ProposalResponse,
  SubscriptionResponse,
} from '@iconweave/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, missingId, NOW, startHarness } from '../testing/crm-harness.js';

// Contratti via HTTP, su PostgreSQL reale: stati, scadenza alla data di fine, isolamento.

let h: Harness;
let api: Api;
let client: ClientResponse;
let otherClient: ClientResponse;
let clientB: ClientResponse;

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
  client = (await api<ClientResponse>('/clients', { body: { kind: 'company', name: 'Cliente contratti' } })).body;
  otherClient = (await api<ClientResponse>('/clients', { body: { kind: 'company', name: 'Altro cliente' } })).body;
  clientB = (await api<ClientResponse>('/clients', { body: { kind: 'company', name: 'Cliente di B' }, session: h.sessionB }))
    .body;
});

afterAll(async () => {
  await h?.close();
});

let sequence = 0;
const nextCode = () => `CTR-${++sequence}`;

async function createContract(body: Record<string, unknown> = {}, session?: string): Promise<ContractResponse> {
  const reply = await api<ContractResponse>('/contracts', {
    body: { clientId: client.id, code: nextCode(), title: 'Contratto', kind: 'recurring', ...body },
    ...(session ? { session } : {}),
  });
  expect(reply.status, JSON.stringify(reply.body)).toBe(201);
  return reply.body;
}

const active = (body: Record<string, unknown> = {}) =>
  createContract({ status: 'active', signedOn: '2026-01-10', startsOn: '2026-01-10', endsOn: '2027-01-09', ...body });

const detail = async (id: string) => (await api<ContractDetailResponse>(`/contracts/${id}`)).body;
const setStatus = (id: string, body: Record<string, unknown>) =>
  api<ContractResponse & ErrorResponse>(`/contracts/${id}/status`, { body });
const patch = (id: string, body: Record<string, unknown>) =>
  api<ContractResponse & ErrorResponse>(`/contracts/${id}`, { method: 'PATCH', body });
const deadlines = async (id: string) => (await detail(id)).deadlines.map((d) => [d.dueOn, d.status]);

describe('contratti', () => {
  it('senza sessione ⇒ 401', async () => {
    const id = missingId();
    expect((await api('/contracts', { session: null })).status).toBe(401);
    expect((await api('/contracts', { session: null, body: { clientId: client.id } })).status).toBe(401);
    expect((await api(`/contracts/${id}`, { session: null })).status).toBe(401);
    expect((await api(`/contracts/${id}`, { session: null, method: 'PATCH', body: { title: 'X' } })).status).toBe(401);
    expect((await api(`/contracts/${id}/status`, { session: null, body: { status: 'active' } })).status).toBe(401);
  });

  it('bozza: nessuna scadenza, anche con la data di fine', async () => {
    const contract = await createContract({
      code: ' CTR-BOZZA ',
      title: ' Sviluppo gestionale ',
      kind: 'one_off',
      endsOn: '2027-03-31',
      totalAmount: '15000.5',
      documentRef: 'drive://contratti/bozza.pdf',
      documentChecksum: 'sha256:abc',
    });
    expect(contract).toMatchObject({
      clientId: client.id,
      proposalId: null,
      code: 'CTR-BOZZA',
      title: 'Sviluppo gestionale',
      kind: 'one_off',
      status: 'draft',
      signedOn: null,
      endsOn: '2027-03-31',
      autoRenew: false,
      renewalNoticeDays: null,
      totalAmount: '15000.50',
      currency: 'EUR',
      documentRef: 'drive://contratti/bozza.pdf',
      documentChecksum: 'sha256:abc',
      createdAt: NOW,
    });
    expect((await detail(contract.id)).deadlines).toEqual([]);
  });

  it('attivo con data di fine ⇒ una scadenza contract_renewal con il preavviso del contratto', async () => {
    const contract = await active({ renewalNoticeDays: 60, autoRenew: true });
    const { deadlines: generated } = await detail(contract.id);
    expect(generated).toHaveLength(1);
    expect(generated[0]).toMatchObject({
      kind: 'contract_renewal',
      dueOn: '2027-01-09',
      noticeDays: 60,
      noticeFrom: '2026-11-10',
      status: 'open',
      state: 'due_soon',
      title: `Scadenza contratto ${contract.code} · Contratto`,
      origin: { table: 'contracts', id: contract.id, found: true, counterparty: 'Cliente contratti' },
    });
    const withoutNotice = await active({ endsOn: '2027-06-30' });
    expect((await detail(withoutNotice.id)).deadlines[0]?.noticeDays).toBe(30);
    const withoutEnd = await active({ endsOn: null });
    expect((await detail(withoutEnd.id)).deadlines).toEqual([]);
  });

  it('dati non validi ⇒ 400; incoerenti ⇒ 422', async () => {
    const invalid: Array<Record<string, unknown>> = [
      { totalAmount: 100 },
      { endsOn: '31/12/2026' },
      { kind: 'altro' },
      { status: 'terminated' },
      { renewalNoticeDays: -5 },
      { code: '' },
      { autoRenew: 'si' },
    ];
    for (const body of invalid) {
      const reply = await api('/contracts', {
        body: { clientId: client.id, code: nextCode(), title: 'X', kind: 'one_off', ...body },
      });
      expect(reply.status, JSON.stringify(body)).toBe(400);
    }
    const unsigned = await api<ErrorResponse>('/contracts', {
      body: { clientId: client.id, code: nextCode(), title: 'X', kind: 'one_off', status: 'active' },
    });
    expect(unsigned.status).toBe(422);
    expect(unsigned.body.field).toBe('signedOn');
    const backwards = await api<ErrorResponse>('/contracts', {
      body: { clientId: client.id, code: nextCode(), title: 'X', kind: 'one_off', startsOn: '2026-05-01', endsOn: '2026-04-30' },
    });
    expect(backwards.status).toBe(422);
    expect(backwards.body.field).toBe('endsOn');
  });

  it('codice già presente nell\'azienda ⇒ 409 con il campo; in un\'altra azienda è ammesso', async () => {
    await createContract({ code: 'CTR-DOPPIO' });
    const reply = await api<ErrorResponse>('/contracts', {
      body: { clientId: client.id, code: 'CTR-DOPPIO', title: 'Copia', kind: 'one_off' },
    });
    expect(reply.status).toBe(409);
    expect(reply.body).toMatchObject({ code: 'DUPLICATE', field: 'code' });
    expect(reply.body.message).toMatch(/codice/);
    await createContract({ code: 'CTR-DOPPIO', clientId: clientB.id }, h.sessionB);
    const other = await createContract();
    expect((await patch(other.id, { code: 'CTR-DOPPIO' })).status).toBe(409);
  });

  it('riferimenti di un\'altra azienda, inesistenti o incoerenti ⇒ 422', async () => {
    const opportunityB = (
      await api<OpportunityResponse>('/opportunities', { body: { clientId: clientB.id, title: 'T' }, session: h.sessionB })
    ).body;
    const proposalB = (
      await api<ProposalResponse>(`/opportunities/${opportunityB.id}/proposals`, { body: { amount: '1' }, session: h.sessionB })
    ).body;
    const opportunity = (await api<OpportunityResponse>('/opportunities', { body: { clientId: otherClient.id, title: 'T' } }))
      .body;
    const otherProposal = (await api<ProposalResponse>(`/opportunities/${opportunity.id}/proposals`, { body: { amount: '1' } }))
      .body;
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ clientId: clientB.id }, 'clientId'],
      [{ clientId: missingId() }, 'clientId'],
      [{ proposalId: proposalB.id }, 'proposalId'],
      [{ proposalId: missingId() }, 'proposalId'],
      [{ proposalId: otherProposal.id }, 'proposalId'],
    ];
    for (const [body, field] of cases) {
      const reply = await api<ErrorResponse>('/contracts', {
        body: { clientId: client.id, code: nextCode(), title: 'X', kind: 'one_off', ...body },
      });
      expect(reply.status, JSON.stringify(body)).toBe(422);
      expect(reply.body).toMatchObject({ code: 'REFERENCE_INVALID', field });
    }
    const linked = await createContract({ clientId: otherClient.id, proposalId: otherProposal.id });
    expect(linked.proposalId).toBe(otherProposal.id);
  });

  it('transizioni: bozza → attivo → sospeso → attivo → cessato; finali senza ritorno', async () => {
    const contract = await createContract({ endsOn: '2027-05-31' });
    expect((await setStatus(contract.id, { status: 'suspended' })).status).toBe(409);
    const unsigned = await setStatus(contract.id, { status: 'active' });
    expect(unsigned.status).toBe(422);
    expect(unsigned.body.field).toBe('signedOn');

    const signed = await setStatus(contract.id, { status: 'active', signedOn: '2026-11-12' });
    expect(signed.status).toBe(200);
    expect(signed.body).toMatchObject({ status: 'active', signedOn: '2026-11-12' });
    expect(await deadlines(contract.id)).toEqual([['2027-05-31', 'open']]);

    expect((await setStatus(contract.id, { status: 'suspended' })).body.status).toBe('suspended');
    expect(await deadlines(contract.id)).toEqual([['2027-05-31', 'open']]);
    expect((await setStatus(contract.id, { status: 'active' })).body.status).toBe('active');
    expect(await deadlines(contract.id)).toEqual([['2027-05-31', 'open']]);

    expect((await setStatus(contract.id, { status: 'terminated' })).body.status).toBe('terminated');
    expect(await deadlines(contract.id)).toEqual([['2027-05-31', 'cancelled']]);
    const back = await setStatus(contract.id, { status: 'active' });
    expect(back.status).toBe(409);
    expect(back.body.code).toBe('STATE_CONFLICT');
    expect((await patch(contract.id, { title: 'X' })).status).toBe(409);
    expect((await setStatus(contract.id, { status: 'draft', signedOn: '2026-01-01' })).status).toBe(400);
  });

  it('scaduto richiede la data di fine e annulla le scadenze aperte; bozza mai firmata ⇒ cessato', async () => {
    const noEnd = await active({ endsOn: null });
    const refused = await setStatus(noEnd.id, { status: 'expired' });
    expect(refused.status).toBe(422);
    expect(refused.body.field).toBe('endsOn');

    const contract = await active({ endsOn: '2026-11-01' });
    expect((await detail(contract.id)).deadlines[0]?.state).toBe('overdue');
    expect((await setStatus(contract.id, { status: 'expired' })).body.status).toBe('expired');
    expect(await deadlines(contract.id)).toEqual([['2026-11-01', 'cancelled']]);

    const draft = await createContract();
    expect((await setStatus(draft.id, { status: 'terminated' })).body.status).toBe('terminated');
  });

  it('spostare la data di fine sposta la scadenza, senza doppioni anche ripetendo e tornando indietro', async () => {
    const contract = await active({ endsOn: '2027-01-31' });
    expect(await deadlines(contract.id)).toEqual([['2027-01-31', 'open']]);

    expect((await patch(contract.id, { endsOn: '2027-03-31' })).status).toBe(200);
    expect(await deadlines(contract.id)).toEqual([
      ['2027-01-31', 'cancelled'],
      ['2027-03-31', 'open'],
    ]);
    // la stessa scrittura ripetuta non crea nulla
    await patch(contract.id, { endsOn: '2027-03-31' });
    await patch(contract.id, { endsOn: '2027-03-31' });
    expect(await deadlines(contract.id)).toHaveLength(2);

    // ritorno alla data iniziale: nuova scadenza aperta, le annullate restano come storico
    await patch(contract.id, { endsOn: '2027-01-31' });
    const back = (await detail(contract.id)).deadlines;
    expect(back.filter((d) => d.status === 'open').map((d) => d.dueOn)).toEqual(['2027-01-31']);
    expect(back.filter((d) => d.status === 'cancelled').map((d) => d.dueOn)).toEqual(['2027-01-31', '2027-03-31']);

    // preavviso e titolo seguono il contratto; senza data di fine la scadenza si annulla
    await patch(contract.id, { renewalNoticeDays: 15, title: 'Rinominato' });
    const open = (await detail(contract.id)).deadlines.find((d) => d.status === 'open');
    expect(open).toMatchObject({ noticeDays: 15, title: `Scadenza contratto ${contract.code} · Rinominato` });
    await patch(contract.id, { endsOn: null });
    expect((await detail(contract.id)).deadlines.filter((d) => d.status === 'open')).toEqual([]);

    const backwards = await patch(contract.id, { endsOn: '2025-12-31' });
    expect(backwards.status).toBe(422);
    expect(backwards.body.field).toBe('endsOn');
    expect((await patch(contract.id, { clientId: otherClient.id })).status).toBe(400);
    expect((await patch(contract.id, { status: 'terminated' })).status).toBe(400);
  });

  it('il dettaglio mostra gli abbonamenti venduti collegati', async () => {
    const contract = await active();
    const subscription = await api<SubscriptionResponse>('/subscriptions', {
      body: {
        direction: 'sold',
        clientId: client.id,
        contractId: contract.id,
        serviceName: 'Hosting',
        period: 'monthly',
        amount: '30',
        startsOn: '2026-11-01',
      },
    });
    expect(subscription.status, JSON.stringify(subscription.body)).toBe(201);
    const shown = await detail(contract.id);
    expect(shown.subscriptions.map((s) => s.id)).toEqual([subscription.body.id]);
    expect(shown.deadlines.map((d) => d.kind)).toEqual(['contract_renewal']);
  });

  it('elenco con ricerca, filtri, paginazione e totale', async () => {
    await createContract({ code: 'ELENCO-1', title: 'Elenco primo' });
    await active({ code: 'ELENCO-2', title: 'Elenco secondo' });
    await createContract({ code: 'ELENCO-3', title: 'Terzo', clientId: otherClient.id });
    await createContract({ code: 'ELENCO-4', title: 'Elenco di B', clientId: clientB.id }, h.sessionB);
    const all = await api<ListResponse<ContractResponse>>('/contracts?q=elenco');
    expect(all.body.total).toBe(3);
    const page = await api<ListResponse<ContractResponse>>('/contracts?q=elenco&limit=2&offset=2');
    expect(page.body).toMatchObject({ total: 3, limit: 2, offset: 2 });
    expect(page.body.items).toHaveLength(1);
    expect((await api<ListResponse<ContractResponse>>('/contracts?q=elenco&status=active')).body.total).toBe(1);
    expect((await api<ListResponse<ContractResponse>>(`/contracts?q=elenco&clientId=${otherClient.id}`)).body.total).toBe(1);
    expect((await api('/contracts?status=firmato')).status).toBe(400);
  });

  it('isolamento: contratti dell\'altra azienda non compaiono e rispondono 404', async () => {
    const other = await createContract({ code: 'DI-B', clientId: clientB.id }, h.sessionB);
    const list = await api<ListResponse<ContractResponse>>('/contracts?limit=100');
    expect(list.body.items.map((c) => c.code)).not.toContain('DI-B');
    for (const id of [other.id, missingId(), '123']) {
      expect((await api(`/contracts/${id}`)).status).toBe(404);
      expect((await patch(id, { title: 'X' })).status).toBe(404);
      expect((await setStatus(id, { status: 'terminated' })).status).toBe(404);
    }
    expect((await api<ContractResponse>(`/contracts/${other.id}`, { session: h.sessionB })).body.status).toBe('draft');
  });
});
