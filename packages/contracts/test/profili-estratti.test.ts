import { describe, expect, it } from 'vitest';
import {
  bankColumnIndex,
  bankColumnLetter,
  bankDeclaredBalanceSchema,
  bankFileUploadOptionsSchema,
  bankImportProfileConfigSchema,
  bankImportProfilePutSchema,
} from '../src/index.js';

// Profili di lettura degli estratti CSV ed Excel (puntata 56): forma del profilo, regole tra i campi con il campo
// esatto dell'errore, saldi scritti dal proprietario.

const base = {
  format: 'csv',
  delimiter: ';',
  encoding: 'utf-8',
  headerRow: 1,
  skipTop: 0,
  skipBottom: 0,
  dateFormat: 'dd/mm/yyyy',
  decimalSeparator: ',',
  thousandsSeparator: '.',
  columns: {
    bookingDate: { kind: 'header', header: ' Data ' },
    valueDate: null,
    amount: { mode: 'single', amount: { kind: 'letter', letter: 'c' } },
    description: null,
    counterparty: null,
    reference: null,
  },
} as const;

const firstPath = (value: unknown) => {
  const result = bankImportProfileConfigSchema.safeParse(value);
  return result.success ? null : result.error.issues[0]?.path.join('.');
};

describe('profilo di lettura', () => {
  it('normalizza intestazioni (spazi) e lettere (maiuscole)', () => {
    const profile = bankImportProfileConfigSchema.parse(base);
    expect(profile.columns.bookingDate).toEqual({ kind: 'header', header: 'Data' });
    expect(profile.columns.amount).toEqual({ mode: 'single', amount: { kind: 'letter', letter: 'C' } });
  });

  it('campi esatti degli errori', () => {
    expect(firstPath({ ...base, delimiter: ':' })).toBe('delimiter');
    expect(firstPath({ ...base, headerRow: 0 })).toBe('headerRow');
    expect(firstPath({ ...base, skipTop: 101 })).toBe('skipTop');
    expect(firstPath({ ...base, skipBottom: 1.5 })).toBe('skipBottom');
    expect(firstPath({ ...base, thousandsSeparator: ',' })).toBe('thousandsSeparator');
    expect(firstPath({ ...base, headerRow: null })).toBe('columns.bookingDate.header');
    expect(firstPath({ ...base, columns: { ...base.columns, valueDate: { kind: 'letter', letter: 'BI' } } })).toBe('columns.valueDate.letter');
    expect(firstPath({ ...base, columns: { ...base.columns, amount: { mode: 'debit_credit', debit: { kind: 'header', header: 'Dare' }, credit: { kind: 'header', header: 'dare' } } } })).toBe(
      'columns.amount.credit',
    );
    expect(firstPath({ ...base, extra: 1 })).toBe('');
    expect(firstPath({ ...base, format: 'xlsx' })).toBe('sheet');
  });

  it('dettagli dell\'operazione (puntata 57, prompt 4): facoltativi, null nei profili di prima, regole delle altre colonne', () => {
    expect(bankImportProfileConfigSchema.parse(base).columns.details).toBeNull();
    const withDetails = bankImportProfileConfigSchema.parse({ ...base, columns: { ...base.columns, details: { kind: 'header', header: ' Dettagli ' } } });
    expect(withDetails.columns.details).toEqual({ kind: 'header', header: 'Dettagli' });
    expect(firstPath({ ...base, columns: { ...base.columns, details: { kind: 'header', header: '' } } })).toBe('columns.details.header');
    expect(firstPath({ ...base, columns: { ...base.columns, details: { kind: 'letter', letter: 'BI' } } })).toBe('columns.details.letter');
    // senza la riga delle intestazioni anche i dettagli si indicano per lettera
    expect(firstPath({ ...base, headerRow: null, columns: { ...base.columns, bookingDate: { kind: 'letter', letter: 'A' }, details: { kind: 'header', header: 'Dettagli' } } })).toBe(
      'columns.details.header',
    );
  });

  it('Excel: foglio per numero (da 1) o per nome', () => {
    const { delimiter: _d, encoding: _e, ...rest } = base;
    expect(bankImportProfileConfigSchema.safeParse({ ...rest, format: 'xlsx', sheet: { kind: 'index', index: 1 } }).success).toBe(true);
    expect(bankImportProfileConfigSchema.safeParse({ ...rest, format: 'xlsx', sheet: { kind: 'index', index: 0 } }).success).toBe(false);
    expect(bankImportProfileConfigSchema.safeParse({ ...rest, format: 'xlsx', sheet: { kind: 'name', name: 'x'.repeat(32) } }).success).toBe(false);
    expect(bankImportProfileConfigSchema.safeParse({ ...rest, format: 'xlsx', sheet: { kind: 'name', name: 'Movimenti' }, delimiter: ';' }).success).toBe(false);
  });

  it('PUT con la versione attesa', () => {
    expect(bankImportProfilePutSchema.safeParse({ expectedVersion: 0, config: base }).success).toBe(true);
    expect(bankImportProfilePutSchema.safeParse({ expectedVersion: -1, config: base }).success).toBe(false);
  });

  it('lettere delle colonne', () => {
    expect([bankColumnLetter(0), bankColumnLetter(25), bankColumnLetter(26), bankColumnLetter(59)]).toEqual(['A', 'Z', 'AA', 'BH']);
    expect([bankColumnIndex('A'), bankColumnIndex('AA'), bankColumnIndex('BH')]).toEqual([0, 26, 59]);
  });
});

describe('saldi scritti dal proprietario', () => {
  it('virgola o punto, al più due decimali, meno facoltativo, nessun separatore delle migliaia', () => {
    expect(bankDeclaredBalanceSchema.parse('1234,5')).toBe('1234.50');
    expect(bankDeclaredBalanceSchema.parse(' -0.05 ')).toBe('-0.05');
    expect(bankDeclaredBalanceSchema.parse('990')).toBe('990.00');
    for (const bad of ['1.234,56', '12,345', '+5', '€ 5', '', '1e3']) expect(bankDeclaredBalanceSchema.safeParse(bad).success).toBe(false);
  });

  it('opzioni del caricamento', () => {
    expect(bankFileUploadOptionsSchema.safeParse({ accountId: 'non-un-id' }).success).toBe(false);
    expect(bankFileUploadOptionsSchema.parse({ accountId: '00000000-0000-4000-8000-000000000000', closingBalance: '10,1' })).toEqual({
      accountId: '00000000-0000-4000-8000-000000000000',
      closingBalance: '10.10',
    });
  });
});
