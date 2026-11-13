import type { ErrorResponse, ListResponse, TaxPaymentDetailResponse, TaxPaymentResponse } from '@iconweave/contracts';
import { schema } from '@iconweave/database';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, missingId, NOW, startHarness } from '../testing/crm-harness.js';

// F24 via HTTP, su PostgreSQL reale: inserimento manuale, pagamento con quietanza, annullamento, conferma della bozza.

let h: Harness;
let api: Api;

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
});

afterEach(async () => {
  await h.resetNow();
});

afterAll(async () => {
  await h?.close();
});

const f24 = (body: Record<string, unknown> = {}) => ({
  title: 'IVA ottobre 2026',
  referenceYear: 2026,
  referencePeriod: '10',
  dueOn: '2026-11-16',
  amount: '1834.27',
  ...body,
});

async function create(body: Record<string, unknown> = {}, session?: string): Promise<TaxPaymentResponse> {
  const reply = await api<TaxPaymentResponse>('/tax-payments', { body: f24(body), ...(session ? { session } : {}) });
  expect(reply.status, JSON.stringify(reply.body)).toBe(201);
  return reply.body;
}

const detail = async (id: string) => (await api<TaxPaymentDetailResponse>(`/tax-payments/${id}`)).body;
const deadlines = async (id: string) => (await detail(id)).deadlines.map((d) => [d.dueOn, d.status]);
const pay = (id: string, body: Record<string, unknown>) =>
  api<TaxPaymentResponse & ErrorResponse>(`/tax-payments/${id}/pay`, { body });
const post = (id: string, name: string) =>
  api<TaxPaymentResponse & ErrorResponse>(`/tax-payments/${id}/${name}`, { method: 'POST' });
const patch = (id: string, body: Record<string, unknown>) =>
  api<TaxPaymentResponse & ErrorResponse>(`/tax-payments/${id}`, { method: 'PATCH', body });

async function draftFromEmail(organizationId = h.organizationA): Promise<string> {
  const [row] = await h.db
    .insert(schema.taxPayments)
    .values({
      organizationId,
      title: 'Bozza da email',
      referenceYear: 2026,
      dueOn: '2026-12-16',
      amount: '500.00',
      source: 'email',
      sourceRef: `msg-${crypto.randomUUID()}`,
      documentChecksum: 'sha256:f24',
    })
    .returning();
  if (!row) throw new Error('inserimento fallito');
  return row.id;
}

describe('F24', () => {
  it('senza sessione ⇒ 401', async () => {
    const id = missingId();
    expect((await api('/tax-payments', { session: null })).status).toBe(401);
    expect((await api('/tax-payments', { session: null, body: f24() })).status).toBe(401);
    expect((await api(`/tax-payments/${id}`, { session: null })).status).toBe(401);
    expect((await api(`/tax-payments/${id}`, { session: null, method: 'PATCH', body: { title: 'X' } })).status).toBe(401);
    expect((await api(`/tax-payments/${id}/pay`, { session: null, body: { paidOn: '2026-11-13', receiptRef: 'Q' } })).status).toBe(
      401,
    );
    expect((await api(`/tax-payments/${id}/cancel`, { session: null, method: 'POST' })).status).toBe(401);
    expect((await api(`/tax-payments/${id}/confirm`, { session: null, method: 'POST' })).status).toBe(401);
  });

  it('inserimento manuale: source manual, da pagare, scadenza f24 con preavviso 7 giorni', async () => {
    const tax = await create({ title: ' IVA ottobre 2026 ', documentRef: 'drive://f24/ottobre.pdf', note: 'dal commercialista' });
    expect(tax).toMatchObject({
      form: 'f24',
      title: 'IVA ottobre 2026',
      referenceYear: 2026,
      referencePeriod: '10',
      dueOn: '2026-11-16',
      amount: '1834.27',
      currency: 'EUR',
      documentRef: 'drive://f24/ottobre.pdf',
      source: 'manual',
      sourceRef: null,
      status: 'to_pay',
      paidOn: null,
      receiptRef: null,
      confirmedBy: null,
      note: 'dal commercialista',
      createdAt: NOW,
    });
    const shown = await detail(tax.id);
    expect(shown.deadlines).toHaveLength(1);
    expect(shown.deadlines[0]).toMatchObject({
      kind: 'f24',
      dueOn: '2026-11-16',
      noticeDays: 7,
      state: 'due_soon',
      title: 'F24 · IVA ottobre 2026',
      origin: { table: 'tax_payments', id: tax.id, found: true, label: 'IVA ottobre 2026', status: 'to_pay', amount: '1834.27' },
    });
  });

  it('dati non validi ⇒ 400; l\'API non crea bozze né F24 da email', async () => {
    const cases: Array<Record<string, unknown>> = [
      f24({ amount: 1834.27 }),
      f24({ amount: '1.834,27' }),
      f24({ dueOn: '16/11/2026' }),
      f24({ referenceYear: '2026' }),
      f24({ title: '' }),
      f24({ status: 'draft' }),
      f24({ source: 'email' }),
      f24({ confirmedBy: h.userA }),
    ];
    for (const body of cases) expect((await api('/tax-payments', { body })).status, JSON.stringify(body)).toBe(400);
  });

  it('modifica finché non è pagato: la scadenza segue data e titolo', async () => {
    const tax = await create();
    const moved = await patch(tax.id, { dueOn: '2026-12-16', title: 'IVA ottobre (corretto)', amount: '1900' });
    expect(moved.status).toBe(200);
    expect(moved.body).toMatchObject({ dueOn: '2026-12-16', amount: '1900.00' });
    await patch(tax.id, { dueOn: '2026-12-16' });
    const shown = await detail(tax.id);
    expect(shown.deadlines.map((d) => [d.dueOn, d.status, d.title])).toEqual([
      ['2026-11-16', 'cancelled', 'F24 · IVA ottobre 2026'],
      ['2026-12-16', 'open', 'F24 · IVA ottobre (corretto)'],
    ]);
    expect((await patch(tax.id, { status: 'paid' })).status).toBe(400);
    expect((await patch(tax.id, { source: 'email' })).status).toBe(400);
  });

  it('pagato: data e quietanza obbligatorie; la scadenza si chiude con la quietanza come evidenza', async () => {
    const tax = await create();
    expect((await pay(tax.id, { paidOn: '2026-11-13' })).status).toBe(400);
    expect((await pay(tax.id, { receiptRef: 'Q-1' })).status).toBe(400);
    expect((await pay(tax.id, { paidOn: '2026-11-13', receiptRef: '  ' })).status).toBe(400);
    const future = await pay(tax.id, { paidOn: '2026-11-14', receiptRef: 'Q-1' });
    expect(future.status).toBe(422);
    expect(future.body.field).toBe('paidOn');
    expect((await detail(tax.id)).status).toBe('to_pay');

    await h.setNow('2026-11-16T09:30:00Z');
    const paid = await pay(tax.id, { paidOn: '2026-11-16', receiptRef: 'Quietanza home banking 7781' });
    expect(paid.status).toBe(200);
    expect(paid.body).toMatchObject({
      status: 'paid',
      paidOn: '2026-11-16',
      receiptRef: 'Quietanza home banking 7781',
      confirmedBy: h.userA,
    });
    const shown = await detail(tax.id);
    expect(shown.deadlines).toHaveLength(1);
    expect(shown.deadlines[0]).toMatchObject({
      status: 'closed',
      state: 'closed',
      closedBy: h.userA,
      closedAt: '2026-11-16T09:30:00.000Z',
      closureEvidence: 'Quietanza: Quietanza home banking 7781',
    });

    const again = await pay(tax.id, { paidOn: '2026-11-16', receiptRef: 'Altra' });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('STATE_CONFLICT');
    expect((await patch(tax.id, { amount: '1' })).status).toBe(409);
    expect((await post(tax.id, 'cancel')).status).toBe(409);
    expect((await post(tax.id, 'confirm')).status).toBe(409);
  });

  it('pagamento in ritardo: la scadenza scaduta si chiude lo stesso', async () => {
    const tax = await create({ dueOn: '2026-10-16' });
    expect((await detail(tax.id)).deadlines[0]?.state).toBe('overdue');
    expect((await pay(tax.id, { paidOn: '2026-11-12', receiptRef: 'Ravvedimento 1' })).status).toBe(200);
    expect(await deadlines(tax.id)).toEqual([['2026-10-16', 'closed']]);
  });

  it('annullato: la scadenza si annulla; poi è finale', async () => {
    const tax = await create();
    const cancelled = await post(tax.id, 'cancel');
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.status).toBe('cancelled');
    expect(await deadlines(tax.id)).toEqual([['2026-11-16', 'cancelled']]);
    expect((await post(tax.id, 'cancel')).status).toBe(409);
    expect((await pay(tax.id, { paidOn: '2026-11-13', receiptRef: 'Q' })).status).toBe(409);
    expect((await patch(tax.id, { title: 'X' })).status).toBe(409);
  });

  it('bozza da email: nessuna scadenza finché non si conferma; la conferma è una sola', async () => {
    const id = await draftFromEmail();
    expect((await detail(id)).deadlines).toEqual([]);
    expect((await pay(id, { paidOn: '2026-11-13', receiptRef: 'Q' })).status).toBe(409);
    expect((await patch(id, { amount: '510' })).body.amount).toBe('510.00');
    expect((await detail(id)).deadlines).toEqual([]);

    const confirmed = await post(id, 'confirm');
    expect(confirmed.status).toBe(200);
    expect(confirmed.body).toMatchObject({ status: 'to_pay', source: 'email', amount: '510.00' });
    expect(await deadlines(id)).toEqual([['2026-12-16', 'open']]);
    expect((await post(id, 'confirm')).status).toBe(409);
    expect(await deadlines(id)).toHaveLength(1);

    const discarded = await draftFromEmail();
    expect((await post(discarded, 'cancel')).body.status).toBe('cancelled');
    expect((await detail(discarded)).deadlines).toEqual([]);
  });

  it('bozza da email senza importo o scadenza: la conferma si rifiuta finché non si completano; filtro per origine', async () => {
    const [row] = await h.db
      .insert(schema.taxPayments)
      .values({
        organizationId: h.organizationA,
        title: 'Bozza incompleta da email',
        referenceYear: 2026,
        dueOn: null,
        amount: null,
        source: 'email',
        sourceRef: `msg-${crypto.randomUUID()}`,
        documentRef: 'F24.pdf',
      })
      .returning();
    const id = row!.id;
    expect((await detail(id))).toMatchObject({ amount: null, dueOn: null, status: 'draft', deadlines: [] });
    const missingAmount = await post(id, 'confirm');
    expect(missingAmount.status).toBe(422);
    expect(missingAmount.body).toMatchObject({ code: 'DATA_INVALID', field: 'amount' });
    expect((await patch(id, { amount: '42.10' })).body.amount).toBe('42.10');
    const missingDue = await post(id, 'confirm');
    expect(missingDue.status).toBe(422);
    expect(missingDue.body).toMatchObject({ code: 'DATA_INVALID', field: 'dueOn' });
    expect((await detail(id)).status).toBe('draft');
    expect((await patch(id, { dueOn: '2026-12-16' })).body.dueOn).toBe('2026-12-16');
    expect((await detail(id)).deadlines).toEqual([]);
    expect((await post(id, 'confirm')).body).toMatchObject({ status: 'to_pay', amount: '42.10', dueOn: '2026-12-16' });
    expect(await deadlines(id)).toEqual([['2026-12-16', 'open']]);

    const fromEmail = await api<ListResponse<TaxPaymentResponse>>('/tax-payments?source=email&limit=100');
    expect(fromEmail.body.items.every((t) => t.source === 'email')).toBe(true);
    expect(fromEmail.body.items.map((t) => t.id)).toContain(id);
    const drafts = await api<ListResponse<TaxPaymentResponse>>('/tax-payments?source=email&status=draft&limit=100');
    expect(drafts.body.items.map((t) => t.id)).not.toContain(id);
    expect((await api('/tax-payments?source=posta')).status).toBe(400);
  });

  it('elenco con filtri per stato e anno, paginazione', async () => {
    await create({ title: 'Elenco 2025', referenceYear: 2025 });
    const paid = await create({ title: 'Elenco pagato' });
    await pay(paid.id, { paidOn: '2026-11-13', receiptRef: 'Q-elenco' });
    await create({ title: 'Elenco di B' }, h.sessionB);
    const titles = async (query: string) =>
      (await api<ListResponse<TaxPaymentResponse>>(`/tax-payments?q=elenco&${query}`)).body.items.map((t) => t.title).sort();
    expect(await titles('')).toEqual(['Elenco 2025', 'Elenco pagato']);
    expect(await titles('status=paid')).toEqual(['Elenco pagato']);
    expect(await titles('referenceYear=2025')).toEqual(['Elenco 2025']);
    const page = await api<ListResponse<TaxPaymentResponse>>('/tax-payments?q=elenco&limit=1');
    expect(page.body).toMatchObject({ total: 2, limit: 1, offset: 0 });
    expect((await api('/tax-payments?status=pagato')).status).toBe(400);
    expect((await api('/tax-payments?referenceYear=26')).status).toBe(400);
  });

  it('isolamento: F24 dell\'altra azienda non compaiono e rispondono 404', async () => {
    const other = await create({ title: 'F24 di B' }, h.sessionB);
    const draftB = await draftFromEmail(h.organizationB);
    const list = await api<ListResponse<TaxPaymentResponse>>('/tax-payments?limit=100');
    expect(list.body.items.map((t) => t.title)).not.toContain('F24 di B');
    for (const id of [other.id, draftB, missingId(), '123']) {
      expect((await api(`/tax-payments/${id}`)).status).toBe(404);
      expect((await patch(id, { title: 'X' })).status).toBe(404);
      expect((await pay(id, { paidOn: '2026-11-13', receiptRef: 'Q' })).status).toBe(404);
      expect((await post(id, 'cancel')).status).toBe(404);
      expect((await post(id, 'confirm')).status).toBe(404);
    }
    expect((await api<TaxPaymentResponse>(`/tax-payments/${other.id}`, { session: h.sessionB })).body.status).toBe('to_pay');
  });
});
