import { z } from 'zod';
import { dateSchema, idSchema, type ListResponse, listQueryShape, requiredText } from './common.js';
import type { BankTransactionReconciliation } from './payment-matches.js';

// Conti bancari ed estratti conto CAMT.053 (puntata 55). Il proprietario registra i suoi conti e carica i file della
// banca; il sistema li legge, controlla i saldi e conserva i movimenti senza doppioni. Nessun servizio esterno.
// Primo passo di un blocco: spese, riconciliazione con le fatture, scrittura su Fatture in Cloud con il consenso e
// bilancio verranno dopo e useranno queste tabelle. Gli IBAN delle controparti sono dati personali: restano qui, mai
// nei dati inviati ai modelli, nelle notifiche o nei registri.

/** Tetto del file caricato (copia di `BANK_STATEMENT_MAX_BYTES` di core, controllata da una prova). */
export const BANK_STATEMENT_MAX_BYTES = 10 * 1024 * 1024;
/** Tetto dei movimenti di un file (copia di `BANK_STATEMENT_MAX_ENTRIES` di core). */
export const BANK_STATEMENT_MAX_ENTRIES = 20_000;

/** Motivi del rifiuto di un file CSV o Excel (copia di `BANK_FILE_ERROR_CODES` di core, controllata da una prova). */
export const BANK_FILE_ERROR_REASONS_LIST = [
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

/** Motivi del rifiuto di un file (`reason` della risposta 422 `BANK_STATEMENT_INVALID`): `CAMT_ERROR_CODES` e i codici dei file CSV ed Excel. */
export const BANK_STATEMENT_ERROR_REASONS = [
  'CAMT_EMPTY',
  'CAMT_TOO_LARGE',
  'CAMT_ENCODING',
  'CAMT_DTD_FORBIDDEN',
  'CAMT_MALFORMED',
  'CAMT_UNSUPPORTED_VERSION',
  'CAMT_NO_STATEMENT',
  'CAMT_TOO_MANY_ENTRIES',
  'CAMT_FIELD_MISSING',
  'CAMT_FIELD_INVALID',
  'CAMT_IBAN_INVALID',
  'CAMT_CURRENCY_UNSUPPORTED',
  'CAMT_BALANCE_MISSING',
  'CAMT_BALANCE_MISMATCH',
  // estratti CSV ed Excel (puntata 56), copia di `BANK_FILE_ERROR_CODES` di core
  ...BANK_FILE_ERROR_REASONS_LIST,
] as const;
export type BankStatementErrorReason = (typeof BANK_STATEMENT_ERROR_REASONS)[number];

/** Codici delle risposte d'errore dell'area. */
export const BANK_ERROR_CODES = [
  'BANK_ACCOUNT_IBAN_INVALID',
  'BANK_ACCOUNT_IBAN_LOCKED',
  'BANK_ACCOUNT_UNKNOWN',
  'BANK_STATEMENT_INVALID',
  'BANK_STATEMENT_DUPLICATE',
  'BANK_STATEMENT_FILE_NAME_INVALID',
  // profili di lettura dei file CSV ed Excel (puntata 56)
  'BANK_PROFILE_VERSION_CONFLICT',
  'BANK_PROFILE_MISSING',
  // conto PayPal e giroconti (puntata 56)
  'BANK_ACCOUNT_KIND_MISMATCH',
  'BANK_ACCOUNT_DUPLICATE',
  'BANK_STATEMENT_FORMAT_NOT_ALLOWED',
  'INTERNAL_TRANSFER_CONFLICT',
  'INTERNAL_TRANSFER_INVALID',
] as const;
export type BankErrorCode = (typeof BANK_ERROR_CODES)[number];

/** Intestazione con il nome del file caricato (`encodeURIComponent`), facoltativa. */
export const BANK_STATEMENT_FILE_NAME_HEADER = 'x-file-name';
/** Tipo del corpo di `POST /bank-statements`: i byte del file, tali e quali. */
export const BANK_STATEMENT_CONTENT_TYPE = 'application/xml';
/** Lunghezza massima del nome del file conservato. */
export const BANK_STATEMENT_FILE_NAME_MAX = 255;
/** Nome conservato quando il caricamento non ne dichiara uno. */
export const BANK_STATEMENT_DEFAULT_FILE_NAME = 'estratto-conto.xml';

export const BANK_ACCOUNT_CURRENCIES = ['EUR'] as const;
export type BankAccountCurrency = (typeof BANK_ACCOUNT_CURRENCIES)[number];

/** Tipo del conto (fisso dopo la creazione): `bank` con l'IBAN, `paypal` senza IBAN, letto solo da CSV o Excel. */
export const BANK_ACCOUNT_KINDS = ['bank', 'paypal'] as const;
export type BankAccountKind = (typeof BANK_ACCOUNT_KINDS)[number];

/** Identificativo del conto commerciante PayPal: lettere maiuscole e cifre (mai l'email). */
export const BANK_PROVIDER_ACCOUNT_REF_PATTERN = /^[A-Z0-9]{5,32}$/;
const providerAccountRefInput = z
  .string()
  .trim()
  .toUpperCase()
  .regex(BANK_PROVIDER_ACCOUNT_REF_PATTERN, 'Da 5 a 32 lettere e cifre, senza spazi (l’identificativo del conto commerciante, mai l’email)');

/** IBAN come scritto dal proprietario: il controllo vero (lunghezza del paese, modulo 97) lo fa l'API, 422 sul campo. */
const ibanInput = z.string().trim().min(1, 'Campo obbligatorio').max(64, 'Al massimo 64 caratteri');

const booleanQuery = z.enum(['true', 'false'], 'Valore non valido: true o false').transform((value) => value === 'true');

/**
 * Nuovo conto. `kind` predefinito `bank`. Per un conto bancario l'IBAN è obbligatorio e l'identificativo del conto
 * commerciante vietato; per un conto PayPal l'IBAN è vietato e il nome (unico tra i conti PayPal) fa da etichetta: le
 * combinazioni sbagliate le rifiuta l'API con 422 `BANK_ACCOUNT_KIND_MISMATCH` sul campo.
 */
export const bankAccountCreateSchema = z.strictObject({
  kind: z.enum(BANK_ACCOUNT_KINDS, 'Tipo non ammesso: bank o paypal').optional().transform((value) => value ?? 'bank'),
  name: requiredText(120),
  iban: ibanInput.optional(),
  providerAccountRef: providerAccountRefInput.nullable().optional().transform((value) => value ?? null),
  currency: z.enum(BANK_ACCOUNT_CURRENCIES, 'Valuta non ammessa: per ora solo EUR').optional().transform((value) => value ?? 'EUR'),
  active: z.boolean().optional().transform((value) => value ?? true),
});

/** Modifica parziale. L'IBAN si cambia solo finché il conto non ha estratti (altrimenti 409 `BANK_ACCOUNT_IBAN_LOCKED`). */
export const bankAccountUpdateSchema = z.strictObject({
  name: requiredText(120).optional(),
  iban: ibanInput.optional(),
  /** Solo per un conto PayPal e finché non ha caricamenti; null lo toglie. */
  providerAccountRef: providerAccountRefInput.nullable().optional(),
  active: z.boolean().optional(),
});

export const bankAccountListQuerySchema = z.strictObject({
  ...listQueryShape,
  active: booleanQuery.optional(),
  kind: z.enum(BANK_ACCOUNT_KINDS, 'Tipo non ammesso: bank o paypal').optional(),
});

export type BankAccountCreate = z.output<typeof bankAccountCreateSchema>;
export type BankAccountCreateInput = z.input<typeof bankAccountCreateSchema>;
export type BankAccountUpdate = z.output<typeof bankAccountUpdateSchema>;
export type BankAccountUpdateInput = z.input<typeof bankAccountUpdateSchema>;
export type BankAccountListQuery = z.output<typeof bankAccountListQuerySchema>;

/** Ultimo estratto caricato del conto (per data di fine periodo, poi di caricamento). */
export interface BankAccountLastStatement {
  importId: string;
  periodTo: string;
  closingBalance: string;
  uploadedAt: string;
}

export interface BankAccountLastImport {
  importId: string;
  format: BankStatementFormat;
  periodTo: string;
  uploadedAt: string;
  hasBalances: boolean;
}

export interface BankAccountResponse {
  id: string;
  kind: BankAccountKind;
  name: string;
  /** IBAN intero: è il conto dell'azienda. Null per un conto PayPal. */
  iban: string | null;
  /** IBAN coperto (`IT60 •••• •••• 3456`), per gli elenchi. Null per un conto PayPal. */
  ibanMasked: string | null;
  /** Identificativo del conto commerciante PayPal, facoltativo; sempre null per un conto bancario. */
  providerAccountRef: string | null;
  currency: BankAccountCurrency;
  active: boolean;
  /** Il conto ha almeno un estratto: l'IBAN non si cambia più. */
  hasStatements: boolean;
  /** Ultimo estratto con i saldi (CAMT.053, o CSV ed Excel con i saldi scritti): il saldo del conto viene da qui. */
  lastStatement: BankAccountLastStatement | null;
  /** Ultimo caricamento di qualunque formato (per fine periodo, poi caricamento), anche senza saldi. */
  lastImport: BankAccountLastImport | null;
  /** Versione dell'ultimo profilo di lettura per formato; null se non c'è. */
  importProfiles: Record<BankFileFormat, number | null>;
  transactionCount: number;
  createdAt: string;
  updatedAt: string;
}

/** Fino a che giorno arrivano gli estratti di un conto attivo (copia di `BankAccountCoverage` di core). */
export interface BankAccountCoverageResponse {
  id: string;
  name: string;
  kind: BankAccountKind;
  /** `stale` oltre `staleDays` giorni dall'ultimo coperto, `never` se nessun estratto è stato caricato. */
  state: 'never' | 'fresh' | 'stale';
  coveredUntil: string | null;
  /** Giorni di calendario passati da `coveredUntil`. */
  days: number | null;
}

/** `GET /bank-accounts/coverage`: solo i conti attivi, mai IBAN né importi. */
export interface BankCoverageResponse {
  /** Oggi a Roma. */
  today: string;
  /** Soglia in giorni, proposta e non approvata (`BANK_STATEMENT_STALE_DAYS` di core). */
  staleDays: number;
  accounts: BankAccountCoverageResponse[];
}

// ---------------------------------------------------------------------------------------------------------------
// Caricamenti
// ---------------------------------------------------------------------------------------------------------------

export const bankStatementListQuerySchema = z.strictObject({
  ...listQueryShape,
  accountId: idSchema.optional(),
});
export type BankStatementListQuery = z.output<typeof bankStatementListQuerySchema>;

/** Un estratto (`Stmt`) di un file caricato: un file con più estratti ha più righe con la stessa impronta. */
export interface BankStatementImportResponse {
  id: string;
  accountId: string;
  accountName: string;
  accountKind: BankAccountKind;
  ibanMasked: string | null;
  /** Nome del file (senza percorso); senza nome dichiarato `estratto-conto.xml` (`.csv`, `.xlsx`). */
  fileName: string;
  fileSha256: string;
  /** Posizione dell'estratto nel file (da 0) e quanti sono nel file. */
  statementIndex: number;
  statementCount: number;
  /** Formato del file: CAMT.053, CSV o Excel. */
  format: BankStatementFormat;
  /** Versione CAMT.053; null per CSV ed Excel. */
  camtVersion: string | null;
  /** Profilo di lettura usato (CSV ed Excel) e sua versione; null per il CAMT.053. */
  profileId: string | null;
  profileVersion: number | null;
  messageId: string | null;
  statementRef: string | null;
  periodFrom: string;
  periodTo: string;
  /** Saldi: sempre per il CAMT.053; per CSV ed Excel solo se scritti dal proprietario (altrimenti null). */
  openingBalance: string | null;
  closingBalance: string | null;
  /** Quali saldi ha scritto il proprietario (CSV ed Excel): l'altro, se uno solo, viene dai movimenti. */
  declaredBalances: BankDeclaredBalances | null;
  /** Movimenti contabilizzati letti, nuovi, già presenti; movimenti non contabilizzati (PDNG e simili) saltati. */
  entriesRead: number;
  entriesNew: number;
  entriesExisting: number;
  /**
   * Movimenti già presenti senza i dettagli dell'operazione che li hanno ricevuti da questo file (arricchimento, puntata
   * 57 prompt 4): sono tra i già presenti, una volta sola per movimento.
   */
  entriesEnriched: number;
  pendingSkipped: number;
  /** Righe del file saltate (CSV ed Excel): per motivo e, per lo stato non completato, per testo dello stato. */
  skipped: BankFileSkippedCounts;
  uploadedAt: string;
  /**
   * Caricamento precedente dello stesso file (stessa impronta e stessa posizione nel file), il più recente prima di
   * questo; null se è il primo. Solo un CSV o un Excel rientra, e solo con un'altra versione del profilo (puntata 57,
   * prompt 5): ricavato alla lettura, mai salvato.
   */
  previousImport: BankPreviousImport | null;
}

/** Caricamento precedente dello stesso file, visto da un caricamento successivo. */
export interface BankPreviousImport {
  id: string;
  uploadedAt: string;
  /** Versione del profilo di lettura con cui era stato letto; null per il CAMT.053. */
  profileVersion: number | null;
}

/**
 * Perché un file è un doppione (`BANK_STATEMENT_DUPLICATE`, campo `reason` dell'errore, con `importId` del caricamento
 * di prima): `SAME_FILE` lo stesso CAMT.053 (che non ha profilo); `SAME_PROFILE` lo stesso CSV o Excel letto con la
 * stessa versione del profilo (`profileVersion`); `OTHER_ACCOUNT` lo stesso file già caricato su un altro conto.
 */
export const BANK_STATEMENT_DUPLICATE_REASONS = ['SAME_FILE', 'SAME_PROFILE', 'OTHER_ACCOUNT'] as const;
export type BankStatementDuplicateReason = (typeof BANK_STATEMENT_DUPLICATE_REASONS)[number];

/** Motivi per cui una riga di un CSV o Excel non diventa movimento (copia di `BANK_FILE_SKIP_REASONS` di core). */
export const BANK_FILE_SKIP_REASONS = ['STATUS_NOT_COMPLETED', 'FOREIGN_CURRENCY_CONVERTED', 'FOREIGN_CURRENCY_NOT_CONVERTED', 'ZERO_AMOUNT'] as const;
export type BankFileSkipReason = (typeof BANK_FILE_SKIP_REASONS)[number];

export interface BankFileSkippedCounts {
  reasons: Partial<Record<BankFileSkipReason, number>>;
  statuses: Record<string, number>;
}

/** Esito di `POST /bank-statements` (201). */
export interface BankStatementUploadResponse {
  fileSha256: string;
  fileName: string;
  imports: BankStatementImportResponse[];
  totals: { entriesRead: number; entriesNew: number; entriesExisting: number; entriesEnriched: number; pendingSkipped: number };
  /** Righe saltate del file (vuoto per il CAMT.053). */
  skipped: BankFileSkippedCounts;
}

// ---------------------------------------------------------------------------------------------------------------
// Movimenti
// ---------------------------------------------------------------------------------------------------------------

export const BANK_TRANSACTION_DIRECTIONS = ['incoming', 'outgoing'] as const;
export type BankTransactionDirection = (typeof BANK_TRANSACTION_DIRECTIONS)[number];
export const BANK_TRANSACTION_TRANSFER_FILTERS = ['none', 'confirmed'] as const;
export type BankTransactionTransferFilter = (typeof BANK_TRANSACTION_TRANSFER_FILTERS)[number];
/** Filtro `match` (riconciliazione, puntata 57): senza fattura, abbinati del tutto, abbinati in parte. */
export const BANK_TRANSACTION_MATCH_FILTERS = ['unmatched', 'matched', 'partial'] as const;
export type BankTransactionMatchFilter = (typeof BANK_TRANSACTION_MATCH_FILTERS)[number];
/** `transaction`: l'operazione (per PayPal il lordo); `fee`: la commissione PayPal, movimento collegato al lordo. */
export const BANK_TRANSACTION_ENTRY_KINDS = ['transaction', 'fee'] as const;
export type BankTransactionEntryKind = (typeof BANK_TRANSACTION_ENTRY_KINDS)[number];

/** Giroconto confermato che coinvolge il movimento, visto dal movimento. */
export interface BankTransactionInternalTransfer {
  id: string;
  /** Il movimento è l'uscita (`outgoing`) o l'entrata (`incoming`) del giroconto. */
  side: BankTransactionDirection;
  otherTransactionId: string;
  otherAccountId: string;
  otherAccountName: string;
  otherBookingDate: string;
  createdAt: string;
}

/** Commissione collegata a un movimento lordo (PayPal). */
export interface BankTransactionFee {
  id: string;
  amount: string;
}

export const bankTransactionListQuerySchema = z
  .strictObject({
    ...listQueryShape,
    accountId: idSchema.optional(),
    importId: idSchema.optional(),
    from: dateSchema.optional(),
    to: dateSchema.optional(),
    direction: z.enum(BANK_TRANSACTION_DIRECTIONS, 'Verso non valido: incoming o outgoing').optional(),
    /** Giroconto: `none` i movimenti senza giroconto confermato, `confirmed` quelli con. */
    transfer: z.enum(BANK_TRANSACTION_TRANSFER_FILTERS, 'Valore non valido: none o confirmed').optional(),
    /** Riconciliazione: `unmatched` senza abbinamenti (commissioni e giroconti esclusi), `matched`, `partial`. */
    match: z.enum(BANK_TRANSACTION_MATCH_FILTERS, 'Valore non valido: unmatched, matched o partial').optional(),
  })
  .refine((value) => !value.from || !value.to || value.from <= value.to, {
    message: 'Intervallo non valido: from deve precedere to',
    path: ['to'],
  });
export type BankTransactionListQuery = z.output<typeof bankTransactionListQuerySchema>;

export interface BankTransactionResponse {
  id: string;
  accountId: string;
  accountName: string;
  importId: string;
  bookingDate: string;
  valueDate: string | null;
  /** Importo con il segno, stringa decimale esatta: positivo in entrata, negativo in uscita. */
  amount: string;
  currency: 'EUR';
  direction: BankTransactionDirection;
  reversal: boolean;
  /** Dettagli del movimento: più di uno ⇒ movimento cumulativo (più operazioni in una riga). */
  batchCount: number;
  counterpartyName: string | null;
  /** IBAN della controparte: dato personale, solo qui e nella scheda. */
  counterpartyIban: string | null;
  remittance: string | null;
  /**
   * Dettagli dell'operazione (colonna lunga dei file CSV ed Excel, puntata 57 prompt 4), interi, fino a
   * `BANK_DETAILS_MAX_LENGTH` caratteri; null se il file non li portava. Possono contenere nomi e IBAN: dati personali.
   */
  details: string | null;
  /** Caricamento da cui vengono i dettagli, se sono arrivati dopo il movimento (arricchimento); null altrimenti. */
  detailsImportId: string | null;
  creditorReference: string | null;
  accountServicerRef: string | null;
  endToEndId: string | null;
  transactionId: string | null;
  bankTransactionCode: string | null;
  /** Conto PayPal e giroconti (puntata 56). */
  accountKind: BankAccountKind;
  entryKind: BankTransactionEntryKind;
  /** Per una commissione: il movimento lordo a cui appartiene. */
  parentTransactionId: string | null;
  /** Per un movimento lordo: la sua commissione, se c'è. */
  fee: BankTransactionFee | null;
  /** Importo e valuta d'origine di un pagamento in un'altra valuta convertito in euro (solo informazione). */
  originalAmount: string | null;
  originalCurrency: string | null;
  /** Codici e tipo dell'operazione come li dà PayPal. */
  providerTransactionId: string | null;
  providerReferenceId: string | null;
  providerType: string | null;
  internalTransfer: BankTransactionInternalTransfer | null;
  /** Riconciliazione con le rate delle fatture (puntata 57). */
  reconciliation: BankTransactionReconciliation;
  createdAt: string;
}

/** Somme esatte di tutti i movimenti filtrati (non solo della pagina): uscite negative, saldo = entrate + uscite. */
export interface BankTransactionTotals {
  count: number;
  currency: 'EUR';
  incoming: string;
  outgoing: string;
  net: string;
}

export interface BankTransactionListResponse extends ListResponse<BankTransactionResponse> {
  totals: BankTransactionTotals;
}

// ---------------------------------------------------------------------------------------------------------------
// Estratti CSV ed Excel: profili di lettura (puntata 56)
// ---------------------------------------------------------------------------------------------------------------
// Le colonne cambiano da banca a banca: il proprietario scrive per ogni conto e formato un profilo (riga delle
// intestazioni, righe da saltare, separatori, formato della data, colonne), a versioni in sola aggiunta. Le costanti
// sono copie di quelle di core (`bank-file-profile-rules.ts`), controllate da una prova; la lettura vera la fa core.

export const BANK_STATEMENT_FORMATS = ['camt053', 'csv', 'xlsx'] as const;
export type BankStatementFormat = (typeof BANK_STATEMENT_FORMATS)[number];

export const BANK_FILE_FORMATS = ['csv', 'xlsx'] as const;
export type BankFileFormat = (typeof BANK_FILE_FORMATS)[number];

export const BANK_CSV_DELIMITERS = [';', ',', '\t', '|'] as const;
export type BankCsvDelimiter = (typeof BANK_CSV_DELIMITERS)[number];
export const BANK_CSV_ENCODINGS = ['utf-8', 'windows-1252', 'iso-8859-1'] as const;
export type BankCsvEncoding = (typeof BANK_CSV_ENCODINGS)[number];
export const BANK_DATE_FORMATS = ['dd/mm/yyyy', 'dd-mm-yyyy', 'dd.mm.yyyy', 'yyyy-mm-dd', 'dd/mm/yy', 'excel_serial'] as const;
export type BankDateFormat = (typeof BANK_DATE_FORMATS)[number];
export const BANK_DECIMAL_SEPARATORS = [',', '.'] as const;
export const BANK_THOUSANDS_SEPARATORS = ['none', '.', ',', ' ', "'"] as const;
/** `file`: saldi ricavati dal saldo progressivo del file (rapporto delle attività PayPal). */
export const BANK_DECLARED_BALANCES = ['opening', 'closing', 'both', 'file'] as const;
export type BankDeclaredBalances = (typeof BANK_DECLARED_BALANCES)[number];

/** Tetti dei file CSV ed Excel (copie di core). */
export const BANK_FILE_MAX_ROWS = 20_000;
export const BANK_FILE_MAX_COLUMNS = 60;
export const BANK_FILE_MAX_CELL_LENGTH = 2000;
export const BANK_PREVIEW_ROWS = 20;
export const BANK_PROFILE_MAX_SKIP = 100;
export const BANK_PROFILE_MAX_HEADER_ROW = 100;
export const BANK_PROFILE_HEADER_MAX_LENGTH = 120;
/** Tetti dei testi di un movimento (copie di core): causale, dettagli dell'operazione, controparte, riferimento. */
export const BANK_REMITTANCE_MAX_LENGTH = 2000;
export const BANK_DETAILS_MAX_LENGTH = 2000;
export const BANK_COUNTERPARTY_MAX_LENGTH = 200;
export const BANK_REFERENCE_MAX_LENGTH = 140;
/** Colonne facoltative della forma 2 (rapporto delle attività, PayPal): copia di `BANK_ACTIVITY_COLUMNS` di core. */
export const BANK_ACTIVITY_COLUMNS = ['time', 'fee', 'net', 'status', 'type', 'currency', 'transactionId', 'referenceId', 'balance'] as const;
export type BankActivityColumn = (typeof BANK_ACTIVITY_COLUMNS)[number];
/** Tetti degli stati considerati completati (copia di core). */
export const BANK_PROFILE_MAX_STATUSES = 20;
export const BANK_PROFILE_STATUS_MAX_LENGTH = 60;

/** Tipi del corpo di `POST /bank-statements` e `POST /bank-statements/preview` per CSV ed Excel. */
export const BANK_CSV_CONTENT_TYPE = 'text/csv';
export const BANK_XLSX_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
/** Tipo di una cartella di lavoro con macro (`.xlsm`): sempre rifiutato (415). */
export const BANK_XLSM_CONTENT_TYPE = 'application/vnd.ms-excel.sheet.macroEnabled.12';
export const BANK_FILE_CONTENT_TYPES: Readonly<Record<BankFileFormat, string>> = { csv: BANK_CSV_CONTENT_TYPE, xlsx: BANK_XLSX_CONTENT_TYPE };
export const BANK_DEFAULT_FILE_NAMES: Readonly<Record<BankStatementFormat, string>> = {
  camt053: 'estratto-conto.xml',
  csv: 'estratto-conto.csv',
  xlsx: 'estratto-conto.xlsx',
};

/** Intestazioni del caricamento CSV ed Excel: il conto (non si legge dal file) e i saldi facoltativi. */
export const BANK_STATEMENT_ACCOUNT_HEADER = 'x-bank-account-id';
export const BANK_STATEMENT_OPENING_HEADER = 'x-bank-opening-balance';
export const BANK_STATEMENT_CLOSING_HEADER = 'x-bank-closing-balance';
/** Intestazione dell'anteprima con un profilo non salvato (`encodeURIComponent` del JSON). */
export const BANK_PREVIEW_PROFILE_HEADER = 'x-bank-import-profile';

const LETTER = /^[A-Z]{1,2}$/;

/** Indice (da 0) di una lettera di colonna (`A` ⇒ 0, `BH` ⇒ 59). */
export function bankColumnIndex(letter: string): number {
  let index = 0;
  for (const char of letter) index = index * 26 + (char.charCodeAt(0) - 64);
  return index - 1;
}

/** Lettera della colonna (da 0): 0 ⇒ A, 26 ⇒ AA. */
export function bankColumnLetter(index: number): string {
  let n = index + 1;
  let letters = '';
  while (n > 0) {
    const rest = (n - 1) % 26;
    letters = String.fromCharCode(65 + rest) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

export const bankColumnRefSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('header'),
    header: z.string().trim().min(1, 'Scrivi l’intestazione della colonna').max(BANK_PROFILE_HEADER_MAX_LENGTH, `Al massimo ${BANK_PROFILE_HEADER_MAX_LENGTH} caratteri`),
  }),
  z.strictObject({
    kind: z.literal('letter'),
    letter: z
      .string()
      .trim()
      .toUpperCase()
      .regex(LETTER, 'Una lettera di colonna (A, B, … BH)')
      .refine((value) => bankColumnIndex(value) < BANK_FILE_MAX_COLUMNS, `Al più ${BANK_FILE_MAX_COLUMNS} colonne: fino alla BH`),
  }),
]);
export type BankColumnRef = z.output<typeof bankColumnRefSchema>;

const amountColumnsSchema = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('single'), amount: bankColumnRefSchema }),
  z.strictObject({ mode: z.literal('debit_credit'), debit: bankColumnRefSchema, credit: bankColumnRefSchema }),
]);

/** Colonna facoltativa nuova: assente nei profili salvati prima, vale null. */
const optionalColumn = bankColumnRefSchema.nullable().optional().transform((value) => value ?? null);

const columnsSchema = z.strictObject({
  bookingDate: bankColumnRefSchema,
  valueDate: bankColumnRefSchema.nullable(),
  amount: amountColumnsSchema,
  description: bankColumnRefSchema.nullable(),
  /**
   * Dettagli dell'operazione (puntata 57, prompt 4): la colonna lunga con la causale vera, fino a
   * `BANK_DETAILS_MAX_LENGTH` caratteri, mai troncata. Facoltativa: assente nei profili salvati prima, vale null.
   */
  details: optionalColumn,
  counterparty: bankColumnRefSchema.nullable(),
  reference: bankColumnRefSchema.nullable(),
  // forma 2: rapporto delle attività (PayPal). Con almeno una di queste il file si legge riga per riga con stato,
  // commissione, valuta, codici e saldo progressivo (`bank-file-profile-rules.ts` di core).
  time: optionalColumn,
  fee: optionalColumn,
  net: optionalColumn,
  status: optionalColumn,
  type: optionalColumn,
  currency: optionalColumn,
  transactionId: optionalColumn,
  referenceId: optionalColumn,
  balance: optionalColumn,
});

const completedStatusesSchema = z
  .array(z.string().trim().min(1, 'Uno stato non può essere vuoto').max(BANK_PROFILE_STATUS_MAX_LENGTH, `Al massimo ${BANK_PROFILE_STATUS_MAX_LENGTH} caratteri`))
  .max(BANK_PROFILE_MAX_STATUSES, `Al massimo ${BANK_PROFILE_MAX_STATUSES} stati`)
  .optional()
  .transform((value) => value ?? []);

const count = (max: number, message: string) => z.int(message).min(0, message).max(max, `Al massimo ${max}`);

const commonShape = {
  headerRow: z.int('Un numero di riga').min(1, 'Le righe si contano da 1').max(BANK_PROFILE_MAX_HEADER_ROW, `Al massimo la riga ${BANK_PROFILE_MAX_HEADER_ROW}`).nullable(),
  skipTop: count(BANK_PROFILE_MAX_SKIP, 'Un numero di righe, da 0'),
  skipBottom: count(BANK_PROFILE_MAX_SKIP, 'Un numero di righe, da 0'),
  dateFormat: z.enum(BANK_DATE_FORMATS, 'Formato della data non ammesso'),
  decimalSeparator: z.enum(BANK_DECIMAL_SEPARATORS, 'Separatore dei decimali non ammesso: virgola o punto'),
  thousandsSeparator: z.enum(BANK_THOUSANDS_SEPARATORS, 'Separatore delle migliaia non ammesso'),
  columns: columnsSchema,
  /** Stati che contano come completati (solo con la colonna dello stato): le altre righe si saltano e si contano. */
  completedStatuses: completedStatusesSchema,
};

const sheetSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('index'), index: z.int('Un numero di foglio').min(1, 'I fogli si contano da 1').max(255, 'Al massimo 255') }),
  z.strictObject({ kind: z.literal('name'), name: z.string().trim().min(1, 'Scrivi il nome del foglio').max(31, 'Al massimo 31 caratteri, come in Excel') }),
]);

type ColumnsOutput = z.output<typeof columnsSchema>;
type ProfileIssueContext = { addIssue: (issue: { code: 'custom'; message: string; path: Array<string | number> }) => void };

/** Regole tra i campi del profilo: intestazioni solo con la riga delle intestazioni, separatori diversi, dare ≠ avere. */
function checkProfile(
  value: { headerRow: number | null; decimalSeparator: string; thousandsSeparator: string; columns: ColumnsOutput; completedStatuses: string[] },
  context: ProfileIssueContext,
): void {
  if (value.decimalSeparator === value.thousandsSeparator) {
    context.addIssue({ code: 'custom', message: 'Il separatore delle migliaia deve essere diverso da quello dei decimali', path: ['thousandsSeparator'] });
  }
  const refs: Array<[string[], BankColumnRef | null]> = [
    [['columns', 'bookingDate'], value.columns.bookingDate],
    [['columns', 'valueDate'], value.columns.valueDate],
    ...(value.columns.amount.mode === 'single'
      ? ([[['columns', 'amount', 'amount'], value.columns.amount.amount]] as Array<[string[], BankColumnRef]>)
      : ([
          [['columns', 'amount', 'debit'], value.columns.amount.debit],
          [['columns', 'amount', 'credit'], value.columns.amount.credit],
        ] as Array<[string[], BankColumnRef]>)),
    [['columns', 'description'], value.columns.description],
    [['columns', 'details'], value.columns.details],
    [['columns', 'counterparty'], value.columns.counterparty],
    [['columns', 'reference'], value.columns.reference],
    ...BANK_ACTIVITY_COLUMNS.map((name): [string[], BankColumnRef | null] => [['columns', name], value.columns[name]]),
  ];
  if (value.columns.status !== null && value.completedStatuses.length === 0) {
    context.addIssue({ code: 'custom', message: 'Con la colonna dello stato indica almeno uno stato completato (per esempio «Completata»)', path: ['completedStatuses'] });
  }
  if (value.columns.status === null && value.completedStatuses.length > 0) {
    context.addIssue({ code: 'custom', message: 'Gli stati completati servono solo con la colonna dello stato', path: ['completedStatuses'] });
  }
  if (value.headerRow === null) {
    for (const [path, ref] of refs) {
      if (ref?.kind === 'header') {
        context.addIssue({ code: 'custom', message: 'Senza riga delle intestazioni le colonne si indicano per lettera', path: [...path, 'header'] });
      }
    }
  }
  if (value.columns.amount.mode === 'debit_credit') {
    const { debit, credit } = value.columns.amount;
    const same =
      debit.kind === credit.kind &&
      (debit.kind === 'letter' ? debit.letter === (credit as { letter: string }).letter : debit.header.toLowerCase() === (credit as { header: string }).header.toLowerCase());
    if (same) context.addIssue({ code: 'custom', message: 'Dare e avere sono due colonne diverse', path: ['columns', 'amount', 'credit'] });
  }
}

export const bankCsvProfileSchema = z
  .strictObject({
    format: z.literal('csv'),
    delimiter: z.enum(BANK_CSV_DELIMITERS, 'Separatore non ammesso: punto e virgola, virgola, tabulazione o barra verticale'),
    encoding: z.enum(BANK_CSV_ENCODINGS, 'Codifica non ammessa'),
    ...commonShape,
  })
  .superRefine(checkProfile);

export const bankXlsxProfileSchema = z
  .strictObject({
    format: z.literal('xlsx'),
    sheet: sheetSchema,
    ...commonShape,
  })
  .superRefine(checkProfile);

/** Profilo di lettura: la forma e le regole tra i campi. Il database ne controlla solo la forma essenziale. */
export const bankImportProfileConfigSchema = z.discriminatedUnion('format', [bankCsvProfileSchema, bankXlsxProfileSchema]);
export type BankImportProfileConfig = z.output<typeof bankImportProfileConfigSchema>;
export type BankImportProfileConfigInput = z.input<typeof bankImportProfileConfigSchema>;

export const bankFileFormatParamSchema = z.enum(BANK_FILE_FORMATS, 'Formato non ammesso: csv o xlsx');

/** `PUT /bank-accounts/{id}/import-profiles/{format}`: versione nuova con compare-and-set sull'ultima vista. */
export const bankImportProfilePutSchema = z.strictObject({
  expectedVersion: z.int('Versione non valida').min(0, 'Versione non valida'),
  config: bankImportProfileConfigSchema,
});
export type BankImportProfilePut = z.output<typeof bankImportProfilePutSchema>;
export type BankImportProfilePutInput = z.input<typeof bankImportProfilePutSchema>;

export interface BankImportProfileResponse {
  id: string;
  accountId: string;
  format: BankFileFormat;
  version: number;
  config: BankImportProfileConfig;
  createdAt: string;
}

export interface BankImportProfileFormatState {
  /** Ultima versione, o null se il profilo non c'è ancora (allora `version` è 0). */
  current: BankImportProfileResponse | null;
  version: number;
  /** Tutte le versioni, dalla più recente. */
  history: BankImportProfileResponse[];
}

export interface BankImportProfilesResponse {
  accountId: string;
  profiles: Record<BankFileFormat, BankImportProfileFormatState>;
}

/** Saldo scritto dal proprietario: cifre con il meno facoltativo, virgola o punto per i decimali, al più due decimali. */
export const bankDeclaredBalanceSchema = z
  .string()
  .trim()
  .regex(/^-?\d{1,12}(?:[.,]\d{1,2})?$/, 'Un importo come 1234,56 (senza separatore delle migliaia; il meno per un saldo a debito)')
  .transform((value) => {
    const [integer, fraction = ''] = value.replace(',', '.').split('.');
    return `${integer}.${fraction.padEnd(2, '0')}`;
  });

/** Intestazioni del caricamento CSV ed Excel, come le legge l'API (`field`: `accountId`, `openingBalance`, `closingBalance`). */
export const bankFileUploadOptionsSchema = z.strictObject({
  accountId: idSchema,
  openingBalance: bankDeclaredBalanceSchema.optional(),
  closingBalance: bankDeclaredBalanceSchema.optional(),
});
export type BankFileUploadOptions = z.output<typeof bankFileUploadOptionsSchema>;

/** Movimento interpretato dall'anteprima (non salvato). */
export interface BankPreviewMovement {
  row: number;
  bookingDate: string;
  valueDate: string | null;
  amount: string;
  counterpartyName: string | null;
  remittance: string | null;
  /** Dettagli dell'operazione letti dalla colonna `details` del profilo, interi; null senza la colonna o con la cella vuota. */
  details: string | null;
  reference: string | null;
  /** Commissione collegata (PayPal) o operazione. */
  entryKind: BankTransactionEntryKind;
  originalAmount: string | null;
  originalCurrency: string | null;
  providerTransactionId: string | null;
  providerType: string | null;
}

export type BankPreviewInterpretation =
  | {
      ok: true;
      movementCount: number;
      periodFrom: string;
      periodTo: string;
      totals: { incoming: string; outgoing: string; net: string };
      /** I primi `BANK_PREVIEW_ROWS` movimenti. */
      movements: BankPreviewMovement[];
      /** Righe saltate per motivo e per stato. */
      skipped: BankFileSkippedCounts;
      /** Saldi ricavati dal saldo progressivo del file; null senza la colonna del saldo. */
      fileBalances: { openingBalance: string; closingBalance: string } | null;
    }
  | { ok: false; reason: BankStatementErrorReason; message: string; details: Record<string, string | number> };

/** Esito di `POST /bank-statements/preview`: nulla si salva. */
export interface BankStatementPreviewResponse {
  format: BankFileFormat;
  /** Fogli del file Excel (null per il CSV) e foglio mostrato. */
  sheets: string[] | null;
  sheet: string | null;
  /** Separatore e codifica usati per un CSV senza profilo (suggeriti, non salvati); null con il profilo o per Excel. */
  detected: { delimiter: BankCsvDelimiter; encoding: BankCsvEncoding } | null;
  /** Prime `BANK_PREVIEW_ROWS` righe come testo (righe numerate da 1, colonne dalla A). */
  rows: string[][];
  totalRows: number;
  columnCount: number;
  /** Movimenti letti con il profilo indicato, o il primo errore; null senza profilo. */
  interpretation: BankPreviewInterpretation | null;
}
// ---------------------------------------------------------------------------------------------------------------
// Profilo proposto per il rapporto delle attività di PayPal (puntata 56)
// ---------------------------------------------------------------------------------------------------------------
// Italiano: intestazioni verificate su un rapporto «Attività» vero in CSV il 24/11/2026 (virgola, UTF-8, valori tra
// virgolette, intestazione alla riga 1, 18 colonne: «Data», «Ora», «Fuso orario», «Descrizione», «Valuta», «Lordo »,
// «Tariffa », «Netto», «Saldo», «Codice transazione», «Indirizzo email mittente», «Nome», «Nome banca», «Conto
// bancario», «Importo per spedizione e imballaggio», «IVA», «N. fattura pro-forma», «Codice transazione di
// riferimento»; «Lordo » e «Tariffa » finiscono con uno spazio, che il confronto delle intestazioni ignora). Il rapporto
// non ha colonne di stato né di tipo: il tipo dell'operazione è nella «Descrizione», che fa anche da causale; il
// riferimento del movimento è il «N. fattura pro-forma». Inglese: stessa struttura con le intestazioni che PayPal
// usa in inglese, NON ancora verificate su un file vero: l'interfaccia lo dice e il proprietario le controlla con
// l'anteprima prima di salvare. Nessuna colonna dell'email, del conto bancario o dell'IVA (dati che non servono). Le
// date in inglese degli Stati Uniti (mese/giorno/anno) non sono ammesse: con quel formato il profilo va cambiato a mano.

export const BANK_PAYPAL_PRESET_LANGUAGES = ['it', 'en'] as const;
export type BankPaypalPresetLanguage = (typeof BANK_PAYPAL_PRESET_LANGUAGES)[number];

/** Lingue del profilo proposto verificate su un rapporto vero (le altre vanno controllate con l'anteprima). */
export const BANK_PAYPAL_PRESET_VERIFIED: Readonly<Record<BankPaypalPresetLanguage, boolean>> = { it: true, en: false };

const presetHeader = (header: string): BankColumnRef => ({ kind: 'header', header });

function paypalPreset(language: BankPaypalPresetLanguage): z.output<typeof bankCsvProfileSchema> {
  const words =
    language === 'it'
      ? {
          date: 'Data', time: 'Ora', name: 'Nome', description: 'Descrizione', currency: 'Valuta', gross: 'Lordo', fee: 'Tariffa', net: 'Netto',
          id: 'Codice transazione', ref: 'Codice transazione di riferimento', invoice: 'N. fattura pro-forma', balance: 'Saldo',
        }
      : {
          date: 'Date', time: 'Time', name: 'Name', description: 'Description', currency: 'Currency', gross: 'Gross', fee: 'Fee', net: 'Net',
          id: 'Transaction ID', ref: 'Reference Txn ID', invoice: 'Invoice Number', balance: 'Balance',
        };
  return {
    format: 'csv',
    delimiter: ',',
    encoding: 'utf-8',
    headerRow: 1,
    skipTop: 0,
    skipBottom: 0,
    dateFormat: 'dd/mm/yyyy',
    decimalSeparator: language === 'it' ? ',' : '.',
    thousandsSeparator: language === 'it' ? '.' : ',',
    columns: {
      bookingDate: presetHeader(words.date),
      valueDate: null,
      amount: { mode: 'single', amount: presetHeader(words.gross) },
      description: presetHeader(words.description),
      // il rapporto «Attività» non ha una colonna di dettagli lunghi
      details: null,
      counterparty: presetHeader(words.name),
      reference: presetHeader(words.invoice),
      time: presetHeader(words.time),
      fee: presetHeader(words.fee),
      net: presetHeader(words.net),
      // il rapporto «Attività» non ha la colonna dello stato: contiene solo operazioni completate
      status: null,
      type: presetHeader(words.description),
      currency: presetHeader(words.currency),
      transactionId: presetHeader(words.id),
      referenceId: presetHeader(words.ref),
      balance: presetHeader(words.balance),
    },
    completedStatuses: [],
  };
}

/** Profili CSV proposti per PayPal, per lingua del rapporto: l'italiano verificato su un file vero, l'inglese no. */
export const BANK_PAYPAL_PRESETS: Readonly<Record<BankPaypalPresetLanguage, z.output<typeof bankCsvProfileSchema>>> = {
  it: paypalPreset('it'),
  en: paypalPreset('en'),
};

/** Avvertenza fissa mostrata con il profilo proposto. */
export const BANK_PAYPAL_PRESET_NOTE =
  'Profilo proposto: le intestazioni in italiano sono state verificate su un rapporto «Attività» vero in CSV il 24/11/2026; quelle in inglese non ancora. In ogni caso, prima di salvarlo controlla con l’anteprima che colonne, separatori e formato della data corrispondano al tuo file.';
