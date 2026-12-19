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
  InternalTransferBatchResponse,
  InternalTransferProposalListResponse,
  InternalTransferResponse,
  InternalTransferSide,
} from '@iconweave/contracts';

const ACCOUNT_ID = '00000000-0000-4000-8000-0000000000b1';
const IMPORT_ID = '00000000-0000-4000-8000-0000000000c1';

export const DEMO_BANK_ACCOUNT: BankAccountResponse = {
  id: ACCOUNT_ID,
  kind: 'bank',
  name: 'Conto corrente principale',
  iban: 'IT60X0542811101000000123456',
  providerAccountRef: null,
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
  accountKind: 'bank' as const,
  currency: 'EUR' as const,
  reversal: false,
  entryKind: 'transaction' as const,
  parentTransactionId: null,
  fee: null,
  originalAmount: null,
  originalCurrency: null,
  providerTransactionId: null,
  providerReferenceId: null,
  providerType: null,
  internalTransfer: null,
  batchCount: 1,
  counterpartyIban: null,
  creditorReference: null,
  accountServicerRef: null,
  endToEndId: null,
  transactionId: null,
  bankTransactionCode: null,
  details: null,
  detailsImportId: null,
  createdAt: '2026-11-02T09:14:00.000Z',
  reconciliation: { situation: 'unmatched' as const, allocated: '0.00', allocatedCurrency: null, comparable: null, matches: [], citations: [] },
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
      accountKind: 'bank',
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
      entriesEnriched: 0,
      pendingSkipped: 1,
      skipped: { reasons: {}, statuses: {} },
      uploadedAt: '2026-11-02T09:14:00.000Z',
      previousImport: null,
    },
  ],
  totals: { entriesRead: 41, entriesNew: 38, entriesExisting: 3, entriesEnriched: 0, pendingSkipped: 1 },
  skipped: { reasons: {}, statuses: {} },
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
    skipped: { reasons: {}, statuses: {} },
    fileBalances: null,
    movements: [
      { row: 3, bookingDate: '2026-10-30', valueDate: '2026-10-30', amount: '2400.00', counterpartyName: null, entryKind: 'transaction', originalAmount: null, originalCurrency: null, providerTransactionId: null, providerType: null, details: null, remittance: 'Bonifico da Cliente Dimostrativo Srl saldo fattura 41/2026', reference: null },
      { row: 4, bookingDate: '2026-10-28', valueDate: '2026-10-28', amount: '-89.90', counterpartyName: null, entryKind: 'transaction', originalAmount: null, originalCurrency: null, providerTransactionId: null, providerType: null, details: null, remittance: '<b>Canone</b> hosting =SOMMA(A1:A2)', reference: null },
      { row: 5, bookingDate: '2026-10-27', valueDate: '2026-10-27', amount: '-1250.00', counterpartyName: null, entryKind: 'transaction', originalAmount: null, originalCurrency: null, providerTransactionId: null, providerType: null, details: null, remittance: 'Distinta stipendi', reference: null },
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
    details: null,
    time: null,
    fee: null,
    net: null,
    status: null,
    type: null,
    currency: null,
    transactionId: null,
    referenceId: null,
    balance: null,
  },
  completedStatuses: [],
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
  totals: { entriesRead: 3, entriesNew: 3, entriesExisting: 0, entriesEnriched: 0, pendingSkipped: 0 },
  skipped: { reasons: {}, statuses: {} },
};

// ——— Conto PayPal e giroconti (puntata 56): dati inventati, nessun conto vero ———

const PAYPAL_ACCOUNT_ID = '00000000-0000-4000-8000-0000000000b3';
const PAYPAL_IMPORT_ID = '00000000-0000-4000-8000-0000000000c3';

export const DEMO_PAYPAL_ACCOUNT: BankAccountResponse = {
  ...DEMO_BANK_ACCOUNT,
  id: PAYPAL_ACCOUNT_ID,
  kind: 'paypal',
  name: 'PayPal aziendale',
  iban: null,
  ibanMasked: null,
  providerAccountRef: 'DEMO123ABC456',
  lastStatement: { importId: PAYPAL_IMPORT_ID, periodTo: '2026-10-31', closingBalance: '318.45', uploadedAt: '2026-11-02T09:20:00.000Z' },
  lastImport: { importId: PAYPAL_IMPORT_ID, format: 'csv', periodTo: '2026-10-31', uploadedAt: '2026-11-02T09:20:00.000Z', hasBalances: true },
  importProfiles: { csv: 1, xlsx: null },
  transactionCount: 5,
};

const paypalBase = {
  ...base,
  accountId: PAYPAL_ACCOUNT_ID,
  accountName: 'PayPal aziendale',
  accountKind: 'paypal' as const,
  importId: PAYPAL_IMPORT_ID,
};

const PAYPAL_SALE_ID = '00000000-0000-4000-8000-0000000000d4';
const PAYPAL_FEE_ID = '00000000-0000-4000-8000-0000000000d5';
const PAYPAL_OUT_ID = '00000000-0000-4000-8000-0000000000d6';
const BANK_IN_ID = '00000000-0000-4000-8000-0000000000d7';
const TRANSFER_ID = '00000000-0000-4000-8000-0000000000f1';

/** Incasso con la sua commissione, pagamento in dollari convertito, prelievo verso la banca (giroconto confermato). */
export const DEMO_PAYPAL_TRANSACTIONS: BankTransactionResponse[] = [
  {
    ...paypalBase,
    id: PAYPAL_SALE_ID,
    bookingDate: '2026-10-29',
    valueDate: '2026-10-29',
    amount: '120.00',
    direction: 'incoming',
    counterpartyName: 'Cliente Dimostrativo',
    remittance: null,
    providerTransactionId: '1AB23456CD789012E',
    providerType: 'Pagamento Express Checkout',
    fee: { id: PAYPAL_FEE_ID, amount: '-4.43' },
  },
  {
    ...paypalBase,
    id: PAYPAL_FEE_ID,
    bookingDate: '2026-10-29',
    valueDate: '2026-10-29',
    amount: '-4.43',
    direction: 'outgoing',
    counterpartyName: null,
    remittance: null,
    entryKind: 'fee',
    parentTransactionId: PAYPAL_SALE_ID,
    reconciliation: { situation: 'fee', allocated: '0.00', allocatedCurrency: null, comparable: null, matches: [], citations: [] },
    providerTransactionId: '1AB23456CD789012E',
  },
  {
    ...paypalBase,
    id: '00000000-0000-4000-8000-0000000000d8',
    bookingDate: '2026-10-25',
    valueDate: '2026-10-25',
    amount: '-27.12',
    direction: 'outgoing',
    counterpartyName: 'Servizio Esempio Inc.',
    remittance: null,
    originalAmount: '-29.00',
    originalCurrency: 'USD',
    providerTransactionId: '2BC34567DE890123F',
    providerType: 'Pagamento preautorizzato',
  },
  {
    ...paypalBase,
    id: PAYPAL_OUT_ID,
    bookingDate: '2026-10-20',
    valueDate: '2026-10-20',
    amount: '-500.00',
    direction: 'outgoing',
    counterpartyName: null,
    remittance: null,
    providerTransactionId: '3CD45678EF901234G',
    providerType: 'Trasferimento avviato dall’utente',
    reconciliation: { situation: 'internal_transfer', allocated: '0.00', allocatedCurrency: null, comparable: null, matches: [], citations: [] },
    internalTransfer: {
      id: TRANSFER_ID,
      side: 'outgoing',
      otherTransactionId: BANK_IN_ID,
      otherAccountId: ACCOUNT_ID,
      otherAccountName: 'Conto corrente principale',
      otherBookingDate: '2026-10-21',
      createdAt: '2026-11-02T10:00:00.000Z',
    },
  },
];

export const DEMO_PAYPAL_UPLOAD: BankStatementUploadResponse = {
  fileSha256: 'c5f3e4d6a7b8190099887766554433221100998877665544332211009988776a',
  fileName: 'attivita-paypal-ottobre.csv',
  imports: [
    {
      ...(DEMO_BANK_UPLOAD.imports[0] as BankStatementImportResponse),
      id: PAYPAL_IMPORT_ID,
      accountId: PAYPAL_ACCOUNT_ID,
      accountName: 'PayPal aziendale',
      accountKind: 'paypal',
      ibanMasked: null,
      fileName: 'attivita-paypal-ottobre.csv',
      fileSha256: 'c5f3e4d6a7b8190099887766554433221100998877665544332211009988776a',
      format: 'csv',
      camtVersion: null,
      profileId: '00000000-0000-4000-8000-0000000000e2',
      profileVersion: 1,
      declaredBalances: 'file',
      messageId: null,
      statementRef: null,
      periodFrom: '2026-10-01',
      periodTo: '2026-10-31',
      openingBalance: '230.00',
      closingBalance: '318.45',
      entriesRead: 5,
      entriesNew: 5,
      entriesExisting: 0,
      pendingSkipped: 0,
      skipped: { reasons: { FOREIGN_CURRENCY_CONVERTED: 4 }, statuses: {} },
    },
  ],
  totals: { entriesRead: 5, entriesNew: 5, entriesExisting: 0, entriesEnriched: 0, pendingSkipped: 0 },
  skipped: { reasons: { FOREIGN_CURRENCY_CONVERTED: 4 }, statuses: {} },
};

/** Saldo progressivo che non torna (rapporto filtrato). */
export const DEMO_PAYPAL_RUNNING_BALANCE_ERROR: BankStatementPreviewResponse = {
  ...DEMO_BANK_FILE_PREVIEW,
  interpretation: {
    ok: false,
    reason: 'RUNNING_BALANCE_MISMATCH',
    message: 'Il saldo progressivo non torna.',
    details: { row: 7, column: 'L', field: 'balance', expected: '412.30', found: '398.10' },
  },
};

const proposalMovement = (
  transactionId: string,
  accountId: string,
  accountName: string,
  accountKind: 'bank' | 'paypal',
  bookingDate: string,
  amount: string,
  counterpartyName: string | null,
  remittance: string | null,
  providerType: string | null,
): InternalTransferSide => ({
  transactionId,
  accountId,
  accountName,
  accountKind,
  bookingDate,
  amount,
  counterpartyName,
  remittance,
  providerType,
});

export const DEMO_TRANSFER_PROPOSALS: InternalTransferProposalListResponse = {
  maxDays: 5,
  truncated: false,
  items: [
    {
      outgoing: proposalMovement('00000000-0000-4000-8000-0000000000d9', PAYPAL_ACCOUNT_ID, 'PayPal aziendale', 'paypal', '2026-10-10', '-300.00', null, null, 'Trasferimento avviato dall’utente'),
      incoming: proposalMovement('00000000-0000-4000-8000-0000000000da', ACCOUNT_ID, 'Conto corrente principale', 'bank', '2026-10-12', '300.00', 'PayPal Europe S.a r.l. et Cie S.C.A.', 'Bonifico da PayPal', null),
      amount: '300.00',
      currency: 'EUR',
      daysApart: 2,
      score: 130,
      scoreReasons: ['PAYPAL_IN_BANK_TEXT', 'PAYPAL_TRANSFER_TYPE'],
      ambiguous: false,
    },
    {
      outgoing: proposalMovement('00000000-0000-4000-8000-0000000000db', ACCOUNT_ID, 'Conto corrente principale', 'bank', '2026-10-03', '-50.00', null, 'Ricarica', null),
      incoming: proposalMovement('00000000-0000-4000-8000-0000000000dc', PAYPAL_ACCOUNT_ID, 'PayPal aziendale', 'paypal', '2026-10-03', '50.00', null, null, 'Pagamento ricevuto'),
      amount: '50.00',
      currency: 'EUR',
      daysApart: 0,
      score: 100,
      scoreReasons: ['SAME_DAY'],
      ambiguous: true,
    },
  ],
  total: 2,
  limit: 50,
  offset: 0,
};

/** Esito in blocco (puntata 99): una confermata, una che nel frattempo è in un altro giroconto. */
export const DEMO_TRANSFER_BATCH_RESPONSE: InternalTransferBatchResponse = {
  results: DEMO_TRANSFER_PROPOSALS.items.map((proposal, index) => ({
    index,
    outgoingTransactionId: proposal.outgoing.transactionId,
    incomingTransactionId: proposal.incoming.transactionId,
    ok: index === 0,
    internalTransferId: index === 0 ? TRANSFER_ID : null,
    code: index === 0 ? null : 'INTERNAL_TRANSFER_CONFLICT',
    message: index === 0 ? null : 'Uno dei movimenti è già in un giroconto.',
    reasons: [],
  })),
  succeeded: 1,
  failed: 1,
};

export const DEMO_TRANSFERS: InternalTransferResponse[] = [
  {
    id: TRANSFER_ID,
    status: 'confirmed',
    amount: '500.00',
    currency: 'EUR',
    outgoing: proposalMovement(PAYPAL_OUT_ID, PAYPAL_ACCOUNT_ID, 'PayPal aziendale', 'paypal', '2026-10-20', '-500.00', null, null, 'Trasferimento avviato dall’utente'),
    incoming: proposalMovement(BANK_IN_ID, ACCOUNT_ID, 'Conto corrente principale', 'bank', '2026-10-21', '500.00', 'PayPal Europe S.a r.l. et Cie S.C.A.', 'Bonifico da PayPal', null),
    discardReason: null,
    createdAt: '2026-11-02T10:00:00.000Z',
    cancelledAt: null,
    cancelReason: null,
  },
];

// ——— Dettagli dell'operazione (puntata 57, prompt 4): estratto inventato in stile Intesa Sanpaolo ———

const DEMO_LONG_DETAILS =
  'Bonifico a vostro favore disposto da CLIENTE DIMOSTRATIVO SRL Via Esempio 1 00100 Città Inventata causale SALDO FT 41/2026 DEL 01/10/2026 ' +
  'riferimento operazione 0000000000000000000000000001 codice identificativo del pagamento DEMO-NON-VERO';

/** Movimenti di un estratto Excel in stile Intesa: nessuna controparte, causale breve, dettagli lunghi (uno arricchito dopo). */
export const DEMO_DETAILS_TRANSACTIONS: BankTransactionResponse[] = [
  {
    ...base,
    id: '00000000-0000-4000-8000-0000000000d7',
    bookingDate: '2026-10-30',
    valueDate: '2026-10-30',
    amount: '2400.00',
    direction: 'incoming',
    counterpartyName: null,
    remittance: 'Bonifico a vostro favore',
    details: DEMO_LONG_DETAILS,
  },
  {
    ...base,
    id: '00000000-0000-4000-8000-0000000000d8',
    bookingDate: '2026-10-29',
    valueDate: '2026-10-29',
    amount: '-61.00',
    direction: 'outgoing',
    counterpartyName: null,
    remittance: 'Addebito diretto',
    // un markup nei dettagli resta testo semplice
    details: 'Addebito SDD <b>Fornitore Esempio Spa</b> fattura A-81 mandato DEMO000001',
    detailsImportId: '00000000-0000-4000-8000-0000000000c4',
    transactionId: 'Addebito SDD Fornitore Esempio Spa fattura A-81',
  },
  {
    ...base,
    id: '00000000-0000-4000-8000-0000000000d9',
    bookingDate: '2026-10-28',
    valueDate: '2026-10-28',
    amount: '-2.00',
    direction: 'outgoing',
    counterpartyName: null,
    remittance: 'Commissioni',
    details: null,
  },
];

const DEMO_INTESA_ROWS: string[][] = [
  ['Lista movimenti conto corrente dimostrativo', '', '', ''],
  ['Data', 'Operazione', 'Dettagli', 'Importo'],
  ['30/10/2026', 'Bonifico a vostro favore', DEMO_LONG_DETAILS, '2.400,00'],
  ['29/10/2026', 'Addebito diretto', 'Addebito SDD <b>Fornitore Esempio Spa</b> fattura A-81 mandato DEMO000001', '-61,00'],
  ['28/10/2026', 'Commissioni', '', '-2,00'],
];

/** Anteprima con i dettagli dell'operazione nella loro colonna. */
export const DEMO_DETAILS_FILE_PREVIEW: BankStatementPreviewResponse = {
  format: 'xlsx',
  sheets: ['Lista movimenti'],
  sheet: 'Lista movimenti',
  detected: null,
  rows: DEMO_INTESA_ROWS,
  totalRows: 5,
  columnCount: 4,
  interpretation: {
    ok: true,
    movementCount: 3,
    periodFrom: '2026-10-28',
    periodTo: '2026-10-30',
    totals: { incoming: '2400.00', outgoing: '-63.00', net: '2337.00' },
    skipped: { reasons: {}, statuses: {} },
    fileBalances: null,
    movements: [
      { row: 3, bookingDate: '2026-10-30', valueDate: null, amount: '2400.00', counterpartyName: null, entryKind: 'transaction', originalAmount: null, originalCurrency: null, providerTransactionId: null, providerType: null, remittance: 'Bonifico a vostro favore', reference: null, details: DEMO_LONG_DETAILS },
      { row: 4, bookingDate: '2026-10-29', valueDate: null, amount: '-61.00', counterpartyName: null, entryKind: 'transaction', originalAmount: null, originalCurrency: null, providerTransactionId: null, providerType: null, remittance: 'Addebito diretto', reference: null, details: 'Addebito SDD <b>Fornitore Esempio Spa</b> fattura A-81 mandato DEMO000001' },
      { row: 5, bookingDate: '2026-10-28', valueDate: null, amount: '-2.00', counterpartyName: null, entryKind: 'transaction', originalAmount: null, originalCurrency: null, providerTransactionId: null, providerType: null, remittance: 'Commissioni', reference: null, details: null },
    ],
  },
};

/** Lo stesso file letto con il profilo vecchio, i dettagli nel riferimento: la riga lunga ferma il caricamento. */
export const DEMO_DETAILS_IN_REFERENCE_ERROR = {
  statusCode: 422,
  code: 'BANK_STATEMENT_INVALID',
  message: 'Estratto non valido.',
  reason: 'ROW_TEXT_TOO_LONG',
  details: { row: 3, column: 'C', field: 'reference', max: 140, length: Array.from(DEMO_LONG_DETAILS).length },
};

/** Profilo salvato con i dettagli nel riferimento (com'era prima), per l'avviso e per i valori comuni di Intesa. */
export const DEMO_DETAILS_OLD_PROFILE: BankImportProfileConfig = {
  ...DEMO_BANK_PROFILE_CONFIG,
  encoding: 'utf-8',
  headerRow: 2,
  skipBottom: 0,
  columns: {
    ...DEMO_BANK_PROFILE_CONFIG.columns,
    bookingDate: { kind: 'header', header: 'Data' },
    valueDate: null,
    amount: { mode: 'single', amount: { kind: 'header', header: 'Importo' } },
    description: { kind: 'header', header: 'Operazione' },
    reference: { kind: 'header', header: 'Dettagli' },
    details: null,
  },
};

const { delimiter: _delimiter, encoding: _encoding, ...oldProfileCommon } = DEMO_DETAILS_OLD_PROFILE as Extract<BankImportProfileConfig, { format: 'csv' }>;

/** Lo stesso profilo vecchio per Excel, primo foglio. */
export const DEMO_DETAILS_OLD_XLSX_PROFILE: BankImportProfileConfig = { ...oldProfileCommon, format: 'xlsx', sheet: { kind: 'index', index: 1 } };

/** Lo stesso file caricato di nuovo con il profilo nuovo: due movimenti già presenti ricevono i dettagli. */
/** Primo caricamento dello stesso file Excel, letto con il profilo vecchio (dimostrativo). */
const DEMO_DETAILS_FIRST_IMPORT_ID = '00000000-0000-4000-8000-0000000000c5';

export const DEMO_DETAILS_UPLOAD: BankStatementUploadResponse = {
  fileSha256: 'c5f3e4d6a7b8190099887766554433221100998877665544332211009988776a',
  fileName: 'lista-movimenti-ottobre.xlsx',
  imports: [
    {
      ...(DEMO_BANK_CSV_UPLOAD.imports[0] as BankStatementImportResponse),
      id: '00000000-0000-4000-8000-0000000000c4',
      fileName: 'lista-movimenti-ottobre.xlsx',
      fileSha256: 'c5f3e4d6a7b8190099887766554433221100998877665544332211009988776a',
      format: 'xlsx',
      profileVersion: 3,
      periodFrom: '2026-10-28',
      periodTo: '2026-10-30',
      entriesRead: 3,
      entriesNew: 1,
      entriesExisting: 2,
      entriesEnriched: 2,
      uploadedAt: '2026-11-25T10:40:00.000Z',
      // lo stesso file era stato caricato con il profilo versione 2, senza la colonna dei dettagli (puntata 57, prompt 5)
      previousImport: { id: DEMO_DETAILS_FIRST_IMPORT_ID, uploadedAt: '2026-11-03T08:30:00.000Z', profileVersion: 2 },
    },
  ],
  totals: { entriesRead: 3, entriesNew: 1, entriesExisting: 2, entriesEnriched: 2, pendingSkipped: 0 },
  skipped: { reasons: {}, statuses: {} },
};

// ——— Stesso file con un profilo nuovo (puntata 57, prompt 5): caricamenti e rifiuti dimostrativi ———

/** I due caricamenti dello stesso file Excel: il primo con il profilo versione 2, il secondo con la 3. */
export const DEMO_SAME_FILE_IMPORTS: BankStatementImportResponse[] = [
  DEMO_DETAILS_UPLOAD.imports[0] as BankStatementImportResponse,
  {
    ...(DEMO_DETAILS_UPLOAD.imports[0] as BankStatementImportResponse),
    id: DEMO_DETAILS_FIRST_IMPORT_ID,
    profileVersion: 2,
    entriesNew: 2,
    entriesExisting: 0,
    entriesEnriched: 0,
    entriesRead: 2,
    uploadedAt: '2026-11-03T08:30:00.000Z',
    previousImport: null,
  },
];

/** Corpo d'errore dell'API: lo stesso file con la stessa versione del profilo (dimostrativo). */
export const DEMO_DUPLICATE_SAME_PROFILE_ERROR = {
  statusCode: 409,
  code: 'BANK_STATEMENT_DUPLICATE',
  message: 'Questo file è già stato caricato con questo profilo di lettura (versione 3).',
  reason: 'SAME_PROFILE',
  importId: '00000000-0000-4000-8000-0000000000c4',
  profileVersion: 3,
  accountId: ACCOUNT_ID,
  format: 'xlsx',
};

/** Corpo d'errore dell'API: lo stesso file già caricato su un altro conto (dimostrativo). */
export const DEMO_DUPLICATE_OTHER_ACCOUNT_ERROR = {
  statusCode: 409,
  code: 'BANK_STATEMENT_DUPLICATE',
  message: 'Questo file è già stato caricato su un altro conto.',
  reason: 'OTHER_ACCOUNT',
  importId: DEMO_DETAILS_FIRST_IMPORT_ID,
};
