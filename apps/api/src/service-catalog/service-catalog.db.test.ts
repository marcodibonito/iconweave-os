import type {
  ClientResponse,
  ErrorResponse,
  ListResponse,
  OpportunityDetailResponse,
  OpportunityResponse,
  ProposalResponse,
  ServiceCatalogItemResponse,
  ServiceCatalogListResponse,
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
    body: { code: `VOCE-${counter}`, description: `Servizio ${counter}`, unitAmount: '100', unit: 'forfait', kind: 'work', vatRate: '22', ...body },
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
      kind: 'work',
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
      body: { code: first.code.toLowerCase(), description: 'Doppione', unitAmount: '1', unit: 'ora', kind: 'work', vatRate: '22' },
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

describe('tipo della voce (migrazione 0032)', () => {
  it('obbligatorio alla creazione ⇒ 422 sul campo kind; valore fuori dall’insieme ⇒ 400', async () => {
    const missing = await api<ErrorResponse>('/service-catalog', { body: { code: 'SENZA-TIPO', description: 'X', unitAmount: '1', unit: 'ora' } });
    expect(missing).toMatchObject({ status: 422, body: { code: 'DATA_INVALID', field: 'kind' } });
    const wrong = await api<ErrorResponse>('/service-catalog', { body: { code: 'TIPO-STRANO', description: 'X', unitAmount: '1', unit: 'ora', kind: 'servizio' } });
    expect(wrong.status).toBe(400);
    expect((await api<ListResponse<ServiceCatalogItemResponse>>('/service-catalog?q=SENZA-TIPO')).body.total).toBe(0);
  });

  it('filtro per tipo e conteggio delle voci da indicare su tutto il listino', async () => {
    await newItem({ code: 'FILTRO-PRODOTTO', description: 'Filtro prodotto', kind: 'product' });
    const work = await newItem({ code: 'FILTRO-LAVORO', description: 'Filtro lavoro', kind: 'work' });
    const pending = await newItem({ code: 'FILTRO-VECCHIA', description: 'Filtro vecchia', kind: 'work' });
    // Una voce «di prima» della 0032, senza tipo: simulata togliendolo con il guardiano spento.
    await h.db.execute(sql`alter table service_catalog_items disable trigger service_catalog_items_guard`);
    await h.db.execute(sql`update service_catalog_items set kind = null where id = ${pending.id}`);
    await h.db.execute(sql`alter table service_catalog_items enable trigger service_catalog_items_guard`);
    const codes = async (kind: string) =>
      (await api<ServiceCatalogListResponse>(`/service-catalog?q=FILTRO&kind=${kind}`)).body.items.map((item) => item.code);
    expect(await codes('product')).toEqual(['FILTRO-PRODOTTO']);
    expect(await codes('work')).toEqual(['FILTRO-LAVORO']);
    expect(await codes('missing')).toEqual(['FILTRO-VECCHIA']);
    expect((await api(`/service-catalog?kind=unknown`)).status).toBe(400);
    const list = await api<ServiceCatalogListResponse>('/service-catalog?q=FILTRO-LAVORO');
    expect(list.body).toMatchObject({ total: 1, kindMissing: 1 });
    expect((await api<ServiceCatalogItemResponse>(`/service-catalog/${pending.id}`)).body.kind).toBeNull();
    // Indicato il tipo, il conteggio scende; tornare a «da indicare» non si può (null ⇒ 400).
    expect((await patchItem(pending.id, { kind: 'product' })).body.kind).toBe('product');
    expect((await api<ServiceCatalogListResponse>('/service-catalog')).body.kindMissing).toBe(0);
    expect((await patchItem(pending.id, { kind: null })).status).toBe(400);
    expect(work.kind).toBe('work');
  });

  it('il tipo si cambia anche su una voce usata; la riga tiene la sua istantanea', async () => {
    const item = await newItem({ code: 'TIPO-USATA', kind: 'work' });
    const opportunity = await newOpportunity();
    const reply = await addProposal(opportunity.id, { items: [{ catalogItemId: item.id, quantity: '1' }] });
    expect(reply.body.items[0]).toMatchObject({ kind: 'work', kindSource: 'item' });
    const changed = await patchItem(item.id, { kind: 'product' });
    expect(changed).toMatchObject({ status: 200, body: { kind: 'product', usedInProposalItems: 1 } });
    expect((await patchItem(item.id, { unitAmount: '1' })).status).toBe(409);
    const detail = await api<OpportunityDetailResponse>(`/opportunities/${opportunity.id}`);
    expect(detail.body.proposals[0]?.items[0]).toMatchObject({ kind: 'work', kindSource: 'item' });
  });

  it('riga scritta a mano senza tipo ⇒ 400 col motivo; riga dal listino con il tipo ⇒ 400', async () => {
    const opportunity = await newOpportunity();
    const free = await addProposal(opportunity.id, { items: [{ description: 'Formazione', quantity: '1', unit: 'ora', unitAmount: '80', vatRate: '22' }] });
    expect(free).toMatchObject({ status: 400, body: { code: 'REQUEST_INVALID', issues: ['Indica se la riga è un prodotto o un lavoro'] } });
    const item = await newItem();
    const fromCatalog = await addProposal(opportunity.id, { items: [{ catalogItemId: item.id, quantity: '1', kind: 'product' }] });
    expect(fromCatalog).toMatchObject({ status: 400, body: { code: 'REQUEST_INVALID' } });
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
        { description: 'Licenza annuale', quantity: '2', unit: 'anno', unitAmount: '120', code: 'lic-anno', kind: 'product', vatRate: '22' },
      ],
    });
    expect(reply.status, JSON.stringify(reply.body)).toBe(201);
    expect(reply.body).toMatchObject({
      version: 1,
      status: 'draft',
      amount: '308.33',
      vatAmount: '67.83',
      grossAmount: '376.16',
      vatSummary: [{ vatRate: '22', vatNature: null, taxableAmount: '308.33', vatAmount: '67.83' }],
      currency: 'EUR',
      subject: 'Offerta per il gestionale',
      body: 'Buongiorno,\n<script>alert(1)</script> resta testo.\n\nIl team commerciale',
    });
    expect(reply.body.items).toMatchObject([
      { position: 1, catalogItemId: hours.id, code: 'ORE-SVIL', description: 'Ore di sviluppo', quantity: '1.50', unit: 'ora', unitAmount: '45.55', lineAmount: '68.33', discountPercent: '0.00', lineNetAmount: '68.33', vatRate: '22', vatNature: null, kind: 'work', kindSource: 'item' },
      { position: 2, catalogItemId: null, code: 'LIC-ANNO', description: 'Licenza annuale', quantity: '2.00', unit: 'anno', unitAmount: '120.00', lineAmount: '240.00', discountPercent: '0.00', lineNetAmount: '240.00', vatRate: '22', vatNature: null, kind: 'product', kindSource: 'item' },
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
      [{ description: 'Senza importo', quantity: '1', unit: 'ora', kind: 'work', vatRate: '22' }],
      [{ description: 'Senza aliquota', quantity: '1', unit: 'ora', unitAmount: '1', kind: 'work' }],
      [{ catalogItemId: active.id, quantity: '1', discountPercent: '100.01' }],
      [{ catalogItemId: active.id, quantity: '1', vatRate: '22' }],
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

describe('IVA e sconti (migrazione 0035)', () => {
  it('voce del listino: aliquota obbligatoria (422 su vatRate), natura solo con 0 (422 su vatNature)', async () => {
    const base = { description: 'X', unitAmount: '10', unit: 'ora', kind: 'work' };
    const noRate = await api<ErrorResponse>('/service-catalog', { body: { ...base, code: 'IVA-SENZA' } });
    expect(noRate).toMatchObject({ status: 422, body: { code: 'DATA_INVALID', field: 'vatRate' } });
    const zero = await api<ErrorResponse>('/service-catalog', { body: { ...base, code: 'IVA-ZERO', vatRate: '0' } });
    expect(zero).toMatchObject({ status: 422, body: { field: 'vatNature' } });
    const extra = await api<ErrorResponse>('/service-catalog', { body: { ...base, code: 'IVA-NAT', vatRate: '22', vatNature: 'N4' } });
    expect(extra).toMatchObject({ status: 422, body: { field: 'vatNature' } });
    expect((await api('/service-catalog', { body: { ...base, code: 'IVA-STRANA', vatRate: '21' } })).status).toBe(400);
    expect((await api('/service-catalog', { body: { ...base, code: 'IVA-N2', vatRate: '0', vatNature: 'N2' } })).status).toBe(400);
    const exempt = await newItem({ code: 'IVA-ESENTE', vatRate: '0', vatNature: 'N4' });
    expect(exempt).toMatchObject({ vatRate: '0', vatNature: 'N4' });
    const ten = await newItem({ code: 'IVA-DIECI', vatRate: '10.00' });
    expect(ten).toMatchObject({ vatRate: '10', vatNature: null });
    // L'aliquota diversa da 0 toglie la natura; tornare a 0 senza natura ⇒ 422.
    expect((await patchItem(exempt.id, { vatRate: '22' })).body).toMatchObject({ vatRate: '22', vatNature: null });
    expect((await patchItem(exempt.id, { vatRate: '0' })).body).toMatchObject({ field: 'vatNature' });
    expect((await patchItem(exempt.id, { vatRate: '0', vatNature: 'N2.2' })).body).toMatchObject({ vatRate: '0', vatNature: 'N2.2' });
    expect((await patchItem(exempt.id, { vatNature: 'N3.1' })).body).toMatchObject({ vatRate: '0', vatNature: 'N3.1' });
    expect((await patchItem(ten.id, { vatNature: 'N4' })).body).toMatchObject({ field: 'vatNature' });
  });

  it('filtro per aliquota e conteggio delle voci senza IVA; l’IVA si cambia anche su una voce usata', async () => {
    await newItem({ code: 'FIVA-QUATTRO', description: 'Filtro IVA 4', vatRate: '4' });
    const old = await newItem({ code: 'FIVA-VECCHIA', description: 'Filtro IVA vecchia' });
    await h.db.execute(sql`alter table service_catalog_items disable trigger service_catalog_items_guard`);
    await h.db.execute(sql`update service_catalog_items set vat_rate = null where id = ${old.id}`);
    await h.db.execute(sql`alter table service_catalog_items enable trigger service_catalog_items_guard`);
    const codes = async (vat: string) =>
      (await api<ServiceCatalogListResponse>(`/service-catalog?q=FIVA&vat=${vat}`)).body.items.map((item) => item.code);
    expect(await codes('4')).toEqual(['FIVA-QUATTRO']);
    expect(await codes('missing')).toEqual(['FIVA-VECCHIA']);
    expect((await api('/service-catalog?vat=21')).status).toBe(400);
    expect((await api<ServiceCatalogListResponse>('/service-catalog?q=FIVA-QUATTRO')).body).toMatchObject({ total: 1, vatMissing: 1 });
    // Voce senza aliquota in una riga ⇒ 422 sul campo della riga.
    const opportunity = await newOpportunity();
    const blocked = await addProposal(opportunity.id, { items: [{ catalogItemId: old.id, quantity: '1' }] });
    expect(blocked).toMatchObject({ status: 422, body: { code: 'DATA_INVALID', field: 'items.0.catalogItemId' } });
    expect(blocked.body.message).toContain('aliquota');
    expect((await patchItem(old.id, { vatRate: '10' })).body.vatRate).toBe('10');
    expect((await api<ServiceCatalogListResponse>('/service-catalog')).body.vatMissing).toBe(0);
    const used = await addProposal(opportunity.id, { items: [{ catalogItemId: old.id, quantity: '1' }] });
    expect(used.status).toBe(201);
    expect((await patchItem(old.id, { vatRate: '22' })).status).toBe(200);
    const detail = await api<OpportunityDetailResponse>(`/opportunities/${opportunity.id}`);
    expect(detail.body.proposals.at(-1)?.items[0]).toMatchObject({ vatRate: '10' });
  });

  it('sconto per riga e due aliquote più un’operazione senza IVA: imponibile, IVA per aliquota e totale dall’API', async () => {
    const dev = await newItem({ code: 'SC-SVIL', unitAmount: '800', vatRate: '22' });
    const opportunity = await newOpportunity();
    const reply = await addProposal(opportunity.id, {
      items: [
        { catalogItemId: dev.id, quantity: '1', discountPercent: '10' },
        { description: 'Pubblicazione', quantity: '1', unit: 'pezzo', unitAmount: '300', kind: 'product', vatRate: '10' },
        { description: 'Corso', quantity: '2', unit: 'giorno', unitAmount: '100', kind: 'work', vatRate: '0', vatNature: 'N4', discountPercent: '12.5' },
      ],
    });
    expect(reply.status, JSON.stringify(reply.body)).toBe(201);
    // 800 − 10% = 720; 300; 200 − 12,5% = 175. IVA 22% su 720 = 158,40; 10% su 300 = 30.
    expect(reply.body).toMatchObject({
      amount: '1195.00',
      vatAmount: '188.40',
      grossAmount: '1383.40',
      vatSummary: [
        { vatRate: '22', vatNature: null, taxableAmount: '720.00', vatAmount: '158.40' },
        { vatRate: '10', vatNature: null, taxableAmount: '300.00', vatAmount: '30.00' },
        { vatRate: '0', vatNature: 'N4', taxableAmount: '175.00', vatAmount: '0.00' },
      ],
    });
    expect(reply.body.items.map((item) => [item.lineAmount, item.discountPercent, item.lineNetAmount, item.vatRate, item.vatNature])).toEqual([
      ['800.00', '10.00', '720.00', '22', null],
      ['300.00', '0.00', '300.00', '10', null],
      ['200.00', '12.50', '175.00', '0', 'N4'],
    ]);
    // L'importo indicato è l'imponibile: il lordo ⇒ 422 su amount.
    const gross = await addProposal(opportunity.id, { amount: '880.00', items: [{ catalogItemId: dev.id, quantity: '1', discountPercent: '10' }] });
    expect(gross).toMatchObject({ status: 422, body: { field: 'amount' } });
    // Riga a mano con natura e aliquota 22 ⇒ 400 di schema.
    const bad = await addProposal(opportunity.id, {
      items: [{ description: 'X', quantity: '1', unit: 'ora', unitAmount: '1', kind: 'work', vatRate: '22', vatNature: 'N4' }],
    });
    expect(bad.status).toBe(400);
    // Versione senza righe: nessuna IVA.
    const plain = await addProposal(opportunity.id, { amount: '1000' });
    expect(plain.body).toMatchObject({ vatAmount: null, grossAmount: null, vatSummary: [] });
  });
});
