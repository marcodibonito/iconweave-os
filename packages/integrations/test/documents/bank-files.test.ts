import {
  BANK_FILE_ERROR_CODES,
  BANK_FILE_MAX_CELL_LENGTH,
  BANK_FILE_MAX_COLUMNS,
  BANK_FILE_MAX_ROWS,
  BANK_STATEMENT_MAX_BYTES,
  type BankXlsxProfile,
  readBankFileRows,
} from '@iconweave/core';
import { strToU8, unzipSync, Zip, ZipDeflate, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { detectBankCsvOptions, readBankCsv, readBankXlsx } from '../../src/index.js';
import { bankCsvBytes, bankXlsxBytes } from '../../src/testing/index.js';

// Lettori sicuri degli estratti CSV ed Excel (puntata 56): byte generati qui, compresi i file ostili. Mai file veri.

const csv = (text: string) => strToU8(text);
const utf8 = { delimiter: ';' as const, encoding: 'utf-8' as const };

describe('CSV', () => {
  it('righe e celle come RFC 4180: virgolette, separatore e a capo dentro le virgolette, "" come virgoletta', () => {
    const result = readBankCsv(csv('Data;Causale;Importo\r\n01/10/2026;"Bonifico; saldo ""fattura"" 12\nseconda riga";"1.234,56"\n02/10/2026;Canone;-80,00\r'), utf8);
    expect(result.ok && result.rows).toEqual([
      ['Data', 'Causale', 'Importo'],
      ['01/10/2026', 'Bonifico; saldo "fattura" 12\nseconda riga', '1.234,56'],
      ['02/10/2026', 'Canone', '-80,00'],
    ]);
    expect(result.ok && result.columnCount).toBe(3);
  });

  it('righe vuote restano righe (numerazione del file); l\'ultimo a capo non apre una riga', () => {
    const result = readBankCsv(csv('a;b\n\nc;d\n'), utf8);
    expect(result.ok && result.rows).toEqual([['a', 'b'], [''], ['c', 'd']]);
  });

  it('le formule restano testo letterale', () => {
    const result = readBankCsv(bankCsvBytes([['=SOMMA(A1:A2)', '+39 333', '-x', '@cmd', '\tTab']]), utf8);
    expect(result.ok && result.rows[0]).toEqual(['=SOMMA(A1:A2)', '+39 333', '-x', '@cmd', '\tTab']);
  });

  it('codifiche: BOM UTF-8 tolto (e vale più del profilo), Windows-1252 e ISO-8859-1, UTF-8 rotto ⇒ ENCODING_INVALID', () => {
    const bom = readBankCsv(bankCsvBytes([['Società', 'è']], { bom: true }), { delimiter: ';', encoding: 'windows-1252' });
    expect(bom.ok && bom.rows[0]).toEqual(['Società', 'è']);
    expect(bom.ok && bom.encoding).toBe('utf-8');
    const latin = bankCsvBytes([['Società', 'perché']], { encoding: 'windows-1252' });
    expect(readBankCsv(latin, { delimiter: ';', encoding: 'windows-1252' })).toMatchObject({ ok: true, rows: [['Società', 'perché']] });
    expect(readBankCsv(latin, { delimiter: ';', encoding: 'iso-8859-1' })).toMatchObject({ ok: true, rows: [['Società', 'perché']] });
    const broken = readBankCsv(latin, utf8);
    expect(broken.ok === false && broken.error.code).toBe('ENCODING_INVALID');
    const utf16 = readBankCsv(Uint8Array.from([0xff, 0xfe, 0x61, 0x00]), utf8);
    expect(utf16.ok === false && utf16.error.code).toBe('ENCODING_INVALID');
    const binary = readBankCsv(Uint8Array.from([0x61, 0x00, 0x62]), { delimiter: ';', encoding: 'windows-1252' });
    expect(binary.ok === false && binary.error.code).toBe('ENCODING_INVALID');
  });

  it('virgoletta non chiusa o testo dopo quella di chiusura ⇒ FILE_MALFORMED con la riga', () => {
    const open = readBankCsv(csv('a;b\n"aperta;c\n'), utf8);
    expect(open.ok === false && open.error).toMatchObject({ code: 'FILE_MALFORMED', details: { row: 2 } });
    const after = readBankCsv(csv('a;"b"x;c\n'), utf8);
    expect(after.ok === false && after.error).toMatchObject({ code: 'FILE_MALFORMED', details: { row: 1, column: 'B' } });
    const inside = readBankCsv(csv('a;b"c;d\n'), utf8);
    expect(inside.ok && inside.rows[0]).toEqual(['a', 'b"c', 'd']);
  });

  it('separatori ammessi', () => {
    expect(readBankCsv(csv('a,b\n'), { delimiter: ',', encoding: 'utf-8' })).toMatchObject({ ok: true, rows: [['a', 'b']] });
    expect(readBankCsv(csv('a\tb\n'), { delimiter: '\t', encoding: 'utf-8' })).toMatchObject({ ok: true, rows: [['a', 'b']] });
    expect(readBankCsv(csv('a|b\n'), { delimiter: '|', encoding: 'utf-8' })).toMatchObject({ ok: true, rows: [['a', 'b']] });
  });

  it('tetti: file vuoto o troppo grande, righe, colonne, caratteri per cella', () => {
    expect(readBankCsv(new Uint8Array(0), utf8)).toMatchObject({ ok: false, error: { code: 'FILE_EMPTY' } });
    expect(readBankCsv(new Uint8Array(BANK_STATEMENT_MAX_BYTES + 1), utf8)).toMatchObject({ ok: false, error: { code: 'FILE_TOO_LARGE' } });
    expect(readBankCsv(csv('x\n'.repeat(BANK_FILE_MAX_ROWS + 1)), utf8)).toMatchObject({ ok: false, error: { code: 'TOO_MANY_ROWS' } });
    expect(readBankCsv(csv('x\n'.repeat(BANK_FILE_MAX_ROWS)), utf8).ok).toBe(true);
    expect(readBankCsv(csv(`${'a;'.repeat(BANK_FILE_MAX_COLUMNS)}a\n`), utf8)).toMatchObject({ ok: false, error: { code: 'TOO_MANY_COLUMNS', details: { row: 1 } } });
    expect(readBankCsv(csv(`a;${'x'.repeat(BANK_FILE_MAX_CELL_LENGTH + 1)}\n`), utf8)).toMatchObject({ ok: false, error: { code: 'CELL_TOO_LONG', details: { row: 1, column: 'B' } } });
    expect(readBankCsv(csv(`a;"${'x'.repeat(BANK_FILE_MAX_CELL_LENGTH * 3)}`), utf8)).toMatchObject({ ok: false, error: { code: 'CELL_TOO_LONG' } });
  });

  it('suggerimento di separatore e codifica per la prima anteprima', () => {
    expect(detectBankCsvOptions(csv('Data;Importo;Causale\n01/10/2026;"1,00";x\n'))).toEqual({ delimiter: ';', encoding: 'utf-8' });
    expect(detectBankCsvOptions(csv('Date,Amount\n2026-10-01,"1,000.00"\n'))).toEqual({ delimiter: ',', encoding: 'utf-8' });
    expect(detectBankCsvOptions(bankCsvBytes([['Società', 'x']], { encoding: 'windows-1252', delimiter: '\t' }))).toEqual({ delimiter: '\t', encoding: 'windows-1252' });
  });
});

const sheetRows = [
  ['Data', 'Descrizione', 'Importo'],
  [46296, 'Bonifico', 1234.5],
  [46297, { inline: 'Canone =SOMMA(1)' }, -80],
];

/** Sostituisce nell'indice centrale e nell'intestazione locale la dimensione dichiarata di una parte. */
function lieAboutSize(zip: Uint8Array, name: string, size: number): Uint8Array {
  const out = zip.slice();
  const view = new DataView(out.buffer);
  const target = strToU8(name);
  for (let offset = 0; offset < out.length - 46; offset += 1) {
    const signature = view.getUint32(offset, true);
    const isCentral = signature === 0x02014b50;
    const isLocal = signature === 0x04034b50;
    if (!isCentral && !isLocal) continue;
    const nameLength = view.getUint16(offset + (isCentral ? 28 : 26), true);
    const nameStart = offset + (isCentral ? 46 : 30);
    const found = out.subarray(nameStart, nameStart + nameLength);
    if (found.length === target.length && found.every((byte, index) => byte === target[index])) {
      view.setUint32(offset + (isCentral ? 24 : 22), size, true);
    }
  }
  return out;
}

describe('XLSX', () => {
  it('fogli, testi condivisi, testo in linea, numeri esatti come testo, booleani', () => {
    const bytes = bankXlsxBytes({ sheets: [{ name: 'Movimenti', rows: sheetRows }, { name: 'Note', rows: [['x', { bool: true }]] }] });
    const result = readBankXlsx(bytes);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.sheets).toEqual(['Movimenti', 'Note']);
    expect(result.sheet).toBe('Movimenti');
    expect(result.rows).toEqual([
      ['Data', 'Descrizione', 'Importo'],
      [{ kind: 'number', text: '46296' }, 'Bonifico', { kind: 'number', text: '1234.5' }],
      [{ kind: 'number', text: '46297' }, 'Canone =SOMMA(1)', { kind: 'number', text: '-80' }],
    ]);
    expect(result.date1904).toBe(false);
    const second = readBankXlsx(bytes, { sheet: { kind: 'name', name: 'note' } });
    expect(second.ok && second.rows).toEqual([['x', 'TRUE']]);
    const byIndex = readBankXlsx(bytes, { sheet: { kind: 'index', index: 2 } });
    expect(byIndex.ok && byIndex.sheet).toBe('Note');
  });

  it('il foglio letto con il profilo dà i movimenti', () => {
    const profile: BankXlsxProfile = {
      format: 'xlsx',
      sheet: { kind: 'index', index: 1 },
      headerRow: 1,
      skipTop: 0,
      skipBottom: 0,
      dateFormat: 'dd/mm/yyyy',
      decimalSeparator: ',',
      thousandsSeparator: '.',
      columns: {
        bookingDate: { kind: 'header', header: 'Data' },
        valueDate: null,
        amount: { mode: 'single', amount: { kind: 'letter', letter: 'C' } },
        description: { kind: 'header', header: 'Descrizione' },
        counterparty: null,
        reference: null,
      },
    };
    const read = readBankXlsx(bankXlsxBytes({ sheets: [{ name: 'Movimenti', rows: sheetRows }] }));
    if (!read.ok) throw new Error(read.error.message);
    const movements = readBankFileRows(profile, read.rows, { date1904: read.date1904 });
    expect(movements.ok && movements.movements.map((m) => [m.bookingDate, m.amount, m.remittance])).toEqual([
      ['2026-10-01', '1234.50', 'Bonifico'],
      ['2026-10-02', '-80.00', 'Canone =SOMMA(1)'],
    ]);
  });

  it('formule: vale il valore salvato; senza valore la cella lo dice (mai calcolata)', () => {
    const result = readBankXlsx(bankXlsxBytes({ sheets: [{ name: 'F', rows: [[{ formula: 'A2*2', value: 10 }, { formula: 'B9' }, { formula: '"a"&"b"', value: 'ab' }]] }] }));
    expect(result.ok && result.rows[0]).toEqual([{ kind: 'number', text: '10' }, { kind: 'formula_without_value', text: '' }, 'ab']);
  });

  it('sistema di date 1904 dichiarato dal file', () => {
    const result = readBankXlsx(bankXlsxBytes({ sheets: [{ name: 'A', rows: [['x']] }], date1904: true }));
    expect(result.ok && result.date1904).toBe(true);
  });

  it('archivio con descrittori dei dati (scritto in streaming) si legge', () => {
    const plain = bankXlsxBytes({ sheets: [{ name: 'A', rows: [['ciao']] }] });
    const files = unzipSync(plain);
    const parts: Uint8Array[] = [];
    const zip = new Zip((error, data) => {
      if (error) throw error;
      parts.push(data);
    });
    for (const [name, content] of Object.entries(files)) {
      const file = new ZipDeflate(name);
      zip.add(file);
      file.push(content, true);
    }
    zip.end();
    const streamed = Uint8Array.from(Buffer.concat(parts));
    const result = readBankXlsx(streamed);
    expect(result.ok && result.rows).toEqual([['ciao']]);
  });

  it('foglio inesistente ⇒ SHEET_NOT_FOUND con i fogli che ci sono', () => {
    const bytes = bankXlsxBytes({ sheets: [{ name: 'Movimenti', rows: sheetRows }] });
    const byName = readBankXlsx(bytes, { sheet: { kind: 'name', name: 'Estratto' } });
    expect(byName).toMatchObject({ ok: false, error: { code: 'SHEET_NOT_FOUND' }, sheets: ['Movimenti'] });
    expect(readBankXlsx(bytes, { sheet: { kind: 'index', index: 3 } })).toMatchObject({ ok: false, error: { code: 'SHEET_NOT_FOUND', details: { index: 3 } } });
  });

  it('macro: progetto VBA o cartella di lavoro con macro ⇒ XLSX_MACRO_FORBIDDEN', () => {
    const vba = bankXlsxBytes({ sheets: [{ name: 'A', rows: [['x']] }], extraParts: { 'xl/vbaProject.bin': new Uint8Array([1, 2, 3]) } });
    expect(readBankXlsx(vba)).toMatchObject({ ok: false, error: { code: 'XLSX_MACRO_FORBIDDEN' } });
    const xlsm = bankXlsxBytes({ sheets: [{ name: 'A', rows: [['x']] }], workbookContentType: 'application/vnd.ms-excel.sheet.macroEnabled.main+xml' });
    expect(readBankXlsx(xlsm)).toMatchObject({ ok: false, error: { code: 'XLSX_MACRO_FORBIDDEN' } });
  });

  it('archivio che si gonfia: dimensione dichiarata o rapporto oltre i tetti ⇒ XLSX_ZIP_BOMB, prima di decomprimere', () => {
    const bomb = bankXlsxBytes({ sheets: [{ name: 'A', rows: [['x']] }], extraParts: { 'xl/media/zeri.bin': new Uint8Array(5 * 1024 * 1024) } });
    expect(readBankXlsx(bomb)).toMatchObject({ ok: false, error: { code: 'XLSX_ZIP_BOMB' } });
  });

  it('intestazione che mente sulla dimensione: la decompressione si ferma ⇒ XLSX_ZIP_BOMB', () => {
    const rows = Array.from({ length: 200 }, (_, index) => [`riga ${index}`, index]);
    const honest = bankXlsxBytes({ sheets: [{ name: 'A', rows }] });
    const lying = lieAboutSize(honest, 'xl/worksheets/sheet1.xml', 100);
    expect(readBankXlsx(lying)).toMatchObject({ ok: false, error: { code: 'XLSX_ZIP_BOMB' } });
  });

  it('DOCTYPE in una parte ⇒ FILE_MALFORMED (nessuna entità esterna)', () => {
    const evil =
      '<?xml version="1.0"?><!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>&e;</t></is></c></row></sheetData></worksheet>';
    const bytes = bankXlsxBytes({ sheets: [{ name: 'A', rows: [['x']] }], extraParts: { 'xl/worksheets/sheet1.xml': evil } });
    expect(readBankXlsx(bytes)).toMatchObject({ ok: false, error: { code: 'FILE_MALFORMED' } });
  });

  it('non è un archivio, vecchio .xls, archivio rotto ⇒ FILE_MALFORMED; vuoto e troppo grande', () => {
    expect(readBankXlsx(strToU8('Data;Importo\n'))).toMatchObject({ ok: false, error: { code: 'FILE_MALFORMED' } });
    expect(readBankXlsx(Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1]))).toMatchObject({ ok: false, error: { code: 'FILE_MALFORMED' } });
    const broken = bankXlsxBytes({ sheets: [{ name: 'A', rows: [['x']] }] }).slice(0, 200);
    expect(readBankXlsx(broken)).toMatchObject({ ok: false, error: { code: 'FILE_MALFORMED' } });
    expect(readBankXlsx(zipSync({ 'a.txt': strToU8('x') }))).toMatchObject({ ok: false, error: { code: 'FILE_MALFORMED' } });
    expect(readBankXlsx(new Uint8Array(0))).toMatchObject({ ok: false, error: { code: 'FILE_EMPTY' } });
    expect(readBankXlsx(new Uint8Array(BANK_STATEMENT_MAX_BYTES + 1))).toMatchObject({ ok: false, error: { code: 'FILE_TOO_LARGE' } });
  });

  it('tetti di righe, colonne e caratteri per cella', () => {
    const wide = bankXlsxBytes({ sheets: [{ name: 'A', rows: [[...Array.from({ length: BANK_FILE_MAX_COLUMNS }, () => null), 'oltre']] }] });
    expect(readBankXlsx(wide)).toMatchObject({ ok: false, error: { code: 'TOO_MANY_COLUMNS' } });
    const far =
      '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
      `<row r="${BANK_FILE_MAX_ROWS + 1}"><c r="A${BANK_FILE_MAX_ROWS + 1}"><v>1</v></c></row></sheetData></worksheet>`;
    const tall = bankXlsxBytes({ sheets: [{ name: 'A', rows: [['x']] }], extraParts: { 'xl/worksheets/sheet1.xml': far } });
    expect(readBankXlsx(tall)).toMatchObject({ ok: false, error: { code: 'TOO_MANY_ROWS' } });
    const long = bankXlsxBytes({ sheets: [{ name: 'A', rows: [['x'.repeat(BANK_FILE_MAX_CELL_LENGTH + 1)]] }] });
    expect(readBankXlsx(long)).toMatchObject({ ok: false, error: { code: 'CELL_TOO_LONG', details: { row: 1, column: 'A' } } });
  });

  it('dettagli dell\'operazione lunghi (puntata 57, prompt 4): letti interi dal foglio, mai troncati', () => {
    // foglio in stile Intesa Sanpaolo, inventato: intestazioni dopo righe d'intestazione del conto, «Dettagli» oltre 140
    const details = `COD. DISP.: 0126111000123 ${'BONIFICO SEPA A VOSTRO FAVORE '.repeat(6)}SALDO FT 42 ORDINANTE ALFA SVILUPPO SRL`;
    expect(Array.from(details).length).toBeGreaterThan(200);
    const bytes = bankXlsxBytes({
      sheets: [
        {
          name: 'Lista movimenti',
          rows: [['Conto 1000/0001'], [], ['Data', 'Operazione', 'Dettagli', 'Importo'], [46329, 'Accredito bonifico istantaneo', details, 122], [46330, 'Pagamento POS', null, -9.9]],
        },
      ],
    });
    const raw = readBankXlsx(bytes);
    if (!raw.ok) throw new Error(raw.error.message);
    const profile: BankXlsxProfile = {
      format: 'xlsx',
      sheet: { kind: 'index', index: 1 },
      headerRow: 3,
      skipTop: 0,
      skipBottom: 0,
      dateFormat: 'dd/mm/yyyy',
      decimalSeparator: ',',
      thousandsSeparator: '.',
      columns: {
        bookingDate: { kind: 'header', header: 'Data' },
        valueDate: null,
        amount: { mode: 'single', amount: { kind: 'header', header: 'Importo' } },
        description: { kind: 'header', header: 'Operazione' },
        details: { kind: 'header', header: 'Dettagli' },
        counterparty: null,
        reference: null,
      },
    };
    const read = readBankFileRows(profile, raw.rows, { date1904: raw.date1904 });
    if (!read.ok) throw new Error(read.error.message);
    expect(read.movements.map((m) => [m.amount, m.remittance, m.details])).toEqual([
      ['122.00', 'Accredito bonifico istantaneo', details.trim()],
      ['-9.90', 'Pagamento POS', null],
    ]);
    // con la colonna nel riferimento (140 caratteri) il file non si legge, e lo dice
    const old = readBankFileRows({ ...profile, columns: { ...profile.columns, details: null, reference: { kind: 'header', header: 'Dettagli' } } }, raw.rows);
    expect(old).toMatchObject({ ok: false, error: { code: 'ROW_TEXT_TOO_LONG', details: { row: 4, column: 'C', field: 'reference' } } });
  });

  it('i codici d\'errore dei lettori sono quelli di core', () => {
    for (const code of ['FILE_TOO_LARGE', 'FILE_MALFORMED', 'XLSX_ZIP_BOMB', 'XLSX_MACRO_FORBIDDEN', 'SHEET_NOT_FOUND', 'TOO_MANY_ROWS', 'TOO_MANY_COLUMNS', 'ENCODING_INVALID']) {
      expect(BANK_FILE_ERROR_CODES).toContain(code);
    }
  });
});

describe('copie delle costanti nei contratti', () => {
  it('formati, separatori, codifiche, date, tetti e codici uguali a quelli di core', async () => {
    const contracts = await import('@iconweave/contracts');
    const core = await import('@iconweave/core');
    expect([...contracts.BANK_FILE_FORMATS]).toEqual([...core.BANK_FILE_FORMATS]);
    expect([...contracts.BANK_CSV_DELIMITERS]).toEqual([...core.BANK_CSV_DELIMITERS]);
    expect([...contracts.BANK_CSV_ENCODINGS]).toEqual([...core.BANK_CSV_ENCODINGS]);
    expect([...contracts.BANK_DATE_FORMATS]).toEqual([...core.BANK_DATE_FORMATS]);
    expect([...contracts.BANK_DECIMAL_SEPARATORS]).toEqual([...core.BANK_DECIMAL_SEPARATORS]);
    expect([...contracts.BANK_THOUSANDS_SEPARATORS]).toEqual([...core.BANK_THOUSANDS_SEPARATORS]);
    expect([...contracts.BANK_DECLARED_BALANCES]).toEqual([...core.BANK_DECLARED_BALANCES]);
    expect([...contracts.BANK_FILE_ERROR_REASONS_LIST]).toEqual([...core.BANK_FILE_ERROR_CODES]);
    expect([...contracts.BANK_STATEMENT_ERROR_REASONS]).toEqual([...core.CAMT_ERROR_CODES, ...core.BANK_FILE_ERROR_CODES]);
    expect([contracts.BANK_FILE_MAX_ROWS, contracts.BANK_FILE_MAX_COLUMNS, contracts.BANK_FILE_MAX_CELL_LENGTH, contracts.BANK_PREVIEW_ROWS]).toEqual([
      core.BANK_FILE_MAX_ROWS,
      core.BANK_FILE_MAX_COLUMNS,
      core.BANK_FILE_MAX_CELL_LENGTH,
      core.BANK_PREVIEW_ROWS,
    ]);
    expect([contracts.BANK_PROFILE_MAX_SKIP, contracts.BANK_PROFILE_MAX_HEADER_ROW, contracts.BANK_PROFILE_HEADER_MAX_LENGTH]).toEqual([
      core.BANK_PROFILE_MAX_SKIP,
      core.BANK_PROFILE_MAX_HEADER_ROW,
      core.BANK_PROFILE_HEADER_MAX_LENGTH,
    ]);
    // tetti dei testi dei movimenti, dettagli dell'operazione compresi (puntata 57, prompt 4)
    expect([contracts.BANK_REMITTANCE_MAX_LENGTH, contracts.BANK_DETAILS_MAX_LENGTH, contracts.BANK_COUNTERPARTY_MAX_LENGTH, contracts.BANK_REFERENCE_MAX_LENGTH]).toEqual([
      core.BANK_REMITTANCE_MAX_LENGTH,
      core.BANK_DETAILS_MAX_LENGTH,
      core.BANK_COUNTERPARTY_MAX_LENGTH,
      core.BANK_REFERENCE_MAX_LENGTH,
    ]);
    // conto PayPal e giroconti (puntata 56)
    expect([...contracts.BANK_ACTIVITY_COLUMNS]).toEqual([...core.BANK_ACTIVITY_COLUMNS]);
    expect([contracts.BANK_PROFILE_MAX_STATUSES, contracts.BANK_PROFILE_STATUS_MAX_LENGTH]).toEqual([core.BANK_PROFILE_MAX_STATUSES, core.BANK_PROFILE_STATUS_MAX_LENGTH]);
    expect([...contracts.BANK_FILE_SKIP_REASONS]).toEqual([...core.BANK_FILE_SKIP_REASONS]);
    expect(contracts.INTERNAL_TRANSFER_MAX_DAYS).toBe(core.INTERNAL_TRANSFER_MAX_DAYS);
    expect([...contracts.INTERNAL_TRANSFER_INVALID_REASONS]).toEqual([...core.INTERNAL_TRANSFER_INVALID_REASONS]);
    expect([...contracts.INTERNAL_TRANSFER_SCORE_REASONS]).toEqual([...core.INTERNAL_TRANSFER_SCORE_REASONS]);
    expect(String(contracts.BANK_PROVIDER_ACCOUNT_REF_PATTERN)).toBe('/^[A-Z0-9]{5,32}$/');
    for (let index = 0; index < 60; index += 1) {
      expect(contracts.bankColumnLetter(index)).toBe(core.columnLetter(index));
      expect(contracts.bankColumnIndex(core.columnLetter(index))).toBe(index);
    }
  });

  it('un profilo validato dallo schema dei contratti si legge con la regola di core', async () => {
    const { bankImportProfileConfigSchema } = await import('@iconweave/contracts');
    const { readBankFileRows } = await import('@iconweave/core');
    const profile = bankImportProfileConfigSchema.parse({
      format: 'csv',
      delimiter: ';',
      encoding: 'utf-8',
      headerRow: null,
      skipTop: 0,
      skipBottom: 0,
      dateFormat: 'yyyy-mm-dd',
      decimalSeparator: '.',
      thousandsSeparator: 'none',
      columns: {
        bookingDate: { kind: 'letter', letter: ' a ' },
        valueDate: null,
        amount: { mode: 'single', amount: { kind: 'letter', letter: 'b' } },
        description: null,
        counterparty: null,
        reference: null,
      },
    });
    const read = readBankCsv(bankCsvBytes([['2026-10-01', '-12.30']]), { delimiter: ';', encoding: 'utf-8' });
    expect(read.ok).toBe(true);
    const result = readBankFileRows(profile, read.ok ? read.rows : []);
    expect(result.ok && result.movements.map((m) => m.amount)).toEqual(['-12.30']);
  });

  it('profilo proposto per PayPal (italiano) sul rapporto con la struttura vera: 18 intestazioni, virgolette, BOM', async () => {
    const { BANK_PAYPAL_PRESETS, bankImportProfileConfigSchema } = await import('@iconweave/contracts');
    const { readBankFileRows, checkBankFileBalances } = await import('@iconweave/core');
    const { paypalActivitySampleRowsIt } = await import('../../src/testing/index.js');
    const profile = bankImportProfileConfigSchema.parse(BANK_PAYPAL_PRESETS.it);
    // tutte le celle tra virgolette, come nel file vero
    const text = '\uFEFF' + paypalActivitySampleRowsIt().map((row) => row.map((cell) => `"${cell.replace(/"/g, '""')}"`).join(',')).join('\r\n') + '\r\n';
    const detected = detectBankCsvOptions(new TextEncoder().encode(text));
    expect(detected).toMatchObject({ delimiter: ',', encoding: 'utf-8' });
    const read = readBankCsv(new TextEncoder().encode(text), { delimiter: ',', encoding: 'utf-8' });
    if (!read.ok) throw new Error(read.error.message);
    expect(read.rows[0]?.[5]).toBe('Lordo ');
    const result = readBankFileRows(profile, read.rows);
    if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
    expect(result.movements).toHaveLength(14);
    expect(result.skipped).toEqual({ reasons: { FOREIGN_CURRENCY_CONVERTED: 8 }, statuses: {} });
    expect(result.fileBalances).toEqual({ openingBalance: '0.00', closingBalance: '0.00' });
    expect(checkBankFileBalances(result.movements, null, null, result.fileBalances).ok).toBe(true);
    const converted = result.movements.filter((m) => m.originalCurrency !== null).map((m) => [m.providerTransactionId, m.amount, m.originalAmount, m.counterpartyName]);
    expect(converted).toEqual([
      ['FAKE0000000000006', '-66.70', '-75.49', 'Fornitore Due'],
      ['FAKE0000000000008', '-18.00', '-20.00', 'Fornitore Sei'],
      ['FAKE0000000000009', '46.64', '52.58', 'Fornitore Due'],
      ['FAKE0000000000011', '0.42', '0.47', 'Fornitore Sette'],
    ]);
  });
});
