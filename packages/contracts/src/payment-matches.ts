import { z } from 'zod';
import { amountSchema, dateSchema, idSchema, type ListResponse, listQueryShape } from './common.js';
import type { BankAccountKind } from './bank.js';
import type { InstallmentStatus, InvoiceDirection, InvoiceDocumentType } from './invoices.js';

// Riconciliazione delle rate delle fatture con i movimenti di banca e PayPal (puntata 57). Il codice propone gli
// abbinamenti (`payment-match-rules.ts` di core) e li ordina; la conferma è sempre del proprietario, mai automatica.
// Un abbinamento è «un movimento e N rate» o «N movimenti e una rata»; si annulla con il motivo, mai si cancella.
// Nessuna scrittura su Fatture in Cloud: una rata pagata in banca e non in Fatture in Cloud si segnala soltanto.
// Le costanti sono copie di quelle di core, controllate da una prova.

/** Distanza massima in giorni tra il movimento e la data della rata (proposta). */
export const PAYMENT_MATCH_MAX_DAYS = 60;
/** Entro questi giorni le date «sono vicine» (motivo del punteggio e condizione della proposta sicura). */
export const PAYMENT_MATCH_NEAR_DAYS = 7;
/** Punteggi a questa distanza o meno su un movimento o una rata comuni ⇒ proposte ambigue. */
export const PAYMENT_MATCH_AMBIGUITY_MARGIN = 10;
/** Rate al più in una proposta multipla. */
export const PAYMENT_MATCH_MAX_COMBINATION_SIZE = 5;
/** Assegnazioni al più in un abbinamento confermato a mano. */
export const PAYMENT_MATCH_MAX_ALLOCATIONS = 50;
export const PAYMENT_MATCH_REASON_MAX = 500;
/** Proposte al più in una conferma o in uno scarto in blocco. */
export const PAYMENT_MATCH_BATCH_MAX = 50;

export const PAYMENT_MATCH_STATUSES = ['confirmed', 'cancelled'] as const;
export type PaymentMatchStatus = (typeof PAYMENT_MATCH_STATUSES)[number];

/** Perché un movimento e una rata non si abbinano (copia di core). */
export const PAYMENT_MATCH_INVALID_REASONS = [
  'MOVEMENT_IS_FEE',
  'MOVEMENT_IN_TRANSFER',
  'INSTALLMENT_REMOVED',
  'INSTALLMENT_REVERSED',
  'INSTALLMENT_PAID_IN_FIC',
  'DOCUMENT_REVERSED',
  'DOCUMENT_MISSING',
  'DIRECTION_MISMATCH',
  'CURRENCY_MISMATCH',
  'SHAPE_INVALID',
  'DUPLICATE_PAIR',
  'MIXED_DIRECTIONS',
] as const;
export type PaymentMatchInvalidReason = (typeof PAYMENT_MATCH_INVALID_REASONS)[number];

/**
 * Perché una rata non è aperta (copia di core): rimossa, stornata, documento stornato, già pagata in Fatture in Cloud,
 * documento non più presente. Aperta = `not_paid`, nessuno di questi motivi, importo e residuo maggiori di zero.
 */
export const INSTALLMENT_NOT_OPEN_REASONS = [
  'INSTALLMENT_REMOVED',
  'INSTALLMENT_REVERSED',
  'DOCUMENT_REVERSED',
  'INSTALLMENT_PAID_IN_FIC',
  'DOCUMENT_MISSING',
] as const satisfies readonly PaymentMatchInvalidReason[];
export type InstallmentNotOpenReason = (typeof INSTALLMENT_NOT_OPEN_REASONS)[number];

/** Perché una rata non da riconciliare si conta a parte nel riepilogo (copia di core). */
export const INSTALLMENT_CLOSED_REASONS = ['INSTALLMENT_PAID_IN_FIC', 'DOCUMENT_REVERSED', 'DOCUMENT_MISSING'] as const;
export type InstallmentClosedReason = (typeof INSTALLMENT_CLOSED_REASONS)[number];

/** Motivi del punteggio di una proposta (copia di core). */
export const PAYMENT_MATCH_SCORE_REASONS = [
  'SAME_DAY',
  'NEAR_PAYMENT_DATE',
  'NEAR_DUE_DATE',
  'NAME_MATCH',
  'NAME_PARTIAL',
  'NAME_IN_REMITTANCE',
  'INVOICE_NUMBER',
] as const;
export type PaymentMatchScoreReason = (typeof PAYMENT_MATCH_SCORE_REASONS)[number];

/** Grado di una proposta (copia di core): solo per ordinare ed evidenziare, mai una conferma. */
export const PAYMENT_MATCH_CONFIDENCES = ['sure', 'likely', 'to_choose'] as const;
export type PaymentMatchConfidence = (typeof PAYMENT_MATCH_CONFIDENCES)[number];

/** Perché una proposta non è sicura (copia di core); una sicura non ne ha. */
export const PAYMENT_MATCH_CONFIDENCE_REASONS = [
  'AMBIGUOUS',
  'MOVEMENT_IN_OTHER_PROPOSAL',
  'INSTALLMENT_IN_OTHER_PROPOSAL',
  'DATES_NOT_NEAR',
  'NO_DOCUMENT_EVIDENCE',
  'SEARCH_INCOMPLETE',
  'CITED_INVOICE_NOT_FOUND',
] as const;
export type PaymentMatchConfidenceReason = (typeof PAYMENT_MATCH_CONFIDENCE_REASONS)[number];

/**
 * Perché una proposta con lo stesso importo non nasce (copia di core, puntata 57 prompt 6): il movimento cita un'altra
 * fattura della stessa controparte (`CITES_OTHER_INVOICE`), o precede l'emissione della fattura senza citarla
 * (`BEFORE_ISSUE_DATE`). Gli stessi codici sono gli avvisi dell'abbinamento a mano, che si fa comunque.
 */
export const PAYMENT_MATCH_EXCLUSION_REASONS = ['CITES_OTHER_INVOICE', 'BEFORE_ISSUE_DATE'] as const;
export type PaymentMatchExclusionReason = (typeof PAYMENT_MATCH_EXCLUSION_REASONS)[number];
export type PaymentMatchWarning = PaymentMatchExclusionReason;

/** Situazione di una rata (copia di core). */
export const INSTALLMENT_MATCH_SITUATIONS = ['matched', 'partially_matched', 'paid_in_fic_without_movement', 'paid_at_bank_not_in_fic', 'open'] as const;
export type InstallmentMatchSituation = (typeof INSTALLMENT_MATCH_SITUATIONS)[number];

/** Situazione di un movimento (copia di core). */
export const MOVEMENT_MATCH_SITUATIONS = ['matched', 'partially_matched', 'internal_transfer', 'fee', 'unmatched'] as const;
export type MovementMatchSituation = (typeof MOVEMENT_MATCH_SITUATIONS)[number];

/** Codici delle risposte d'errore della riconciliazione. */
export const PAYMENT_MATCH_ERROR_CODES = [
  // coppie non ammesse o forma sbagliata (corpo con `reasons`, `field` = la prima assegnazione coinvolta)
  'PAYMENT_MATCH_INVALID',
  // importo oltre il totale del movimento o della rata (corpo con `limit` e `available`)
  'PAYMENT_MATCH_AMOUNT_TOO_HIGH',
  // importo oltre il residuo: qualcosa è già assegnato (corpo con `limit` e `available`)
  'PAYMENT_MATCH_RESIDUAL_EXCEEDED',
  // annullamento di un abbinamento non confermato, proposta già scartata
  'PAYMENT_MATCH_CONFLICT',
] as const;
export type PaymentMatchErrorCode = (typeof PAYMENT_MATCH_ERROR_CODES)[number];

const reasonText = (label: string) =>
  z.string().trim().min(1, label).max(PAYMENT_MATCH_REASON_MAX, `Al massimo ${PAYMENT_MATCH_REASON_MAX} caratteri`);

const positiveAmount = amountSchema.refine((value) => /[1-9]/.test(value), 'L’importo deve essere maggiore di zero');

const dateRange = <T extends { from?: string | undefined; to?: string | undefined }>(value: T) => !value.from || !value.to || value.from <= value.to;
const rangeIssue = { message: 'Intervallo non valido: from deve precedere to', path: ['to'] };

export const paymentMatchProposalQuerySchema = z
  .strictObject({
    ...listQueryShape,
    direction: z.enum(['issued', 'received'], 'Verso non valido: issued o received').optional(),
    accountId: idSchema.optional(),
    from: dateSchema.optional(),
    to: dateSchema.optional(),
    confidence: z.enum(PAYMENT_MATCH_CONFIDENCES, 'Grado non valido: sure, likely o to_choose').optional(),
  })
  .refine(dateRange, rangeIssue);
export type PaymentMatchProposalQuery = z.output<typeof paymentMatchProposalQuerySchema>;

export const paymentMatchListQuerySchema = z.strictObject({
  ...listQueryShape,
  status: z.enum(PAYMENT_MATCH_STATUSES, 'Stato non valido: confirmed o cancelled').optional(),
  direction: z.enum(['issued', 'received'], 'Verso non valido: issued o received').optional(),
  accountId: idSchema.optional(),
});
export type PaymentMatchListQuery = z.output<typeof paymentMatchListQuerySchema>;

/**
 * `GET /payment-matches/installments`: rate per situazione (`q` cerca per numero o controparte). Con `transactionId` le
 * sole rate con un residuo che si possono abbinare a quel movimento (verso e valuta), per l'abbinamento a mano.
 */
export const paymentMatchInstallmentQuerySchema = z.strictObject({
  ...listQueryShape,
  situation: z.enum(INSTALLMENT_MATCH_SITUATIONS, 'Situazione non valida').optional(),
  direction: z.enum(['issued', 'received'], 'Verso non valido: issued o received').optional(),
  transactionId: idSchema.optional(),
});
export type PaymentMatchInstallmentQuery = z.output<typeof paymentMatchInstallmentQuerySchema>;

export const paymentMatchAllocationSchema = z.strictObject({
  bankTransactionId: idSchema,
  invoicePaymentId: idSchema,
  /** Nella valuta della rata, positivo. */
  amount: positiveAmount,
});
export type PaymentMatchAllocationInput = z.output<typeof paymentMatchAllocationSchema>;

/** `POST /payment-matches`: conferma del proprietario (proposta o scelta a mano). */
export const paymentMatchCreateSchema = z.strictObject({
  allocations: z
    .array(paymentMatchAllocationSchema)
    .min(1, 'Scegli almeno una rata')
    .max(PAYMENT_MATCH_MAX_ALLOCATIONS, `Al più ${PAYMENT_MATCH_MAX_ALLOCATIONS} rate in un abbinamento`),
  note: z
    .string()
    .trim()
    .max(PAYMENT_MATCH_REASON_MAX, `Al massimo ${PAYMENT_MATCH_REASON_MAX} caratteri`)
    .optional()
    .transform((value) => (value === undefined || value === '' ? null : value)),
});
export type PaymentMatchCreate = z.output<typeof paymentMatchCreateSchema>;
export type PaymentMatchCreateInput = z.input<typeof paymentMatchCreateSchema>;

/** `POST /payment-matches/discard`: la proposta non è giusta e non torna (motivo obbligatorio). */
export const paymentMatchDiscardSchema = z.strictObject({
  bankTransactionId: idSchema,
  invoicePaymentIds: z
    .array(idSchema)
    .min(1, 'Indica almeno una rata')
    .max(PAYMENT_MATCH_MAX_COMBINATION_SIZE, `Al più ${PAYMENT_MATCH_MAX_COMBINATION_SIZE} rate`)
    .refine((ids) => new Set(ids).size === ids.length, 'Rate ripetute'),
  reason: reasonText('Scrivi il motivo dello scarto'),
});
export type PaymentMatchDiscard = z.output<typeof paymentMatchDiscardSchema>;

/**
 * `POST /payment-matches/batch`: conferma in blocco del proprietario. Ogni proposta ha le sue assegnazioni (un movimento e
 * le sue rate, come nell'elenco delle proposte) e la sua transazione; una che non riesce non ferma le altre.
 */
export const paymentMatchBatchSchema = z.strictObject({
  proposals: z
    .array(
      z.strictObject({
        allocations: z
          .array(paymentMatchAllocationSchema)
          .min(1, 'Ogni proposta ha almeno una rata')
          .max(PAYMENT_MATCH_MAX_COMBINATION_SIZE, `Al più ${PAYMENT_MATCH_MAX_COMBINATION_SIZE} rate in una proposta`),
      }),
    )
    .min(1, 'Scegli almeno una proposta')
    .max(PAYMENT_MATCH_BATCH_MAX, `Al più ${PAYMENT_MATCH_BATCH_MAX} proposte alla volta`),
});
export type PaymentMatchBatch = z.output<typeof paymentMatchBatchSchema>;
export type PaymentMatchBatchInput = z.input<typeof paymentMatchBatchSchema>;

/** `POST /payment-matches/discard/batch`: scarto in blocco, con un solo motivo obbligatorio per tutte. */
export const paymentMatchDiscardBatchSchema = z.strictObject({
  proposals: z
    .array(paymentMatchDiscardSchema.omit({ reason: true }))
    .min(1, 'Scegli almeno una proposta')
    .max(PAYMENT_MATCH_BATCH_MAX, `Al più ${PAYMENT_MATCH_BATCH_MAX} proposte alla volta`),
  reason: reasonText('Scrivi il motivo dello scarto'),
});
export type PaymentMatchDiscardBatch = z.output<typeof paymentMatchDiscardBatchSchema>;

/**
 * Esito di una proposta in un'operazione in blocco, nell'ordine della richiesta. Riuscita ⇒ `ok` con l'abbinamento o lo
 * scarto creato; rifiutata ⇒ il codice e il messaggio di sempre (gli stessi della conferma o dello scarto singoli:
 * `PAYMENT_MATCH_INVALID` con `reasons`, `PAYMENT_MATCH_AMOUNT_TOO_HIGH` o `PAYMENT_MATCH_RESIDUAL_EXCEEDED` con
 * `limit` e `available`, `PAYMENT_MATCH_CONFLICT`, `NOT_FOUND` anche per un movimento o una rata di un'altra azienda).
 */
export interface PaymentMatchBatchItemResult {
  index: number;
  /** Chiave della proposta (movimento e rate in ordine, come nell'elenco); null se le assegnazioni hanno più movimenti. */
  key: string | null;
  ok: boolean;
  /** Abbinamento creato (conferma riuscita). */
  matchId: string | null;
  /** Scarto creato (scarto riuscito). */
  discardId: string | null;
  code: string | null;
  message: string | null;
  /** Campo della proposta coinvolto, relativo alla proposta (per esempio `allocations.0.amount`). */
  field: string | null;
  reasons: PaymentMatchInvalidReason[];
  limit: 'movement' | 'installment' | null;
  available: string | null;
}

export interface PaymentMatchBatchResponse {
  results: PaymentMatchBatchItemResult[];
  succeeded: number;
  failed: number;
}

/** `POST /payment-matches/{id}/cancel`: annulla una conferma, con il motivo. */
export const paymentMatchCancelSchema = z.strictObject({
  reason: reasonText('Scrivi il motivo dell’annullamento'),
});
export type PaymentMatchCancel = z.output<typeof paymentMatchCancelSchema>;

/**
 * Movimento visto dalla riconciliazione. Controparte, causale, riferimento e dettagli sono testo semplice; mai il campo
 * IBAN della controparte. I dettagli possono contenere nomi e IBAN scritti dalla banca: restano nell'interfaccia del
 * proprietario, mai nei log, nelle notifiche o verso i modelli.
 */
export interface PaymentMatchMovementView {
  transactionId: string;
  accountId: string;
  accountName: string;
  accountKind: BankAccountKind;
  bookingDate: string;
  /** Col segno, in euro. */
  amount: string;
  currency: 'EUR';
  originalAmount: string | null;
  originalCurrency: string | null;
  counterpartyName: string | null;
  remittance: string | null;
  /** Riferimento dell'operazione (per PayPal la «N. fattura pro-forma»). */
  reference: string | null;
  /** Dettagli dell'operazione (colonna lunga dei file CSV ed Excel, puntata 57 prompt 4); null se mancano. */
  details: string | null;
}

/** Rata vista dalla riconciliazione, con la fattura e la controparte. */
export interface PaymentMatchInstallmentView {
  installmentId: string;
  invoiceId: string;
  invoiceNumber: string;
  direction: InvoiceDirection;
  documentType: InvoiceDocumentType;
  counterpartyId: string | null;
  counterpartyName: string | null;
  amount: string;
  currency: string;
  status: InstallmentStatus;
  paidOn: string | null;
  dueDate: string | null;
  removed: boolean;
  /** Il documento non è più presente in Fatture in Cloud. */
  documentMissing: boolean;
  /** Il documento è stornato: una sua rata è `reversed` (lo dice Fatture in Cloud). */
  documentReversed: boolean;
  /** Data di emissione della fattura. */
  issueDate: string | null;
  /** Già assegnato negli abbinamenti non annullati. */
  allocated: string;
  /** Importo meno assegnato. */
  residual: string;
  /** Null per una rata rimossa, a importo zero, di un documento stornato o non più presente. */
  situation: InstallmentMatchSituation | null;
  /** Rata aperta: si può ancora abbinare (regola `isInstallmentOpen` di core). */
  open: boolean;
  /** Perché non è aperta, a prescindere dagli importi (vuoto per una rata aperta o con il solo residuo esaurito). */
  notOpenReasons: InstallmentNotOpenReason[];
}

/**
 * Stato di una fattura citata, dalle sue rate non rimosse: non più presente in Fatture in Cloud, stornata, chiusa (tutte
 * pagate in Fatture in Cloud), altrimenti aperta.
 */
export const CITED_INVOICE_STATES = ['open', 'paid_in_fic', 'reversed', 'missing'] as const;
export type CitedInvoiceState = (typeof CITED_INVOICE_STATES)[number];

/** Fattura che ha il numero citato, nel verso del movimento (emessa per un'entrata, ricevuta per un'uscita; note al contrario). */
export interface PaymentMatchCitedInvoice {
  invoiceId: string;
  invoiceNumber: string;
  direction: InvoiceDirection;
  documentType: InvoiceDocumentType;
  issueDate: string | null;
  counterpartyId: string | null;
  counterpartyName: string | null;
  state: CitedInvoiceState;
  /** Il nome della controparte compare nel movimento (nome simile o nella causale e nei dettagli): solo per dirlo. */
  counterpartyInMovement: boolean;
}

/**
 * Fattura citata nella causale e nei dettagli del movimento (regola pura `citedInvoices` di core): il numero senza zeri
 * in testa, l'anno se scritto, la forza della parola (`strong` dopo FT, Fatt., Fattura…; `weak` dopo «n.», «nr», «rif»
 * da soli) e le fatture che hanno quel numero nel verso del movimento (vuoto: non risulta).
 */
export interface PaymentMatchCitation {
  number: string;
  year: number | null;
  strength: 'strong' | 'weak';
  invoices: PaymentMatchCitedInvoice[];
}

export interface PaymentMatchProposalLine {
  installment: PaymentMatchInstallmentView;
  /** Importo proposto (il residuo della rata). */
  amount: string;
  daysApart: number | null;
  dateBasis: 'paid_on' | 'due_date' | null;
}

export interface PaymentMatchProposalResponse {
  /** Movimento e rate: identifica la proposta (e il suo scarto). */
  key: string;
  kind: 'single' | 'combination';
  movement: PaymentMatchMovementView;
  lines: PaymentMatchProposalLine[];
  currency: string;
  amount: string;
  daysApart: number;
  /** Solo per l'ordine: mai una conferma. */
  score: number;
  scoreReasons: PaymentMatchScoreReason[];
  ambiguous: boolean;
  /** Grado calcolato alla lettura (mai salvato): solo per ordinare ed evidenziare. */
  confidence: PaymentMatchConfidence;
  confidenceReasons: PaymentMatchConfidenceReason[];
  /** Fatture citate nella causale e nei dettagli del movimento, con le fatture che hanno quel numero. */
  citations: PaymentMatchCitation[];
}

export interface PaymentMatchProposalListResponse extends ListResponse<PaymentMatchProposalResponse> {
  maxDays: number;
  nearDays: number;
  ambiguityMargin: number;
  /** Quante proposte per grado, con gli altri filtri ma senza quello del grado. */
  byConfidence: Record<PaymentMatchConfidence, number>;
  /**
   * Proposte con lo stesso importo che non nascono, per motivo, con gli stessi filtri dell'elenco (senza quello del grado):
   * il movimento cita un'altra fattura, o precede l'emissione della fattura.
   */
  excludedByReason: Record<PaymentMatchExclusionReason, number>;
  /** Troppi movimenti o rate, o la ricerca delle combinazioni si è fermata al tetto (detto in parole). */
  truncated: boolean;
}

export interface PaymentMatchAllocationResponse {
  id: string;
  amount: string;
  currency: string;
  movement: PaymentMatchMovementView;
  installment: PaymentMatchInstallmentView;
}

export interface PaymentMatchResponse {
  id: string;
  status: PaymentMatchStatus;
  direction: InvoiceDirection;
  note: string | null;
  confirmedAt: string;
  cancelledAt: string | null;
  cancelReason: string | null;
  allocations: PaymentMatchAllocationResponse[];
}

export interface PaymentMatchDiscardResponse {
  id: string;
  bankTransactionId: string;
  invoicePaymentIds: string[];
  reason: string;
  createdAt: string;
}

/** Conteggio e somme di un gruppo di rate (per valuta: mai sommate tra valute diverse). */
export interface PaymentMatchInstallmentSummaryRow {
  direction: InvoiceDirection;
  situation: InstallmentMatchSituation;
  currency: string;
  count: number;
  amount: string;
  allocated: string;
}

/** Conteggio e somma (in euro, col segno) di un gruppo di movimenti. */
export interface PaymentMatchMovementSummaryRow {
  direction: 'incoming' | 'outgoing';
  situation: MovementMatchSituation;
  count: number;
  amount: string;
}

/**
 * Conteggio e somma di un gruppo di rate non da riconciliare, contate a parte: pagate in Fatture in Cloud senza
 * movimento (chiuse là), di documenti stornati, di documenti non più presenti. Ogni rata in un gruppo solo.
 */
export interface PaymentMatchClosedSummaryRow {
  direction: InvoiceDirection;
  reason: InstallmentClosedReason;
  currency: string;
  count: number;
  amount: string;
}

export interface PaymentMatchSummaryResponse {
  /** Rate da riconciliare o già riconciliate, per situazione (senza `paid_in_fic_without_movement`, che sta in `closed`). */
  installments: PaymentMatchInstallmentSummaryRow[];
  /** Rate non da riconciliare, contate a parte. */
  closed: PaymentMatchClosedSummaryRow[];
  movements: PaymentMatchMovementSummaryRow[];
  confirmedMatches: number;
}

/** Abbinamento visto da un movimento o da una rata: l'assegnazione e l'altro lato. */
export interface PaymentMatchLink {
  matchId: string;
  confirmedAt: string;
  amount: string;
  currency: string;
}

/** Riconciliazione di un movimento (nella scheda e negli elenchi dei movimenti). */
export interface BankTransactionReconciliation {
  situation: MovementMatchSituation;
  allocated: string;
  allocatedCurrency: string | null;
  /** Importo confrontabile nella valuta delle assegnazioni; null senza assegnazioni. */
  comparable: string | null;
  matches: Array<PaymentMatchLink & { installment: PaymentMatchInstallmentView }>;
  /** Fatture citate nella causale e nei dettagli, con le fatture che hanno quel numero nel verso del movimento. */
  citations: PaymentMatchCitation[];
}

/**
 * `GET /payment-matches/installments`: con `transactionId` anche gli avvisi per rata dell'abbinamento a mano (il movimento
 * cita un'altra fattura, o precede l'emissione): solo le rate con avvisi; senza `transactionId` vuoto.
 */
export interface PaymentMatchInstallmentListResponse extends ListResponse<PaymentMatchInstallmentView> {
  warnings: Record<string, PaymentMatchWarning[]>;
}

/** Riconciliazione di una rata (nella scheda della fattura). */
export interface InvoicePaymentReconciliation {
  situation: InstallmentMatchSituation | null;
  /** La rata si può ancora abbinare (aperta). */
  open: boolean;
  /** Perché non è aperta (vuoto per una rata aperta o con il solo residuo esaurito). */
  notOpenReasons: InstallmentNotOpenReason[];
  allocated: string;
  residual: string;
  matches: Array<PaymentMatchLink & { movement: PaymentMatchMovementView }>;
}
