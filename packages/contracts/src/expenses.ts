import { z } from 'zod';
import { amountSchema, dateSchema, idSchema, type ListResponse, listQueryShape } from './common.js';
import type { BankAccountKind } from './bank.js';

// Spese dell'azienda (puntata 59): un solo elenco, per mese e per categoria, senza doppioni, calcolato alla lettura e
// mai salvato. Tre origini: le fatture e le spese ricevute lette da Fatture in Cloud; le uscite di banca o PayPal senza
// fattura, classificate dal proprietario; le spese inserite a mano con il riferimento della ricevuta (senza il file).
// Le categorie sono quelle dei documenti ricevuti in Fatture in Cloud, lette dall'importazione. Nessuna regola e nessun
// modello sceglie una categoria: la sceglie il proprietario. Controparti, causali e dettagli sono dati personali: restano
// nell'interfaccia del proprietario, mai nei log, nelle notifiche o verso i modelli. Le costanti sono copie di quelle di
// core (`expense-rules.ts`), controllate da una prova.

/** Operazione che legge le categorie (L0, agente `cfo`, risorsa `fic:azienda-configurata`). */
export const FIC_EXPENSE_CATEGORIES_OPERATION = 'fic.received_document_categories.list';

export const EXPENSE_ORIGINS = ['invoice', 'bank', 'fee', 'manual'] as const;
export type ExpenseOrigin = (typeof EXPENSE_ORIGINS)[number];

export const EXPENSE_CLASSIFICATION_OUTCOMES = ['expense', 'not_expense'] as const;
export type ExpenseClassificationOutcome = (typeof EXPENSE_CLASSIFICATION_OUTCOMES)[number];
/** Tipi di versione: un esito o l'annullamento, che riporta il movimento a «da classificare». */
export const EXPENSE_CLASSIFICATION_KINDS = ['expense', 'not_expense', 'cancelled'] as const;
export type ExpenseClassificationKind = (typeof EXPENSE_CLASSIFICATION_KINDS)[number];

/** Tetti dei testi (copia di `EXPENSE_TEXT_LIMITS` di core). */
export const EXPENSE_TEXT_LIMITS = Object.freeze({
  category: 200,
  note: 500,
  reason: 500,
  counterparty: 200,
  description: 500,
  receiptNumber: 100,
  receiptIssuer: 200,
});

/** Movimenti al più in una classificazione in blocco (copia di core). */
export const EXPENSE_BATCH_MAX = 50;

/** Perché un movimento non si classifica (copia di core). */
export const EXPENSE_CLASSIFICATION_BLOCKERS = [
  'MOVEMENT_NOT_OUTGOING',
  'MOVEMENT_IN_TRANSFER',
  'MOVEMENT_MATCHED',
  'MOVEMENT_PAYS_MANUAL_EXPENSE',
] as const;
export type ExpenseClassificationBlocker = (typeof EXPENSE_CLASSIFICATION_BLOCKERS)[number];

/** Perché un movimento non è il pagamento di una spesa a mano (copia di core). */
export const MANUAL_EXPENSE_PAYMENT_BLOCKERS = [
  ...EXPENSE_CLASSIFICATION_BLOCKERS,
  'MOVEMENT_IS_FEE',
  'AMOUNT_MISMATCH',
  'CURRENCY_NOT_EUR',
  'MOVEMENT_CLASSIFIED',
] as const;
export type ManualExpensePaymentBlocker = (typeof MANUAL_EXPENSE_PAYMENT_BLOCKERS)[number];

export const EXPENSE_ERROR_CODES = [
  // categoria inesistente o non più presente in Fatture in Cloud (`field: 'categoryId'`)
  'EXPENSE_CATEGORY_INVALID',
  // movimento che non si classifica (corpo con `blockers`)
  'EXPENSE_NOT_CLASSIFIABLE',
  // classificazione cambiata da un'altra pagina (`field: 'expectedVersion'`)
  'EXPENSE_CLASSIFICATION_VERSION_CONFLICT',
  // in blocco: il movimento ha già un esito (spesa o non spesa)
  'EXPENSE_ALREADY_CLASSIFIED',
  // annullamento di un movimento senza esito
  'EXPENSE_NOT_CLASSIFIED',
  // movimento di pagamento non ammesso per la spesa a mano (`field: 'bankTransactionId'`, corpo con `blockers`)
  'EXPENSE_PAYMENT_NOT_ALLOWED',
  // giorno della spesa nel futuro (`field: 'spentOn'`)
  'EXPENSE_DATE_INVALID',
  // spesa a mano già annullata
  'EXPENSE_ALREADY_CANCELLED',
  // aliquota presunta non tra quelle ammesse (`field: 'vatRate'`)
  'EXPENSE_VAT_RATE_INVALID',
  // aliquota presunta cambiata da un'altra pagina (`field: 'expectedVersion'`)
  'EXPENSE_VAT_RATE_VERSION_CONFLICT',
] as const;
export type ExpenseErrorCode = (typeof EXPENSE_ERROR_CODES)[number];

/** Anni ammessi nei filtri e nel riepilogo. */
export const EXPENSE_MIN_YEAR = 2000;
export const EXPENSE_MAX_YEAR = 2099;

const yearParam = z
  .string('Anno obbligatorio')
  .regex(/^\d{4}$/, 'Anno non valido: quattro cifre (per esempio 2026)')
  .transform(Number)
  .pipe(z.number().int().min(EXPENSE_MIN_YEAR, `Anno non valido: dal ${EXPENSE_MIN_YEAR}`).max(EXPENSE_MAX_YEAR, `Anno non valido: fino al ${EXPENSE_MAX_YEAR}`));

const monthParam = z
  .string()
  .regex(/^\d{1,2}$/, 'Mese non valido: da 1 a 12')
  .transform(Number)
  .pipe(z.number().int().min(1, 'Mese non valido: da 1 a 12').max(12, 'Mese non valido: da 1 a 12'));

const categoryParam = z.string().trim().min(1, 'Categoria vuota').max(EXPENSE_TEXT_LIMITS.category, `Al massimo ${EXPENSE_TEXT_LIMITS.category} caratteri`);

/** Filtri comuni dell'elenco e del riepilogo: categoria esatta oppure «da classificare», origine, ricerca. */
const filterShape = {
  q: listQueryShape.q,
  category: categoryParam.optional(),
  /** `true` ⇒ solo le fatture senza categoria («Da classificare»). */
  uncategorized: z.literal('true', 'Valore non valido: true').optional(),
  origin: z.enum(EXPENSE_ORIGINS, 'Origine non valida: invoice, bank, fee o manual').optional(),
};

const categoryExclusive = <T extends { category?: string | undefined; uncategorized?: 'true' | undefined }>(value: T) =>
  !(value.category !== undefined && value.uncategorized !== undefined);
const categoryIssue = { message: 'Scegli una categoria oppure «da classificare», non entrambe', path: ['uncategorized'] };

/** `GET /expenses`: anno e mese facoltativi (il mese chiede l'anno), filtri, pagine. */
export const expenseListQuerySchema = z
  .strictObject({
    ...listQueryShape,
    ...filterShape,
    year: yearParam.optional(),
    month: monthParam.optional(),
  })
  .refine((value) => value.month === undefined || value.year !== undefined, { message: 'Il mese chiede anche l’anno', path: ['month'] })
  .refine(categoryExclusive, categoryIssue);
export type ExpenseListQuery = z.output<typeof expenseListQuerySchema>;

/** `GET /expenses/summary`: anno obbligatorio e gli stessi filtri dell'elenco. */
export const expenseSummaryQuerySchema = z
  .strictObject({ ...filterShape, year: yearParam })
  .refine(categoryExclusive, categoryIssue);
export type ExpenseSummaryQuery = z.output<typeof expenseSummaryQuerySchema>;

/** `GET /expenses/unclassified`: conto, periodo, importo (in valore, per scegliere il pagamento di una spesa a mano). */
export const expenseUnclassifiedQuerySchema = z
  .strictObject({
    ...listQueryShape,
    accountId: idSchema.optional(),
    year: yearParam.optional(),
    month: monthParam.optional(),
    /** Importo in valore: solo le uscite di esattamente questo importo. */
    amount: amountSchema.optional(),
    /** `transaction` ⇒ solo i movimenti lordi (le commissioni no). */
    entryKind: z.enum(['transaction', 'fee'], 'Tipo non valido: transaction o fee').optional(),
  })
  .refine((value) => value.month === undefined || value.year !== undefined, { message: 'Il mese chiede anche l’anno', path: ['month'] });
export type ExpenseUnclassifiedQuery = z.output<typeof expenseUnclassifiedQuerySchema>;

// Uscite a gruppi (puntata 99): costanti copiate da `expense-group-rules.ts` di core, controllate da una prova.

/** Uscite lette al più per comporre i gruppi: oltre, `truncated`. */
export const EXPENSE_GROUP_MOVEMENT_LIMIT = 5000;
export const EXPENSE_SIGNAL_INVOICE_MAX_DAYS = 15;
export const EXPENSE_SIGNAL_SAME_AMOUNT_MAX_DAYS = 5;
export const EXPENSE_SIGNAL_SUPPLIER_MAX_DAYS = 60;
/** Segnali nell'ordine di precedenza; un'uscita ne ha al più uno. Non bloccano nulla. */
export const EXPENSE_SIGNAL_KINDS = ['TRANSFER_CANDIDATE', 'IN_RECEIVED_INVOICE', 'SAME_AMOUNT_INVOICE', 'SUPPLIER_HAS_INVOICES'] as const;
export type ExpenseSignalKind = (typeof EXPENSE_SIGNAL_KINDS)[number];
/** Filtro per segnale: uno dei quattro, oppure `none` (le uscite senza segnale). */
export const EXPENSE_SIGNAL_FILTERS = [...EXPENSE_SIGNAL_KINDS, 'none'] as const;
export type ExpenseSignalFilter = (typeof EXPENSE_SIGNAL_FILTERS)[number];
/** Chiave di un gruppo nell'indirizzo: un'impronta, mai il nome. */
export const EXPENSE_GROUP_KEY_PATTERN = /^[0-9a-f]{32}$/;
/** Uscite di un gruppo che si scelgono al più insieme: l'interfaccia le manda in blocchi da `EXPENSE_BATCH_MAX`. */
export const EXPENSE_GROUP_SELECTION_MAX = 200;

/** `GET /expenses/unclassified/groups` e `/{key}`: i segnali si calcolano su tutte le uscite, i filtri vengono dopo. */
export const expenseGroupQuerySchema = z.strictObject({
  limit: listQueryShape.limit,
  offset: listQueryShape.offset,
  accountId: idSchema.optional(),
  entryKind: z.enum(['transaction', 'fee'], 'Tipo non valido: transaction o fee').optional(),
  signal: z.enum(EXPENSE_SIGNAL_FILTERS, `Segnale non valido: ${EXPENSE_SIGNAL_FILTERS.join(', ')}`).optional(),
});
export type ExpenseGroupQuery = z.output<typeof expenseGroupQuerySchema>;

const reasonText = (label: string) =>
  z.string(label).trim().min(1, label).max(EXPENSE_TEXT_LIMITS.reason, `Al massimo ${EXPENSE_TEXT_LIMITS.reason} caratteri`);

const noteText = z
  .string()
  .trim()
  .max(EXPENSE_TEXT_LIMITS.note, `Al massimo ${EXPENSE_TEXT_LIMITS.note} caratteri`)
  .nullable()
  .optional()
  .transform((value) => (value === undefined || value === null || value === '' ? null : value));

const expectedVersion = z.number('Versione attesa obbligatoria').int().min(0, 'Versione non valida');

/** Esito di una classificazione: spesa con la categoria (nota facoltativa) oppure non spesa con il motivo. */
function outcomeSchema<T extends z.ZodRawShape>(extra: T) {
  return z.discriminatedUnion(
    'outcome',
    [
      z.strictObject({ outcome: z.literal('expense'), categoryId: idSchema, note: noteText, ...extra }),
      z.strictObject({ outcome: z.literal('not_expense'), reason: reasonText('Scrivi perché non è una spesa'), ...extra }),
    ],
    { error: 'Esito non valido: expense o not_expense' },
  );
}

/**
 * `POST /bank-transactions/{id}/classification`: nuova versione (l'ultima + 1) con `expectedVersion` uguale all'ultima
 * vista (0 se nessuna); altrimenti 409.
 */
export const expenseClassificationCreateSchema = outcomeSchema({ expectedVersion });
export type ExpenseClassificationCreate = z.output<typeof expenseClassificationCreateSchema>;
export type ExpenseClassificationCreateInput = z.input<typeof expenseClassificationCreateSchema>;

/** `POST /bank-transactions/{id}/classification/cancel`: il movimento torna «da classificare», con il motivo. */
export const expenseClassificationCancelSchema = z.strictObject({
  reason: reasonText('Scrivi il motivo dell’annullamento'),
  expectedVersion,
});
export type ExpenseClassificationCancel = z.output<typeof expenseClassificationCancelSchema>;

/**
 * `POST /bank-transactions/classification/batch`: da 1 a 50 movimenti da classificare (senza un esito oggi), una categoria
 * o un motivo per tutti. Ognuno nella sua transazione: uno che non riesce non ferma gli altri.
 */
export const expenseClassificationBatchSchema = outcomeSchema({
  transactionIds: z
    .array(idSchema)
    .min(1, 'Scegli almeno un movimento')
    .max(EXPENSE_BATCH_MAX, `Al più ${EXPENSE_BATCH_MAX} movimenti alla volta`)
    .refine((ids) => new Set(ids).size === ids.length, 'Movimenti ripetuti'),
});
export type ExpenseClassificationBatch = z.output<typeof expenseClassificationBatchSchema>;
export type ExpenseClassificationBatchInput = z.input<typeof expenseClassificationBatchSchema>;

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Al massimo ${max} caratteri`)
    .nullable()
    .optional()
    .transform((value) => (value === undefined || value === null || value === '' ? null : value));

const positiveAmount = amountSchema.refine((value) => /[1-9]/.test(value), 'L’importo deve essere maggiore di zero');

/**
 * `POST /manual-expenses`: una spesa inserita a mano, in euro, con il riferimento della ricevuta (almeno uno tra numero,
 * data ed emittente; il file non si conserva) e, facoltativo, il movimento di pagamento (un'uscita dello stesso importo,
 * non classificata e non abbinata).
 */
export const manualExpenseCreateSchema = z
  .strictObject({
    spentOn: dateSchema,
    amount: positiveAmount,
    counterparty: z.string('Scrivi la controparte').trim().min(1, 'Scrivi la controparte').max(EXPENSE_TEXT_LIMITS.counterparty, `Al massimo ${EXPENSE_TEXT_LIMITS.counterparty} caratteri`),
    categoryId: idSchema,
    description: z.string('Scrivi la descrizione').trim().min(1, 'Scrivi la descrizione').max(EXPENSE_TEXT_LIMITS.description, `Al massimo ${EXPENSE_TEXT_LIMITS.description} caratteri`),
    receiptNumber: optionalText(EXPENSE_TEXT_LIMITS.receiptNumber),
    receiptDate: dateSchema.nullable().optional().transform((value) => value ?? null),
    receiptIssuer: optionalText(EXPENSE_TEXT_LIMITS.receiptIssuer),
    bankTransactionId: idSchema.nullable().optional().transform((value) => value ?? null),
  })
  .refine((value) => value.receiptNumber !== null || value.receiptDate !== null || value.receiptIssuer !== null, {
    message: 'Indica il riferimento della ricevuta: numero, data o emittente',
    path: ['receiptNumber'],
  });
export type ManualExpenseCreate = z.output<typeof manualExpenseCreateSchema>;
export type ManualExpenseCreateInput = z.input<typeof manualExpenseCreateSchema>;

/** `POST /manual-expenses/{id}/cancel`: annulla la spesa con il motivo (una correzione è una spesa nuova). */
export const manualExpenseCancelSchema = z.strictObject({ reason: reasonText('Scrivi il motivo dell’annullamento') });
export type ManualExpenseCancel = z.output<typeof manualExpenseCancelSchema>;

// ---------------------------------------------------------------------------------------------------------------
// Risposte
// ---------------------------------------------------------------------------------------------------------------

/** Una categoria letta da Fatture in Cloud. Si sceglie solo se non è sparita dall'elenco di Fatture in Cloud. */
export interface ExpenseCategoryResponse {
  id: string;
  name: string;
  firstSeenAt: string;
  lastSeenAt: string;
  /** Dalla prima lettura che non l'ha più trovata; null se presente. */
  missingSince: string | null;
  selectable: boolean;
}

export interface ExpenseCategoriesResponse {
  items: ExpenseCategoryResponse[];
  /** Categorie scritte su qualche documento ricevuto ma non (più) nell'elenco di Fatture in Cloud: entrano nell'elenco
   * delle spese, non si scelgono per una classificazione. */
  documentOnly: string[];
  /** Ultima lettura riuscita dell'elenco; null se mai letto (permesso mancante o importazione mai fatta). */
  lastReadAt: string | null;
  /** Operazione, agente e risorsa da concedere per leggerle. */
  operation: typeof FIC_EXPENSE_CATEGORIES_OPERATION;
  agentKey: 'cfo';
  resource: 'fic:azienda-configurata';
}

/**
 * Una riga dell'elenco. `totalAmount` col segno: le note di credito ricevute sono negative (sottratte). Imponibile e IVA
 * solo per le fatture, come arrivano da Fatture in Cloud; null per movimenti e spese a mano (IVA non nota).
 */
export interface ExpenseLineResponse {
  key: string;
  origin: ExpenseOrigin;
  sourceId: string;
  date: string;
  counterpartyName: string | null;
  supplierId: string | null;
  /** Null solo per una fattura senza categoria: «Da classificare». */
  category: string | null;
  currency: string;
  netAmount: string | null;
  vatAmount: string | null;
  totalAmount: string;
  description: string | null;
  documentType: 'invoice' | 'credit_note' | null;
  number: string | null;
  bankTransactionId: string | null;
  accountId: string | null;
  accountName: string | null;
}

export interface ExpenseCategoryTotal {
  category: string | null;
  count: number;
  total: string;
}

export interface ExpenseOtherCurrencyTotal {
  currency: string;
  count: number;
  total: string;
}

/** Totali su TUTTE le righe filtrate (non solo la pagina), in euro e in centesimi esatti; le altre valute a parte. */
export interface ExpenseTotalsResponse {
  count: number;
  netAmount: string;
  vatAmount: string;
  total: string;
  byCategory: ExpenseCategoryTotal[];
  byOrigin: { origin: ExpenseOrigin; count: number; total: string }[];
  otherCurrencies: ExpenseOtherCurrencyTotal[];
}

/** Lasciati fuori e contati: documenti stornati o non più presenti; movimenti che sarebbero stati contati due volte. */
export interface ExpenseExclusionsResponse {
  reversedDocuments: number;
  missingDocuments: number;
  droppedMovements: number;
}

export interface ExpenseListResponse extends ListResponse<ExpenseLineResponse> {
  totals: ExpenseTotalsResponse;
  exclusions: ExpenseExclusionsResponse;
}

export interface ExpenseMonthSummaryResponse {
  month: number;
  count: number;
  total: string;
  byCategory: ExpenseCategoryTotal[];
  otherCurrencies: ExpenseOtherCurrencyTotal[];
}

export interface ExpenseSummaryResponse {
  year: number;
  /** Sempre dodici. */
  months: ExpenseMonthSummaryResponse[];
  totals: ExpenseTotalsResponse;
  previousYear: { year: number; count: number; total: string };
  nextYear: { year: number; count: number; total: string };
  exclusions: ExpenseExclusionsResponse;
}

/** Uscita senza esito, non abbinata e fuori dai giroconti. Controparte, causale e dettagli: testo semplice. */
export interface UnclassifiedMovementResponse {
  transactionId: string;
  accountId: string;
  accountName: string;
  accountKind: BankAccountKind;
  bookingDate: string;
  /** Col segno (negativo). */
  amount: string;
  currency: string;
  entryKind: 'transaction' | 'fee';
  parentTransactionId: string | null;
  counterpartyName: string | null;
  remittance: string | null;
  details: string | null;
  /** Ultima versione della classificazione (0 se mai classificato; > 0 se l'ultima è un annullamento). */
  version: number;
}

export interface UnclassifiedListResponse extends ListResponse<UnclassifiedMovementResponse> {
  /** Conteggio e somma (negativa) delle uscite in euro da classificare; le altre valute a parte. */
  totals: { count: number; amount: string; otherCurrencies: ExpenseOtherCurrencyTotal[] };
}

/**
 * Su che cosa combacia l'importo: `total` la rata della fattura, `net` l'imponibile di una fattura in inversione
 * contabile (solo `IN_RECEIVED_INVOICE`: il documento ha l'IVA integrata, che dalla banca non passa).
 */
export const EXPENSE_SIGNAL_MATCHED_ON = ['total', 'net'] as const;
export type ExpenseSignalMatchedOn = (typeof EXPENSE_SIGNAL_MATCHED_ON)[number];

/** Perché un'uscita sembra già contata altrove. Un segnale è un avviso: non blocca e non classifica. */
export interface ExpenseSignalResponse {
  kind: ExpenseSignalKind;
  /** Fattura ricevuta che sembra spiegarla (`IN_RECEIVED_INVOICE`, `SAME_AMOUNT_INVOICE`); altrimenti null. */
  invoice: { id: string; number: string; supplierName: string | null; issueDate: string | null; daysApart: number; matchedOn: ExpenseSignalMatchedOn } | null;
  /** Fornitore con fatture vicine (`SUPPLIER_HAS_INVOICES`); altrimenti null. */
  supplier: { id: string; name: string; invoiceCount: number } | null;
}

export interface ExpenseGroupMovementResponse extends UnclassifiedMovementResponse {
  signal: ExpenseSignalResponse | null;
}

/** Ultima decisione del proprietario per uscite con la stessa chiave: solo mostrata, mai applicata da sola. */
export interface ExpenseGroupPrecedentResponse {
  outcome: ExpenseClassificationOutcome;
  categoryId: string | null;
  categoryName: string | null;
  /** `false` ⇒ categoria sparita da Fatture in Cloud: si mostra, non si usa. */
  categorySelectable: boolean;
  reason: string | null;
  classifiedAt: string;
  expenseCount: number;
  notExpenseCount: number;
}

export interface ExpenseGroupTotalsResponse {
  /** Tutte le uscite, altre valute comprese. */
  count: number;
  /** Somma in euro col segno (negativa), esatta. */
  amount: string;
  otherCurrencies: ExpenseOtherCurrencyTotal[];
  bySignal: Record<ExpenseSignalKind, number>;
  withoutSignal: number;
}

export interface ExpenseGroupResponse extends ExpenseGroupTotalsResponse {
  key: string;
  /** Testo originale del movimento più recente senza i codici: è un dato, testo semplice. */
  label: string;
  entryKind: 'transaction' | 'fee';
  /** Le uscite non hanno un testo utile: gruppo «Senza descrizione». */
  withoutText: boolean;
  /** Null solo per un gruppo senza più uscite da classificare. */
  firstDate: string | null;
  lastDate: string | null;
  precedent: ExpenseGroupPrecedentResponse | null;
}

/** Tetti e soglie usati nella lettura, sempre dichiarati (le soglie sono proposte). */
export interface ExpenseGroupReadInfo {
  /** Più di `movementLimit` uscite da classificare: gruppi e segnali sulle più recenti. */
  truncated: boolean;
  /** Troppe classificazioni o coppie di giroconto lette: precedenti o segnali possono mancare. */
  partialEvidence: boolean;
  movementLimit: number;
  invoiceMaxDays: number;
  sameAmountMaxDays: number;
  supplierMaxDays: number;
}

export interface ExpenseGroupListResponse extends ListResponse<ExpenseGroupResponse>, ExpenseGroupReadInfo {
  /** Su tutte le uscite filtrate, non solo i gruppi della pagina. */
  totals: ExpenseGroupTotalsResponse;
}

/**
 * Un gruppo con le sue uscite filtrate, a pagine. `group` è il gruppo intero, senza filtri. Tutto classificato ⇒ 200 con
 * `group.count` 0, nessuna uscita e il precedente; chiave malformata o mai vista ⇒ 404.
 */
export interface ExpenseGroupDetailResponse extends ListResponse<ExpenseGroupMovementResponse>, ExpenseGroupReadInfo {
  group: ExpenseGroupResponse;
}

/** Una versione della classificazione di un movimento. */
export interface ExpenseClassificationVersion {
  id: string;
  version: number;
  kind: ExpenseClassificationKind;
  categoryId: string | null;
  categoryName: string | null;
  note: string | null;
  reason: string | null;
  createdAt: string;
}

/** Stato della classificazione di un movimento, calcolato dall'ultima versione. */
export const EXPENSE_CLASSIFICATION_STATES = ['unclassified', 'expense', 'not_expense', 'not_classifiable'] as const;
export type ExpenseClassificationState = (typeof EXPENSE_CLASSIFICATION_STATES)[number];

export interface BankTransactionClassificationResponse {
  transactionId: string;
  /** `not_classifiable`: in entrata, in un giroconto, abbinato o pagamento di una spesa a mano (`blockers`). */
  state: ExpenseClassificationState;
  /** Ultima versione (0 se nessuna): è `expectedVersion` della prossima. */
  version: number;
  current: ExpenseClassificationVersion | null;
  blockers: ExpenseClassificationBlocker[];
  /** Spesa a mano non annullata pagata con questo movimento. */
  manualExpense: { id: string; spentOn: string; amount: string; description: string } | null;
  /** Dalla più recente. */
  history: ExpenseClassificationVersion[];
}

export interface ExpenseClassificationBatchItemResult {
  index: number;
  transactionId: string;
  ok: boolean;
  /** Versione creata (riuscita). */
  version: number | null;
  code: string | null;
  message: string | null;
  field: string | null;
  blockers: ExpenseClassificationBlocker[];
}

export interface ExpenseClassificationBatchResponse {
  results: ExpenseClassificationBatchItemResult[];
  succeeded: number;
  failed: number;
}

export const MANUAL_EXPENSE_STATUSES = ['active', 'cancelled'] as const;
export type ManualExpenseStatus = (typeof MANUAL_EXPENSE_STATUSES)[number];

export interface ManualExpenseResponse {
  id: string;
  status: ManualExpenseStatus;
  spentOn: string;
  amount: string;
  currency: 'EUR';
  counterparty: string;
  categoryId: string;
  categoryName: string;
  description: string;
  receiptNumber: string | null;
  receiptDate: string | null;
  receiptIssuer: string | null;
  /** Movimento di pagamento collegato, con il conto. */
  bankTransaction: { id: string; accountId: string; accountName: string; bookingDate: string; amount: string } | null;
  createdAt: string;
  cancelledAt: string | null;
  cancelReason: string | null;
}
