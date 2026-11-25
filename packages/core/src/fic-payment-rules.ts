import { amountToCents } from './camt053-rules.js';
import { installmentOpenBlockers, type MatchInstallmentState } from './payment-match-rules.js';

// Registrazione su Fatture in Cloud di un incasso, di un pagamento o dello storno di una rata (puntata 58). Codice puro e
// deterministico, nessun LLM: quali rate si possono registrare, con quale data e conto, e come si costruisce l'elenco
// delle rate (`payments_list`) da rimandare al servizio cambiando una sola rata. La scrittura vera la fa il fornitore di
// scrittura dal Tool Gateway, solo dopo il consenso del proprietario sul payload esatto (L2).
//
// Scelte del proprietario (25/11/2026): lo storno è soltanto la rata segnata `reversed`; annullare un incasso o emettere
// una nota di credito non si fa; nessuna rata pagata in parte (la rata si registra per intero); la rata locale cambia
// solo quando Fatture in Cloud conferma.

/** Che cosa diventa la rata su Fatture in Cloud. */
export const FIC_PAYMENT_ACTIONS = ['paid', 'reversed'] as const;
export type FicPaymentAction = (typeof FIC_PAYMENT_ACTIONS)[number];

/** Da dove nasce la richiesta: dalla scheda della fattura (a mano) o da un abbinamento confermato con i movimenti. */
export const FIC_PAYMENT_ORIGINS = ['manual', 'match'] as const;
export type FicPaymentOrigin = (typeof FIC_PAYMENT_ORIGINS)[number];

/** Codici dei blocchi: la richiesta non nasce e la pagina lo dice in parole accanto al campo. */
export const FIC_PAYMENT_BLOCKER_CODES = [
  // rata o documento non aperti (`installmentOpenBlockers`, puntata 57)
  'INSTALLMENT_REMOVED',
  'INSTALLMENT_REVERSED',
  'DOCUMENT_REVERSED',
  'INSTALLMENT_PAID_IN_FIC',
  'DOCUMENT_MISSING',
  // importi
  'INSTALLMENT_ZERO_AMOUNT',
  /** Una parte della rata è abbinata ai movimenti, non tutta: la rata non si registra in parte. */
  'INSTALLMENT_PARTIALLY_MATCHED',
  /** Storno di una rata abbinata ai movimenti: prima si annulla l'abbinamento. */
  'INSTALLMENT_MATCHED',
  /** Dall'abbinamento: le sue assegnazioni non coprono l'intera rata. */
  'MATCH_NOT_FULL',
  // data del pagamento
  'DATE_MISSING',
  'DATE_INVALID',
  'DATE_IN_FUTURE',
  'DATE_BEFORE_ISSUE',
  'DATE_NOT_ALLOWED',
  // conto di Fatture in Cloud
  'ACCOUNT_MISSING',
  'ACCOUNT_NOT_ALLOWED',
] as const;
export type FicPaymentBlockerCode = (typeof FIC_PAYMENT_BLOCKER_CODES)[number];

export interface FicPaymentBlocker {
  code: FicPaymentBlockerCode;
  /** Campo del modulo (o della richiesta) a cui si riferisce. */
  field: 'invoicePaymentId' | 'paymentMatchId' | 'paidOn' | 'ficPaymentAccountId';
  message: string;
}

const MESSAGES: Record<FicPaymentBlockerCode, string> = {
  INSTALLMENT_REMOVED: 'La rata non è più presente in Fatture in Cloud.',
  INSTALLMENT_REVERSED: 'La rata è già stornata in Fatture in Cloud.',
  DOCUMENT_REVERSED: 'Il documento è stornato in Fatture in Cloud: le sue rate non si registrano.',
  INSTALLMENT_PAID_IN_FIC: 'La rata risulta già pagata in Fatture in Cloud.',
  DOCUMENT_MISSING: 'Il documento non è più presente in Fatture in Cloud.',
  INSTALLMENT_ZERO_AMOUNT: 'La rata non ha un importo da registrare.',
  INSTALLMENT_PARTIALLY_MATCHED:
    'Solo una parte della rata è abbinata ai movimenti: una rata pagata in parte non si registra. Completa l’abbinamento o registrala per intero dopo aver controllato.',
  INSTALLMENT_MATCHED: 'La rata è abbinata a uno o più movimenti: prima annulla l’abbinamento, poi segnala stornata.',
  MATCH_NOT_FULL: 'L’abbinamento non copre l’intera rata: una rata pagata in parte non si registra.',
  DATE_MISSING: 'Indica la data dell’incasso o del pagamento.',
  DATE_INVALID: 'La data non è valida.',
  DATE_IN_FUTURE: 'La data è nel futuro: si registra solo un incasso o un pagamento già avvenuto.',
  DATE_BEFORE_ISSUE: 'La data precede l’emissione del documento.',
  DATE_NOT_ALLOWED: 'Lo storno non ha una data di pagamento.',
  ACCOUNT_MISSING: 'Scegli il conto di Fatture in Cloud su cui registrarlo.',
  ACCOUNT_NOT_ALLOWED: 'Lo storno non ha un conto di pagamento.',
};

/** Data di calendario valida `AAAA-MM-GG`. */
export function isCalendarDay(value: string | null | undefined): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** La rata come la conosce Iconweave OS, con quanto è assegnato negli abbinamenti non annullati. */
export interface FicPaymentInstallment extends MatchInstallmentState {
  amount: string;
  /** Assegnato negli abbinamenti non annullati, nella valuta della rata. */
  allocated: string;
  /** Data di emissione del documento. */
  issueDate: string;
}

export interface FicPaymentRequestInput {
  installment: FicPaymentInstallment;
  action: FicPaymentAction;
  origin: FicPaymentOrigin;
  /** Data dell'incasso o del pagamento (solo `paid`). */
  paidOn: string | null;
  /** C'è un conto di Fatture in Cloud scelto (solo `paid`). */
  hasAccount: boolean;
  /** Oggi a Roma (`romeDate`). */
  today: string;
  /** Solo dall'abbinamento: quanto delle sue assegnazioni copre questa rata. */
  matchAllocated?: string | null;
}

const blocker = (code: FicPaymentBlockerCode, field: FicPaymentBlocker['field']): FicPaymentBlocker => ({
  code,
  field,
  message: MESSAGES[code],
});

const cents = (text: string): bigint | null => {
  try {
    return amountToCents(text);
  } catch {
    return null;
  }
};

/**
 * Perché una richiesta di registrazione non può nascere (vuoto ⇒ può). Si registra solo una rata aperta: stato e
 * documento come per `isInstallmentOpen` (puntata 57), importo maggiore di zero. Il residuo non conta: una rata pagata
 * in banca e non ancora in Fatture in Cloud è proprio una rata con tutto l'importo abbinato, e si registra per intero;
 * una rata abbinata solo in parte no. Lo storno vuole una rata senza abbinamenti e niente data né conto; l'incasso o il
 * pagamento una data non nel futuro (Roma) e non prima dell'emissione, e un conto.
 */
export function ficPaymentBlockers(input: FicPaymentRequestInput): FicPaymentBlocker[] {
  const blockers: FicPaymentBlocker[] = [];
  const { installment } = input;
  for (const code of installmentOpenBlockers(installment)) blockers.push(blocker(code, 'invoicePaymentId'));
  const amount = cents(installment.amount);
  const allocated = cents(installment.allocated) ?? 0n;
  if (amount === null || amount <= 0n) blockers.push(blocker('INSTALLMENT_ZERO_AMOUNT', 'invoicePaymentId'));
  else if (input.action === 'paid' && allocated > 0n && allocated < amount) blockers.push(blocker('INSTALLMENT_PARTIALLY_MATCHED', 'invoicePaymentId'));
  if (input.action === 'reversed' && allocated > 0n) blockers.push(blocker('INSTALLMENT_MATCHED', 'invoicePaymentId'));
  if (input.origin === 'match') {
    const matched = input.matchAllocated === null || input.matchAllocated === undefined ? null : cents(input.matchAllocated);
    if (input.action !== 'paid' || amount === null || matched === null || matched !== amount) {
      blockers.push(blocker('MATCH_NOT_FULL', 'paymentMatchId'));
    }
  }
  if (input.action === 'paid') {
    if (input.paidOn === null || input.paidOn === '') blockers.push(blocker('DATE_MISSING', 'paidOn'));
    else if (!isCalendarDay(input.paidOn)) blockers.push(blocker('DATE_INVALID', 'paidOn'));
    else if (input.paidOn > input.today) blockers.push(blocker('DATE_IN_FUTURE', 'paidOn'));
    else if (isCalendarDay(installment.issueDate) && input.paidOn < installment.issueDate) blockers.push(blocker('DATE_BEFORE_ISSUE', 'paidOn'));
    if (!input.hasAccount) blockers.push(blocker('ACCOUNT_MISSING', 'ficPaymentAccountId'));
  } else {
    if (input.paidOn !== null && input.paidOn !== '') blockers.push(blocker('DATE_NOT_ALLOWED', 'paidOn'));
    if (input.hasAccount) blockers.push(blocker('ACCOUNT_NOT_ALLOWED', 'ficPaymentAccountId'));
  }
  return blockers;
}

// ---------------------------------------------------------------------------------------------------------------
// Elenco delle rate da rimandare a Fatture in Cloud
// ---------------------------------------------------------------------------------------------------------------

/** I campi di una rata letta da Fatture in Cloud che servono al confronto, come testo (numeri compresi). */
export interface FicInstallmentFields {
  id: string | null;
  amount: string | null;
  dueDate: string | null;
  status: string | null;
  paidDate: string | null;
}

/** Il cambiamento chiesto, come approvato dal proprietario. */
export interface FicInstallmentChange {
  paymentId: string;
  action: FicPaymentAction;
  /** Solo `paid`. */
  paidDate: string | null;
  /**
   * Valore da scrivere come identificativo del conto (`payment_account.id`) per `paid`, nella forma che il chiamante
   * serializza (per il fornitore: il numero esatto). Ignorato per `reversed`.
   */
  paymentAccountId: unknown;
  /** Importo e scadenza della rata come li conosce Iconweave OS: devono essere quelli letti. */
  expectedAmount: string;
  expectedDueDate: string | null;
}

export const FIC_DOCUMENT_CHANGED = 'FIC_DOCUMENT_CHANGED';

export type PaymentsListPlan<T> =
  | { ok: true; list: T[]; index: number }
  | { ok: false; code: typeof FIC_DOCUMENT_CHANGED; reason: string };

const day = (value: string | null): string | null => (value === null || value === '' ? null : value.slice(0, 10));

/**
 * Dall'elenco delle rate appena letto da Fatture in Cloud all'elenco da rimandare: identico, rata per rata e campo per
 * campo (stessi oggetti, nello stesso ordine), tranne la rata indicata, che diventa pagata (con data e conto) o
 * stornata. Gli altri campi della rata cambiata (`ei_raw`, `payment_terms`, …) restano come letti, mai ricalcolati.
 * La scrittura è bloccata (`FIC_DOCUMENT_CHANGED`, nulla si scrive) se la rata non c'è o c'è più di una volta, oppure se
 * importo, scadenza o stato non sono quelli attesi (rata non più da pagare).
 */
export function planPaymentsListUpdate<T extends Record<string, unknown>>(
  items: readonly T[],
  read: (item: T) => FicInstallmentFields,
  change: FicInstallmentChange,
): PaymentsListPlan<T> {
  const changed = (reason: string): PaymentsListPlan<T> => ({ ok: false, code: FIC_DOCUMENT_CHANGED, reason });
  const indexes = items.flatMap((item, index) => (read(item).id === change.paymentId ? [index] : []));
  if (indexes.length === 0) return changed('La rata non c’è più nel documento su Fatture in Cloud.');
  if (indexes.length > 1) return changed('La rata compare più volte nel documento su Fatture in Cloud.');
  const index = indexes[0] as number;
  const target = items[index] as T;
  const fields = read(target);
  const readAmount = fields.amount === null ? null : cents(fields.amount);
  const expected = cents(change.expectedAmount);
  if (readAmount === null || expected === null || readAmount !== expected) {
    return changed('L’importo della rata su Fatture in Cloud non è quello conosciuto da Iconweave OS.');
  }
  if (day(fields.dueDate) !== day(change.expectedDueDate)) {
    return changed('La scadenza della rata su Fatture in Cloud non è quella conosciuta da Iconweave OS.');
  }
  if (fields.status !== 'not_paid') return changed('La rata su Fatture in Cloud non è più da pagare.');
  if (change.action === 'paid' && !isCalendarDay(change.paidDate)) return changed('Data del pagamento non valida.');
  const updated: Record<string, unknown> =
    change.action === 'paid'
      ? { ...target, status: 'paid', paid_date: change.paidDate, payment_account: { id: change.paymentAccountId } }
      : { ...target, status: 'reversed' };
  const list = items.map((item, position) => (position === index ? (updated as T) : item));
  return { ok: true, list, index };
}

/**
 * Dove si trova la rata su Fatture in Cloud rispetto al cambiamento chiesto: `applied` (nello stato chiesto, per `paid`
 * anche con la data chiesta), `unchanged` (ancora da pagare con importo e scadenza attesi), `other` (assente, ripetuta o
 * in uno stato diverso). La usano la rilettura dopo la scrittura e la verifica di un esito incerto.
 */
export function ficInstallmentOutcome(fieldsList: readonly FicInstallmentFields[], change: FicInstallmentChange): 'applied' | 'unchanged' | 'other' {
  const matches = fieldsList.filter((fields) => fields.id === change.paymentId);
  if (matches.length !== 1) return 'other';
  const fields = matches[0] as FicInstallmentFields;
  if (fields.status === change.action && (change.action !== 'paid' || day(fields.paidDate) === change.paidDate)) return 'applied';
  const readAmount = fields.amount === null ? null : cents(fields.amount);
  if (
    fields.status === 'not_paid' &&
    readAmount !== null &&
    readAmount === cents(change.expectedAmount) &&
    day(fields.dueDate) === day(change.expectedDueDate)
  ) {
    return 'unchanged';
  }
  return 'other';
}

/** Azione logica della richiesta (una per richiesta: payload diverso ⇒ nuova richiesta, nuova azione e nuovo consenso). */
export const ficPaymentLogicalActionId = (updateId: string): string => `fic:payment:${updateId}`;
