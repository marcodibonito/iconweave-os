// Dati dimostrativi della Banca per l'anteprima dello stile (solo in sviluppo): conto, movimenti e caricamenti
// inventati. Nessun IBAN vero: quelli qui sotto sono costruiti per l'esempio.
import type {
  BankAccountResponse,
  BankImportProfileConfig,
  BankStatementImportResponse,
  BankStatementPreviewResponse,
  BankStatementUploadResponse,
  BankTransactionResponse,
  BankTransactionTotals,
} from '@iconweave/contracts';

const ACCOUNT_ID = '00000000-0000-4000-8000-0000000000b1';
const IMPORT_ID = '00000000-0000-4000-8000-0000000000c1';

export const DEMO_BANK_ACCOUNT: BankAccountResponse = {
  id: ACCOUNT_ID,
  name: 'Conto corrente principale',
  iban: 'IT60X0542811101000000123456',
  ibanMasked: 'IT60 •••• 3456',
  currency: 'EUR',
  active: true,
  hasStatements: true,
  lastStatement: { importId: IMPORT_ID, periodTo: '2026-10-31', closingBalance: '12480.35', uploadedAt: '2026-11-02T09:14:00.000Z' },
  lastImport: { importId: IMPORT_ID, format: 'camt053', periodTo: '2026-10-31', uploadedAt: '2026-11-02T09:14:00.000Z', hasBalances: true },
  importProfiles: { csv: 2, xlsx: null },
  transactionCount: 3,
  createdAt: '2026-11-01T10:00:00.000Z',
  updatedAt: '2026-11-01T10:00:00.000Z',
};

export const DEMO_BANK_ACCOUNT_OVERDRAWN: BankAccountResponse = {
  ...DEMO_BANK_ACCOUNT,
  id: '00000000-0000-4000-8000-0000000000b2',
  name: 'Conto spese',
  iban: 'IT02L1234512345123456789012',
  ibanMasked: 'IT02 •••• 9012',
  lastStatement: { importId: IMPORT_ID, periodTo: '2026-10-31', closingBalance: '-215.40', uploadedAt: '2026-11-02T09:14:00.000Z' },
  transactionCount: 0,
  active: false,
};

const base = {
  accountId: ACCOUNT_ID,
  accountName: 'Conto corrente principale',
  importId: IMPORT_ID,
  currency: 'EUR' as const,
  reversal: false,
  batchCount: 1,
  counterpartyIban: null,
  creditorReference: null,
  accountServicerRef: null,
  endToEndId: null,
  transactionId: null,
  bankTransactionCode: null,
  createdAt: '2026-11-02T09:14:00.000Z',
};

export const DEMO_BANK_TRANSACTIONS: BankTransactionResponse[] = [
  {
    ...base,
    id: '00000000-0000-4000-8000-0000000000d1',
    bookingDate: '2026-10-30',
    valueDate: '2026-10-30',
    amount: '2400.00',
    direction: 'incoming',
    counterpartyName: 'Cliente Dimostrativo Srl',
    remittance: 'Saldo fattura 41/2026',
  },
  {
    ...base,
    id: '00000000-0000-4000-8000-0000000000d2',
    bookingDate: '2026-10-28',
    valueDate: '2026-10-28',
    amount: '-89.90',
    direction: 'outgoing',
    counterpartyName: 'Fornitore <b>Esempio</b>',
    // un markup nella causale resta testo semplice
    remittance: '<script>alert(1)</script> Canone hosting https://esempio.invalid/pagina-lunghissima-senza-spazi-da-mandare-a-capo',
  },
  {
    ...base,
    id: '00000000-0000-4000-8000-0000000000d3',
    bookingDate: '2026-10-27',
    valueDate: null,
    amount: '-1250.00',
    direction: 'outgoing',
    batchCount: 4,
    counterpartyName: null,
    remittance: 'Distinta stipendi',
  },
];

export const DEMO_BANK_TOTALS: BankTransactionTotals = { count: 41, currency: 'EUR', incoming: '9850.00', outgoing: '-6215.65', net: '3634.35' };

export const DEMO_BANK_UPLOAD: BankStatementUploadResponse = {
  fileSha256: 'a3f1c2d4e5b6978877665544332211009988776655443322110099887766554e',
  fileName: 'estratto-ottobre-2026.xml',
  imports: [
    {
      id: IMPORT_ID,
      accountId: ACCOUNT_ID,
      accountName: 'Conto corrente principale',
      ibanMasked: 'IT60 •••• 3456',
      fileName: 'estratto-ottobre-2026.xml',
      fileSha256: 'a3f1c2d4e5b6978877665544332211009988776655443322110099887766554e',
      statementIndex: 0,
      statementCount: 1,
      format: 'camt053',
      camtVersion: '001.02',
      profileId: null,
      profileVersion: null,
      declaredBalances: null,
      messageId: 'MSG-DEMO-001',
      statementRef: 'STM-DEMO-2026-10',
      periodFrom: '2026-10-01',
      periodTo: '2026-10-31',
      openingBalance: '8845.65',
      closingBalance: '12480.35',
      entriesRead: 41,
      entriesNew: 38,
      entriesExisting: 3,
      pendingSkipped: 1,
      uploadedAt: '2026-11-02T09:14:00.000Z',
    },
  ],
  totals: { entriesRead: 41, entriesNew: 38, entriesExisting: 3, pendingSkipped: 1 },
};

/** Corpo d'errore dell'API per un estratto i cui saldi non tornano (dimostrativo). */
export const DEMO_BANK_BALANCE_ERROR = {
  statusCode: 422,
  code: 'BANK_STATEMENT_INVALID',
  message: 'Estratto non valido.',
  reason: 'CAMT_BALANCE_MISMATCH',
  details: { statement: 1, openingBalance: '8845.65', movementsTotal: '3634.35', closingBalance: '12500.00' },
};

/** Corpo d'errore dell'API per un estratto di un conto non registrato (dimostrativo). */
export const DEMO_BANK_UNKNOWN_ACCOUNT_ERROR = {
  statusCode: 422,
  code: 'BANK_ACCOUNT_UNKNOWN',
  message: 'Conto non registrato.',
  ibanMasked: 'IT75 •••• 0001',
  statementIndex: 0,
  accountId: null,
};

// ——— Estratti CSV ed Excel (puntata 56): file inventati, nessun file bancario vero ———

const DEMO_CSV_ROWS: string[][] = [
  ['Banca Dimostrativa - movimenti dal 01/10/2026 al 31/10/2026', '', '', '', ''],
  ['Data contabile', 'Data valuta', 'Dare', 'Avere', 'Descrizione'],
  ['30/10/2026', '30/10/2026', '', '2.400,00', 'Bonifico da Cliente Dimostrativo Srl saldo fattura 41/2026'],
  ['28/10/2026', '28/10/2026', '89,90', '', '<b>Canone</b> hosting =SOMMA(A1:A2)'],
  ['27/10/2026', '27/10/2026', '1.250,00', '', 'Distinta stipendi'],
  ['Totale', '', '1.339,90', '2.400,00', ''],
];

/** Anteprima con il profilo dare e avere: righe del file e movimenti letti. */
export const DEMO_BANK_FILE_PREVIEW: BankStatementPreviewResponse = {
  format: 'csv',
  sheets: null,
  sheet: null,
  detected: null,
  rows: DEMO_CSV_ROWS,
  totalRows: 6,
  columnCount: 5,
  interpretation: {
    ok: true,
    movementCount: 3,
    periodFrom: '2026-10-27',
    periodTo: '2026-10-30',
    totals: { incoming: '2400.00', outgoing: '-1339.90', net: '1060.10' },
    movements: [
      { row: 3, bookingDate: '2026-10-30', valueDate: '2026-10-30', amount: '2400.00', counterpartyName: null, remittance: 'Bonifico da Cliente Dimostrativo Srl saldo fattura 41/2026', reference: null },
      { row: 4, bookingDate: '2026-10-28', valueDate: '2026-10-28', amount: '-89.90', counterpartyName: null, remittance: '<b>Canone</b> hosting =SOMMA(A1:A2)', reference: null },
      { row: 5, bookingDate: '2026-10-27', valueDate: '2026-10-27', amount: '-1250.00', counterpartyName: null, remittance: 'Distinta stipendi', reference: null },
    ],
  },
};

/** Stesso file senza «righe da saltare in fondo»: la riga del totale si ferma sulla data. */
export const DEMO_BANK_FILE_ROW_ERROR: BankStatementPreviewResponse = {
  ...DEMO_BANK_FILE_PREVIEW,
  interpretation: {
    ok: false,
    reason: 'ROW_DATE_INVALID',
    message: 'Data non valida.',
    details: { row: 6, column: 'A', field: 'bookingDate', value: 'Totale' },
  },
};

/** Profilo dare e avere per intestazione (valori del modulo). */
export const DEMO_BANK_PROFILE_CONFIG: BankImportProfileConfig = {
  format: 'csv',
  delimiter: ';',
  encoding: 'windows-1252',
  headerRow: 2,
  skipTop: 0,
  skipBottom: 1,
  dateFormat: 'dd/mm/yyyy',
  decimalSeparator: ',',
  thousandsSeparator: '.',
  columns: {
    bookingDate: { kind: 'header', header: 'Data contabile' },
    valueDate: { kind: 'header', header: 'Data valuta' },
    amount: { mode: 'debit_credit', debit: { kind: 'header', header: 'Dare' }, credit: { kind: 'header', header: 'Avere' } },
    description: { kind: 'header', header: 'Descrizione' },
    counterparty: null,
    reference: null,
  },
};

/** Esito di un caricamento CSV senza saldi. */
export const DEMO_BANK_CSV_UPLOAD: BankStatementUploadResponse = {
  fileSha256: 'b4e2d3c5f6a7089988776655443322110099887766554433221100998877665f',
  fileName: 'movimenti-ottobre.csv',
  imports: [
    {
      ...(DEMO_BANK_UPLOAD.imports[0] as BankStatementImportResponse),
      id: '00000000-0000-4000-8000-0000000000c2',
      fileName: 'movimenti-ottobre.csv',
      fileSha256: 'b4e2d3c5f6a7089988776655443322110099887766554433221100998877665f',
      format: 'csv',
      camtVersion: null,
      profileId: '00000000-0000-4000-8000-0000000000e1',
      profileVersion: 2,
      declaredBalances: null,
      messageId: null,
      statementRef: null,
      periodFrom: '2026-10-27',
      periodTo: '2026-10-30',
      openingBalance: null,
      closingBalance: null,
      entriesRead: 3,
      entriesNew: 3,
      entriesExisting: 0,
      pendingSkipped: 0,
    },
  ],
  totals: { entriesRead: 3, entriesNew: 3, entriesExisting: 0, pendingSkipped: 0 },
};
