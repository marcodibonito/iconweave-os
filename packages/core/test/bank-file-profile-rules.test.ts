import { describe, expect, it } from 'vitest';
import {
  BANK_DETAILS_MAX_LENGTH,
  BANK_FILE_MAX_ROWS,
  BANK_REFERENCE_MAX_LENGTH,
  isActivityProfile,
  bankDedupKeys,
  type BankCsvProfile,
  type BankRawRow,
  type BankXlsxProfile,
  checkBankFileBalances,
  columnIndex,
  columnLetter,
  excelSerialToDate,
  parseBankAmountText,
  parseBankDateText,
  parseExcelNumberToCents,
  readBankFileRows,
} from '../src/index.js';

// Profili di lettura degli estratti CSV ed Excel (puntata 56): righe costruite a mano, mai file veri.

const csvProfile = (overrides: Partial<BankCsvProfile> = {}): BankCsvProfile => ({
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
    bookingDate: { kind: 'header', header: 'Data' },
    valueDate: { kind: 'header', header: 'Valuta' },
    amount: { mode: 'single', amount: { kind: 'header', header: 'Importo' } },
    description: { kind: 'header', header: 'Causale' },
    counterparty: null,
    reference: null,
  },
  ...overrides,
});

const rows: BankRawRow[] = [
  ['Data', 'Valuta', 'Importo', 'Causale'],
  ['01/10/2026', '02/10/2026', '1.234,56', 'Bonifico da cliente'],
  ['15/10/2026', '', '-80,00', 'Canone'],
  ['', '', '', ''],
  ['31/10/2026', '31/10/2026', '-12,30', '=HYPERLINK("http://x")'],
];

describe('colonne', () => {
  it('lettere e indici come in Excel', () => {
    expect(columnLetter(0)).toBe('A');
    expect(columnLetter(25)).toBe('Z');
    expect(columnLetter(26)).toBe('AA');
    expect(columnLetter(59)).toBe('BH');
    expect(columnIndex('a')).toBe(0);
    expect(columnIndex('BH')).toBe(59);
    expect(columnIndex('1')).toBeNull();
    expect(columnIndex('')).toBeNull();
  });
});

describe('importi', () => {
  it('virgola decimale e punto delle migliaia', () => {
    expect(parseBankAmountText('1.234,56', ',', '.')).toBe(123456n);
    expect(parseBankAmountText('1234,5', ',', '.')).toBe(123450n);
    expect(parseBankAmountText('-0,01', ',', 'none')).toBe(-1n);
    expect(parseBankAmountText('+12', ',', 'none')).toBe(1200n);
    expect(parseBankAmountText('€ 1.000,00', ',', '.')).toBe(100000n);
    expect(parseBankAmountText('€ -5,00', ',', '.')).toBe(-500n);
    expect(parseBankAmountText('12,00 EUR', ',', '.')).toBe(1200n);
    expect(parseBankAmountText('1 000,00', ',', ' ')).toBe(100000n);
    expect(parseBankAmountText('1 000,00', ',', ' ')).toBe(100000n);
    expect(parseBankAmountText("1'000.25", '.', "'")).toBe(100025n);
    expect(parseBankAmountText('1,234.56', '.', ',')).toBe(123456n);
    expect(parseBankAmountText('12,30000', ',', 'none')).toBe(1230n);
  });

  it('numeri non validi ⇒ null (mai indovinati)', () => {
    for (const bad of ['', '1.23.4', '1,234.56', '12,345', '=1+2', '-=1', '+-1', '1e3', 'abc', '12,301', '1.2345,00', '1234567890123']) {
      expect(parseBankAmountText(bad, ',', '.'), bad).toBeNull();
    }
    expect(parseBankAmountText('1.234', ',', 'none')).toBeNull();
    expect(parseBankAmountText('1,5', ',', ',')).toBeNull();
  });

  it('numeri di Excel: esatti, rumore della virgola mobile portato al centesimo, altrimenti rifiutati', () => {
    expect(parseExcelNumberToCents('1234.5')).toBe(123450n);
    expect(parseExcelNumberToCents('-80')).toBe(-8000n);
    expect(parseExcelNumberToCents('12.300000000000001')).toBe(1230n);
    expect(parseExcelNumberToCents('0.30000000000000004')).toBe(30n);
    expect(parseExcelNumberToCents('1.5E-1')).toBe(15n);
    expect(parseExcelNumberToCents('1.5E-2')).toBeNull();
    expect(parseExcelNumberToCents('1.2E3')).toBe(120000n);
    expect(parseExcelNumberToCents('12.345')).toBeNull();
    expect(parseExcelNumberToCents('abc')).toBeNull();
    expect(parseExcelNumberToCents('1E300')).toBeNull();
  });
});

describe('date', () => {
  it('formati ammessi, date controllate', () => {
    expect(parseBankDateText('01/10/2026', 'dd/mm/yyyy')).toBe('2026-10-01');
    expect(parseBankDateText('1/2/2026', 'dd/mm/yyyy')).toBe('2026-02-01');
    expect(parseBankDateText('01-10-2026', 'dd-mm-yyyy')).toBe('2026-10-01');
    expect(parseBankDateText('01.10.2026', 'dd.mm.yyyy')).toBe('2026-10-01');
    expect(parseBankDateText('2026-10-01', 'yyyy-mm-dd')).toBe('2026-10-01');
    expect(parseBankDateText('2026-10-01T00:00:00', 'yyyy-mm-dd')).toBe('2026-10-01');
    expect(parseBankDateText('01/10/26', 'dd/mm/yy')).toBe('2026-10-01');
    expect(parseBankDateText('01/10/2026 10:30', 'dd/mm/yyyy')).toBe('2026-10-01');
    expect(parseBankDateText('31/02/2026', 'dd/mm/yyyy')).toBeNull();
    expect(parseBankDateText('2026-10-01', 'dd/mm/yyyy')).toBeNull();
    expect(parseBankDateText('10/01/2026', 'yyyy-mm-dd')).toBeNull();
  });

  it('date seriali di Excel, sistema 1900 e 1904', () => {
    expect(excelSerialToDate(1)).toBe('1900-01-01');
    expect(excelSerialToDate(59)).toBe('1900-02-28');
    expect(excelSerialToDate(60)).toBeNull();
    expect(excelSerialToDate(61)).toBe('1900-03-01');
    expect(excelSerialToDate(46296)).toBe('2026-10-01');
    expect(excelSerialToDate(46296.75)).toBe('2026-10-01');
    expect(excelSerialToDate(0, true)).toBe('1904-01-01');
    expect(excelSerialToDate(44834, true)).toBe('2026-10-01');
    expect(excelSerialToDate(0)).toBeNull();
    expect(parseBankDateText('46296', 'excel_serial')).toBe('2026-10-01');
    expect(parseBankDateText('46296,5', 'excel_serial')).toBeNull();
  });
});

describe('lettura delle righe', () => {
  it('per intestazione: movimenti col segno, righe vuote ignorate, periodo dalle date', () => {
    const result = readBankFileRows(csvProfile(), rows);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.movements.map((m) => [m.row, m.bookingDate, m.valueDate, m.amount, m.remittance])).toEqual([
      [2, '2026-10-01', '2026-10-02', '1234.56', 'Bonifico da cliente'],
      [3, '2026-10-15', null, '-80.00', 'Canone'],
      [5, '2026-10-31', '2026-10-31', '-12.30', '=HYPERLINK("http://x")'],
    ]);
    expect(result).toMatchObject({ periodFrom: '2026-10-01', periodTo: '2026-10-31', dataRows: 3 });
    expect(result.movements[0]).toMatchObject({ currency: 'EUR', batchCount: 1, accountServicerRef: null, counterpartyIban: null, position: 0 });
  });

  it('intestazioni senza distinzione di maiuscole e spazi; doppia ⇒ ambigua; mancante ⇒ colonna mancante', () => {
    const spaced: BankRawRow[] = [['  DATA ', 'valuta', 'importo', 'causale'], ...rows.slice(1)];
    expect(readBankFileRows(csvProfile(), spaced).ok).toBe(true);
    const double: BankRawRow[] = [['Data', 'Data', 'Importo', 'Causale'], ...rows.slice(1)];
    const ambiguous = readBankFileRows(csvProfile(), double);
    expect(ambiguous.ok === false && ambiguous.error).toMatchObject({ code: 'COLUMN_AMBIGUOUS', details: { field: 'bookingDate', row: 1 } });
    const missing = readBankFileRows(csvProfile(), [['Giorno', 'Valuta', 'Importo', 'Causale'], ...rows.slice(1)]);
    expect(missing.ok === false && missing.error).toMatchObject({ code: 'COLUMN_MISSING', details: { field: 'bookingDate' } });
  });

  it('per lettera, senza intestazione, con righe da saltare in cima e in fondo', () => {
    const profile = csvProfile({
      headerRow: null,
      skipTop: 2,
      skipBottom: 1,
      columns: {
        bookingDate: { kind: 'letter', letter: 'A' },
        valueDate: null,
        amount: { mode: 'single', amount: { kind: 'letter', letter: 'C' } },
        description: { kind: 'letter', letter: 'D' },
        counterparty: { kind: 'letter', letter: 'E' },
        reference: { kind: 'letter', letter: 'F' },
      },
    });
    const raw: BankRawRow[] = [
      ['Estratto conto'],
      ['Conto IT60…'],
      ['01/10/2026', '', '10,00', 'Bonifico', 'Rossi Srl', 'CRO123'],
      ['02/10/2026', '', '-5,00', 'Commissione', '', ''],
      ['Saldo finale', '', '5,00'],
      [''],
      [''],
    ];
    const result = readBankFileRows(profile, raw);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.movements.map((m) => [m.row, m.amount, m.counterpartyName, m.transactionId])).toEqual([
      [3, '10.00', 'Rossi Srl', 'CRO123'],
      [4, '-5.00', null, null],
    ]);
  });

  it('colonna per intestazione senza riga delle intestazioni ⇒ HEADER_ROW_MISSING; riga indicata vuota ⇒ idem', () => {
    const noHeader = readBankFileRows(csvProfile({ headerRow: null }), rows);
    expect(noHeader.ok === false && noHeader.error.code).toBe('HEADER_ROW_MISSING');
    const emptyHeader = readBankFileRows(csvProfile({ headerRow: 4 }), rows);
    expect(emptyHeader.ok === false && emptyHeader.error).toMatchObject({ code: 'HEADER_ROW_MISSING', details: { row: 4 } });
  });

  it('una riga che non si legge ferma tutto: riga, colonna e campo', () => {
    const badDate = readBankFileRows(csvProfile(), [rows[0] as BankRawRow, ['32/10/2026', '', '1,00', 'x']]);
    expect(badDate.ok === false && badDate.error).toMatchObject({ code: 'ROW_DATE_INVALID', details: { row: 2, column: 'A', field: 'bookingDate' } });
    const badValue = readBankFileRows(csvProfile(), [rows[0] as BankRawRow, ['01/10/2026', 'ieri', '1,00', 'x']]);
    expect(badValue.ok === false && badValue.error).toMatchObject({ code: 'ROW_DATE_INVALID', details: { row: 2, column: 'B', field: 'valueDate' } });
    const badAmount = readBankFileRows(csvProfile(), [rows[0] as BankRawRow, ['01/10/2026', '', '=1+2', 'x']]);
    expect(badAmount.ok === false && badAmount.error).toMatchObject({ code: 'ROW_AMOUNT_INVALID', details: { row: 2, column: 'C', field: 'amount' } });
    const noAmount = readBankFileRows(csvProfile(), [rows[0] as BankRawRow, ['01/10/2026', '', '', 'x']]);
    expect(noAmount.ok === false && noAmount.error.code).toBe('ROW_NO_AMOUNT');
    const zero = readBankFileRows(csvProfile(), [rows[0] as BankRawRow, ['01/10/2026', '', '0,00', 'x']]);
    expect(zero.ok === false && zero.error.code).toBe('ROW_AMOUNT_ZERO');
    const noDate = readBankFileRows(csvProfile(), [rows[0] as BankRawRow, ['', '', '1,00', 'x']]);
    expect(noDate.ok === false && noDate.error).toMatchObject({ code: 'ROW_DATE_INVALID', details: { row: 2, field: 'bookingDate' } });
  });

  it('dare e avere: vale la colonna, zero conta come vuoto, uno solo pieno per riga', () => {
    const profile = csvProfile({
      columns: {
        bookingDate: { kind: 'header', header: 'Data' },
        valueDate: null,
        amount: { mode: 'debit_credit', debit: { kind: 'header', header: 'Dare' }, credit: { kind: 'header', header: 'Avere' } },
        description: null,
        counterparty: null,
        reference: null,
      },
    });
    const head: BankRawRow = ['Data', 'Dare', 'Avere'];
    const ok = readBankFileRows(profile, [head, ['01/10/2026', '80,00', ''], ['02/10/2026', '0,00', '100,00'], ['03/10/2026', '-5,00', '']]);
    expect(ok.ok && ok.movements.map((m) => m.amount)).toEqual(['-80.00', '100.00', '-5.00']);
    const both = readBankFileRows(profile, [head, ['01/10/2026', '80,00', '1,00']]);
    expect(both.ok === false && both.error).toMatchObject({ code: 'ROW_BOTH_DEBIT_CREDIT', details: { row: 2, column: 'B+C' } });
    const none = readBankFileRows(profile, [head, ['01/10/2026', '', '0']]);
    expect(none.ok === false && none.error.code).toBe('ROW_NO_AMOUNT');
  });

  it('celle di Excel: numeri esatti, date seriali, formule senza valore solo se usate', () => {
    const profile: BankXlsxProfile = {
      ...csvProfile(),
      format: 'xlsx',
      sheet: { kind: 'index', index: 1 },
      columns: { ...csvProfile().columns, valueDate: null, description: null },
    };
    const sheet: BankRawRow[] = [
      ['Data', 'Valuta', 'Importo', 'Totale'],
      [{ kind: 'number', text: '46296' }, '', { kind: 'number', text: '-12.300000000000001' }, { kind: 'formula_without_value', text: '' }],
    ];
    const result = readBankFileRows(profile, sheet);
    expect(result.ok && result.movements[0]).toMatchObject({ bookingDate: '2026-10-01', amount: '-12.30' });
    const formula: BankRawRow[] = [sheet[0] as BankRawRow, ['01/10/2026', '', { kind: 'formula_without_value', text: '' }]];
    const failed = readBankFileRows(profile, formula);
    expect(failed.ok === false && failed.error).toMatchObject({ code: 'ROW_FORMULA_WITHOUT_VALUE', details: { row: 2, column: 'C', field: 'amount' } });
    const in1904 = readBankFileRows(profile, [sheet[0] as BankRawRow, [{ kind: 'number', text: '44834' }, '', { kind: 'number', text: '1' }]], { date1904: true });
    expect(in1904.ok && in1904.movements[0]?.bookingDate).toBe('2026-10-01');
  });

  it('nessun movimento ⇒ ROWS_EMPTY; troppe righe ⇒ TOO_MANY_ROWS', () => {
    const empty = readBankFileRows(csvProfile(), [rows[0] as BankRawRow, ['', '', '', '']]);
    expect(empty.ok === false && empty.error.code).toBe('ROWS_EMPTY');
    const many = Array.from({ length: BANK_FILE_MAX_ROWS + 1 }, () => ['x'] as BankRawRow);
    const tooMany = readBankFileRows(csvProfile(), many);
    expect(tooMany.ok === false && tooMany.error.code).toBe('TOO_MANY_ROWS');
  });

  it('colonna per lettera oltre il tetto ⇒ COLUMN_MISSING', () => {
    const profile = csvProfile({ headerRow: null, columns: { ...csvProfile().columns, bookingDate: { kind: 'letter', letter: 'ZZ' } } });
    const result = readBankFileRows(profile, rows);
    expect(result.ok === false && result.error).toMatchObject({ code: 'COLUMN_MISSING', details: { column: 'ZZ' } });
  });

  it('deduplica come il CAMT.053 senza riferimento: impronta con ordinale per righe identiche', () => {
    const result = readBankFileRows(csvProfile(), [rows[0] as BankRawRow, ['01/10/2026', '', '5,00', 'Uguale'], ['01/10/2026', '', '5,00', 'Uguale']]);
    if (!result.ok) throw new Error('lettura non riuscita');
    const [keys] = bankDedupKeys([{ iban: 'IT60X0542811101000000123456', entries: result.movements }]);
    expect(keys).toHaveLength(2);
    expect(keys?.[0]).toMatch(/^hash:[0-9a-f]{64}$/);
    expect(keys?.[0]).not.toBe(keys?.[1]);
    const again = bankDedupKeys([{ iban: 'IT60X0542811101000000123456', entries: result.movements }]);
    expect(again[0]).toEqual(keys);
  });
});

describe('dettagli dell\'operazione (puntata 57, prompt 4)', () => {
  // estratto in stile Intesa Sanpaolo, inventato: «Operazione» breve, «Dettagli» lunghi con la causale vera
  const header: BankRawRow = ['Data', 'Operazione', 'Dettagli', 'Importo'];
  const longDetails = `COD. DISP.: 0126111000123 ${'BONIFICO SEPA ISTANTANEO A VOSTRO FAVORE '.repeat(5)}SALDO FT 42 ORDINANTE ALFA SVILUPPO SRL`;
  const intesaRows: BankRawRow[] = [
    header,
    ['03/11/2026', 'Accredito bonifico istantaneo', longDetails, '122,00'],
    ['04/11/2026', 'Pagamento POS', '', '-9,90'],
  ];
  const withDetails = csvProfile({
    columns: {
      bookingDate: { kind: 'header', header: 'Data' },
      valueDate: null,
      amount: { mode: 'single', amount: { kind: 'header', header: 'Importo' } },
      description: { kind: 'header', header: 'Operazione' },
      details: { kind: 'header', header: 'Dettagli' },
      counterparty: null,
      reference: null,
    },
  });
  // profilo vecchio: «Dettagli» nel riferimento (140 caratteri)
  const oldProfile = csvProfile({ columns: { ...withDetails.columns, details: undefined, reference: { kind: 'header', header: 'Dettagli' } } });

  it('letti interi (oltre i 140 del riferimento), cella vuota ⇒ null; il resto del movimento non cambia', () => {
    expect(Array.from(longDetails).length).toBeGreaterThan(BANK_REFERENCE_MAX_LENGTH);
    const result = readBankFileRows(withDetails, intesaRows);
    if (!result.ok) throw new Error(result.error.message);
    expect(result.movements.map((m) => [m.remittance, m.details, m.transactionId])).toEqual([
      ['Accredito bonifico istantaneo', longDetails.trim(), null],
      ['Pagamento POS', null, null],
    ]);
  });

  it('spazi e a capo ridotti come negli altri testi; per lettera come per intestazione', () => {
    const byLetter = csvProfile({ headerRow: 1, columns: { ...withDetails.columns, details: { kind: 'letter', letter: 'C' } } });
    const result = readBankFileRows(byLetter, [header, ['03/11/2026', 'Bonifico', '  SALDO\nFT   42  ', '5,00']]);
    expect(result.ok && result.movements[0]?.details).toBe('SALDO FT 42');
  });

  it('fino a 2000 caratteri; oltre ⇒ ROW_TEXT_TOO_LONG con riga, colonna e campo, mai troncati', () => {
    expect(BANK_DETAILS_MAX_LENGTH).toBe(2000);
    const max = 'x'.repeat(BANK_DETAILS_MAX_LENGTH);
    const ok = readBankFileRows(withDetails, [header, ['03/11/2026', 'Bonifico', max, '5,00']]);
    expect(ok.ok && ok.movements[0]?.details).toBe(max);
    const over = readBankFileRows(withDetails, [header, ['03/11/2026', 'Bonifico', `${max}y`, '5,00']]);
    expect(over.ok === false && over.error).toMatchObject({
      code: 'ROW_TEXT_TOO_LONG',
      details: { row: 2, column: 'C', field: 'details', max: 2000, length: 2001 },
    });
  });

  it('i testi brevi non si troncano più: riferimento oltre 140 ⇒ errore che invita a usare i dettagli', () => {
    const result = readBankFileRows(oldProfile, intesaRows);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatchObject({ code: 'ROW_TEXT_TOO_LONG', details: { row: 2, column: 'C', field: 'reference', max: 140 } });
    expect(result.error.message).toContain('Dettagli dell');
    // controparte oltre 200
    const counterparty = csvProfile({ columns: { ...withDetails.columns, details: null, counterparty: { kind: 'header', header: 'Dettagli' } } });
    expect(readBankFileRows(counterparty, intesaRows)).toMatchObject({ ok: false, error: { code: 'ROW_TEXT_TOO_LONG', details: { field: 'counterparty', max: 200 } } });
    // entro il tetto il riferimento si legge come sempre
    const short = readBankFileRows(oldProfile, [header, ['03/11/2026', 'Bonifico', 'SALDO FT 42', '5,00']]);
    expect(short.ok && short.movements[0]?.transactionId).toBe('SALDO FT 42');
  });

  it('deduplica invariata: stesso file con il profilo vecchio (dettagli nel riferimento) e con quello nuovo', () => {
    const fitting: BankRawRow[] = [header, ['03/11/2026', 'Accredito bonifico', 'SALDO FT 42 ALFA', '122,00'], ['04/11/2026', 'Pagamento POS', '', '-9,90']];
    const before = readBankFileRows(oldProfile, fitting);
    const after = readBankFileRows(withDetails, fitting);
    if (!before.ok || !after.ok) throw new Error('lettura non riuscita');
    expect(after.movements[0]?.details).toBe('SALDO FT 42 ALFA');
    expect(before.movements[0]?.details).toBeNull();
    const iban = 'IT60X0542811101000000123456';
    expect(bankDedupKeys([{ iban, entries: after.movements }])).toEqual(bankDedupKeys([{ iban, entries: before.movements }]));
    // i dettagli non entrano nella chiave: cambiarli non cambia l'impronta
    const changed = after.movements.map((m) => ({ ...m, details: 'altro testo' }));
    expect(bankDedupKeys([{ iban, entries: changed }])).toEqual(bankDedupKeys([{ iban, entries: after.movements }]));
  });

  it('la colonna dei dettagli non fa del file un rapporto delle attività', () => {
    expect(isActivityProfile(withDetails)).toBe(false);
  });
});

describe('saldi facoltativi', () => {
  const movements = (() => {
    const result = readBankFileRows(csvProfile(), rows);
    if (!result.ok) throw new Error('lettura non riuscita');
    return result.movements;
  })();

  it('nessun saldo ⇒ caricamento senza saldi', () => {
    expect(checkBankFileBalances(movements, null, null)).toEqual({ ok: true, openingBalance: null, closingBalance: null, declared: null, movementsTotal: '1142.26' });
  });

  it('uno solo ⇒ l\'altro dai movimenti; tutti e due ⇒ devono tornare', () => {
    expect(checkBankFileBalances(movements, 100000n, null)).toMatchObject({ ok: true, closingBalance: '2142.26', declared: 'opening' });
    expect(checkBankFileBalances(movements, null, 100000n)).toMatchObject({ ok: true, openingBalance: '-142.26', declared: 'closing' });
    expect(checkBankFileBalances(movements, 0n, 114226n)).toMatchObject({ ok: true, declared: 'both' });
    const mismatch = checkBankFileBalances(movements, 0n, 114225n);
    expect(mismatch.ok === false && mismatch.error).toMatchObject({
      code: 'BALANCE_MISMATCH',
      details: { openingBalance: '0.00', movementsTotal: '1142.26', closingBalance: '1142.25', expectedClosing: '1142.26' },
    });
  });
});
