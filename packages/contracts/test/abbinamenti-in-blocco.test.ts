import { describe, expect, it } from 'vitest';
import {
  PAYMENT_MATCH_BATCH_MAX,
  paymentMatchBatchSchema,
  paymentMatchDiscardBatchSchema,
  paymentMatchProposalQuerySchema,
} from '../src/index.js';

// Conferme e scarti in blocco della riconciliazione (puntata 57, Prompt 2): forma delle richieste.

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const proposal = (n: number) => ({ allocations: [{ bankTransactionId: id(n), invoicePaymentId: id(1000 + n), amount: '10.00' }] });
const pathOf = (result: { success: boolean; error?: { issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey> }> } }) =>
  result.error?.issues[0]?.path.join('.');

describe('conferma in blocco', () => {
  it('da 1 a 50 proposte, ciascuna con da 1 a 5 rate', () => {
    expect(PAYMENT_MATCH_BATCH_MAX).toBe(50);
    expect(paymentMatchBatchSchema.safeParse({ proposals: [proposal(1)] }).success).toBe(true);
    expect(paymentMatchBatchSchema.safeParse({ proposals: Array.from({ length: 50 }, (_, i) => proposal(i)) }).success).toBe(true);
    expect(pathOf(paymentMatchBatchSchema.safeParse({ proposals: [] }))).toBe('proposals');
    expect(pathOf(paymentMatchBatchSchema.safeParse({ proposals: Array.from({ length: 51 }, (_, i) => proposal(i)) }))).toBe('proposals');
    expect(pathOf(paymentMatchBatchSchema.safeParse({ proposals: [{ allocations: [] }] }))).toBe('proposals.0.allocations');
    const six = { allocations: Array.from({ length: 6 }, (_, i) => ({ bankTransactionId: id(1), invoicePaymentId: id(i + 10), amount: '1.00' })) };
    expect(pathOf(paymentMatchBatchSchema.safeParse({ proposals: [six] }))).toBe('proposals.0.allocations');
  });

  it('importo positivo, nient\'altro nel corpo', () => {
    const zero = { allocations: [{ bankTransactionId: id(1), invoicePaymentId: id(2), amount: '0.00' }] };
    expect(pathOf(paymentMatchBatchSchema.safeParse({ proposals: [proposal(1), zero] }))).toBe('proposals.1.allocations.0.amount');
    expect(paymentMatchBatchSchema.safeParse({ proposals: [proposal(1)], note: 'x' }).success).toBe(false);
  });
});

describe('scarto in blocco', () => {
  it('un solo motivo obbligatorio, da 1 a 50 proposte, rate non ripetute', () => {
    const one = { bankTransactionId: id(1), invoicePaymentIds: [id(2)] };
    expect(paymentMatchDiscardBatchSchema.parse({ proposals: [one], reason: '  Non è questo  ' }).reason).toBe('Non è questo');
    expect(pathOf(paymentMatchDiscardBatchSchema.safeParse({ proposals: [one], reason: ' ' }))).toBe('reason');
    expect(pathOf(paymentMatchDiscardBatchSchema.safeParse({ proposals: [], reason: 'x' }))).toBe('proposals');
    const many = Array.from({ length: 51 }, (_, i) => ({ bankTransactionId: id(i), invoicePaymentIds: [id(500 + i)] }));
    expect(pathOf(paymentMatchDiscardBatchSchema.safeParse({ proposals: many, reason: 'x' }))).toBe('proposals');
    const repeated = { bankTransactionId: id(1), invoicePaymentIds: [id(2), id(2)] };
    expect(pathOf(paymentMatchDiscardBatchSchema.safeParse({ proposals: [repeated], reason: 'x' }))).toBe('proposals.0.invoicePaymentIds');
    expect(paymentMatchDiscardBatchSchema.safeParse({ proposals: [{ ...one, reason: 'x' }], reason: 'x' }).success).toBe(false);
  });
});

describe('filtro per grado delle proposte', () => {
  it('sure, likely, to_choose; altro ⇒ errore sul campo', () => {
    expect(paymentMatchProposalQuerySchema.parse({ confidence: 'sure' }).confidence).toBe('sure');
    expect(pathOf(paymentMatchProposalQuerySchema.safeParse({ confidence: 'certa' }))).toBe('confidence');
  });
});
