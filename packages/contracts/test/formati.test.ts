import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  amountSchema,
  countrySchema,
  currencySchema,
  emailSchema,
  isValidItalianVat,
  optionalField,
  postalCodeSchema,
  provinceSchema,
  sdiCodeSchema,
  taxCodeSchema,
  vatNumberSchema,
} from '../src/index.js';

const ok = <T extends z.ZodType>(schema: T, value: unknown) => {
  const result = schema.safeParse(value);
  if (!result.success) throw new Error(`atteso valido: ${JSON.stringify(value)} → ${result.error.issues[0]?.message}`);
  return result.data as z.output<T>;
};
const message = (schema: z.ZodType, value: unknown) => {
  const result = schema.safeParse(value);
  expect(result.success).toBe(false);
  return result.success ? '' : (result.error.issues[0]?.message ?? '');
};

describe('partita IVA', () => {
  it('cifra di controllo: valida e non valida', () => {
    expect(isValidItalianVat('12345678903')).toBe(true);
    expect(isValidItalianVat('12345678901')).toBe(false);
    expect(isValidItalianVat('00743110157')).toBe(true);
    expect(isValidItalianVat('00743110158')).toBe(false);
    expect(isValidItalianVat('1234567890')).toBe(false);
  });

  it('normalizza prefisso IT, spazi e minuscole', () => {
    expect(ok(vatNumberSchema, '12345678903')).toBe('12345678903');
    expect(ok(vatNumberSchema, ' IT12345678903 ')).toBe('12345678903');
    expect(ok(vatNumberSchema, 'it 123 456 789 03')).toBe('12345678903');
  });

  it('rifiuta lunghezza e cifra di controllo errate con messaggi in italiano', () => {
    expect(message(vatNumberSchema, '1234567890')).toMatch(/11 cifre/);
    expect(message(vatNumberSchema, 'IT12345678901')).toMatch(/cifra di controllo/);
    expect(message(vatNumberSchema, 'IT1234567890A')).toMatch(/11 cifre/);
  });

  it('accetta una partita IVA estera con il prefisso del paese, senza controllo della cifra', () => {
    expect(ok(vatNumberSchema, 'lt 100 005 828 017')).toBe('LT100005828017');
    expect(ok(vatNumberSchema, 'IE6388047V')).toBe('IE6388047V');
    expect(message(vatNumberSchema, 'DE1')).toMatch(/partita IVA/i);
  });
});

describe('codice fiscale', () => {
  it('16 caratteri alfanumerici, in maiuscolo', () => {
    expect(ok(taxCodeSchema, ' rssmra80a01f839x ')).toBe('RSSMRA80A01F839X');
  });
  it('oppure 11 cifre', () => {
    expect(ok(taxCodeSchema, '12345678903')).toBe('12345678903');
  });
  it('altrimenti rifiutato', () => {
    expect(message(taxCodeSchema, 'RSSMRA80A01F839')).toMatch(/codice fiscale/i);
    expect(message(taxCodeSchema, 'RSSMRA80A01F839-')).toMatch(/codice fiscale/i);
    expect(message(taxCodeSchema, '1234567890')).toMatch(/codice fiscale/i);
  });
});

describe('altri formati', () => {
  it('codice destinatario SDI: 7 caratteri alfanumerici', () => {
    expect(ok(sdiCodeSchema, 'm5uxcr1')).toBe('M5UXCR1');
    expect(ok(sdiCodeSchema, '0000000')).toBe('0000000');
    expect(message(sdiCodeSchema, 'ABC123')).toMatch(/7 caratteri/);
  });
  it('CAP: 5 cifre', () => {
    expect(ok(postalCodeSchema, ' 80078 ')).toBe('80078');
    expect(message(postalCodeSchema, '8007')).toMatch(/CAP/);
  });
  it('provincia: 2 lettere, in maiuscolo', () => {
    expect(ok(provinceSchema, 'na')).toBe('NA');
    expect(message(provinceSchema, 'NAP')).toMatch(/provincia/i);
  });
  it('paese ISO a 2 lettere, in maiuscolo', () => {
    expect(ok(countrySchema, 'it')).toBe('IT');
    expect(message(countrySchema, 'ITA')).toMatch(/paese/i);
  });
  it('email', () => {
    expect(ok(emailSchema, ' info@example.test ')).toBe('info@example.test');
    expect(message(emailSchema, 'non-una-email')).toMatch(/email/i);
  });
  it('valuta: 3 lettere, in maiuscolo', () => {
    expect(ok(currencySchema, 'eur')).toBe('EUR');
    expect(message(currencySchema, 'EURO')).toMatch(/valuta/i);
  });
  it('importi come stringhe decimali, mai numeri', () => {
    expect(ok(amountSchema, '1250')).toBe('1250');
    expect(ok(amountSchema, ' 1250.5 ')).toBe('1250.5');
    expect(ok(amountSchema, '999999999999.99')).toBe('999999999999.99');
    expect(message(amountSchema, '1.234,50')).toMatch(/importo/i);
    expect(message(amountSchema, '12.345')).toMatch(/importo/i);
    expect(message(amountSchema, '-5')).toMatch(/importo/i);
    expect(message(amountSchema, '1000000000000')).toMatch(/importo/i);
    expect(amountSchema.safeParse(1250).success).toBe(false);
  });
});

describe('campi facoltativi', () => {
  const field = optionalField(postalCodeSchema);
  it('stringa vuota o di soli spazi equivale ad assente (null)', () => {
    expect(ok(field, '')).toBeNull();
    expect(ok(field, '   ')).toBeNull();
    expect(ok(field, null)).toBeNull();
    expect(ok(field, undefined)).toBeUndefined();
  });
  it('un valore presente passa dal controllo di formato', () => {
    expect(ok(field, ' 80078 ')).toBe('80078');
    expect(field.safeParse('8007').success).toBe(false);
  });
});
