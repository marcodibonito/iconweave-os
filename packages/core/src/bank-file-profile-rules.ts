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
// - i testi (causale, dettagli, controparte, riferimento) restano testo letterale anche se cominciano con `=`, `+`, `-`,
//   `@`: non si calcola nulla, si toglie solo ciò che `normalizeBankText` toglie (caratteri di controllo, spazi ripetuti);
// - un testo non si tronca mai (puntata 57, prompt 4): oltre il tetto del suo campo la riga non si legge
//   (`ROW_TEXT_TOO_LONG` con riga, colonna, campo, tetto e lunghezza). I dettagli dell'operazione (`details`, la colonna
//   lunga di molte banche) arrivano a `BANK_DETAILS_MAX_LENGTH` caratteri e non entrano nella chiave di deduplica: lo
//   stesso file letto con o senza la colonna dei dettagli riconosce gli stessi movimenti.
import {
  amountToCents,
  centsToAmount,
  normalizeBankText,
  BANK_COUNTERPARTY_MAX_LENGTH,
  BANK_DETAILS_MAX_LENGTH,
  BANK_REFERENCE_MAX_LENGTH,
  BANK_REMITTANCE_MAX_LENGTH,
  type BankEntry,
} from './camt053-rules.js';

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
  // attività di PayPal e file con le colonne facoltative della forma 2 (puntata 56, conto PayPal)
  'ROW_TIME_INVALID',
  'ROW_CURRENCY_INVALID',
  'ROW_NET_MISMATCH',
  'ROW_TRANSACTION_ID_MISSING',
  'ROW_TRANSACTION_ID_DUPLICATE',
  'ROW_BALANCE_INVALID',
  'RUNNING_BALANCE_MISMATCH',
  // testo oltre il tetto del suo campo: mai troncato (puntata 57, prompt 4)
  'ROW_TEXT_TOO_LONG',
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
  /**
   * Dettagli dell'operazione (puntata 57, prompt 4): la colonna lunga con la causale vera, fino a
   * `BANK_DETAILS_MAX_LENGTH` caratteri. Facoltativa: un profilo salvato prima non la ha e si legge come sempre.
   */
  details?: BankColumnRef | null;
  counterparty: BankColumnRef | null;
  reference: BankColumnRef | null;
  // Forma 2 (conto PayPal): colonne facoltative. Un profilo salvato prima non le ha e si legge come sempre; basta una di
  // queste per leggere il file come un rapporto delle attività (`readBankFileRows`, modo «attività»).
  /** Ora dell'operazione (`10:30` o `10:30:00`): ordina le righe dello stesso giorno. */
  time?: BankColumnRef | null;
  /** Commissione col segno (PayPal: negativa): diversa da zero ⇒ un movimento a sé collegato al lordo. */
  fee?: BankColumnRef | null;
  /** Netto: se c'è, deve essere lordo + commissione. */
  net?: BankColumnRef | null;
  /** Stato: entrano solo le righe con uno stato di `completedStatuses`. */
  status?: BankColumnRef | null;
  /** Tipo dell'operazione (testo del fornitore, conservato). */
  type?: BankColumnRef | null;
  /** Valuta (codice di tre lettere): i movimenti sono solo in euro. */
  currency?: BankColumnRef | null;
  /** Codice della transazione: la chiave di deduplica (`txid:`). */
  transactionId?: BankColumnRef | null;
  /** Codice della transazione di riferimento (conversioni di valuta, rimborsi). */
  referenceId?: BankColumnRef | null;
  /** Saldo progressivo dopo la riga: per le righe in euro deve tornare riga per riga. */
  balance?: BankColumnRef | null;
}

/** Colonne facoltative della forma 2, nell'ordine in cui si risolvono. */
export const BANK_ACTIVITY_COLUMNS = ['time', 'fee', 'net', 'status', 'type', 'currency', 'transactionId', 'referenceId', 'balance'] as const;
export type BankActivityColumn = (typeof BANK_ACTIVITY_COLUMNS)[number];

/** Il profilo legge il file come un rapporto delle attività (almeno una colonna della forma 2). */
export const isActivityProfile = (profile: Pick<BankProfileCommon, 'columns'>): boolean =>
  BANK_ACTIVITY_COLUMNS.some((name) => (profile.columns[name] ?? null) !== null);

/** Tetti degli stati considerati completati (forma 2). */
export const BANK_PROFILE_MAX_STATUSES = 20;
export const BANK_PROFILE_STATUS_MAX_LENGTH = 60;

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
  /**
   * Forma 2: testi dello stato che valgono «completata» (confronto senza maiuscole e spazi ripetuti). Con la colonna
   * dello stato le altre righe si saltano e si contano per stato.
   */
  completedStatuses?: readonly string[];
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

/** Tipo del movimento: l'operazione (lordo) o la commissione collegata (PayPal). */
export type BankMovementKind = 'transaction' | 'fee';

/** Dati in più di un movimento letto da un rapporto delle attività (PayPal); per gli altri file sono vuoti. */
export interface BankMovementExtras {
  entryKind: BankMovementKind;
  /** Solo per la commissione: posizione (`position`) del movimento lordo nello stesso elenco. */
  parentPosition: number | null;
  /** Importo e valuta d'origine di un pagamento in un'altra valuta convertito in euro (solo informazione). */
  originalAmount: string | null;
  originalCurrency: string | null;
  providerTransactionId: string | null;
  providerReferenceId: string | null;
  providerType: string | null;
  /** Dettagli dell'operazione (colonna `details` del profilo), interi; null senza la colonna o con la cella vuota. */
  details: string | null;
}

/** Movimento letto da un file con il profilo: la forma dei movimenti CAMT.053 più la riga del file e i dati in più. */
export interface BankFileMovement extends BankEntry, BankMovementExtras {
  row: number;
}

/** Motivi per cui una riga del file non diventa un movimento (si contano, non fermano il caricamento). */
export const BANK_FILE_SKIP_REASONS = ['STATUS_NOT_COMPLETED', 'FOREIGN_CURRENCY_CONVERTED', 'FOREIGN_CURRENCY_NOT_CONVERTED', 'ZERO_AMOUNT'] as const;
export type BankFileSkipReason = (typeof BANK_FILE_SKIP_REASONS)[number];

export interface BankFileSkipped {
  /** Righe saltate per motivo (solo i motivi con almeno una riga). */
  reasons: Partial<Record<BankFileSkipReason, number>>;
  /** Righe con uno stato non completato, per testo dello stato come nel file. */
  statuses: Record<string, number>;
}

export type BankFileRowsResult =
  | {
      ok: true;
      movements: BankFileMovement[];
      periodFrom: string;
      periodTo: string;
      dataRows: number;
      skipped: BankFileSkipped;
      /** Saldi ricavati dal saldo progressivo del file (prima riga in euro meno il suo netto, ultima riga); null senza la colonna. */
      fileBalances: { openingBalance: string; closingBalance: string } | null;
    }
  | { ok: false; error: BankFileError };

type FieldName =
  | 'bookingDate'
  | 'valueDate'
  | 'amount'
  | 'debit'
  | 'credit'
  | 'description'
  | 'details'
  | 'counterparty'
  | 'reference'
  | BankActivityColumn;

const FIELD_WORDS: Readonly<Record<FieldName, string>> = {
  bookingDate: 'data contabile',
  valueDate: 'data valuta',
  amount: 'importo',
  debit: 'dare',
  credit: 'avere',
  description: 'causale',
  details: 'dettagli dell’operazione',
  counterparty: 'controparte',
  reference: 'riferimento',
  time: 'ora',
  fee: 'commissione',
  net: 'netto',
  status: 'stato',
  type: 'tipo',
  currency: 'valuta',
  transactionId: 'codice della transazione',
  referenceId: 'codice di riferimento',
  balance: 'saldo',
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

/** Importo di una cella (null se vuota); cella non leggibile ⇒ errore della riga (`code`, di solito `ROW_AMOUNT_INVALID`). */
function readAmount(cell: BankRawCell | undefined, profile: BankImportProfileConfig, context: CellContext, code: BankFileErrorCode = 'ROW_AMOUNT_INVALID'): bigint | null {
  checkComputed(cell, context);
  if (isBlank(cell)) return null;
  const cents =
    typeof cell === 'object' && cell.kind === 'number'
      ? parseExcelNumberToCents(cell.text)
      : parseBankAmountText(rawCellText(cell), profile.decimalSeparator, profile.thousandsSeparator);
  if (cents === null) {
    return rowFail(
      code,
      `Riga ${context.row}, colonna ${columnLetter(context.column)} (${FIELD_WORDS[context.field]}): l'importo non è un numero valido con i separatori del profilo.`,
      where(context),
    );
  }
  return cents;
}

/** Campi brevi per cui, oltre il tetto, l'errore invita a usare la colonna dei dettagli dell'operazione. */
const SHORT_TEXT_FIELDS: ReadonlySet<FieldName> = new Set(['reference', 'counterparty', 'type', 'status']);

/**
 * Testo di una cella, normalizzato e mai troncato: oltre `max` punti di codice ⇒ `ROW_TEXT_TOO_LONG` con riga, colonna,
 * campo, tetto e lunghezza (mai il contenuto). Per un campo breve (riferimento, controparte…) il messaggio dice di
 * indicare una colonna lunga come «Dettagli dell'operazione».
 */
function readText(cell: BankRawCell | undefined, max: number, context: CellContext): string | null {
  checkComputed(cell, context);
  const text = normalizeBankText(rawCellText(cell));
  if (text === null) return null;
  const length = Array.from(text).length;
  if (length > max) {
    const hint = SHORT_TEXT_FIELDS.has(context.field)
      ? ` Se la colonna contiene i dettagli dell'operazione, indicala nel profilo come «Dettagli dell'operazione» (fino a ${BANK_DETAILS_MAX_LENGTH} caratteri).`
      : '';
    return rowFail(
      'ROW_TEXT_TOO_LONG',
      `Riga ${context.row}, colonna ${columnLetter(context.column)} (${FIELD_WORDS[context.field]}): il testo ha ${length} caratteri, al più ${max}.${hint}`,
      { ...where(context), max, length },
    );
  }
  return text;
}

/**
 * Ora di una cella (`10:30`, `10:30:00`, anche con i decimali dei secondi) ⇒ `HH:MM:SS`; vuota ⇒ null. Una cella numero di
 * Excel è la frazione del giorno (0,5 = 12:00:00).
 */
export function parseBankTimeText(raw: string): string | null {
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d{1,6})?)?$/.exec(raw.trim());
  if (!match) return null;
  const [hours, minutes, seconds] = [Number(match[1]), Number(match[2]), Number(match[3] ?? '0')];
  if (hours > 23 || minutes > 59 || seconds > 59) return null;
  return [hours, minutes, seconds].map((part) => String(part).padStart(2, '0')).join(':');
}

function readTime(cell: BankRawCell | undefined, context: CellContext): string | null {
  checkComputed(cell, context);
  if (isBlank(cell)) return null;
  let parsed: string | null;
  if (typeof cell === 'object' && cell.kind === 'number') {
    const fraction = Number(cell.text);
    if (!Number.isFinite(fraction) || fraction < 0) parsed = null;
    else {
      const seconds = Math.round((fraction - Math.floor(fraction)) * 86_400) % 86_400;
      parsed = [Math.floor(seconds / 3600), Math.floor((seconds % 3600) / 60), seconds % 60].map((part) => String(part).padStart(2, '0')).join(':');
    }
  } else parsed = parseBankTimeText(rawCellText(cell));
  if (parsed === null) {
    return rowFail('ROW_TIME_INVALID', `Riga ${context.row}, colonna ${columnLetter(context.column)}: l'ora non è valida (per esempio 10:30 o 10:30:00).`, where(context));
  }
  return parsed;
}

/** Codice di un fornitore (transazione, riferimento): senza spazi né `:`, al più 120 caratteri; altrimenti null. */
const providerCode = (value: string | null): string | null => (value !== null && /^[^\s:]{1,120}$/u.test(value) ? value : null);

/**
 * Righe grezze ⇒ movimenti, con il profilo. Mai un'eccezione: l'esito dice il motivo (`BankFileErrorCode`) e dove.
 * `date1904`: il file Excel usa il sistema di date 1904 (lo dichiara il file). Con una colonna della forma 2 il file si
 * legge come un rapporto delle attività (vedi `mapActivityRows`).
 */
export function readBankFileRows(profile: BankImportProfileConfig, rows: readonly BankRawRow[], options: { date1904?: boolean } = {}): BankFileRowsResult {
  try {
    return { ok: true, ...mapRows(profile, rows, options.date1904 ?? false) };
  } catch (error) {
    if (error instanceof BankFileRowError) return { ok: false, error: error.error };
    throw error;
  }
}

const NO_EXTRAS: BankMovementExtras = {
  entryKind: 'transaction',
  parentPosition: null,
  originalAmount: null,
  originalCurrency: null,
  providerTransactionId: null,
  providerReferenceId: null,
  providerType: null,
  details: null,
};

type ColumnIndexes = Partial<Record<BankActivityColumn, number>>;

/** Una riga letta, prima di diventare movimento (o di essere saltata). */
interface ParsedRow {
  row: number;
  /** Ordine nel file (0, 1, 2…): a parità di data e ora decide il file. */
  order: number;
  bookingDate: string;
  valueDate: string | null;
  time: string | null;
  gross: bigint;
  fee: bigint;
  currency: string;
  status: string | null;
  balance: bigint | null;
  counterpartyName: string | null;
  remittance: string | null;
  details: string | null;
  reference: string | null;
  providerType: string | null;
  transactionId: string | null;
  referenceId: string | null;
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
  const detailsColumn = columns.details ? at(columns.details, 'details') : null;
  const counterpartyColumn = columns.counterparty ? at(columns.counterparty, 'counterparty') : null;
  const referenceColumn = columns.reference ? at(columns.reference, 'reference') : null;
  const activity: ColumnIndexes = {};
  for (const name of BANK_ACTIVITY_COLUMNS) {
    const ref = columns[name] ?? null;
    if (ref !== null) activity[name] = at(ref, name);
  }
  const activityMode = Object.keys(activity).length > 0;
  const completed = new Set((profile.completedStatuses ?? []).map(normalizeHeader));

  const start = (profile.headerRow ?? 0) + profile.skipTop;
  let end = rows.length;
  while (end > start && rowIsBlank(rows[end - 1])) end -= 1;
  end -= profile.skipBottom;

  const movements: BankFileMovement[] = [];
  const parsed: ParsedRow[] = [];
  const skipped: BankFileSkipped = { reasons: {}, statuses: {} };
  const skip = (reason: BankFileSkipReason) => {
    skipped.reasons[reason] = (skipped.reasons[reason] ?? 0) + 1;
  };
  let dataRows = 0;
  for (let index = start; index < end; index += 1) {
    const row = rows[index] ?? [];
    if (rowIsBlank(row)) continue;
    dataRows += 1;
    const number = index + 1;
    const cell = (column: number) => row[column];
    const context = (column: number, field: FieldName): CellContext => ({ row: number, column, field });
    const optionalText = (name: BankActivityColumn, max: number): string | null => {
      const column = activity[name];
      return column === undefined ? null : readText(cell(column), max, context(column, name));
    };
    // stato prima di tutto: una riga non completata si conta e non si legge oltre
    const status = optionalText('status', BANK_PROFILE_STATUS_MAX_LENGTH * 2);
    if (activity.status !== undefined && (status === null || !completed.has(normalizeHeader(status)))) {
      skip('STATUS_NOT_COMPLETED');
      const label = status ?? '(vuoto)';
      skipped.statuses[label] = (skipped.statuses[label] ?? 0) + 1;
      continue;
    }
    const bookingDate = readDate(cell(bookingColumn), profile, date1904, context(bookingColumn, 'bookingDate'), true) as string;
    const valueDate = valueColumn === null ? null : readDate(cell(valueColumn), profile, date1904, context(valueColumn, 'valueDate'), false);
    let cents: bigint;
    if (amountColumns.mode === 'single') {
      const amount = readAmount(cell(amountColumns.amount), profile, context(amountColumns.amount, 'amount'));
      if (amount === null) {
        rowFail('ROW_NO_AMOUNT', `Riga ${number}, colonna ${columnLetter(amountColumns.amount)}: manca l'importo.`, where(context(amountColumns.amount, 'amount')));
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
      const magnitude = debitFull ? (debit as bigint) : (credit as bigint);
      const absolute = magnitude < 0n ? -magnitude : magnitude;
      cents = debitFull ? -absolute : absolute;
    }
    const counterpartyName = counterpartyColumn === null ? null : readText(cell(counterpartyColumn), BANK_COUNTERPARTY_MAX_LENGTH, context(counterpartyColumn, 'counterparty'));
    const remittance = descriptionColumn === null ? null : readText(cell(descriptionColumn), BANK_REMITTANCE_MAX_LENGTH, context(descriptionColumn, 'description'));
    const reference = referenceColumn === null ? null : readText(cell(referenceColumn), BANK_REFERENCE_MAX_LENGTH, context(referenceColumn, 'reference'));
    const details = detailsColumn === null ? null : readText(cell(detailsColumn), BANK_DETAILS_MAX_LENGTH, context(detailsColumn, 'details'));
    if (!activityMode) {
      if (cents === 0n) {
        const column = amountColumns.mode === 'single' ? amountColumns.amount : amountColumns.debit;
        rowFail('ROW_AMOUNT_ZERO', `Riga ${number}, colonna ${columnLetter(column)}: importo zero, non è un movimento.`, where(context(column, 'amount')));
      }
      movements.push({
        ...NO_EXTRAS,
        details,
        row: number,
        position: movements.length,
        bookingDate,
        valueDate,
        amount: centsToAmount(cents),
        amountCents: cents,
        currency: 'EUR',
        reversal: false,
        batchCount: 1,
        counterpartyName,
        counterpartyIban: null,
        remittance,
        creditorReference: null,
        accountServicerRef: null,
        endToEndId: null,
        transactionId: reference,
        bankTransactionCode: null,
      });
      continue;
    }
    parsed.push(readActivityRow({ profile, activity, cell, context, number, order: parsed.length, bookingDate, valueDate, gross: cents, counterpartyName, remittance, details, reference, status, optionalText }));
  }
  const fileBalances = activityMode ? buildActivityMovements(parsed, activity, skip, movements) : null;
  if (movements.length === 0) {
    rowFail('ROWS_EMPTY', 'Con questo profilo il file non contiene movimenti: controlla la riga delle intestazioni, le righe da saltare e gli stati completati.', {
      firstRow: start + 1,
      ...Object.fromEntries(Object.entries(skipped.reasons).map(([reason, count]) => [`skipped_${reason}`, count as number])),
    });
  }
  const dates = movements.map((movement) => movement.bookingDate).sort();
  return { movements, periodFrom: dates[0] as string, periodTo: dates[dates.length - 1] as string, dataRows, skipped, fileBalances };
}

function readActivityRow(input: {
  profile: BankImportProfileConfig;
  activity: ColumnIndexes;
  cell: (column: number) => BankRawCell | undefined;
  context: (column: number, field: FieldName) => CellContext;
  number: number;
  order: number;
  bookingDate: string;
  valueDate: string | null;
  gross: bigint;
  counterpartyName: string | null;
  remittance: string | null;
  details: string | null;
  reference: string | null;
  status: string | null;
  optionalText: (name: BankActivityColumn, max: number) => string | null;
}): ParsedRow {
  const { profile, activity, cell, context, number } = input;
  const time = activity.time === undefined ? null : readTime(cell(activity.time), context(activity.time, 'time'));
  const fee = activity.fee === undefined ? 0n : (readAmount(cell(activity.fee), profile, context(activity.fee, 'fee')) ?? 0n);
  if (activity.net !== undefined) {
    const net = readAmount(cell(activity.net), profile, context(activity.net, 'net'));
    if (net !== null && net !== input.gross + fee) {
      rowFail('ROW_NET_MISMATCH', `Riga ${number}: il netto (${centsToAmount(net)}) non è lordo più commissione (${centsToAmount(input.gross + fee)}).`, {
        ...where(context(activity.net, 'net')),
        gross: centsToAmount(input.gross),
        fee: centsToAmount(fee),
        net: centsToAmount(net),
      });
    }
  }
  let currency = 'EUR';
  if (activity.currency !== undefined) {
    // codici: nessun tetto di testo, li controlla la loro regola (tre lettere, codice senza spazi)
    const text = input.optionalText('currency', BANK_FILE_MAX_CELL_LENGTH);
    const code = (text ?? '').toUpperCase();
    if (!/^[A-Z]{3}$/.test(code)) {
      rowFail('ROW_CURRENCY_INVALID', `Riga ${number}, colonna ${columnLetter(activity.currency)}: la valuta non è un codice di tre lettere (EUR, USD…).`, where(context(activity.currency, 'currency')));
    }
    currency = code;
  }
  const balance = activity.balance === undefined ? null : readAmount(cell(activity.balance), profile, context(activity.balance, 'balance'), 'ROW_BALANCE_INVALID');
  const transactionText = input.optionalText('transactionId', BANK_FILE_MAX_CELL_LENGTH);
  const transactionId = providerCode(transactionText);
  if (activity.transactionId !== undefined && transactionId === null) {
    rowFail(
      'ROW_TRANSACTION_ID_MISSING',
      `Riga ${number}, colonna ${columnLetter(activity.transactionId)}: manca il codice della transazione (o contiene spazi).`,
      where(context(activity.transactionId, 'transactionId')),
    );
  }
  return {
    row: number,
    order: input.order,
    bookingDate: input.bookingDate,
    valueDate: input.valueDate,
    time,
    gross: input.gross,
    fee,
    currency,
    status: input.status,
    balance,
    counterpartyName: input.counterpartyName,
    remittance: input.remittance,
    details: input.details,
    reference: input.reference,
    providerType: input.optionalText('type', 120),
    transactionId,
    referenceId: providerCode(input.optionalText('referenceId', BANK_FILE_MAX_CELL_LENGTH)),
  };
}

const chronoKey = (row: ParsedRow) => `${row.bookingDate}T${row.time ?? '00:00:00'}`;

/**
 * Conversioni di valuta del rapporto delle attività (PayPal), regola deterministica e indipendente dalla lingua del
 * file. Nel rapporto vero (verificato il 24/11/2026) un pagamento in dollari sono quattro righe dello stesso istante:
 * il pagamento in valuta (con la controparte; riferimento all'accordo d'addebito o vuoto), la conversione in valuta e,
 * in euro, la conversione e la ricarica (o, per un rimborso, la conversione e il prelievo), tutte col riferimento al
 * pagamento; un rimborso porta il riferimento del pagamento originale, anche se quello è mesi prima o non è nel file.
 * - Gruppi: righe (in euro e in valuta) con la stessa data e ora, unite se una ha come riferimento il codice
 *   dell'altra o se hanno lo stesso riferimento. Solo dentro lo stesso istante: un rimborso non si mescola con il suo
 *   pagamento di mesi prima, che ha le sue conversioni.
 * - Conteggi: ogni riga in valuta di un gruppo con almeno una riga in euro è `FOREIGN_CURRENCY_CONVERTED`, altrimenti
 *   `FOREIGN_CURRENCY_NOT_CONVERTED`.
 * - Origine: la sola riga in valuta del gruppo con la controparte (le conversioni di PayPal non ne hanno); se nessuna la
 *   ha, la sola riga in valuta il cui codice è il riferimento di un'altra riga in valuta del gruppo. Più candidate ⇒
 *   nessuna origine.
 * - Conversione in euro: la sola riga in euro del gruppo con lo stesso segno dell'origine (pagamento ⇒ conversione in
 *   uscita, rimborso ⇒ conversione in entrata); la ricarica o il prelievo ha il segno opposto e resta com'è.
 * - Solo con un'origine e una conversione certe la riga in euro prende importo d'origine (lordo col segno), valuta e
 *   controparte; altrimenti nessun collegamento e nessun errore.
 * Restituisce la mappa riga in euro ⇒ riga d'origine.
 */
function linkCurrencyConversions(euro: readonly ParsedRow[], foreign: readonly ParsedRow[], skip: (reason: BankFileSkipReason) => void): Map<ParsedRow, ParsedRow> {
  const original = new Map<ParsedRow, ParsedRow>();
  if (foreign.length === 0) return original;
  const instants = new Map<string, ParsedRow[]>();
  for (const row of [...euro, ...foreign]) {
    const key = chronoKey(row);
    const list = instants.get(key);
    if (list) list.push(row);
    else instants.set(key, [row]);
  }
  for (const rows of instants.values()) {
    if (!rows.some((row) => row.currency !== 'EUR')) continue;
    // union-find sugli indici delle righe dell'istante
    const parent = rows.map((_, index) => index);
    const find = (index: number): number => {
      let at = index;
      while (parent[at] !== at) {
        parent[at] = parent[parent[at] as number] as number;
        at = parent[at] as number;
      }
      return at;
    };
    const union = (a: number, b: number) => {
      const [ra, rb] = [find(a), find(b)];
      if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
    };
    const byTransaction = new Map<string, number[]>();
    const byReference = new Map<string, number[]>();
    rows.forEach((row, index) => {
      if (row.transactionId !== null) byTransaction.set(row.transactionId, [...(byTransaction.get(row.transactionId) ?? []), index]);
      if (row.referenceId !== null) byReference.set(row.referenceId, [...(byReference.get(row.referenceId) ?? []), index]);
    });
    for (const [reference, indexes] of byReference) {
      for (const index of indexes) union(index, indexes[0] as number);
      for (const index of byTransaction.get(reference) ?? []) union(index, indexes[0] as number);
    }
    const groups = new Map<number, ParsedRow[]>();
    rows.forEach((row, index) => {
      const root = find(index);
      const list = groups.get(root);
      if (list) list.push(row);
      else groups.set(root, [row]);
    });
    for (const group of groups.values()) {
      const inCurrency = group.filter((row) => row.currency !== 'EUR');
      if (inCurrency.length === 0) continue;
      const inEuro = group.filter((row) => row.currency === 'EUR');
      for (let index = 0; index < inCurrency.length; index += 1) skip(inEuro.length > 0 ? 'FOREIGN_CURRENCY_CONVERTED' : 'FOREIGN_CURRENCY_NOT_CONVERTED');
      if (inEuro.length === 0) continue;
      const named = inCurrency.filter((row) => row.counterpartyName !== null);
      const referenced = inCurrency.filter((row) => row.transactionId !== null && inCurrency.some((other) => other !== row && other.referenceId === row.transactionId));
      const source = named.length === 1 ? named[0] : named.length === 0 && referenced.length === 1 ? referenced[0] : undefined;
      if (source === undefined || source.gross === 0n) continue;
      const sameSign = inEuro.filter((row) => row.gross !== 0n && row.gross < 0n === source.gross < 0n);
      if (sameSign.length === 1) original.set(sameSign[0] as ParsedRow, source);
    }
  }
  return original;
}

/**
 * Rapporto delle attività (PayPal) ⇒ movimenti in euro, in ordine di data e ora. Regole (puntata 56):
 * - solo righe completate (le altre già saltate e contate per stato);
 * - movimento = lordo; commissione diversa da zero ⇒ secondo movimento `fee` col segno, collegato al lordo; il netto,
 *   se c'è, è già stato controllato (lordo + commissione);
 * - valute: i movimenti sono solo in euro; le righe in un'altra valuta non diventano movimenti. Il collegamento delle
 *   conversioni è in `linkCurrencyConversions` (regola verificata su un rapporto vero il 24/11/2026): gruppi di righe
 *   dello stesso istante (data e ora) legate dai codici; le righe in valuta di un gruppo con almeno una riga in euro si
 *   contano `FOREIGN_CURRENCY_CONVERTED`, le altre `FOREIGN_CURRENCY_NOT_CONVERTED`; la sola riga in euro della
 *   conversione prende importo, valuta e controparte della riga d'origine, quando è certa;
 * - lordo e commissione entrambi zero ⇒ riga saltata `ZERO_AMOUNT`; lordo zero con una commissione ⇒ `ROW_AMOUNT_ZERO`;
 * - codici della transazione unici tra le righe in euro (`ROW_TRANSACTION_ID_DUPLICATE`);
 * - ordine: per data e ora; se il file è dal più recente (prima riga dopo l'ultima) si rovescia prima, così a parità di
 *   data e ora resta l'ordine vero; saldo progressivo (se c'è la colonna) controllato riga per riga sulle righe in euro:
 *   saldo = saldo di prima + lordo + commissione (`RUNNING_BALANCE_MISMATCH`); i saldi del file sono il primo saldo
 *   meno il suo netto e l'ultimo saldo.
 */
function buildActivityMovements(
  parsed: ParsedRow[],
  activity: ColumnIndexes,
  skip: (reason: BankFileSkipReason) => void,
  movements: BankFileMovement[],
): { openingBalance: string; closingBalance: string } | null {
  const foreign: ParsedRow[] = [];
  const euro: ParsedRow[] = [];
  for (const row of parsed) {
    if (row.currency === 'EUR') {
      if (row.gross === 0n && row.fee === 0n) {
        skip('ZERO_AMOUNT');
        continue;
      }
      euro.push(row);
      continue;
    }
    foreign.push(row);
  }
  const original = linkCurrencyConversions(euro, foreign, skip);
  if (activity.transactionId !== undefined) {
    const seen = new Map<string, number>();
    for (const row of euro) {
      const id = row.transactionId as string;
      const before = seen.get(id);
      if (before !== undefined) {
        rowFail('ROW_TRANSACTION_ID_DUPLICATE', `Riga ${row.row}: il codice della transazione compare già alla riga ${before}.`, {
          row: row.row,
          column: columnLetter(activity.transactionId),
          field: 'transactionId',
          firstRow: before,
        });
      }
      seen.set(id, row.row);
    }
  }
  for (const row of euro) {
    if (row.gross === 0n) {
      rowFail('ROW_AMOUNT_ZERO', `Riga ${row.row}: lordo zero con una commissione, non è un movimento.`, { row: row.row, field: 'amount' });
    }
  }
  const descending = euro.length > 1 && chronoKey(euro[0] as ParsedRow) > chronoKey(euro[euro.length - 1] as ParsedRow);
  const ordered = (descending ? [...euro].reverse() : [...euro])
    .map((row, index) => ({ row, index }))
    .sort((a, b) => (chronoKey(a.row) < chronoKey(b.row) ? -1 : chronoKey(a.row) > chronoKey(b.row) ? 1 : a.index - b.index))
    .map(({ row }) => row);

  let fileBalances: { openingBalance: string; closingBalance: string } | null = null;
  if (activity.balance !== undefined && ordered.length > 0) {
    let previous: bigint | null = null;
    let opening = 0n;
    for (const row of ordered) {
      if (row.balance === null) {
        rowFail('ROW_BALANCE_INVALID', `Riga ${row.row}, colonna ${columnLetter(activity.balance)}: manca il saldo.`, {
          row: row.row,
          column: columnLetter(activity.balance),
          field: 'balance',
        });
      }
      const balance = row.balance as bigint;
      const net = row.gross + row.fee;
      if (previous === null) opening = balance - net;
      else if (previous + net !== balance) {
        rowFail('RUNNING_BALANCE_MISMATCH', `Riga ${row.row}: il saldo non torna (atteso ${centsToAmount(previous + net)}, nel file ${centsToAmount(balance)}).`, {
          row: row.row,
          column: columnLetter(activity.balance),
          field: 'balance',
          expected: centsToAmount(previous + net),
          found: centsToAmount(balance),
        });
      }
      previous = balance;
    }
    fileBalances = { openingBalance: centsToAmount(opening), closingBalance: centsToAmount(previous as bigint) };
  }

  for (const row of ordered) {
    const source = original.get(row);
    const position = movements.length;
    const base = {
      row: row.row,
      bookingDate: row.bookingDate,
      valueDate: row.valueDate,
      currency: 'EUR' as const,
      reversal: false,
      batchCount: 1,
      counterpartyIban: null,
      creditorReference: null,
      accountServicerRef: null,
      endToEndId: null,
      bankTransactionCode: null,
    };
    movements.push({
      ...base,
      position,
      amount: centsToAmount(row.gross),
      amountCents: row.gross,
      counterpartyName: source?.counterpartyName ?? row.counterpartyName,
      remittance: row.remittance,
      transactionId: row.reference,
      details: row.details,
      entryKind: 'transaction',
      parentPosition: null,
      originalAmount: source ? centsToAmount(source.gross) : null,
      originalCurrency: source ? source.currency : null,
      providerTransactionId: row.transactionId,
      providerReferenceId: row.referenceId,
      providerType: row.providerType,
    });
    if (row.fee !== 0n) {
      movements.push({
        ...base,
        position: position + 1,
        amount: centsToAmount(row.fee),
        amountCents: row.fee,
        counterpartyName: null,
        remittance: null,
        transactionId: null,
        details: null,
        entryKind: 'fee',
        parentPosition: position,
        originalAmount: null,
        originalCurrency: null,
        providerTransactionId: row.transactionId,
        providerReferenceId: null,
        providerType: row.providerType,
      });
    }
  }
  return fileBalances;
}

// ---------------------------------------------------------------------------------------------------------------
// Saldi facoltativi
// ---------------------------------------------------------------------------------------------------------------

/** `file`: saldi ricavati dal saldo progressivo del file (rapporto delle attività). */
export const BANK_DECLARED_BALANCES = ['opening', 'closing', 'both', 'file'] as const;
export type BankDeclaredBalances = (typeof BANK_DECLARED_BALANCES)[number];

export type BankFileBalancesResult =
  | { ok: true; openingBalance: string | null; closingBalance: string | null; declared: BankDeclaredBalances | null; movementsTotal: string }
  | { ok: false; error: BankFileError };

/**
 * Saldi di un file CSV o Excel (che non ne porta di certi): quelli scritti dal proprietario, se ci sono. Nessuno ⇒ il
 * caricamento resta senza saldi. Uno solo ⇒ l'altro si ricava dai movimenti. Tutti e due ⇒ iniziale + movimenti =
 * finale al centesimo, altrimenti `BALANCE_MISMATCH` con i quattro valori. Saldi in centesimi col segno.
 */
export function checkBankFileBalances(
  movements: readonly BankEntry[],
  opening: bigint | null,
  closing: bigint | null,
  fileBalances: { openingBalance: string; closingBalance: string } | null = null,
): BankFileBalancesResult {
  const total = movements.reduce((sum, movement) => sum + movement.amountCents, 0n);
  const movementsTotal = centsToAmount(total);
  if (fileBalances !== null) {
    // saldi dal saldo progressivo del file: già controllati riga per riga; quelli scritti dal proprietario devono coincidere
    const fileOpening = amountToCents(fileBalances.openingBalance);
    const fileClosing = amountToCents(fileBalances.closingBalance);
    const differs = (written: bigint | null, fromFile: bigint) => written !== null && written !== fromFile;
    if (fileOpening + total !== fileClosing || differs(opening, fileOpening) || differs(closing, fileClosing)) {
      return {
        ok: false,
        error: bankFileError('BALANCE_MISMATCH', 'I saldi indicati non coincidono con il saldo progressivo del file.', {
          openingBalance: opening === null ? fileBalances.openingBalance : centsToAmount(opening),
          movementsTotal,
          closingBalance: closing === null ? fileBalances.closingBalance : centsToAmount(closing),
          expectedClosing: centsToAmount(fileOpening + total),
          fileOpeningBalance: fileBalances.openingBalance,
          fileClosingBalance: fileBalances.closingBalance,
        }),
      };
    }
    return { ok: true, openingBalance: fileBalances.openingBalance, closingBalance: fileBalances.closingBalance, declared: 'file', movementsTotal };
  }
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
