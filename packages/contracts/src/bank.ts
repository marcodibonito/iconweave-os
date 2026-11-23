import { z } from 'zod';
import { dateSchema, idSchema, type ListResponse, listQueryShape, requiredText } from './common.js';

// Conti bancari ed estratti conto CAMT.053 (puntata 55). Il proprietario registra i suoi conti e carica i file della
// banca; il sistema li legge, controlla i saldi e conserva i movimenti senza doppioni. Nessun servizio esterno.
// Primo passo di un blocco: spese, riconciliazione con le fatture, scrittura su Fatture in Cloud con il consenso e
// bilancio verranno dopo e useranno queste tabelle. Gli IBAN delle controparti sono dati personali: restano qui, mai
// nei dati inviati ai modelli, nelle notifiche o nei registri.

/** Tetto del file caricato (copia di `BANK_STATEMENT_MAX_BYTES` di core, controllata da una prova). */
export const BANK_STATEMENT_MAX_BYTES = 10 * 1024 * 1024;
/** Tetto dei movimenti di un file (copia di `BANK_STATEMENT_MAX_ENTRIES` di core). */
export const BANK_STATEMENT_MAX_ENTRIES = 20_000;

/** Motivi del rifiuto di un file (`reason` della risposta 422 `BANK_STATEMENT_INVALID`), copia di `CAMT_ERROR_CODES`. */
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

/** IBAN come scritto dal proprietario: il controllo vero (lunghezza del paese, modulo 97) lo fa l'API, 422 sul campo. */
const ibanInput = z.string().trim().min(1, 'Campo obbligatorio').max(64, 'Al massimo 64 caratteri');

const booleanQuery = z.enum(['true', 'false'], 'Valore non valido: true o false').transform((value) => value === 'true');

export const bankAccountCreateSchema = z.strictObject({
  name: requiredText(120),
  iban: ibanInput,
  currency: z.enum(BANK_ACCOUNT_CURRENCIES, 'Valuta non ammessa: per ora solo EUR').optional().transform((value) => value ?? 'EUR'),
  active: z.boolean().optional().transform((value) => value ?? true),
});

/** Modifica parziale. L'IBAN si cambia solo finché il conto non ha estratti (altrimenti 409 `BANK_ACCOUNT_IBAN_LOCKED`). */
export const bankAccountUpdateSchema = z.strictObject({
  name: requiredText(120).optional(),
  iban: ibanInput.optional(),
  active: z.boolean().optional(),
});

export const bankAccountListQuerySchema = z.strictObject({
  ...listQueryShape,
  active: booleanQuery.optional(),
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

export interface BankAccountResponse {
  id: string;
  name: string;
  /** IBAN intero: è il conto dell'azienda. */
  iban: string;
  /** IBAN coperto (`IT60 •••• •••• 3456`), per gli elenchi. */
  ibanMasked: string;
  currency: BankAccountCurrency;
  active: boolean;
  /** Il conto ha almeno un estratto: l'IBAN non si cambia più. */
  hasStatements: boolean;
  lastStatement: BankAccountLastStatement | null;
  transactionCount: number;
  createdAt: string;
  updatedAt: string;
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
  ibanMasked: string;
  /** Nome del file (senza percorso); senza nome dichiarato `estratto-conto.xml`. */
  fileName: string;
  fileSha256: string;
  /** Posizione dell'estratto nel file (da 0) e quanti sono nel file. */
  statementIndex: number;
  statementCount: number;
  camtVersion: string;
  messageId: string | null;
  statementRef: string | null;
  periodFrom: string;
  periodTo: string;
  openingBalance: string;
  closingBalance: string;
  /** Movimenti contabilizzati letti, nuovi, già presenti; movimenti non contabilizzati (PDNG e simili) saltati. */
  entriesRead: number;
  entriesNew: number;
  entriesExisting: number;
  pendingSkipped: number;
  uploadedAt: string;
}

/** Esito di `POST /bank-statements` (201). */
export interface BankStatementUploadResponse {
  fileSha256: string;
  fileName: string;
  imports: BankStatementImportResponse[];
  totals: { entriesRead: number; entriesNew: number; entriesExisting: number; pendingSkipped: number };
}

// ---------------------------------------------------------------------------------------------------------------
// Movimenti
// ---------------------------------------------------------------------------------------------------------------

export const BANK_TRANSACTION_DIRECTIONS = ['incoming', 'outgoing'] as const;
export type BankTransactionDirection = (typeof BANK_TRANSACTION_DIRECTIONS)[number];

export const bankTransactionListQuerySchema = z
  .strictObject({
    ...listQueryShape,
    accountId: idSchema.optional(),
    importId: idSchema.optional(),
    from: dateSchema.optional(),
    to: dateSchema.optional(),
    direction: z.enum(BANK_TRANSACTION_DIRECTIONS, 'Verso non valido: incoming o outgoing').optional(),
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
  creditorReference: string | null;
  accountServicerRef: string | null;
  endToEndId: string | null;
  transactionId: string | null;
  bankTransactionCode: string | null;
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
