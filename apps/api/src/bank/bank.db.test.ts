import type {
  BankAccountResponse,
  BankStatementImportResponse,
  BankStatementUploadResponse,
  BankTransactionListResponse,
  BankTransactionResponse,
  ErrorResponse,
  ListResponse,
} from '@iconweave/contracts';
import { camt053Xml, FIXTURE_IBANS } from '@iconweave/integrations/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, missingId, startHarness } from '../testing/crm-harness.js';

// Conti bancari, caricamento degli estratti CAMT.053 e movimenti via HTTP, su PostgreSQL reale (puntata 55). File
// costruiti a mano, mai estratti veri.

let h: Harness;
let api: Api;

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
});

afterAll(async () => {
  await h?.close();
});

interface UploadReply<T> {
  status: number;
  body: T;
}

async function upload<T = BankStatementUploadResponse>(
  content: string | Uint8Array,
  options: { fileName?: string; session?: string | null; contentType?: string } = {},
): Promise<UploadReply<T>> {
  const headers: Record<string, string> = { 'content-type': options.contentType ?? 'application/xml' };
  if (options.fileName !== undefined) headers['x-file-name'] = encodeURIComponent(options.fileName);
  const session = options.session === undefined ? h.sessionA : options.session;
  if (session !== null) headers.cookie = `iw_session=${session}`;
  const response = await fetch(`${h.baseUrl}/api/v1/bank-statements`, {
    method: 'POST',
    headers,
    body: typeof content === 'string' ? content : Buffer.from(content),
  });
  const text = await response.text();
  return { status: response.status, body: (text ? JSON.parse(text) : {}) as T };
}

async function createAccount(body: Record<string, unknown>, session?: string): Promise<BankAccountResponse> {
  const reply = await api<BankAccountResponse>('/bank-accounts', { body, ...(session ? { session } : {}) });
  expect(reply.status, JSON.stringify(reply.body)).toBe(201);
  return reply.body;
}

const october = (entries: Parameters<typeof camt053Xml>[0]['statements'][number]['entries'], iban: string = FIXTURE_IBANS.it) => {
  const total = entries.reduce((sum, entry) => {
    const cents = Math.round(Number(entry.amount) * 100);
    return sum + (entry.status && entry.status !== 'BOOK' ? 0 : entry.indicator === 'DBIT' ? -cents : cents);
  }, 0);
  return camt053Xml({ statements: [{ iban, opening: '1000.00', closing: ((100_000 + total) / 100).toFixed(2), entries }] });
};

describe('accesso', () => {
  it('senza sessione ⇒ 401 su ogni indirizzo', async () => {
    expect((await api('/bank-accounts', { session: null })).status).toBe(401);
    expect((await api('/bank-transactions', { session: null })).status).toBe(401);
    expect((await api('/bank-statements', { session: null })).status).toBe(401);
    expect((await upload(october([]), { session: null })).status).toBe(401);
  });
});

describe('conti', () => {
  let account: BankAccountResponse;

  it('crea un conto con IBAN normalizzato e coperto', async () => {
    account = await createAccount({ name: 'Conto principale', iban: 'it60 x054 2811 1010 0000 0123 456' });
    expect(account).toMatchObject({
      iban: FIXTURE_IBANS.it,
      ibanMasked: 'IT60 •••• •••• 3456',
      currency: 'EUR',
      active: true,
      hasStatements: false,
      lastStatement: null,
      transactionCount: 0,
    });
  });

  it('IBAN non valido ⇒ 422 sul campo iban col motivo', async () => {
    const reply = await api<ErrorResponse & { reason: string }>('/bank-accounts', {
      body: { name: 'Sbagliato', iban: 'IT61X0542811101000000123456' },
    });
    expect(reply.status).toBe(422);
    expect(reply.body).toMatchObject({ code: 'BANK_ACCOUNT_IBAN_INVALID', field: 'iban', reason: 'IBAN_CHECKSUM' });
  });

  it('IBAN doppio ⇒ 409 sul campo iban; in un\'altra azienda è ammesso', async () => {
    const reply = await api<ErrorResponse>('/bank-accounts', { body: { name: 'Doppio', iban: FIXTURE_IBANS.it } });
    expect(reply.status).toBe(409);
    expect(reply.body).toMatchObject({ code: 'DUPLICATE', field: 'iban' });
    await createAccount({ name: 'Conto di B', iban: FIXTURE_IBANS.it }, h.sessionB);
  });

  it('valuta diversa da EUR o campi in più ⇒ 400', async () => {
    expect((await api('/bank-accounts', { body: { name: 'X', iban: FIXTURE_IBANS.de, currency: 'USD' } })).status).toBe(400);
    expect((await api('/bank-accounts', { body: { name: 'X', iban: FIXTURE_IBANS.de, extra: 1 } })).status).toBe(400);
  });

  it('altra azienda o id malformato ⇒ 404', async () => {
    expect((await api(`/bank-accounts/${account.id}`, { session: h.sessionB })).status).toBe(404);
    expect((await api('/bank-accounts/non-un-id')).status).toBe(404);
    expect((await api(`/bank-accounts/${missingId()}`, { method: 'PATCH', body: { name: 'X' } })).status).toBe(404);
  });

  it('modifica nome, stato e IBAN prima del primo estratto', async () => {
    const other = await createAccount({ name: 'Secondo', iban: FIXTURE_IBANS.de });
    const reply = await api<BankAccountResponse>(`/bank-accounts/${other.id}`, {
      method: 'PATCH',
      body: { name: 'Secondo conto', iban: FIXTURE_IBANS.nl, active: false },
    });
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({ name: 'Secondo conto', iban: FIXTURE_IBANS.nl, active: false });
    const list = await api<ListResponse<BankAccountResponse>>('/bank-accounts?active=false');
    expect(list.body.items.map((item) => item.id)).toEqual([other.id]);
  });
});

describe('caricamento degli estratti', () => {
  let account: BankAccountResponse;
  let firstImport: BankStatementImportResponse;

  beforeAll(async () => {
    const list = await api<ListResponse<BankAccountResponse>>(`/bank-accounts?q=${FIXTURE_IBANS.it}`);
    const found = list.body.items[0];
    if (!found) throw new Error('manca il conto');
    account = found;
  });

  it('carica un estratto: movimenti nuovi, in sospeso saltati, causale con markup come testo', async () => {
    const xml = october([
      { amount: '150.00', accountServicerRef: 'R-1', counterpartyName: 'Cliente Prova', counterpartyIban: FIXTURE_IBANS.de, remittance: ['&lt;b&gt;Saldo&lt;/b&gt; fattura 7'] },
      { amount: '100.50', indicator: 'DBIT', counterpartyName: 'Fornitore Prova', accountServicerRef: 'R-2' },
      { amount: '9.99', indicator: 'DBIT', remittance: ['Commissioni'] },
      { amount: '5.00', status: 'PDNG' },
    ]);
    const reply = await upload(xml, { fileName: 'C:\\percorso\\ottobre.xml' });
    expect(reply.status, JSON.stringify(reply.body)).toBe(201);
    expect(reply.body.fileName).toBe('ottobre.xml');
    expect(reply.body.totals).toEqual({ entriesRead: 3, entriesNew: 3, entriesExisting: 0, entriesEnriched: 0, pendingSkipped: 1 });
    const [first] = reply.body.imports;
    if (!first) throw new Error('manca il caricamento');
    firstImport = first;
    expect(first).toMatchObject({
      accountId: account.id,
      ibanMasked: 'IT60 •••• •••• 3456',
      camtVersion: '001.02',
      periodFrom: '2026-10-01',
      periodTo: '2026-10-31',
      openingBalance: '1000.00',
      closingBalance: '1039.51',
    });
    const updated = await api<BankAccountResponse>(`/bank-accounts/${account.id}`);
    expect(updated.body).toMatchObject({ hasStatements: true, transactionCount: 3, lastStatement: { importId: first.id, closingBalance: '1039.51', periodTo: '2026-10-31' } });
  });

  it('lo stesso file ⇒ 409 con il caricamento di prima', async () => {
    const xml = october([
      { amount: '150.00', accountServicerRef: 'R-1', counterpartyName: 'Cliente Prova', counterpartyIban: FIXTURE_IBANS.de, remittance: ['&lt;b&gt;Saldo&lt;/b&gt; fattura 7'] },
      { amount: '100.50', indicator: 'DBIT', counterpartyName: 'Fornitore Prova', accountServicerRef: 'R-2' },
      { amount: '9.99', indicator: 'DBIT', remittance: ['Commissioni'] },
      { amount: '5.00', status: 'PDNG' },
    ]);
    const reply = await upload<ErrorResponse & { importId: string }>(xml);
    expect(reply.status).toBe(409);
    expect(reply.body).toMatchObject({ code: 'BANK_STATEMENT_DUPLICATE', importId: firstImport.id });
  });

  it('un file diverso con movimenti già presenti: entrano solo i nuovi', async () => {
    const xml = camt053Xml({
      messageId: 'MSG-PROVA-2',
      statements: [
        {
          iban: FIXTURE_IBANS.it,
          opening: '1000.00',
          closing: '1069.50',
          entries: [
            { amount: '150.00', accountServicerRef: 'R-1' },
            { amount: '100.50', indicator: 'DBIT', accountServicerRef: 'R-2' },
            { amount: '20.00', accountServicerRef: 'R-3', counterpartyName: 'Altro cliente' },
          ],
        },
      ],
    });
    const reply = await upload(xml);
    expect(reply.status, JSON.stringify(reply.body)).toBe(201);
    expect(reply.body.totals).toEqual({ entriesRead: 3, entriesNew: 1, entriesExisting: 2, entriesEnriched: 0, pendingSkipped: 0 });
  });

  it('saldi che non tornano ⇒ 422 BANK_STATEMENT_INVALID con i tre valori, nulla salvato', async () => {
    const xml = camt053Xml({ statements: [{ iban: FIXTURE_IBANS.it, opening: '0.00', closing: '10.01', entries: [{ amount: '10.00', accountServicerRef: 'R-9' }] }] });
    const reply = await upload<ErrorResponse & { reason: string; details: Record<string, string> }>(xml);
    expect(reply.status).toBe(422);
    expect(reply.body).toMatchObject({
      code: 'BANK_STATEMENT_INVALID',
      reason: 'CAMT_BALANCE_MISMATCH',
      details: { openingBalance: '0.00', movementsTotal: '10.00', closingBalance: '10.01' },
    });
    const search = await api<BankTransactionListResponse>(`/bank-transactions?accountId=${account.id}`);
    expect(search.body.total).toBe(4);
  });

  it('DTD, XML malformato, file vuoto ⇒ 422 col motivo', async () => {
    const dtd = await upload<ErrorResponse & { reason: string }>(october([]).replace('<Document', '<!DOCTYPE x [<!ENTITY a "b">]><Document'));
    expect(dtd.body).toMatchObject({ code: 'BANK_STATEMENT_INVALID', reason: 'CAMT_DTD_FORBIDDEN' });
    const broken = await upload<ErrorResponse & { reason: string }>('<Document><a></Document>');
    expect(broken.body).toMatchObject({ reason: 'CAMT_MALFORMED' });
    const empty = await upload<ErrorResponse & { reason: string }>('');
    expect(empty.body).toMatchObject({ reason: 'CAMT_EMPTY' });
  });

  it('oltre il tetto ⇒ 422 CAMT_TOO_LARGE senza leggerlo', async () => {
    const reply = await upload<ErrorResponse & { reason: string }>(new Uint8Array(10 * 1024 * 1024 + 1));
    expect(reply.status).toBe(422);
    expect(reply.body).toMatchObject({ reason: 'CAMT_TOO_LARGE' });
  });

  it('tipo del corpo diverso da XML ⇒ 415', async () => {
    expect((await upload(october([]), { contentType: 'text/plain' })).status).toBe(415);
  });

  it('conto non registrato, d\'un\'altra azienda o non attivo ⇒ 422 BANK_ACCOUNT_UNKNOWN con l\'IBAN coperto', async () => {
    const unknown = await upload<ErrorResponse & { ibanMasked: string }>(october([{ amount: '1.00' }], 'BE68539007547034'));
    expect(unknown.status).toBe(422);
    expect(unknown.body).toMatchObject({ code: 'BANK_ACCOUNT_UNKNOWN', ibanMasked: 'BE68 •••• •••• 7034' });
    expect(JSON.stringify(unknown.body)).not.toContain('BE68539007547034');
    // il conto NL di A è stato disattivato
    const inactive = await upload<ErrorResponse>(october([{ amount: '1.00' }], FIXTURE_IBANS.nl));
    expect(inactive.body).toMatchObject({ code: 'BANK_ACCOUNT_UNKNOWN' });
    expect(inactive.body.message).toContain('non è attivo');
  });

  it('più estratti in un file: tutti i conti devono essere noti, altrimenti nulla', async () => {
    const xml = camt053Xml({
      messageId: 'MSG-MULTI',
      statements: [
        { iban: FIXTURE_IBANS.it, opening: '0.00', closing: '7.00', entries: [{ amount: '7.00', accountServicerRef: 'M-1' }] },
        { iban: 'BE68539007547034', opening: '0.00', closing: '1.00', entries: [{ amount: '1.00' }] },
      ],
    });
    expect((await upload(xml)).status).toBe(422);
    const search = await api<BankTransactionListResponse>(`/bank-transactions?accountId=${account.id}&q=`);
    expect(search.body.total).toBe(4);
  });

  it('IBAN fisso dopo il primo estratto ⇒ 409', async () => {
    const reply = await api<ErrorResponse>(`/bank-accounts/${account.id}`, { method: 'PATCH', body: { iban: FIXTURE_IBANS.de } });
    expect(reply.status).toBe(409);
    expect(reply.body).toMatchObject({ code: 'BANK_ACCOUNT_IBAN_LOCKED', field: 'iban' });
    // lo stesso IBAN scritto in un altro modo non è un cambio
    const same = await api<BankAccountResponse>(`/bank-accounts/${account.id}`, { method: 'PATCH', body: { iban: 'IT60 X054 2811 1010 0000 0123 456', name: 'Principale' } });
    expect(same.status).toBe(200);
  });

  it('elenco e scheda dei caricamenti; altra azienda ⇒ 404', async () => {
    const list = await api<ListResponse<BankStatementImportResponse>>(`/bank-statements?accountId=${account.id}`);
    expect(list.body.total).toBe(2);
    const detail = await api<BankStatementImportResponse>(`/bank-statements/${firstImport.id}`);
    expect(detail.body).toMatchObject({ id: firstImport.id, fileName: 'ottobre.xml' });
    expect((await api(`/bank-statements/${firstImport.id}`, { session: h.sessionB })).status).toBe(404);
    const other = await api<ListResponse<BankStatementImportResponse>>('/bank-statements', { session: h.sessionB });
    expect(other.body.total).toBe(0);
  });
});

describe('movimenti', () => {
  it('elenco con totali esatti, filtri e ricerca', async () => {
    const all = await api<BankTransactionListResponse>('/bank-transactions');
    expect(all.status).toBe(200);
    expect(all.body.totals).toEqual({ count: 4, currency: 'EUR', incoming: '170.00', outgoing: '-110.49', net: '59.51' });
    expect(all.body.items.every((item) => item.accountName.length > 0)).toBe(true);
    const outgoing = await api<BankTransactionListResponse>('/bank-transactions?direction=outgoing');
    expect(outgoing.body.items.map((item) => item.amount).sort()).toEqual(['-100.50', '-9.99']);
    expect(outgoing.body.totals).toMatchObject({ incoming: '0.00', outgoing: '-110.49', net: '-110.49' });
    const search = await api<BankTransactionListResponse>(`/bank-transactions?q=${encodeURIComponent('<b>saldo')}`);
    expect(search.body.items).toHaveLength(1);
    expect(search.body.items[0]?.remittance).toBe('<b>Saldo</b> fattura 7');
    const period = await api<BankTransactionListResponse>('/bank-transactions?from=2026-11-01');
    expect(period.body.total).toBe(0);
    expect((await api('/bank-transactions?from=2026-11-01&to=2026-10-01')).status).toBe(400);
    expect((await api('/bank-transactions?limit=1001')).status).toBe(400);
    const paged = await api<BankTransactionListResponse>('/bank-transactions?limit=1');
    expect(paged.body.items).toHaveLength(1);
    expect(paged.body.totals.count).toBe(4);
  });

  it('scheda del movimento; altra azienda ⇒ 404 e nessun movimento', async () => {
    const list = await api<BankTransactionListResponse>('/bank-transactions?direction=incoming&q=Cliente%20Prova');
    const item = list.body.items[0];
    if (!item) throw new Error('manca il movimento');
    const detail = await api<BankTransactionResponse>(`/bank-transactions/${item.id}`);
    expect(detail.body).toMatchObject({ amount: '150.00', direction: 'incoming', counterpartyIban: FIXTURE_IBANS.de, accountServicerRef: 'R-1' });
    expect((await api(`/bank-transactions/${item.id}`, { session: h.sessionB })).status).toBe(404);
    expect((await api('/bank-transactions/xyz')).status).toBe(404);
    const other = await api<BankTransactionListResponse>('/bank-transactions', { session: h.sessionB });
    expect(other.body.totals.count).toBe(0);
  });
});
