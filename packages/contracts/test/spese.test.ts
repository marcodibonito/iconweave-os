import { describe, expect, it } from 'vitest';
import {
  EXPENSE_BATCH_MAX,
  expenseClassificationBatchSchema,
  expenseClassificationCancelSchema,
  expenseClassificationCreateSchema,
  expenseListQuerySchema,
  expenseSummaryQuerySchema,
  expenseUnclassifiedQuerySchema,
  IMPORT_WARNING_CODES,
  manualExpenseCancelSchema,
  manualExpenseCreateSchema,
} from '../src/index.js';

// Spese (puntata 59): forma delle richieste. Dati inventati.

const id = '00000000-0000-4000-8000-000000000000';
const id2 = '00000000-0000-4000-8000-000000000001';

describe('classificazione', () => {
  it('spesa con la categoria e la nota facoltativa; non spesa con il motivo; versione attesa obbligatoria', () => {
    expect(expenseClassificationCreateSchema.parse({ outcome: 'expense', categoryId: id, expectedVersion: 0 })).toEqual({
      outcome: 'expense',
      categoryId: id,
      note: null,
      expectedVersion: 0,
    });
    expect(expenseClassificationCreateSchema.parse({ outcome: 'expense', categoryId: id, note: '  ', expectedVersion: 2 })).toMatchObject({ note: null });
    expect(expenseClassificationCreateSchema.parse({ outcome: 'not_expense', reason: ' Prelievo ', expectedVersion: 1 })).toEqual({
      outcome: 'not_expense',
      reason: 'Prelievo',
      expectedVersion: 1,
    });
    expect(expenseClassificationCreateSchema.safeParse({ outcome: 'not_expense', reason: ' ', expectedVersion: 0 }).success).toBe(false);
    expect(expenseClassificationCreateSchema.safeParse({ outcome: 'expense', expectedVersion: 0 }).success).toBe(false);
    expect(expenseClassificationCreateSchema.safeParse({ outcome: 'expense', categoryId: id }).success).toBe(false);
    expect(expenseClassificationCreateSchema.safeParse({ outcome: 'expense', categoryId: id, reason: 'x', expectedVersion: 0 }).success).toBe(false);
    expect(expenseClassificationCreateSchema.safeParse({ outcome: 'maybe', expectedVersion: 0 }).success).toBe(false);
    expect(expenseClassificationCancelSchema.safeParse({ reason: '', expectedVersion: 1 }).success).toBe(false);
    expect(expenseClassificationCancelSchema.parse({ reason: 'Errore', expectedVersion: 1 })).toEqual({ reason: 'Errore', expectedVersion: 1 });
  });

  it('in blocco: da 1 a 50 movimenti, senza ripetizioni', () => {
    expect(expenseClassificationBatchSchema.parse({ outcome: 'expense', categoryId: id, transactionIds: [id, id2] }).transactionIds).toHaveLength(2);
    expect(expenseClassificationBatchSchema.safeParse({ outcome: 'expense', categoryId: id, transactionIds: [] }).success).toBe(false);
    expect(expenseClassificationBatchSchema.safeParse({ outcome: 'expense', categoryId: id, transactionIds: [id, id] }).success).toBe(false);
    const many = Array.from({ length: EXPENSE_BATCH_MAX + 1 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
    expect(expenseClassificationBatchSchema.safeParse({ outcome: 'not_expense', reason: 'x', transactionIds: many }).success).toBe(false);
    expect(expenseClassificationBatchSchema.safeParse({ outcome: 'not_expense', reason: 'x', transactionIds: many.slice(1) }).success).toBe(true);
  });
});

describe('spesa a mano', () => {
  const base = { spentOn: '2026-11-02', amount: '12.50', counterparty: 'Bar', categoryId: id, description: 'Caffè', receiptNumber: '45' };

  it('importo maggiore di zero, riferimento della ricevuta obbligatorio, pagamento facoltativo', () => {
    expect(manualExpenseCreateSchema.parse(base)).toMatchObject({ receiptDate: null, receiptIssuer: null, bankTransactionId: null });
    expect(manualExpenseCreateSchema.safeParse({ ...base, amount: '0.00' }).success).toBe(false);
    expect(manualExpenseCreateSchema.safeParse({ ...base, amount: '-1' }).success).toBe(false);
    const noReceipt = manualExpenseCreateSchema.safeParse({ ...base, receiptNumber: '' });
    expect(noReceipt.success).toBe(false);
    expect(noReceipt.error?.issues[0]?.path).toEqual(['receiptNumber']);
    expect(manualExpenseCreateSchema.parse({ ...base, receiptNumber: null, receiptIssuer: 'Bar Roma' }).receiptIssuer).toBe('Bar Roma');
    expect(manualExpenseCreateSchema.parse({ ...base, bankTransactionId: id2 }).bankTransactionId).toBe(id2);
    expect(manualExpenseCreateSchema.safeParse({ ...base, counterparty: ' ' }).success).toBe(false);
    expect(manualExpenseCreateSchema.safeParse({ ...base, extra: 1 }).success).toBe(false);
    expect(manualExpenseCancelSchema.safeParse({ reason: ' ' }).success).toBe(false);
  });
});

describe('elenchi', () => {
  it('il mese chiede l’anno; categoria e «da classificare» non insieme', () => {
    expect(expenseListQuerySchema.parse({ year: '2026', month: '3' })).toMatchObject({ year: 2026, month: 3, limit: 50, offset: 0 });
    expect(expenseListQuerySchema.safeParse({ month: '3' }).success).toBe(false);
    expect(expenseListQuerySchema.safeParse({ year: '1999' }).success).toBe(false);
    expect(expenseListQuerySchema.safeParse({ year: '2026', month: '13' }).success).toBe(false);
    expect(expenseListQuerySchema.safeParse({ category: 'Software', uncategorized: 'true' }).success).toBe(false);
    expect(expenseListQuerySchema.parse({ origin: 'fee' }).origin).toBe('fee');
    expect(expenseListQuerySchema.safeParse({ origin: 'altro' }).success).toBe(false);
    expect(expenseSummaryQuerySchema.safeParse({}).success).toBe(false);
    expect(expenseSummaryQuerySchema.parse({ year: '2026', category: 'Software' })).toMatchObject({ year: 2026, category: 'Software' });
    expect(expenseUnclassifiedQuerySchema.parse({ amount: '12.50', entryKind: 'transaction' })).toMatchObject({ amount: '12.50' });
  });

  it('l’importazione ha l’avviso delle categorie non lette', () => {
    expect(IMPORT_WARNING_CODES).toContain('EXPENSE_CATEGORIES_NOT_READ');
  });
});
