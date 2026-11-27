import {
  DEFAULT_PRESUMED_VAT_RATE_VALUE,
  FEE_PRESUMED_VAT_RATE_VALUE,
  MANAGEMENT_BALANCE_REASONS,
  MANAGEMENT_CASH_LINE_KEYS,
  MANAGEMENT_COMPARISON_KEYS,
  MANAGEMENT_COVERAGE_STATES,
  PRESUMED_RATE_SOURCE_VALUES,
  PRESUMED_VAT_RATE_VALUES,
  presumedVatRateOf,
  VAT_RATES,
} from '@iconweave/contracts';
import {
  BALANCE_REASONS,
  CASH_LINE_KEYS,
  COMPARISON_KEYS,
  COVERAGE_STATES,
  DEFAULT_PRESUMED_VAT_RATE,
  FEE_VAT_RATE,
  PRESUMED_RATE_SOURCES,
  PRESUMED_VAT_RATES,
} from '@iconweave/core';
import type { ManagementFacts } from '@iconweave/database';
import { describe, expect, it } from 'vitest';
import { CSV_BOM, csvAmount, csvText, managementAccountsCsv, managementAccountsCsvFilename } from './management-accounts-csv.js';
import { composeManagementAccounts } from './management-accounts.service.js';

// CSV del bilancio gestionale senza database: BOM, separatore, virgola decimale, protezione dalle formule, avvertenza;
// costanti dei contratti uguali a quelle di core.

const emptyFacts = (accounts: ManagementFacts['accounts'] = []): ManagementFacts => ({
  organizationName: 'Ideaware Prova',
  issued: [],
  expenseSources: { invoices: [], movements: [], manual: [] },
  categoryRates: new Map(),
  movements: [],
  accounts,
  daily: new Map(),
  open: [],
});

describe('costanti dei contratti uguali a core', () => {
  it('aliquote, righe di cassa, copertura, motivi e confronto', () => {
    expect([...PRESUMED_VAT_RATE_VALUES]).toEqual([...PRESUMED_VAT_RATES]);
    expect([...PRESUMED_VAT_RATE_VALUES]).toEqual([...VAT_RATES]);
    expect(DEFAULT_PRESUMED_VAT_RATE_VALUE).toBe(DEFAULT_PRESUMED_VAT_RATE);
    expect(FEE_PRESUMED_VAT_RATE_VALUE).toBe(FEE_VAT_RATE);
    expect([...PRESUMED_RATE_SOURCE_VALUES]).toEqual([...PRESUMED_RATE_SOURCES]);
    expect([...MANAGEMENT_CASH_LINE_KEYS]).toEqual([...CASH_LINE_KEYS]);
    expect([...MANAGEMENT_COVERAGE_STATES]).toEqual([...COVERAGE_STATES]);
    expect([...MANAGEMENT_BALANCE_REASONS]).toEqual([...BALANCE_REASONS]);
    expect([...MANAGEMENT_COMPARISON_KEYS]).toEqual([...COMPARISON_KEYS]);
  });

  it('presumedVatRateOf accetta le forme comuni e rifiuta il resto', () => {
    expect(presumedVatRateOf('22')).toBe('22');
    expect(presumedVatRateOf('22.00')).toBe('22');
    expect(presumedVatRateOf('4,0')).toBe('4');
    expect(presumedVatRateOf('0')).toBe('0');
    expect(presumedVatRateOf('21')).toBeNull();
    expect(presumedVatRateOf('22%')).toBeNull();
    expect(presumedVatRateOf('')).toBeNull();
  });
});

describe('celle del CSV', () => {
  it('testo sempre tra virgolette, virgolette raddoppiate, a capo tolti', () => {
    expect(csvText('Ricavi')).toBe('"Ricavi"');
    expect(csvText('Il "conto"')).toBe('"Il ""conto"""');
    expect(csvText('due\nrighe')).toBe('"due righe"');
  });

  it('formule protette con l’apostrofo', () => {
    for (const value of ['=1+1', '+39', '-2', '@SOMMA(A1)', '\tx']) expect(csvText(value).startsWith(`"'`)).toBe(true);
    expect(csvText('Conto = principale')).toBe('"Conto = principale"');
  });

  it('importi: virgola decimale, negativi come numeri, mai testo', () => {
    expect(csvAmount('-1234.56')).toBe('-1234,56');
    expect(csvAmount('0.00')).toBe('0,00');
    expect(csvAmount('93.5')).toBe('93,5');
    expect(() => csvAmount('=1')).toThrow(RangeError);
    expect(() => csvAmount('1.234,00')).toThrow(RangeError);
  });
});

describe('managementAccountsCsv', () => {
  const now = new Date('2026-11-27T15:30:00.000Z');
  const account = {
    id: '00000000-0000-4000-8000-000000000001',
    name: '=HYPERLINK("x")',
    kind: 'bank' as const,
    active: true,
    statements: [{ importId: '00000000-0000-4000-8000-000000000009', from: '2026-01-01', to: '2026-01-31', closingBalance: '-50.00', uploadedAt: '2026-02-02T10:00:00.000Z' }],
  };
  const data = composeManagementAccounts(emptyFacts([account]), 2026, now);
  const csv = managementAccountsCsv(data, 'Ideaware Prova');
  const lines = csv.slice(CSV_BOM.length).split('\r\n');

  it('BOM, avvertenza in testa, azienda, anno e ora di Roma', () => {
    expect(csv.startsWith(CSV_BOM)).toBe(true);
    expect(lines[0]).toBe('"Bilancio gestionale, non civilistico"');
    expect(lines[1]).toBe('"Azienda";"Ideaware Prova"');
    expect(lines[2]).toBe('"Anno";2026');
    expect(lines[3]).toBe('"Generato il";"27/11/2026 16:30"');
    expect(csv.endsWith('\r\n')).toBe(true);
  });

  it('un blocco per sezione: voce, dodici mesi, totale', () => {
    const header = lines.find((line) => line.startsWith('"Competenza"'));
    expect(header?.split(';')).toHaveLength(14);
    expect(header).toContain('"Gennaio"');
    expect(header?.endsWith('"Totale"')).toBe(true);
    for (const title of ['"Cassa"', '"Copertura degli estratti"', '"Saldi a fine mese"']) expect(lines.some((line) => line.startsWith(title))).toBe(true);
    expect(lines.find((line) => line.startsWith('"Ricavi'))?.split(';')).toHaveLength(14);
  });

  it('nome del conto protetto; saldo negativo come numero; mesi senza saldo detti, mai zero', () => {
    const balance = lines.find((line) => line.startsWith(`"'=HYPERLINK`) && line.includes('-50,00'));
    expect(balance).toBeDefined();
    expect(balance?.split(';')[1]).toBe('-50,00');
    expect(balance?.split(';')[2]).toBe('"nessun estratto con saldo"');
    expect(balance?.split(';')[11]).toBe('"mese non concluso"');
    for (const line of lines) for (const cell of line.split(';')) expect(cell).not.toMatch(/^"?[=+@]/);
  });

  it('crediti, debiti e confronto in fondo; margine vuoto se i ricavi sono zero', () => {
    expect(lines.some((line) => line.startsWith('"Crediti e debiti aperti al 27/11/2026"'))).toBe(true);
    expect(lines).toContain('"Crediti verso clienti";0,00;0,00;0;0');
    expect(lines).toContain('"Ricavi";0,00;0,00;0,00;');
    expect(lines.find((line) => line.startsWith('"Margine %"'))).toBe(`"Margine %"${';'.repeat(13)}`);
  });

  it('nome del file solo ASCII', () => {
    expect(managementAccountsCsvFilename(2026)).toBe('bilancio-gestionale-2026.csv');
  });
});
