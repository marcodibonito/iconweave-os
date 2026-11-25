import { describe, expect, it } from 'vitest';
import { translateDatabaseError } from '../common/database-errors.js';
import { cleanStatementFileName } from './bank-statements.service.js';

// Nome del file caricato e traduzione dei vincoli della 0049 (puntata 55), senza database.

describe('nome del file dell\'estratto', () => {
  it('solo il nome, senza percorso né caratteri di controllo', () => {
    expect(cleanStatementFileName(encodeURIComponent('/home/prova/ottobre.xml'))).toBe('ottobre.xml');
    expect(cleanStatementFileName(encodeURIComponent('C:\\Users\\prova\\ottobre.xml'))).toBe('ottobre.xml');
    expect(cleanStatementFileName(encodeURIComponent('otto\u0000bre\n.xml'))).toBe('ottobre.xml');
    expect(cleanStatementFileName(encodeURIComponent('estratto «ottobre» è.xml'))).toBe('estratto «ottobre» è.xml');
  });

  it('assente, vuoto o solo percorso ⇒ nome predefinito', () => {
    expect(cleanStatementFileName(undefined)).toBe('estratto-conto.xml');
    expect(cleanStatementFileName('  ')).toBe('estratto-conto.xml');
    expect(cleanStatementFileName(encodeURIComponent('cartella/'))).toBe('estratto-conto.xml');
  });

  it('al più 255 caratteri; codifica rotta ⇒ 422', () => {
    expect(cleanStatementFileName('a'.repeat(400))).toHaveLength(255);
    expect(() => cleanStatementFileName('%E0%A4%A')).toThrow(expect.objectContaining({ code: 'BANK_STATEMENT_FILE_NAME_INVALID', status: 422 }));
  });
});

describe('vincoli della 0049', () => {
  it('IBAN doppio, IBAN fisso, conto non attivo, stesso file', () => {
    expect(translateDatabaseError({ code: '23505', constraint_name: 'bank_accounts_iban_uq' })).toMatchObject({ code: 'DUPLICATE', field: 'iban', status: 409 });
    expect(translateDatabaseError({ code: '23001', message: 'bank_accounts_guard: IBAN e valuta non cambiano' })).toMatchObject({
      code: 'BANK_ACCOUNT_IBAN_LOCKED',
      status: 409,
    });
    expect(translateDatabaseError({ code: '23514', message: 'bank_statement_imports_guard: il conto non è attivo' })).toMatchObject({
      code: 'BANK_ACCOUNT_UNKNOWN',
      status: 422,
    });
    expect(translateDatabaseError({ code: '23505', constraint_name: 'bank_statement_imports_file_uq' })).toMatchObject({
      code: 'BANK_STATEMENT_DUPLICATE',
      status: 409,
    });
    // stesso file con lo stesso profilo, o su un altro conto (0055)
    expect(translateDatabaseError({ code: '23505', constraint_name: 'bank_statement_imports_file_profile_uq' })).toMatchObject({
      code: 'BANK_STATEMENT_DUPLICATE',
      status: 409,
    });
    expect(translateDatabaseError({ code: '23P01', constraint_name: 'bank_statement_imports_file_account_ex' })).toMatchObject({
      code: 'BANK_STATEMENT_DUPLICATE',
      status: 409,
    });
  });
});
