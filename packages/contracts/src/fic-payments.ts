import { z } from 'zod';
import type { ApprovalEvaluation, ApprovalStatusValue } from './approvals.js';
import { dateSchema, idSchema, type ListResponse, listQueryShape } from './common.js';
import type { LedgerStatus } from './governance.js';
import { FIC_RESOURCE } from './imports.js';
import type { InvoiceDirection, InvoiceDocumentType } from './invoices.js';

// Incassi, pagamenti e storni registrati su Fatture in Cloud con il consenso del proprietario (puntata 58): la prima
// scrittura su Fatture in Cloud, sempre L2. La richiesta nasce dalla scheda della fattura o da un abbinamento confermato
// con i movimenti, insieme alla sua richiesta di consenso; parte dopo l'approvazione, una volta sola, dal worker
// tramite il Tool Gateway. La rata locale cambia solo quando Fatture in Cloud conferma (riga del registro COMPLETED).
// Lo stato della richiesta non si salva: si calcola dal consenso e dalla riga del registro (`invoicePaymentUpdateState`).
// Le costanti dei blocchi sono copie di quelle di core (`fic-payment-rules.ts`), controllate da una prova.

export const FIC_PAYMENT_AGENT_KEY = 'cfo';
export const FIC_PAYMENT_ACCOUNTS_OPERATION = 'fic.payment_accounts.list';
export const FIC_DOCUMENT_GET_OPERATION = 'fic.document.get';
/** Operazione di scrittura per verso del documento. */
export const FIC_PAYMENT_OPERATIONS = {
  issued: 'fic.issued_invoice.payment.update',
  received: 'fic.received_invoice.payment.update',
} as const satisfies Record<InvoiceDirection, string>;
export type FicPaymentOperation = (typeof FIC_PAYMENT_OPERATIONS)[InvoiceDirection];
export const FIC_PAYMENT_OPERATION_TYPES: readonly FicPaymentOperation[] = Object.values(FIC_PAYMENT_OPERATIONS);

export const FIC_PAYMENT_ACTIONS = ['paid', 'reversed'] as const;
export type FicPaymentActionValue = (typeof FIC_PAYMENT_ACTIONS)[number];
export const FIC_PAYMENT_ORIGINS = ['manual', 'match'] as const;
export type FicPaymentOriginValue = (typeof FIC_PAYMENT_ORIGINS)[number];

/** Copia di `FIC_PAYMENT_BLOCKER_CODES` di core. */
export const FIC_PAYMENT_BLOCKER_CODES = [
  'INSTALLMENT_REMOVED',
  'INSTALLMENT_REVERSED',
  'DOCUMENT_REVERSED',
  'INSTALLMENT_PAID_IN_FIC',
  'DOCUMENT_MISSING',
  'INSTALLMENT_ZERO_AMOUNT',
  'INSTALLMENT_PARTIALLY_MATCHED',
  'INSTALLMENT_MATCHED',
  'MATCH_NOT_FULL',
  'DATE_MISSING',
  'DATE_INVALID',
  'DATE_IN_FUTURE',
  'DATE_BEFORE_ISSUE',
  'DATE_NOT_ALLOWED',
  'ACCOUNT_MISSING',
  'ACCOUNT_NOT_ALLOWED',
] as const;
export type FicPaymentBlockerCodeValue = (typeof FIC_PAYMENT_BLOCKER_CODES)[number];

/** Blocchi dell'abbinamento (non della rata): in più a quelli di core. */
export const FIC_PAYMENT_MATCH_BLOCKER_CODES = [
  /** Abbinamento annullato o di un'altra rata. */
  'MATCH_NOT_CONFIRMED',
  /** Movimenti dell'abbinamento su conti diversi o senza un conto di Fatture in Cloud collegato. */
  'MATCH_ACCOUNT_NOT_LINKED',
  'MATCH_ACCOUNTS_DIFFERENT',
] as const;

/** Codici delle risposte d'errore della registrazione su Fatture in Cloud. */
export const FIC_PAYMENT_ERROR_CODES = [
  // il Governor nega (per esempio capability mancante): nessuna richiesta, nessun consenso (corpo con `ruleCode`)
  'FIC_PAYMENT_DENIED',
  // la rata o la richiesta non lo permettono (corpo con `blockers`, `field` = il primo)
  'FIC_PAYMENT_NOT_ALLOWED',
  // c'è già una richiesta in attesa o in scrittura per la rata (corpo con `updateId` e `approvalId`)
  'FIC_PAYMENT_PENDING',
] as const;
export type FicPaymentErrorCode = (typeof FIC_PAYMENT_ERROR_CODES)[number];

export interface FicPaymentBlockerResponse {
  code: string;
  field: string;
  message: string;
}

/** Codici delle condizioni del Gateway (alla prenotazione e al reclamo). */
export const FIC_PAYMENT_PRECONDITION_CODES = {
  notFound: 'FIC_PAYMENT_UPDATE_NOT_FOUND',
  mismatch: 'FIC_PAYMENT_UPDATE_MISMATCH',
  notOpen: 'FIC_PAYMENT_INSTALLMENT_NOT_OPEN',
  documentMissing: 'FIC_PAYMENT_DOCUMENT_MISSING',
  accountNotLinked: 'FIC_PAYMENT_ACCOUNT_NOT_LINKED',
} as const;

/** Payload approvato (il verso lo dice l'operazione): la sola forma ammessa (il fornitore e il database la ricontrollano). */
export interface FicPaymentPayload {
  companyId: typeof FIC_RESOURCE;
  /** Identificativo del documento su Fatture in Cloud. */
  documentId: string;
  /** Identificativo della rata su Fatture in Cloud. */
  paymentId: string;
  action: FicPaymentActionValue;
  /** Importo e scadenza della rata come li conosce Iconweave OS: Fatture in Cloud deve avere gli stessi. */
  amount: string;
  dueDate: string | null;
  /** Solo `paid`: data dell'incasso o del pagamento e conto di Fatture in Cloud (identificativo remoto). */
  paidDate?: string;
  paymentAccountId?: string;
}

/** Il payload dell'azione, sempre costruito qui (API e prove): nessun altro campo. */
export function ficPaymentPayload(input: {
  documentId: string;
  paymentId: string;
  action: FicPaymentActionValue;
  amount: string;
  dueDate: string | null;
  paidDate: string | null;
  paymentAccountId: string | null;
}): FicPaymentPayload {
  const base: FicPaymentPayload = {
    companyId: FIC_RESOURCE,
    documentId: input.documentId,
    paymentId: input.paymentId,
    action: input.action,
    amount: input.amount,
    dueDate: input.dueDate,
  };
  if (input.action === 'paid') {
    if (!input.paidDate || !input.paymentAccountId) throw new Error('Incasso o pagamento senza data o conto');
    return { ...base, paidDate: input.paidDate, paymentAccountId: input.paymentAccountId };
  }
  return base;
}

// ---------------------------------------------------------------------------------------------------------------
// Stato della richiesta
// ---------------------------------------------------------------------------------------------------------------

export const INVOICE_PAYMENT_UPDATE_STATES = [
  /** Consenso chiesto, davanti al proprietario. */
  'awaiting_approval',
  /** Consenso chiesto ma in coda per il tetto giornaliero delle richieste: arriverà nei prossimi giorni. */
  'queued_for_review',
  'rejected',
  'approval_expired',
  'approval_revoked',
  /** Approvata, in coda per il worker: non ancora scritta. */
  'approved_queued',
  /** Approvata ma non scritta: negata alla rivalutazione, fornitore non registrato o una condizione non più vera. */
  'not_registered',
  /** Consenso usato, scrittura in corso. */
  'writing',
  /** Fatture in Cloud ha confermato: la rata è cambiata anche qui. */
  'registered',
  /** Esito incerto chiuso a mano dal proprietario come registrato. */
  'registered_manual',
  /** Esito incerto: non si riscrive; si verifica presso Fatture in Cloud o si chiude a mano. */
  'uncertain',
  /** Non registrata per un errore certo: non si riprova da sola. */
  'failed',
  /** Esito incerto chiuso a mano dal proprietario come non registrato. */
  'not_registered_manual',
  /** Prenotazione annullata prima della scrittura. */
  'cancelled',
] as const;
export type InvoicePaymentUpdateStateCode = (typeof INVOICE_PAYMENT_UPDATE_STATES)[number];

export interface InvoicePaymentUpdateStateInput {
  approvalStatus: ApprovalStatusValue;
  /** Il consenso è in coda per il tetto giornaliero (`presentedAt` nullo). */
  approvalQueued: boolean;
  expiredByTime: boolean;
  ledgerStatus: LedgerStatus | null;
  ledgerManual: boolean;
  ledgerError: string | null;
  lastEvaluation: ApprovalEvaluation | null;
  lastRequeuedAt: string | null;
}

export interface InvoicePaymentUpdateState {
  code: InvoicePaymentUpdateStateCode;
  label: string;
  /** Nulla cambierà più da solo. */
  final: boolean;
  /** Occupa la rata: finché è vero non nasce un'altra richiesta per la stessa rata (anche il database lo impone). */
  active: boolean;
  reason: { code: string | null; text: string } | null;
}

const LABELS: Record<InvoicePaymentUpdateStateCode, string> = {
  awaiting_approval: 'In attesa del tuo consenso',
  queued_for_review: 'In coda per il tetto giornaliero',
  rejected: 'Non registrata: consenso rifiutato',
  approval_expired: 'Non registrata: consenso scaduto',
  approval_revoked: 'Non registrata: consenso revocato',
  approved_queued: 'Approvata, in coda',
  not_registered: 'Approvata, non registrata',
  writing: 'In scrittura su Fatture in Cloud',
  registered: 'Registrata su Fatture in Cloud',
  registered_manual: 'Chiusa a mano come registrata',
  uncertain: 'Esito incerto',
  failed: 'Non registrata (errore)',
  not_registered_manual: 'Chiusa a mano come non registrata',
  cancelled: 'Annullata prima della scrittura',
};

const FINAL: ReadonlySet<InvoicePaymentUpdateStateCode> = new Set([
  'rejected',
  'approval_expired',
  'approval_revoked',
  'registered',
  'registered_manual',
  'failed',
  'not_registered_manual',
  'cancelled',
]);

/** Stati che occupano la rata (la stessa regola del database: consenso in attesa, dato e valido, scrittura non chiusa). */
const ACTIVE: ReadonlySet<InvoicePaymentUpdateStateCode> = new Set([
  'awaiting_approval',
  'queued_for_review',
  'approved_queued',
  'not_registered',
  'writing',
  'uncertain',
]);

const stateOf = (code: InvoicePaymentUpdateStateCode, reason: InvoicePaymentUpdateState['reason'] = null): InvoicePaymentUpdateState => ({
  code,
  label: LABELS[code],
  final: FINAL.has(code),
  active: ACTIVE.has(code),
  reason,
});

const errorCode = (text: string | null): string | null => /^([A-Z][A-Z0-9_]{0,59}): /.exec(text ?? '')?.[1] ?? null;

/**
 * Stato della richiesta dai soli dati del consenso e della riga del registro: una sola funzione per API e interfaccia.
 * Approvata non vuol dire registrata; un esito incerto non è una registrazione e non si riscrive.
 */
export function invoicePaymentUpdateState(input: InvoicePaymentUpdateStateInput): InvoicePaymentUpdateState {
  switch (input.approvalStatus) {
    case 'PENDING':
      return stateOf(input.approvalQueued ? 'queued_for_review' : 'awaiting_approval');
    case 'REJECTED':
      return stateOf('rejected');
    case 'EXPIRED':
      return stateOf('approval_expired');
    case 'REVOKED':
      return stateOf('approval_revoked');
    case 'APPROVED': {
      if (input.expiredByTime) return stateOf('approval_expired');
      const evaluation = input.lastEvaluation;
      const requeued =
        input.lastRequeuedAt !== null && (evaluation === null || Date.parse(input.lastRequeuedAt) > Date.parse(evaluation.at));
      if (evaluation && !requeued) {
        if (evaluation.outcome === 'DENY') {
          return stateOf('not_registered', { code: evaluation.ruleCode, text: 'Il Governor ha negato la scrittura alla rivalutazione.' });
        }
        if (evaluation.providerNotRegistered) {
          return stateOf('not_registered', {
            code: 'PROVIDER_NOT_REGISTERED',
            text: 'Il worker non ha il collegamento di scrittura con Fatture in Cloud (manca FIC_WRITE_ACCESS_TOKEN).',
          });
        }
        if (evaluation.blockedBy) return stateOf('not_registered', { code: evaluation.blockedBy.code, text: evaluation.blockedBy.reason });
      }
      return stateOf('approved_queued');
    }
    case 'CONSUMED':
      switch (input.ledgerStatus) {
        case null:
        case 'PENDING':
        case 'EXECUTING':
          return stateOf('writing');
        case 'COMPLETED':
          return stateOf(input.ledgerManual ? 'registered_manual' : 'registered');
        case 'UNKNOWN':
        case 'RECONCILING':
          return stateOf('uncertain', { code: errorCode(input.ledgerError), text: input.ledgerError ?? 'Esito della scrittura non confermato.' });
        case 'FAILED':
          return input.ledgerManual
            ? stateOf('not_registered_manual')
            : stateOf('failed', { code: errorCode(input.ledgerError), text: input.ledgerError ?? 'Errore certo: la rata non è cambiata.' });
        case 'CANCELLED':
          return stateOf('cancelled', { code: null, text: input.ledgerError ?? 'Prenotazione annullata prima della scrittura.' });
      }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Richieste e risposte
// ---------------------------------------------------------------------------------------------------------------

export const FIC_PAYMENT_NOTE_MAX = 500;

/**
 * Nuova richiesta: dalla rata (a mano: azione, data e conto per l'incasso o il pagamento) oppure da un abbinamento
 * confermato (solo incasso o pagamento: data e conto vengono dal movimento).
 */
export const invoicePaymentUpdateCreateSchema = z
  .strictObject({
    invoicePaymentId: idSchema,
    action: z.enum(FIC_PAYMENT_ACTIONS),
    paidOn: dateSchema.nullable().optional(),
    ficPaymentAccountId: idSchema.nullable().optional(),
    paymentMatchId: idSchema.nullable().optional(),
    note: z.string().trim().max(FIC_PAYMENT_NOTE_MAX, `Al massimo ${FIC_PAYMENT_NOTE_MAX} caratteri`).nullable().optional(),
  })
  .superRefine((value, ctx) => {
    if (value.paymentMatchId) {
      if (value.action !== 'paid') ctx.addIssue({ code: 'custom', path: ['action'], message: 'Da un abbinamento si registra solo l’incasso o il pagamento.' });
      if (value.paidOn) ctx.addIssue({ code: 'custom', path: ['paidOn'], message: 'Con un abbinamento la data viene dal movimento.' });
      if (value.ficPaymentAccountId) {
        ctx.addIssue({ code: 'custom', path: ['ficPaymentAccountId'], message: 'Con un abbinamento il conto viene dal conto del movimento.' });
      }
    }
  });
export type InvoicePaymentUpdateCreate = z.infer<typeof invoicePaymentUpdateCreateSchema>;

export const INVOICE_PAYMENT_UPDATE_STATE_FILTERS = ['active', 'registered', 'uncertain', 'not_registered'] as const;

export const invoicePaymentUpdateListQuerySchema = z.strictObject({
  ...listQueryShape,
  invoiceId: idSchema.optional(),
  invoicePaymentId: idSchema.optional(),
  approvalId: idSchema.optional(),
  paymentMatchId: idSchema.optional(),
  state: z.enum(INVOICE_PAYMENT_UPDATE_STATE_FILTERS).optional(),
});
export type InvoicePaymentUpdateListQuery = z.infer<typeof invoicePaymentUpdateListQuerySchema>;

export interface FicPaymentAccountRef {
  id: string;
  ficAccountId: string;
  name: string;
}

export interface InvoicePaymentUpdateResponse {
  id: string;
  invoiceId: string;
  invoiceNumber: string;
  direction: InvoiceDirection;
  documentType: InvoiceDocumentType;
  counterpartyName: string | null;
  invoicePaymentId: string;
  /** Rata com'era alla richiesta (importo, valuta e scadenza). */
  amount: string;
  currency: string;
  dueDate: string | null;
  action: FicPaymentActionValue;
  paidOn: string | null;
  ficPaymentAccount: FicPaymentAccountRef | null;
  origin: FicPaymentOriginValue;
  paymentMatchId: string | null;
  note: string | null;
  ficDocumentId: string;
  ficPaymentId: string;
  operationType: FicPaymentOperation;
  logicalActionId: string;
  approvalId: string;
  payloadHash: string;
  approvalStatus: ApprovalStatusValue;
  approvalExpiresAt: string | null;
  ledgerId: string | null;
  ledgerStatus: LedgerStatus | null;
  state: InvoicePaymentUpdateState;
  createdAt: string;
  createdBy: string;
}

export interface InvoicePaymentUpdateCreateResponse {
  update: InvoicePaymentUpdateResponse;
  approvalId: string;
}

export type InvoicePaymentUpdateListResponse = ListResponse<InvoicePaymentUpdateResponse>;

// ---------------------------------------------------------------------------------------------------------------
// Conti di pagamento di Fatture in Cloud e collegamento di scrittura
// ---------------------------------------------------------------------------------------------------------------

export interface FicPaymentAccountResponse {
  id: string;
  /** Identificativo su Fatture in Cloud. */
  ficAccountId: string;
  name: string;
  /** Tipo come lo indica Fatture in Cloud (`standard`, `bank`, …), se c'è. */
  type: string | null;
  /** IBAN mascherato (solo le ultime quattro cifre), se il conto ne ha uno. */
  ibanMasked: string | null;
  /** Non più restituito dall'ultima lettura (resta collegabile solo se già collegato). */
  missingSince: string | null;
  seenAt: string;
  /** Conti di Iconweave OS collegati a questo conto. */
  linkedBankAccountIds: string[];
  /** Conto di Iconweave OS proposto (stesso IBAN, oppure PayPal per nome): solo una proposta, mai applicata da sola. */
  proposedBankAccountIds: string[];
}

export interface FicPaymentAccountsResponse {
  accounts: FicPaymentAccountResponse[];
  /** Ultima lettura riuscita dei conti (dall'importazione), se c'è. */
  readAt: string | null;
}

export const bankAccountFicLinkSchema = z.strictObject({
  ficPaymentAccountId: idSchema.nullable(),
});
export type BankAccountFicLink = z.infer<typeof bankAccountFicLinkSchema>;

export interface FicWritePermission {
  operationType: FicPaymentOperation;
  agentKey: typeof FIC_PAYMENT_AGENT_KEY;
  /** Il Governor chiederebbe il consenso (capability L2 concessa sulla risorsa). */
  allowed: boolean;
  ruleCode: string;
  reason: string;
}

export interface FicWriteConnectionResponse {
  resource: typeof FIC_RESOURCE;
  /**
   * Il worker ha il collegamento di scrittura? Si sa solo quando una scrittura approvata lo raggiunge: `yes` (riga del
   * registro), `no` (fornitore non registrato), `unknown` (mai successo).
   */
  configured: 'yes' | 'no' | 'unknown';
  configuredAt: string | null;
  permissions: FicWritePermission[];
  /** Conti di Fatture in Cloud letti e conti di Iconweave OS collegati. */
  ficAccounts: number;
  linkedBankAccounts: number;
  bankAccounts: number;
}
