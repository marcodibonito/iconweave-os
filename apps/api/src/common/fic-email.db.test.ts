import type { ErrorResponse, FicEmailReadingResponse, ListResponse } from '@iconweave/contracts';
import { applyFicContactEmails, eq, schema, sql } from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, missingId, NOW, startHarness } from '../testing/crm-harness.js';

// Scelta tra gli indirizzi trovati in Fatture in Cloud e filtro «senza email» (puntata 103), su PostgreSQL reale: stesse
// regole per clienti e fornitori.

interface Contact extends FicEmailReadingResponse {
  id: string;
  name: string;
  email: string | null;
}

let h: Harness;
let api: Api;
let next = 0;

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
});

afterAll(async () => {
  await h?.close();
});

describe.each(['clients', 'suppliers'] as const)('%s', (kind) => {
  const table = schema[kind];
  const kindOf = kind === 'clients' ? 'company' : 'supplier';
  const ficField = kind === 'clients' ? 'ficClientId' : 'ficSupplierId';

  /** Record con il campo email letto da Fatture in Cloud come fa l'importazione. */
  async function create(name: string, read: string | null, email: string | null = null, session?: string): Promise<string> {
    const ficId = String(9000 + ++next);
    const reply = await api<Contact>(`/${kind}`, { body: { kind: kindOf, name, email, [ficField]: ficId }, ...(session ? { session } : {}) });
    expect(reply.status).toBe(201);
    expect(reply.body).toMatchObject({ ficEmail: null, ficEmailState: null, ficEmailOptions: [] });
    const organizationId = session ? h.organizationB : h.organizationA;
    await applyFicContactEmails(h.db, { organizationId, kind, contacts: [{ ficId, email: read, hasCertifiedEmail: false }], now: NOW });
    return reply.body.id;
  }
  const choose = (id: string, address: unknown, session?: string | null) =>
    api<Contact & ErrorResponse>(`/${kind}/${id}/fic-email`, { body: { address }, ...(session === undefined ? {} : { session }) });
  const emailOf = async (id: string) => (await h.db.select({ email: table.email }).from(table).where(eq(table.id, id)))[0]?.email;

  it('si sceglie uno degli indirizzi trovati: cambia solo l’email e risponde la scheda aggiornata', async () => {
    const id = await create('Due indirizzi', 'uno@x.example; due@x.example');
    expect((await api<Contact>(`/${kind}/${id}`)).body).toMatchObject({ email: null, ficEmail: null, ficEmailState: 'multiple', ficEmailOptions: ['uno@x.example', 'due@x.example'] });
    const reply = await choose(id, ' Due@x.example ');
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({ id, email: 'due@x.example', ficEmail: null, ficEmailState: 'multiple', ficEmailOptions: ['uno@x.example', 'due@x.example'] });
    expect('contacts' in reply.body).toBe(kind === 'clients');
  });

  it('un indirizzo fuori dall’elenco ⇒ 422 sul campo, senza ripeterlo; corpo non valido ⇒ 400', async () => {
    const id = await create('Fuori elenco', 'uno@x.example; due@x.example');
    const noOptions = await create('Un indirizzo non valido', 'boh');
    for (const target of [id, noOptions]) {
      const reply = await choose(target, 'inventato-SENTINELLA@x.example');
      expect(reply.status).toBe(422);
      expect(reply.body).toMatchObject({ code: 'FIC_EMAIL_NOT_AN_OPTION', field: 'address' });
      expect(JSON.stringify(reply.body)).not.toContain('SENTINELLA');
    }
    const invalid = await choose(id, 'non-valido-SENTINELLA');
    expect(invalid.status).toBe(400);
    expect(JSON.stringify(invalid.body)).not.toContain('SENTINELLA');
    expect((await api(`/${kind}/${id}/fic-email`, { body: { address: 'uno@x.example', email: 'x@x.example' } })).status).toBe(400);
    expect((await api(`/${kind}/${id}`, { method: 'PATCH', body: { ficEmailOptions: ['x@x.example'] } })).status).toBe(400);
    expect(await emailOf(id)).toBeNull();
  });

  it('email scritta nel frattempo ⇒ 409 e resta quella; anche in corsa', async () => {
    const id = await create('Già scritta', 'uno@x.example; due@x.example', 'mia@x.example');
    expect(await choose(id, 'uno@x.example')).toMatchObject({ status: 409, body: { code: 'FIC_EMAIL_ALREADY_SET', field: 'address' } });
    expect(await emailOf(id)).toBe('mia@x.example');

    const raced = await create('In corsa', 'uno@x.example; due@x.example');
    let pending: ReturnType<typeof choose> | undefined;
    await h.db.transaction(async (tx) => {
      await tx.update(table).set({ email: 'mia@x.example' }).where(eq(table.id, raced));
      pending = choose(raced, 'uno@x.example');
      await new Promise((resolve) => setTimeout(resolve, 200));
    });
    expect((await pending)?.status).toBe(409);
    expect(await emailOf(raced)).toBe('mia@x.example');

    const twice = await create('Due scelte insieme', 'uno@x.example; due@x.example');
    const replies = await Promise.all([choose(twice, 'uno@x.example'), choose(twice, 'due@x.example')]);
    expect(replies.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await emailOf(twice)).toBe(replies.find((r) => r.status === 200)?.body.email);
  });

  it('senza sessione ⇒ 401; altra azienda, inesistente o malformato ⇒ 404, e nulla cambia', async () => {
    const other = await create('Altrui', 'uno@x.example; due@x.example', null, h.sessionB);
    expect((await choose(other, 'uno@x.example', null)).status).toBe(401);
    for (const id of [other, missingId(), 'non-un-id']) expect((await choose(id, 'uno@x.example')).status).toBe(404);
    expect(await emailOf(other)).toBeNull();
  });

  it('filtro email=missing: solo chi non ha un’email, con totale, ricerca e pagine; valore sconosciuto ⇒ 400', async () => {
    const blank = await create('Filtro spazi', null);
    await h.db.update(table).set({ email: '  ' }).where(eq(table.id, blank));
    await create('Filtro con email', null, 'c@x.example');
    await create('Filtro tolta', 'boh');
    const list = async (query: string) => (await api<ListResponse<Contact>>(`/${kind}?${query}`)).body;
    expect((await list('q=Filtro')).total).toBe(3);
    const missing = await list('q=Filtro&email=missing');
    expect([missing.total, missing.items.map((i) => i.name)]).toEqual([2, ['Filtro spazi', 'Filtro tolta']]);
    const page = await list(`q=Filtro&email=missing&kind=${kindOf}&limit=1&offset=1`);
    expect([page.total, page.items.map((i) => i.name)]).toEqual([2, ['Filtro tolta']]);
    const all = await h.db.execute<{ n: number }>(sql`select count(*)::int as n from ${table} where organization_id = ${h.organizationA} and btrim(coalesce(email, '')) = ''`);
    expect((await list('email=missing')).total).toBe(all[0]?.n);
    expect(await api(`/${kind}?email=presente`)).toMatchObject({ status: 400, body: { field: 'email' } });
  });
});
