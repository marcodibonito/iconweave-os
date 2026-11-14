import { describe, expect, it } from 'vitest';
import { shownAmount } from './invoice-amounts';

const plain = (value: ReturnType<typeof shownAmount>) => ({ ...value, text: value.text.replace(/[  ]/g, ' '), magnitude: value.magnitude.replace(/[  ]/g, ' ') });

describe('importo di un documento come si mostra', () => {
  it('fattura: l’importo dell’API, senza segno', () => {
    expect(plain(shownAmount('1220.00', 'EUR', 'invoice'))).toEqual({ text: '1.220,00 €', magnitude: '1.220,00 €', negative: false });
  });

  it('nota di credito: segno meno tipografico, negativa', () => {
    expect(plain(shownAmount('1220.00', 'EUR', 'credit_note'))).toEqual({ text: '−1.220,00 €', magnitude: '1.220,00 €', negative: true });
  });

  it('zero: senza segno e non negativo, anche su una nota di credito', () => {
    expect(plain(shownAmount('0.00', 'EUR', 'credit_note'))).toEqual({ text: '0,00 €', magnitude: '0,00 €', negative: false });
    expect(shownAmount('0', 'EUR', 'credit_note').negative).toBe(false);
  });

  it('importo già negativo: il segno non raddoppia', () => {
    expect(plain(shownAmount('-50.00', 'EUR', 'credit_note'))).toEqual({ text: '−50,00 €', magnitude: '50,00 €', negative: true });
    expect(plain(shownAmount('-793.00', 'EUR'))).toEqual({ text: '−793,00 €', magnitude: '793,00 €', negative: true });
  });

  it('altra valuta', () => {
    expect(plain(shownAmount('99.99', 'USD', 'credit_note')).text).toBe('−99,99 USD');
  });
});
