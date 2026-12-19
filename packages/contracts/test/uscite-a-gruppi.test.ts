import { describe, expect, it } from 'vitest';
import { EXPENSE_SIGNAL_FILTERS, expenseGroupQuerySchema, INTERNAL_TRANSFER_BATCH_MAX, internalTransferBatchSchema } from '../src/index.js';

// Uscite a gruppi e giroconti in blocco (puntata 99): forma delle richieste. Identificativi inventati.

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const pair = (n: number) => ({ outgoingTransactionId: id(n), incomingTransactionId: id(n + 1000) });

describe('gruppi di uscite', () => {
  it('filtri facoltativi, solo valori noti, nessun parametro in più', () => {
    expect(expenseGroupQuerySchema.parse({})).toMatchObject({ offset: 0 });
    for (const signal of EXPENSE_SIGNAL_FILTERS) expect(expenseGroupQuerySchema.parse({ signal }).signal).toBe(signal);
    expect(expenseGroupQuerySchema.parse({ accountId: id(1), entryKind: 'fee' })).toMatchObject({ accountId: id(1), entryKind: 'fee' });
    for (const wrong of [{ signal: 'altro' }, { entryKind: 'x' }, { accountId: '' }, { q: 'x' }]) expect(expenseGroupQuerySchema.safeParse(wrong).success, JSON.stringify(wrong)).toBe(false);
  });
});

describe('giroconti in blocco', () => {
  it('da 1 a 50 coppie diverse', () => {
    expect(internalTransferBatchSchema.parse({ pairs: [pair(1)] })).toEqual({ pairs: [pair(1)] });
    const many = (n: number) => ({ pairs: Array.from({ length: n }, (_, i) => pair(i)) });
    expect(internalTransferBatchSchema.safeParse(many(INTERNAL_TRANSFER_BATCH_MAX)).success).toBe(true);
    for (const wrong of [many(INTERNAL_TRANSFER_BATCH_MAX + 1), { pairs: [] }, { pairs: [pair(1), pair(1)] }, { pairs: [{ ...pair(1), reason: 'x' }] }, {}]) {
      const result = internalTransferBatchSchema.safeParse(wrong);
      expect(result.success).toBe(false);
    }
  });
});
