import { randomUUID } from 'node:crypto';
import type {
  BankAccountResponse,
  BankStatementUploadResponse,
  BankTransactionListResponse,
  CategoryVatRateResponse,
  CategoryVatRatesResponse,
  ErrorResponse,
  ManagementAccountsResponse,
} from '@iconweave/contracts';
import { sql } from '@iconweave/database';
import { camt053Xml, FIXTURE_IBANS } from '@iconweave/integrations/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, missingId, startHarness } from '../testing/crm-harness.js';

// Bilancio gestionale, puntata 60, via HTTP su PostgreSQL reale: competenza e cassa sugli stessi dati (incasso abbinato,
// spesa classificata con l'imponibile presunto, aliquota della categoria cambiata a versioni), copertura e saldi dal
// caricamento CAMT.053, crediti aperti, anno non valido ⇒ 400 col campo, CSV (BOM, separatore, protezione dalle formule,
// niente IBAN né controparti), altra azienda ⇒ 404 o niente dati. Orologio dell'API al 13/11/2026. Dati inventati.

let h: Harness;
let api: Api;
const categories: Record<string, string> = {};
const tx = new Map<string, string>();

const entry = (amount: string, remittance: string, counterpartyName: string) => ({
  amount: amount.replace('-', ''),
  indicator: amount.startsWith('-') ? ('DBIT' as const) : ('CRDT' as const),
  remittance: [remittance],
  counterpartyName,
  bookingDate: '2026-10-15',
  accountServicerRef: `REF-${randomUUID().slice(0, 8)}`,
});

async function upload(xml: string): Promise<{ status: number; body: BankStatementUploadResponse & ErrorResponse }> {
  const response = await fetch(`${h.baseUrl}/api/v1/bank-statements`, {
    method: 'POST',
    headers: { 'content-type': 'application/xml', cookie: `iw_session=${h.sessionA}`, 'x-file-name': 'estratto.xml' },
    body: xml,
  });
  return { status: response.status, body: (await response.json()) as never };
}

const read = (query = '?year=2026', session?: string) => api<ManagementAccountsResponse & ErrorResponse>(`/management-accounts${query}`, session ? { session } : {});
const line = (body: ManagementAccountsResponse, key: string) => body.cash.lines.find((item) => item.key === key);

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
  await api<BankAccountResponse>('/bank-accounts', { body: { name: 'Conto principale', iban: FIXTURE_IBANS.it } });
  for (const name of ['Servizi', '=SOMMA(A1)']) {
    const [row] = await h.db.execute<{ id: string }>(sql`
      insert into fic_expense_categories (organization_id, name) values (${h.organizationA}, ${name}) returning id`);
    categories[name] = row?.id as string;
  }
  const entries = [entry('1220.00', 'Saldo fattura 7', 'Cliente Rossi Srl'), entry('-61.00', 'Hosting', 'Hosting Srl'), entry('-12.20', 'Varie', 'Ditta')];
  const result = await upload(camt053Xml({ statements: [{ iban: FIXTURE_IBANS.it, opening: '1000.00', closing: '2146.80', entries }] }));
  expect(result.status, JSON.stringify(result.body)).toBe(201);
  const list = await api<BankTransactionListResponse>('/bank-transactions?limit=100');
  for (const item of list.body.items) tx.set(item.remittance ?? '', item.id);

  const [client] = await h.db.execute<{ id: string }>(sql`
    insert into clients (organization_id, kind, name) values (${h.organizationA}, 'company', 'Cliente Rossi Srl') returning id`);
  const [invoice] = await h.db.execute<{ id: string }>(sql`
    insert into invoices (organization_id, direction, document_type, fic_document_id, number, issue_date, client_id,
      net_amount, vat_amount, total_amount, source_hash)
    values (${h.organizationA}, 'issued', 'invoice', ${randomUUID()}, '7', '2026-10-01', ${client?.id}, '1000.00', '220.00', '1220.00', 'h')
    returning id`);
  const [first] = await h.db.execute<{ id: string }>(sql`
    insert into invoice_payments (organization_id, invoice_id, fic_payment_id, due_date, amount, status, source_hash)
    values (${h.organizationA}, ${invoice?.id}, ${randomUUID()}, '2026-10-10', '1220.00', 'not_paid', 'h') returning id`);
  // una seconda fattura aperta e scaduta: credito verso il cliente
  const [open] = await h.db.execute<{ id: string }>(sql`
    insert into invoices (organization_id, direction, document_type, fic_document_id, number, issue_date, client_id,
      net_amount, vat_amount, total_amount, source_hash)
    values (${h.organizationA}, 'issued', 'invoice', ${randomUUID()}, '8', '2026-10-20', ${client?.id}, '100.00', '22.00', '122.00', 'h')
    returning id`);
  await h.db.execute(sql`
    insert into invoice_payments (organization_id, invoice_id, fic_payment_id, due_date, amount, status, source_hash)
    values (${h.organizationA}, ${open?.id}, ${randomUUID()}, '2026-11-01', '122.00', 'not_paid', 'h')`);
  await h.db.transaction(async (trx) => {
    const [match] = await trx.execute<{ id: string }>(sql`
      insert into payment_matches (organization_id, confirmed_by) values (${h.organizationA}, ${h.userA}) returning id`);
    await trx.execute(sql`
      insert into payment_match_allocations (organization_id, match_id, bank_transaction_id, invoice_payment_id, amount, currency)
      values (${h.organizationA}, ${match?.id}, ${tx.get('Saldo fattura 7')}, ${first?.id}, '1220.00', 'EUR')`);
  });
  // poi l'importazione da Fatture in Cloud la legge pagata: i residui vengono da Fatture in Cloud
  await h.db.execute(sql`update invoice_payments set status = 'paid', paid_on = '2026-10-15' where id = ${first?.id}`);
  const classify = await api(`/bank-transactions/${tx.get('Hosting')}/classification`, {
    body: { outcome: 'expense', categoryId: categories.Servizi, expectedVersion: 0 },
  });
  expect(classify.status, JSON.stringify(classify.body)).toBe(200);
  const formula = await api(`/bank-transactions/${tx.get('Varie')}/classification`, {
    body: { outcome: 'expense', categoryId: categories['=SOMMA(A1)'], expectedVersion: 0 },
  });
  expect(formula.status, JSON.stringify(formula.body)).toBe(200);
});

afterAll(async () => {
  await h?.close();
});

describe('GET /management-accounts', () => {
  it('competenza e cassa dagli stessi dati, senza doppioni; imponibile presunto al 22%', async () => {
    const { status, body } = await read();
    expect(status, JSON.stringify(body)).toBe(200);
    expect(body).toMatchObject({ year: 2026, currentYear: 2026, today: '2026-11-13', disclaimer: 'Bilancio gestionale, non civilistico', currency: 'EUR' });
    expect(body.competence.revenue.months[9]).toBe('1100.00');
    // 61 / 1,22 = 50; 12,20 / 1,22 = 10
    expect(body.competence.costs.total).toBe('60.00');
    expect(body.competence.presumed).toMatchObject({ lines: 2, defaultRate: 2, ownerRate: 0 });
    expect(body.competence.result.total).toBe('1040.00');
    expect(line(body, 'matched_issued')?.total).toBe('1220.00');
    expect(line(body, 'expense')?.total).toBe('73.20');
    expect(body.cash.net.total).toBe('1146.80');
    expect(body.unclassifiedOutflows.total).toBe('0.00');
  });

  it('copertura e saldi a fine mese dal caricamento; mesi senza estratto detti, mai zero', async () => {
    const { body } = await read();
    const [account] = body.accounts;
    expect(account?.coverage[9]).toBe('covered');
    expect(account?.coverage[7]).toBe('none');
    expect(account?.coverage[11]).toBe('future');
    expect(account?.balances[9]).toMatchObject({ balance: '2146.80', reason: null });
    expect(account?.balances[8]).toMatchObject({ balance: '1000.00', reason: null });
    expect(account?.balances[7]).toEqual({ balance: null, reason: 'NO_COVERING_STATEMENT', importId: null });
    expect(account?.balances[10]).toEqual({ balance: null, reason: 'MONTH_NOT_ENDED', importId: null });
    expect(body.totalBalances[9]).toMatchObject({ balance: '2146.80', missingAccountIds: [] });
    expect(body.coverage[9]).toBe('covered');
  });

  it('crediti aperti oggi e confronto con l’anno prima (base zero ⇒ variazione nulla)', async () => {
    const { body } = await read();
    expect(body.open.receivables).toMatchObject({ open: '122.00', overdue: '122.00', documents: 1, overdueDocuments: 1 });
    expect(body.open.payables).toMatchObject({ open: '0.00', documents: 0 });
    const revenue = body.comparison.rows.find((row) => row.key === 'revenue');
    expect(revenue).toEqual({ key: 'revenue', current: '1100.00', previous: '0.00', difference: '1100.00', change: { value: null, reason: 'NON_POSITIVE_BASE' } });
    expect(body.comparison.previousYear).toBe(2025);
  });

  it('anno predefinito quello in corso a Roma; anno fuori intervallo ⇒ 400 col campo', async () => {
    expect((await read('')).body.year).toBe(2026);
    const bad = await read('?year=1999');
    expect(bad.status).toBe(400);
    expect(bad.body.field).toBe('year');
    expect((await read('?year=26')).status).toBe(400);
  });

  it('altra azienda: nessun dato di A', async () => {
    const { status, body } = await read('?year=2026', h.sessionB);
    expect(status).toBe(200);
    expect(body.competence.revenue.total).toBe('0.00');
    expect(body.cash.movements).toBe(0);
    expect(body.accounts).toEqual([]);
  });

  it('senza sessione ⇒ 401', async () => {
    expect((await api('/management-accounts', { session: null })).status).toBe(401);
  });
});

describe('aliquota presunta per categoria', () => {
  it('predefinita 22% «presunta», poi versioni in fila; il bilancio la usa', async () => {
    const before = await api<CategoryVatRateResponse & ErrorResponse>(`/expenses/categories/${categories.Servizi}/vat-rate`);
    expect(before.status).toBe(200);
    expect(before.body).toMatchObject({ version: 0, vatRate: '22', source: 'default', current: null, history: [] });

    const invalid = await api<ErrorResponse>(`/expenses/categories/${categories.Servizi}/vat-rate`, { method: 'PUT', body: { vatRate: '21', expectedVersion: 0 } });
    expect(invalid.status).toBe(422);
    expect(invalid.body).toMatchObject({ code: 'EXPENSE_VAT_RATE_INVALID', field: 'vatRate' });
    const missing = await api<ErrorResponse>(`/expenses/categories/${categories.Servizi}/vat-rate`, { method: 'PUT', body: { vatRate: '0' } });
    expect(missing.status).toBe(400);

    const saved = await api<CategoryVatRateResponse>(`/expenses/categories/${categories.Servizi}/vat-rate`, {
      method: 'PUT',
      body: { vatRate: '0', reason: 'Servizi esenti', expectedVersion: 0 },
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body).toMatchObject({ version: 1, vatRate: '0', source: 'owner', current: { reason: 'Servizi esenti', createdBy: h.userA } });

    const conflict = await api<ErrorResponse>(`/expenses/categories/${categories.Servizi}/vat-rate`, { method: 'PUT', body: { vatRate: '10', expectedVersion: 0 } });
    expect(conflict.status).toBe(409);
    expect(conflict.body).toMatchObject({ code: 'EXPENSE_VAT_RATE_VERSION_CONFLICT', field: 'expectedVersion' });

    const list = await api<CategoryVatRatesResponse>('/expenses/categories/vat-rates');
    expect(list.body.items.find((item) => item.categoryId === categories.Servizi)).toMatchObject({ vatRate: '0', version: 1 });
    expect(list.body).toMatchObject({ defaultRate: '22', feeRate: '0' });

    const { body } = await read();
    // 61 al 0% + 12,20 al 22% = 71
    expect(body.competence.costs.total).toBe('71.00');
    expect(body.competence.presumed).toMatchObject({ ownerRate: 1, defaultRate: 1 });
  });

  it('altra azienda o identificativo non valido ⇒ 404', async () => {
    expect((await api(`/expenses/categories/${categories.Servizi}/vat-rate`, { session: h.sessionB })).status).toBe(404);
    expect((await api(`/expenses/categories/${categories.Servizi}/vat-rate`, { method: 'PUT', session: h.sessionB, body: { vatRate: '10', expectedVersion: 1 } })).status).toBe(404);
    expect((await api(`/expenses/categories/${missingId()}/vat-rate`)).status).toBe(404);
    expect((await api('/expenses/categories/abc/vat-rate')).status).toBe(404);
    const listB = await api<CategoryVatRatesResponse>('/expenses/categories/vat-rates', { session: h.sessionB });
    expect(listB.body.items).toEqual([]);
  });
});

describe('GET /management-accounts/export.csv', () => {
  it('BOM, separatore, virgola decimale, avvertenza; formule protette; niente IBAN né controparti', async () => {
    const response = await h.raw('/management-accounts/export.csv?year=2026');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toMatch(/^text\/csv; charset=utf-8/);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('content-disposition')).toBe('attachment; filename="bilancio-gestionale-2026.csv"');
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = new TextDecoder().decode(bytes.slice(3));
    expect(text.split('\r\n')[0]).toBe('"Bilancio gestionale, non civilistico"');
    expect(text).toContain('"Anno";2026');
    expect(text).toContain('"Generato il";"13/11/2026 09:00"');
    expect(text).toMatch(/"Entrate · Incassi abbinati a fatture emesse"(;0,00){9};1220,00;0,00;0,00;1220,00/);
    expect(text).toContain('"Uscite · Spese · =SOMMA(A1)"');
    expect(text).toContain('"Costi · =SOMMA(A1)"');
    expect(text).not.toMatch(/(^|;)"?[=+@]/m);
    expect(text).not.toContain(FIXTURE_IBANS.it);
    expect(text).not.toContain('Rossi');
    expect(text).not.toContain('Hosting Srl');
  });

  it('anno non valido ⇒ 400; senza sessione ⇒ 401; altra azienda ⇒ solo i suoi dati', async () => {
    expect((await h.raw('/management-accounts/export.csv?year=3000')).status).toBe(400);
    expect((await h.raw('/management-accounts/export.csv', { session: null })).status).toBe(401);
    const other = await (await h.raw('/management-accounts/export.csv?year=2026', { session: h.sessionB })).text();
    expect(other).not.toContain('SOMMA');
  });
});
