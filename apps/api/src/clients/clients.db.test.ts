import type {
  ClientDetailResponse,
  ClientResponse,
  ContactResponse,
  ErrorResponse,
  ListResponse,
} from '@iconweave/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, missingId, NOW, startHarness } from '../testing/crm-harness.js';

// Clienti e referenti via HTTP, su PostgreSQL reale.

let h: Harness;
let api: Api;

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
});

afterAll(async () => {
  await h?.close();
});

async function createClient(body: Record<string, unknown>, session?: string): Promise<ClientResponse> {
  const reply = await api<ClientResponse>('/clients', { body, ...(session ? { session } : {}) });
  expect(reply.status, JSON.stringify(reply.body)).toBe(201);
  return reply.body;
}

describe('accesso', () => {
  it('senza sessione ogni indirizzo dei clienti risponde 401', async () => {
    expect((await api('/clients', { session: null })).status).toBe(401);
    expect((await api('/clients', { session: null, body: { kind: 'person', name: 'Mario' } })).status).toBe(401);
    expect((await api(`/clients/${missingId()}`, { session: null })).status).toBe(401);
    expect((await api(`/clients/${missingId()}/contacts`, { session: null, body: { fullName: 'X' } })).status).toBe(401);
  });

  it('nessuna cancellazione: DELETE non esiste', async () => {
    const client = await createClient({ kind: 'person', name: 'Da non cancellare' });
    expect((await api(`/clients/${client.id}`, { method: 'DELETE' })).status).toBe(404);
    expect((await api<ClientDetailResponse>(`/clients/${client.id}`)).status).toBe(200);
  });
});

describe('creazione', () => {
  it('crea un cliente valido, con i campi normalizzati', async () => {
    const client = await createClient({
      kind: 'company',
      name: '  Rossi Impianti Srl ',
      vatNumber: 'IT 12345678903',
      taxCode: '12345678903',
      sdiCode: 'm5uxcr1',
      pec: 'rossi@pec.example.test',
      email: 'info@rossi.example.test',
      phone: '+39 081 000000',
      address: 'Via Roma 1',
      city: 'Pozzuoli',
      province: 'na',
      postalCode: '80078',
      ficClientId: '',
    });
    expect(client).toMatchObject({
      kind: 'company',
      name: 'Rossi Impianti Srl',
      vatNumber: '12345678903',
      sdiCode: 'M5UXCR1',
      province: 'NA',
      country: 'IT',
      status: 'prospect',
      ficClientId: null,
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(client.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(client).not.toHaveProperty('organizationId');
  });

  it('rifiuta dati non validi con 400 e messaggi in italiano', async () => {
    const reply = await api<ErrorResponse>('/clients', {
      body: { kind: 'company', name: 'X', vatNumber: '12345678901', postalCode: '123', email: 'no' },
    });
    expect(reply.status).toBe(400);
    expect(reply.body.code).toBe('REQUEST_INVALID');
    expect(reply.body.issues?.join(' ')).toMatch(/cifra di controllo/);
    expect(reply.body.issues?.join(' ')).toMatch(/CAP/);
    expect(reply.body.issues?.join(' ')).toMatch(/email/i);
    expect((await api('/clients', { body: { name: 'Senza tipo' } })).status).toBe(400);
  });

  it('organizationId nel corpo è rifiutato: l\'azienda viene solo dalla sessione', async () => {
    const reply = await api('/clients', { body: { kind: 'person', name: 'Intruso', organizationId: h.organizationB } });
    expect(reply.status).toBe(400);
  });

  it('partita IVA doppia nella stessa azienda ⇒ 409 con il campo', async () => {
    await createClient({ kind: 'company', name: 'Primo', vatNumber: '00743110157' });
    const reply = await api<ErrorResponse>('/clients', {
      body: { kind: 'company', name: 'Secondo', vatNumber: 'IT00743110157' },
    });
    expect(reply.status).toBe(409);
    expect(reply.body).toMatchObject({ code: 'DUPLICATE', field: 'vatNumber' });
    expect(reply.body.message).toMatch(/partita IVA/);
  });

  it('la stessa partita IVA in un\'altra azienda è ammessa', async () => {
    const other = await createClient({ kind: 'company', name: 'Primo B', vatNumber: '00743110157' }, h.sessionB);
    expect(other.vatNumber).toBe('00743110157');
  });

  it('identificativo Fatture in Cloud doppio ⇒ 409 con il campo', async () => {
    await createClient({ kind: 'person', name: 'Fic 1', ficClientId: 'FIC-1' });
    const reply = await api<ErrorResponse>('/clients', { body: { kind: 'person', name: 'Fic 2', ficClientId: 'FIC-1' } });
    expect(reply.status).toBe(409);
    expect(reply.body).toMatchObject({ code: 'DUPLICATE', field: 'ficClientId' });
  });
});

describe('elenco', () => {
  beforeAll(async () => {
    for (let i = 1; i <= 5; i++) {
      await createClient({ kind: 'company', name: `Elenco Azienda ${i}`, email: `elenco${i}@example.test` });
    }
    await createClient({ kind: 'person', name: 'Elenco Persona', status: 'active' });
    await createClient({ kind: 'company', name: 'Elenco Azienda B' }, h.sessionB);
  });

  it('ricerca per nome, con totale e ordinamento per nome', async () => {
    const reply = await api<ListResponse<ClientResponse>>('/clients?q=elenco');
    expect(reply.status).toBe(200);
    expect(reply.body.total).toBe(6);
    expect(reply.body.items.map((c) => c.name)).toEqual([
      'Elenco Azienda 1',
      'Elenco Azienda 2',
      'Elenco Azienda 3',
      'Elenco Azienda 4',
      'Elenco Azienda 5',
      'Elenco Persona',
    ]);
  });

  it('ricerca per email e per partita IVA', async () => {
    expect((await api<ListResponse<ClientResponse>>('/clients?q=elenco3%40example')).body.total).toBe(1);
    const byVat = await api<ListResponse<ClientResponse>>('/clients?q=00743110157');
    expect(byVat.body.items.map((c) => c.name)).toEqual(['Primo']);
  });

  it('i caratteri jolly della ricerca valgono come testo', async () => {
    expect((await api<ListResponse<ClientResponse>>('/clients?q=%25')).body.total).toBe(0);
  });

  it('filtro per stato e per tipo', async () => {
    const active = await api<ListResponse<ClientResponse>>('/clients?q=elenco&status=active');
    expect(active.body.items.map((c) => c.name)).toEqual(['Elenco Persona']);
    const companies = await api<ListResponse<ClientResponse>>('/clients?q=elenco&kind=company');
    expect(companies.body.total).toBe(5);
  });

  it('paginazione con limit e offset; il totale non cambia', async () => {
    const page = await api<ListResponse<ClientResponse>>('/clients?q=elenco&limit=2&offset=2');
    expect(page.body).toMatchObject({ total: 6, limit: 2, offset: 2 });
    expect(page.body.items.map((c) => c.name)).toEqual(['Elenco Azienda 3', 'Elenco Azienda 4']);
  });

  it('limit oltre il tetto (1000) o parametri sconosciuti ⇒ 400', async () => {
    expect((await api('/clients?limit=1001')).status).toBe(400);
    expect((await api('/clients?status=chiuso')).status).toBe(400);
    expect((await api(`/clients?organizationId=${h.organizationB}`)).status).toBe(400);
  });

  it('i clienti dell\'altra azienda non compaiono', async () => {
    const all = await api<ListResponse<ClientResponse>>('/clients?limit=100');
    expect(all.body.items.map((c) => c.name)).not.toContain('Elenco Azienda B');
    expect(all.body.items.map((c) => c.name)).not.toContain('Primo B');
    const b = await api<ListResponse<ClientResponse>>('/clients?q=elenco', { session: h.sessionB });
    expect(b.body.items.map((c) => c.name)).toEqual(['Elenco Azienda B']);
  });
});

describe('dettaglio e modifica', () => {
  it('dettaglio con i referenti', async () => {
    const client = await createClient({ kind: 'company', name: 'Con referenti' });
    const reply = await api<ClientDetailResponse>(`/clients/${client.id}`);
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({ id: client.id, name: 'Con referenti', contacts: [] });
  });

  it('modifica parziale: cambia solo i campi indicati; la stringa vuota azzera', async () => {
    const client = await createClient({ kind: 'company', name: 'Da modificare', email: 'prima@example.test', city: 'Napoli' });
    const reply = await api<ClientResponse>(`/clients/${client.id}`, {
      method: 'PATCH',
      body: { name: 'Modificato', email: '', status: 'active' },
    });
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({ name: 'Modificato', email: null, city: 'Napoli', status: 'active' });
  });

  it('disattivazione con lo stato', async () => {
    const client = await createClient({ kind: 'person', name: 'Da disattivare' });
    const reply = await api<ClientResponse>(`/clients/${client.id}`, { method: 'PATCH', body: { status: 'inactive' } });
    expect(reply.body.status).toBe('inactive');
  });

  it('modifica non valida ⇒ 400; partita IVA già usata ⇒ 409', async () => {
    const client = await createClient({ kind: 'company', name: 'Modifica doppione' });
    expect((await api(`/clients/${client.id}`, { method: 'PATCH', body: { name: '' } })).status).toBe(400);
    const dup = await api<ErrorResponse>(`/clients/${client.id}`, { method: 'PATCH', body: { vatNumber: '00743110157' } });
    expect(dup.status).toBe(409);
    expect(dup.body.field).toBe('vatNumber');
  });

  it('identificativi inesistenti, malformati o dell\'altra azienda ⇒ 404', async () => {
    const other = await createClient({ kind: 'person', name: 'Cliente di B' }, h.sessionB);
    for (const id of [missingId(), 'non-un-id', other.id]) {
      expect((await api(`/clients/${id}`)).status).toBe(404);
      expect((await api(`/clients/${id}`, { method: 'PATCH', body: { name: 'X' } })).status).toBe(404);
      expect((await api(`/clients/${id}/contacts`, { body: { fullName: 'X' } })).status).toBe(404);
    }
    const unchanged = await api<ClientDetailResponse>(`/clients/${other.id}`, { session: h.sessionB });
    expect(unchanged.body.name).toBe('Cliente di B');
  });
});

describe('referenti', () => {
  it('crea e modifica i referenti; un solo principale per cliente', async () => {
    const client = await createClient({ kind: 'company', name: 'Referenti principali' });
    const first = await api<ContactResponse>(`/clients/${client.id}/contacts`, {
      body: { fullName: 'Anna Bianchi', role: 'Amministrazione', email: 'anna@example.test', isPrimary: true },
    });
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ clientId: client.id, fullName: 'Anna Bianchi', isPrimary: true });

    const second = await api<ContactResponse>(`/clients/${client.id}/contacts`, {
      body: { fullName: 'Bruno Neri', isPrimary: true },
    });
    expect(second.body.isPrimary).toBe(true);
    let detail = (await api<ClientDetailResponse>(`/clients/${client.id}`)).body;
    expect(detail.contacts.map((c) => [c.fullName, c.isPrimary])).toEqual([
      ['Bruno Neri', true],
      ['Anna Bianchi', false],
    ]);

    const patched = await api<ContactResponse>(`/clients/${client.id}/contacts/${first.body.id}`, {
      method: 'PATCH',
      body: { isPrimary: true, phone: '333 0000000' },
    });
    expect(patched.status).toBe(200);
    expect(patched.body).toMatchObject({ isPrimary: true, phone: '333 0000000', role: 'Amministrazione' });
    detail = (await api<ClientDetailResponse>(`/clients/${client.id}`)).body;
    expect(detail.contacts.filter((c) => c.isPrimary).map((c) => c.fullName)).toEqual(['Anna Bianchi']);
  });

  it('referente non valido ⇒ 400; referente di un altro cliente ⇒ 404', async () => {
    const one = await createClient({ kind: 'company', name: 'Referenti uno' });
    const two = await createClient({ kind: 'company', name: 'Referenti due' });
    expect((await api(`/clients/${one.id}/contacts`, { body: { fullName: '', email: 'x' } })).status).toBe(400);
    const contact = await api<ContactResponse>(`/clients/${one.id}/contacts`, { body: { fullName: 'Carla' } });
    expect(
      (await api(`/clients/${two.id}/contacts/${contact.body.id}`, { method: 'PATCH', body: { role: 'X' } })).status,
    ).toBe(404);
    expect(
      (await api(`/clients/${one.id}/contacts/${contact.body.id}`, { method: 'PATCH', body: { role: 'X' }, session: h.sessionB }))
        .status,
    ).toBe(404);
  });
});
