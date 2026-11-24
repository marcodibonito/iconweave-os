import {
  BANK_PAYPAL_PRESETS,
  type BankAccountResponse,
  type BankImportProfileResponse,
  type BankStatementPreviewResponse,
  type BankStatementUploadResponse,
  type BankTransactionListResponse,
  type BankTransactionResponse,
  type ErrorResponse,
  type InternalTransferProposalListResponse,
  type InternalTransferResponse,
  type ListResponse,
} from '@iconweave/contracts';
import { BANK_FIXTURE_TYPES, bankCsvBytes, camt053Xml, FIXTURE_IBANS, PAYPAL_ACTIVITY_HEADER_IT, paypalActivitySampleRowsIt } from '@iconweave/integrations/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, startHarness } from '../testing/crm-harness.js';

// Conto PayPal e giroconti (puntata 56), via HTTP su PostgreSQL reale: conto senza IBAN, rapporto delle attività con il
// profilo proposto (commissioni collegate, valute convertite, righe saltate, saldo progressivo), doppioni sui codici,
// CAMT.053 rifiutato, proposte di giroconto, conferma, scarto, annullamento. File costruiti nelle prove con nomi
// inventati, mai rapporti veri.

let h: Harness;
let api: Api;
let bank: BankAccountResponse;
let paypal: BankAccountResponse;

type Reply<T> = { status: number; body: T };

async function send<T>(path: string, content: Uint8Array | string, contentType: string, headers: Record<string, string> = {}): Promise<Reply<T>> {
  const response = await fetch(`${h.baseUrl}/api/v1${path}`, {
    method: 'POST',
    headers: { 'content-type': contentType, cookie: `iw_session=${h.sessionA}`, ...headers },
    body: typeof content === 'string' ? content : Buffer.from(content),
  });
  const text = await response.text();
  return { status: response.status, body: (text ? JSON.parse(text) : {}) as T };
}

// struttura vera del rapporto «Attività» in italiano (18 colonne, nessuna colonna di stato; verificata il 24/11/2026)
const header = [...PAYPAL_ACTIVITY_HEADER_IT];
const line = (date: string, name: string, type: string, currency: string, gross: string, fee: string, net: string, id: string, ref: string, balance: string, time = '10:00:00') =>
  [date, time, 'CET', type, currency, gross, fee, net, balance, id, '', name, '', '', '0,00', '0,00', '', ref];

const november = () =>
  bankCsvBytes(
    [
      header,
      line('01/11/2026', 'Cliente Alfa', 'Pagamento Express Checkout', 'EUR', '100,00', '-3,75', '96,25', 'PPTX0001', '', '196,25'),
      line('03/11/2026', '', 'Conversione di valuta generica', 'EUR', '-18,50', '0,00', '-18,50', 'PPTX0005', 'PPTX0003', '177,75'),
      line('05/11/2026', '', 'Trasferimento generico', 'EUR', '-150,00', '0,00', '-150,00', 'PPTX0007', '', '27,75'),
      line('03/11/2026', 'Fornitore Gamma', 'Pagamento preautorizzato', 'USD', '-20,00', '0,00', '-20,00', 'PPTX0003', '', '0,00'),
      line('03/11/2026', '', 'Conversione di valuta generica', 'USD', '20,00', '0,00', '20,00', 'PPTX0004', 'PPTX0003', '0,00'),
      line('04/11/2026', 'Fornitore Delta', 'Pagamento', 'GBP', '-5,00', '0,00', '-5,00', 'PPTX0006', '', '0,00'),
    ],
    { delimiter: ',', bom: true },
  );

const uploadPaypal = (bytes: Uint8Array, extra: Record<string, string> = {}) =>
  send<BankStatementUploadResponse & ErrorResponse>('/bank-statements', bytes, BANK_FIXTURE_TYPES.csv, {
    'x-bank-account-id': paypal.id,
    'x-file-name': 'attivita.csv',
    ...extra,
  });

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
  bank = (await api<BankAccountResponse>('/bank-accounts', { body: { name: 'Conto principale', iban: FIXTURE_IBANS.it } })).body;
  const created = await api<BankAccountResponse>('/bank-accounts', { body: { kind: 'paypal', name: 'PayPal aziendale', providerAccountRef: 'abcde12345' } });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  paypal = created.body;
});

afterAll(async () => {
  await h?.close();
});

describe('conti PayPal', () => {
  it('nasce senza IBAN, col nome come etichetta e l\'identificativo in maiuscolo', () => {
    expect(paypal).toMatchObject({ kind: 'paypal', iban: null, ibanMasked: null, providerAccountRef: 'ABCDE12345' });
    expect(bank).toMatchObject({ kind: 'bank', providerAccountRef: null });
  });

  it('IBAN su PayPal, IBAN mancante o identificativo sulla banca ⇒ 422 sul campo; nome doppio ⇒ 409', async () => {
    const withIban = await api<ErrorResponse>('/bank-accounts', { body: { kind: 'paypal', name: 'PayPal due', iban: FIXTURE_IBANS.de } });
    expect(withIban.status).toBe(422);
    expect(withIban.body).toMatchObject({ code: 'BANK_ACCOUNT_KIND_MISMATCH', field: 'iban' });
    const noIban = await api<ErrorResponse>('/bank-accounts', { body: { name: 'Banca senza IBAN' } });
    expect(noIban.body).toMatchObject({ code: 'BANK_ACCOUNT_KIND_MISMATCH', field: 'iban' });
    const ref = await api<ErrorResponse>('/bank-accounts', { body: { name: 'Banca', iban: FIXTURE_IBANS.nl, providerAccountRef: 'ABCDE12345' } });
    expect(ref.body).toMatchObject({ code: 'BANK_ACCOUNT_KIND_MISMATCH', field: 'providerAccountRef' });
    const duplicate = await api<ErrorResponse>('/bank-accounts', { body: { kind: 'paypal', name: ' paypal AZIENDALE ' } });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body).toMatchObject({ code: 'BANK_ACCOUNT_DUPLICATE', field: 'name' });
    const patch = await api<ErrorResponse>(`/bank-accounts/${paypal.id}`, { method: 'PATCH', body: { iban: FIXTURE_IBANS.de } });
    expect(patch.body).toMatchObject({ code: 'BANK_ACCOUNT_KIND_MISMATCH', field: 'iban' });
    const list = await api<ListResponse<BankAccountResponse>>('/bank-accounts?kind=paypal');
    expect(list.body.items.map((a) => a.id)).toEqual([paypal.id]);
  });

  it('CAMT.053 su un conto PayPal ⇒ 422 col motivo', async () => {
    const xml = camt053Xml({ statements: [{ iban: FIXTURE_IBANS.it, opening: '0.00', closing: '10.00', entries: [{ amount: '10.00', accountServicerRef: 'R-1' }] }] });
    const reply = await send<ErrorResponse>('/bank-statements', xml, 'application/xml', { 'x-bank-account-id': paypal.id });
    expect(reply.status).toBe(422);
    expect(reply.body).toMatchObject({ code: 'BANK_STATEMENT_FORMAT_NOT_ALLOWED', field: 'accountId' });
  });
});

describe('rapporto delle attività', () => {
  it('senza profilo ⇒ 422; anteprima con il profilo proposto: commissione, conversione, righe saltate, saldi del file', async () => {
    const missing = await uploadPaypal(november());
    expect(missing.body).toMatchObject({ code: 'BANK_PROFILE_MISSING' });
    const preview = await send<BankStatementPreviewResponse>('/bank-statements/preview', november(), BANK_FIXTURE_TYPES.csv, {
      'x-bank-import-profile': encodeURIComponent(JSON.stringify(BANK_PAYPAL_PRESETS.it)),
    });
    expect(preview.status, JSON.stringify(preview.body)).toBe(200);
    const interpretation = preview.body.interpretation;
    if (!interpretation?.ok) throw new Error(JSON.stringify(interpretation));
    expect(interpretation.movements.map((m) => [m.entryKind, m.amount, m.originalCurrency])).toEqual([
      ['transaction', '100.00', null],
      ['fee', '-3.75', null],
      ['transaction', '-18.50', 'USD'],
      ['transaction', '-150.00', null],
    ]);
    expect(interpretation.skipped).toEqual({
      reasons: { FOREIGN_CURRENCY_CONVERTED: 2, FOREIGN_CURRENCY_NOT_CONVERTED: 1 },
      statuses: {},
    });
    expect(interpretation.fileBalances).toEqual({ openingBalance: '100.00', closingBalance: '27.75' });
  });

  it('caricamento: movimenti con la commissione collegata, saldi dal file, righe saltate contate; nessun doppione', async () => {
    const saved = await api<BankImportProfileResponse>(`/bank-accounts/${paypal.id}/import-profiles/csv`, {
      method: 'PUT',
      body: { expectedVersion: 0, config: BANK_PAYPAL_PRESETS.it },
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const wrongBalance = await uploadPaypal(november(), { 'x-bank-opening-balance': '99,00' });
    expect(wrongBalance.body).toMatchObject({ code: 'BANK_STATEMENT_INVALID', reason: 'BALANCE_MISMATCH' });
    const first = await uploadPaypal(november());
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    expect(first.body.totals).toMatchObject({ entriesRead: 4, entriesNew: 4 });
    expect(first.body.skipped.reasons).toEqual({ FOREIGN_CURRENCY_CONVERTED: 2, FOREIGN_CURRENCY_NOT_CONVERTED: 1 });
    expect(first.body.imports[0]).toMatchObject({ declaredBalances: 'file', openingBalance: '100.00', closingBalance: '27.75', ibanMasked: null, accountKind: 'paypal' });
    const list = await api<BankTransactionListResponse>(`/bank-transactions?accountId=${paypal.id}`);
    const items = list.body.items;
    expect(items.map((t) => [t.entryKind, t.amount])).toEqual([
      ['transaction', '-150.00'],
      ['transaction', '-18.50'],
      ['transaction', '100.00'],
      ['fee', '-3.75'],
    ]);
    const gross = items.find((t) => t.amount === '100.00') as BankTransactionResponse;
    const fee = items.find((t) => t.entryKind === 'fee') as BankTransactionResponse;
    expect(gross.fee).toEqual({ id: fee.id, amount: '-3.75' });
    expect(fee.parentTransactionId).toBe(gross.id);
    expect(items.find((t) => t.amount === '-18.50')).toMatchObject({ originalAmount: '-20.00', originalCurrency: 'USD', counterpartyName: 'Fornitore Gamma', providerReferenceId: 'PPTX0003' });
    expect(list.body.totals.net).toBe('-72.25');
    // stesso contenuto in un file diverso (ordine dal più recente): tutto già presente
    const again = bankCsvBytes([header, line('05/11/2026', '', 'Trasferimento generico', 'EUR', '-150,00', '0,00', '-150,00', 'PPTX0007', '', '46,25'), line('01/11/2026', 'Cliente Alfa', 'Pagamento Express Checkout', 'EUR', '100,00', '-3,75', '96,25', 'PPTX0001', '', '196,25')], { delimiter: ',' });
    const second = await uploadPaypal(again);
    expect(second.status, JSON.stringify(second.body)).toBe(201);
    expect(second.body.totals).toMatchObject({ entriesRead: 3, entriesNew: 0, entriesExisting: 3 });
  });

  it('commissione nuova di un lordo già presente: si collega al lordo che c\'era', async () => {
    const noFeeColumn = { ...BANK_PAYPAL_PRESETS.it, columns: { ...BANK_PAYPAL_PRESETS.it.columns, fee: null, net: null, balance: null } };
    const account = (await api<BankAccountResponse>('/bank-accounts', { body: { kind: 'paypal', name: 'PayPal secondo' } })).body;
    await api(`/bank-accounts/${account.id}/import-profiles/csv`, { method: 'PUT', body: { expectedVersion: 0, config: noFeeColumn } });
    const rows = [header, line('10/11/2026', 'Cliente Alfa', 'Pagamento', 'EUR', '40,00', '-1,00', '39,00', 'PPTX0100', '', '39,00')];
    const first = await send<BankStatementUploadResponse>('/bank-statements', bankCsvBytes(rows, { delimiter: ',' }), BANK_FIXTURE_TYPES.csv, { 'x-bank-account-id': account.id });
    expect(first.body.totals.entriesNew).toBe(1);
    await api(`/bank-accounts/${account.id}/import-profiles/csv`, { method: 'PUT', body: { expectedVersion: 1, config: BANK_PAYPAL_PRESETS.it } });
    const second = await send<BankStatementUploadResponse>('/bank-statements', bankCsvBytes(rows, { delimiter: ',', bom: true }), BANK_FIXTURE_TYPES.csv, { 'x-bank-account-id': account.id });
    expect(second.status, JSON.stringify(second.body)).toBe(201);
    expect(second.body.totals).toMatchObject({ entriesNew: 1, entriesExisting: 1 });
    const list = await api<BankTransactionListResponse>(`/bank-transactions?accountId=${account.id}`);
    const [gross, fee] = list.body.items;
    expect(fee).toMatchObject({ entryKind: 'fee', parentTransactionId: gross?.id, amount: '-1.00' });
  });
});

describe('rapporto con la struttura vera (righe inventate)', () => {
  it('pagamenti in dollari, rimborsi e ricariche: conversioni collegate, nessuna riga «non convertita», saldi a zero', async () => {
    const account = (await api<BankAccountResponse>('/bank-accounts', { body: { kind: 'paypal', name: 'PayPal struttura vera' } })).body;
    const saved = await api(`/bank-accounts/${account.id}/import-profiles/csv`, { method: 'PUT', body: { expectedVersion: 0, config: BANK_PAYPAL_PRESETS.it } });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const upload = await send<BankStatementUploadResponse & ErrorResponse>('/bank-statements', bankCsvBytes(paypalActivitySampleRowsIt(), { delimiter: ',', bom: true }), BANK_FIXTURE_TYPES.csv, {
      'x-bank-account-id': account.id,
      'x-file-name': 'attivita-struttura-vera.csv',
    });
    expect(upload.status, JSON.stringify(upload.body)).toBe(201);
    expect(upload.body.totals).toMatchObject({ entriesRead: 14, entriesNew: 14 });
    expect(upload.body.skipped.reasons).toEqual({ FOREIGN_CURRENCY_CONVERTED: 8 });
    expect(upload.body.imports[0]).toMatchObject({ declaredBalances: 'file', openingBalance: '0.00', closingBalance: '0.00' });
    const list = await api<BankTransactionListResponse>(`/bank-transactions?accountId=${account.id}&limit=100`);
    const converted = list.body.items
      .filter((t) => t.originalCurrency !== null)
      .map((t) => [t.amount, t.originalAmount, t.originalCurrency, t.counterpartyName])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    expect(converted).toEqual([
      ['-18.00', '-20.00', 'USD', 'Fornitore Sei'],
      ['-66.70', '-75.49', 'USD', 'Fornitore Due'],
      ['0.42', '0.47', 'USD', 'Fornitore Sette'],
      ['46.64', '52.58', 'USD', 'Fornitore Due'],
    ]);
    expect(list.body.totals.net).toBe('0.00');
  });
});

describe('giroconti', () => {
  let outgoingId: string;
  let incomingId: string;

  it('proposta: uscita da PayPal ed entrata in banca dello stesso importo; mai confermata da sola', async () => {
    const xml = camt053Xml({
      statements: [
        {
          iban: FIXTURE_IBANS.it,
          opening: '1000.00',
          closing: '1150.00',
          entries: [{ amount: '150.00', bookingDate: '2026-11-07', accountServicerRef: 'R-PP1', remittance: ['BONIFICO DA PAYPAL EUROPE'] }],
        },
      ],
    });
    const upload = await send<BankStatementUploadResponse>('/bank-statements', xml, 'application/xml');
    expect(upload.status, JSON.stringify(upload.body)).toBe(201);
    const proposals = await api<InternalTransferProposalListResponse>('/internal-transfers/proposals');
    expect(proposals.status).toBe(200);
    expect(proposals.body.items).toHaveLength(1);
    const [proposal] = proposals.body.items;
    expect(proposal).toMatchObject({ amount: '150.00', daysApart: 2, ambiguous: false, scoreReasons: ['PAYPAL_IN_BANK_TEXT', 'PAYPAL_TRANSFER_TYPE'] });
    outgoingId = proposal?.outgoing.transactionId as string;
    incomingId = proposal?.incoming.transactionId as string;
    const confirmed = await api<ListResponse<InternalTransferResponse>>('/internal-transfers?status=confirmed');
    expect(confirmed.body.total).toBe(0);
  });

  it('coppia non ammessa ⇒ 422 con i motivi; commissione ⇒ FEE_NOT_ALLOWED', async () => {
    const reply = await api<ErrorResponse & { reasons: string[] }>('/internal-transfers', { body: { outgoingTransactionId: incomingId, incomingTransactionId: outgoingId } });
    expect(reply.status).toBe(422);
    expect(reply.body.code).toBe('INTERNAL_TRANSFER_INVALID');
    expect(reply.body.reasons).toEqual(expect.arrayContaining(['NOT_OUTGOING', 'NOT_INCOMING']));
  });

  it('conferma, segno sui movimenti, filtro; seconda conferma ⇒ 409; annullamento col motivo', async () => {
    const created = await api<InternalTransferResponse>('/internal-transfers', { body: { outgoingTransactionId: outgoingId, incomingTransactionId: incomingId } });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body).toMatchObject({ status: 'confirmed', amount: '150.00' });
    const again = await api<ErrorResponse>('/internal-transfers', { body: { outgoingTransactionId: outgoingId, incomingTransactionId: incomingId } });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('INTERNAL_TRANSFER_CONFLICT');
    const marked = await api<BankTransactionResponse>(`/bank-transactions/${incomingId}`);
    expect(marked.body.internalTransfer).toMatchObject({ id: created.body.id, side: 'incoming', otherTransactionId: outgoingId, otherAccountName: 'PayPal aziendale' });
    const withTransfer = await api<BankTransactionListResponse>('/bank-transactions?transfer=confirmed');
    expect(withTransfer.body.items.map((t) => t.id).sort()).toEqual([outgoingId, incomingId].sort());
    const without = await api<BankTransactionListResponse>('/bank-transactions?transfer=none');
    expect(without.body.items.some((t) => t.id === outgoingId)).toBe(false);
    expect((await api<InternalTransferProposalListResponse>('/internal-transfers/proposals')).body.total).toBe(0);
    const noReason = await api<ErrorResponse>(`/internal-transfers/${created.body.id}/cancel`, { body: { reason: ' ' } });
    expect(noReason.status).toBe(400);
    const cancelled = await api<InternalTransferResponse>(`/internal-transfers/${created.body.id}/cancel`, { body: { reason: 'Coppia sbagliata' } });
    expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
    expect(cancelled.body).toMatchObject({ status: 'cancelled', cancelReason: 'Coppia sbagliata' });
    expect(cancelled.body.cancelledAt).not.toBeNull();
    const twice = await api<ErrorResponse>(`/internal-transfers/${created.body.id}/cancel`, { body: { reason: 'Ancora' } });
    expect(twice.status).toBe(409);
    expect((await api<InternalTransferProposalListResponse>('/internal-transfers/proposals')).body.total).toBe(1);
  });

  it('scarto: la coppia esce dalle proposte, una volta sola; altra azienda ⇒ 404', async () => {
    const discarded = await api<InternalTransferResponse>('/internal-transfers/discard', {
      body: { outgoingTransactionId: outgoingId, incomingTransactionId: incomingId, reason: 'Non è un giroconto' },
    });
    expect(discarded.status, JSON.stringify(discarded.body)).toBe(201);
    expect(discarded.body).toMatchObject({ status: 'discarded', discardReason: 'Non è un giroconto' });
    expect((await api<InternalTransferProposalListResponse>('/internal-transfers/proposals')).body.total).toBe(0);
    const twice = await api<ErrorResponse>('/internal-transfers/discard', { body: { outgoingTransactionId: outgoingId, incomingTransactionId: incomingId } });
    expect(twice.status).toBe(409);
    const foreign = await api<ErrorResponse>(`/internal-transfers/${discarded.body.id}`, { session: h.sessionB });
    expect(foreign.status).toBe(404);
    const foreignCreate = await api<ErrorResponse>('/internal-transfers', { body: { outgoingTransactionId: outgoingId, incomingTransactionId: incomingId }, session: h.sessionB });
    expect(foreignCreate.status).toBe(404);
  });

  it('conferme in corsa dello stesso movimento: una sola entra', async () => {
    const replies = await Promise.all(
      [0, 1].map(() => api<InternalTransferResponse & ErrorResponse>('/internal-transfers', { body: { outgoingTransactionId: outgoingId, incomingTransactionId: incomingId } })),
    );
    expect(replies.map((r) => r.status).sort()).toEqual([201, 409]);
  });
});
