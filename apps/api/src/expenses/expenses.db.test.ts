import { randomUUID } from 'node:crypto';
import type {
  BankAccountResponse,
  BankStatementUploadResponse,
  BankTransactionClassificationResponse,
  BankTransactionListResponse,
  BankTransactionResponse,
  ErrorResponse,
  ExpenseCategoriesResponse,
  ExpenseClassificationBatchResponse,
  ExpenseListResponse,
  ExpenseSummaryResponse,
  InvoiceDetailResponse,
  ManualExpenseResponse,
  PaymentMatchProposalListResponse,
  UnclassifiedListResponse,
} from '@iconweave/contracts';
import { duplicateExpenseKeys, type ExpenseLine } from '@iconweave/core';
import { sql } from '@iconweave/database';
import { camt053Xml, FIXTURE_IBANS } from '@iconweave/integrations/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, missingId, startHarness } from '../testing/crm-harness.js';

// Spese, puntata 59, via HTTP su PostgreSQL reale: categorie lette da Fatture in Cloud (sceglibili solo se ancora
// presenti), uscite da classificare, classificazione a versioni con `expectedVersion`, annullamento, classificazione in
// blocco con esiti misti, spese a mano con il pagamento, elenco unico senza doppioni con le note di credito sottratte e
// gli stornati esclusi, riepilogo di dodici mesi, proposte d'abbinamento senza i movimenti già spesa, altra azienda ⇒ 404.
// Nomi e importi inventati.

let h: Harness;
let api: Api;
const tx = new Map<string, BankTransactionResponse>();
const categories: Record<string, string> = {};
let supplierId: string;
let otherCategory: string;

async function upload(xml: string): Promise<{ status: number; body: BankStatementUploadResponse & ErrorResponse }> {
  const response = await fetch(`${h.baseUrl}/api/v1/bank-statements`, {
    method: 'POST',
    headers: { 'content-type': 'application/xml', cookie: `iw_session=${h.sessionA}`, 'x-file-name': 'estratto.xml' },
    body: xml,
  });
  return { status: response.status, body: (await response.json()) as never };
}

const entry = (amount: string, remittance: string, counterpartyName: string) => ({
  amount: amount.replace('-', ''),
  indicator: amount.startsWith('-') ? ('DBIT' as const) : ('CRDT' as const),
  remittance: [remittance],
  counterpartyName,
  bookingDate: '2026-10-15',
  accountServicerRef: `REF-${randomUUID().slice(0, 8)}`,
});

const id = (remittance: string) => {
  const found = tx.get(remittance);
  if (!found) throw new Error(`movimento ${remittance} mancante`);
  return found.id;
};

async function received(input: { number: string; type?: 'invoice' | 'credit_note'; net: string; vat: string; category: string | null; status?: 'not_paid' | 'reversed' }) {
  const total = (Number(input.net) + Number(input.vat)).toFixed(2);
  const [row] = await h.db.execute<{ id: string }>(sql`
    insert into invoices (organization_id, direction, document_type, fic_document_id, number, issue_date, supplier_id,
      net_amount, vat_amount, total_amount, source_hash, category)
    values (${h.organizationA}, 'received', ${input.type ?? 'invoice'}, ${randomUUID()}, ${input.number}, '2026-10-01', ${supplierId},
      ${input.net}, ${input.vat}, ${total}, 'h', ${input.category})
    returning id`);
  await h.db.execute(sql`
    insert into invoice_payments (organization_id, invoice_id, fic_payment_id, due_date, amount, status, source_hash)
    values (${h.organizationA}, ${row?.id}, ${randomUUID()}, '2026-10-20', ${total}, ${input.status ?? 'not_paid'}, 'h')`);
  return row?.id as string;
}

const classification = (remittance: string, session?: string) =>
  api<BankTransactionClassificationResponse & ErrorResponse>(`/bank-transactions/${id(remittance)}/classification`, session ? { session } : {});
const classify = (remittance: string, body: Record<string, unknown>, session?: string) =>
  api<BankTransactionClassificationResponse & ErrorResponse>(`/bank-transactions/${id(remittance)}/classification`, { body, ...(session ? { session } : {}) });

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
  await api<BankAccountResponse>('/bank-accounts', { body: { name: 'Conto principale', iban: FIXTURE_IBANS.it } });
  const [supplier] = await h.db.execute<{ id: string }>(sql`
    insert into suppliers (organization_id, kind, name) values (${h.organizationA}, 'supplier', 'Hosting Srl') returning id`);
  supplierId = supplier?.id as string;
  for (const name of ['Banca', 'Cancelleria', 'Servizi', 'Vecchia']) {
    const [row] = await h.db.execute<{ id: string }>(sql`
      insert into fic_expense_categories (organization_id, name) values (${h.organizationA}, ${name}) returning id`);
    categories[name] = row?.id as string;
  }
  await h.db.execute(sql`update fic_expense_categories set missing_since = now() where id = ${categories.Vecchia}`);
  const [other] = await h.db.execute<{ id: string }>(sql`
    insert into fic_expense_categories (organization_id, name) values (${h.organizationB}, 'Banca') returning id`);
  otherCategory = other?.id as string;
  const entries = [
    entry('-15.50', 'Canone conto', 'Banca'),
    entry('-20.00', 'Cartoleria', 'Cartoleria Centrale'),
    entry('-7.00', 'Bar', 'Bar Roma'),
    entry('-61.00', 'Pagamento R-9', 'Hosting Srl'),
    entry('50.00', 'Rimborso', 'Qualcuno'),
  ];
  const sum = entries.reduce((total, e) => total + (e.indicator === 'DBIT' ? -1 : 1) * Number(e.amount), 0);
  const result = await upload(
    camt053Xml({ statements: [{ iban: FIXTURE_IBANS.it, opening: '1000.00', closing: (1000 + sum).toFixed(2), entries }] }),
  );
  expect(result.status, JSON.stringify(result.body)).toBe(201);
  const list = await api<BankTransactionListResponse>('/bank-transactions?limit=100');
  for (const item of list.body.items) tx.set(item.remittance ?? '', item);
  await received({ number: 'R-9', net: '50.00', vat: '11.00', category: 'Servizi' });
  await received({ number: 'NC-1', type: 'credit_note', net: '10.00', vat: '2.20', category: 'Servizi' });
  await received({ number: 'R-10', net: '30.00', vat: '0.00', category: 'Viaggi' });
  await received({ number: 'R-11', net: '99.00', vat: '0.00', category: 'Servizi', status: 'reversed' });
});

afterAll(async () => {
  await h?.close();
});

describe('categorie e uscite da classificare', () => {
  it('le categorie di Fatture in Cloud, sceglibili solo se ancora presenti; quelle dei soli documenti a parte', async () => {
    const { status, body } = await api<ExpenseCategoriesResponse>('/expenses/categories');
    expect(status).toBe(200);
    expect(body.items.map((c) => [c.name, c.selectable])).toEqual([
      ['Banca', true],
      ['Cancelleria', true],
      ['Servizi', true],
      ['Vecchia', false],
    ]);
    expect(body.documentOnly).toEqual(['Viaggi']);
    expect(body).toMatchObject({ operation: 'fic.received_document_categories.list', agentKey: 'cfo' });
    const other = await api<ExpenseCategoriesResponse>('/expenses/categories', { session: h.sessionB });
    expect(other.body.items.map((c) => c.name)).toEqual(['Banca']);
  });

  it('le quattro uscite, mai l’entrata; filtro per importo; la categoria arriva anche nella fattura', async () => {
    const { body } = await api<UnclassifiedListResponse>('/expenses/unclassified');
    expect(body.total).toBe(4);
    expect(body.totals).toMatchObject({ count: 4, amount: '-103.50' });
    expect(body.items.every((m) => m.version === 0 && m.amount.startsWith('-'))).toBe(true);
    const byAmount = await api<UnclassifiedListResponse>('/expenses/unclassified?amount=20.00&entryKind=transaction');
    expect(byAmount.body.items.map((m) => m.remittance)).toEqual(['Cartoleria']);
    const search = await api<UnclassifiedListResponse>('/expenses/unclassified?q=bar%20ROMA');
    expect(search.body.items.map((m) => m.remittance)).toEqual(['Bar']);
    expect((await api<UnclassifiedListResponse>('/expenses/unclassified?q=100%25')).body.total).toBe(0);
    const invoices = await api<{ items: { id: string; number: string }[] }>('/invoices?direction=received&limit=100');
    const r9 = invoices.body.items.find((i) => i.number === 'R-9');
    const detail = await api<InvoiceDetailResponse>(`/invoices/${r9?.id}`);
    expect(detail.body.category).toBe('Servizi');
  });
});

describe('classificazione', () => {
  it('spesa con la categoria e versione attesa; versione vecchia ⇒ 409; annullamento; di nuovo da classificare', async () => {
    const first = await classify('Canone conto', { outcome: 'expense', categoryId: categories.Banca, note: 'Canone mensile', expectedVersion: 0 });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body).toMatchObject({ state: 'expense', version: 1, current: { kind: 'expense', categoryName: 'Banca', note: 'Canone mensile' } });
    const stale = await classify('Canone conto', { outcome: 'not_expense', reason: 'x', expectedVersion: 0 });
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({ code: 'EXPENSE_CLASSIFICATION_VERSION_CONFLICT', field: 'expectedVersion' });
    const cancelled = await api<BankTransactionClassificationResponse & ErrorResponse>(`/bank-transactions/${id('Canone conto')}/classification/cancel`, {
      body: { reason: 'Categoria sbagliata', expectedVersion: 1 },
    });
    expect(cancelled.body).toMatchObject({ state: 'unclassified', version: 2, current: { kind: 'cancelled', reason: 'Categoria sbagliata' } });
    const again = await api<ErrorResponse>(`/bank-transactions/${id('Canone conto')}/classification/cancel`, { body: { reason: 'x', expectedVersion: 2 } });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('EXPENSE_NOT_CLASSIFIED');
    const back = await classify('Canone conto', { outcome: 'expense', categoryId: categories.Banca, expectedVersion: 2 });
    expect(back.body).toMatchObject({ state: 'expense', version: 3 });
    expect(back.body.history.map((v) => v.version)).toEqual([3, 2, 1]);
  });

  it('entrata ⇒ 422 con i motivi; categoria sparita, inesistente o di un’altra azienda ⇒ 422 su categoryId', async () => {
    const incoming = await classify('Rimborso', { outcome: 'not_expense', reason: 'x', expectedVersion: 0 });
    expect(incoming.status).toBe(422);
    expect(incoming.body).toMatchObject({ code: 'EXPENSE_NOT_CLASSIFIABLE', blockers: ['MOVEMENT_NOT_OUTGOING'] });
    expect((await classification('Rimborso')).body).toMatchObject({ state: 'not_classifiable', blockers: ['MOVEMENT_NOT_OUTGOING'] });
    for (const categoryId of [categories.Vecchia, missingId(), otherCategory]) {
      const response = await classify('Bar', { outcome: 'expense', categoryId, expectedVersion: 0 });
      expect(response.status).toBe(422);
      expect(response.body).toMatchObject({ code: 'EXPENSE_CATEGORY_INVALID', field: 'categoryId' });
    }
  });

  it('un’altra azienda non vede né classifica il movimento', async () => {
    expect((await classification('Bar', h.sessionB)).status).toBe(404);
    expect((await classify('Bar', { outcome: 'not_expense', reason: 'x', expectedVersion: 0 }, h.sessionB)).status).toBe(404);
    expect((await api(`/bank-transactions/non-un-id/classification`)).status).toBe(404);
  });

  it('in blocco: riusciti e rifiutati insieme, ognuno col suo esito; corpo non valido ⇒ 400 con field', async () => {
    const response = await api<ExpenseClassificationBatchResponse>('/bank-transactions/classification/batch', {
      body: { outcome: 'not_expense', reason: 'Prelievo personale', transactionIds: [id('Bar'), id('Canone conto'), id('Rimborso'), missingId()] },
    });
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ succeeded: 1, failed: 3 });
    expect(response.body.results.map((r) => [r.ok, r.code])).toEqual([
      [true, null],
      [false, 'EXPENSE_ALREADY_CLASSIFIED'],
      [false, 'EXPENSE_NOT_CLASSIFIABLE'],
      [false, 'NOT_FOUND'],
    ]);
    expect(response.body.results[2]?.blockers).toEqual(['MOVEMENT_NOT_OUTGOING']);
    const empty = await api<ErrorResponse>('/bank-transactions/classification/batch', { body: { outcome: 'not_expense', reason: 'x', transactionIds: [] } });
    expect(empty.status).toBe(400);
    expect(empty.body.field).toBe('transactionIds');
    // il «non è una spesa» si può poi correggere con la versione attesa
    const fixed = await classify('Bar', { outcome: 'expense', categoryId: categories.Servizi, expectedVersion: 1 });
    expect(fixed.body).toMatchObject({ state: 'expense', version: 2 });
  });

  it('un movimento già spesa non entra nelle proposte d’abbinamento', async () => {
    const proposals = await api<PaymentMatchProposalListResponse>('/payment-matches/proposals?limit=100');
    const ids = proposals.body.items.map((p) => p.movement.transactionId);
    expect(ids).toContain(id('Pagamento R-9'));
    expect(ids).not.toContain(id('Canone conto'));
  });
});

describe('spese a mano', () => {
  const base = { spentOn: '2026-10-15', amount: '20.00', counterparty: 'Cartoleria Centrale', categoryId: '', description: 'Penne', receiptNumber: '45' };

  it('con il pagamento: il movimento esce dalle uscite da classificare e non si classifica più', async () => {
    const created = await api<ManualExpenseResponse & ErrorResponse>('/manual-expenses', {
      body: { ...base, categoryId: categories.Cancelleria, bankTransactionId: id('Cartoleria') },
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body).toMatchObject({ status: 'active', categoryName: 'Cancelleria', bankTransaction: { id: id('Cartoleria'), amount: '-20.00' } });
    const state = await classification('Cartoleria');
    expect(state.body).toMatchObject({ state: 'not_classifiable', blockers: ['MOVEMENT_PAYS_MANUAL_EXPENSE'], manualExpense: { id: created.body.id } });
    const unclassified = await api<UnclassifiedListResponse>('/expenses/unclassified');
    expect(unclassified.body.items.map((m) => m.remittance)).not.toContain('Cartoleria');
    const twice = await api<ErrorResponse>('/manual-expenses', { body: { ...base, categoryId: categories.Cancelleria, bankTransactionId: id('Cartoleria') } });
    expect(twice.status).toBe(422);
    expect(twice.body).toMatchObject({ code: 'EXPENSE_PAYMENT_NOT_ALLOWED', field: 'bankTransactionId' });
  });

  it('pagamento non ammesso, giorno nel futuro, categoria sparita: rifiuti accanto al campo', async () => {
    const mismatch = await api<ErrorResponse & { blockers: string[] }>('/manual-expenses', {
      body: { ...base, amount: '61.01', categoryId: categories.Servizi, bankTransactionId: id('Pagamento R-9') },
    });
    expect(mismatch.status).toBe(422);
    expect(mismatch.body).toMatchObject({ code: 'EXPENSE_PAYMENT_NOT_ALLOWED', blockers: ['AMOUNT_MISMATCH'] });
    const classified = await api<ErrorResponse & { blockers: string[] }>('/manual-expenses', {
      body: { ...base, amount: '15.50', categoryId: categories.Banca, bankTransactionId: id('Canone conto') },
    });
    expect(classified.body.blockers).toEqual(['MOVEMENT_CLASSIFIED']);
    const future = await api<ErrorResponse>('/manual-expenses', { body: { ...base, spentOn: '2026-11-14', categoryId: categories.Banca } });
    expect(future.status).toBe(422);
    expect(future.body).toMatchObject({ code: 'EXPENSE_DATE_INVALID', field: 'spentOn' });
    const gone = await api<ErrorResponse>('/manual-expenses', { body: { ...base, categoryId: categories.Vecchia } });
    expect(gone.body).toMatchObject({ code: 'EXPENSE_CATEGORY_INVALID', field: 'categoryId' });
    const otherOrg = await api<ErrorResponse>('/manual-expenses', { body: { ...base, categoryId: categories.Banca }, session: h.sessionB });
    expect(otherOrg.body).toMatchObject({ code: 'EXPENSE_CATEGORY_INVALID' });
    const noReceipt = await api<ErrorResponse>('/manual-expenses', { body: { ...base, receiptNumber: null, categoryId: categories.Banca } });
    expect(noReceipt.status).toBe(400);
  });

  it('annullamento con il motivo, una volta sola; un’altra azienda non la vede', async () => {
    const created = await api<ManualExpenseResponse>('/manual-expenses', { body: { ...base, spentOn: '2026-10-20', amount: '4.50', categoryId: categories.Cancelleria } });
    expect((await api(`/manual-expenses/${created.body.id}`, { session: h.sessionB })).status).toBe(404);
    const cancelled = await api<ManualExpenseResponse>(`/manual-expenses/${created.body.id}/cancel`, { body: { reason: 'Doppione' } });
    expect(cancelled.body).toMatchObject({ status: 'cancelled', cancelReason: 'Doppione' });
    const again = await api<ErrorResponse>(`/manual-expenses/${created.body.id}/cancel`, { body: { reason: 'Doppione' } });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('EXPENSE_ALREADY_CANCELLED');
  });
});

describe('elenco unico', () => {
  it('fatture, uscite classificate e spese a mano; nota di credito sottratta; stornato escluso e contato; nessun doppione', async () => {
    const { status, body } = await api<ExpenseListResponse>('/expenses?year=2026&limit=100');
    expect(status).toBe(200);
    const byKey = new Map(body.items.map((line) => [line.number ?? line.description ?? line.key, line]));
    expect(byKey.get('R-9')).toMatchObject({ origin: 'invoice', category: 'Servizi', totalAmount: '61.00', netAmount: '50.00', vatAmount: '11.00' });
    expect(byKey.get('NC-1')).toMatchObject({ documentType: 'credit_note', totalAmount: '-12.20' });
    expect(byKey.get('R-10')).toMatchObject({ category: 'Viaggi' });
    expect(byKey.has('R-11')).toBe(false);
    expect(byKey.get('Canone conto')).toBeUndefined();
    const bank = body.items.filter((line) => line.origin === 'bank');
    expect(bank.map((line) => [line.totalAmount, line.category, line.accountName])).toEqual(
      expect.arrayContaining([
        ['15.50', 'Banca', 'Conto principale'],
        ['7.00', 'Servizi', 'Conto principale'],
      ]),
    );
    const manual = body.items.filter((line) => line.origin === 'manual');
    expect(manual.map((line) => [line.totalAmount, line.bankTransactionId])).toEqual([['20.00', id('Cartoleria')]]);
    expect(body.exclusions).toMatchObject({ reversedDocuments: 1, missingDocuments: 0, droppedMovements: 0 });
    expect(duplicateExpenseKeys(body.items as ExpenseLine[])).toEqual([]);
    // 61 − 12,20 + 30 + 15,50 + 7 + 20
    expect(body.totals).toMatchObject({ count: 6, total: '121.30', otherCurrencies: [] });
    expect(body.total).toBe(6);
  });

  it('filtri per categoria, «da classificare» e origine; ricerca; un’altra azienda non vede nulla', async () => {
    const servizi = await api<ExpenseListResponse>('/expenses?year=2026&category=Servizi');
    expect(servizi.body.totals).toMatchObject({ count: 3, total: '55.80' });
    const fees = await api<ExpenseListResponse>('/expenses?origin=manual');
    expect(fees.body.total).toBe(1);
    const search = await api<ExpenseListResponse>('/expenses?q=hosting');
    expect(search.body.items.every((line) => line.origin === 'invoice')).toBe(true);
    expect((await api<ExpenseListResponse>('/expenses?uncategorized=true')).body.total).toBe(0);
    expect((await api<ErrorResponse>('/expenses?month=3')).status).toBe(400);
    expect((await api<ExpenseListResponse>('/expenses', { session: h.sessionB })).body.total).toBe(0);
  });

  it('riepilogo: dodici mesi, l’anno prima e dopo come conteggi', async () => {
    const { status, body } = await api<ExpenseSummaryResponse>('/expenses/summary?year=2026');
    expect(status).toBe(200);
    expect(body.months).toHaveLength(12);
    expect(body.months[9]).toMatchObject({ month: 10, count: 6, total: '121.30' });
    expect(body.totals.total).toBe('121.30');
    expect(body.previousYear).toEqual({ year: 2025, count: 0, total: '0.00' });
    expect(body.exclusions.reversedDocuments).toBe(1);
    expect((await api<ErrorResponse>('/expenses/summary')).status).toBe(400);
  });
});
