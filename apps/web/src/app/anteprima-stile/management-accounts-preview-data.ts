// Dati inventati dell'anteprima del bilancio gestionale (puntata 60): nessun nome, importo o movimento vero, nessuna
// chiamata all'API. Le somme dei dati dimostrativi si fanno qui in centesimi interi, solo per tenerli coerenti: la pagina
// vera mostra i numeri dell'API così come arrivano.
import type {
  CategoryVatRatesResponse,
  FinanceRatio,
  ManagementAccountsResponse,
  ManagementCashLineKey,
  ManagementMonthlyRow,
} from '@iconweave/contracts';

const id = (n: number) => `00000000-0000-4000-8000-0000000060${String(n).padStart(2, '0')}`;

const cents = (value: number) => {
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
};

/** Riga di dodici mesi da centesimi (mesi mancanti = 0). */
function row(values: number[]): ManagementMonthlyRow & { raw: number[] } {
  const months = Array.from({ length: 12 }, (_, index) => values[index] ?? 0);
  return { months: months.map(cents), total: cents(months.reduce((sum, value) => sum + value, 0)), raw: months };
}
const plain = ({ raw: _raw, ...rest }: ManagementMonthlyRow & { raw: number[] }): ManagementMonthlyRow => rest;
const minus = (a: number[], b: number[]) => a.map((value, index) => value - (b[index] ?? 0));
const plus = (...rows: number[][]) => Array.from({ length: 12 }, (_, index) => rows.reduce((sum, values) => sum + (values[index] ?? 0), 0));
const ratio = (part: number, total: number): FinanceRatio =>
  total <= 0 ? { value: null, reason: 'NON_POSITIVE_BASE' } : { value: (Math.round((part * 1000) / total) / 10).toFixed(1), reason: null };

const revenue = row([480000, 520000, 0, 610000, 450000, 700000, 380000, 120000, 560000, 640000, 300000]);
const software = row([24000, 24000, 24000, 24000, 24000, 24000, 24000, 24000, 24000, 24000, 24000]);
const hosting = row([8197, 8197, 8197, 8197, 8197, 8197, 8197, 8197, 8197, 8197, 8197]);
const bank = row([1500, 1500, 1500, 1500, 1500, 1500, 1500, 1500, 1500, 1500, 1500]);
const travel = row([0, 4918, 0, 0, 12295, 0, 0, 0, 3279, 0, 0]);
const uncategorized = row([0, 0, 35000, 0, 0, 0, 0, 0, 0, 0, 0]);
const costsRaw = plus(software.raw, hosting.raw, bank.raw, travel.raw, uncategorized.raw);
const costs = row(costsRaw);
const result = row(minus(revenue.raw, costsRaw));

const cashLines: Record<ManagementCashLineKey, number[]> = {
  matched_issued: [500000, 600000, 0, 700000, 450000, 0, 900000, 0, 600000, 700000, 0],
  other_income: [0, 0, 12000, 0, 0, 0, 0, 0, 0, 2500, 0],
  matched_received: [39280, 39280, 39280, 39280, 39280, 39280, 39280, 39280, 39280, 39280, 0],
  expense: [10000, 16000, 10000, 10000, 25000, 10000, 10000, 10000, 14000, 10000, 0],
  fee: [320, 410, 0, 520, 300, 0, 610, 0, 380, 450, 0],
  not_expense: [0, 0, 0, 100000, 0, 0, 0, 0, 0, 0, 0],
  unclassified: [0, 0, 0, 0, 0, 0, 0, 0, 0, 4300, 0],
};
const incomeRaw = plus(cashLines.matched_issued, cashLines.other_income);
const outflowRaw = plus(cashLines.matched_received, cashLines.expense, cashLines.fee, cashLines.not_expense, cashLines.unclassified);
const movementsOf = (values: number[]) => values.filter((value) => value !== 0).length;

const MAIN = id(1);
const PAYPAL = id(2);

export const DEMO_MANAGEMENT: ManagementAccountsResponse = {
  year: 2026,
  currentYear: 2026,
  today: '2026-11-27',
  generatedAt: '2026-11-27T15:30:00.000Z',
  disclaimer: 'Bilancio gestionale, non civilistico',
  currency: 'EUR',
  presumedRates: { defaultRate: '22', feeRate: '0' },
  competence: {
    revenue: { ...plain(revenue), documents: 24, creditNotes: 1 },
    costs: plain(costs),
    costsFromInvoices: { ...plain(row(plus(software.raw, uncategorized.raw))), documents: 12 },
    costsPresumed: { ...plain(row(plus(hosting.raw, bank.raw, travel.raw))), lines: 25 },
    presumedVat: plain(row([1803, 2885, 1803, 1803, 4508, 1803, 1803, 1803, 2524, 1803, 1803])),
    costCategories: [
      { ...plain(hosting), category: 'Hosting', lines: 11, presumedLines: 11 },
      { ...plain(software), category: 'Software', lines: 11, presumedLines: 0 },
      { ...plain(bank), category: 'Servizi bancari', lines: 11, presumedLines: 11 },
      { ...plain(travel), category: 'Viaggi', lines: 3, presumedLines: 3 },
      { ...plain(uncategorized), category: null, lines: 1, presumedLines: 0 },
    ],
    result: plain(result),
    margin: { months: result.raw.map((value, index) => ratio(value, revenue.raw[index] ?? 0)), total: ratio(result.raw.reduce((a, b) => a + b, 0), revenue.raw.reduce((a, b) => a + b, 0)) },
    presumed: { lines: 36, ownerRate: 11, defaultRate: 14, fee: 11 },
    excluded: { issuedReversed: 1, issuedMissing: 0, receivedReversed: 0, receivedMissing: 1, droppedMovements: 10 },
    otherCurrencies: [{ direction: 'issued', currency: 'USD', documents: 1, net: '900.00' }],
  },
  cash: {
    income: plain(row(incomeRaw)),
    outflow: plain(row(outflowRaw)),
    net: plain(row(minus(incomeRaw, outflowRaw))),
    lines: (Object.keys(cashLines) as ManagementCashLineKey[]).map((key) => ({ key, ...plain(row(cashLines[key])), movements: movementsOf(cashLines[key]) })),
    expenseCategories: [
      { name: 'Hosting', ...plain(row([10000, 10000, 10000, 10000, 10000, 10000, 10000, 10000, 10000, 10000, 0])), movements: 10 },
      { name: 'Viaggi', ...plain(row([0, 6000, 0, 0, 15000, 0, 0, 0, 4000, 0, 0])), movements: 3 },
    ],
    notExpenseReasons: [{ name: 'Prelievo del socio', ...plain(row(cashLines.not_expense)), movements: 1 }],
    movements: 52,
    transferMovements: 4,
    partiallyMatched: { movements: 1, remainder: '25.00' },
  },
  unclassifiedOutflows: { ...plain(row(cashLines.unclassified)), movements: 1 },
  accounts: [
    {
      id: MAIN,
      name: 'Conto principale',
      kind: 'bank',
      active: true,
      coverage: ['covered', 'covered', 'covered', 'covered', 'covered', 'covered', 'covered', 'covered', 'covered', 'covered', 'partial', 'future'],
      balances: [
        ...[1250000, 1980000, 1910000, 2450000, 2830000, 2790000, 3640000, 3600000, 4140000, 4790000].map((value) => ({ balance: cents(value), reason: null, importId: id(9) })),
        { balance: null, reason: 'MONTH_NOT_ENDED', importId: null },
        { balance: null, reason: 'MONTH_NOT_ENDED', importId: null },
      ],
    },
    {
      id: PAYPAL,
      name: 'PayPal',
      kind: 'paypal',
      active: true,
      coverage: ['covered', 'covered', 'covered', 'none', 'none', 'covered', 'covered', 'covered', 'covered', 'covered', 'none', 'future'],
      balances: [
        ...[42000, -1500, 15000].map((value) => ({ balance: cents(value), reason: null, importId: id(8) })),
        { balance: null, reason: 'NO_COVERING_STATEMENT', importId: null },
        { balance: null, reason: 'NO_COVERING_STATEMENT', importId: null },
        ...[23000, 18000, 21000, 9000, 30500].map((value) => ({ balance: cents(value), reason: null, importId: id(7) })),
        { balance: null, reason: 'MONTH_NOT_ENDED', importId: null },
        { balance: null, reason: 'MONTH_NOT_ENDED', importId: null },
      ],
    },
  ],
  coverage: ['covered', 'covered', 'covered', 'none', 'none', 'covered', 'covered', 'covered', 'covered', 'covered', 'partial', 'future'],
  totalBalances: [
    ...[1292000, 1978500, 1925000].map((value) => ({ balance: cents(value), reason: null, missingAccountIds: [] })),
    { balance: null, reason: 'NO_COVERING_STATEMENT', missingAccountIds: [PAYPAL] },
    { balance: null, reason: 'NO_COVERING_STATEMENT', missingAccountIds: [PAYPAL] },
    ...[2813000, 3658000, 3621000, 4149000, 4820500].map((value) => ({ balance: cents(value), reason: null, missingAccountIds: [] })),
    { balance: null, reason: 'MONTH_NOT_ENDED', missingAccountIds: [] },
    { balance: null, reason: 'MONTH_NOT_ENDED', missingAccountIds: [] },
  ],
  open: {
    receivables: { open: '7320.00', overdue: '2440.00', documents: 4, overdueDocuments: 1, installments: 5, withoutInstallments: { documents: 0, amount: '0.00' }, otherCurrencies: [{ currency: 'USD', documents: 1, amount: '1098.00' }], missingDocuments: 0 },
    payables: { open: '488.00', overdue: '0.00', documents: 2, overdueDocuments: 0, installments: 2, withoutInstallments: { documents: 1, amount: '122.00' }, otherCurrencies: [], missingDocuments: 1 },
  },
  comparison: {
    previousYear: 2025,
    rows: [
      { key: 'revenue', current: revenue.total, previous: '41200.00', difference: cents(revenue.raw.reduce((a, b) => a + b, 0) - 4120000), change: { value: '15.0', reason: null } },
      { key: 'costs', current: costs.total, previous: '5100.00', difference: cents(costsRaw.reduce((a, b) => a + b, 0) - 510000), change: { value: '-15.5', reason: null } },
      { key: 'result', current: result.total, previous: '36100.00', difference: cents(result.raw.reduce((a, b) => a + b, 0) - 3610000), change: { value: '20.6', reason: null } },
      { key: 'cash_income', current: cents(incomeRaw.reduce((a, b) => a + b, 0)), previous: '0.00', difference: cents(incomeRaw.reduce((a, b) => a + b, 0)), change: { value: null, reason: 'NON_POSITIVE_BASE' } },
      { key: 'cash_outflow', current: cents(outflowRaw.reduce((a, b) => a + b, 0)), previous: '0.00', difference: cents(outflowRaw.reduce((a, b) => a + b, 0)), change: { value: null, reason: 'NON_POSITIVE_BASE' } },
      { key: 'cash_net', current: cents(minus(incomeRaw, outflowRaw).reduce((a, b) => a + b, 0)), previous: '0.00', difference: cents(minus(incomeRaw, outflowRaw).reduce((a, b) => a + b, 0)), change: { value: null, reason: 'NON_POSITIVE_BASE' } },
    ],
  },
};

/** Un anno senza conti né documenti: tutto zero o detto in parole. */
export const DEMO_MANAGEMENT_EMPTY: ManagementAccountsResponse = {
  ...DEMO_MANAGEMENT,
  year: 2024,
  competence: {
    ...DEMO_MANAGEMENT.competence,
    revenue: { ...plain(row([])), documents: 0, creditNotes: 0 },
    costs: plain(row([])),
    costCategories: [],
    result: plain(row([])),
    margin: { months: Array.from({ length: 12 }, () => ({ value: null, reason: 'NON_POSITIVE_BASE' as const })), total: { value: null, reason: 'NON_POSITIVE_BASE' } },
    presumed: { lines: 0, ownerRate: 0, defaultRate: 0, fee: 0 },
    excluded: { issuedReversed: 0, issuedMissing: 0, receivedReversed: 0, receivedMissing: 0, droppedMovements: 0 },
    otherCurrencies: [],
  },
  cash: {
    income: plain(row([])),
    outflow: plain(row([])),
    net: plain(row([])),
    lines: (Object.keys(cashLines) as ManagementCashLineKey[]).map((key) => ({ key, ...plain(row([])), movements: 0 })),
    expenseCategories: [],
    notExpenseReasons: [],
    movements: 0,
    transferMovements: 0,
    partiallyMatched: { movements: 0, remainder: '0.00' },
  },
  unclassifiedOutflows: { ...plain(row([])), movements: 0 },
  accounts: [],
  coverage: Array.from({ length: 12 }, () => 'none' as const),
  totalBalances: Array.from({ length: 12 }, () => ({ balance: null, reason: 'NO_COVERING_STATEMENT' as const, missingAccountIds: [] })),
  open: {
    receivables: { open: '0.00', overdue: '0.00', documents: 0, overdueDocuments: 0, installments: 0, withoutInstallments: { documents: 0, amount: '0.00' }, otherCurrencies: [], missingDocuments: 0 },
    payables: { open: '0.00', overdue: '0.00', documents: 0, overdueDocuments: 0, installments: 0, withoutInstallments: { documents: 0, amount: '0.00' }, otherCurrencies: [], missingDocuments: 0 },
  },
  comparison: {
    previousYear: 2023,
    rows: (['revenue', 'costs', 'result', 'cash_income', 'cash_outflow', 'cash_net'] as const).map((key) => ({
      key,
      current: '0.00',
      previous: '0.00',
      difference: '0.00',
      change: { value: null, reason: 'NON_POSITIVE_BASE' as const },
    })),
  },
};

export const DEMO_VAT_RATES: CategoryVatRatesResponse = {
  defaultRate: '22',
  feeRate: '0',
  items: [
    {
      categoryId: id(11),
      name: 'Hosting',
      missingSince: null,
      version: 2,
      vatRate: '22',
      source: 'owner',
      current: { version: 2, vatRate: '22', reason: 'Fornitori italiani con IVA ordinaria', createdBy: id(20), createdAt: '2026-11-20T09:00:00.000Z' },
    },
    { categoryId: id(12), name: 'Servizi bancari', missingSince: null, version: 1, vatRate: '0', source: 'owner', current: { version: 1, vatRate: '0', reason: null, createdBy: id(20), createdAt: '2026-11-21T09:00:00.000Z' } },
    { categoryId: id(13), name: 'Viaggi', missingSince: '2026-11-25T08:00:00.000Z', version: 0, vatRate: '22', source: 'default', current: null },
  ],
};
