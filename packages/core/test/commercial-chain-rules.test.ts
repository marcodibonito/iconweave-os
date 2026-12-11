import { describe, expect, it } from 'vitest';
import { chainRemaining, chainStepFits, parseChainCap } from '../src/index.js';

// Tetto della catena commerciale (puntata 82): decimillesimi esatti, il passo parte solo se ci sta tutto.

describe('tetto della catena commerciale', () => {
  it('legge il tetto scritto dal proprietario', () => {
    expect(parseChainCap('5')).toBe(50_000n);
    expect(parseChainCap(' 0.01 ')).toBe(100n);
    expect(parseChainCap('10000.00')).toBe(100_000_000n);
    for (const bad of ['0', '0.00', '10000.01', '1.234', '-1', 'cinque', '']) expect(parseChainCap(bad)).toBeNull();
  });

  it('il passo sta nel residuo solo se impegnato più costo massimo non supera il tetto', () => {
    expect(chainStepFits({ capEur: 50_000n, committedEur: 20_000n, stepMaxEur: 30_000n })).toBe(true);
    expect(chainStepFits({ capEur: 50_000n, committedEur: 20_001n, stepMaxEur: 30_000n })).toBe(false);
    expect(chainStepFits({ capEur: 50_000n, committedEur: 0n, stepMaxEur: 0n })).toBe(true);
    expect(() => chainStepFits({ capEur: 0n, committedEur: 0n, stepMaxEur: 0n })).toThrow();
    expect(chainRemaining(50_000n, 60_000n)).toBe(0n);
    expect(chainRemaining(50_000n, 20_000n)).toBe(30_000n);
  });
});
