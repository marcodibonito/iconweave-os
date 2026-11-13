import { describe, expect, it } from 'vitest';
import { exactAmount, formatCents, parseExactJson, ExactNumber } from '../../src/index.js';

// Importi esatti: mai un arrotondamento silenzioso.

describe('importi esatti', () => {
  it('centesimi difficili: 0.1 + 0.2 non diventa 0.30, 1234567.89 resta esatto', () => {
    expect(exactAmount('0.30000000000000004')).toMatchObject({ ok: false });
    expect(exactAmount('1234567.89')).toEqual({ ok: true, value: '1234567.89', cents: 123456789n });
    expect(exactAmount('0.1')).toEqual({ ok: true, value: '0.10', cents: 10n });
    expect(exactAmount('122')).toEqual({ ok: true, value: '122.00', cents: 12200n });
    expect(exactAmount('-15.5')).toEqual({ ok: true, value: '-15.50', cents: -1550n });
    expect(exactAmount('100.5000')).toEqual({ ok: true, value: '100.50', cents: 10050n });
  });

  it('più di due decimali, notazione esponenziale o troppe cifre ⇒ rifiuto con motivo', () => {
    for (const text of ['10.005', '1e3', '1.5E-2', '1234567890123', '', 'abc', '01.00', '+1']) {
      const result = exactAmount(text);
      expect(result.ok, text).toBe(false);
      if (!result.ok) expect(result.reason).toMatch(/importo/);
    }
    expect(exactAmount('999999999999.99')).toMatchObject({ ok: true, value: '999999999999.99' });
  });

  it('formatCents non passa dalla virgola mobile', () => {
    expect(formatCents(0n)).toBe('0.00');
    expect(formatCents(-5n)).toBe('-0.05');
    expect(formatCents(99999999999999n)).toBe('999999999999.99');
  });

  it('il JSON si legge conservando il testo dei numeri', () => {
    const parsed = parseExactJson('{"a":0.30000000000000004,"b":1234567.89,"c":[1,"2"]}') as Record<string, unknown>;
    expect(parsed.a).toEqual(new ExactNumber('0.30000000000000004'));
    expect(parsed.b).toEqual(new ExactNumber('1234567.89'));
    expect(parsed.c).toEqual([new ExactNumber('1'), '2']);
    expect(() => parseExactJson('<html>')).toThrow(/JSON/);
  });
});
