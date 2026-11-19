import { describe, expect, it } from 'vitest';
import {
  computeProposalAmounts,
  lineAmountCents,
  parseProposalAmountCents,
  parseQuantityHundredths,
  ProposalRuleError,
  sameAmount,
} from '../src/proposal-rules.js';
import { formatCents } from '../src/commission-rules.js';

// Contenuto delle offerte (migrazione 0029): importi in centesimi esatti, arrotondamento half-up al centesimo.

describe('importi e quantità', () => {
  it('legge importi e quantità come interi esatti', () => {
    expect(parseProposalAmountCents('1250')).toBe(125000n);
    expect(parseProposalAmountCents('1250.5')).toBe(125050n);
    expect(parseProposalAmountCents('0.07')).toBe(7n);
    expect(parseQuantityHundredths('1.5')).toBe(150n);
    expect(parseQuantityHundredths('3')).toBe(300n);
  });

  it('rifiuta formati non validi, negativi e quantità zero', () => {
    for (const bad of ['', '-1', '1,50', '1.234', 'abc', '1e3', '1234567890123']) {
      expect(() => parseProposalAmountCents(bad)).toThrow(ProposalRuleError);
    }
    expect(() => parseQuantityHundredths('0')).toThrow(/maggiore di zero/);
    expect(() => parseQuantityHundredths('0.00')).toThrow(ProposalRuleError);
    expect(() => parseQuantityHundredths('123456789')).toThrow(ProposalRuleError);
  });

  it('scrive i centesimi con due cifre', () => {
    expect(formatCents(0n)).toBe('0.00');
    expect(formatCents(5n)).toBe('0.05');
    expect(formatCents(123456n)).toBe('1234.56');
  });

  it('confronta importi scritti in modo diverso', () => {
    expect(sameAmount('10', '10.00')).toBe(true);
    expect(sameAmount('10.1', '10.10')).toBe(true);
    expect(sameAmount('10.01', '10.1')).toBe(false);
    expect(sameAmount('x', '1')).toBe(false);
  });
});

describe('importo di riga', () => {
  it('quantità × importo unitario, half-up al centesimo', () => {
    // 1.5 × 33.33 = 49.995 ⇒ 50.00
    expect(lineAmountCents(150n, 3333n)).toBe(5000n);
    // 0.33 × 0.10 = 0.033 ⇒ 0.03
    expect(lineAmountCents(33n, 10n)).toBe(3n);
    // 0.5 × 0.01 = 0.005 ⇒ 0.01
    expect(lineAmountCents(50n, 1n)).toBe(1n);
    // 2 × 0 = 0
    expect(lineAmountCents(200n, 0n)).toBe(0n);
  });

  it('righe e totale come testo decimale', () => {
    expect(
      computeProposalAmounts([
        { quantity: '1.5', unitAmount: '33.33' },
        { quantity: '10', unitAmount: '80' },
        { quantity: '1', unitAmount: '0.5' },
      ]),
    ).toEqual({ lines: ['50.00', '800.00', '0.50'], total: '850.50' });
    expect(computeProposalAmounts([])).toEqual({ lines: [], total: '0.00' });
  });

  it('indica la riga sbagliata e rifiuta importi oltre numeric(14,2)', () => {
    expect(() => computeProposalAmounts([{ quantity: '1', unitAmount: '1' }, { quantity: '0', unitAmount: '1' }])).toThrow(/Riga 2/);
    expect(() => computeProposalAmounts([{ quantity: '99999999', unitAmount: '999999999999' }])).toThrow(
      expect.objectContaining({ code: 'AMOUNT_TOO_LARGE' }),
    );
    expect(() =>
      computeProposalAmounts([
        { quantity: '1', unitAmount: '999999999999.99' },
        { quantity: '1', unitAmount: '1' },
      ]),
    ).toThrow(expect.objectContaining({ code: 'AMOUNT_TOO_LARGE' }));
  });
});
