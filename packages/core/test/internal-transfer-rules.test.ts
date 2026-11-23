import { describe, expect, it } from 'vitest';
import { checkTransferPair, daysApart, INTERNAL_TRANSFER_MAX_DAYS, proposeTransfers, scoreTransferPair, type TransferMovement } from '../src/index.js';

// Giroconti tra conti (puntata 56): movimenti inventati.

const move = (overrides: Partial<TransferMovement>): TransferMovement => ({
  id: 'm',
  accountId: 'paypal-1',
  accountKind: 'paypal',
  bookingDate: '2026-11-10',
  amount: '-150.00',
  currency: 'EUR',
  entryKind: 'transaction',
  counterpartyName: null,
  remittance: null,
  providerType: null,
  ...overrides,
});

const out = move({ id: 'out', providerType: 'Trasferimento generico' });
const inc = move({ id: 'in', accountId: 'bank-1', accountKind: 'bank', bookingDate: '2026-11-12', amount: '150.00', remittance: 'BONIFICO DA PAYPAL EUROPE' });

describe('giroconti', () => {
  it('coppia ammessa e motivi di rifiuto', () => {
    expect(INTERNAL_TRANSFER_MAX_DAYS).toBe(5);
    expect(checkTransferPair(out, inc)).toEqual([]);
    expect(checkTransferPair(out, { ...inc, accountId: 'paypal-1' })).toContain('SAME_ACCOUNT');
    expect(checkTransferPair({ ...out, amount: '150.00' }, inc)).toEqual(expect.arrayContaining(['NOT_OUTGOING', 'AMOUNT_MISMATCH']));
    expect(checkTransferPair(out, { ...inc, amount: '-150.00' })).toContain('NOT_INCOMING');
    expect(checkTransferPair(out, { ...inc, amount: '149.99' })).toEqual(['AMOUNT_MISMATCH']);
    expect(checkTransferPair(out, { ...inc, currency: 'USD' })).toEqual(['CURRENCY_MISMATCH']);
    expect(checkTransferPair({ ...out, entryKind: 'fee' }, inc)).toEqual(['FEE_NOT_ALLOWED']);
    expect(checkTransferPair(out, { ...inc, bookingDate: '2026-11-16' })).toEqual(['TOO_FAR_APART']);
    expect(checkTransferPair(out, { ...inc, bookingDate: '2026-11-15' })).toEqual([]);
    expect(daysApart('2026-03-28', '2026-03-30')).toBe(2);
  });

  it('punteggio: giorni, PayPal nel testo della banca, tipo di trasferimento', () => {
    expect(scoreTransferPair(out, inc)).toEqual({ score: 100 - 20 + 30 + 20, reasons: ['PAYPAL_IN_BANK_TEXT', 'PAYPAL_TRANSFER_TYPE'] });
    expect(scoreTransferPair({ ...out, providerType: null }, { ...inc, bookingDate: '2026-11-10', remittance: null })).toEqual({ score: 100, reasons: ['SAME_DAY'] });
  });

  it('proposte ordinate, ambigue segnate, non ammesse escluse', () => {
    const inc2 = { ...inc, id: 'in2', bookingDate: '2026-11-14', remittance: null };
    const far = { ...inc, id: 'far', bookingDate: '2026-12-01' };
    const proposals = proposeTransfers([
      { outgoing: out, incoming: inc2 },
      { outgoing: out, incoming: inc },
      { outgoing: out, incoming: far },
    ]);
    expect(proposals.map((p) => p.incoming.id)).toEqual(['in', 'in2']);
    expect(proposals.every((p) => p.ambiguous)).toBe(true);
    expect(proposals[0]).toMatchObject({ amount: '150.00', currency: 'EUR', daysApart: 2 });
    expect(proposeTransfers([{ outgoing: out, incoming: inc }])[0]?.ambiguous).toBe(false);
  });
});
