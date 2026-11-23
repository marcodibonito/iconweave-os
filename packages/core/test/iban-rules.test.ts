import { describe, expect, it } from 'vitest';
import { checkIban, formatIban, IBAN_LENGTHS, IBAN_PATTERN, isValidIban, maskIban, normalizeIban } from '../src/index.js';

// IBAN (puntata 55): normalizzazione, lunghezza per paese, struttura italiana, modulo 97 e mascheramento.
// Gli IBAN sono gli esempi pubblici dello standard e delle banche centrali, mai conti veri.

describe('normalizzazione', () => {
  it('maiuscole e senza spazi di ogni tipo', () => {
    expect(normalizeIban(' it60 x054 2811 1010 0000 0123 456\t')).toBe('IT60X0542811101000000123456');
  });
});

describe('controllo', () => {
  it.each([
    'IT60X0542811101000000123456',
    'DE89370400440532013000',
    'GB82WEST12345698765432',
    'FR1420041010050500013M02606',
    'NL91ABNA0417164300',
    'BE68539007547034',
    'ES9121000418450200051332',
    'AT611904300234573201',
    'CH9300762011623852957',
    'SM86U0322509800000000270100',
  ])('%s è valido', (iban) => {
    expect(checkIban(iban)).toEqual({ ok: true, iban });
    expect(IBAN_PATTERN.test(iban)).toBe(true);
  });

  it('accetta spazi e minuscole e restituisce la forma normalizzata', () => {
    expect(checkIban('it60 x054 2811 1010 0000 0123 456')).toEqual({ ok: true, iban: 'IT60X0542811101000000123456' });
  });

  it('cifre di controllo sbagliate ⇒ IBAN_CHECKSUM', () => {
    expect(checkIban('IT61X0542811101000000123456')).toMatchObject({ ok: false, code: 'IBAN_CHECKSUM' });
    expect(checkIban('DE89370400440532013001')).toMatchObject({ ok: false, code: 'IBAN_CHECKSUM' });
  });

  it('lunghezza diversa da quella del paese ⇒ IBAN_LENGTH', () => {
    expect(checkIban('IT60X054281110100000012345')).toMatchObject({ ok: false, code: 'IBAN_LENGTH' });
    expect(IBAN_LENGTHS.IT).toBe(27);
  });

  it('struttura italiana: CIN lettera, ABI e CAB cifre ⇒ IBAN_STRUCTURE', () => {
    expect(checkIban('IT6000542811101000000123456')).toMatchObject({ ok: false, code: 'IBAN_STRUCTURE' });
  });

  it('paese fuori dalla tabella ⇒ IBAN_COUNTRY_UNSUPPORTED', () => {
    expect(checkIban('US12345678901234567890')).toMatchObject({ ok: false, code: 'IBAN_COUNTRY_UNSUPPORTED' });
  });

  it('forma sbagliata ⇒ IBAN_FORMAT', () => {
    for (const value of ['', 'IT', '1234567890', 'IT6X0542811101000000123456', 'IT60-X054-2811']) {
      expect(checkIban(value), value).toMatchObject({ ok: false, code: 'IBAN_FORMAT' });
    }
    expect(isValidIban('nonsenso')).toBe(false);
  });

  it('un nome come __proto__ non arriva al prototipo', () => {
    expect(checkIban('__12345678901234')).toMatchObject({ ok: false });
  });
});

describe('mascheramento', () => {
  it('paese e cifre di controllo, due gruppi coperti, ultime quattro', () => {
    expect(maskIban('IT60X0542811101000000123456')).toBe('IT60 •••• •••• 3456');
    expect(maskIban('nl91 abna 0417 1643 00')).toBe('NL91 •••• •••• 4300');
  });

  it('un testo troppo corto si copre tutto', () => {
    expect(maskIban('IT60')).toBe('•••• ••••');
  });

  it('formato per intero a gruppi di quattro', () => {
    expect(formatIban('IT60X0542811101000000123456')).toBe('IT60 X054 2811 1010 0000 0123 456');
  });
});
