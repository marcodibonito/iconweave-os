import type {
  BankAccountResponse,
  BankImportProfileConfigInput,
  BankImportProfileResponse,
  BankImportProfilesResponse,
  BankStatementPreviewResponse,
  BankStatementUploadResponse,
  BankTransactionListResponse,
  ErrorResponse,
} from '@iconweave/contracts';
import { BANK_FIXTURE_TYPES, bankCsvBytes, bankXlsxBytes, camt053Xml, FIXTURE_IBANS } from '@iconweave/integrations/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, startHarness } from '../testing/crm-harness.js';

// Estratti CSV ed Excel con il profilo di lettura del conto (puntata 56), via HTTP su PostgreSQL reale: profili a
// versioni con il compare-and-set, anteprima che non salva nulla, caricamento con i saldi facoltativi, doppioni,
// formati non ammessi. File costruiti nelle prove, mai estratti veri.

let h: Harness;
let api: Api;
let account: BankAccountResponse;
let other: BankAccountResponse;

type Reply<T> = { status: number; body: T };

async function send<T>(
  path: string,
  content: Uint8Array | string,
  contentType: string,
  headers: Record<string, string> = {},
  session: string | null = h.sessionA,
): Promise<Reply<T>> {
  const all: Record<string, string> = { 'content-type': contentType, ...headers };
  if (session !== null) all.cookie = `iw_session=${session}`;
  const response = await fetch(`${h.baseUrl}/api/v1${path}`, {
    method: 'POST',
    headers: all,
    body: typeof content === 'string' ? content : Buffer.from(content),
  });
  const text = await response.text();
  return { status: response.status, body: (text ? JSON.parse(text) : {}) as T };
}

const uploadCsv = <T = BankStatementUploadResponse>(bytes: Uint8Array, headers: Record<string, string>, session?: string | null) =>
  send<T>('/bank-statements', bytes, BANK_FIXTURE_TYPES.csv, headers, session);

const csvProfile = (overrides: Partial<BankImportProfileConfigInput> = {}): BankImportProfileConfigInput =>
  ({
    format: 'csv',
    delimiter: ';',
    encoding: 'utf-8',
    headerRow: 1,
    skipTop: 0,
    skipBottom: 0,
    dateFormat: 'dd/mm/yyyy',
    decimalSeparator: ',',
    thousandsSeparator: '.',
    columns: {
      bookingDate: { kind: 'header', header: 'Data' },
      valueDate: { kind: 'header', header: 'Valuta' },
      amount: { mode: 'single', amount: { kind: 'header', header: 'Importo' } },
      description: { kind: 'header', header: 'Descrizione' },
      counterparty: null,
      reference: null,
    },
    ...overrides,
  }) as BankImportProfileConfigInput;

const xlsxProfile = (): BankImportProfileConfigInput => ({
  format: 'xlsx',
  sheet: { kind: 'name', name: 'Movimenti' },
  headerRow: 2,
  skipTop: 0,
  skipBottom: 1,
  dateFormat: 'dd/mm/yyyy',
  decimalSeparator: ',',
  thousandsSeparator: 'none',
  columns: {
    bookingDate: { kind: 'letter', letter: 'A' },
    valueDate: null,
    amount: { mode: 'debit_credit', debit: { kind: 'letter', letter: 'B' }, credit: { kind: 'letter', letter: 'C' } },
    description: { kind: 'letter', letter: 'D' },
    counterparty: null,
    reference: null,
  },
});

const header = ['Data', 'Valuta', 'Importo', 'Descrizione'];
const csvRows = (rows: string[][]) => bankCsvBytes([header, ...rows]);
const octoberCsv = () =>
  csvRows([
    ['01/10/2026', '01/10/2026', '1.250,00', 'Bonifico da cliente'],
    ['05/10/2026', '05/10/2026', '-45,90', 'Canone'],
    ['31/10/2026', '31/10/2026', '-4,10', '=SOMMA(A1:A2)'],
  ]);

const putProfile = (accountId: string, format: string, body: unknown, session?: string) =>
  api<BankImportProfileResponse & ErrorResponse>(`/bank-accounts/${accountId}/import-profiles/${format}`, {
    method: 'PUT',
    body,
    ...(session ? { session } : {}),
  });

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
  const created = await api<BankAccountResponse>('/bank-accounts', { body: { name: 'Conto principale', iban: FIXTURE_IBANS.it } });
  account = created.body;
  other = (await api<BankAccountResponse>('/bank-accounts', { body: { name: 'Conto secondario', iban: FIXTURE_IBANS.de } })).body;
});

afterAll(async () => {
  await h?.close();
});

describe('profili di lettura', () => {
  it('senza profili: versione 0 per ogni formato', async () => {
    const reply = await api<BankImportProfilesResponse>(`/bank-accounts/${account.id}/import-profiles`);
    expect(reply.status).toBe(200);
    expect(reply.body.profiles.csv).toEqual({ current: null, version: 0, history: [] });
    expect(reply.body.profiles.xlsx.version).toBe(0);
  });

  it('versione nuova con il compare-and-set; versione sbagliata ⇒ 409 sul campo', async () => {
    const first = await putProfile(account.id, 'csv', { expectedVersion: 0, config: csvProfile() });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body).toMatchObject({ version: 1, format: 'csv', accountId: account.id });
    const stale = await putProfile(account.id, 'csv', { expectedVersion: 0, config: csvProfile({ skipTop: 1 }) });
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({ code: 'BANK_PROFILE_VERSION_CONFLICT', field: 'expectedVersion' });
    const second = await putProfile(account.id, 'csv', { expectedVersion: 1, config: csvProfile() });
    expect(second.body.version).toBe(2);
    const list = await api<BankImportProfilesResponse>(`/bank-accounts/${account.id}/import-profiles`);
    expect(list.body.profiles.csv.history.map((p) => p.version)).toEqual([2, 1]);
    const accountNow = await api<BankAccountResponse>(`/bank-accounts/${account.id}`);
    expect(accountNow.body.importProfiles).toEqual({ csv: 2, xlsx: null });
  });

  it('corpo non valido ⇒ 400 col campo esatto', async () => {
    const letter = await putProfile(account.id, 'xlsx', {
      expectedVersion: 0,
      config: { ...xlsxProfile(), columns: { ...xlsxProfile().columns, bookingDate: { kind: 'letter', letter: 'A1' } } },
    });
    expect(letter.status).toBe(400);
    expect(letter.body).toMatchObject({ code: 'REQUEST_INVALID', field: 'config.columns.bookingDate.letter' });
    const sameColumn = await putProfile(account.id, 'xlsx', {
      expectedVersion: 0,
      config: {
        ...xlsxProfile(),
        columns: { ...xlsxProfile().columns, amount: { mode: 'debit_credit', debit: { kind: 'letter', letter: 'B' }, credit: { kind: 'letter', letter: 'b' } } },
      },
    });
    expect(sameColumn.body).toMatchObject({ field: 'config.columns.amount.credit' });
    const headerWithoutRow = await putProfile(account.id, 'csv', { expectedVersion: 2, config: csvProfile({ headerRow: null }) });
    expect(headerWithoutRow.body).toMatchObject({ field: 'config.columns.bookingDate.header' });
    const separators = await putProfile(account.id, 'csv', { expectedVersion: 2, config: csvProfile({ thousandsSeparator: ',' }) });
    expect(separators.body).toMatchObject({ field: 'config.thousandsSeparator' });
    const extra = await putProfile(account.id, 'csv', { expectedVersion: 2, config: csvProfile(), extra: true });
    expect(extra.status).toBe(400);
  });

  it('formato dell\'indirizzo diverso da quello del profilo ⇒ 422; formato sconosciuto ⇒ 404', async () => {
    const mismatch = await putProfile(account.id, 'xlsx', { expectedVersion: 0, config: csvProfile() });
    expect(mismatch.status).toBe(422);
    expect(mismatch.body).toMatchObject({ field: 'config.format' });
    expect((await putProfile(account.id, 'ofx', { expectedVersion: 0, config: csvProfile() })).status).toBe(404);
  });

  it('conto di un\'altra azienda o id malformato ⇒ 404', async () => {
    expect((await api(`/bank-accounts/${account.id}/import-profiles`, { session: h.sessionB })).status).toBe(404);
    expect((await putProfile(account.id, 'csv', { expectedVersion: 2, config: csvProfile() }, h.sessionB)).status).toBe(404);
    expect((await api('/bank-accounts/non-un-id/import-profiles')).status).toBe(404);
  });

  it('senza sessione ⇒ 401', async () => {
    expect((await api(`/bank-accounts/${account.id}/import-profiles`, { session: null })).status).toBe(401);
  });
});

describe('anteprima', () => {
  it('senza profilo: prime righe come testo, separatore suggerito, nessun movimento', async () => {
    const reply = await send<BankStatementPreviewResponse>('/bank-statements/preview', octoberCsv(), BANK_FIXTURE_TYPES.csv);
    expect(reply.status, JSON.stringify(reply.body)).toBe(200);
    expect(reply.body).toMatchObject({ format: 'csv', sheets: null, detected: { delimiter: ';', encoding: 'utf-8' }, totalRows: 4, columnCount: 4, interpretation: null });
    expect(reply.body.rows[0]).toEqual(header);
    expect(reply.body.rows[3]?.[3]).toBe('=SOMMA(A1:A2)');
  });

  it('con un profilo non salvato: movimenti letti e totali; nulla si salva', async () => {
    const reply = await send<BankStatementPreviewResponse>('/bank-statements/preview', octoberCsv(), BANK_FIXTURE_TYPES.csv, {
      'x-bank-import-profile': encodeURIComponent(JSON.stringify(csvProfile())),
    });
    expect(reply.status).toBe(200);
    expect(reply.body.detected).toBeNull();
    expect(reply.body.interpretation).toMatchObject({
      ok: true,
      movementCount: 3,
      periodFrom: '2026-10-01',
      periodTo: '2026-10-31',
      totals: { incoming: '1250.00', outgoing: '-50.00', net: '1200.00' },
    });
    const list = await api<{ total: number }>('/bank-statements');
    expect(list.body.total).toBe(0);
  });

  it('errore di una riga: riga, colonna e codice', async () => {
    const bytes = csvRows([['32/10/2026', '', '10,00', 'Data sbagliata']]);
    const reply = await send<BankStatementPreviewResponse>('/bank-statements/preview', bytes, BANK_FIXTURE_TYPES.csv, {
      'x-bank-import-profile': encodeURIComponent(JSON.stringify(csvProfile())),
    });
    expect(reply.body.interpretation).toMatchObject({ ok: false, reason: 'ROW_DATE_INVALID', details: { row: 2, column: 'A' } });
  });

  it('Excel: fogli, foglio scelto, dare e avere', async () => {
    const bytes = bankXlsxBytes({
      sheets: [
        { name: 'Riepilogo', rows: [['nulla']] },
        {
          name: 'Movimenti',
          rows: [['Estratto di ottobre'], ['Data', 'Dare', 'Avere', 'Causale'], ['02/10/2026', '', 300, 'Incasso'], ['03/10/2026', 20.5, null, 'Spesa'], ['Totale', 20.5, 300]],
        },
      ],
    });
    const reply = await send<BankStatementPreviewResponse>('/bank-statements/preview', bytes, BANK_FIXTURE_TYPES.xlsx, {
      'x-bank-import-profile': encodeURIComponent(JSON.stringify(xlsxProfile())),
    });
    expect(reply.status, JSON.stringify(reply.body)).toBe(200);
    expect(reply.body).toMatchObject({ sheets: ['Riepilogo', 'Movimenti'], sheet: 'Movimenti' });
    expect(reply.body.interpretation).toMatchObject({ ok: true, movementCount: 2, totals: { incoming: '300.00', outgoing: '-20.50' } });
    const firstSheet = await send<BankStatementPreviewResponse>('/bank-statements/preview', bytes, BANK_FIXTURE_TYPES.xlsx);
    expect(firstSheet.body).toMatchObject({ sheet: 'Riepilogo', rows: [['nulla']] });
  });

  it('foglio che non c\'è ⇒ 422 con i fogli del file; macro ⇒ 422; profilo rotto ⇒ 400 col campo', async () => {
    const bytes = bankXlsxBytes({ sheets: [{ name: 'Foglio1', rows: [['a']] }] });
    const missing = await send<ErrorResponse & { reason: string; sheets: string[] }>('/bank-statements/preview', bytes, BANK_FIXTURE_TYPES.xlsx, {
      'x-bank-import-profile': encodeURIComponent(JSON.stringify(xlsxProfile())),
    });
    expect(missing.status).toBe(422);
    expect(missing.body).toMatchObject({ code: 'BANK_STATEMENT_INVALID', reason: 'SHEET_NOT_FOUND', sheets: ['Foglio1'] });
    const macro = bankXlsxBytes({ sheets: [{ name: 'Foglio1', rows: [['a']] }], workbookContentType: 'application/vnd.ms-excel.sheet.macroEnabled.main+xml' });
    const macroReply = await send<ErrorResponse & { reason: string }>('/bank-statements/preview', macro, BANK_FIXTURE_TYPES.xlsx);
    expect(macroReply.body).toMatchObject({ reason: 'XLSX_MACRO_FORBIDDEN' });
    const broken = await send<ErrorResponse>('/bank-statements/preview', octoberCsv(), BANK_FIXTURE_TYPES.csv, {
      'x-bank-import-profile': encodeURIComponent(JSON.stringify({ ...csvProfile(), dateFormat: 'mm/dd/yyyy' })),
    });
    expect(broken.status).toBe(400);
    expect(broken.body).toMatchObject({ code: 'REQUEST_INVALID', field: 'profile.dateFormat' });
    const notJson = await send<ErrorResponse>('/bank-statements/preview', octoberCsv(), BANK_FIXTURE_TYPES.csv, { 'x-bank-import-profile': '%7Bnon' });
    expect(notJson.body).toMatchObject({ field: 'profile' });
    const wrongFormat = await send<ErrorResponse>('/bank-statements/preview', octoberCsv(), BANK_FIXTURE_TYPES.csv, {
      'x-bank-import-profile': encodeURIComponent(JSON.stringify(xlsxProfile())),
    });
    expect(wrongFormat.body).toMatchObject({ field: 'profile.format' });
  });

  it('tipi non ammessi ⇒ 415 (anche XML, che non ha anteprima, e .xlsm)', async () => {
    expect((await send('/bank-statements/preview', 'x', 'application/xml')).status).toBe(415);
    expect((await send('/bank-statements/preview', 'x', 'application/vnd.ms-excel.sheet.macroEnabled.12')).status).toBe(415);
    expect((await send('/bank-statements', 'x', 'application/vnd.ms-excel.sheet.macroEnabled.12')).status).toBe(415);
    expect((await send('/bank-statements', 'x', 'text/plain')).status).toBe(415);
  });

  it('senza sessione ⇒ 401', async () => {
    expect((await send('/bank-statements/preview', octoberCsv(), BANK_FIXTURE_TYPES.csv, {}, null)).status).toBe(401);
  });
});

describe('caricamento CSV ed Excel', () => {
  it('conto mancante ⇒ 422 sul campo; conto senza profilo ⇒ 422 BANK_PROFILE_MISSING col formato', async () => {
    const without = await uploadCsv<ErrorResponse>(octoberCsv(), {});
    expect(without.status).toBe(422);
    expect(without.body).toMatchObject({ code: 'REFERENCE_INVALID', field: 'accountId' });
    const missing = await uploadCsv<ErrorResponse & { format: string }>(octoberCsv(), { 'x-bank-account-id': other.id });
    expect(missing.status).toBe(422);
    expect(missing.body).toMatchObject({ code: 'BANK_PROFILE_MISSING', field: 'accountId', format: 'csv' });
    const foreign = await uploadCsv<ErrorResponse>(octoberCsv(), { 'x-bank-account-id': account.id }, h.sessionB);
    expect(foreign.body).toMatchObject({ code: 'BANK_ACCOUNT_UNKNOWN', field: 'accountId' });
  });

  it('saldo scritto male ⇒ 422 sul campo', async () => {
    const reply = await uploadCsv<ErrorResponse>(octoberCsv(), { 'x-bank-account-id': account.id, 'x-bank-opening-balance': '1.000,00' });
    expect(reply.status).toBe(422);
    expect(reply.body).toMatchObject({ code: 'DATA_INVALID', field: 'openingBalance' });
  });

  it('saldi che non tornano ⇒ 422 BALANCE_MISMATCH con i quattro valori', async () => {
    const reply = await uploadCsv<ErrorResponse & { reason: string; details: Record<string, string> }>(octoberCsv(), {
      'x-bank-account-id': account.id,
      'x-bank-opening-balance': '100,00',
      'x-bank-closing-balance': '1300.01',
    });
    expect(reply.status).toBe(422);
    expect(reply.body).toMatchObject({
      reason: 'BALANCE_MISMATCH',
      details: { openingBalance: '100.00', movementsTotal: '1200.00', closingBalance: '1300.01', expectedClosing: '1300.00' },
    });
  });

  let firstImport: string;

  it('senza saldi: caricamento senza saldi, il conto non mostra un saldo, i movimenti entrano', async () => {
    const reply = await uploadCsv(octoberCsv(), { 'x-bank-account-id': account.id, 'x-file-name': encodeURIComponent('ottobre.csv') });
    expect(reply.status, JSON.stringify(reply.body)).toBe(201);
    const [row] = reply.body.imports;
    expect(row).toMatchObject({
      format: 'csv',
      camtVersion: null,
      profileVersion: 2,
      openingBalance: null,
      closingBalance: null,
      declaredBalances: null,
      entriesRead: 3,
      entriesNew: 3,
      fileName: 'ottobre.csv',
      periodFrom: '2026-10-01',
      periodTo: '2026-10-31',
    });
    firstImport = row?.id ?? '';
    const accountNow = await api<BankAccountResponse>(`/bank-accounts/${account.id}`);
    expect(accountNow.body).toMatchObject({
      hasStatements: true,
      lastStatement: null,
      lastImport: { importId: firstImport, format: 'csv', hasBalances: false },
      transactionCount: 3,
    });
    const transactions = await api<BankTransactionListResponse>(`/bank-transactions?accountId=${account.id}`);
    expect(transactions.body.items.map((t) => t.remittance)).toContain('=SOMMA(A1:A2)');
    const single = await api(`/bank-statements/${firstImport}`);
    expect(single.body).toMatchObject({ format: 'csv', profileVersion: 2 });
  });

  it('stesso file ⇒ 409 col caricamento di prima', async () => {
    const reply = await uploadCsv<ErrorResponse & { importId: string }>(octoberCsv(), { 'x-bank-account-id': account.id });
    expect(reply.status).toBe(409);
    expect(reply.body).toMatchObject({ code: 'BANK_STATEMENT_DUPLICATE', importId: firstImport });
  });

  it('file nuovo con movimenti in parte già presenti e un solo saldo: l\'altro dai movimenti, il conto lo mostra', async () => {
    const bytes = csvRows([
      ['05/10/2026', '05/10/2026', '-45,90', 'Canone'],
      ['03/11/2026', '03/11/2026', '-10,00', 'Commissioni'],
    ]);
    const reply = await uploadCsv(bytes, { 'x-bank-account-id': account.id, 'x-bank-closing-balance': '990' });
    expect(reply.status, JSON.stringify(reply.body)).toBe(201);
    expect(reply.body.imports[0]).toMatchObject({
      entriesRead: 2,
      entriesNew: 1,
      entriesExisting: 1,
      openingBalance: '1045.90',
      closingBalance: '990.00',
      declaredBalances: 'closing',
    });
    const accountNow = await api<BankAccountResponse>(`/bank-accounts/${account.id}`);
    expect(accountNow.body.lastStatement).toMatchObject({ closingBalance: '990.00', periodTo: '2026-11-03' });
  });

  it('un caricamento CSV più recente senza saldi lascia il saldo dell\'ultimo che ne ha', async () => {
    const bytes = csvRows([['20/11/2026', '20/11/2026', '5,00', 'Rimborso']]);
    expect((await uploadCsv(bytes, { 'x-bank-account-id': account.id })).status).toBe(201);
    const accountNow = await api<BankAccountResponse>(`/bank-accounts/${account.id}`);
    expect(accountNow.body.lastStatement).toMatchObject({ closingBalance: '990.00' });
    expect(accountNow.body.lastImport).toMatchObject({ periodTo: '2026-11-20', hasBalances: false });
  });

  it('errore di una riga ⇒ 422 con riga e colonna, niente entra', async () => {
    const bytes = csvRows([
      ['21/11/2026', '', '7,00', 'Buona'],
      ['22/11/2026', '', 'dieci', 'Importo scritto in parole'],
    ]);
    const reply = await uploadCsv<ErrorResponse & { reason: string; details: Record<string, unknown> }>(bytes, { 'x-bank-account-id': account.id });
    expect(reply.status).toBe(422);
    expect(reply.body).toMatchObject({ reason: 'ROW_AMOUNT_INVALID', details: { row: 3, column: 'C' } });
    const accountNow = await api<BankAccountResponse>(`/bank-accounts/${account.id}`);
    expect(accountNow.body.transactionCount).toBe(5);
  });

  it('Excel con il suo profilo: dare e avere, totale in fondo saltato, saldi tutti e due', async () => {
    const profile = await putProfile(account.id, 'xlsx', { expectedVersion: 0, config: xlsxProfile() });
    expect(profile.status, JSON.stringify(profile.body)).toBe(200);
    const bytes = bankXlsxBytes({
      sheets: [
        {
          name: 'Movimenti',
          rows: [['Estratto di dicembre'], ['Data', 'Dare', 'Avere', 'Causale'], ['02/12/2026', '', 300, 'Incasso'], ['03/12/2026', 20.5, null, 'Spesa'], ['Totale', 20.5, 300]],
        },
      ],
    });
    const reply = await send<BankStatementUploadResponse>('/bank-statements', bytes, BANK_FIXTURE_TYPES.xlsx, {
      'x-bank-account-id': account.id,
      'x-bank-opening-balance': '995',
      'x-bank-closing-balance': '1274,50',
    });
    expect(reply.status, JSON.stringify(reply.body)).toBe(201);
    expect(reply.body.imports[0]).toMatchObject({ format: 'xlsx', entriesNew: 2, declaredBalances: 'both', openingBalance: '995.00', closingBalance: '1274.50', fileName: 'estratto-conto.xlsx' });
  });

  it('il CAMT.053 resta com\'era (formato camt053, nessun profilo)', async () => {
    const xml = camt053Xml({ statements: [{ iban: FIXTURE_IBANS.de, opening: '0.00', closing: '10.00', entries: [{ amount: '10.00', indicator: 'CRDT', bookingDate: '2026-10-02' }] }] });
    const reply = await send<BankStatementUploadResponse>('/bank-statements', xml, 'application/xml');
    expect(reply.status, JSON.stringify(reply.body)).toBe(201);
    expect(reply.body.imports[0]).toMatchObject({ format: 'camt053', camtVersion: '001.02', profileId: null, profileVersion: null, declaredBalances: null });
  });
});
