import { randomUUID } from 'node:crypto';
import type {
  BankAccountResponse,
  BankStatementUploadResponse,
  BankTransactionListResponse,
  BankTransactionResponse,
  ErrorResponse,
  InternalTransferResponse,
  InvoiceDetailResponse,
  ListResponse,
  PaymentMatchDiscardResponse,
  PaymentMatchInstallmentView,
  PaymentMatchProposalListResponse,
  PaymentMatchResponse,
  PaymentMatchSummaryResponse,
} from '@iconweave/contracts';
import { sql } from '@iconweave/database';
import { camt053Xml, FIXTURE_IBANS } from '@iconweave/integrations/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, missingId, startHarness } from '../testing/crm-harness.js';

// Riconciliazione delle rate con i movimenti (puntata 57), via HTTP su PostgreSQL reale: proposte (singole, multiple,
// mai i giroconti né gli scarti), conferma con i limiti, giroconto escluso nei due versi, annullamento che libera il
// residuo, riepilogo e situazioni, riconciliazione nel movimento e nella fattura, filtro `match`, altra azienda ⇒ 404,
// conferme in corsa. Estratti CAMT.053 costruiti nelle prove, fatture inserite a mano; nomi e numeri inventati.

let h: Harness;
let api: Api;
let main: BankAccountResponse;
let second: BankAccountResponse;
/** Movimenti per causale (`remittance`), letti dopo il caricamento. */
const tx = new Map<string, BankTransactionResponse>();
let clientId: string;
let supplierId: string;

type Reply<T> = { status: number; body: T };

async function upload(xml: string): Promise<Reply<BankStatementUploadResponse & ErrorResponse>> {
  const response = await fetch(`${h.baseUrl}/api/v1/bank-statements`, {
    method: 'POST',
    headers: { 'content-type': 'application/xml', cookie: `iw_session=${h.sessionA}`, 'x-file-name': 'estratto.xml' },
    body: xml,
  });
  return { status: response.status, body: (await response.json()) as never };
}

const entry = (amount: string, remittance: string, counterpartyName: string, bookingDate = '2026-10-15') => ({
  amount: amount.replace('-', ''),
  indicator: amount.startsWith('-') ? ('DBIT' as const) : ('CRDT' as const),
  remittance: [remittance],
  counterpartyName,
  bookingDate,
  accountServicerRef: `REF-${randomUUID().slice(0, 8)}`,
});

async function invoice(input: {
  direction?: 'issued' | 'received';
  number: string;
  type?: 'invoice' | 'credit_note';
  organization?: string;
  rates: Array<{ amount: string; status?: 'paid' | 'not_paid'; due?: string; paidOn?: string }>;
}): Promise<{ invoiceId: string; rateIds: string[] }> {
  const direction = input.direction ?? 'issued';
  const organization = input.organization ?? h.organizationA;
  const total = input.rates.reduce((sum, rate) => sum + Number(rate.amount), 0).toFixed(2);
  const counterpart = direction === 'issued' ? sql`${clientId}::uuid, null` : sql`null, ${supplierId}::uuid`;
  const [row] = await h.db.execute<{ id: string }>(sql`
    insert into invoices (organization_id, direction, document_type, fic_document_id, number, issue_date, client_id, supplier_id,
      net_amount, vat_amount, total_amount, source_hash)
    values (${organization}, ${direction}, ${input.type ?? 'invoice'}, ${randomUUID()}, ${input.number}, '2026-10-01', ${counterpart},
      ${total}, 0, ${total}, 'h')
    returning id`);
  const rateIds: string[] = [];
  for (const rate of input.rates) {
    const status = rate.status ?? 'not_paid';
    const [created] = await h.db.execute<{ id: string }>(sql`
      insert into invoice_payments (organization_id, invoice_id, fic_payment_id, due_date, amount, status, paid_on, source_hash)
      values (${organization}, ${row?.id}, ${randomUUID()}, ${rate.due ?? '2026-10-14'}, ${rate.amount}, ${status},
        ${status === 'paid' ? (rate.paidOn ?? '2026-10-15') : null}, 'h')
      returning id`);
    rateIds.push(created?.id as string);
  }
  return { invoiceId: row?.id as string, rateIds };
}

const proposals = async (query = '') => (await api<PaymentMatchProposalListResponse>(`/payment-matches/proposals${query}`)).body;
const confirm = (allocations: Array<{ bankTransactionId: string; invoicePaymentId: string; amount: string }>, session?: string) =>
  api<PaymentMatchResponse & ErrorResponse>('/payment-matches', { body: { allocations }, ...(session ? { session } : {}) });
const movementOf = (remittance: string) => {
  const found = tx.get(remittance);
  if (!found) throw new Error(`movimento ${remittance} mancante`);
  return found;
};

let alfa: { invoiceId: string; rateIds: string[] };
let beta: { invoiceId: string; rateIds: string[] };
let gamma: { invoiceId: string; rateIds: string[] };
let paidInFic: { invoiceId: string; rateIds: string[] };

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
  main = (await api<BankAccountResponse>('/bank-accounts', { body: { name: 'Conto principale', iban: FIXTURE_IBANS.it } })).body;
  second = (await api<BankAccountResponse>('/bank-accounts', { body: { name: 'Conto secondario', iban: FIXTURE_IBANS.de } })).body;
  const [client] = await h.db.execute<{ id: string }>(sql`
    insert into clients (organization_id, kind, name) values (${h.organizationA}, 'company', 'Alfa Servizi Srl') returning id`);
  const [supplier] = await h.db.execute<{ id: string }>(sql`
    insert into suppliers (organization_id, kind, name) values (${h.organizationA}, 'supplier', 'Gamma Forniture Spa') returning id`);
  clientId = client?.id as string;
  supplierId = supplier?.id as string;
  const mainEntries = [
    entry('122.00', 'Saldo fattura 2026/15', 'ALFA SERVIZI SRL'),
    entry('80.00', 'Bonifico rate ottobre', 'Alfa Servizi'),
    entry('-61.00', 'Pagamento fornitura', 'Gamma Forniture'),
    entry('-200.00', 'Giroconto uno', 'Ideaware'),
    entry('-150.00', 'Giroconto due', 'Ideaware'),
    entry('45.00', 'Incasso corsa', 'Alfa Servizi'),
  ];
  const sum = (list: typeof mainEntries) => list.reduce((total, e) => total + (e.indicator === 'DBIT' ? -1 : 1) * Number(e.amount), 0);
  const first = await upload(
    camt053Xml({ statements: [{ iban: FIXTURE_IBANS.it, opening: '1000.00', closing: (1000 + sum(mainEntries)).toFixed(2), entries: mainEntries }] }),
  );
  expect(first.status, JSON.stringify(first.body)).toBe(201);
  const secondEntries = [entry('200.00', 'Giroconto uno in entrata', 'Ideaware'), entry('150.00', 'Giroconto due in entrata', 'Ideaware')];
  const other = await upload(
    camt053Xml({ statements: [{ iban: FIXTURE_IBANS.de, opening: '0.00', closing: sum(secondEntries).toFixed(2), entries: secondEntries }] }),
  );
  expect(other.status, JSON.stringify(other.body)).toBe(201);
  const list = await api<BankTransactionListResponse>('/bank-transactions?limit=100');
  for (const item of list.body.items) tx.set(item.remittance ?? '', item);
  alfa = await invoice({ number: '2026/15', rates: [{ amount: '122.00' }] });
  beta = await invoice({ number: '2026/16', rates: [{ amount: '50.00', due: '2026-10-10' }, { amount: '30.00', due: '2026-10-20' }] });
  gamma = await invoice({ direction: 'received', number: 'G-77', rates: [{ amount: '61.00', due: '2026-10-16' }] });
  paidInFic = await invoice({ number: '2026/17', rates: [{ amount: '999.00', status: 'paid', paidOn: '2026-09-01', due: '2026-09-01' }] });
});

afterAll(async () => {
  await h?.close();
});

describe('proposte', () => {
  it('una rata con lo stesso importo, una combinazione della stessa controparte, il verso giusto', async () => {
    const body = await proposals();
    const byMovement = (remittance: string) => body.items.filter((p) => p.movement.transactionId === movementOf(remittance).id);
    const [single] = byMovement('Saldo fattura 2026/15');
    expect(single).toMatchObject({ kind: 'single', amount: '122.00', currency: 'EUR', ambiguous: false });
    expect(single?.lines.map((line) => line.installment.installmentId)).toEqual(alfa.rateIds);
    expect(single?.scoreReasons).toEqual(expect.arrayContaining(['INVOICE_NUMBER', 'NAME_MATCH']));
    const [combination] = byMovement('Bonifico rate ottobre');
    expect(combination).toMatchObject({ kind: 'combination', amount: '80.00' });
    expect(combination?.lines.map((line) => line.installment.installmentId).sort()).toEqual([...beta.rateIds].sort());
    const [supplier] = byMovement('Pagamento fornitura');
    expect(supplier?.lines[0]?.installment).toMatchObject({ installmentId: gamma.rateIds[0], direction: 'received' });
    expect(body).toMatchObject({ maxDays: 60, truncated: false });
    // nessuna proposta per i giroconti (non hanno rate dello stesso importo) né per la rata pagata a settembre
    expect(body.items.some((p) => p.lines.some((line) => line.installment.installmentId === paidInFic.rateIds[0]))).toBe(false);
  });

  it('filtri per verso e conto', async () => {
    const issued = await proposals('?direction=issued');
    expect(issued.items.every((p) => p.lines.every((line) => line.installment.direction === 'issued'))).toBe(true);
    const onSecond = await proposals(`?accountId=${second.id}`);
    expect(onSecond.items.every((p) => p.movement.accountId === second.id)).toBe(true);
    const wrong = await api<ErrorResponse>('/payment-matches/proposals?direction=altro');
    expect(wrong.status).toBe(400);
  });
});

describe('conferma e limiti', () => {
  let confirmed: PaymentMatchResponse;

  it('conferma una proposta: riconciliazione nel movimento, nella fattura, nel riepilogo e nel filtro', async () => {
    const movement = movementOf('Saldo fattura 2026/15');
    const reply = await confirm([{ bankTransactionId: movement.id, invoicePaymentId: alfa.rateIds[0] as string, amount: '122.00' }]);
    expect(reply.status, JSON.stringify(reply.body)).toBe(201);
    confirmed = reply.body;
    expect(confirmed).toMatchObject({ status: 'confirmed', direction: 'issued', cancelledAt: null });
    expect(confirmed.allocations[0]?.installment).toMatchObject({ situation: 'paid_at_bank_not_in_fic', residual: '0.00' });
    const detail = await api<BankTransactionResponse>(`/bank-transactions/${movement.id}`);
    expect(detail.body.reconciliation).toMatchObject({ situation: 'matched', allocated: '122.00', allocatedCurrency: 'EUR', comparable: '122.00' });
    expect(detail.body.reconciliation.matches[0]).toMatchObject({ matchId: confirmed.id, amount: '122.00' });
    const invoice = await api<InvoiceDetailResponse>(`/invoices/${alfa.invoiceId}`);
    expect(invoice.body.payments[0]?.reconciliation).toMatchObject({ situation: 'paid_at_bank_not_in_fic', allocated: '122.00', residual: '0.00' });
    expect(invoice.body.payments[0]?.reconciliation.matches[0]?.movement.transactionId).toBe(movement.id);
    const matched = await api<BankTransactionListResponse>('/bank-transactions?match=matched');
    expect(matched.body.items.map((item) => item.id)).toEqual([movement.id]);
    const unmatched = await api<BankTransactionListResponse>('/bank-transactions?match=unmatched&limit=100');
    expect(unmatched.body.items.some((item) => item.id === movement.id)).toBe(false);
    const summary = await api<PaymentMatchSummaryResponse>('/payment-matches/summary');
    expect(summary.body.confirmedMatches).toBe(1);
    expect(summary.body.installments).toContainEqual(
      expect.objectContaining({ direction: 'issued', situation: 'paid_at_bank_not_in_fic', currency: 'EUR', count: 1, amount: '122.00' }),
    );
    expect(summary.body.installments).toContainEqual(expect.objectContaining({ situation: 'paid_in_fic_without_movement', count: 1, amount: '999.00' }));
    const after = await proposals();
    expect(after.items.some((p) => p.movement.transactionId === movement.id)).toBe(false);
  });

  it('oltre il residuo ⇒ 409; oltre il totale ⇒ 422; verso sbagliato ⇒ 422 con i motivi; id inesistente ⇒ 404', async () => {
    const movement = movementOf('Saldo fattura 2026/15');
    const residual = await confirm([{ bankTransactionId: movement.id, invoicePaymentId: beta.rateIds[0] as string, amount: '10.00' }]);
    expect(residual.status).toBe(409);
    expect(residual.body).toMatchObject({ code: 'PAYMENT_MATCH_RESIDUAL_EXCEEDED', field: 'allocations.0.amount', limit: 'movement', available: '0.00' });
    const free = movementOf('Incasso corsa');
    const tooHigh = await confirm([{ bankTransactionId: free.id, invoicePaymentId: beta.rateIds[0] as string, amount: '50.01' }]);
    expect(tooHigh.status).toBe(422);
    expect(tooHigh.body).toMatchObject({ code: 'PAYMENT_MATCH_AMOUNT_TOO_HIGH', field: 'allocations.0.amount', limit: 'movement', available: '45.00' });
    const direction = await confirm([{ bankTransactionId: movementOf('Pagamento fornitura').id, invoicePaymentId: beta.rateIds[0] as string, amount: '10.00' }]);
    expect(direction.status).toBe(422);
    expect(direction.body).toMatchObject({ code: 'PAYMENT_MATCH_INVALID', field: 'allocations.0.bankTransactionId', reasons: ['DIRECTION_MISMATCH'] });
    const missing = await confirm([{ bankTransactionId: missingId(), invoicePaymentId: beta.rateIds[0] as string, amount: '10.00' }]);
    expect(missing.status).toBe(404);
    expect(missing.body).toMatchObject({ field: 'allocations.0.bankTransactionId' });
    const zero = await confirm([{ bankTransactionId: free.id, invoicePaymentId: beta.rateIds[0] as string, amount: '0.00' }]);
    expect(zero.status).toBe(400);
  });

  it('annullamento con il motivo: libera il residuo; una seconda volta ⇒ 409; senza motivo ⇒ 400', async () => {
    const noReason = await api<ErrorResponse>(`/payment-matches/${confirmed.id}/cancel`, { body: { reason: ' ' } });
    expect(noReason.status).toBe(400);
    const cancelled = await api<PaymentMatchResponse>(`/payment-matches/${confirmed.id}/cancel`, { body: { reason: 'Rata sbagliata' } });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body).toMatchObject({ status: 'cancelled', cancelReason: 'Rata sbagliata' });
    const detail = await api<BankTransactionResponse>(`/bank-transactions/${confirmed.allocations[0]?.movement.transactionId}`);
    expect(detail.body.reconciliation).toMatchObject({ situation: 'unmatched', allocated: '0.00', matches: [] });
    const again = await api<ErrorResponse>(`/payment-matches/${confirmed.id}/cancel`, { body: { reason: 'Di nuovo' } });
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: 'PAYMENT_MATCH_CONFLICT' });
    const redo = await confirm([{ bankTransactionId: detail.body.id, invoicePaymentId: alfa.rateIds[0] as string, amount: '122.00' }]);
    expect(redo.status).toBe(201);
    const list = await api<ListResponse<PaymentMatchResponse>>('/payment-matches?status=cancelled');
    expect(list.body.items.map((item) => item.id)).toEqual([confirmed.id]);
  });

  it('più movimenti e una rata, o una rata e più movimenti; abbinamento in parte', async () => {
    const reply = await confirm([
      { bankTransactionId: movementOf('Bonifico rate ottobre').id, invoicePaymentId: beta.rateIds[0] as string, amount: '50.00' },
      { bankTransactionId: movementOf('Bonifico rate ottobre').id, invoicePaymentId: beta.rateIds[1] as string, amount: '20.00' },
    ]);
    expect(reply.status, JSON.stringify(reply.body)).toBe(201);
    const detail = await api<BankTransactionResponse>(`/bank-transactions/${movementOf('Bonifico rate ottobre').id}`);
    expect(detail.body.reconciliation).toMatchObject({ situation: 'partially_matched', allocated: '70.00' });
    const partial = await api<BankTransactionListResponse>('/bank-transactions?match=partial');
    expect(partial.body.items.map((item) => item.id)).toEqual([detail.body.id]);
    // rate ancora da pagare in Fatture in Cloud: abbinate (anche in parte) ⇒ «pagata in banca, non in Fatture in Cloud»
    const rates = await api<ListResponse<PaymentMatchInstallmentView>>('/payment-matches/installments?situation=paid_at_bank_not_in_fic');
    expect(rates.body.items.find((item) => item.installmentId === beta.rateIds[1])).toMatchObject({ residual: '10.00', allocated: '20.00' });
    const none = await api<ListResponse<PaymentMatchInstallmentView>>('/payment-matches/installments?situation=partially_matched');
    expect(none.body.total).toBe(0);
  });
});

describe('giroconti esclusi nei due versi', () => {
  it('un movimento in un giroconto confermato non si abbina e non compare nelle proposte', async () => {
    const out = movementOf('Giroconto uno');
    const inc = movementOf('Giroconto uno in entrata');
    const transfer = await api<InternalTransferResponse>('/internal-transfers', { body: { outgoingTransactionId: out.id, incomingTransactionId: inc.id } });
    expect(transfer.status, JSON.stringify(transfer.body)).toBe(201);
    const rate = await invoice({ number: '2026/30', rates: [{ amount: '200.00', due: '2026-10-15' }] });
    const reply = await confirm([{ bankTransactionId: inc.id, invoicePaymentId: rate.rateIds[0] as string, amount: '200.00' }]);
    expect(reply.status).toBe(422);
    expect(reply.body).toMatchObject({ code: 'PAYMENT_MATCH_INVALID', reasons: ['MOVEMENT_IN_TRANSFER'] });
    const body = await proposals();
    expect(body.items.some((p) => p.movement.transactionId === inc.id)).toBe(false);
    const detail = await api<BankTransactionResponse>(`/bank-transactions/${inc.id}`);
    expect(detail.body.reconciliation.situation).toBe('internal_transfer');
  });

  it('un movimento abbinato a una fattura non entra in un giroconto ⇒ 409', async () => {
    const out = movementOf('Giroconto due');
    const inc = movementOf('Giroconto due in entrata');
    const rate = await invoice({ number: '2026/31', rates: [{ amount: '150.00', due: '2026-10-15' }] });
    const matched = await confirm([{ bankTransactionId: inc.id, invoicePaymentId: rate.rateIds[0] as string, amount: '150.00' }]);
    expect(matched.status).toBe(201);
    const transfer = await api<ErrorResponse>('/internal-transfers', { body: { outgoingTransactionId: out.id, incomingTransactionId: inc.id } });
    expect(transfer.status).toBe(409);
    expect(transfer.body).toMatchObject({ code: 'INTERNAL_TRANSFER_CONFLICT' });
  });
});

describe('scarti', () => {
  it('una proposta scartata non torna; due volte ⇒ 409', async () => {
    const movement = movementOf('Pagamento fornitura');
    const body = { bankTransactionId: movement.id, invoicePaymentIds: gamma.rateIds, reason: 'È un altro pagamento' };
    const reply = await api<PaymentMatchDiscardResponse>('/payment-matches/discard', { body });
    expect(reply.status, JSON.stringify(reply.body)).toBe(201);
    expect(reply.body).toMatchObject({ bankTransactionId: movement.id, invoicePaymentIds: gamma.rateIds, reason: 'È un altro pagamento' });
    const after = await proposals();
    expect(after.items.some((p) => p.movement.transactionId === movement.id)).toBe(false);
    const again = await api<ErrorResponse>('/payment-matches/discard', { body });
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: 'PAYMENT_MATCH_CONFLICT' });
  });
});

describe('rate compatibili per l\'abbinamento a mano', () => {
  it('con il movimento: solo le rate aperte del verso e della valuta giusti, dalla più vicina', async () => {
    const free = movementOf('Incasso corsa');
    const reply = await api<ListResponse<PaymentMatchInstallmentView>>(`/payment-matches/installments?transactionId=${free.id}`);
    expect(reply.status).toBe(200);
    expect(reply.body.items.length).toBeGreaterThan(0);
    expect(reply.body.items.every((item) => item.direction === 'issued' && Number(item.residual) > 0)).toBe(true);
    expect(reply.body.items.some((item) => item.installmentId === gamma.rateIds[0])).toBe(false);
  });
});

describe('altra azienda', () => {
  it('abbinamenti, movimenti e rate di un\'altra azienda ⇒ 404', async () => {
    const [match] = (await api<ListResponse<PaymentMatchResponse>>('/payment-matches?status=confirmed')).body.items;
    expect(match).toBeDefined();
    const get = await api<ErrorResponse>(`/payment-matches/${match?.id}`, { session: h.sessionB });
    expect(get.status).toBe(404);
    const cancel = await api<ErrorResponse>(`/payment-matches/${match?.id}/cancel`, { body: { reason: 'Prova' }, session: h.sessionB });
    expect(cancel.status).toBe(404);
    const free = movementOf('Incasso corsa');
    const create = await confirm([{ bankTransactionId: free.id, invoicePaymentId: beta.rateIds[1] as string, amount: '5.00' }], h.sessionB);
    expect(create.status).toBe(404);
    const rates = await api<ErrorResponse>(`/payment-matches/installments?transactionId=${free.id}`, { session: h.sessionB });
    expect(rates.status).toBe(404);
    const otherProposals = await api<PaymentMatchProposalListResponse>('/payment-matches/proposals', { session: h.sessionB });
    expect(otherProposals.body.items).toEqual([]);
    const summary = await api<PaymentMatchSummaryResponse>('/payment-matches/summary', { session: h.sessionB });
    expect(summary.body).toMatchObject({ confirmedMatches: 0, installments: [], movements: [] });
  });
});

describe('conferme in corsa', () => {
  it('due conferme dello stesso movimento su rate diverse: una sola entra, l\'altra ⇒ 409', async () => {
    const free = movementOf('Incasso corsa');
    const first = await invoice({ number: '2026/40', rates: [{ amount: '45.00', due: '2026-10-15' }] });
    const secondRate = await invoice({ number: '2026/41', rates: [{ amount: '45.00', due: '2026-10-15' }] });
    const replies = await Promise.all([
      confirm([{ bankTransactionId: free.id, invoicePaymentId: first.rateIds[0] as string, amount: '45.00' }]),
      confirm([{ bankTransactionId: free.id, invoicePaymentId: secondRate.rateIds[0] as string, amount: '45.00' }]),
    ]);
    expect(replies.map((reply) => reply.status).sort()).toEqual([201, 409]);
    const detail = await api<BankTransactionResponse>(`/bank-transactions/${free.id}`);
    expect(detail.body.reconciliation).toMatchObject({ situation: 'matched', allocated: '45.00' });
    expect(detail.body.reconciliation.matches).toHaveLength(1);
  });
});
