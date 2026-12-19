// Dati inventati delle uscite a gruppi (puntata 99): nessun nome, importo o movimento vero, nessuna chiamata all'API.
import type {
  ExpenseClassificationBatchResponse,
  ExpenseGroupDetailResponse,
  ExpenseGroupListResponse,
  ExpenseGroupMovementResponse,
  ExpenseGroupReadInfo,
  ExpenseGroupResponse,
  ExpenseSignalKind,
  ExpenseSignalMatchedOn,
  ExpenseSignalResponse,
} from '@iconweave/contracts';
import type { ApiWrite } from '../../lib/api-data';
import type { BlocksOutcome } from '../../lib/expense-group-batch';
import { batchMovementLabel } from '../../lib/expense-labels';
import { DEMO_CATEGORY_IDS } from './expense-preview-data';

const id = (n: number) => `00000000-0000-4000-8000-0000000099${String(n).padStart(2, '0')}`;
const key = (n: number) => String(n).padStart(32, '0');

const info: ExpenseGroupReadInfo = { truncated: false, partialEvidence: false, movementLimit: 5000, invoiceMaxDays: 15, sameAmountMaxDays: 5, supplierMaxDays: 60 };

const signals = (counts: Partial<Record<ExpenseSignalKind, number>>): Record<ExpenseSignalKind, number> => ({
  TRANSFER_CANDIDATE: 0,
  IN_RECEIVED_INVOICE: 0,
  SAME_AMOUNT_INVOICE: 0,
  SUPPLIER_HAS_INVOICES: 0,
  ...counts,
});

const bankFees: ExpenseGroupResponse = {
  key: key(1),
  label: 'Commissioni E Spese Esempio',
  entryKind: 'transaction',
  withoutText: false,
  count: 60,
  amount: '-51.00',
  otherCurrencies: [],
  bySignal: signals({}),
  withoutSignal: 60,
  firstDate: '2026-01-05',
  lastDate: '2026-12-10',
  precedent: {
    outcome: 'expense',
    categoryId: DEMO_CATEGORY_IDS.banca,
    categoryName: 'Servizi bancari',
    categorySelectable: true,
    reason: null,
    classifiedAt: '2026-11-21T09:10:00.000Z',
    expenseCount: 9,
    notExpenseCount: 0,
  },
};

const wallet: ExpenseGroupResponse = {
  key: key(2),
  label: 'Addebito Diretto Portafoglio Esempio, Mandato',
  entryKind: 'transaction',
  withoutText: false,
  count: 12,
  amount: '-640.00',
  otherCurrencies: [],
  bySignal: signals({ TRANSFER_CANDIDATE: 11 }),
  withoutSignal: 1,
  firstDate: '2026-02-02',
  lastDate: '2026-12-01',
  precedent: null,
};

const cloud: ExpenseGroupResponse = {
  key: key(3),
  label: 'Nuvola Esempio Srl',
  entryKind: 'transaction',
  withoutText: false,
  count: 6,
  amount: '-312.40',
  otherCurrencies: [{ currency: 'USD', count: 1, total: '-12.00' }],
  bySignal: signals({ TRANSFER_CANDIDATE: 1, IN_RECEIVED_INVOICE: 2, SAME_AMOUNT_INVOICE: 1, SUPPLIER_HAS_INVOICES: 1 }),
  withoutSignal: 1,
  firstDate: '2026-09-02',
  lastDate: '2026-12-03',
  precedent: { ...(bankFees.precedent as NonNullable<ExpenseGroupResponse['precedent']>), categoryId: DEMO_CATEGORY_IDS.software, categoryName: 'Software', expenseCount: 2, notExpenseCount: 1 },
};

const paypalFees: ExpenseGroupResponse = { ...bankFees, key: key(4), label: 'Commissione', entryKind: 'fee', count: 3, amount: '-1.95', withoutSignal: 3, precedent: null };

export const DEMO_EXPENSE_GROUPS: ExpenseGroupListResponse = {
  ...info,
  items: [bankFees, wallet, cloud, paypalFees],
  total: 4,
  limit: 50,
  offset: 0,
  totals: {
    count: 81,
    amount: '-1005.35',
    otherCurrencies: [{ currency: 'USD', count: 1, total: '-12.00' }],
    bySignal: signals({ TRANSFER_CANDIDATE: 12, IN_RECEIVED_INVOICE: 2, SAME_AMOUNT_INVOICE: 1, SUPPLIER_HAS_INVOICES: 1 }),
    withoutSignal: 65,
  },
};

const movement = (n: number, bookingDate: string, amount: string, signal: ExpenseSignalResponse | null, currency = 'EUR'): ExpenseGroupMovementResponse => ({
  transactionId: id(n),
  accountId: id(90),
  accountName: 'PayPal',
  accountKind: 'paypal',
  bookingDate,
  amount,
  currency,
  entryKind: 'transaction',
  parentTransactionId: null,
  counterpartyName: 'Nuvola Esempio Srl',
  remittance: 'Pagamento automatico',
  details: null,
  version: 0,
  signal,
});

const invoice = (n: number, number: string, supplierName: string, daysApart: number, matchedOn: ExpenseSignalMatchedOn = 'total') => ({ id: id(n), number, supplierName, issueDate: '2026-11-01', daysApart, matchedOn });

/** Un segnale per tipo, e un'uscita senza segnali. */
export const DEMO_EXPENSE_GROUP: ExpenseGroupDetailResponse = {
  ...info,
  group: cloud,
  items: [
    movement(1, '2026-12-03', '-60.00', { kind: 'TRANSFER_CANDIDATE', invoice: null, supplier: null }),
    movement(2, '2026-11-03', '-61.00', { kind: 'IN_RECEIVED_INVOICE', invoice: invoice(50, '2026/118', 'Nuvola Esempio Srl', 2), supplier: null }),
    movement(3, '2026-10-12', '-45.70', { kind: 'SAME_AMOUNT_INVOICE', invoice: invoice(51, 'A/77', 'Altra Esempio Snc', 4), supplier: null }),
    movement(4, '2026-10-03', '-45.70', { kind: 'SUPPLIER_HAS_INVOICES', invoice: null, supplier: { id: id(60), name: 'Nuvola Esempio Srl', invoiceCount: 3 } }),
    movement(5, '2026-09-03', '-12.00', null, 'USD'),
    movement(6, '2026-09-02', '-100.00', { kind: 'IN_RECEIVED_INVOICE', invoice: invoice(52, 'EXT-9', 'Nuvola Esempio Ltd', 1, 'net'), supplier: null }),
  ],
  total: 6,
  limit: 50,
  offset: 0,
};

export const DEMO_GROUP_LABELS: Record<string, string> = Object.fromEntries(DEMO_EXPENSE_GROUP.items.map((row) => [row.transactionId, batchMovementLabel(row)]));

/** Tutto classificato; la categoria dell'ultima volta non c'è più in Fatture in Cloud. */
export const DEMO_EXPENSE_GROUP_EMPTY: ExpenseGroupDetailResponse = {
  ...info,
  group: {
    ...cloud,
    count: 0,
    amount: '0.00',
    otherCurrencies: [],
    bySignal: signals({}),
    withoutSignal: 0,
    firstDate: null,
    lastDate: null,
    precedent: { ...(cloud.precedent as NonNullable<ExpenseGroupResponse['precedent']>), categoryName: 'Categoria Vecchia', categorySelectable: false },
  },
  items: [],
  total: 0,
  limit: 50,
  offset: 0,
};

type Result = ExpenseClassificationBatchResponse['results'][number];
const done = (index: number, transactionId: string): Result => ({ index, transactionId, ok: true, version: 1, code: null, message: null, field: null, blockers: [] });

/** Risposta inventata di un blocco: la seconda uscita è già classificata, le altre riescono. */
export function demoGroupBlock(ids: readonly string[]): ApiWrite<ExpenseClassificationBatchResponse> {
  const results = ids.map(
    (transactionId, index): Result =>
      index === 1 ? { ...done(index, transactionId), ok: false, version: null, code: 'EXPENSE_ALREADY_CLASSIFIED', message: 'Il movimento ha già un esito.' } : done(index, transactionId),
  );
  const succeeded = results.filter((item) => item.ok).length;
  return { ok: true, data: { results, succeeded, failed: results.length - succeeded } };
}

/** Giro interrotto: una riuscita, una rifiutata, una dall'esito non noto, due non inviate. */
export const DEMO_EXPENSE_GROUP_INTERRUPTED: BlocksOutcome = {
  results: [done(0, id(1)), { ...done(1, id(2)), ok: false, version: null, code: 'EXPENSE_ALREADY_CLASSIFIED', message: 'Il movimento ha già un esito.' }],
  unknown: [id(3)],
  notSent: [id(4), id(5)],
  failure: { ok: false, status: 503, state: { status: 'error', fieldErrors: {}, formError: 'Servizio non raggiungibile: i dati non sono disponibili in questo momento.' } },
};
