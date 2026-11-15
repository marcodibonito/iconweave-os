import { type ErrorResponse, type ListResponse, MAX_LIMIT } from '@iconweave/contracts';
import { schema } from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, startHarness } from '../testing/crm-harness.js';

// Tetto degli elenchi (MAX_LIMIT, ciò che l'interfaccia chiede per «tutti»), su PostgreSQL reale: al tetto l'elenco
// restituisce tutto con il totale giusto e nello stesso ordine delle pagine piccole; oltre il tetto ⇒ 400 con `field`.

let h: Harness;
let api: Api;

const CLIENTS = MAX_LIMIT + 5;
const DEADLINES = 130;
const LEADS = 125;

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
  const pad = (n: number) => String(n).padStart(4, '0');
  // Righe inserite direttamente: più del tetto per i clienti, più di 120 per scadenze e lead.
  await h.db.insert(schema.clients).values(
    Array.from({ length: CLIENTS }, (_, i) => ({ organizationId: h.organizationA, kind: 'company', name: `Tetto ${pad(i)}` })),
  );
  // Un cliente dell'altra azienda: non entra mai nel conteggio.
  await h.db.insert(schema.clients).values({ organizationId: h.organizationB, kind: 'company', name: 'Tetto B' });
  await h.db.insert(schema.deadlines).values(
    Array.from({ length: DEADLINES }, (_, i) => ({
      organizationId: h.organizationA,
      kind: 'manual',
      title: `Scadenza tetto ${pad(i)}`,
      // date ripetute: l'ordine a parità di data viene da creazione e identificativo
      dueOn: `2027-0${(i % 9) + 1}-1${i % 10}`,
    })),
  );
  for (let i = 0; i < LEADS; i++) {
    const reply = await api('/leads', { body: { legalBasis: 'Richiesta dal sito', contactName: `Lead tetto ${pad(i)}` } });
    expect(reply.status, JSON.stringify(reply.body)).toBe(201);
  }
}, 120_000);

afterAll(async () => {
  await h?.close();
});

/** Tutte le righe lette a pagine della dimensione indicata, nell'ordine dell'API. */
async function readInPages(path: string, size: number): Promise<{ ids: string[]; totals: number[] }> {
  const ids: string[] = [];
  const totals: number[] = [];
  for (let offset = 0; ; offset += size) {
    const reply = await api<ListResponse<{ id: string }>>(`${path}&limit=${size}&offset=${offset}`);
    expect(reply.status, JSON.stringify(reply.body)).toBe(200);
    totals.push(reply.body.total);
    ids.push(...reply.body.items.map((item) => item.id));
    if (reply.body.items.length < size) break;
  }
  return { ids, totals };
}

describe('limit al tetto', () => {
  it.each([
    ['scadenze', '/deadlines?view=open&q=tetto', DEADLINES],
    ['lead', '/leads?q=tetto', LEADS],
  ])('%s: limit=MAX_LIMIT restituisce tutte le righe, con il totale giusto e lo stesso ordine delle pagine da 25 e da 50', async (_name, path, count) => {
    const all = await api<ListResponse<{ id: string }>>(`${path}&limit=${MAX_LIMIT}&offset=0`);
    expect(all.status).toBe(200);
    expect(all.body).toMatchObject({ total: count, limit: MAX_LIMIT, offset: 0 });
    expect(all.body.items).toHaveLength(count);
    for (const size of [25, 50]) {
      const paged = await readInPages(path, size);
      expect(paged.ids).toEqual(all.body.items.map((item) => item.id));
      expect(new Set(paged.totals)).toEqual(new Set([count]));
    }
  });

  it('clienti: più righe del tetto ⇒ la prima pagina ne dà MAX_LIMIT, il totale è quello vero e la seconda il resto', async () => {
    const first = await api<ListResponse<{ id: string; name: string }>>(`/clients?q=tetto&limit=${MAX_LIMIT}&offset=0`);
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ total: CLIENTS, limit: MAX_LIMIT, offset: 0 });
    expect(first.body.items).toHaveLength(MAX_LIMIT);
    const second = await api<ListResponse<{ id: string; name: string }>>(`/clients?q=tetto&limit=${MAX_LIMIT}&offset=${MAX_LIMIT}`);
    expect(second.body).toMatchObject({ total: CLIENTS, offset: MAX_LIMIT });
    expect(second.body.items.map((client) => client.name)).toEqual(['Tetto 1000', 'Tetto 1001', 'Tetto 1002', 'Tetto 1003', 'Tetto 1004']);
    const paged = await readInPages('/clients?q=tetto', 100);
    expect(paged.ids).toEqual([...first.body.items, ...second.body.items].map((client) => client.id));
    expect(new Set(paged.totals)).toEqual(new Set([CLIENTS]));
  });
});

describe('oltre il tetto', () => {
  it.each(['/clients', '/deadlines', '/leads', '/invoices', '/approvals', '/audit-events', '/ledger', '/commissions'])(
    '%s?limit=MAX_LIMIT+1 ⇒ 400 REQUEST_INVALID con field limit',
    async (path) => {
      const reply = await api<ErrorResponse>(`${path}?limit=${MAX_LIMIT + 1}`);
      expect(reply.status).toBe(400);
      expect(reply.body).toMatchObject({ code: 'REQUEST_INVALID', field: 'limit', message: `limit: al massimo ${MAX_LIMIT}` });
    },
  );

  it('un parametro sconosciuto resta un 400 senza campo; il corpo non valido resta come prima', async () => {
    const unknown = await api<ErrorResponse>('/clients?colore=verde');
    expect(unknown.status).toBe(400);
    expect(unknown.body.code).toBe('REQUEST_INVALID');
    const body = await api<ErrorResponse>('/clients', { body: { kind: 'company', name: '', postalCode: '1' } });
    expect(body.status).toBe(400);
    expect(body.body).toMatchObject({ code: 'REQUEST_INVALID', message: 'Richiesta non valida.' });
    expect(body.body).not.toHaveProperty('field');
  });
});
