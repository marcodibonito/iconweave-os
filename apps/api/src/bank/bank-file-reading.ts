import {
  BANK_PREVIEW_ROWS,
  type BankCsvDelimiter,
  type BankCsvEncoding,
  type BankFileFormat,
  type BankImportProfileConfig,
  type BankPreviewInterpretation,
  type BankStatementPreviewResponse,
} from '@iconweave/contracts';
import {
  type BankFileError,
  type BankFileMovement,
  type BankFileSkipped,
  type BankRawRow,
  readBankFileRows,
  rawCellText,
} from '@iconweave/core';
import { detectBankCsvOptions, readBankCsv, readBankXlsx } from '@iconweave/integrations';
import { DomainError } from '../common/domain-error.js';

// Lettura dei file CSV ed Excel per l'API (puntata 56): il file come righe grezze (lettori sicuri di integrations) e le
// righe come movimenti (regola pura di core con il profilo). Nessuna scrittura: la usano l'anteprima e il caricamento.

export interface RawBankFile {
  rows: BankRawRow[];
  columnCount: number;
  date1904: boolean;
  sheets: string[] | null;
  sheet: string | null;
  detected: { delimiter: BankCsvDelimiter; encoding: BankCsvEncoding } | null;
}

/** 422 `BANK_STATEMENT_INVALID` con il motivo del file (codice di core) e i dettagli (riga, colonna, …). */
export function fileError(error: BankFileError, extra: Record<string, unknown> = {}): DomainError {
  return new DomainError('BANK_STATEMENT_INVALID', error.message, undefined, undefined, undefined, {
    reason: error.code,
    details: error.details,
    ...extra,
  });
}

/**
 * Il file come righe grezze. CSV: separatore e codifica dal profilo o, senza profilo (prima anteprima), quelli più
 * probabili (`detected`, solo un suggerimento). Excel: il foglio del profilo o il primo. Errore del file ⇒ 422.
 */
export function readRawBankFile(format: BankFileFormat, bytes: Uint8Array, profile: BankImportProfileConfig | null): RawBankFile {
  if (format === 'csv') {
    const detected = profile?.format === 'csv' ? null : detectBankCsvOptions(bytes);
    const options = profile?.format === 'csv' ? { delimiter: profile.delimiter, encoding: profile.encoding } : (detected ?? { delimiter: ';' as const, encoding: 'utf-8' as const });
    const read = readBankCsv(bytes, options);
    if (!read.ok) throw fileError(read.error);
    return { rows: read.rows, columnCount: read.columnCount, date1904: false, sheets: null, sheet: null, detected };
  }
  const read = readBankXlsx(bytes, { sheet: profile?.format === 'xlsx' ? profile.sheet : null });
  if (!read.ok) throw fileError(read.error, read.sheets ? { sheets: read.sheets } : {});
  return { rows: read.rows, columnCount: read.columnCount, date1904: read.date1904, sheets: read.sheets, sheet: read.sheet, detected: null };
}

/** Le righe come movimenti con il profilo; un errore di una riga ferma tutto (422 con riga e colonna). */
export function interpretRows(
  profile: BankImportProfileConfig,
  raw: RawBankFile,
): {
  movements: BankFileMovement[];
  periodFrom: string;
  periodTo: string;
  skipped: BankFileSkipped;
  fileBalances: { openingBalance: string; closingBalance: string } | null;
} {
  const result = readBankFileRows(profile, raw.rows, { date1904: raw.date1904 });
  if (!result.ok) throw fileError(result.error);
  return result;
}

const cents = (value: bigint) => {
  const negative = value < 0n;
  const abs = negative ? -value : value;
  return `${negative ? '-' : ''}${abs / 100n}.${(abs % 100n).toString().padStart(2, '0')}`;
};

/** Anteprima: prime righe come testo e, con il profilo, i primi movimenti o il primo errore. Nulla si salva. */
export function previewBankFile(format: BankFileFormat, bytes: Uint8Array, profile: BankImportProfileConfig | null): BankStatementPreviewResponse {
  const raw = readRawBankFile(format, bytes, profile);
  let interpretation: BankPreviewInterpretation | null = null;
  if (profile) {
    const result = readBankFileRows(profile, raw.rows, { date1904: raw.date1904 });
    if (result.ok) {
      const incoming = result.movements.reduce((sum, m) => (m.amountCents > 0n ? sum + m.amountCents : sum), 0n);
      const outgoing = result.movements.reduce((sum, m) => (m.amountCents < 0n ? sum + m.amountCents : sum), 0n);
      interpretation = {
        ok: true,
        movementCount: result.movements.length,
        periodFrom: result.periodFrom,
        periodTo: result.periodTo,
        totals: { incoming: cents(incoming), outgoing: cents(outgoing), net: cents(incoming + outgoing) },
        movements: result.movements.slice(0, BANK_PREVIEW_ROWS).map((m) => ({
          row: m.row,
          bookingDate: m.bookingDate,
          valueDate: m.valueDate,
          amount: m.amount,
          counterpartyName: m.counterpartyName,
          remittance: m.remittance,
          reference: m.transactionId,
          details: m.details,
          entryKind: m.entryKind,
          originalAmount: m.originalAmount,
          originalCurrency: m.originalCurrency,
          providerTransactionId: m.providerTransactionId,
          providerType: m.providerType,
        })),
        skipped: result.skipped,
        fileBalances: result.fileBalances,
      };
    } else {
      interpretation = { ok: false, reason: result.error.code, message: result.error.message, details: { ...result.error.details } };
    }
  }
  return {
    format,
    sheets: raw.sheets,
    sheet: raw.sheet,
    detected: raw.detected,
    rows: raw.rows.slice(0, BANK_PREVIEW_ROWS).map((row) => Array.from({ length: row.length }, (_, index) => rawCellText(row[index]))),
    totalRows: raw.rows.length,
    columnCount: raw.columnCount,
    interpretation,
  };
}
