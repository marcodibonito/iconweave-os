// Lettura di un estratto conto Excel (XLSX) caricato dal proprietario (puntata 56). Nessun servizio esterno: il file
// arriva dall'interfaccia e si legge qui, in memoria. Che cosa sono le righe lo decide la regola pura di core con il
// profilo (`readBankFileRows`); qui solo l'archivio e il foglio.
//
// Perché non una libreria «tutto in uno» per Excel: il pacchetto `xlsx` di npm è fermo a versioni vulnerabili, e le
// altre leggono l'archivio senza farci controllare prima le dimensioni decompresse né il rapporto di compressione. Qui
// l'archivio ZIP lo apre `fflate` 0.8.2 (versione esatta, del 7 febbraio 2024, senza dipendenze, molto usata), le parti
// XML le legge `fast-xml-parser` 5.11.2 come per il CAMT.053; del formato si leggono solo cartella di lavoro, relazioni,
// testi condivisi e il foglio scelto. In quest'ordine:
// 1. tetto `BANK_STATEMENT_MAX_BYTES` (file vuoto ⇒ `FILE_EMPTY`); un vecchio `.xls` (OLE) o qualcosa che non è uno ZIP
//    ⇒ `FILE_MALFORMED`;
// 2. elenco delle voci dell'archivio (indice centrale, nulla decompresso): più di `BANK_XLSX_MAX_ENTRIES` voci, somma
//    delle dimensioni dichiarate oltre `BANK_XLSX_MAX_UNCOMPRESSED_BYTES` o rapporto di compressione oltre
//    `BANK_XLSX_MAX_COMPRESSION_RATIO` (per voci oltre 1 MiB e per il totale) ⇒ `XLSX_ZIP_BOMB`, prima di leggere;
//    progetto VBA (`vbaProject.bin`) ⇒ `XLSX_MACRO_FORBIDDEN`;
// 3. decompressione delle sole parti che servono, a pezzi, contando i byte veri: oltre la dimensione dichiarata o oltre
//    il tetto in tutto ⇒ `XLSX_ZIP_BOMB` e la lettura si ferma subito (un'intestazione che mente non basta);
// 4. tipi del contenuto con una cartella di lavoro con macro ⇒ `XLSX_MACRO_FORBIDDEN`;
// 5. ogni parte XML: `<!DOCTYPE` o `<!ENTITY` ⇒ `FILE_MALFORMED`; entità spente, valori come testo;
// 6. celle: solo valori. Una formula non si calcola mai: vale il valore salvato da Excel; senza valore la cella è
//    `formula_without_value` (errore solo se la riga e la colonna servono). I numeri restano il testo scritto nel file
//    (esatti); i collegamenti esterni, le macro e gli oggetti incorporati non si aprono.
import {
  BANK_FILE_MAX_CELL_LENGTH,
  BANK_FILE_MAX_COLUMNS,
  BANK_FILE_MAX_ROWS,
  BANK_XLSX_MAX_COMPRESSION_RATIO,
  BANK_XLSX_MAX_ENTRIES,
  BANK_XLSX_MAX_UNCOMPRESSED_BYTES,
  type BankFileError,
  bankFileError,
  type BankRawCell,
  type BankSheetSelector,
  Camt053Error,
  columnIndex,
  columnLetter,
  decodeXmlText,
} from '@iconweave/core';
import { XMLParser } from 'fast-xml-parser';
import { Unzip, UnzipInflate, unzipSync } from 'fflate';
import { checkBankFileSize } from './bank-csv.js';

export interface BankXlsxSheetInfo {
  name: string;
}

export type BankXlsxReadResult =
  | {
      ok: true;
      sheets: string[];
      /** Foglio letto: quello indicato, o il primo. */
      sheet: string;
      rows: BankRawCell[][];
      columnCount: number;
      date1904: boolean;
    }
  | { ok: false; error: BankFileError; sheets?: string[] };

const MIB = 1024 * 1024;
/** Pezzi del file passati al decompressore: l'uscita di un pezzo resta piccola anche con un archivio ostile. */
const CHUNK = 8 * 1024;

class XlsxError extends Error {
  constructor(readonly error: BankFileError) {
    super(error.message);
  }
}

const stop = (code: BankFileError['code'], message: string, details: BankFileError['details'] = {}): never => {
  throw new XlsxError(bankFileError(code, message, details));
};

interface EntryInfo {
  name: string;
  size: number;
  originalSize: number;
  compression: number;
}

/** Indice centrale dell'archivio, senza decompressione. */
function listEntries(bytes: Uint8Array): EntryInfo[] {
  const entries: EntryInfo[] = [];
  try {
    unzipSync(bytes, {
      filter: (file) => {
        entries.push({ name: file.name, size: file.size, originalSize: file.originalSize, compression: file.compression });
        if (entries.length > BANK_XLSX_MAX_ENTRIES) throw new XlsxError(bankFileError('XLSX_ZIP_BOMB', `L'archivio ha più di ${BANK_XLSX_MAX_ENTRIES} parti.`, { max: BANK_XLSX_MAX_ENTRIES }));
        return false;
      },
    });
  } catch (error) {
    if (error instanceof XlsxError) throw error;
    stop('FILE_MALFORMED', 'Il file non è un archivio Excel (XLSX) leggibile.');
  }
  return entries;
}

function checkEntries(entries: EntryInfo[]): void {
  if (entries.length === 0) stop('FILE_MALFORMED', 'Il file non è un archivio Excel (XLSX) leggibile.');
  let declared = 0;
  let compressed = 0;
  for (const entry of entries) {
    if (/(^|\/)vbaProject\.bin$/i.test(entry.name) || /(^|\/)vbaData\.xml$/i.test(entry.name)) {
      stop('XLSX_MACRO_FORBIDDEN', 'Il file contiene macro: per sicurezza non si legge. Salvalo come «Cartella di lavoro di Excel (.xlsx)».');
    }
    declared += entry.originalSize;
    compressed += entry.size;
    if (entry.originalSize > MIB && entry.originalSize > entry.size * BANK_XLSX_MAX_COMPRESSION_RATIO) {
      stop('XLSX_ZIP_BOMB', 'Una parte del file si gonfia troppo quando si decomprime: per sicurezza non si legge.', {
        ratio: Math.floor(entry.originalSize / Math.max(entry.size, 1)),
        max: BANK_XLSX_MAX_COMPRESSION_RATIO,
      });
    }
  }
  if (declared > BANK_XLSX_MAX_UNCOMPRESSED_BYTES) {
    stop('XLSX_ZIP_BOMB', `Il file decompresso supera ${BANK_XLSX_MAX_UNCOMPRESSED_BYTES / MIB} MB: per sicurezza non si legge.`, {
      bytes: declared,
      max: BANK_XLSX_MAX_UNCOMPRESSED_BYTES,
    });
  }
  if (declared > MIB && declared > compressed * BANK_XLSX_MAX_COMPRESSION_RATIO) {
    stop('XLSX_ZIP_BOMB', 'Il file si gonfia troppo quando si decomprime: per sicurezza non si legge.', {
      ratio: Math.floor(declared / Math.max(compressed, 1)),
      max: BANK_XLSX_MAX_COMPRESSION_RATIO,
    });
  }
}

/**
 * Decompressione delle parti indicate, a pezzi, contando i byte veri: oltre la dimensione dichiarata della parte o oltre
 * il tetto in tutto la lettura si ferma (eccezione lanciata dentro il gestore dei dati, che interrompe `push`).
 */
function extract(bytes: Uint8Array, wanted: Map<string, EntryInfo>): Map<string, Uint8Array> {
  const chunks = new Map<string, Uint8Array[]>();
  let total = 0;
  const unzip = new Unzip();
  unzip.register(UnzipInflate);
  unzip.onfile = (file) => {
    const info = wanted.get(file.name);
    if (!info || chunks.has(file.name)) return;
    if (file.compression !== 0 && file.compression !== 8) stop('FILE_MALFORMED', 'Il file usa una compressione non ammessa.');
    const parts: Uint8Array[] = [];
    chunks.set(file.name, parts);
    let size = 0;
    file.ondata = (error, data) => {
      if (error) throw error;
      size += data.length;
      total += data.length;
      if (size > info.originalSize || total > BANK_XLSX_MAX_UNCOMPRESSED_BYTES) {
        stop('XLSX_ZIP_BOMB', 'Una parte del file è più grande di quanto dichiara: per sicurezza non si legge.', { part: file.name.slice(0, 80) });
      }
      parts.push(data);
    };
    file.start();
  };
  try {
    for (let offset = 0; offset < bytes.length; offset += CHUNK) {
      unzip.push(bytes.subarray(offset, offset + CHUNK), offset + CHUNK >= bytes.length);
    }
  } catch (error) {
    if (error instanceof XlsxError) throw error;
    stop('FILE_MALFORMED', 'Il file non è un archivio Excel (XLSX) leggibile.');
  }
  const result = new Map<string, Uint8Array>();
  for (const [name, parts] of chunks) {
    const joined = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    let offset = 0;
    for (const part of parts) {
      joined.set(part, offset);
      offset += part.length;
    }
    result.set(name, joined);
  }
  return result;
}

// ---------------------------------------------------------------------------------------------------------------
// XML
// ---------------------------------------------------------------------------------------------------------------

const ARRAYS = new Set(['sheet', 'Relationship', 'Override', 'si', 'r', 'row', 'c']);

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  parseTagValue: false,
  parseAttributeValue: false,
  processEntities: false,
  htmlEntities: false,
  trimValues: false,
  ignoreDeclaration: true,
  ignorePiTags: true,
  removeNSPrefix: true,
  maxNestedTags: 100,
  isArray: (name) => ARRAYS.has(name),
});

type Node = Record<string, unknown>;

function xmlOf(part: Uint8Array | undefined, name: string): Node {
  if (part === undefined) stop('FILE_MALFORMED', `Nel file manca una parte di Excel (${name}).`);
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(part as Uint8Array);
  } catch {
    return stop('FILE_MALFORMED', `Una parte del file non è testo UTF-8 (${name}).`);
  }
  if (/<!DOCTYPE/i.test(text) || /<!ENTITY/i.test(text)) stop('FILE_MALFORMED', 'Il file contiene una dichiarazione DOCTYPE o ENTITY: per sicurezza non si legge.');
  try {
    const parsed = parser.parse(text) as unknown;
    if (typeof parsed !== 'object' || parsed === null) stop('FILE_MALFORMED', `Una parte del file non è XML valido (${name}).`);
    return parsed as Node;
  } catch (error) {
    if (error instanceof XlsxError) throw error;
    return stop('FILE_MALFORMED', `Una parte del file non è XML valido (${name}).`);
  }
}

const own = (node: unknown, key: string): unknown =>
  typeof node === 'object' && node !== null && !Array.isArray(node) && Object.hasOwn(node, key) ? (node as Node)[key] : undefined;

const list = (node: unknown): unknown[] => (Array.isArray(node) ? node : node === undefined ? [] : [node]);

const attr = (node: unknown, name: string): string | null => {
  const value = own(node, `@_${name}`);
  return typeof value === 'string' ? value : null;
};

/** Testo di un nodo con le sole entità predefinite di XML (le altre, senza DTD, non possono esserci). */
function textOf(node: unknown): string {
  const value = typeof node === 'string' ? node : own(node, '#text');
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (typeof value !== 'string') return '';
  try {
    return decodeXmlText(value);
  } catch (error) {
    if (error instanceof Camt053Error) return stop('FILE_MALFORMED', 'Il file contiene un\'entità XML non ammessa.');
    throw error;
  }
}

/** Testo di una stringa ricca (`<si>` o `<is>`): `<t>` diretto, oppure i `<t>` dei pezzi `<r>`; la fonetica si ignora. */
function richText(node: unknown): string {
  const direct = own(node, 't');
  if (direct !== undefined) return textOf(direct);
  return list(own(node, 'r'))
    .map((run) => textOf(own(run, 't')))
    .join('');
}

/** Percorso di una parte relativo a `xl/` (`worksheets/sheet1.xml`, `/xl/worksheets/sheet1.xml`) ⇒ nome nell'archivio. */
function partName(target: string): string | null {
  const parts: string[] = [];
  const base = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
  for (const segment of base.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      if (parts.length === 0) return null;
      parts.pop();
    } else parts.push(segment);
  }
  return parts.join('/');
}

// ---------------------------------------------------------------------------------------------------------------
// Lettura
// ---------------------------------------------------------------------------------------------------------------

interface Workbook {
  sheets: Array<{ name: string; part: string | null }>;
  date1904: boolean;
}

function readWorkbook(workbook: Node, relationships: Node): Workbook {
  const targets = new Map<string, string>();
  for (const relation of list(own(own(relationships, 'Relationships'), 'Relationship'))) {
    const id = attr(relation, 'Id');
    const target = attr(relation, 'Target');
    if (id && target && attr(relation, 'TargetMode') !== 'External') targets.set(id, target);
  }
  const root = own(workbook, 'workbook');
  const flag = attr(own(root, 'workbookPr'), 'date1904');
  const sheets = list(own(own(root, 'sheets'), 'sheet')).map((sheet) => {
    const target = targets.get(attr(sheet, 'id') ?? '');
    return { name: (attr(sheet, 'name') ?? '').slice(0, 100), part: target ? partName(target) : null };
  });
  return { sheets, date1904: flag === '1' || flag === 'true' };
}

function readSharedStrings(part: Node | null): string[] {
  if (part === null) return [];
  return list(own(own(part, 'sst'), 'si')).map((item) => richText(item));
}

const cellTooLong = (row: number, column: number): never =>
  stop('CELL_TOO_LONG', `Riga ${row}, colonna ${columnLetter(column)}: la cella supera ${BANK_FILE_MAX_CELL_LENGTH} caratteri.`, {
    row,
    column: columnLetter(column),
    max: BANK_FILE_MAX_CELL_LENGTH,
  });

function readSheet(sheetPart: Uint8Array, shared: string[]): { rows: BankRawCell[][]; columnCount: number } {
  // conto rapido delle righe prima di costruire l'albero: un foglio enorme si ferma subito
  const text = new TextDecoder('utf-8').decode(sheetPart.subarray(0, Math.min(sheetPart.length, BANK_XLSX_MAX_UNCOMPRESSED_BYTES)));
  const rowTags = text.match(/<(?:\w+:)?row[\s>/]/g)?.length ?? 0;
  if (rowTags > BANK_FILE_MAX_ROWS) {
    stop('TOO_MANY_ROWS', `Il foglio ha più di ${BANK_FILE_MAX_ROWS} righe: esporta un periodo più corto.`, { max: BANK_FILE_MAX_ROWS });
  }
  const sheet = xmlOf(sheetPart, 'foglio');
  const rowsXml = list(own(own(own(sheet, 'worksheet'), 'sheetData'), 'row'));
  const rows: BankRawCell[][] = [];
  let columnCount = 0;
  let lastRow = 0;
  for (const rowXml of rowsXml) {
    const declared = Number(attr(rowXml, 'r'));
    const number = Number.isInteger(declared) && declared > lastRow ? declared : lastRow + 1;
    lastRow = number;
    const cells: BankRawCell[] = [];
    let lastColumn = -1;
    for (const cellXml of list(own(rowXml, 'c'))) {
      const reference = attr(cellXml, 'r');
      const letters = reference ? /^([A-Z]{1,3})\d*$/.exec(reference)?.[1] : undefined;
      const parsedColumn = letters ? columnIndex(letters) : null;
      const column = parsedColumn !== null && parsedColumn > lastColumn ? parsedColumn : lastColumn + 1;
      lastColumn = column;
      const type = attr(cellXml, 't') ?? 'n';
      const formula = own(cellXml, 'f');
      const valueNode = own(cellXml, 'v');
      const hasValue = valueNode !== undefined && textOf(valueNode) !== '';
      let cell: BankRawCell | null;
      if (type === 'inlineStr') cell = richText(own(cellXml, 'is'));
      else if (!hasValue) cell = formula !== undefined ? { kind: 'formula_without_value', text: '' } : null;
      else {
        const value = textOf(valueNode);
        if (type === 's') {
          const index = Number(value);
          if (!Number.isInteger(index) || index < 0 || index >= shared.length) stop('FILE_MALFORMED', `Riga ${number}: una cella rimanda a un testo condiviso che non c'è.`, { row: number });
          cell = shared[index] as string;
        } else if (type === 'str' || type === 'e' || type === 'd') cell = value;
        else if (type === 'b') cell = value === '1' ? 'TRUE' : 'FALSE';
        else cell = { kind: 'number', text: value.trim() };
      }
      if (cell === null || (typeof cell === 'string' && cell === '')) continue;
      if (number > BANK_FILE_MAX_ROWS) stop('TOO_MANY_ROWS', `Il foglio ha più di ${BANK_FILE_MAX_ROWS} righe: esporta un periodo più corto.`, { max: BANK_FILE_MAX_ROWS });
      if (column >= BANK_FILE_MAX_COLUMNS) {
        stop('TOO_MANY_COLUMNS', `Riga ${number}: il foglio ha valori oltre la colonna ${columnLetter(BANK_FILE_MAX_COLUMNS - 1)}.`, { row: number, max: BANK_FILE_MAX_COLUMNS });
      }
      if (typeof cell === 'string' ? Array.from(cell).length > BANK_FILE_MAX_CELL_LENGTH : cell.text.length > BANK_FILE_MAX_CELL_LENGTH) cellTooLong(number, column);
      while (cells.length < column) cells.push('');
      cells[column] = cell;
    }
    if (cells.length === 0) continue;
    while (rows.length < number - 1) rows.push([]);
    rows[number - 1] = cells;
    columnCount = Math.max(columnCount, cells.length);
  }
  return { rows, columnCount };
}

/** Legge l'archivio e il foglio indicato (o il primo). Mai un'eccezione per un file sbagliato: l'esito dice il motivo. */
export function readBankXlsx(bytes: Uint8Array, options: { sheet?: BankSheetSelector | null } = {}): BankXlsxReadResult {
  const size = checkBankFileSize(bytes);
  if (size) return { ok: false, error: size };
  if (bytes.length >= 4 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
    return { ok: false, error: bankFileError('FILE_MALFORMED', 'Il file è nel vecchio formato Excel (.xls): salvalo come «Cartella di lavoro di Excel (.xlsx)».') };
  }
  if (!(bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04)) {
    return { ok: false, error: bankFileError('FILE_MALFORMED', 'Il file non è un archivio Excel (XLSX).') };
  }
  let sheets: string[] | undefined;
  try {
    const entries = listEntries(bytes);
    checkEntries(entries);
    const byName = new Map(entries.map((entry) => [entry.name, entry]));
    const first = extract(bytes, new Map(['[Content_Types].xml', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/sharedStrings.xml'].flatMap((name) => {
      const entry = byName.get(name);
      return entry ? [[name, entry] as const] : [];
    })));
    const types = xmlOf(first.get('[Content_Types].xml'), '[Content_Types].xml');
    for (const override of list(own(own(types, 'Types'), 'Override'))) {
      if (/macroEnabled/i.test(attr(override, 'ContentType') ?? '')) {
        stop('XLSX_MACRO_FORBIDDEN', 'Il file è una cartella di lavoro con macro: per sicurezza non si legge. Salvalo come «.xlsx».');
      }
    }
    const workbook = readWorkbook(xmlOf(first.get('xl/workbook.xml'), 'xl/workbook.xml'), xmlOf(first.get('xl/_rels/workbook.xml.rels'), 'xl/_rels/workbook.xml.rels'));
    sheets = workbook.sheets.map((sheet) => sheet.name);
    if (workbook.sheets.length === 0) stop('SHEET_NOT_FOUND', 'Il file non contiene fogli.');
    const selector = options.sheet ?? { kind: 'index', index: 1 };
    const chosen =
      selector.kind === 'index'
        ? workbook.sheets[selector.index - 1]
        : workbook.sheets.find((sheet) => sheet.name.trim().toLocaleLowerCase('it') === selector.name.trim().toLocaleLowerCase('it'));
    if (!chosen) {
      return stop(
        'SHEET_NOT_FOUND',
        selector.kind === 'index' ? `Il file non ha il foglio numero ${selector.index}.` : `Il file non ha un foglio chiamato «${selector.name.slice(0, 31)}».`,
        selector.kind === 'index' ? { index: selector.index } : { name: selector.name.slice(0, 31) },
      );
    }
    const sheetEntry = chosen.part ? byName.get(chosen.part) : undefined;
    if (!sheetEntry) stop('FILE_MALFORMED', `Nel file manca il contenuto del foglio «${chosen.name}».`);
    const shared = first.has('xl/sharedStrings.xml') ? readSharedStrings(xmlOf(first.get('xl/sharedStrings.xml'), 'xl/sharedStrings.xml')) : [];
    const part = extract(bytes, new Map([[sheetEntry?.name as string, sheetEntry as EntryInfo]])).get(sheetEntry?.name as string);
    if (!part) stop('FILE_MALFORMED', `Nel file manca il contenuto del foglio «${chosen.name}».`);
    const { rows, columnCount } = readSheet(part as Uint8Array, shared);
    return { ok: true, sheets, sheet: chosen.name, rows, columnCount, date1904: workbook.date1904 };
  } catch (error) {
    if (error instanceof XlsxError) return { ok: false, error: error.error, ...(sheets ? { sheets } : {}) };
    throw error;
  }
}
