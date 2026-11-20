import { describe, expect, it } from 'vitest';
import { centsText, helperDiscountHundredths, helperLineCents, helperNetCents, helperTotal } from './proposal-amounts';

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
      grossLines: ['2500.00', '598.80'],
      total: '3098.80',
      vat: null,
    });
    expect(helperTotal([{ quantity: '1', unitAmount: '1' }, { quantity: '', unitAmount: '1' }])).toEqual({ kind: 'incomplete', firstInvalid: 2 });
    expect(helperTotal([])).toEqual({ kind: 'empty' });
  });

  it('scrive i centesimi con due decimali', () => {
    expect(centsText(5n)).toBe('0.05');
    expect(centsText(123456n)).toBe('1234.56');
  });
});

describe('sconto e IVA d’aiuto (migrazione 0035)', () => {
  it('sconto in percentuale, anche con la virgola; oltre 100 o illeggibile ⇒ null; vuoto ⇒ 0', () => {
    expect(helperDiscountHundredths('')).toBe(0n);
    expect(helperDiscountHundredths('12,5')).toBe(1250n);
    expect(helperDiscountHundredths('100')).toBe(10000n);
    expect(helperDiscountHundredths('100.01')).toBeNull();
    expect(helperDiscountHundredths('-1')).toBeNull();
    expect(helperDiscountHundredths('dieci')).toBeNull();
  });

  it('imponibile di riga half-up al centesimo', () => {
    expect(helperNetCents(1000n, 3333n)).toBe(667n); // 6,667 ⇒ 6,67
    expect(helperNetCents(5n, 5000n)).toBe(3n); // 2,5 centesimi ⇒ 3
    expect(helperNetCents(80000n, 1000n)).toBe(72000n);
  });

  it('IVA per aliquota sulla somma degli imponibili del gruppo, totale = imponibile + IVA', () => {
    const result = helperTotal([
      { quantity: '1', unitAmount: '800', discountPercent: '10', vatRate: '22' },
      { quantity: '1', unitAmount: '300', vatRate: '10' },
      { quantity: '2', unitAmount: '100', discountPercent: '12,5', vatRate: '0', vatNature: 'N4' },
      { quantity: '1', unitAmount: '0.03', vatRate: '22' },
    ]);
    expect(result).toEqual({
      kind: 'ok',
      lines: ['720.00', '300.00', '175.00', '0.03'],
      grossLines: ['800.00', '300.00', '200.00', '0.03'],
      total: '1195.03',
      vat: {
        summary: [
          { vatRate: '22', vatNature: null, taxableAmount: '720.03', vatAmount: '158.41' },
          { vatRate: '10', vatNature: null, taxableAmount: '300.00', vatAmount: '30.00' },
          { vatRate: '0', vatNature: 'N4', taxableAmount: '175.00', vatAmount: '0.00' },
        ],
        vatAmount: '188.41',
        grossAmount: '1383.44',
      },
    });
  });

  it('una riga senza aliquota (o con lo 0 senza natura) ⇒ IVA scoperta, imponibile sì; sconto illeggibile ⇒ incompleta', () => {
    const noRate = helperTotal([{ quantity: '1', unitAmount: '10', vatRate: '22' }, { quantity: '1', unitAmount: '10' }]);
    expect(noRate).toMatchObject({ kind: 'ok', total: '20.00', vat: null });
    expect(helperTotal([{ quantity: '1', unitAmount: '10', vatRate: '0' }])).toMatchObject({ vat: null });
    expect(helperTotal([{ quantity: '1', unitAmount: '10', discountPercent: '101', vatRate: '22' }])).toEqual({ kind: 'incomplete', firstInvalid: 1 });
  });
});
