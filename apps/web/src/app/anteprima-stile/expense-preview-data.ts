// Dati inventati dell'anteprima delle spese (puntata 59): nessun nome, importo o movimento vero, nessuna chiamata all'API.
import type {
  BankTransactionClassificationResponse,
  ExpenseCategoriesResponse,
  ExpenseClassificationBatchResponse,
  ExpenseListResponse,
  ExpenseSummaryResponse,
  ManualExpenseResponse,
  UnclassifiedListResponse,
} from '@iconweave/contracts';

const id = (n: number) => `00000000-0000-4000-8000-0000000059${String(n).padStart(2, '0')}`;

export const DEMO_CATEGORY_IDS = { software: id(1), banca: id(2), cancelleria: id(3) } as const;

export const DEMO_CATEGORIES: ExpenseCategoriesResponse = {
  items: [
    { id: DEMO_CATEGORY_IDS.cancelleria, name: 'Cancelleria', firstSeenAt: '2026-11-01T08:00:00Z', lastSeenAt: '2026-11-26T08:00:00Z', missingSince: null, selectable: true },
    { id: DEMO_CATEGORY_IDS.banca, name: 'Servizi bancari', firstSeenAt: '2026-11-01T08:00:00Z', lastSeenAt: '2026-11-26T08:00:00Z', missingSince: null, selectable: true },
    { id: DEMO_CATEGORY_IDS.software, name: 'Software', firstSeenAt: '2026-11-01T08:00:00Z', lastSeenAt: '2026-11-26T08:00:00Z', missingSince: null, selectable: true },
  ],
  documentOnly: [],
  lastReadAt: '2026-11-26T08:00:00Z',
  operation: 'fic.received_document_categories.list',
  agentKey: 'cfo',
  resource: 'fic:azienda-configurata',
};

/** Categorie mai lette: permesso mancante o importazione non ancora rifatta. */
export const DEMO_CATEGORIES_NOT_READ: ExpenseCategoriesResponse = { ...DEMO_CATEGORIES, items: [], lastReadAt: null };

const line = {
  supplierId: null,
  netAmount: null,
  vatAmount: null,
  description: null,
  documentType: null,
  number: null,
  bankTransactionId: null,
  accountId: null,
  accountName: null,
  currency: 'EUR',
} as const;

export const DEMO_EXPENSES: ExpenseListResponse = {
  items: [
    { ...line, key: `manual:${id(30)}`, origin: 'manual', sourceId: id(30), date: '2026-11-20', counterpartyName: 'Cartoleria Esempio', category: 'Cancelleria', totalAmount: '9.90', description: 'Penne e quaderni' },
    { ...line, key: `fee:${id(21)}`, origin: 'fee', sourceId: id(21), date: '2026-11-08', counterpartyName: null, category: 'Servizi bancari', totalAmount: '0.35', bankTransactionId: id(21), accountId: id(40), accountName: 'PayPal' },
    { ...line, key: `bank:${id(20)}`, origin: 'bank', sourceId: id(20), date: '2026-11-07', counterpartyName: 'Banca Esempio', category: 'Servizi bancari', totalAmount: '15.50', bankTransactionId: id(20), accountId: id(41), accountName: 'Conto corrente' },
    {
      ...line,
      key: `invoice:${id(11)}`,
      origin: 'invoice',
      sourceId: id(11),
      date: '2026-10-12',
      counterpartyName: 'Fornitore Esempio Srl',
      supplierId: id(50),
      category: null,
      netAmount: '-10.00',
      vatAmount: '-2.20',
      totalAmount: '-12.20',
      documentType: 'credit_note',
      number: '3',
    },
    {
      ...line,
      key: `invoice:${id(10)}`,
      origin: 'invoice',
      sourceId: id(10),
      date: '2026-10-05',
      counterpartyName: 'Fornitore Esempio Srl',
      supplierId: id(50),
      category: 'Software',
      netAmount: '100.00',
      vatAmount: '22.00',
      totalAmount: '122.00',
      documentType: 'invoice',
      number: '12',
    },
  ],
  total: 5,
  limit: 50,
  offset: 0,
  totals: {
    count: 5,
    netAmount: '90.00',
    vatAmount: '19.80',
    total: '135.55',
    byCategory: [
      { category: 'Cancelleria', count: 1, total: '9.90' },
      { category: 'Servizi bancari', count: 2, total: '15.85' },
      { category: 'Software', count: 1, total: '122.00' },
      { category: null, count: 1, total: '-12.20' },
    ],
    byOrigin: [
      { origin: 'invoice', count: 2, total: '109.80' },
      { origin: 'bank', count: 1, total: '15.50' },
      { origin: 'fee', count: 1, total: '0.35' },
      { origin: 'manual', count: 1, total: '9.90' },
    ],
    otherCurrencies: [{ currency: 'USD', count: 1, total: '20.00' }],
  },
  exclusions: { reversedDocuments: 1, missingDocuments: 0, droppedMovements: 2 },
};

const emptyMonth = (month: number) => ({ month, count: 0, total: '0.00', byCategory: [], otherCurrencies: [] });

export const DEMO_EXPENSE_SUMMARY: ExpenseSummaryResponse = {
  year: 2026,
  months: Array.from({ length: 12 }, (_, index) => {
    const month = index + 1;
    if (month === 10) {
      return {
        month,
        count: 2,
        total: '109.80',
        byCategory: [
          { category: 'Software', count: 1, total: '122.00' },
          { category: null, count: 1, total: '-12.20' },
        ],
        otherCurrencies: [{ currency: 'USD', count: 1, total: '20.00' }],
      };
    }
    if (month === 11) {
      return {
        month,
        count: 3,
        total: '25.75',
        byCategory: [
          { category: 'Cancelleria', count: 1, total: '9.90' },
          { category: 'Servizi bancari', count: 2, total: '15.85' },
        ],
        otherCurrencies: [],
      };
    }
    return emptyMonth(month);
  }),
  totals: DEMO_EXPENSES.totals,
  previousYear: { year: 2025, count: 4, total: '640.00' },
  nextYear: { year: 2027, count: 0, total: '0.00' },
  exclusions: DEMO_EXPENSES.exclusions,
};

export const DEMO_UNCLASSIFIED: UnclassifiedListResponse = {
  items: [
    {
      transactionId: id(22),
      accountId: id(41),
      accountName: 'Conto corrente',
      accountKind: 'bank',
      bookingDate: '2026-11-18',
      amount: '-45.00',
      currency: 'EUR',
      entryKind: 'transaction',
      parentTransactionId: null,
      counterpartyName: 'Negozio Esempio',
      remittance: 'Pagamento POS',
      details: 'Carta di debito, acquisto del 17/11',
      version: 0,
    },
    {
      transactionId: id(23),
      accountId: id(40),
      accountName: 'PayPal',
      accountKind: 'paypal',
      bookingDate: '2026-11-15',
      amount: '-0.65',
      currency: 'EUR',
      entryKind: 'fee',
      parentTransactionId: id(24),
      counterpartyName: null,
      remittance: 'Commissione',
      details: null,
      version: 0,
    },
    {
      transactionId: id(25),
      accountId: id(41),
      accountName: 'Conto corrente',
      accountKind: 'bank',
      bookingDate: '2026-11-10',
      amount: '-200.00',
      currency: 'EUR',
      entryKind: 'transaction',
      parentTransactionId: null,
      counterpartyName: null,
      remittance: 'Prelievo contanti',
      details: null,
      version: 2,
    },
  ],
  total: 3,
  limit: 50,
  offset: 0,
  totals: { count: 3, amount: '-245.65', otherCurrencies: [] },
};

/**
 * Più uscite del tetto del blocco: 55 commissioni della banca (uscite come le altre, non commissioni PayPal), per la
 * prova di «Seleziona tutte quelle mostrate», che ne spunta 50 e lo dice.
 */
export const DEMO_UNCLASSIFIED_OVER_CAP: UnclassifiedListResponse = {
  items: Array.from({ length: 55 }, (_, index) => ({
    transactionId: `00000000-0000-4000-8000-000000058${String(index).padStart(3, '0')}`,
    accountId: id(41),
    accountName: 'Conto corrente',
    accountKind: 'bank' as const,
    bookingDate: `2026-10-${String((index % 28) + 1).padStart(2, '0')}`,
    amount: '-0.85',
    currency: 'EUR',
    entryKind: 'transaction' as const,
    parentTransactionId: null,
    counterpartyName: null,
    remittance: 'Commissioni e spese',
    details: null,
    version: 0,
  })),
  total: 55,
  limit: 100,
  offset: 0,
  totals: { count: 55, amount: '-46.75', otherCurrencies: [] },
};

/** Esito misto di una classificazione in blocco: una riuscita, una già classificata, una che non si classifica. */
export const DEMO_EXPENSE_BATCH_RESPONSE: ExpenseClassificationBatchResponse = {
  results: [
    { index: 0, transactionId: id(22), ok: true, version: 1, code: null, message: null, field: null, blockers: [] },
    { index: 1, transactionId: id(23), ok: false, version: null, code: 'EXPENSE_ALREADY_CLASSIFIED', message: 'Il movimento ha già un esito.', field: null, blockers: [] },
    { index: 2, transactionId: id(25), ok: false, version: null, code: 'EXPENSE_NOT_CLASSIFIABLE', message: 'Il movimento non si classifica.', field: null, blockers: ['MOVEMENT_MATCHED'] },
  ],
  succeeded: 1,
  failed: 2,
};

const version = (n: number, kind: 'expense' | 'not_expense' | 'cancelled', fields: { categoryName?: string; note?: string; reason?: string; createdAt: string }) => ({
  id: id(60 + n),
  version: n,
  kind,
  categoryId: fields.categoryName ? DEMO_CATEGORY_IDS.banca : null,
  categoryName: fields.categoryName ?? null,
  note: fields.note ?? null,
  reason: fields.reason ?? null,
  createdAt: fields.createdAt,
});

/** Tre stati della sezione «Spesa» della scheda del movimento. */
export const DEMO_CLASSIFICATION_UNCLASSIFIED: BankTransactionClassificationResponse = {
  transactionId: id(22),
  state: 'unclassified',
  version: 0,
  current: null,
  blockers: [],
  manualExpense: null,
  history: [],
};

const expenseVersion = version(1, 'expense', { categoryName: 'Servizi bancari', note: 'Canone trimestrale', createdAt: '2026-11-21T09:10:00Z' });

export const DEMO_CLASSIFICATION_EXPENSE: BankTransactionClassificationResponse = {
  transactionId: id(20),
  state: 'expense',
  version: 1,
  current: expenseVersion,
  blockers: [],
  manualExpense: null,
  history: [expenseVersion],
};

const notExpenseVersion = version(3, 'not_expense', { reason: 'Prelievo per la cassa: non è una spesa', createdAt: '2026-11-22T10:00:00Z' });

export const DEMO_CLASSIFICATION_NOT_EXPENSE: BankTransactionClassificationResponse = {
  transactionId: id(25),
  state: 'not_expense',
  version: 3,
  current: notExpenseVersion,
  blockers: [],
  manualExpense: null,
  history: [
    notExpenseVersion,
    version(2, 'cancelled', { reason: 'Categoria sbagliata', createdAt: '2026-11-21T16:00:00Z' }),
    version(1, 'expense', { categoryName: 'Servizi bancari', createdAt: '2026-11-21T15:00:00Z' }),
  ],
};

/** Movimento che paga una spesa a mano: non si classifica. */
export const DEMO_CLASSIFICATION_PAYS_MANUAL: BankTransactionClassificationResponse = {
  transactionId: id(26),
  state: 'not_classifiable',
  version: 0,
  current: null,
  blockers: ['MOVEMENT_PAYS_MANUAL_EXPENSE'],
  manualExpense: { id: id(30), spentOn: '2026-11-20', amount: '9.90', description: 'Penne e quaderni' },
  history: [],
};

export const DEMO_MANUAL_CANCELLED: ManualExpenseResponse = {
  id: id(31),
  status: 'cancelled',
  spentOn: '2026-11-12',
  amount: '18.00',
  currency: 'EUR',
  counterparty: 'Bar Esempio',
  categoryId: DEMO_CATEGORY_IDS.cancelleria,
  categoryName: 'Cancelleria',
  description: 'Importo sbagliato: reinserita',
  receiptNumber: '0045',
  receiptDate: '2026-11-12',
  receiptIssuer: null,
  bankTransaction: null,
  createdAt: '2026-11-12T18:00:00Z',
  cancelledAt: '2026-11-13T09:00:00Z',
  cancelReason: 'Importo sbagliato: la spesa giusta è stata inserita di nuovo',
};
