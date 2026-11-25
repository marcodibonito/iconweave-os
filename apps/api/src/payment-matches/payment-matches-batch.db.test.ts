import { randomUUID } from 'node:crypto';
import type {
  BankAccountResponse,
  BankStatementUploadResponse,
  BankTransactionListResponse,
  BankTransactionResponse,
  ErrorResponse,
  PaymentMatchBatchResponse,
  PaymentMatchProposalListResponse,
  PaymentMatchProposalResponse,
} from '@iconweave/contracts';
import { sql } from '@iconweave/database';
import { camt053Xml, FIXTURE_IBANS } from '@iconweave/integrations/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, missingId, startHarness } from '../testing/crm-harness.js';

// Riconciliazione, puntata 57 (Prompt 2), via HTTP su PostgreSQL reale: grado delle proposte calcolato su tutto e
// filtrato dopo, filtro per grado, conferma in blocco con riuscite e rifiuti misti (ogni proposta nella sua
// transazione), altra azienda ⇒ elemento non trovato, due blocchi in corsa ⇒ un solo abbinamento per proposta, scarti in
// blocco con un solo motivo, corpo vuoto o oltre 50 ⇒ 400 con `field`. Nomi e numeri inventati.

let h: Harness;
let api: Api;
let main: BankAccountResponse;
let second: BankAccountResponse;
const tx = new Map<string, BankTransactionResponse>();
let clientId: string;
let supplierId: string;

async function upload(xml: string): Promise<{ status: number; body: BankStatementUploadResponse & ErrorResponse }> {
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

async function rateOf(input: { direction?: 'issued' | 'received'; number: string; amount: string; due: string }): Promise<string> {
  const direction = input.direction ?? 'issued';
  const counterpart = direction === 'issued' ? sql`${clientId}::uuid, null` : sql`null, ${supplierId}::uuid`;
  const [row] = await h.db.execute<{ id: string }>(sql`
    insert into invoices (organization_id, direction, document_type, fic_document_id, number, issue_date, client_id, supplier_id,
      net_amount, vat_amount, total_amount, source_hash)
    values (${h.organizationA}, ${direction}, 'invoice', ${randomUUID()}, ${input.number}, '2026-10-01', ${counterpart},
      ${input.amount}, 0, ${input.amount}, 'h')
    returning id`);
  const [rate] = await h.db.execute<{ id: string }>(sql`
    insert into invoice_payments (organization_id, invoice_id, fic_payment_id, due_date, amount, status, paid_on, source_hash)
    values (${h.organizationA}, ${row?.id}, ${randomUUID()}, ${input.due}, ${input.amount}, 'not_paid', null, 'h')
    returning id`);
  return rate?.id as string;
}

const movementOf = (remittance: string) => {
  const found = tx.get(remittance);
  if (!found) throw new Error(`movimento ${remittance} mancante`);
  return found;
};
const proposals = async (query = '') => (await api<PaymentMatchProposalListResponse>(`/payment-matches/proposals${query}`)).body;
const proposalOf = (list: PaymentMatchProposalListResponse, remittance: string): PaymentMatchProposalResponse | undefined =>
  list.items.find((p) => p.movement.transactionId === movementOf(remittance).id);
const one = (movement: string, rate: string, amount: string) => ({ allocations: [{ bankTransactionId: movementOf(movement).id, invoicePaymentId: rate, amount }] });
const batch = (items: unknown[], session?: string) =>
  api<PaymentMatchBatchResponse & ErrorResponse>('/payment-matches/batch', { body: { proposals: items }, ...(session ? { session } : {}) });
const allocatedOf = async (remittance: string) => (await api<BankTransactionResponse>(`/bank-transactions/${movementOf(remittance).id}`)).body.reconciliation;

const rates: Record<string, string> = {};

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
    entry('90.00', 'Fattura 2026/20', 'ALFA SERVIZI SRL'),
    entry('70.00', 'Bonifico', 'Altro Nome'),
    entry('45.00', 'Saldo uno', 'Beta'),
    entry('-61.00', 'Pagamento G-77', 'Gamma Forniture'),
  ];
  const sum = (list: typeof mainEntries) => list.reduce((total, e) => total + (e.indicator === 'DBIT' ? -1 : 1) * Number(e.amount), 0);
  const first = await upload(
    camt053Xml({ statements: [{ iban: FIXTURE_IBANS.it, opening: '1000.00', closing: (1000 + sum(mainEntries)).toFixed(2), entries: mainEntries }] }),
  );
  expect(first.status, JSON.stringify(first.body)).toBe(201);
  const secondEntries = [entry('45.00', 'Saldo due', 'Beta')];
  const other = await upload(
    camt053Xml({ statements: [{ iban: FIXTURE_IBANS.de, opening: '0.00', closing: sum(secondEntries).toFixed(2), entries: secondEntries }] }),
  );
  expect(other.status, JSON.stringify(other.body)).toBe(201);
  const list = await api<BankTransactionListResponse>('/bank-transactions?limit=100');
  for (const item of list.body.items) tx.set(item.remittance ?? '', item);
  rates.a = await rateOf({ number: '2026/15', amount: '122.00', due: '2026-10-14' });
  rates.b = await rateOf({ number: '2026/20', amount: '90.00', due: '2026-10-15' });
  rates.c = await rateOf({ number: '2026/21', amount: '70.00', due: '2026-10-01' });
  rates.d = await rateOf({ number: '2026/22', amount: '45.00', due: '2026-10-15' });
  rates.g = await rateOf({ direction: 'received', number: 'G-77', amount: '61.00', due: '2026-10-16' });
});

afterAll(async () => {
  await h?.close();
});

const rate = (name: string) => rates[name] as string;

describe('grado delle proposte', () => {
  it('sicure, probabili e da scegliere, prima le sicure, con i motivi; conteggi per grado', async () => {
    const body = await proposals();
    expect(proposalOf(body, 'Saldo fattura 2026/15')).toMatchObject({ confidence: 'sure', confidenceReasons: [] });
    expect(proposalOf(body, 'Fattura 2026/20')).toMatchObject({ confidence: 'sure' });
    expect(proposalOf(body, 'Pagamento G-77')).toMatchObject({ confidence: 'sure' });
    expect(proposalOf(body, 'Bonifico')).toMatchObject({ confidence: 'likely', confidenceReasons: ['DATES_NOT_NEAR', 'NO_DOCUMENT_EVIDENCE'] });
    expect(proposalOf(body, 'Saldo uno')).toMatchObject({ confidence: 'to_choose', ambiguous: true });
    expect(proposalOf(body, 'Saldo due')).toMatchObject({ confidence: 'to_choose' });
    expect(body.items.map((p) => p.confidence)).toEqual(['sure', 'sure', 'sure', 'likely', 'to_choose', 'to_choose']);
    expect(body).toMatchObject({ byConfidence: { sure: 3, likely: 1, to_choose: 2 }, nearDays: 7, total: 6 });
  });

  it('il grado si calcola su tutto e i filtri vengono dopo: sul solo conto principale la rata resta «da scegliere»', async () => {
    const onMain = await proposals(`?accountId=${main.id}`);
    expect(onMain.items.every((p) => p.movement.accountId === main.id)).toBe(true);
    expect(proposalOf(onMain, 'Saldo uno')).toMatchObject({ confidence: 'to_choose' });
    expect(onMain.byConfidence).toEqual({ sure: 3, likely: 1, to_choose: 1 });
    const onSecond = await proposals(`?accountId=${second.id}`);
    expect(onSecond.items.map((p) => p.movement.transactionId)).toEqual([movementOf('Saldo due').id]);
  });

  it('filtro per grado; grado sconosciuto ⇒ 400 sul campo', async () => {
    const sure = await proposals('?confidence=sure');
    expect(sure.items.map((p) => p.confidence)).toEqual(['sure', 'sure', 'sure']);
    expect(sure.total).toBe(3);
    expect(sure.byConfidence).toEqual({ sure: 3, likely: 1, to_choose: 2 });
    const received = await proposals('?confidence=sure&direction=received');
    expect(received.items.map((p) => p.movement.transactionId)).toEqual([movementOf('Pagamento G-77').id]);
    const wrong = await api<ErrorResponse>('/payment-matches/proposals?confidence=certa');
    expect(wrong.status).toBe(400);
    expect(wrong.body).toMatchObject({ code: 'REQUEST_INVALID', field: 'confidence' });
  });
});

describe('conferma in blocco', () => {
  it('corpo vuoto, oltre 50 o con una proposta senza rate ⇒ 400 con il campo', async () => {
    const empty = await batch([]);
    expect(empty.status).toBe(400);
    expect(empty.body).toMatchObject({ code: 'REQUEST_INVALID', field: 'proposals' });
    const many = await batch(Array.from({ length: 51 }, () => one('Fattura 2026/20', rate('b'), '90.00')));
    expect(many.status).toBe(400);
    expect(many.body).toMatchObject({ code: 'REQUEST_INVALID', field: 'proposals' });
    const noRates = await batch([{ allocations: [] }]);
    expect(noRates.body).toMatchObject({ code: 'REQUEST_INVALID', field: 'proposals.0.allocations' });
    expect((await allocatedOf('Fattura 2026/20')).allocated).toBe('0.00');
  });

  it('riuscite e rifiuti misti: ognuna nella sua transazione, il codice di sempre per ogni rifiuto', async () => {
    const reply = await batch([
      one('Saldo fattura 2026/15', rate('a'), '122.00'),
      one('Fattura 2026/20', rate('b'), '91.00'),
      one('Bonifico', rate('g'), '61.00'),
      { allocations: [{ bankTransactionId: missingId(), invoicePaymentId: rate('c'), amount: '70.00' }] },
      one('Saldo fattura 2026/15', rate('a'), '122.00'),
      one('Fattura 2026/20', rate('b'), '90.00'),
    ]);
    expect(reply.status, JSON.stringify(reply.body)).toBe(200);
    expect(reply.body).toMatchObject({ succeeded: 2, failed: 4 });
    const [ok, tooHigh, direction, missing, again, second] = reply.body.results;
    expect(ok).toMatchObject({ index: 0, ok: true, code: null, key: `${movementOf('Saldo fattura 2026/15').id}:${rate('a')}` });
    expect(ok?.matchId).toEqual(expect.any(String));
    expect(tooHigh).toMatchObject({ index: 1, ok: false, code: 'PAYMENT_MATCH_AMOUNT_TOO_HIGH', field: 'allocations.0.amount', limit: 'movement', available: '90.00' });
    expect(direction).toMatchObject({ ok: false, code: 'PAYMENT_MATCH_INVALID', reasons: ['DIRECTION_MISMATCH'] });
    expect(missing).toMatchObject({ ok: false, code: 'NOT_FOUND', field: 'allocations.0.bankTransactionId', matchId: null });
    expect(again).toMatchObject({ ok: false, code: 'PAYMENT_MATCH_RESIDUAL_EXCEEDED', available: '0.00' });
    expect(second).toMatchObject({ index: 5, ok: true });
    expect(await allocatedOf('Saldo fattura 2026/15')).toMatchObject({ situation: 'matched', allocated: '122.00' });
    expect((await allocatedOf('Saldo fattura 2026/15')).matches).toHaveLength(1);
    expect(await allocatedOf('Fattura 2026/20')).toMatchObject({ situation: 'matched', allocated: '90.00' });
    expect(await allocatedOf('Bonifico')).toMatchObject({ situation: 'unmatched' });
  });

  it('altra azienda: l\'elemento è rifiutato come non trovato, nulla si scrive', async () => {
    const reply = await batch([one('Bonifico', rate('c'), '70.00')], h.sessionB);
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({ succeeded: 0, failed: 1 });
    expect(reply.body.results[0]).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect(await allocatedOf('Bonifico')).toMatchObject({ situation: 'unmatched' });
  });

  it('due blocchi in corsa sulle stesse proposte: un solo abbinamento per proposta', async () => {
    const items = [one('Pagamento G-77', rate('g'), '61.00'), one('Bonifico', rate('c'), '70.00')];
    const replies = await Promise.all([batch(items), batch(items)]);
    expect(replies.map((reply) => reply.status)).toEqual([200, 200]);
    for (const index of [0, 1]) {
      const outcomes = replies.map((reply) => reply.body.results[index]);
      expect(outcomes.filter((outcome) => outcome?.ok)).toHaveLength(1);
      expect(outcomes.find((outcome) => !outcome?.ok)).toMatchObject({ code: 'PAYMENT_MATCH_RESIDUAL_EXCEEDED' });
    }
    expect((await allocatedOf('Pagamento G-77')).matches).toHaveLength(1);
    expect((await allocatedOf('Bonifico')).matches).toHaveLength(1);
    const [count] = await h.db.execute<{ n: number }>(sql`
      select count(*)::int as n from payment_match_allocations where organization_id = ${h.organizationA}
        and invoice_payment_id in (${rate('g')}, ${rate('c')})`);
    expect(count?.n).toBe(2);
  });
});

describe('scarto in blocco', () => {
  const discard = (body: unknown, session?: string) =>
    api<PaymentMatchBatchResponse & ErrorResponse>('/payment-matches/discard/batch', { body, ...(session ? { session } : {}) });
  const both = () => [
    { bankTransactionId: movementOf('Saldo uno').id, invoicePaymentIds: [rate('d')] },
    { bankTransactionId: movementOf('Saldo due').id, invoicePaymentIds: [rate('d')] },
  ];

  it('senza motivo, vuoto o oltre 50 ⇒ 400 con il campo', async () => {
    expect((await discard({ proposals: both(), reason: ' ' })).body).toMatchObject({ code: 'REQUEST_INVALID', field: 'reason' });
    expect((await discard({ proposals: [], reason: 'x' })).body).toMatchObject({ code: 'REQUEST_INVALID', field: 'proposals' });
    const many = Array.from({ length: 51 }, () => both()[0]);
    const tooMany = await discard({ proposals: many, reason: 'x' });
    expect(tooMany.status).toBe(400);
    expect(tooMany.body).toMatchObject({ field: 'proposals' });
  });

  it('un solo motivo per tutte; di nuovo ⇒ già scartate; altra azienda ⇒ non trovato; non tornano tra le proposte', async () => {
    const other = await discard({ proposals: both(), reason: 'Prova' }, h.sessionB);
    expect(other.body.results.map((result) => result.code)).toEqual(['NOT_FOUND', 'NOT_FOUND']);
    const reply = await discard({ proposals: both(), reason: 'Pagamenti di un altro cliente' });
    expect(reply.status, JSON.stringify(reply.body)).toBe(200);
    expect(reply.body).toMatchObject({ succeeded: 2, failed: 0 });
    expect(reply.body.results.every((result) => result.ok && typeof result.discardId === 'string')).toBe(true);
    const [stored] = await h.db.execute<{ n: number; reasons: number }>(sql`
      select count(*)::int as n, count(distinct reason)::int as reasons from payment_match_discards where organization_id = ${h.organizationA}`);
    expect(stored).toEqual({ n: 2, reasons: 1 });
    const again = await discard({ proposals: both(), reason: 'Di nuovo' });
    expect(again.body).toMatchObject({ succeeded: 0, failed: 2 });
    expect(again.body.results.map((result) => result.code)).toEqual(['PAYMENT_MATCH_CONFLICT', 'PAYMENT_MATCH_CONFLICT']);
    const after = await proposals();
    expect(proposalOf(after, 'Saldo uno')).toBeUndefined();
    expect(proposalOf(after, 'Saldo due')).toBeUndefined();
  });
});
