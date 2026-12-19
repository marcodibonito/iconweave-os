import { randomUUID } from 'node:crypto';
import {
  type BankAccountResponse,
  type BankTransactionListResponse,
  type BankTransactionResponse,
  type ErrorResponse,
  EXPENSE_GROUP_KEY_PATTERN,
  EXPENSE_GROUP_MOVEMENT_LIMIT,
  EXPENSE_SIGNAL_INVOICE_MAX_DAYS,
  EXPENSE_SIGNAL_KINDS,
  EXPENSE_SIGNAL_MATCHED_ON,
  EXPENSE_SIGNAL_SAME_AMOUNT_MAX_DAYS,
  EXPENSE_SIGNAL_SUPPLIER_MAX_DAYS,
  type ExpenseClassificationBatchResponse,
  type ExpenseGroupDetailResponse,
  type ExpenseGroupListResponse,
  type ExpenseGroupResponse,
  type InternalTransferBatchResponse,
  type InternalTransferProposalListResponse,
} from '@iconweave/contracts';
import * as core from '@iconweave/core';
import { sql } from '@iconweave/database';
import { camt053Xml, FIXTURE_IBANS } from '@iconweave/integrations/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, missingId, startHarness } from '../testing/crm-harness.js';

// Uscite a gruppi e giroconti in blocco, puntata 99, via HTTP su PostgreSQL reale: gruppi per testo, segnali uguali con e
// senza filtro, precedente, gruppo svuotato, isolamento tra aziende, coppie confermate ognuna nella sua transazione,
// due conferme in corsa. Nomi e importi inventati.

let h: Harness;
let api: Api;
let main: BankAccountResponse;
const tx = new Map<string, BankTransactionResponse>();
let categoryId: string;
let oldCategoryId: string;

interface Entry {
  amount: string;
  remittance: string;
  name?: string;
  date?: string;
}

async function upload(iban: string, rows: Entry[]): Promise<void> {
  const entries = rows.map((row) => ({
    amount: row.amount.replace('-', ''),
    indicator: row.amount.startsWith('-') ? ('DBIT' as const) : ('CRDT' as const),
    remittance: [row.remittance],
    ...(row.name ? { counterpartyName: row.name } : {}),
    bookingDate: row.date ?? '2026-10-15',
    accountServicerRef: `REF-${randomUUID().slice(0, 8)}`,
  }));
  const cents = rows.reduce((total, row) => total + Math.round(Number(row.amount) * 100), 500_000);
  const response = await fetch(`${h.baseUrl}/api/v1/bank-statements`, {
    method: 'POST',
    headers: { 'content-type': 'application/xml', cookie: `iw_session=${h.sessionA}`, 'x-file-name': 'estratto.xml' },
    body: camt053Xml({ statements: [{ iban, opening: '5000.00', closing: (cents / 100).toFixed(2), from: '2026-10-01', to: '2026-10-31', entries }] }),
  });
  expect(response.status, await response.text()).toBe(201);
}

async function received(supplierId: string, input: { number: string; amount: string; net?: string; issue: string; paidOn?: string; type?: 'invoice' | 'credit_note'; missing?: boolean; reversed?: boolean }): Promise<string> {
  const [row] = await h.db.execute<{ id: string }>(sql`
    insert into invoices (organization_id, direction, document_type, fic_document_id, number, issue_date, supplier_id,
      net_amount, vat_amount, total_amount, source_hash, missing_since)
    values (${h.organizationA}, 'received', ${input.type ?? 'invoice'}, ${randomUUID()}, ${input.number}, ${input.issue}, ${supplierId},
      ${input.net ?? input.amount}, ${input.amount}::numeric - ${input.net ?? input.amount}::numeric, ${input.amount}, 'h', ${input.missing ? sql`now()` : sql`null`})
    returning id`);
  await h.db.execute(sql`
    insert into invoice_payments (organization_id, invoice_id, fic_payment_id, due_date, amount, status, paid_on, source_hash)
    values (${h.organizationA}, ${row?.id}, ${randomUUID()}, ${input.issue}, ${input.amount},
      ${input.reversed ? 'reversed' : input.paidOn ? 'paid' : 'not_paid'}, ${input.paidOn ?? null}, 'h')`);
  return row?.id as string;
}

const supplier = async (name: string): Promise<string> => {
  const [row] = await h.db.execute<{ id: string }>(sql`
    insert into suppliers (organization_id, kind, name) values (${h.organizationA}, 'supplier', ${name}) returning id`);
  return row?.id as string;
};

const id = (remittance: string): string => {
  const found = tx.get(remittance);
  if (!found) throw new Error(`movimento ${remittance} mancante`);
  return found.id;
};
const groups = async (query = '') => (await api<ExpenseGroupListResponse>(`/expenses/unclassified/groups${query}`)).body;
const detail = (key: string, query = '', session?: string) =>
  api<ExpenseGroupDetailResponse & ErrorResponse>(`/expenses/unclassified/groups/${key}${query}`, session ? { session } : {});
const groupOf = (list: ExpenseGroupListResponse, label: string): ExpenseGroupResponse => {
  const found = list.items.find((item) => item.label === label);
  if (!found) throw new Error(`gruppo ${label} mancante tra ${list.items.map((item) => item.label).join(', ')}`);
  return found;
};
const classify = async (body: Record<string, unknown>) => {
  const reply = await api<ExpenseClassificationBatchResponse>('/bank-transactions/classification/batch', { body });
  expect(reply.body, JSON.stringify(reply.body)).toMatchObject({ failed: 0 });
};

let paidInvoice: string;

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
  main = (await api<BankAccountResponse>('/bank-accounts', { body: { name: 'Conto principale', iban: FIXTURE_IBANS.it } })).body;
  await api('/bank-accounts', { body: { name: 'Conto secondario', iban: FIXTURE_IBANS.de } });
  await upload(FIXTURE_IBANS.it, [
    { amount: '-1.50', remittance: 'Commissioni Dèmo 001', date: '2026-10-02' },
    { amount: '-1.50', remittance: 'COMMISSIONI DEMO 002', date: '2026-10-09' },
    { amount: '-2.25', remittance: 'Commissioni Demo 003', date: '2026-10-16' },
    // due uscite uguali dello stesso fornitore, una sola fattura (già pagata in Fatture in Cloud)
    { amount: '-24.40', remittance: 'Canone A1', name: 'Nebula Hosting', date: '2026-10-15' },
    { amount: '-24.40', remittance: 'Canone A2', name: 'Nebula Hosting', date: '2026-10-20' },
    { amount: '-77.00', remittance: 'Ordine 5', name: 'Altro Negozio', date: '2026-10-12' },
    { amount: '-300.00', remittance: 'Campagna 9', name: 'Faro Pubblicità', date: '2026-10-18' },
    // controlli contro i documenti che non spiegano nulla
    { amount: '-41.00', remittance: 'Vario B1', name: 'Nota Credito Prova' },
    { amount: '-42.00', remittance: 'Vario B2', name: 'Sparita Prova' },
    { amount: '-43.00', remittance: 'Vario B3', name: 'Stornata Prova' },
    // giroconti: tre coppie sicure e una ambigua
    { amount: '-100.00', remittance: 'Ricarica G1' },
    { amount: '-101.00', remittance: 'Ricarica G2' },
    { amount: '-102.00', remittance: 'Ricarica G3' },
    { amount: '-103.00', remittance: 'Ricarica G4' },
    { amount: '-103.00', remittance: 'Ricarica G5' },
  ]);
  await upload(FIXTURE_IBANS.de, [
    { amount: '100.00', remittance: 'Arrivo G1' },
    { amount: '101.00', remittance: 'Arrivo G2' },
    { amount: '102.00', remittance: 'Arrivo G3' },
    { amount: '103.00', remittance: 'Arrivo G4' },
  ]);
  const list = await api<BankTransactionListResponse>('/bank-transactions?limit=100');
  for (const item of list.body.items) tx.set(item.remittance ?? '', item);
  const nebula = await supplier('Nebula Hosting S.r.l.');
  paidInvoice = await received(nebula, { number: '7/2026', amount: '24.40', issue: '2026-10-10', paidOn: '2026-10-15' });
  await received(await supplier('Ditta Lontana Spa'), { number: 'D-1', amount: '77.00', issue: '2026-10-10' });
  await received(await supplier('Faro Pubblicità Srl'), { number: 'F-1', amount: '812.00', issue: '2026-09-30' });
  await received(await supplier('Nota Credito Prova'), { number: 'N-1', amount: '41.00', issue: '2026-10-15', type: 'credit_note' });
  await received(await supplier('Sparita Prova'), { number: 'N-2', amount: '42.00', issue: '2026-10-15', missing: true });
  await received(await supplier('Stornata Prova'), { number: 'N-3', amount: '43.00', issue: '2026-10-15', reversed: true });
  const category = async (name: string) => {
    const [row] = await h.db.execute<{ id: string }>(sql`
      insert into fic_expense_categories (organization_id, name) values (${h.organizationA}, ${name}) returning id`);
    return row?.id as string;
  };
  categoryId = await category('Banca');
  oldCategoryId = await category('Vecchia');
});

afterAll(async () => {
  await h?.close();
});

describe('gruppi', () => {
  it('le costanti dei contratti sono quelle di core', () => {
    expect(EXPENSE_GROUP_MOVEMENT_LIMIT).toBe(core.EXPENSE_GROUP_MOVEMENT_LIMIT);
    expect(EXPENSE_SIGNAL_INVOICE_MAX_DAYS).toBe(core.EXPENSE_SIGNAL_INVOICE_MAX_DAYS);
    expect(EXPENSE_SIGNAL_SAME_AMOUNT_MAX_DAYS).toBe(core.EXPENSE_SIGNAL_SAME_AMOUNT_MAX_DAYS);
    expect(EXPENSE_SIGNAL_SUPPLIER_MAX_DAYS).toBe(core.EXPENSE_SIGNAL_SUPPLIER_MAX_DAYS);
    expect(EXPENSE_SIGNAL_KINDS).toEqual(core.EXPENSE_SIGNAL_KINDS);
    expect(EXPENSE_SIGNAL_MATCHED_ON).toEqual(core.EXPENSE_SIGNAL_MATCHED_ON);
    expect(EXPENSE_GROUP_KEY_PATTERN).toEqual(core.EXPENSE_GROUP_KEY_PATTERN);
  });

  it('ogni testo un gruppo, con somma esatta, periodo e segnali; i più numerosi in cima; totali su tutto', async () => {
    const body = await groups();
    expect(body.items.slice(0, 3).map((g) => [g.label, g.count, g.amount])).toEqual([
      ['Ricarica', 5, '-509.00'],
      ['Commissioni Demo', 3, '-5.25'],
      ['Nebula Hosting', 2, '-48.80'],
    ]);
    expect(groupOf(body, 'Commissioni Demo')).toMatchObject({ firstDate: '2026-10-02', lastDate: '2026-10-16', withoutSignal: 3, precedent: null, entryKind: 'transaction', withoutText: false });
    expect(groupOf(body, 'Nebula Hosting')).toMatchObject({ bySignal: { IN_RECEIVED_INVOICE: 1, SUPPLIER_HAS_INVOICES: 1 }, withoutSignal: 0 });
    expect(groupOf(body, 'Ricarica').bySignal.TRANSFER_CANDIDATE).toBe(5);
    expect(groupOf(body, 'Altro Negozio').bySignal.SAME_AMOUNT_INVOICE).toBe(1);
    expect(groupOf(body, 'Faro Pubblicità').bySignal.SUPPLIER_HAS_INVOICES).toBe(1);
    for (const label of ['Nota Credito Prova', 'Sparita Prova', 'Stornata Prova']) expect(groupOf(body, label).withoutSignal, label).toBe(1);
    expect(body).toMatchObject({ total: 8, truncated: false, partialEvidence: false, movementLimit: 5000, invoiceMaxDays: 15, sameAmountMaxDays: 5, supplierMaxDays: 60 });
    expect(body.totals).toMatchObject({ count: 15, amount: '-1066.05', otherCurrencies: [], withoutSignal: 6 });
  });

  it('pagine, filtri e filtro sbagliato; i segnali sono gli stessi con e senza filtro', async () => {
    const all = await groups();
    const second = await groups('?limit=2&offset=1');
    expect(second.items.map((g) => g.key)).toEqual(all.items.slice(1, 3).map((g) => g.key));
    expect(second).toMatchObject({ total: 8, totals: all.totals });
    const onMain = await groups(`?accountId=${main.id}`);
    expect(onMain.items).toEqual(all.items);
    const transfers = await groups('?signal=TRANSFER_CANDIDATE');
    expect(transfers.items.map((g) => [g.label, g.count])).toEqual([['Ricarica', 5]]);
    expect((await groups('?signal=none')).totals.count).toBe(all.totals.withoutSignal);
    expect((await groups('?entryKind=fee')).total).toBe(0);
    const nebula = groupOf(all, 'Nebula Hosting').key;
    const whole = (await detail(nebula)).body;
    for (const item of whole.items) {
      const filtered = (await detail(nebula, `?accountId=${main.id}&signal=${item.signal?.kind}`)).body;
      expect(filtered.items).toEqual([item]);
      expect(filtered.group).toEqual(whole.group);
    }
    const wrong = await api<ErrorResponse>('/expenses/unclassified/groups?signal=forse');
    expect(wrong.status).toBe(400);
    expect(wrong.body).toMatchObject({ code: 'REQUEST_INVALID', field: 'signal' });
  });

  it('il dettaglio: la fattura spiega una sola uscita, quella del giorno del pagamento', async () => {
    const { body } = await detail(groupOf(await groups(), 'Nebula Hosting').key);
    expect(body.total).toBe(2);
    expect(body.items.map((item) => [item.remittance, item.signal])).toEqual([
      ['Canone A2', { kind: 'SUPPLIER_HAS_INVOICES', invoice: null, supplier: { id: expect.any(String), name: 'Nebula Hosting S.r.l.', invoiceCount: 1 } }],
      ['Canone A1', { kind: 'IN_RECEIVED_INVOICE', invoice: { id: paidInvoice, number: '7/2026', supplierName: 'Nebula Hosting S.r.l.', issueDate: '2026-10-10', daysApart: 0, matchedOn: 'total' }, supplier: null }],
    ]);
  });

  it('chiave malformata o mai vista ⇒ 404; altra azienda ⇒ nessun gruppo e 404', async () => {
    const key = groupOf(await groups(), 'Nebula Hosting').key;
    for (const wrong of ['x', key.toUpperCase().replace(/[0-9]/g, 'A'), 'f'.repeat(32), `${key}0`]) expect((await detail(wrong)).status, wrong).toBe(404);
    expect((await detail(key, '', h.sessionB)).status).toBe(404);
    const other = await api<ExpenseGroupListResponse>('/expenses/unclassified/groups', { session: h.sessionB });
    expect(other.body).toMatchObject({ total: 0, items: [], totals: { count: 0, amount: '0.00' } });
    expect((await api('/expenses/unclassified/groups', { session: null })).status).toBe(401);
  });

  it('classificata la prima come «non spesa», la seconda non eredita la sua fattura', async () => {
    await classify({ outcome: 'not_expense', reason: 'Già contata in una fattura ricevuta', transactionIds: [id('Canone A1')] });
    const { body } = await detail(groupOf(await groups(), 'Nebula Hosting').key);
    expect(body.items.map((item) => [item.remittance, item.signal?.kind])).toEqual([['Canone A2', 'SUPPLIER_HAS_INVOICES']]);
    expect(body.group.precedent).toMatchObject({ outcome: 'not_expense', reason: 'Già contata in una fattura ricevuta', categoryId: null, expenseCount: 0, notExpenseCount: 1 });
  });

  it('precedente: l’ultima decisione, poi il gruppo svuotato si dice (200) e la categoria sparita non si usa', async () => {
    const key = groupOf(await groups(), 'Commissioni Demo').key;
    await classify({ outcome: 'not_expense', reason: 'Prova', transactionIds: [id('Commissioni Dèmo 001')] });
    await classify({ outcome: 'expense', categoryId, transactionIds: [id('COMMISSIONI DEMO 002')] });
    expect((await detail(key)).body.group).toMatchObject({ count: 1, precedent: { outcome: 'expense', categoryId, categoryName: 'Banca', categorySelectable: true, expenseCount: 1, notExpenseCount: 1 } });
    await classify({ outcome: 'expense', categoryId: oldCategoryId, transactionIds: [id('Commissioni Demo 003')] });
    await h.db.execute(sql`update fic_expense_categories set missing_since = now() where id = ${oldCategoryId}`);
    const emptied = await detail(key);
    expect(emptied.status).toBe(200);
    expect(emptied.body).toMatchObject({
      items: [],
      total: 0,
      group: { key, label: 'Commissioni Demo', count: 0, amount: '0.00', firstDate: null, precedent: { categoryName: 'Vecchia', categorySelectable: false, expenseCount: 2, notExpenseCount: 1 } },
    });
    expect((await groups()).items.some((item) => item.key === key)).toBe(false);
  });
});

describe('giroconti in blocco', () => {
  const pair = (n: string, incoming = n) => ({ outgoingTransactionId: id(`Ricarica ${n}`), incomingTransactionId: id(`Arrivo ${incoming}`) });
  const batch = (pairs: unknown[], session?: string) =>
    api<InternalTransferBatchResponse & ErrorResponse>('/internal-transfers/batch', { body: { pairs }, ...(session ? { session } : {}) });

  it('corpo vuoto, coppie ripetute o oltre 50 ⇒ 400 sul campo', async () => {
    for (const pairs of [[], [pair('G1'), pair('G1')], Array.from({ length: 51 }, () => ({ outgoingTransactionId: randomUUID(), incomingTransactionId: randomUUID() }))]) {
      const reply = await batch(pairs);
      expect(reply.status).toBe(400);
      expect(reply.body).toMatchObject({ code: 'REQUEST_INVALID', field: 'pairs' });
    }
  });

  it('altra azienda: ogni coppia non trovata, nulla si scrive', async () => {
    const reply = await batch([pair('G1')], h.sessionB);
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({ succeeded: 0, failed: 1, results: [{ ok: false, code: 'NOT_FOUND', internalTransferId: null }] });
  });

  it('una coppia che fallisce non ferma le altre', async () => {
    const reply = await batch([pair('G1'), pair('G2', 'G3'), { outgoingTransactionId: missingId(), incomingTransactionId: id('Arrivo G3') }, pair('G2'), pair('G5', 'G4'), pair('G4')]);
    expect(reply.status, JSON.stringify(reply.body)).toBe(200);
    expect(reply.body).toMatchObject({ succeeded: 3, failed: 3 });
    expect(reply.body.results.map((r) => [r.index, r.ok, r.code, r.reasons])).toEqual([
      [0, true, null, []],
      [1, false, 'INTERNAL_TRANSFER_INVALID', ['AMOUNT_MISMATCH']],
      [2, false, 'NOT_FOUND', []],
      [3, true, null, []],
      [4, true, null, []],
      [5, false, 'INTERNAL_TRANSFER_CONFLICT', []],
    ]);
    const left = await api<InternalTransferProposalListResponse>('/internal-transfers/proposals');
    expect(left.body.items.map((p) => [p.amount, p.ambiguous])).toEqual([['102.00', false]]);
    // confermate: non sono più uscite da classificare; quella senza più la gemella perde il segnale
    expect(groupOf(await groups(), 'Ricarica')).toMatchObject({ count: 2, withoutSignal: 1, bySignal: { TRANSFER_CANDIDATE: 1 } });
  });

  it('due blocchi in corsa sulla stessa coppia: un solo giroconto', async () => {
    const replies = await Promise.all([batch([pair('G3')]), batch([pair('G3')])]);
    expect(replies.map((reply) => reply.status)).toEqual([200, 200]);
    const outcomes = replies.map((reply) => reply.body.results[0]);
    expect(outcomes.filter((outcome) => outcome?.ok)).toHaveLength(1);
    expect(outcomes.find((outcome) => !outcome?.ok)).toMatchObject({ code: 'INTERNAL_TRANSFER_CONFLICT' });
    const [count] = await h.db.execute<{ n: number }>(sql`
      select count(*)::int as n from internal_transfers where organization_id = ${h.organizationA} and status = 'confirmed'`);
    expect(count?.n).toBe(4);
  });
});

// In fondo al file: aggiunge fatture che cambiano i segnali di «Faro Pubblicità».
describe('inversione contabile', () => {
  it('importo uguale all’imponibile di una fattura con l’IVA integrata: solo con una rata unica', async () => {
    const signalOf = async () => (await detail(groupOf(await groups(), 'Faro Pubblicità').key)).body.items[0]?.signal;
    const [faro] = await h.db.execute<{ id: string }>(sql`select id from suppliers where organization_id = ${h.organizationA} and name = 'Faro Pubblicità Srl'`);
    const split = await received(faro?.id as string, { number: 'F-2', amount: '366.00', net: '300.00', issue: '2026-10-17' });
    await h.db.execute(sql`
      insert into invoice_payments (organization_id, invoice_id, fic_payment_id, due_date, amount, status, source_hash)
      values (${h.organizationA}, ${split}, ${randomUUID()}, '2026-10-17', 1, 'not_paid', 'h')`);
    expect(await signalOf()).toMatchObject({ kind: 'SUPPLIER_HAS_INVOICES' });
    const single = await received(faro?.id as string, { number: 'F-3', amount: '366.00', net: '300.00', issue: '2026-10-16' });
    expect(await signalOf()).toEqual({
      kind: 'IN_RECEIVED_INVOICE',
      invoice: { id: single, number: 'F-3', supplierName: 'Faro Pubblicità Srl', issueDate: '2026-10-16', daysApart: 2, matchedOn: 'net' },
      supplier: null,
    });
  });
});
