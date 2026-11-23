// Lettura di un estratto conto CSV caricato dal proprietario (puntata 56). Nessun servizio esterno: il file arriva
// dall'interfaccia e si legge qui, in memoria. Lettore scritto da noi, senza librerie: il formato (RFC 4180) è piccolo,
// e così i tetti si controllano mentre si legge, carattere per carattere, senza tenere in memoria più del necessario.
// Che cosa sono le righe (date, importi, colonne) lo decide la regola pura di core con il profilo
// (`readBankFileRows`); qui solo il file: dimensione, codifica, virgolette, tetti.
//
// Regole, in quest'ordine:
// 1. tetto `BANK_STATEMENT_MAX_BYTES` prima di qualunque lettura (file vuoto ⇒ `FILE_EMPTY`);
// 2. codifica: il BOM UTF-8 vale più del profilo (il file è UTF-8); un BOM UTF-16 o un byte zero ⇒ non è testo
//    (`ENCODING_INVALID`); `utf-8` stretto (sequenza non valida ⇒ `ENCODING_INVALID`), `windows-1252` come lo definisce
//    WHATWG, `iso-8859-1` byte per byte;
// 3. virgolette come RFC 4180: un campo tra virgolette può contenere il separatore, a capo e `""` (una virgoletta);
//    una virgoletta non chiusa, o un carattere dopo quella di chiusura che non sia il separatore o un a capo ⇒
//    `FILE_MALFORMED` con la riga; una virgoletta in mezzo a un campo senza virgolette resta un carattere (molte banche
//    la scrivono così);
// 4. a capo `\r\n`, `\n` o `\r`; l'ultimo a capo non apre una riga nuova; una riga vuota resta una riga (vuota), così i
//    numeri delle righe sono quelli del file;
// 5. tetti: `BANK_FILE_MAX_ROWS` righe, `BANK_FILE_MAX_COLUMNS` colonne, `BANK_FILE_MAX_CELL_LENGTH` caratteri per cella.
// Nessuna cella si interpreta: `=SOMMA(…)` resta testo (le formule non esistono in un CSV letto qui).
import {
  BANK_CSV_DELIMITERS,
  BANK_FILE_MAX_CELL_LENGTH,
  BANK_FILE_MAX_COLUMNS,
  BANK_FILE_MAX_ROWS,
  BANK_STATEMENT_MAX_BYTES,
  type BankCsvDelimiter,
  type BankCsvEncoding,
  type BankFileError,
  bankFileError,
  columnLetter,
} from '@iconweave/core';

export type BankCsvReadResult =
  | { ok: true; rows: string[][]; columnCount: number; encoding: BankCsvEncoding; bom: boolean }
  | { ok: false; error: BankFileError };

const fail = (error: BankFileError): BankCsvReadResult => ({ ok: false, error });

/** Controlli comuni a CSV ed Excel: file vuoto o oltre il tetto. */
export function checkBankFileSize(bytes: Uint8Array): BankFileError | null {
  if (bytes.byteLength === 0) return bankFileError('FILE_EMPTY', 'Il file è vuoto.');
  if (bytes.byteLength > BANK_STATEMENT_MAX_BYTES) {
    return bankFileError('FILE_TOO_LARGE', `Il file supera il tetto di ${BANK_STATEMENT_MAX_BYTES / (1024 * 1024)} MB.`, {
      bytes: bytes.byteLength,
      max: BANK_STATEMENT_MAX_BYTES,
    });
  }
  return null;
}

const hasUtf8Bom = (bytes: Uint8Array) => bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
const hasUtf16Bom = (bytes: Uint8Array) => bytes.length >= 2 && ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff));

/** Byte ⇒ testo nella codifica indicata; null se non è testo in quella codifica. */
export function decodeBankText(bytes: Uint8Array, encoding: BankCsvEncoding): { text: string; encoding: BankCsvEncoding; bom: boolean } | null {
  if (hasUtf16Bom(bytes) || bytes.includes(0)) return null;
  if (hasUtf8Bom(bytes)) {
    try {
      return { text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes.subarray(3)), encoding: 'utf-8', bom: true };
    } catch {
      return null;
    }
  }
  if (encoding === 'utf-8') {
    try {
      return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), encoding, bom: false };
    } catch {
      return null;
    }
  }
  if (encoding === 'iso-8859-1') return { text: Buffer.from(bytes).toString('latin1'), encoding, bom: false };
  return { text: new TextDecoder('windows-1252').decode(bytes), encoding, bom: false };
}

/**
 * Separatore e codifica più probabili (per la prima anteprima, prima che il proprietario scriva il profilo): UTF-8 se
 * il file lo è, altrimenti Windows-1252; il separatore più frequente fuori dalle virgolette nelle prime righe, a parità
 * il punto e virgola (il più comune nelle banche italiane). Solo un suggerimento: il profilo lo decide il proprietario.
 */
export function detectBankCsvOptions(bytes: Uint8Array): { delimiter: BankCsvDelimiter; encoding: BankCsvEncoding } {
  const encoding: BankCsvEncoding = decodeBankText(bytes.subarray(0, Math.min(bytes.length, 64 * 1024)), 'utf-8') ? 'utf-8' : 'windows-1252';
  const decoded = decodeBankText(bytes.subarray(0, Math.min(bytes.length, 64 * 1024)), encoding);
  const sample = (decoded?.text ?? '').split(/\r\n|\n|\r/).slice(0, 20).join('\n');
  const counts = new Map<BankCsvDelimiter, number>(BANK_CSV_DELIMITERS.map((delimiter) => [delimiter, 0]));
  let quoted = false;
  for (const char of sample) {
    if (char === '"') quoted = !quoted;
    else if (!quoted && counts.has(char as BankCsvDelimiter)) counts.set(char as BankCsvDelimiter, (counts.get(char as BankCsvDelimiter) ?? 0) + 1);
  }
  let best: BankCsvDelimiter = ';';
  for (const delimiter of BANK_CSV_DELIMITERS) if ((counts.get(delimiter) ?? 0) > (counts.get(best) ?? 0)) best = delimiter;
  return { delimiter: best, encoding };
}

/** Legge il CSV. Mai un'eccezione per un file sbagliato: l'esito dice il motivo e dove. */
export function readBankCsv(bytes: Uint8Array, options: { delimiter: BankCsvDelimiter; encoding: BankCsvEncoding }): BankCsvReadResult {
  const size = checkBankFileSize(bytes);
  if (size) return fail(size);
  const decoded = decodeBankText(bytes, options.encoding);
  if (decoded === null) {
    return fail(
      bankFileError(
        'ENCODING_INVALID',
        options.encoding === 'utf-8' && !bytes.includes(0) && !hasUtf16Bom(bytes)
          ? 'Il file non è testo UTF-8 valido: prova la codifica Windows-1252.'
          : 'Il file non è testo in una codifica ammessa (UTF-8, Windows-1252, ISO-8859-1).',
        { encoding: options.encoding },
      ),
    );
  }
  const { text } = decoded;
  const delimiter = options.delimiter;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let afterQuote = false;
  let columnCount = 0;
  let line = 1;
  let quoteLine = 1;

  const pushCell = (): BankFileError | null => {
    if (Array.from(cell).length > BANK_FILE_MAX_CELL_LENGTH) {
      return bankFileError('CELL_TOO_LONG', `Riga ${rows.length + 1}, colonna ${columnLetter(row.length)}: la cella supera ${BANK_FILE_MAX_CELL_LENGTH} caratteri.`, {
        row: rows.length + 1,
        column: columnLetter(row.length),
        max: BANK_FILE_MAX_CELL_LENGTH,
      });
    }
    row.push(cell);
    cell = '';
    afterQuote = false;
    if (row.length > BANK_FILE_MAX_COLUMNS) {
      return bankFileError('TOO_MANY_COLUMNS', `Riga ${rows.length + 1}: più di ${BANK_FILE_MAX_COLUMNS} colonne. Controlla il separatore.`, {
        row: rows.length + 1,
        max: BANK_FILE_MAX_COLUMNS,
      });
    }
    return null;
  };
  const pushRow = (): BankFileError | null => {
    const error = pushCell();
    if (error) return error;
    rows.push(row);
    columnCount = Math.max(columnCount, row.length);
    row = [];
    if (rows.length > BANK_FILE_MAX_ROWS) {
      return bankFileError('TOO_MANY_ROWS', `Il file ha più di ${BANK_FILE_MAX_ROWS} righe: esporta un periodo più corto.`, { max: BANK_FILE_MAX_ROWS });
    }
    return null;
  };

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] as string;
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else {
          quoted = false;
          afterQuote = true;
        }
      } else {
        if (char === '\n' || (char === '\r' && text[index + 1] !== '\n')) line += 1;
        cell += char;
        if (cell.length > BANK_FILE_MAX_CELL_LENGTH * 2) {
          return fail(
            bankFileError('CELL_TOO_LONG', `Riga ${rows.length + 1}: una cella supera ${BANK_FILE_MAX_CELL_LENGTH} caratteri (forse una virgoletta non chiusa).`, {
              row: rows.length + 1,
              max: BANK_FILE_MAX_CELL_LENGTH,
            }),
          );
        }
      }
      continue;
    }
    if (char === delimiter) {
      const error = pushCell();
      if (error) return fail(error);
      continue;
    }
    if (char === '\r' || char === '\n') {
      if (char === '\r' && text[index + 1] === '\n') index += 1;
      line += 1;
      const error = pushRow();
      if (error) return fail(error);
      continue;
    }
    if (afterQuote) {
      return fail(
        bankFileError('FILE_MALFORMED', `Riga ${rows.length + 1}: dopo una virgoletta di chiusura c'è altro testo prima del separatore.`, {
          row: rows.length + 1,
          column: columnLetter(row.length),
        }),
      );
    }
    if (char === '"' && cell === '') {
      quoted = true;
      quoteLine = line;
      continue;
    }
    cell += char;
    if (cell.length > BANK_FILE_MAX_CELL_LENGTH * 2) {
      const error = pushCell();
      if (error) return fail(error);
    }
  }
  if (quoted) {
    return fail(bankFileError('FILE_MALFORMED', `Riga ${rows.length + 1}: una virgoletta aperta non si chiude (dalla riga ${quoteLine} del testo).`, { row: rows.length + 1 }));
  }
  // l'ultimo a capo non apre una riga nuova
  if (cell !== '' || row.length > 0 || afterQuote) {
    const error = pushRow();
    if (error) return fail(error);
  }
  return { ok: true, rows, columnCount, encoding: decoded.encoding, bom: decoded.bom };
}
