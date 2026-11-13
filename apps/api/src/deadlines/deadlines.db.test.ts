import type {
  ClientResponse,
  ContractDetailResponse,
  ContractResponse,
  DeadlineResponse,
  DeadlineSummaryResponse,
  ErrorResponse,
  ListResponse,
} from '@iconweave/contracts';
import { schema } from '@iconweave/database';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, missingId, NOW, startHarness } from '../testing/crm-harness.js';

// Scadenzario via HTTP, su PostgreSQL reale, con l'orologio sostituito.

let h: Harness;
let api: Api;
let client: ClientResponse;

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
  client = (await api<ClientResponse>('/clients', { body: { kind: 'company', name: 'Cliente scadenze' } })).body;
});

afterEach(async () => {
  await h.resetNow();
});

afterAll(async () => {
  await h?.close();
});

async function manual(body: Record<string, unknown>, session?: string): Promise<DeadlineResponse> {
  const reply = await api<DeadlineResponse>('/deadlines', { body, ...(session ? { session } : {}) });
  expect(reply.status, JSON.stringify(reply.body)).toBe(201);
  return reply.body;
}

const get = async (id: string) => (await api<DeadlineResponse>(`/deadlines/${id}`)).body;
const list = async (query: string, session?: string) =>
  (await api<ListResponse<DeadlineResponse>>(`/deadlines?${query}`, session ? { session } : {})).body;

async function activeContract(body: Record<string, unknown> = {}): Promise<ContractDetailResponse> {
  const reply = await api<ContractResponse>('/contracts', {
    body: {
      clientId: client.id,
      code: `C-${crypto.randomUUID().slice(0, 8)}`,
      title: 'Contratto con scadenza',
      kind: 'recurring',
      status: 'active',
      signedOn: '2026-01-10',
      startsOn: '2026-01-10',
      endsOn: '2027-01-09',
      ...body,
    },
  });
  expect(reply.status, JSON.stringify(reply.body)).toBe(201);
  return (await api<ContractDetailResponse>(`/contracts/${reply.body.id}`)).body;
}

describe('accesso', () => {
  it('senza sessione ⇒ 401', async () => {
    const id = missingId();
    expect((await api('/deadlines', { session: null })).status).toBe(401);
    expect((await api('/deadlines/summary', { session: null })).status).toBe(401);
    expect((await api(`/deadlines/${id}`, { session: null })).status).toBe(401);
    expect((await api('/deadlines', { session: null, body: { title: 'X', dueOn: '2026-12-01' } })).status).toBe(401);
    expect((await api(`/deadlines/${id}`, { session: null, method: 'PATCH', body: { title: 'X' } })).status).toBe(401);
    expect((await api(`/deadlines/${id}/close`, { session: null, body: { evidence: 'X' } })).status).toBe(401);
    expect((await api(`/deadlines/${id}/cancel`, { session: null, body: {} })).status).toBe(401);
  });
});

describe('scadenze manuali', () => {
  it('nasce aperta, tipo manual, senza origine, preavviso predefinito 7 giorni', async () => {
    const deadline = await manual({ title: ' Rinnovo dominio ', dueOn: '2026-12-20' });
    expect(deadline).toMatchObject({
      kind: 'manual',
      title: 'Rinnovo dominio',
      dueOn: '2026-12-20',
      noticeDays: 7,
      noticeFrom: '2026-12-13',
      status: 'open',
      state: 'open',
      origin: null,
      ownerUserId: h.userA,
      closedAt: null,
      closedBy: null,
      closureEvidence: null,
      createdAt: NOW,
    });
    expect((await manual({ title: 'Con preavviso', dueOn: '2026-12-20', noticeDays: 0 })).noticeDays).toBe(0);
  });

  it('dati non validi ⇒ 400', async () => {
    const cases: Array<Record<string, unknown>> = [
      { title: 'X' },
      { title: 'X', dueOn: '20/12/2026' },
      { title: '', dueOn: '2026-12-20' },
      { title: 'X', dueOn: '2026-12-20', noticeDays: -1 },
      { title: 'X', dueOn: '2026-12-20', noticeDays: 1.5 },
      { title: 'X', dueOn: '2026-12-20', kind: 'f24' },
      { title: 'X', dueOn: '2026-12-20', originId: missingId() },
    ];
    for (const body of cases) expect((await api('/deadlines', { body })).status, JSON.stringify(body)).toBe(400);
  });

  it('modifica di titolo, data e preavviso', async () => {
    const deadline = await manual({ title: 'Da modificare', dueOn: '2026-12-20' });
    const reply = await api<DeadlineResponse>(`/deadlines/${deadline.id}`, {
      method: 'PATCH',
      body: { title: 'Modificata', dueOn: '2026-11-20', noticeDays: 10 },
    });
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({ title: 'Modificata', dueOn: '2026-11-20', noticeDays: 10, state: 'due_soon' });
    expect((await api(`/deadlines/${deadline.id}`, { method: 'PATCH', body: { kind: 'f24' } })).status).toBe(400);
  });
});

describe('stato calcolato con l\'orologio', () => {
  it('aperta → in scadenza → scaduta senza chiudersi; "oggi" è il giorno a Roma', async () => {
    const deadline = await manual({ title: 'Orologio', dueOn: '2026-11-30', noticeDays: 7 });
    expect(deadline.state).toBe('open');

    await h.setNow('2026-11-22T22:59:00Z'); // 22 novembre, 23:59 a Roma
    expect((await get(deadline.id)).state).toBe('open');
    await h.setNow('2026-11-22T23:00:00Z'); // 23 novembre, mezzanotte a Roma: primo giorno di preavviso
    expect((await get(deadline.id)).state).toBe('due_soon');
    await h.setNow('2026-11-30T22:59:00Z'); // 30 novembre, 23:59 a Roma: il giorno stesso è ancora in scadenza
    expect((await get(deadline.id)).state).toBe('due_soon');
    await h.setNow('2026-11-30T23:00:00Z'); // 1 dicembre a Roma, ancora 30 novembre in UTC
    const overdue = await get(deadline.id);
    expect(overdue).toMatchObject({ state: 'overdue', status: 'open', closedAt: null });

    await h.setNow('2027-03-01T09:00:00Z');
    expect((await get(deadline.id)).status).toBe('open');
  });
});

describe('chiusura e annullamento', () => {
  it('chiusura con evidenza obbligatoria: resta scritto chi e quando', async () => {
    const deadline = await manual({ title: 'Da chiudere', dueOn: '2026-11-01' });
    expect(deadline.state).toBe('overdue');
    expect((await api(`/deadlines/${deadline.id}/close`, { body: {} })).status).toBe(400);
    expect((await api(`/deadlines/${deadline.id}/close`, { body: { evidence: '   ' } })).status).toBe(400);

    await h.setNow('2026-11-14T10:00:00Z');
    const reply = await api<DeadlineResponse>(`/deadlines/${deadline.id}/close`, {
      body: { evidence: 'Rinnovo eseguito, ricevuta 123' },
    });
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({
      status: 'closed',
      state: 'closed',
      closedBy: h.userA,
      closedAt: '2026-11-14T10:00:00.000Z',
      closureEvidence: 'Rinnovo eseguito, ricevuta 123',
    });

    const again = await api<ErrorResponse>(`/deadlines/${deadline.id}/close`, { body: { evidence: 'Di nuovo' } });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('STATE_CONFLICT');
    expect((await api(`/deadlines/${deadline.id}`, { method: 'PATCH', body: { title: 'X' } })).status).toBe(409);
    expect((await api(`/deadlines/${deadline.id}/cancel`, { body: {} })).status).toBe(409);
  });

  it('annullamento di una manuale aperta; poi non si modifica né si chiude', async () => {
    const deadline = await manual({ title: 'Da annullare', dueOn: '2026-12-01' });
    const reply = await api<DeadlineResponse>(`/deadlines/${deadline.id}/cancel`, { body: {} });
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({ status: 'cancelled', state: 'cancelled' });
    expect((await api(`/deadlines/${deadline.id}/cancel`, { method: 'POST' })).status).toBe(409);
    expect((await api(`/deadlines/${deadline.id}/close`, { body: { evidence: 'X' } })).status).toBe(409);
  });

  it('scadenza derivata: non si modifica né si annulla da qui, ma si chiude con evidenza', async () => {
    const contract = await activeContract();
    const [derived] = contract.deadlines;
    if (!derived) throw new Error('manca la scadenza del contratto');
    expect(derived.kind).toBe('contract_renewal');

    const patch = await api<ErrorResponse>(`/deadlines/${derived.id}`, { method: 'PATCH', body: { dueOn: '2027-02-01' } });
    expect(patch.status).toBe(409);
    expect(patch.body.message).toMatch(/record di origine/);
    expect((await api(`/deadlines/${derived.id}/cancel`, { body: {} })).status).toBe(409);

    const closed = await api<DeadlineResponse>(`/deadlines/${derived.id}/close`, { body: { evidence: 'Rinnovo firmato' } });
    expect(closed.status).toBe(200);
    expect(closed.body.status).toBe('closed');

    // rifare la stessa scrittura sul contratto non riapre né duplica la scadenza chiusa
    await api(`/contracts/${contract.id}`, { method: 'PATCH', body: { title: 'Contratto rinominato' } });
    const detail = (await api<ContractDetailResponse>(`/contracts/${contract.id}`)).body;
    expect(detail.deadlines.map((d) => [d.dueOn, d.status])).toEqual([['2027-01-09', 'closed']]);
  });

  it('elenco e chiusura valgono per qualsiasi tipo, anche quelli non ancora generati dall\'API', async () => {
    const originId = missingId();
    const [row] = await h.db
      .insert(schema.deadlines)
      .values({
        organizationId: h.organizationA,
        kind: 'invoice_collection',
        title: 'Incasso fattura 12/2026',
        dueOn: '2026-12-31',
        originTable: 'invoices',
        originId,
        noticeDays: 10,
      })
      .returning();
    if (!row) throw new Error('inserimento fallito');
    const found = await list('kind=invoice_collection');
    expect(found.items).toHaveLength(1);
    expect(found.items[0]?.origin).toEqual({
      table: 'invoices',
      id: originId,
      found: false,
      label: null,
      status: null,
      counterparty: null,
      amount: null,
      currency: null,
    });
    expect((await api(`/deadlines/${row.id}`, { method: 'PATCH', body: { title: 'X' } })).status).toBe(409);
    const closed = await api<DeadlineResponse>(`/deadlines/${row.id}/close`, { body: { evidence: 'Incasso del 31/12' } });
    expect(closed.body).toMatchObject({ status: 'closed', kind: 'invoice_collection' });
  });
});

describe('elenco e riepilogo', () => {
  // Azienda B: dati propri, così i conteggi non dipendono dalle altre prove.
  const b = () => h.sessionB;

  it('viste, filtri, ordine per data e riepilogo per stato calcolato', async () => {
    const overdue = await manual({ title: 'Vista scaduta', dueOn: '2026-11-10' }, b());
    const today = await manual({ title: 'Vista oggi', dueOn: '2026-11-13', noticeDays: 0 }, b());
    const soon = await manual({ title: 'Vista in scadenza', dueOn: '2026-11-18' }, b());
    const later = await manual({ title: 'Vista lontana', dueOn: '2027-02-01' }, b());
    const closed = await manual({ title: 'Vista chiusa', dueOn: '2026-11-05' }, b());
    await api(`/deadlines/${closed.id}/close`, { body: { evidence: 'Fatto' }, session: b() });
    const cancelled = await manual({ title: 'Vista annullata', dueOn: '2026-11-20' }, b());
    await api(`/deadlines/${cancelled.id}/cancel`, { body: {}, session: b() });

    const ids = (page: ListResponse<DeadlineResponse>) => page.items.map((d) => d.id);
    expect(ids(await list('', b()))).toEqual([overdue.id, today.id, soon.id, later.id]);
    expect(ids(await list('view=open', b()))).toEqual([overdue.id, today.id, soon.id, later.id]);
    expect(ids(await list('view=upcoming', b()))).toEqual([today.id, soon.id, later.id]);
    expect(ids(await list('view=due_soon', b()))).toEqual([today.id, soon.id]);
    expect(ids(await list('view=overdue', b()))).toEqual([overdue.id]);
    expect(ids(await list('view=closed', b()))).toEqual([closed.id]);
    expect(ids(await list('view=cancelled', b()))).toEqual([cancelled.id]);
    expect(ids(await list('view=all', b()))).toEqual([closed.id, overdue.id, today.id, soon.id, cancelled.id, later.id]);
    expect((await list('view=all', b())).items.map((d) => d.state)).toEqual([
      'closed',
      'overdue',
      'due_soon',
      'due_soon',
      'cancelled',
      'open',
    ]);
    expect(ids(await list('view=all&from=2026-11-13&to=2026-11-20', b()))).toEqual([today.id, soon.id, cancelled.id]);
    expect(ids(await list('view=all&kind=f24', b()))).toEqual([]);
    expect(ids(await list('q=lontana', b()))).toEqual([later.id]);

    const page = await list('view=all&limit=2&offset=2', b());
    expect(page).toMatchObject({ total: 6, limit: 2, offset: 2 });
    expect(ids(page)).toEqual([today.id, soon.id]);

    const summary = await api<DeadlineSummaryResponse>('/deadlines/summary', { session: b() });
    expect(summary.status).toBe(200);
    expect(summary.body).toEqual({
      today: '2026-11-13',
      counts: { open: 1, due_soon: 2, overdue: 1, closed: 1, cancelled: 1 },
    });
    expect((await api<DeadlineSummaryResponse>('/deadlines/summary?kind=f24', { session: b() })).body.counts).toEqual({
      open: 0,
      due_soon: 0,
      overdue: 0,
      closed: 0,
      cancelled: 0,
    });

    // con il tempo i conteggi cambiano senza che nulla si chiuda da solo
    await h.setNow('2026-11-19T09:00:00Z');
    expect((await api<DeadlineSummaryResponse>('/deadlines/summary', { session: b() })).body).toEqual({
      today: '2026-11-19',
      counts: { open: 1, due_soon: 0, overdue: 3, closed: 1, cancelled: 1 },
    });
  });

  it('parametri non validi ⇒ 400', async () => {
    for (const query of ['view=scadute', 'kind=altro', 'from=13/11/2026', 'from=2026-12-01&to=2026-11-01', 'limit=0']) {
      expect((await api(`/deadlines?${query}`)).status, query).toBe(400);
    }
    expect((await api('/deadlines/summary?kind=altro')).status).toBe(400);
  });

  it('dati essenziali del record di origine', async () => {
    const contract = await activeContract({ title: 'Assistenza annuale', totalAmount: '1200' });
    const found = await list(`view=all&kind=contract_renewal&q=${encodeURIComponent(contract.code)}`);
    expect(found.items).toHaveLength(1);
    expect(found.items[0]?.origin).toEqual({
      table: 'contracts',
      id: contract.id,
      found: true,
      label: `${contract.code} · Assistenza annuale`,
      status: 'active',
      counterparty: 'Cliente scadenze',
      amount: '1200.00',
      currency: 'EUR',
    });
  });
});

describe('isolamento', () => {
  it('le scadenze dell\'altra azienda non compaiono e rispondono 404', async () => {
    const other = await manual({ title: 'Scadenza di B', dueOn: '2026-12-01' }, h.sessionB);
    expect((await list('view=all&limit=100')).items.map((d) => d.title)).not.toContain('Scadenza di B');
    for (const id of [other.id, missingId(), '123']) {
      expect((await api(`/deadlines/${id}`)).status).toBe(404);
      expect((await api(`/deadlines/${id}`, { method: 'PATCH', body: { title: 'X' } })).status).toBe(404);
      expect((await api(`/deadlines/${id}/close`, { body: { evidence: 'X' } })).status).toBe(404);
      expect((await api(`/deadlines/${id}/cancel`, { body: {} })).status).toBe(404);
    }
    expect((await api<DeadlineResponse>(`/deadlines/${other.id}`, { session: h.sessionB })).body.status).toBe('open');
  });
});
