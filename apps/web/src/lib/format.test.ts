import { describe, expect, it } from 'vitest';
import {
  countLabel,
  formatAmount,
  formatDate,
  formatDateTime,
  formatDay,
  formatOptionalAmount,
  fromLocalDateTimeInput,
  normalizeAmountInput,
  toLocalDateTimeInput,
} from './format';

// Intl separa importo e simbolo con uno spazio unificatore: lo si confronta normalizzato.
const plain = (text: string) => text.replace(/ | /g, ' ');

describe('importi', () => {
  it('formato italiano con la valuta', () => {
    expect(plain(formatAmount('1250.5'))).toBe('1.250,50 €');
    expect(plain(formatAmount('0'))).toBe('0,00 €');
    expect(plain(formatAmount('999999999999.99'))).toBe('999.999.999.999,99 €');
  });

  it('i decimali restano esatti, senza virgola mobile', () => {
    expect(plain(formatAmount('0.1'))).toBe('0,10 €');
    expect(plain(formatAmount('12345678901.07'))).toBe('12.345.678.901,07 €');
  });

  it('altre valute', () => {
    expect(plain(formatAmount('10.00', 'USD'))).toBe('10,00 USD');
  });

  it('valore non valido o mancante', () => {
    expect(formatAmount('abc')).toBe('abc');
    expect(formatOptionalAmount(null)).toBe('—');
  });

  it('importo scritto a mano ⇒ formato dell\'API', () => {
    expect(normalizeAmountInput('1.250,50')).toBe('1250.50');
    expect(normalizeAmountInput('1250,5')).toBe('1250.5');
    expect(normalizeAmountInput('1.250')).toBe('1250');
    expect(normalizeAmountInput('1.250.000')).toBe('1250000');
    expect(normalizeAmountInput('1250.50')).toBe('1250.50');
    expect(normalizeAmountInput(' € 3 000,00 ')).toBe('3000.00');
    expect(normalizeAmountInput('')).toBe('');
  });
});

describe('date', () => {
  it('data contabile in italiano', () => {
    expect(formatDate('2026-11-13')).toBe('13 nov 2026');
    expect(formatDate('2026-11-13', 'long')).toBe('13 novembre 2026');
    expect(formatDate(null)).toBe('—');
  });

  it('istante nel fuso italiano', () => {
    expect(formatDateTime('2026-11-13T08:30:00.000Z')).toBe('13 nov 2026, 09:30');
    // Dopo la mezzanotte italiana il giorno è già il successivo.
    expect(formatDay('2026-11-13T23:30:00.000Z')).toBe('14 nov 2026');
    expect(formatDateTime(null)).toBe('—');
  });

  it('campo data e ora ⇔ istante, anche con l\'ora legale', () => {
    expect(fromLocalDateTimeInput('2026-11-13T09:30')).toBe('2026-11-13T08:30:00.000Z');
    expect(fromLocalDateTimeInput('2026-07-01T09:30')).toBe('2026-07-01T07:30:00.000Z');
    expect(toLocalDateTimeInput('2026-07-01T07:30:00.000Z')).toBe('2026-07-01T09:30');
    expect(fromLocalDateTimeInput('')).toBe('');
    expect(toLocalDateTimeInput(null)).toBe('');
  });
});

describe('conteggi', () => {
  it('singolare e plurale', () => {
    expect(countLabel(1, 'cliente', 'clienti')).toBe('1 cliente');
    expect(countLabel(1200, 'cliente', 'clienti')).toBe('1.200 clienti');
  });
});
