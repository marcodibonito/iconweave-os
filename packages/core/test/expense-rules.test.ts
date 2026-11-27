import { describe, expect, it } from 'vitest';
import {
  classificationBlockers,
  composeExpenses,
  duplicateExpenseKeys,
  expenseCents,
  expenseDateAllowed,
  type ExpenseInvoiceSource,
  type ExpenseManualSource,
  type ExpenseMovementSource,
  expenseTotals,
  formatExpenseCents,
  manualExpensePaymentBlockers,
  summarizeExpensesByMonth,
} from '../src/index.js';

// Elenco unico delle spese (puntata 59): tre origini, nessun doppione, note di credito sottratte, stornati e non più
// presenti esclusi, totali in centesimi esatti solo in euro. Dati inventati.

const invoice = (fields: Partial<ExpenseInvoiceSource> = {}): ExpenseInvoiceSource => ({
  id: 'i1',
  documentType: 'invoice',
  number: '12',
  issueDate: '2026-10-05',
  currency: 'EUR',
  netAmount: '100.00',
  vatAmount: '22.00',
  totalAmount: '122.00',
  category: 'Software',
  supplierId: 's1',
  counterpartyName: 'Fornitore Uno',
  reversed: false,
  missing: false,
  ...fields,
});

const movement = (fields: Partial<ExpenseMovementSource> = {}): ExpenseMovementSource => ({
  id: 'm1',
  entryKind: 'transaction',
  bookingDate: '2026-10-07',
  amount: '-15.50',
  currency: 'EUR',
  category: 'Banca',
  counterpartyName: 'Banca',
  note: null,
  accountId: 'a1',
  inConfirmedTransfer: false,
  matchedToInvoice: false,
  ...fields,
});

const manual = (fields: Partial<ExpenseManualSource> = {}): ExpenseManualSource => ({
  id: 'x1',
  spentOn: '2026-11-02',
  amount: '9.90',
  category: 'Varie',
  counterparty: 'Cartoleria',
  description: 'Penne',
  bankTransactionId: null,
  ...fields,
});

describe('centesimi', () => {
  it('leggono e scrivono gli importi esatti, col segno', () => {
    expect(expenseCents('-12.5')).toBe(-1250n);
    expect(expenseCents('0.01')).toBe(1n);
    expect(expenseCents('-0.00')).toBe(0n);
    expect(formatExpenseCents(-1250n)).toBe('-12.50');
    expect(formatExpenseCents(7n)).toBe('0.07');
    expect(() => expenseCents('1,00')).toThrow(/non valido/);
    expect(() => expenseCents('1.001')).toThrow(/non valido/);
  });
});

describe('classificazione', () => {
  const base = { amount: '-10.00', entryKind: 'transaction' as const, currency: 'EUR', inConfirmedTransfer: false, matchedToInvoice: false, paysManualExpense: false };

  it('si classifica un’uscita o una commissione, fuori da giroconti, abbinamenti e spese a mano', () => {
    expect(classificationBlockers(base)).toEqual([]);
    expect(classificationBlockers({ ...base, entryKind: 'fee' })).toEqual([]);
    expect(classificationBlockers({ ...base, amount: '10.00' })).toEqual(['MOVEMENT_NOT_OUTGOING']);
    expect(classificationBlockers({ ...base, amount: '0.00' })).toEqual(['MOVEMENT_NOT_OUTGOING']);
    expect(classificationBlockers({ ...base, inConfirmedTransfer: true, matchedToInvoice: true, paysManualExpense: true })).toEqual([
      'MOVEMENT_IN_TRANSFER',
      'MOVEMENT_MATCHED',
      'MOVEMENT_PAYS_MANUAL_EXPENSE',
    ]);
  });

  it('il pagamento di una spesa a mano: uscita lorda in euro dello stesso importo, non classificata', () => {
    expect(manualExpensePaymentBlockers({ ...base, classified: false }, '10.00')).toEqual([]);
    expect(manualExpensePaymentBlockers({ ...base, classified: false }, '10.01')).toEqual(['AMOUNT_MISMATCH']);
    expect(manualExpensePaymentBlockers({ ...base, entryKind: 'fee', classified: true }, '10')).toEqual(['MOVEMENT_IS_FEE', 'MOVEMENT_CLASSIFIED']);
    expect(manualExpensePaymentBlockers({ ...base, currency: 'USD', classified: false }, '10')).toEqual(['CURRENCY_NOT_EUR']);
    expect(manualExpensePaymentBlockers({ ...base, amount: '10.00', classified: false }, '10')).toEqual(['MOVEMENT_NOT_OUTGOING', 'AMOUNT_MISMATCH']);
  });

  it('il giorno di una spesa a mano non è nel futuro a Roma', () => {
    // 23:30 UTC del 31/10 = 00:30 del 1/11 a Roma (ora solare)
    const now = new Date('2026-10-31T23:30:00Z');
    expect(expenseDateAllowed('2026-11-01', now)).toBe(true);
    expect(expenseDateAllowed('2026-11-02', now)).toBe(false);
    expect(expenseDateAllowed('1/11/2026', now)).toBe(false);
  });
});

describe('elenco unico', () => {
  it('unisce fatture, uscite, commissioni e spese a mano; note di credito sottratte', () => {
    const { lines, exclusions } = composeExpenses({
      invoices: [invoice(), invoice({ id: 'i2', documentType: 'credit_note', netAmount: '10.00', vatAmount: '2.20', totalAmount: '12.20', category: null })],
      movements: [movement(), movement({ id: 'm2', entryKind: 'fee', amount: '-0.35', bookingDate: '2026-10-08', category: 'Commissioni' })],
      manual: [manual()],
    });
    expect(exclusions).toEqual({ reversedDocuments: 0, missingDocuments: 0, droppedMovements: 0 });
    expect(lines.map((l) => [l.key, l.totalAmount, l.category])).toEqual([
      ['manual:x1', '9.90', 'Varie'],
      ['fee:m2', '0.35', 'Commissioni'],
      ['bank:m1', '15.50', 'Banca'],
      ['invoice:i1', '122.00', 'Software'],
      ['invoice:i2', '-12.20', null],
    ]);
    const credit = lines.find((l) => l.key === 'invoice:i2');
    expect(credit).toMatchObject({ netAmount: '-10.00', vatAmount: '-2.20' });
    expect(lines.find((l) => l.key === 'bank:m1')).toMatchObject({ netAmount: null, vatAmount: null });
    const totals = expenseTotals(lines);
    // 122.00 − 12.20 + 15.50 + 0.35 + 9.90
    expect(totals).toMatchObject({ count: 5, total: '135.55', netAmount: '90.00', vatAmount: '19.80', otherCurrencies: [] });
    expect(totals.byCategory).toEqual([
      { category: 'Banca', count: 1, total: '15.50' },
      { category: 'Commissioni', count: 1, total: '0.35' },
      { category: 'Software', count: 1, total: '122.00' },
      { category: 'Varie', count: 1, total: '9.90' },
      { category: null, count: 1, total: '-12.20' },
    ]);
    expect(totals.byOrigin.map((o) => o.origin)).toEqual(['invoice', 'bank', 'fee', 'manual']);
    expect(duplicateExpenseKeys(lines)).toEqual([]);
  });

  it('stornati e non più presenti fuori, contati a parte', () => {
    const { lines, exclusions } = composeExpenses({
      invoices: [invoice({ reversed: true }), invoice({ id: 'i2', missing: true }), invoice({ id: 'i3', reversed: true, missing: true })],
      movements: [],
      manual: [],
    });
    expect(lines).toEqual([]);
    expect(exclusions).toMatchObject({ reversedDocuments: 2, missingDocuments: 1 });
  });

  it('lo stesso euro non compare due volte: movimento abbinato, in un giroconto o pagamento di una spesa a mano', () => {
    const { lines, exclusions } = composeExpenses({
      invoices: [invoice()],
      movements: [
        movement({ id: 'm-abbinato', matchedToInvoice: true }),
        movement({ id: 'm-giroconto', inConfirmedTransfer: true }),
        movement({ id: 'm-pagamento', amount: '-9.90' }),
        movement({ id: 'm-entrata', amount: '5.00' }),
        movement({ id: 'm1' }),
        movement({ id: 'm1' }),
      ],
      manual: [manual({ bankTransactionId: 'm-pagamento' })],
    });
    expect(exclusions.droppedMovements).toBe(4);
    expect(lines.map((l) => l.key).sort()).toEqual(['bank:m1', 'invoice:i1', 'manual:x1']);
    expect(duplicateExpenseKeys(lines)).toEqual([]);
    expect(expenseTotals(lines).total).toBe('147.40');
  });

  it('la prova dei doppioni trova un movimento contato due volte', () => {
    const lines = [
      ...composeExpenses({ invoices: [], movements: [movement({ id: 'm9' })], manual: [] }).lines,
      ...composeExpenses({ invoices: [], movements: [], manual: [manual({ bankTransactionId: 'm9' })] }).lines,
    ];
    expect(duplicateExpenseKeys(lines)).toEqual(['movement:m9']);
  });

  it('le altre valute si contano a parte, mai sommate all’euro', () => {
    const { lines } = composeExpenses({
      invoices: [invoice(), invoice({ id: 'u1', currency: 'USD', totalAmount: '50.00', netAmount: '50.00', vatAmount: '0.00' })],
      movements: [],
      manual: [],
    });
    const totals = expenseTotals(lines);
    expect(totals.total).toBe('122.00');
    expect(totals.count).toBe(1);
    expect(totals.otherCurrencies).toEqual([{ currency: 'USD', count: 1, total: '50.00' }]);
  });

  it('il riepilogo ha sempre dodici mesi, per categoria, solo l’anno chiesto', () => {
    const { lines } = composeExpenses({
      invoices: [invoice(), invoice({ id: 'i0', issueDate: '2025-12-31' })],
      movements: [movement({ bookingDate: '2026-01-15' })],
      manual: [manual()],
    });
    const summary = summarizeExpensesByMonth(lines, 2026);
    expect(summary.months).toHaveLength(12);
    expect(summary.months[0]).toMatchObject({ month: 1, count: 1, total: '15.50' });
    expect(summary.months[9]).toMatchObject({ month: 10, count: 1, total: '122.00', byCategory: [{ category: 'Software', count: 1, total: '122.00' }] });
    expect(summary.months[10]).toMatchObject({ month: 11, total: '9.90' });
    expect(summary.months[11]).toMatchObject({ count: 0, total: '0.00', byCategory: [] });
    expect(summary.year.total).toBe('147.40');
  });
});
