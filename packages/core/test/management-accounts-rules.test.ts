import { describe, expect, it } from 'vitest';
import {
  balanceAt,
  cashParts,
  type CashMovement,
  compareYears,
  composeCash,
  composeCompetence,
  composeManagementYear,
  composeOpenPositions,
  type ExpenseInvoiceSource,
  type ExpenseManualSource,
  type ExpenseMovementSource,
  type ManagementIssuedInvoice,
  matchedEuro,
  monthCoverage,
  monthEndBalances,
  overallCoverage,
  PRESUMED_VAT_RATES,
  PROPOSAL_VAT_RATES,
  presumedNet,
  presumedVat,
  type PresumedVatRate,
} from '../src/index.js';

// Bilancio gestionale (puntata 60): scorporo dell'IVA presunta, competenza e cassa sugli stessi dati senza doppioni
// (abbinamento parziale, giroconto, spesa a mano col movimento), copertura degli estratti, saldi a fine mese, crediti e
// debiti aperti, confronto con l'anno prima. Dati inventati.

const issued = (fields: Partial<ManagementIssuedInvoice> = {}): ManagementIssuedInvoice => ({
  id: 'e1',
  documentType: 'invoice',
  issueDate: '2026-03-10',
  currency: 'EUR',
  netAmount: '1000.00',
  reversed: false,
  missing: false,
  ...fields,
});

const received = (fields: Partial<ExpenseInvoiceSource> = {}): ExpenseInvoiceSource => ({
  id: 'r1',
  documentType: 'invoice',
  number: '7',
  issueDate: '2026-03-05',
  currency: 'EUR',
  netAmount: '200.00',
  vatAmount: '44.00',
  totalAmount: '244.00',
  category: 'Software',
  supplierId: 's1',
  counterpartyName: 'Fornitore',
  reversed: false,
  missing: false,
  ...fields,
});

const expenseMovement = (fields: Partial<ExpenseMovementSource> = {}): ExpenseMovementSource => ({
  id: 'm1',
  entryKind: 'transaction',
  bookingDate: '2026-03-20',
  amount: '-122.00',
  currency: 'EUR',
  category: 'Software',
  counterpartyName: null,
  note: null,
  accountId: 'a1',
  inConfirmedTransfer: false,
  matchedToInvoice: false,
  ...fields,
});

const manual = (fields: Partial<ExpenseManualSource> = {}): ExpenseManualSource => ({
  id: 'x1',
  spentOn: '2026-03-22',
  amount: '61.00',
  category: 'Viaggi',
  counterparty: 'Taxi',
  description: 'Corsa',
  bankTransactionId: null,
  ...fields,
});

const cash = (fields: Partial<CashMovement> = {}): CashMovement => ({
  id: 'c1',
  accountId: 'a1',
  bookingDate: '2026-03-20',
  amount: '-100.00',
  entryKind: 'transaction',
  originalAmount: null,
  inConfirmedTransfer: false,
  classification: null,
  manualExpenseCategory: null,
  allocations: [],
  ...fields,
});

const noRates = new Map<string, PresumedVatRate>();

describe('scorporo dell’IVA presunta', () => {
  it('aliquote uguali a quelle delle offerte (VAT_RATES)', () => {
    expect([...PRESUMED_VAT_RATES]).toEqual([...PROPOSAL_VAT_RATES]);
  });

  it('lordo ÷ (1 + aliquota), half-up; IVA = differenza', () => {
    expect(presumedNet(12200n, '22')).toBe(10000n);
    expect(presumedVat(12200n, '22')).toBe(2200n);
    // 10,00 € al 22%: 8,1967… ⇒ 8,20
    expect(presumedNet(1000n, 22)).toBe(820n);
    expect(presumedVat(1000n, 22)).toBe(180n);
    // 1,00 € al 10%: 0,9090… ⇒ 0,91; al 4%: 0,9615… ⇒ 0,96
    expect(presumedNet(100n, '10')).toBe(91n);
    expect(presumedNet(100n, '4')).toBe(96n);
    // la metà esatta va verso l'alto: 1,05 € al 5% = 1,00
    expect(presumedNet(105n, '5')).toBe(100n);
    expect(presumedNet(1n, '22')).toBe(1n);
    expect(presumedNet(12345n, '0')).toBe(12345n);
    // negativo: stesso arrotondamento in valore assoluto
    expect(presumedNet(-1000n, '22')).toBe(-820n);
  });

  it('aliquota non valida ⇒ errore', () => {
    expect(() => presumedNet(100n, '2.5')).toThrow(RangeError);
    expect(() => presumedNet(100n, -1)).toThrow(RangeError);
  });
});

describe('cassa: un movimento diviso nelle sue voci', () => {
  it('abbinato in parte: la parte abbinata nell’origine, il resto in «altre entrate»', () => {
    const parts = cashParts(cash({ amount: '500.00', allocations: [{ direction: 'issued', currency: 'EUR', amount: '300.00' }] }));
    expect(parts).toEqual([
      { key: 'matched_issued', sub: null, amount: 30000n },
      { key: 'other_income', sub: null, amount: 20000n },
    ]);
  });

  it('uscita abbinata in parte: il resto è «da classificare»', () => {
    const parts = cashParts(cash({ amount: '-250.00', allocations: [{ direction: 'received', currency: 'EUR', amount: '200.00' }] }));
    expect(parts).toEqual([
      { key: 'matched_received', sub: null, amount: 20000n },
      { key: 'unclassified', sub: null, amount: 5000n },
    ]);
  });

  it('nota di credito ricevuta rimborsata: entrata che riduce i pagamenti', () => {
    expect(cashParts(cash({ amount: '50.00', allocations: [{ direction: 'received', currency: 'EUR', amount: '50.00' }] }))).toEqual([
      { key: 'matched_received', sub: null, amount: -5000n },
    ]);
  });

  it('giroconto confermato: fuori dalla cassa', () => {
    expect(cashParts(cash({ inConfirmedTransfer: true }))).toEqual([]);
  });

  it('spesa a mano col movimento, classificazione, commissione, non spesa, da classificare', () => {
    expect(cashParts(cash({ manualExpenseCategory: 'Viaggi' }))).toEqual([{ key: 'expense', sub: 'Viaggi', amount: 10000n }]);
    expect(cashParts(cash({ classification: { kind: 'expense', category: 'Banca' } }))).toEqual([{ key: 'expense', sub: 'Banca', amount: 10000n }]);
    expect(cashParts(cash({ entryKind: 'fee', amount: '-0.85', classification: { kind: 'expense', category: 'Banca' } }))).toEqual([
      { key: 'fee', sub: null, amount: 85n },
    ]);
    expect(cashParts(cash({ classification: { kind: 'not_expense', reason: 'Prelievo del socio' } }))).toEqual([
      { key: 'not_expense', sub: 'Prelievo del socio', amount: 10000n },
    ]);
    expect(cashParts(cash())).toEqual([{ key: 'unclassified', sub: null, amount: 10000n }]);
    expect(cashParts(cash({ amount: '20.00' }))).toEqual([{ key: 'other_income', sub: null, amount: 2000n }]);
  });

  it('assegnazioni in un’altra valuta: in proporzione all’importo d’origine, mai oltre il movimento', () => {
    // 90,00 € per 100,00 USD, assegnati 50,00 USD ⇒ 45,00 €
    expect(matchedEuro({ amount: '90.00', originalAmount: '100.00', allocations: [{ direction: 'issued', currency: 'USD', amount: '50.00' }] })).toEqual({
      issued: 4500n,
      received: 0n,
    });
    expect(matchedEuro({ amount: '10.00', originalAmount: null, allocations: [{ direction: 'issued', currency: 'EUR', amount: '15.00' }] }).issued).toBe(1000n);
  });

  it('le parti sommano sempre il movimento', () => {
    const movement = cash({ amount: '-333.33', allocations: [{ direction: 'received', currency: 'EUR', amount: '111.11' }] });
    const parts = cashParts(movement);
    expect(parts.reduce((sum, part) => sum + part.amount, 0n)).toBe(33333n);
  });

  it('per mese: entrate, uscite, saldo netto; giroconti contati a parte', () => {
    const result = composeCash(
      [
        cash({ id: 'in', amount: '500.00', bookingDate: '2026-01-10', allocations: [{ direction: 'issued', currency: 'EUR', amount: '300.00' }] }),
        cash({ id: 'out', amount: '-100.00', bookingDate: '2026-01-15', classification: { kind: 'expense', category: 'Banca' } }),
        cash({ id: 'gc', amount: '-1000.00', bookingDate: '2026-01-20', inConfirmedTransfer: true }),
        cash({ id: 'fee', amount: '-1.20', bookingDate: '2026-02-01', entryKind: 'fee', classification: { kind: 'expense', category: 'Banca' } }),
        cash({ id: 'old', amount: '-50.00', bookingDate: '2025-12-31' }),
      ],
      2026,
    );
    expect(result.income.months[0]).toBe('500.00');
    expect(result.outflow.months[0]).toBe('100.00');
    expect(result.net.months[0]).toBe('400.00');
    expect(result.net.months[1]).toBe('-1.20');
    expect(result.net.total).toBe('398.80');
    expect(result.transferMovements).toBe(1);
    expect(result.movements).toBe(3);
    expect(result.partiallyMatched).toEqual({ movements: 1, remainder: '200.00' });
    expect(result.lines.map((line) => line.key)).toEqual([
      'matched_issued',
      'other_income',
      'matched_received',
      'expense',
      'fee',
      'not_expense',
      'unclassified',
    ]);
    expect(result.lines.find((line) => line.key === 'other_income')?.total).toBe('200.00');
    expect(result.expenseCategories).toEqual([expect.objectContaining({ name: 'Banca', total: '100.00', movements: 1 })]);
  });
});

describe('competenza', () => {
  it('ricavi con le note di credito sottratte, stornati e non più presenti esclusi e contati', () => {
    const result = composeCompetence({
      year: 2026,
      issued: [
        issued(),
        issued({ id: 'nc', documentType: 'credit_note', netAmount: '100.00' }),
        issued({ id: 'st', reversed: true }),
        issued({ id: 'sp', missing: true }),
        issued({ id: 'usd', currency: 'USD' }),
        issued({ id: 'prev', issueDate: '2025-03-10' }),
      ],
      expenseSources: { invoices: [], movements: [], manual: [] },
      categoryRates: noRates,
    });
    expect(result.revenue.months[2]).toBe('900.00');
    expect(result.revenue.total).toBe('900.00');
    expect(result.revenue.creditNotes).toBe(1);
    expect(result.excluded).toMatchObject({ issuedReversed: 1, issuedMissing: 1 });
    expect(result.otherCurrencies).toEqual([{ direction: 'issued', currency: 'USD', documents: 1, net: '1000.00' }]);
    expect(result.margin.total).toEqual({ value: '100.0', reason: null });
    expect(result.margin.months[0]).toEqual({ value: null, reason: 'NON_POSITIVE_BASE' });
  });

  it('costi: imponibile vero delle fatture, presunto per banca e mano, 0% per le commissioni', () => {
    const rates = new Map<string, PresumedVatRate>([['Viaggi', '10']]);
    const result = composeCompetence({
      year: 2026,
      issued: [issued()],
      expenseSources: {
        invoices: [received(), received({ id: 'nc', documentType: 'credit_note', netAmount: '50.00', vatAmount: '11.00', totalAmount: '61.00' }), received({ id: 'nocat', category: null, netAmount: '10.00', vatAmount: '0.00', totalAmount: '10.00' })],
        movements: [
          expenseMovement(),
          expenseMovement({ id: 'fee', entryKind: 'fee', amount: '-3.00', category: 'Banca' }),
        ],
        manual: [manual({ amount: '110.00' })],
      },
      categoryRates: rates,
    });
    // fatture: 200 − 50 + 10 = 160; banca: 122/1,22 = 100; commissione: 3; mano: 110/1,10 = 100
    expect(result.costsFromInvoices.total).toBe('160.00');
    expect(result.costsPresumed.total).toBe('203.00');
    expect(result.presumedVat.total).toBe('32.00');
    expect(result.costs.total).toBe('363.00');
    expect(result.result.total).toBe('637.00');
    expect(result.margin.total).toEqual({ value: '63.7', reason: null });
    expect(result.presumed).toEqual({ lines: 3, ownerRate: 1, defaultRate: 1, fee: 1 });
    expect(result.costCategories.map((row) => [row.category, row.total, row.presumedLines])).toEqual([
      ['Banca', '3.00', 1],
      ['Software', '250.00', 1],
      ['Viaggi', '100.00', 1],
      [null, '10.00', 0],
    ]);
  });

  it('senza doppioni: un movimento classificato ma abbinato o in un giroconto non è un costo', () => {
    const result = composeCompetence({
      year: 2026,
      issued: [],
      expenseSources: {
        invoices: [],
        movements: [expenseMovement({ matchedToInvoice: true }), expenseMovement({ id: 'm2', inConfirmedTransfer: true })],
        manual: [],
      },
      categoryRates: noRates,
    });
    expect(result.costs.total).toBe('0.00');
    expect(result.excluded.droppedMovements).toBe(2);
  });
});

describe('competenza e cassa sugli stessi dati', () => {
  it('ogni euro della cassa una volta sola; la spesa a mano col movimento conta una volta per lato', () => {
    const year = composeManagementYear({
      year: 2026,
      issued: [issued({ netAmount: '500.00' })],
      expenseSources: {
        invoices: [received({ netAmount: '200.00', vatAmount: '44.00', totalAmount: '244.00' })],
        movements: [],
        manual: [manual({ amount: '61.00', bankTransactionId: 'pay' })],
      },
      categoryRates: noRates,
      movements: [
        // incasso di 610 su una fattura da 500: 110 restano «altre entrate»
        cash({ id: 'inc', amount: '610.00', allocations: [{ direction: 'issued', currency: 'EUR', amount: '500.00' }] }),
        // pagamento di 300 su una ricevuta da 244: 56 «da classificare»
        cash({ id: 'pag', amount: '-300.00', allocations: [{ direction: 'received', currency: 'EUR', amount: '244.00' }] }),
        cash({ id: 'pay', amount: '-61.00', manualExpenseCategory: 'Viaggi' }),
        cash({ id: 'gc-out', amount: '-1000.00', inConfirmedTransfer: true }),
        cash({ id: 'gc-in', accountId: 'a2', amount: '1000.00', inConfirmedTransfer: true }),
      ],
    });
    const line = (key: string) => year.cash.lines.find((entry) => entry.key === key)?.total;
    expect(line('matched_issued')).toBe('500.00');
    expect(line('other_income')).toBe('110.00');
    expect(line('matched_received')).toBe('244.00');
    expect(line('unclassified')).toBe('56.00');
    expect(line('expense')).toBe('61.00');
    expect(year.cash.income.total).toBe('610.00');
    expect(year.cash.outflow.total).toBe('361.00');
    expect(year.cash.net.total).toBe('249.00');
    expect(year.cash.transferMovements).toBe(2);
    expect(year.unclassifiedOutflows).toMatchObject({ total: '56.00', movements: 1 });
    // competenza: la spesa a mano una volta (61/1,22 = 50), la ricevuta col suo imponibile vero
    expect(year.competence.costs.total).toBe('250.00');
    expect(year.competence.costCategories.find((row) => row.category === 'Viaggi')?.total).toBe('50.00');
  });
});

describe('copertura degli estratti', () => {
  const today = '2026-11-27';
  it('mese coperto, in parte, scoperto, futuro; il mese in corso fino a oggi', () => {
    const periods = [
      { from: '2026-01-01', to: '2026-01-31' },
      { from: '2026-02-10', to: '2026-02-28' },
      { from: '2026-11-01', to: '2026-11-27' },
    ];
    expect(monthCoverage(periods, 2026, 1, today)).toBe('covered');
    expect(monthCoverage(periods, 2026, 2, today)).toBe('partial');
    expect(monthCoverage(periods, 2026, 3, today)).toBe('none');
    expect(monthCoverage(periods, 2026, 11, today)).toBe('covered');
    expect(monthCoverage(periods, 2026, 12, today)).toBe('future');
  });

  it('insieme dei conti: coperto solo se tutti lo sono', () => {
    expect(overallCoverage(['covered', 'covered'])).toBe('covered');
    expect(overallCoverage(['covered', 'none'])).toBe('partial');
    expect(overallCoverage(['none', 'none'])).toBe('none');
    expect(overallCoverage(['future'])).toBe('future');
    expect(overallCoverage([])).toBe('none');
  });
});

describe('saldi a fine mese', () => {
  const statements = [{ importId: 'i1', periodFrom: '2026-01-01', periodTo: '2026-02-15', closingBalance: '1000.00', uploadedAt: '2026-02-16T10:00:00Z' }];
  const daily = [
    { date: '2026-01-20', amount: '-50.00' },
    { date: '2026-02-05', amount: '200.00' },
    { date: '2026-02-10', amount: '-30.00' },
  ];
  it('saldo finale meno i movimenti successivi fino alla fine del periodo', () => {
    expect(balanceAt('2026-01-31', statements, daily)).toEqual({ balance: '830.00', reason: null, importId: 'i1' });
    expect(balanceAt('2026-02-15', statements, daily)).toEqual({ balance: '1000.00', reason: null, importId: 'i1' });
    // il giorno prima dell'inizio: il saldo iniziale
    expect(balanceAt('2025-12-31', statements, daily).balance).toBe('880.00');
  });

  it('senza un caricamento con i saldi che copra la data ⇒ null col motivo', () => {
    expect(balanceAt('2026-02-28', statements, daily)).toEqual({ balance: null, reason: 'NO_COVERING_STATEMENT', importId: null });
    expect(balanceAt('2026-01-31', [{ ...statements[0]!, closingBalance: null }], daily).reason).toBe('NO_COVERING_STATEMENT');
  });

  it('tra più caricamenti vale quello che finisce prima', () => {
    const two = [...statements, { importId: 'i2', periodFrom: '2026-01-01', periodTo: '2026-01-31', closingBalance: '830.00', uploadedAt: '2026-02-01T10:00:00Z' }];
    expect(balanceAt('2026-01-31', two, daily).importId).toBe('i2');
  });

  it('totale solo se tutti i conti hanno il saldo; mese non finito ⇒ null', () => {
    const result = monthEndBalances(
      [
        { accountId: 'a1', statements, daily },
        { accountId: 'a2', statements: [{ importId: 'j1', periodFrom: '2026-01-01', periodTo: '2026-01-31', closingBalance: '100.00', uploadedAt: '2026-02-01T00:00:00Z' }], daily: [] },
      ],
      2026,
      '2026-11-27',
    );
    expect(result.total[0]).toEqual({ balance: '930.00', reason: null, missingAccountIds: [] });
    expect(result.total[1]).toEqual({ balance: null, reason: 'NO_COVERING_STATEMENT', missingAccountIds: ['a1', 'a2'] });
    expect(result.total[10]?.reason).toBe('MONTH_NOT_ENDED');
    expect(result.accounts[0]?.months[10]).toEqual({ balance: null, reason: 'MONTH_NOT_ENDED', importId: null });
  });
});

describe('crediti e debiti aperti', () => {
  it('residuo con la parte scaduta (il giorno della scadenza non è scaduto), note di credito sottratte', () => {
    const result = composeOpenPositions(
      [
        { invoiceId: 'f1', direction: 'issued', documentType: 'invoice', currency: 'EUR', dueDate: '2026-11-26', amount: '100.00', missing: false },
        { invoiceId: 'f1', direction: 'issued', documentType: 'invoice', currency: 'EUR', dueDate: '2026-11-27', amount: '50.00', missing: false },
        { invoiceId: 'nc', direction: 'issued', documentType: 'credit_note', currency: 'EUR', dueDate: '2026-12-31', amount: '20.00', missing: false },
        { invoiceId: 'f2', direction: 'issued', documentType: 'invoice', currency: 'EUR', dueDate: null, amount: '30.00', missing: false },
        { invoiceId: 'f3', direction: 'issued', documentType: 'invoice', currency: 'USD', dueDate: '2026-01-01', amount: '10.00', missing: false },
        { invoiceId: 'f4', direction: 'issued', documentType: 'invoice', currency: 'EUR', dueDate: '2026-01-01', amount: '10.00', missing: true },
        { invoiceId: 'r1', direction: 'received', documentType: 'invoice', currency: 'EUR', dueDate: '2026-10-01', amount: '70.00', missing: false },
      ],
      '2026-11-27',
    );
    expect(result.receivables).toEqual({
      open: '160.00',
      overdue: '100.00',
      documents: 3,
      overdueDocuments: 1,
      installments: 3,
      withoutInstallments: { documents: 1, amount: '30.00' },
      otherCurrencies: [{ currency: 'USD', documents: 1, amount: '10.00' }],
      missingDocuments: 1,
    });
    expect(result.payables).toMatchObject({ open: '70.00', overdue: '70.00', documents: 1 });
  });
});

describe('confronto con l’anno prima', () => {
  it('differenza e variazione; null sulla base zero o negativa', () => {
    const rows = compareYears(
      { revenue: '1200.00', costs: '500.00', result: '700.00', cash_income: '0.00', cash_outflow: '10.00', cash_net: '-10.00' },
      { revenue: '1000.00', costs: '0.00', result: '-100.00', cash_income: '0.00', cash_outflow: '20.00', cash_net: '-20.00' },
    );
    expect(rows.find((row) => row.key === 'revenue')).toEqual({ key: 'revenue', current: '1200.00', previous: '1000.00', difference: '200.00', change: { value: '20.0', reason: null } });
    expect(rows.find((row) => row.key === 'costs')?.change).toEqual({ value: null, reason: 'NON_POSITIVE_BASE' });
    expect(rows.find((row) => row.key === 'result')?.change.reason).toBe('NON_POSITIVE_BASE');
    expect(rows.find((row) => row.key === 'cash_outflow')?.change.value).toBe('-50.0');
  });
});
