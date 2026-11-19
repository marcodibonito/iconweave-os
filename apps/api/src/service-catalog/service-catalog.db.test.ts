import type {
  ClientResponse,
  ErrorResponse,
  ListResponse,
  OpportunityDetailResponse,
  OpportunityResponse,
  ProposalResponse,
  ServiceCatalogItemResponse,
} from '@iconweave/contracts';
import { sql } from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, missingId, NOW, startHarness } from '../testing/crm-harness.js';

// Listino dei servizi e righe delle offerte via HTTP, su PostgreSQL reale: voci scritte dal proprietario, nessuna
// cancellazione, voce usata bloccata (409 con il campo), righe dal listino copiate come istantanea, importi calcolati
// dall'API (half-up) e ricontrollati dal database, versione non bozza immutabile.

let h: Harness;
let api: Api;
let client: ClientResponse;

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
  client = (await api<ClientResponse>('/clients', { body: { kind: 'company', name: 'Cliente del listino' } })).body;
});

afterAll(async () => {
  await h?.close();
});

let counter = 0;
async function newItem(body: Record<string, unknown> = {}, session?: string): Promise<ServiceCatalogItemResponse> {
  counter += 1;
  const reply = await api<ServiceCatalogItemResponse>('/service-catalog', {
    body: { code: `VOCE-${counter}`, description: `Servizio ${counter}`, unitAmount: '100', unit: 'forfait', ...body },
    ...(session ? { session } : {}),
  });
  expect(reply.status, JSON.stringify(reply.body)).toBe(201);
  return reply.body;
}

async function newOpportunity(body: Record<string, unknown> = {}): Promise<OpportunityResponse> {
  const reply = await api<OpportunityResponse>('/opportunities', { body: { clientId: client.id, title: 'Trattativa', ...body } });
  expect(reply.status, JSON.stringify(reply.body)).toBe(201);
  return reply.body;
}

const addProposal = (opportunityId: string, body: Record<string, unknown>) =>
  api<ProposalResponse & ErrorResponse>(`/opportunities/${opportunityId}/proposals`, { body });

const patchItem = (id: string, body: Record<string, unknown>, session?: string) =>
  api<ServiceCatalogItemResponse & ErrorResponse>(`/service-catalog/${id}`, { method: 'PATCH', body, ...(session ? { session } : {}) });

describe('listino dei servizi', () => {
  it('senza sessione ⇒ 401', async () => {
    expect((await api('/service-catalog', { session: null })).status).toBe(401);
    expect((await api('/service-catalog', { session: null, body: { code: 'X' } })).status).toBe(401);
  });

  it('crea una voce: codice in maiuscolo, importo a due decimali, euro predefinito', async () => {
    const item = await newItem({ code: ' web-ecom ', description: 'Sito di commercio elettronico', unitAmount: '4500.5', notes: 'Chiavi in mano' });
    expect(item).toMatchObject({
      code: 'WEB-ECOM',
      description: 'Sito di commercio elettronico',
      unitAmount: '4500.50',
      currency: 'EUR',
      unit: 'forfait',
      active: true,
      notes: 'Chiavi in mano',
      usedInProposalItems: 0,
      createdAt: NOW,
    });
    expect((await api(`/service-catalog/${item.id}`)).body).toEqual(item);
  });

  it('dati non validi ⇒ 400; codice doppio ⇒ 409 su code', async () => {
    const bad = await api<ErrorResponse>('/service-catalog', { body: { code: 'NO SPAZI', description: 'X', unitAmount: '1', unit: 'forfait' } });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('REQUEST_INVALID');
    const unit = await api<ErrorResponse>('/service-catalog', { body: { code: 'U', description: 'X', unitAmount: '1', unit: 'settimana' } });
    expect(unit.status).toBe(400);
    const negative = await api<ErrorResponse>('/service-catalog', { body: { code: 'N', description: 'X', unitAmount: '-1', unit: 'ora' } });
    expect(negative.status).toBe(400);
    const first = await newItem();
    const twin = await api<ErrorResponse>('/service-catalog', {
      body: { code: first.code.toLowerCase(), description: 'Doppione', unitAmount: '1', unit: 'ora' },
    });
    expect(twin).toMatchObject({ status: 409, body: { code: 'DUPLICATE', field: 'code' } });
    const renamed = await patchItem((await newItem()).id, { code: first.code });
    expect(renamed).toMatchObject({ status: 409, body: { field: 'code' } });
  });

  it('elenco con ricerca, filtro attive, valuta, pagine e totale; nessun DELETE', async () => {
    const off = await newItem({ code: 'CERCA-SPENTA', description: 'Voce da cercare spenta' });
    await newItem({ code: 'CERCA-ACCESA', description: 'Voce da cercare accesa' });
    await newItem({ code: 'CERCA-CHF', description: 'Voce da cercare in franchi', currency: 'CHF' });
    expect((await patchItem(off.id, { active: false })).body.active).toBe(false);
    const all = await api<ListResponse<ServiceCatalogItemResponse>>('/service-catalog?q=da%20cercare');
    expect(all.body.items.map((item) => item.code)).toEqual(['CERCA-ACCESA', 'CERCA-CHF', 'CERCA-SPENTA']);
    const active = await api<ListResponse<ServiceCatalogItemResponse>>('/service-catalog?q=cerca&active=true&currency=EUR');
    expect(active.body.items.map((item) => item.code)).toEqual(['CERCA-ACCESA']);
    const inactive = await api<ListResponse<ServiceCatalogItemResponse>>('/service-catalog?q=cerca&active=false');
    expect(inactive.body.items.map((item) => item.code)).toEqual(['CERCA-SPENTA']);
    const page = await api<ListResponse<ServiceCatalogItemResponse>>('/service-catalog?q=cerca&limit=1&offset=1');
    expect(page.body).toMatchObject({ total: 3, limit: 1, offset: 1 });
    expect((await api(`/service-catalog?active=forse`)).status).toBe(400);
    expect((await api(`/service-catalog/${off.id}`, { method: 'DELETE' })).status).toBe(404);
  });

  it('isolamento: le voci dell’altra azienda non compaiono e rispondono 404', async () => {
    const other = await newItem({ code: 'SOLO-B' }, h.sessionB);
    expect((await api(`/service-catalog/${other.id}`)).status).toBe(404);
    expect((await patchItem(other.id, { description: 'Presa' })).status).toBe(404);
    expect((await api('/service-catalog/non-un-id')).status).toBe(404);
    expect((await api(`/service-catalog/${missingId()}`)).status).toBe(404);
    const list = await api<ListResponse<ServiceCatalogItemResponse>>('/service-catalog?q=SOLO-B');
    expect(list.body.total).toBe(0);
    // e non entra nelle righe delle offerte di A
    const opportunity = await newOpportunity();
    const reply = await addProposal(opportunity.id, { items: [{ catalogItemId: other.id, quantity: '1' }] });
    expect(reply).toMatchObject({ status: 422, body: { field: 'items.0.catalogItemId' } });
  });
});

describe('righe delle offerte', () => {
  it('dal listino (istantanea) e scritte a mano: importi half-up e totale calcolati dall’API', async () => {
    const hours = await newItem({ code: 'ORE-SVIL', description: 'Ore di sviluppo', unitAmount: '45.55', unit: 'ora' });
    const opportunity = await newOpportunity();
    const reply = await addProposal(opportunity.id, {
      subject: 'Offerta per il gestionale',
      body: 'Buongiorno,\n<script>alert(1)</script> resta testo.\n\nIl team commerciale',
      items: [
        { catalogItemId: hours.id, quantity: '1.5' },
        { description: 'Licenza annuale', quantity: '2', unit: 'anno', unitAmount: '120', code: 'lic-anno' },
      ],
    });
    expect(reply.status, JSON.stringify(reply.body)).toBe(201);
    expect(reply.body).toMatchObject({
      version: 1,
      status: 'draft',
      amount: '308.33',
      currency: 'EUR',
      subject: 'Offerta per il gestionale',
      body: 'Buongiorno,\n<script>alert(1)</script> resta testo.\n\nIl team commerciale',
    });
    expect(reply.body.items).toMatchObject([
      { position: 1, catalogItemId: hours.id, code: 'ORE-SVIL', description: 'Ore di sviluppo', quantity: '1.50', unit: 'ora', unitAmount: '45.55', lineAmount: '68.33' },
      { position: 2, catalogItemId: null, code: 'LIC-ANNO', description: 'Licenza annuale', quantity: '2.00', unit: 'anno', unitAmount: '120.00', lineAmount: '240.00' },
    ]);
    const detail = await api<OpportunityDetailResponse>(`/opportunities/${opportunity.id}`);
    expect(detail.body.stage).toBe('proposal');
    expect(detail.body.proposals[0]).toEqual(reply.body);
    expect((await api<ServiceCatalogItemResponse>(`/service-catalog/${hours.id}`)).body.usedInProposalItems).toBe(1);
  });

  it('importo indicato: uguale alla somma va bene, diverso ⇒ 422 su amount; senza righe resta obbligatorio', async () => {
    const item = await newItem({ unitAmount: '100' });
    const opportunity = await newOpportunity();
    const same = await addProposal(opportunity.id, { amount: '300.00', items: [{ catalogItemId: item.id, quantity: '3' }] });
    expect(same.status, JSON.stringify(same.body)).toBe(201);
    const other = await addProposal(opportunity.id, { amount: '250', items: [{ catalogItemId: item.id, quantity: '3' }] });
    expect(other).toMatchObject({ status: 422, body: { code: 'DATA_INVALID', field: 'amount' } });
    expect(other.body.message).toContain('300.00');
    const none = await addProposal(opportunity.id, { subject: 'Solo testo' });
    expect(none).toMatchObject({ status: 400, body: { issues: ["Senza righe l'importo è obbligatorio"] } });
    const plain = await addProposal(opportunity.id, { amount: '1000' });
    expect(plain.status).toBe(201);
    expect(plain.body.items).toEqual([]);
  });

  it('voce non attiva o in un’altra valuta ⇒ 422 sul campo della riga; righe non valide ⇒ 400', async () => {
    const active = await newItem();
    const inactive = await newItem();
    await patchItem(inactive.id, { active: false });
    const francs = await newItem({ currency: 'CHF' });
    const opportunity = await newOpportunity();
    const off = await addProposal(opportunity.id, {
      items: [
        { catalogItemId: active.id, quantity: '1' },
        { catalogItemId: inactive.id, quantity: '1' },
      ],
    });
    expect(off).toMatchObject({ status: 422, body: { field: 'items.1.catalogItemId' } });
    const chf = await addProposal(opportunity.id, { items: [{ catalogItemId: francs.id, quantity: '1' }] });
    expect(chf).toMatchObject({ status: 422, body: { field: 'items.0.catalogItemId' } });
    // con l'offerta in franchi la voce in franchi va bene
    expect((await addProposal(opportunity.id, { currency: 'CHF', items: [{ catalogItemId: francs.id, quantity: '1' }] })).status).toBe(201);
    const missing = await addProposal(opportunity.id, { items: [{ catalogItemId: missingId(), quantity: '1' }] });
    expect(missing).toMatchObject({ status: 422, body: { field: 'items.0.catalogItemId' } });
    for (const items of [
      [{ catalogItemId: active.id, quantity: '0' }],
      [{ catalogItemId: active.id, quantity: '1.234' }],
      [{ catalogItemId: active.id, quantity: '1', unitAmount: '1' }],
      [{ description: 'Senza importo', quantity: '1', unit: 'ora' }],
      Array.from({ length: 101 }, () => ({ catalogItemId: active.id, quantity: '1' })),
    ]) {
      expect((await addProposal(opportunity.id, { items })).status, JSON.stringify(items)).toBe(400);
    }
    expect((await addProposal(opportunity.id, { amount: '1', subject: 'Due\nrighe' })).body).toMatchObject({ issues: ["L'oggetto sta su una riga"] });
  });

  it('voce usata: codice, importo, valuta e unità bloccati (409 con il campo); descrizione, note e stato no', async () => {
    const item = await newItem({ unitAmount: '80', unit: 'ora' });
    const opportunity = await newOpportunity();
    expect((await addProposal(opportunity.id, { items: [{ catalogItemId: item.id, quantity: '2' }] })).status).toBe(201);
    for (const [field, value] of [
      ['code', 'NUOVO-CODICE'],
      ['unitAmount', '90'],
      ['currency', 'USD'],
      ['unit', 'giorno'],
    ] as const) {
      const reply = await patchItem(item.id, { [field]: value });
      expect(reply.status, field).toBe(409);
      expect(reply.body).toMatchObject({ code: 'SERVICE_ITEM_IN_USE', field });
    }
    // lo stesso valore non è un cambio
    expect((await patchItem(item.id, { unitAmount: '80.00', unit: 'ora' })).status).toBe(200);
    const changed = await patchItem(item.id, { description: 'Ore di consulenza', notes: 'Nuova nota', active: false });
    expect(changed.body).toMatchObject({ description: 'Ore di consulenza', notes: 'Nuova nota', active: false, unitAmount: '80.00', usedInProposalItems: 1 });
    // la riga dell'offerta resta com'era (istantanea)
    const detail = await api<OpportunityDetailResponse>(`/opportunities/${opportunity.id}`);
    expect(detail.body.proposals[0]?.items[0]).toMatchObject({ description: `Servizio ${counter}`, unitAmount: '80.00', lineAmount: '160.00' });
    // riattivata
    expect((await patchItem(item.id, { active: true })).body.active).toBe(true);
    // una voce mai usata cambia tutto
    const free = await newItem();
    expect((await patchItem(free.id, { unitAmount: '99.99', unit: 'giorno', currency: 'USD' })).body).toMatchObject({
      unitAmount: '99.99',
      unit: 'giorno',
      currency: 'USD',
    });
  });

  it('una versione non più in bozza non cambia contenuto né righe (lo impone il database)', async () => {
    const item = await newItem();
    const opportunity = await newOpportunity();
    const proposal = (await addProposal(opportunity.id, { subject: 'Prima', items: [{ catalogItemId: item.id, quantity: '1' }] })).body;
    const sent = await api(`/opportunities/${opportunity.id}/proposals/${proposal.id}/status`, { method: 'PATCH', body: { status: 'sent' } });
    expect(sent.status).toBe(200);
    expect((sent.body as unknown as ProposalResponse).items).toHaveLength(1);
    await expect(h.db.execute(sql`update proposals set subject = 'Cambiato' where id = ${proposal.id}`)).rejects.toThrow();
    await expect(h.db.execute(sql`update proposal_items set quantity = 5 where proposal_id = ${proposal.id}`)).rejects.toThrow();
  });
});
