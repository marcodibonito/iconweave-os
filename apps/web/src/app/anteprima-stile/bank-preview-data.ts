// Dati dimostrativi della Banca per l'anteprima dello stile (solo in sviluppo): conto, movimenti e caricamenti
// inventati. Nessun IBAN vero: quelli qui sotto sono costruiti per l'esempio.
import type { BankAccountResponse, BankStatementUploadResponse, BankTransactionResponse, BankTransactionTotals } from '@iconweave/contracts';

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
      camtVersion: '001.02',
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
