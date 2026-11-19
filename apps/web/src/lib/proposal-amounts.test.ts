import { describe, expect, it } from 'vitest';
import { centsText, helperLineCents, helperTotal } from './proposal-amounts';

describe('totale d’aiuto della nuova versione', () => {
  it('arrotonda half-up al centesimo, in interi esatti', () => {
    expect(helperLineCents('1.5', '0.05')).toBe(8n); // 7,5 centesimi ⇒ 8
    expect(helperLineCents('0.33', '10')).toBe(330n);
    expect(helperLineCents('3', '0.10')).toBe(30n); // niente 0,30000000000000004
    expect(helperLineCents('1,5', '1.250,00')).toBe(187500n); // formato italiano
  });

  it('rifiuta quantità zero, negative o con più di due decimali e importi illeggibili', () => {
    expect(helperLineCents('0', '10')).toBeNull();
    expect(helperLineCents('-1', '10')).toBeNull();
    expect(helperLineCents('1,234', '10')).toBeNull();
    expect(helperLineCents('1.234', '10')).toBe(1234000n); // come il modulo: punto delle migliaia
    expect(helperLineCents('1', 'dieci')).toBeNull();
  });

  it('somma le righe e dice quale riga non si legge', () => {
    expect(helperTotal([{ quantity: '2', unitAmount: '1250' }, { quantity: '12', unitAmount: '49.90' }])).toEqual({
      kind: 'ok',
      lines: ['2500.00', '598.80'],
      total: '3098.80',
    });
    expect(helperTotal([{ quantity: '1', unitAmount: '1' }, { quantity: '', unitAmount: '1' }])).toEqual({ kind: 'incomplete', firstInvalid: 2 });
    expect(helperTotal([])).toEqual({ kind: 'empty' });
  });

  it('scrive i centesimi con due decimali', () => {
    expect(centsText(5n)).toBe('0.05');
    expect(centsText(123456n)).toBe('1234.56');
  });
});
