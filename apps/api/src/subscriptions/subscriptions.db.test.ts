import type {
  ClientResponse,
  ContractResponse,
  ErrorResponse,
  ListResponse,
  SubscriptionDetailResponse,
  SubscriptionResponse,
  SupplierResponse,
} from '@iconweave/contracts';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, missingId, NOW, startHarness } from '../testing/crm-harness.js';

// Abbonamenti venduti e acquistati via HTTP, su PostgreSQL reale: rinnovi, sospensione, disdetta, scadenze.

let h: Harness;
let api: Api;
let client: ClientResponse;
let otherClient: ClientResponse;
let clientB: ClientResponse;
let supplier: SupplierResponse;
let supplierB: SupplierResponse;
let contract: ContractResponse;
let otherClientContract: ContractResponse;
let contractB: ContractResponse;

let sequence = 0;
async function newContract(clientId: string, body: Record<string, unknown> = {}, session?: string) {
  const reply = await api<ContractResponse>('/contracts', {
    body: { clientId, code: `ABB-${++sequence}`, title: 'Contratto', kind: 'recurring', ...body },
    ...(session ? { session } : {}),
  });
  expect(reply.status, JSON.stringify(reply.body)).toBe(201);
  return reply.body;
}

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
  client = (await api<ClientResponse>('/clients', { body: { kind: 'company', name: 'Cliente abbonamenti' } })).body;
  otherClient = (await api<ClientResponse>('/clients', { body: { kind: 'company', name: 'Altro cliente' } })).body;
  clientB = (await api<ClientResponse>('/clients', { body: { kind: 'company', name: 'Cliente di B' }, session: h.sessionB }))
    .body;
  supplier = (await api<SupplierResponse>('/suppliers', { body: { kind: 'supplier', name: 'Fornitore software' } })).body;
  supplierB = (
    await api<SupplierResponse>('/suppliers', { body: { kind: 'supplier', name: 'Fornitore di B' }, session: h.sessionB })
  ).body;
  contract = await newContract(client.id, { status: 'active', signedOn: '2026-01-01' });
  otherClientContract = await newContract(otherClient.id);
  contractB = await newContract(clientB.id, {}, h.sessionB);
});

afterEach(async () => {
  await h.resetNow();
});

afterAll(async () => {
  await h?.close();
});

const sold = (body: Record<string, unknown> = {}) => ({
  direction: 'sold',
  clientId: client.id,
  contractId: contract.id,
  serviceName: 'Manutenzione sito',
  period: 'monthly',
  amount: '50',
  startsOn: '2026-11-01',
  ...body,
});

const purchased = (body: Record<string, unknown> = {}) => ({
  direction: 'purchased',
  supplierId: supplier.id,
  serviceName: 'Fatture in Cloud',
  period: 'yearly',
  amount: '250',
  startsOn: '2026-03-01',
  ...body,
});

async function create(body: Record<string, unknown>, session?: string): Promise<SubscriptionResponse> {
  const reply = await api<SubscriptionResponse>('/subscriptions', { body, ...(session ? { session } : {}) });
  expect(reply.status, JSON.stringify(reply.body)).toBe(201);
  return reply.body;
}

const detail = async (id: string) => (await api<SubscriptionDetailResponse>(`/subscriptions/${id}`)).body;
const deadlines = async (id: string) => (await detail(id)).deadlines.map((d) => [d.dueOn, d.status]);
const action = (id: string, name: string, body?: Record<string, unknown>) =>
  api<SubscriptionResponse & ErrorResponse>(`/subscriptions/${id}/${name}`, body ? { body } : { method: 'POST' });
const patch = (id: string, body: Record<string, unknown>) =>
  api<SubscriptionResponse & ErrorResponse>(`/subscriptions/${id}`, { method: 'PATCH', body });

describe('creazione', () => {
  it('senza sessione ⇒ 401', async () => {
    const id = missingId();
    expect((await api('/subscriptions', { session: null })).status).toBe(401);
    expect((await api('/subscriptions', { session: null, body: sold() })).status).toBe(401);
    expect((await api(`/subscriptions/${id}`, { session: null })).status).toBe(401);
    expect((await api(`/subscriptions/${id}`, { session: null, method: 'PATCH', body: { amount: '1' } })).status).toBe(401);
    for (const name of ['renew', 'suspend', 'resume', 'cancel']) {
      expect((await api(`/subscriptions/${id}/${name}`, { session: null, body: { evidence: 'X' } })).status).toBe(401);
    }
  });

  it('venduto: cliente e contratto; prossimo rinnovo predefinito un periodo dopo; scadenza di rinnovo', async () => {
    const subscription = await create(sold({ serviceName: ' Hosting gestito ', amount: '49.9' }));
    expect(subscription).toMatchObject({
      direction: 'sold',
      clientId: client.id,
      supplierId: null,
      contractId: contract.id,
      serviceName: 'Hosting gestito',
      period: 'monthly',
      amount: '49.90',
      currency: 'EUR',
      startsOn: '2026-11-01',
      nextRenewalOn: '2026-12-01',
      autoRenew: true,
      renewalNoticeDays: null,
      status: 'active',
      cancelledOn: null,
      createdAt: NOW,
    });
    const shown = await detail(subscription.id);
    expect(shown.deadlines).toHaveLength(1);
    expect(shown.deadlines[0]).toMatchObject({
      kind: 'subscription_renewal',
      dueOn: '2026-12-01',
      noticeDays: 30,
      state: 'due_soon',
      title: 'Rinnovo abbonamento venduto · Hosting gestito',
      origin: { table: 'subscriptions', id: subscription.id, found: true, counterparty: 'Cliente abbonamenti', amount: '49.90' },
    });
  });

  it('acquistato: fornitore, contratto facoltativo, preavviso proprio', async () => {
    const subscription = await create(purchased({ nextRenewalOn: '2027-03-01', renewalNoticeDays: 60, autoRenew: false }));
    expect(subscription).toMatchObject({
      direction: 'purchased',
      clientId: null,
      supplierId: supplier.id,
      contractId: null,
      nextRenewalOn: '2027-03-01',
      autoRenew: false,
      renewalNoticeDays: 60,
    });
    expect((await detail(subscription.id)).deadlines[0]).toMatchObject({
      dueOn: '2027-03-01',
      noticeDays: 60,
      title: 'Rinnovo abbonamento acquistato · Fatture in Cloud',
      origin: { counterparty: 'Fornitore software' },
    });
    const linked = await create(purchased({ contractId: contract.id }));
    expect(linked.contractId).toBe(contract.id);
  });

  it('dati non validi ⇒ 400', async () => {
    const cases: Array<Record<string, unknown>> = [
      sold({ contractId: undefined }),
      sold({ clientId: undefined }),
      sold({ supplierId: supplier.id }),
      purchased({ supplierId: undefined }),
      purchased({ clientId: client.id }),
      sold({ direction: 'altro' }),
      sold({ period: 'weekly' }),
      sold({ amount: 50 }),
      sold({ startsOn: '01/11/2026' }),
      sold({ status: 'cancelled' }),
    ];
    for (const body of cases) expect((await api('/subscriptions', { body })).status, JSON.stringify(body)).toBe(400);
  });

  it('riferimenti dell\'altra azienda, inesistenti o incoerenti ⇒ 422', async () => {
    const terminated = await newContract(client.id);
    await api(`/contracts/${terminated.id}/status`, { body: { status: 'terminated' } });
    const inactive = (await api<SupplierResponse>('/suppliers', { body: { kind: 'supplier', name: 'Spento', status: 'inactive' } }))
      .body;
    const cases: Array<[Record<string, unknown>, string]> = [
      [sold({ clientId: clientB.id }), 'clientId'],
      [sold({ contractId: contractB.id }), 'contractId'],
      [sold({ contractId: missingId() }), 'contractId'],
      [sold({ contractId: otherClientContract.id }), 'contractId'],
      [sold({ contractId: terminated.id }), 'contractId'],
      [purchased({ supplierId: supplierB.id }), 'supplierId'],
      [purchased({ supplierId: missingId() }), 'supplierId'],
      [purchased({ supplierId: inactive.id }), 'supplierId'],
      [purchased({ contractId: contractB.id }), 'contractId'],
    ];
    for (const [body, field] of cases) {
      const reply = await api<ErrorResponse>('/subscriptions', { body });
      expect(reply.status, JSON.stringify(body)).toBe(422);
      expect(reply.body).toMatchObject({ code: 'REFERENCE_INVALID', field });
    }
    const early = await api<ErrorResponse>('/subscriptions', { body: sold({ nextRenewalOn: '2026-11-01' }) });
    expect(early.status).toBe(422);
    expect(early.body.field).toBe('nextRenewalOn');
  });
});

describe('rinnovi', () => {
  it('mensile dal 31 gennaio: fine febbraio, poi 31 marzo; chiude la scadenza corrente con l\'evidenza', async () => {
    const subscription = await create(sold({ startsOn: '2026-01-31' }));
    expect(subscription.nextRenewalOn).toBe('2026-02-28');
    expect((await action(subscription.id, 'renew', {})).status).toBe(400);
    expect((await action(subscription.id, 'renew', { evidence: ' ' })).status).toBe(400);

    await h.setNow('2026-11-14T10:00:00Z');
    const renewed = await action(subscription.id, 'renew', { evidence: 'Canone febbraio incassato', renewalOn: '2026-02-28' });
    expect(renewed.status).toBe(200);
    expect(renewed.body.nextRenewalOn).toBe('2026-03-31');
    const shown = await detail(subscription.id);
    expect(shown.deadlines.map((d) => [d.dueOn, d.status])).toEqual([
      ['2026-02-28', 'closed'],
      ['2026-03-31', 'open'],
    ]);
    expect(shown.deadlines[0]).toMatchObject({
      closureEvidence: 'Canone febbraio incassato',
      closedBy: h.userA,
      closedAt: '2026-11-14T10:00:00.000Z',
    });

    // doppio invio dello stesso rinnovo: rifiutato, nessun effetto
    const twice = await action(subscription.id, 'renew', { evidence: 'Di nuovo', renewalOn: '2026-02-28' });
    expect(twice.status).toBe(409);
    expect(twice.body.code).toBe('STATE_CONFLICT');
    expect(await deadlines(subscription.id)).toHaveLength(2);

    expect((await action(subscription.id, 'renew', { evidence: 'Marzo' })).body.nextRenewalOn).toBe('2026-04-30');
    expect((await action(subscription.id, 'renew', { evidence: 'Aprile' })).body.nextRenewalOn).toBe('2026-05-31');
  });

  it('annuale dal 29 febbraio: 28 febbraio, poi 29 nel bisestile', async () => {
    const subscription = await create(purchased({ startsOn: '2024-02-29' }));
    expect(subscription.nextRenewalOn).toBe('2025-02-28');
    const dates: string[] = [];
    for (let i = 0; i < 3; i++) {
      dates.push((await action(subscription.id, 'renew', { evidence: `Rinnovo ${i + 1}` })).body.nextRenewalOn);
    }
    expect(dates).toEqual(['2026-02-28', '2027-02-28', '2028-02-29']);
    expect(await deadlines(subscription.id)).toEqual([
      ['2025-02-28', 'closed'],
      ['2026-02-28', 'closed'],
      ['2027-02-28', 'closed'],
      ['2028-02-29', 'open'],
    ]);
  });

  it('trimestrale e semestrale', async () => {
    const quarterly = await create(sold({ period: 'quarterly', startsOn: '2026-11-30' }));
    expect(quarterly.nextRenewalOn).toBe('2027-02-28');
    expect((await action(quarterly.id, 'renew', { evidence: 'Ok' })).body.nextRenewalOn).toBe('2027-05-30');
    const semiannual = await create(sold({ period: 'semiannual', startsOn: '2026-08-31' }));
    expect(semiannual.nextRenewalOn).toBe('2027-02-28');
    expect((await action(semiannual.id, 'renew', { evidence: 'Ok' })).body.nextRenewalOn).toBe('2027-08-31');
  });
});

describe('sospensione, ripresa, disdetta', () => {
  it('sospeso: la scadenza resta; non si rinnova; si riprende', async () => {
    const subscription = await create(sold());
    const suspended = await action(subscription.id, 'suspend');
    expect(suspended.status).toBe(200);
    expect(suspended.body.status).toBe('suspended');
    expect(await deadlines(subscription.id)).toEqual([['2026-12-01', 'open']]);
    expect((await action(subscription.id, 'suspend')).status).toBe(409);
    expect((await action(subscription.id, 'renew', { evidence: 'X' })).status).toBe(409);
    const resumed = await action(subscription.id, 'resume');
    expect(resumed.body.status).toBe('active');
    expect((await action(subscription.id, 'resume')).status).toBe(409);
    expect(await deadlines(subscription.id)).toEqual([['2026-12-01', 'open']]);
  });

  it('disdetta: registra la data (predefinita oggi) e annulla le scadenze aperte; poi è finale', async () => {
    const subscription = await create(sold());
    const cancelled = await action(subscription.id, 'cancel');
    expect(cancelled.status).toBe(200);
    expect(cancelled.body).toMatchObject({ status: 'cancelled', cancelledOn: '2026-11-13' });
    expect(await deadlines(subscription.id)).toEqual([['2026-12-01', 'cancelled']]);
    for (const name of ['suspend', 'resume', 'cancel']) expect((await action(subscription.id, name)).status).toBe(409);
    expect((await action(subscription.id, 'renew', { evidence: 'X' })).status).toBe(409);
    expect((await patch(subscription.id, { amount: '1' })).status).toBe(409);

    const suspended = await create(purchased());
    await action(suspended.id, 'suspend');
    const withDate = await action(suspended.id, 'cancel', { cancelledOn: '2026-12-31' });
    expect(withDate.body).toMatchObject({ status: 'cancelled', cancelledOn: '2026-12-31' });
    expect((await detail(suspended.id)).deadlines.map((d) => d.status)).toEqual(['cancelled']);
    expect((await action(suspended.id, 'cancel', { cancelledOn: '31/12/2026' })).status).toBe(400);
  });
});

describe('modifica', () => {
  it('spostare il prossimo rinnovo sposta la scadenza; ripetere non crea doppioni', async () => {
    const subscription = await create(purchased());
    expect(await deadlines(subscription.id)).toEqual([['2027-03-01', 'open']]);
    const moved = await patch(subscription.id, { nextRenewalOn: '2027-04-01', renewalNoticeDays: 45, amount: '300' });
    expect(moved.status).toBe(200);
    expect(moved.body).toMatchObject({ nextRenewalOn: '2027-04-01', renewalNoticeDays: 45, amount: '300.00' });
    await patch(subscription.id, { nextRenewalOn: '2027-04-01' });
    const shown = (await detail(subscription.id)).deadlines;
    expect(shown.map((d) => [d.dueOn, d.status, d.noticeDays])).toEqual([
      ['2027-03-01', 'cancelled', 30],
      ['2027-04-01', 'open', 45],
    ]);
  });

  it('contratto: obbligatorio per i venduti, facoltativo per gli acquistati; coerente con il cliente', async () => {
    const soldOne = await create(sold());
    const removed = await patch(soldOne.id, { contractId: null });
    expect(removed.status).toBe(422);
    expect(removed.body.field).toBe('contractId');
    expect((await patch(soldOne.id, { contractId: otherClientContract.id })).status).toBe(422);
    const another = await newContract(client.id);
    expect((await patch(soldOne.id, { contractId: another.id })).body.contractId).toBe(another.id);

    const bought = await create(purchased({ contractId: contract.id }));
    expect((await patch(bought.id, { contractId: null })).body.contractId).toBeNull();
    expect((await patch(bought.id, { contractId: contractB.id })).status).toBe(422);
    expect((await patch(bought.id, { direction: 'sold' })).status).toBe(400);
    expect((await patch(bought.id, { supplierId: supplierB.id })).status).toBe(400);
    const early = await patch(bought.id, { startsOn: '2027-06-01' });
    expect(early.status).toBe(422);
    expect(early.body.field).toBe('nextRenewalOn');
  });
});

describe('elenco e isolamento', () => {
  it('filtri per verso, stato, cliente, fornitore, contratto', async () => {
    const listContract = await newContract(otherClient.id, { status: 'active', signedOn: '2026-01-01' });
    const one = await create(sold({ clientId: otherClient.id, contractId: listContract.id, serviceName: 'Filtro venduto' }));
    const two = await create(purchased({ serviceName: 'Filtro acquistato' }));
    await action(two.id, 'suspend');
    await create(
      { direction: 'purchased', supplierId: supplierB.id, serviceName: 'Filtro di B', period: 'yearly', amount: '1', startsOn: '2026-01-01' },
      h.sessionB,
    );
    const ids = async (query: string) =>
      (await api<ListResponse<SubscriptionResponse>>(`/subscriptions?q=filtro&${query}`)).body.items.map((s) => s.id);
    expect((await ids('')).sort()).toEqual([one.id, two.id].sort());
    expect(await ids('direction=sold')).toEqual([one.id]);
    expect(await ids('direction=purchased')).toEqual([two.id]);
    expect(await ids('status=suspended')).toEqual([two.id]);
    expect(await ids(`clientId=${otherClient.id}`)).toEqual([one.id]);
    expect(await ids(`supplierId=${supplier.id}`)).toEqual([two.id]);
    expect(await ids(`contractId=${listContract.id}`)).toEqual([one.id]);
    const page = await api<ListResponse<SubscriptionResponse>>('/subscriptions?q=filtro&limit=1&offset=1');
    expect(page.body).toMatchObject({ total: 2, limit: 1, offset: 1 });
    expect((await api('/subscriptions?direction=both')).status).toBe(400);
  });

  it('abbonamenti dell\'altra azienda non compaiono e rispondono 404', async () => {
    const other = await create(
      { direction: 'purchased', supplierId: supplierB.id, serviceName: 'Di B', period: 'yearly', amount: '1', startsOn: '2026-01-01' },
      h.sessionB,
    );
    const list = await api<ListResponse<SubscriptionResponse>>('/subscriptions?limit=100');
    expect(list.body.items.map((s) => s.serviceName)).not.toContain('Di B');
    for (const id of [other.id, missingId(), '123']) {
      expect((await api(`/subscriptions/${id}`)).status).toBe(404);
      expect((await patch(id, { amount: '1' })).status).toBe(404);
      expect((await action(id, 'renew', { evidence: 'X' })).status).toBe(404);
      for (const name of ['suspend', 'resume', 'cancel']) expect((await action(id, name)).status).toBe(404);
    }
    expect((await api<SubscriptionResponse>(`/subscriptions/${other.id}`, { session: h.sessionB })).body.status).toBe('active');
  });
});
