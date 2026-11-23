// Estratti conto in CSV ed Excel (XLSX) letti con un profilo scritto dal proprietario (puntata 56). Le colonne cambiano
// da banca a banca: il profilo dice dove stanno data, importo, causale… e come sono scritte. Regola pura e
// deterministica, senza dipendenze: i file li leggono i lettori sicuri di `@iconweave/integrations`
// (`documents/bank-csv.ts`, `documents/bank-xlsx.ts`), che passano qui le righe grezze; qui solo la lettura delle righe
// con il profilo, i saldi facoltativi e il periodo. La deduplica è quella del CAMT.053 senza `AcctSvcrRef`
// (`bankDedupKeys`: impronta SHA-256 dei campi con un ordinale), così un file CSV ricaricato non duplica nulla.
//
// Scelte:
// - righe numerate da 1 come nel file (un record CSV è una riga, anche se una cella va a capo; in Excel il numero della
//   riga del foglio); colonne con le lettere di Excel (A, B, … BH);
// - inizio dei movimenti: dopo la riga delle intestazioni (se c'è) e dopo `skipTop` righe ancora; in fondo si tolgono le
//   righe del tutto vuote e poi `skipBottom` righe; le righe del tutto vuote in mezzo si ignorano;
// - una riga che non si legge ferma tutto il caricamento: l'errore dice riga, colonna e campo;
// - importi in centesimi esatti (`bigint`), mai in virgola mobile; le celle numero di Excel (testo della cella, punto
//   decimale, anche con esponente) si leggono esatte e si portano al centesimo solo se la differenza è rumore della
//   virgola mobile (al più un milionesimo), altrimenti l'importo non è valido;
// - date in uno dei formati ammessi, controllate (31/02 non esiste); le celle numero di Excel nelle colonne delle date
//   sono date seriali di Excel (sistema 1900, o 1904 se il file lo dichiara);
// - dare e avere: due colonne con l'importo senza segno; vale la colonna (il dare è un'uscita), uno zero conta come
//   cella vuota, esattamente una delle due piena per riga;
// - i testi (causale, controparte, riferimento) restano testo letterale anche se cominciano con `=`, `+`, `-`, `@`: non
//   si calcola nulla, si toglie solo ciò che `cleanBankText` toglie (caratteri di controllo, spazi ripetuti).
import { centsToAmount, cleanBankText, BANK_COUNTERPARTY_MAX_LENGTH, BANK_REFERENCE_MAX_LENGTH, BANK_REMITTANCE_MAX_LENGTH, type BankEntry } from './camt053-rules.js';

export const BANK_FILE_FORMATS = ['csv', 'xlsx'] as const;
export type BankFileFormat = (typeof BANK_FILE_FORMATS)[number];

export const BANK_CSV_DELIMITERS = [';', ',', '\t', '|'] as const;
export type BankCsvDelimiter = (typeof BANK_CSV_DELIMITERS)[number];

export const BANK_CSV_ENCODINGS = ['utf-8', 'windows-1252', 'iso-8859-1'] as const;
export type BankCsvEncoding = (typeof BANK_CSV_ENCODINGS)[number];

/** Formati della data (elenco chiuso). `excel_serial`: numero dei giorni di Excel (per esempio 46327). */
export const BANK_DATE_FORMATS = ['dd/mm/yyyy', 'dd-mm-yyyy', 'dd.mm.yyyy', 'yyyy-mm-dd', 'dd/mm/yy', 'excel_serial'] as const;
export type BankDateFormat = (typeof BANK_DATE_FORMATS)[number];

export const BANK_DECIMAL_SEPARATORS = [',', '.'] as const;
export type BankDecimalSeparator = (typeof BANK_DECIMAL_SEPARATORS)[number];

/** Separatore delle migliaia: nessuno, punto, virgola, spazio (anche quello non divisibile), apostrofo. */
export const BANK_THOUSANDS_SEPARATORS = ['none', '.', ',', ' ', "'"] as const;
export type BankThousandsSeparator = (typeof BANK_THOUSANDS_SEPARATORS)[number];

/** Tetti dei file CSV ed Excel (oltre a `BANK_STATEMENT_MAX_BYTES`). */
export const BANK_FILE_MAX_ROWS = 20_000;
export const BANK_FILE_MAX_COLUMNS = 60;
export const BANK_FILE_MAX_CELL_LENGTH = 2000;
/** Tetti dell'archivio XLSX: contenuti decompressi in tutto, rapporto di compressione, voci dell'archivio. */
export const BANK_XLSX_MAX_UNCOMPRESSED_BYTES = 50 * 1024 * 1024;
export const BANK_XLSX_MAX_COMPRESSION_RATIO = 200;
export const BANK_XLSX_MAX_ENTRIES = 1000;
/** Righe grezze e movimenti mostrati dall'anteprima. */
export const BANK_PREVIEW_ROWS = 20;
/** Tetti del profilo. */
export const BANK_PROFILE_MAX_SKIP = 100;
export const BANK_PROFILE_MAX_HEADER_ROW = 100;
export const BANK_PROFILE_HEADER_MAX_LENGTH = 120;

/** Motivi del rifiuto di un file CSV o Excel (in `reason` della risposta 422 `BANK_STATEMENT_INVALID`). */
export const BANK_FILE_ERROR_CODES = [
  'FILE_EMPTY',
  'FILE_TOO_LARGE',
  'FILE_MALFORMED',
  'ENCODING_INVALID',
  'XLSX_ZIP_BOMB',
  'XLSX_MACRO_FORBIDDEN',
  'SHEET_NOT_FOUND',
  'TOO_MANY_ROWS',
  'TOO_MANY_COLUMNS',
  'CELL_TOO_LONG',
  'HEADER_ROW_MISSING',
  'COLUMN_MISSING',
  'COLUMN_AMBIGUOUS',
  'ROWS_EMPTY',
  'ROW_DATE_INVALID',
  'ROW_AMOUNT_INVALID',
  'ROW_AMOUNT_ZERO',
  'ROW_BOTH_DEBIT_CREDIT',
  'ROW_NO_AMOUNT',
  'ROW_FORMULA_WITHOUT_VALUE',
  'BALANCE_MISMATCH',
] as const;
export type BankFileErrorCode = (typeof BANK_FILE_ERROR_CODES)[number];

/** Dettagli del rifiuto: riga (da 1), colonna (lettera), campo del profilo, valori dei saldi; mai il contenuto delle celle. */
export type BankFileErrorDetails = Readonly<Record<string, string | number>>;

export interface BankFileError {
  code: BankFileErrorCode;
  message: string;
  details: BankFileErrorDetails;
}

export const bankFileError = (code: BankFileErrorCode, message: string, details: BankFileErrorDetails = {}): BankFileError => ({
  code,
  message,
  details,
});

// ---------------------------------------------------------------------------------------------------------------
// Profilo
// ---------------------------------------------------------------------------------------------------------------

/** Colonna indicata per intestazione (testo della riga delle intestazioni) o per lettera (A, B, … BH). */
export type BankColumnRef = { kind: 'header'; header: string } | { kind: 'letter'; letter: string };

export type BankAmountColumns =
  | { mode: 'single'; amount: BankColumnRef }
  | { mode: 'debit_credit'; debit: BankColumnRef; credit: BankColumnRef };

export interface BankProfileColumns {
  bookingDate: BankColumnRef;
  valueDate: BankColumnRef | null;
  amount: BankAmountColumns;
  description: BankColumnRef | null;
  counterparty: BankColumnRef | null;
  reference: BankColumnRef | null;
}

interface BankProfileCommon {
  /** Riga delle intestazioni (da 1), o null se il file non ne ha. */
  headerRow: number | null;
  /** Righe da saltare dopo l'intestazione (o dall'inizio, senza intestazione) prima dei movimenti. */
  skipTop: number;
  /** Righe da saltare in fondo, dopo aver tolto quelle del tutto vuote. */
  skipBottom: number;
  dateFormat: BankDateFormat;
  decimalSeparator: BankDecimalSeparator;
  thousandsSeparator: BankThousandsSeparator;
  columns: BankProfileColumns;
}

export type BankSheetSelector = { kind: 'index'; index: number } | { kind: 'name'; name: string };

export interface BankCsvProfile extends BankProfileCommon {
  format: 'csv';
  delimiter: BankCsvDelimiter;
  encoding: BankCsvEncoding;
}

export interface BankXlsxProfile extends BankProfileCommon {
  format: 'xlsx';
  sheet: BankSheetSelector;
}

export type BankImportProfileConfig = BankCsvProfile | BankXlsxProfile;

// ---------------------------------------------------------------------------------------------------------------
// Righe grezze
// ---------------------------------------------------------------------------------------------------------------

/**
 * Cella di un foglio Excel che non è testo: un numero (testo della cella come lo scrive Excel, punto decimale) o una
 * formula senza valore calcolato (Excel salva sempre il valore; un file che non lo ha non si legge: le formule non si
 * calcolano mai).
 */
export interface BankSheetCell {
  kind: 'number' | 'formula_without_value';
  text: string;
}

/** Cella grezza: testo (CSV, celle di testo di Excel) o cella di Excel con il suo tipo. */
export type BankRawCell = string | BankSheetCell;
export type BankRawRow = readonly BankRawCell[];

export const rawCellText = (cell: BankRawCell | undefined): string => (cell === undefined ? '' : typeof cell === 'string' ? cell : cell.text);

const isBlank = (cell: BankRawCell | undefined): boolean =>
  cell === undefined || (typeof cell === 'string' ? cell.trim() === '' : cell.kind === 'number' && cell.text.trim() === '');

const rowIsBlank = (row: BankRawRow | undefined): boolean => row === undefined || row.every((cell) => isBlank(cell));

/** Lettera della colonna (da 0): 0 ⇒ A, 25 ⇒ Z, 26 ⇒ AA. */
export function columnLetter(index: number): string {
  let n = index + 1;
  let letters = '';
  while (n > 0) {
    const rest = (n - 1) % 26;
    letters = String.fromCharCode(65 + rest) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

/** Indice (da 0) di una lettera di colonna (`A` ⇒ 0, `BH` ⇒ 59); null se non è una lettera valida. */
export function columnIndex(letter: string): number | null {
  const text = letter.trim().toUpperCase();
  if (!/^[A-Z]{1,3}$/.test(text)) return null;
  let index = 0;
  for (const char of text) index = index * 26 + (char.charCodeAt(0) - 64);
  return index - 1;
}

/** Testo di un'intestazione per il confronto: spazi ripetuti ridotti, maiuscole e minuscole uguali. */
export const normalizeHeader = (value: string): string => value.replace(/\s+/gu, ' ').trim().toLocaleLowerCase('it');

// ---------------------------------------------------------------------------------------------------------------
// Importi e date
// ---------------------------------------------------------------------------------------------------------------

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Importo scritto come testo ⇒ centesimi col segno; null se non è un numero valido. Segno `+` o `-` solo in testa e solo
 * se il resto è un numero; simbolo `€` (o `EUR`) ammesso in testa o in coda; separatore delle migliaia solo a gruppi di
 * tre cifre; al più due decimali significativi (gli altri, se ci sono, zero); al più 12 cifre intere.
 */
export function parseBankAmountText(raw: string, decimal: BankDecimalSeparator, thousands: BankThousandsSeparator): bigint | null {
  let text = raw.replace(/[  ]/g, ' ').trim();
  let negative = false;
  const signed = text.startsWith('-') || text.startsWith('+');
  if (signed) {
    negative = text.startsWith('-');
    text = text.slice(1).trim();
  }
  const withoutCurrency = text.replace(/^(?:€|EUR)\s*/i, '').replace(/\s*(?:€|EUR)$/i, '');
  const hadCurrency = withoutCurrency !== text;
  text = withoutCurrency;
  // «€ -12,30»: il segno dopo il simbolo, solo se in testa non ce n'era già uno
  if (hadCurrency && !signed && (text.startsWith('-') || text.startsWith('+'))) {
    negative = text.startsWith('-');
    text = text.slice(1).trim();
  }
  if (thousands === decimal) return null;
  const dec = escape(decimal);
  const plain = new RegExp(`^(\\d+)(?:${dec}(\\d{1,5}))?$`);
  const grouped = thousands === 'none' ? null : new RegExp(`^(\\d{1,3}(?:${thousands === ' ' ? ' ' : escape(thousands)}\\d{3})+)(?:${dec}(\\d{1,5}))?$`);
  const match = plain.exec(text) ?? grouped?.exec(text) ?? null;
  if (!match) return null;
  const integer = (match[1] as string).replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  const fraction = (match[2] ?? '').padEnd(5, '0');
  if (fraction.slice(2) !== '000' || integer.length > 12) return null;
  const cents = BigInt(integer) * 100n + BigInt(fraction.slice(0, 2));
  return negative ? -cents : cents;
}

/**
 * Numero di una cella di Excel (punto decimale, anche con esponente, come `1234.5`, `-0.3`, `1.5E-2`) ⇒ centesimi.
 * Calcolo esatto sui decimali scritti; arrotondamento al centesimo solo se lo scarto è al più un milionesimo (rumore
 * della virgola mobile, come `12.300000000000001`); altrimenti null.
 */
export function parseExcelNumberToCents(raw: string): bigint | null {
  const match = /^([+-]?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d{1,3}))?$/.exec(raw.trim());
  if (!match) return null;
  const digits = `${match[2]}${match[3] ?? ''}`.replace(/^0+(?=\d)/, '');
  const exponent = Number(match[4] ?? '0') - (match[3]?.length ?? 0);
  // valore = digits × 10^exponent; in unità di 1e-8 (otto decimali bastano a riconoscere il rumore)
  const shift = exponent + 8;
  if (digits.length + shift > 40) return null;
  let units: bigint;
  if (shift >= 0) units = BigInt(digits) * 10n ** BigInt(shift);
  else {
    const divisor = 10n ** BigInt(-shift);
    const value = BigInt(digits);
    units = value / divisor + ((value % divisor) * 2n >= divisor ? 1n : 0n);
  }
  const cents = (units + 500_000n) / 1_000_000n;
  const diff = units - cents * 1_000_000n;
  if (diff > 100n || diff < -100n) return null;
  if (cents >= 10n ** 14n) return null;
  return match[1] === '-' ? -cents : cents;
}

const DATE_PATTERNS: Readonly<Record<Exclude<BankDateFormat, 'excel_serial'>, RegExp>> = {
  'dd/mm/yyyy': /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/,
  'dd-mm-yyyy': /^(\d{1,2})-(\d{1,2})-(\d{4})$/,
  'dd.mm.yyyy': /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/,
  'yyyy-mm-dd': /^(\d{4})-(\d{1,2})-(\d{1,2})$/,
  'dd/mm/yy': /^(\d{1,2})\/(\d{1,2})\/(\d{2})$/,
};

function isoDate(year: number, month: number, day: number): string | null {
  if (year < 1900 || year > 2099 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

/**
 * Data seriale di Excel ⇒ giorno ISO. Sistema 1900: il giorno 1 è l'1/1/1900 e il 60 è il 29/2/1900, che non esiste
 * (errore storico di Excel): rifiutato. Sistema 1904: il giorno 0 è l'1/1/1904. La parte decimale (l'ora) si ignora.
 */
export function excelSerialToDate(serial: number, date1904 = false): string | null {
  if (!Number.isFinite(serial) || serial < 0) return null;
  const days = Math.floor(serial);
  let epoch: number;
  if (date1904) epoch = Date.UTC(1904, 0, 1);
  else {
    if (days < 1 || days === 60) return null;
    epoch = days < 60 ? Date.UTC(1899, 11, 31) : Date.UTC(1899, 11, 30);
  }
  const date = new Date(epoch + days * 86_400_000);
  return isoDate(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

/**
 * Data scritta come testo nel formato del profilo ⇒ giorno ISO; null se non valida. Un'ora dopo la data (`10:30` o
 * `10:30:00`, separata da spazio o `T`) si ammette e si ignora. Con `dd/mm/yy` l'anno è 20yy.
 */
export function parseBankDateText(raw: string, format: BankDateFormat, date1904 = false): string | null {
  const text = raw.trim().replace(/(?:[ T]\d{1,2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?)$/, '');
  if (format === 'excel_serial') {
    if (!/^\d{1,7}(?:\.\d+)?$/.test(text)) return null;
    return excelSerialToDate(Number(text), date1904);
  }
  const match = DATE_PATTERNS[format].exec(text);
  if (!match) return null;
  const [a, b, c] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (format === 'yyyy-mm-dd') return isoDate(a, b, c);
  return isoDate(format === 'dd/mm/yy' ? 2000 + c : c, b, a);
}

// ---------------------------------------------------------------------------------------------------------------
// Lettura delle righe con il profilo
// ---------------------------------------------------------------------------------------------------------------

/** Movimento letto da un file con il profilo: la forma dei movimenti CAMT.053 più la riga del file. */
export interface BankFileMovement extends BankEntry {
  row: number;
}

export type BankFileRowsResult =
  | { ok: true; movements: BankFileMovement[]; periodFrom: string; periodTo: string; dataRows: number }
  | { ok: false; error: BankFileError };

type FieldName = 'bookingDate' | 'valueDate' | 'amount' | 'debit' | 'credit' | 'description' | 'counterparty' | 'reference';

const FIELD_WORDS: Readonly<Record<FieldName, string>> = {
  bookingDate: 'data contabile',
  valueDate: 'data valuta',
  amount: 'importo',
  debit: 'dare',
  credit: 'avere',
  description: 'causale',
  counterparty: 'controparte',
  reference: 'riferimento',
};

export class BankFileRowError extends Error {
  constructor(readonly error: BankFileError) {
    super(error.message);
    this.name = 'BankFileRowError';
  }
}

const rowFail = (code: BankFileErrorCode, message: string, details: BankFileErrorDetails): never => {
  throw new BankFileRowError(bankFileError(code, message, details));
};

function resolveColumn(ref: BankColumnRef, field: FieldName, header: BankRawRow | null, headerRow: number | null): number {
  if (ref.kind === 'letter') {
    const index = columnIndex(ref.letter);
    if (index === null || index >= BANK_FILE_MAX_COLUMNS) {
      return rowFail('COLUMN_MISSING', `La colonna ${ref.letter.slice(0, 3)} (${FIELD_WORDS[field]}) non esiste.`, { field, column: ref.letter.slice(0, 3) });
    }
    return index;
  }
  if (header === null || headerRow === null) {
    return rowFail('HEADER_ROW_MISSING', `La colonna della ${FIELD_WORDS[field]} è indicata per intestazione, ma il file non ha la riga delle intestazioni indicata.`, {
      field,
      ...(headerRow === null ? {} : { row: headerRow }),
    });
  }
  const wanted = normalizeHeader(ref.header);
  const found = header.map((cell, index) => (normalizeHeader(rawCellText(cell)) === wanted ? index : -1)).filter((index) => index >= 0);
  if (found.length === 0) {
    return rowFail('COLUMN_MISSING', `Nella riga ${headerRow} non c'è l'intestazione «${ref.header.slice(0, 60)}» (${FIELD_WORDS[field]}).`, {
      field,
      row: headerRow,
      header: ref.header.slice(0, 60),
    });
  }
  if (found.length > 1) {
    return rowFail('COLUMN_AMBIGUOUS', `Nella riga ${headerRow} l'intestazione «${ref.header.slice(0, 60)}» compare più volte: indica la colonna per lettera.`, {
      field,
      row: headerRow,
      header: ref.header.slice(0, 60),
    });
  }
  return found[0] as number;
}

interface CellContext {
  row: number;
  column: number;
  field: FieldName;
}

const where = (context: CellContext): BankFileErrorDetails => ({ row: context.row, column: columnLetter(context.column), field: context.field });

function checkComputed(cell: BankRawCell | undefined, context: CellContext): void {
  if (cell !== undefined && typeof cell !== 'string' && cell.kind === 'formula_without_value') {
    rowFail(
      'ROW_FORMULA_WITHOUT_VALUE',
      `Riga ${context.row}, colonna ${columnLetter(context.column)} (${FIELD_WORDS[context.field]}): la cella è una formula senza valore salvato. Apri il file in Excel e salvalo di nuovo.`,
      where(context),
    );
  }
}

function readDate(cell: BankRawCell | undefined, profile: BankImportProfileConfig, date1904: boolean, context: CellContext, required: boolean): string | null {
  checkComputed(cell, context);
  if (isBlank(cell)) {
    if (!required) return null;
    return rowFail('ROW_DATE_INVALID', `Riga ${context.row}, colonna ${columnLetter(context.column)}: manca la ${FIELD_WORDS[context.field]}.`, where(context));
  }
  const parsed =
    typeof cell === 'object' && cell.kind === 'number'
      ? /^\d{1,7}(?:\.\d+)?$/.test(cell.text.trim())
        ? excelSerialToDate(Number(cell.text), date1904)
        : null
      : parseBankDateText(rawCellText(cell), profile.dateFormat, date1904);
  if (parsed === null) {
    return rowFail(
      'ROW_DATE_INVALID',
      `Riga ${context.row}, colonna ${columnLetter(context.column)}: la ${FIELD_WORDS[context.field]} non è una data valida nel formato ${profile.dateFormat}.`,
      where(context),
    );
  }
  return parsed;
}

/** Importo di una cella (null se vuota); cella non leggibile ⇒ errore della riga. */
function readAmount(cell: BankRawCell | undefined, profile: BankImportProfileConfig, context: CellContext): bigint | null {
  checkComputed(cell, context);
  if (isBlank(cell)) return null;
  const cents =
    typeof cell === 'object' && cell.kind === 'number'
      ? parseExcelNumberToCents(cell.text)
      : parseBankAmountText(rawCellText(cell), profile.decimalSeparator, profile.thousandsSeparator);
  if (cents === null) {
    return rowFail(
      'ROW_AMOUNT_INVALID',
      `Riga ${context.row}, colonna ${columnLetter(context.column)} (${FIELD_WORDS[context.field]}): l'importo non è un numero valido con i separatori del profilo.`,
      where(context),
    );
  }
  return cents;
}

function readText(cell: BankRawCell | undefined, max: number, context: CellContext): string | null {
  checkComputed(cell, context);
  return cleanBankText(rawCellText(cell), max);
}

/**
 * Righe grezze ⇒ movimenti, con il profilo. Mai un'eccezione: l'esito dice il motivo (`BankFileErrorCode`) e dove.
 * `date1904`: il file Excel usa il sistema di date 1904 (lo dichiara il file).
 */
export function readBankFileRows(profile: BankImportProfileConfig, rows: readonly BankRawRow[], options: { date1904?: boolean } = {}): BankFileRowsResult {
  try {
    return { ok: true, ...mapRows(profile, rows, options.date1904 ?? false) };
  } catch (error) {
    if (error instanceof BankFileRowError) return { ok: false, error: error.error };
    throw error;
  }
}

function mapRows(profile: BankImportProfileConfig, rows: readonly BankRawRow[], date1904: boolean) {
  if (rows.length > BANK_FILE_MAX_ROWS) {
    rowFail('TOO_MANY_ROWS', `Il file ha ${rows.length} righe: al più ${BANK_FILE_MAX_ROWS}.`, { rows: rows.length, max: BANK_FILE_MAX_ROWS });
  }
  const header = profile.headerRow === null ? null : (rows[profile.headerRow - 1] ?? null);
  if (profile.headerRow !== null && (header === null || rowIsBlank(header))) {
    rowFail('HEADER_ROW_MISSING', `La riga ${profile.headerRow}, indicata come riga delle intestazioni, è vuota o non c'è.`, { row: profile.headerRow });
  }
  const { columns } = profile;
  const at = (ref: BankColumnRef, field: FieldName) => resolveColumn(ref, field, header, profile.headerRow);
  const bookingColumn = at(columns.bookingDate, 'bookingDate');
  const valueColumn = columns.valueDate ? at(columns.valueDate, 'valueDate') : null;
  const amountColumns =
    columns.amount.mode === 'single'
      ? { mode: 'single' as const, amount: at(columns.amount.amount, 'amount') }
      : { mode: 'debit_credit' as const, debit: at(columns.amount.debit, 'debit'), credit: at(columns.amount.credit, 'credit') };
  const descriptionColumn = columns.description ? at(columns.description, 'description') : null;
  const counterpartyColumn = columns.counterparty ? at(columns.counterparty, 'counterparty') : null;
  const referenceColumn = columns.reference ? at(columns.reference, 'reference') : null;

  const start = (profile.headerRow ?? 0) + profile.skipTop;
  let end = rows.length;
  while (end > start && rowIsBlank(rows[end - 1])) end -= 1;
  end -= profile.skipBottom;

  const movements: BankFileMovement[] = [];
  let dataRows = 0;
  for (let index = start; index < end; index += 1) {
    const row = rows[index] ?? [];
    if (rowIsBlank(row)) continue;
    dataRows += 1;
    const number = index + 1;
    const cell = (column: number) => row[column];
    const context = (column: number, field: FieldName): CellContext => ({ row: number, column, field });
    const bookingDate = readDate(cell(bookingColumn), profile, date1904, context(bookingColumn, 'bookingDate'), true) as string;
    const valueDate = valueColumn === null ? null : readDate(cell(valueColumn), profile, date1904, context(valueColumn, 'valueDate'), false);
    let cents: bigint;
    if (amountColumns.mode === 'single') {
      const amount = readAmount(cell(amountColumns.amount), profile, context(amountColumns.amount, 'amount'));
      if (amount === null) {
        rowFail('ROW_NO_AMOUNT', `Riga ${number}, colonna ${columnLetter(amountColumns.amount)}: manca l'importo.`, where(context(amountColumns.amount, 'amount')));
      }
      if (amount === 0n) {
        rowFail('ROW_AMOUNT_ZERO', `Riga ${number}, colonna ${columnLetter(amountColumns.amount)}: importo zero, non è un movimento.`, where(context(amountColumns.amount, 'amount')));
      }
      cents = amount as bigint;
    } else {
      const debit = readAmount(cell(amountColumns.debit), profile, context(amountColumns.debit, 'debit'));
      const credit = readAmount(cell(amountColumns.credit), profile, context(amountColumns.credit, 'credit'));
      const debitFull = debit !== null && debit !== 0n;
      const creditFull = credit !== null && credit !== 0n;
      if (debitFull && creditFull) {
        rowFail('ROW_BOTH_DEBIT_CREDIT', `Riga ${number}: dare e avere sono pieni entrambi, deve esserlo uno solo.`, {
          row: number,
          column: `${columnLetter(amountColumns.debit)}+${columnLetter(amountColumns.credit)}`,
          field: 'amount',
        });
      }
      if (!debitFull && !creditFull) {
        rowFail('ROW_NO_AMOUNT', `Riga ${number}: dare e avere sono vuoti (o zero), deve esserne pieno uno.`, {
          row: number,
          column: `${columnLetter(amountColumns.debit)}+${columnLetter(amountColumns.credit)}`,
          field: 'amount',
        });
      }
      const magnitude = (debitFull ? (debit as bigint) : (credit as bigint));
      const absolute = magnitude < 0n ? -magnitude : magnitude;
      cents = debitFull ? -absolute : absolute;
    }
    movements.push({
      row: number,
      position: movements.length,
      bookingDate,
      valueDate,
      amount: centsToAmount(cents),
      amountCents: cents,
      currency: 'EUR',
      reversal: false,
      batchCount: 1,
      counterpartyName: counterpartyColumn === null ? null : readText(cell(counterpartyColumn), BANK_COUNTERPARTY_MAX_LENGTH, context(counterpartyColumn, 'counterparty')),
      counterpartyIban: null,
      remittance: descriptionColumn === null ? null : readText(cell(descriptionColumn), BANK_REMITTANCE_MAX_LENGTH, context(descriptionColumn, 'description')),
      creditorReference: null,
      accountServicerRef: null,
      endToEndId: null,
      transactionId: referenceColumn === null ? null : readText(cell(referenceColumn), BANK_REFERENCE_MAX_LENGTH, context(referenceColumn, 'reference')),
      bankTransactionCode: null,
    });
  }
  if (movements.length === 0) {
    rowFail('ROWS_EMPTY', 'Con questo profilo il file non contiene movimenti: controlla la riga delle intestazioni e le righe da saltare.', {
      firstRow: start + 1,
    });
  }
  const dates = movements.map((movement) => movement.bookingDate).sort();
  return { movements, periodFrom: dates[0] as string, periodTo: dates[dates.length - 1] as string, dataRows };
}

// ---------------------------------------------------------------------------------------------------------------
// Saldi facoltativi
// ---------------------------------------------------------------------------------------------------------------

export const BANK_DECLARED_BALANCES = ['opening', 'closing', 'both'] as const;
export type BankDeclaredBalances = (typeof BANK_DECLARED_BALANCES)[number];

export type BankFileBalancesResult =
  | { ok: true; openingBalance: string | null; closingBalance: string | null; declared: BankDeclaredBalances | null; movementsTotal: string }
  | { ok: false; error: BankFileError };

/**
 * Saldi di un file CSV o Excel (che non ne porta di certi): quelli scritti dal proprietario, se ci sono. Nessuno ⇒ il
 * caricamento resta senza saldi. Uno solo ⇒ l'altro si ricava dai movimenti. Tutti e due ⇒ iniziale + movimenti =
 * finale al centesimo, altrimenti `BALANCE_MISMATCH` con i quattro valori. Saldi in centesimi col segno.
 */
export function checkBankFileBalances(movements: readonly BankEntry[], opening: bigint | null, closing: bigint | null): BankFileBalancesResult {
  const total = movements.reduce((sum, movement) => sum + movement.amountCents, 0n);
  const movementsTotal = centsToAmount(total);
  if (opening === null && closing === null) return { ok: true, openingBalance: null, closingBalance: null, declared: null, movementsTotal };
  if (opening !== null && closing !== null) {
    if (opening + total !== closing) {
      return {
        ok: false,
        error: bankFileError('BALANCE_MISMATCH', 'I saldi non tornano: saldo iniziale più movimenti non dà il saldo finale indicato.', {
          openingBalance: centsToAmount(opening),
          movementsTotal,
          closingBalance: centsToAmount(closing),
          expectedClosing: centsToAmount(opening + total),
        }),
      };
    }
    return { ok: true, openingBalance: centsToAmount(opening), closingBalance: centsToAmount(closing), declared: 'both', movementsTotal };
  }
  if (opening !== null) return { ok: true, openingBalance: centsToAmount(opening), closingBalance: centsToAmount(opening + total), declared: 'opening', movementsTotal };
  const finalBalance = closing as bigint;
  return { ok: true, openingBalance: centsToAmount(finalBalance - total), closingBalance: centsToAmount(finalBalance), declared: 'closing', movementsTotal };
}
