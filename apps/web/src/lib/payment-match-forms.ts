// Moduli della riconciliazione (puntata 57): conferma di un abbinamento (un movimento e le rate scelte, ciascuna con
// l'importo; dalla proposta i campi sono nascosti, a mano si scelgono), scarto di una proposta con il motivo, annullamento
// con il motivo. Logica pura, provata in payment-match-forms.test.ts; i controlli veri (verso, valuta, residui) li fa
// l'API.
import {
  type BankTransactionResponse,
  type PaymentMatchBatchInput,
  paymentMatchBatchSchema,
  type PaymentMatchConfidence,
  type PaymentMatchDiscardBatch,
  paymentMatchDiscardBatchSchema,
  type PaymentMatchProposalResponse,
  type PaymentMatchCancel,
  paymentMatchCancelSchema,
  type PaymentMatchCreateInput,
  paymentMatchCreateSchema,
  type PaymentMatchDiscard,
  paymentMatchDiscardSchema,
  type PaymentMatchInstallmentView,
} from '@iconweave/contracts';
import type { PickRow } from '../app/provvigioni/pick-rows';
import { apiCents, centsDecimal } from './commission-forms';
import { type ContractSchema, type FormSpec, text } from './crm-forms';
import { formatAmount, formatDate, normalizeAmountInput } from './format';
import type { SchemaIssue } from './form-state';

/** Rate scelte (caselle o campi nascosti `rate`), nell'ordine del modulo e senza vuoti. */
export function chosenRates(form: FormData): string[] {
  return form.getAll('rate').filter((value): value is string => typeof value === 'string' && value !== '');
}

const amountOf = (form: FormData, id: string): string => normalizeAmountInput(text(form, `item.${id}`));

const blank = (value: string | undefined): boolean => value === undefined || value.trim() === '';

const AMOUNT_MESSAGE = 'Importo non valido: per esempio 120,50 (al massimo 2 decimali)';
const POSITIVE_MESSAGE = 'L’importo deve essere maggiore di zero';

/** Problemi dello schema riscritti sui campi del modulo: l'importo della rata `item.<id>`, le rate `rates`. */
function rewrite(issues: ReadonlyArray<SchemaIssue>, input: PaymentMatchCreateInput): SchemaIssue[] {
  return issues.map((issue) => {
    const [head, index, field] = issue.path;
    if (head === 'note') return issue;
    if (head !== 'allocations') return { path: [], message: issue.message };
    if (typeof index !== 'number') return { path: ['rates'], message: 'Scegli almeno una rata' };
    const allocation = input.allocations[index];
    if (field === 'amount' && allocation) {
      const path = ['item', allocation.invoicePaymentId];
      if (blank(allocation.amount)) return { path, message: 'Indica l’importo' };
      return { path, message: issue.message === POSITIVE_MESSAGE ? POSITIVE_MESSAGE : AMOUNT_MESSAGE };
    }
    return { path: ['rates'], message: issue.message };
  });
}

const createSchema: ContractSchema = {
  safeParse(value: unknown) {
    const result = paymentMatchCreateSchema.safeParse(value);
    if (result.success) return { success: true };
    return { success: false, error: { issues: rewrite(result.error.issues as ReadonlyArray<SchemaIssue>, value as PaymentMatchCreateInput) } };
  },
};

export const paymentMatchConfirmSpec: FormSpec<PaymentMatchCreateInput> = {
  fields: ['movement', 'rates', 'item.*', 'note'],
  schema: createSchema,
  read: (form) => {
    const movement = text(form, 'movement');
    const note = text(form, 'note');
    return {
      allocations: chosenRates(form).map((id) => ({ bankTransactionId: movement, invoicePaymentId: id, amount: amountOf(form, id) })),
      ...(note.trim() === '' ? {} : { note }),
    };
  },
};

/** Campo dell'API ⇒ campo del modulo: l'importo della N-esima rata scelta, le rate per il resto. */
export function paymentMatchFieldName(field: string, rates: readonly string[]): string {
  const match = /^allocations\.(\d+)\.(\w+)$/.exec(field);
  if (!match) return field === 'note' ? 'note' : 'rates';
  const id = rates[Number(match[1])];
  if (match[2] === 'amount' && id !== undefined) return `item.${id}`;
  return 'rates';
}

export const paymentMatchDiscardSpec: FormSpec<PaymentMatchDiscard> = {
  fields: ['movement', 'rates', 'reason'],
  schema: paymentMatchDiscardSchema,
  read: (form) => ({ bankTransactionId: text(form, 'movement'), invoicePaymentIds: chosenRates(form), reason: text(form, 'reason') }),
};

export const paymentMatchCancelSpec: FormSpec<PaymentMatchCancel> = {
  fields: ['reason'],
  schema: paymentMatchCancelSchema,
  read: (form) => ({ reason: text(form, 'reason') }),
};

// ——— Operazioni in blocco (Prompt 2 della puntata 57) ———

/** Nome delle caselle (campi nascosti) delle proposte scelte. */
export const BATCH_CHOICE_FIELD = 'proposta';

/**
 * Valore della scelta di una proposta: `<movimento>|<rata>=<importo>;<rata>=<importo>`. Gli importi sono quelli della
 * proposta come li dà l'API; li ricontrolla comunque l'API (verso, valuta, residui).
 */
export function proposalChoiceValue(proposal: Pick<PaymentMatchProposalResponse, 'movement' | 'lines'>): string {
  return `${proposal.movement.transactionId}|${proposal.lines.map((line) => `${line.installment.installmentId}=${line.amount}`).join(';')}`;
}

/** Scelta letta dal modulo; null se la forma non torna (lo schema la rifiuta). */
export function readProposalChoice(value: string): { bankTransactionId: string; lines: Array<{ invoicePaymentId: string; amount: string }> } | null {
  const [movement, rest, extra] = value.split('|');
  if (!movement || !rest || extra !== undefined) return null;
  const lines = rest.split(';').map((part) => {
    const [invoicePaymentId, amount, more] = part.split('=');
    return invoicePaymentId && amount && more === undefined ? { invoicePaymentId, amount } : null;
  });
  if (lines.some((line) => line === null)) return null;
  return { bankTransactionId: movement, lines: lines as Array<{ invoicePaymentId: string; amount: string }> };
}

const choicesOf = (form: FormData) =>
  form
    .getAll(BATCH_CHOICE_FIELD)
    .filter((value): value is string => typeof value === 'string' && value !== '')
    .map(readProposalChoice);

export const paymentMatchBatchSpec: FormSpec<PaymentMatchBatchInput> = {
  fields: ['proposals'],
  schema: paymentMatchBatchSchema,
  read: (form) => ({
    proposals: choicesOf(form).map((choice) => ({
      allocations: choice ? choice.lines.map((line) => ({ bankTransactionId: choice.bankTransactionId, invoicePaymentId: line.invoicePaymentId, amount: line.amount })) : [],
    })),
  }),
};

export const paymentMatchDiscardBatchSpec: FormSpec<PaymentMatchDiscardBatch> = {
  fields: ['proposals', 'reason'],
  schema: paymentMatchDiscardBatchSchema,
  read: (form) => ({
    proposals: choicesOf(form).map((choice) => ({ bankTransactionId: choice?.bankTransactionId ?? '', invoicePaymentIds: choice ? choice.lines.map((line) => line.invoicePaymentId) : [] })),
    reason: text(form, 'reason'),
  }),
};

/** Una proposta come la vede la selezione in blocco (dati serializzabili, passati al componente del browser). */
export interface BatchProposal {
  key: string;
  value: string;
  confidence: PaymentMatchConfidence;
  amount: string;
  currency: string;
  invoiceNumbers: string[];
  /** Importo, data e fatture, per la casella, la conferma e l'esito. */
  label: string;
}

/** Nome breve di una proposta: importo, data del movimento, fatture. Nessun nome di controparte, nessun IBAN. */
export function proposalLabel(proposal: Pick<PaymentMatchProposalResponse, 'amount' | 'currency' | 'movement' | 'lines'>): string {
  const numbers = proposal.lines.map((line) => line.installment.invoiceNumber);
  return `${formatAmount(proposal.amount, proposal.currency)} del ${formatDate(proposal.movement.bookingDate)} · ${numbers.length === 1 ? 'fattura' : 'fatture'} ${numbers.join(', ')}`;
}

export function batchProposalOf(proposal: PaymentMatchProposalResponse): BatchProposal {
  return {
    key: proposal.key,
    value: proposalChoiceValue(proposal),
    confidence: proposal.confidence,
    amount: proposal.amount,
    currency: proposal.currency,
    invoiceNumbers: proposal.lines.map((line) => line.installment.invoiceNumber),
    label: proposalLabel(proposal),
  };
}

/** Si scelgono in blocco solo le sicure e le probabili: le «da scegliere» si decidono una per una. */
export const batchSelectable = (confidence: PaymentMatchConfidence): boolean => confidence !== 'to_choose';

/** Conteggio, somme per valuta in centesimi esatti (mai in virgola mobile, mai tra valute) e fatture della selezione. */
export function selectionSummary(items: readonly Pick<BatchProposal, 'amount' | 'currency' | 'invoiceNumbers'>[]): {
  count: number;
  totals: Array<{ currency: string; amount: string }>;
  invoices: string[];
} {
  const sums = new Map<string, bigint>();
  for (const item of items) sums.set(item.currency, (sums.get(item.currency) ?? 0n) + (apiCents(item.amount) ?? 0n));
  const totals = [...sums.entries()]
    .sort(([a], [b]) => (a === 'EUR' ? -1 : b === 'EUR' ? 1 : a < b ? -1 : a > b ? 1 : 0))
    .map(([currency, cents]) => ({ currency, amount: centsDecimal(cents) }));
  return { count: items.length, totals, invoices: [...new Set(items.flatMap((item) => item.invoiceNumbers))] };
}

/**
 * Avvisi della conferma a mano per le rate scelte (in parole, uno per rata), da aggiungere al messaggio della conferma;
 * vuoto se nessuna rata scelta ha avvisi.
 */
export function manualMatchConfirmWarnings(chosen: Iterable<string>, warnings: Readonly<Record<string, string>>): string {
  const texts = [...chosen].filter((id) => Object.hasOwn(warnings, id)).map((id) => warnings[id] as string);
  return texts.join(' ');
}

/** Etichette delle proposte per chiave, legate alle Server Actions per dire l'esito riga per riga. */
export const batchLabels = (items: readonly BatchProposal[]): Record<string, string> => Object.fromEntries(items.map((item) => [item.key, item.label]));

export const PAYMENT_MATCH_FORM_SPECS = {
  paymentMatchConfirm: paymentMatchConfirmSpec,
  paymentMatchDiscard: paymentMatchDiscardSpec,
  paymentMatchCancel: paymentMatchCancelSpec,
  paymentMatchBatch: paymentMatchBatchSpec,
  paymentMatchDiscardBatch: paymentMatchDiscardBatchSpec,
} as const;

/** Quanto del movimento resta da abbinare nella valuta delle rate (centesimi esatti, mai negativo). */
export function manualMatchResidual(
  movement: Pick<BankTransactionResponse, 'amount' | 'originalAmount' | 'originalCurrency' | 'reconciliation'>,
  currency: string,
): string {
  const { reconciliation } = movement;
  const abs = (value: string) => value.replace(/^-/, '');
  let base: string;
  if (reconciliation.allocatedCurrency !== null && reconciliation.comparable !== null) base = reconciliation.comparable;
  else if (movement.originalAmount !== null && movement.originalCurrency === currency && currency !== 'EUR') base = abs(movement.originalAmount);
  else base = abs(movement.amount);
  const left = (apiCents(base) ?? 0n) - (apiCents(reconciliation.allocated) ?? 0n);
  return centsDecimal(left > 0n ? left : 0n);
}

/**
 * Rate compatibili (dall'API) come righe del modulo a mano: residuo della rata come massimo proposto. Solo le rate aperte
 * (l'API manda già solo quelle; una non aperta qui si scarta comunque). `warnings`: l'avviso in parole per rata
 * (`manualMatchWarningTexts`), aggiunto ai dettagli della riga; la rata si può scegliere comunque.
 */
export function manualMatchRows(installments: readonly PaymentMatchInstallmentView[], warnings: Readonly<Record<string, string>> = {}): PickRow[] {
  return installments.filter((installment) => installment.open).map((installment) => ({
    id: installment.installmentId,
    title: `${installment.documentType === 'credit_note' ? 'Nota di credito' : 'Fattura'} ${installment.invoiceNumber}${installment.counterpartyName ? ` · ${installment.counterpartyName}` : ''}`,
    detail: `${installment.paidOn ? `pagata in Fatture in Cloud il ${formatDate(installment.paidOn)}` : installment.dueDate ? `scade il ${formatDate(installment.dueDate)}` : 'senza data'}${
      Object.hasOwn(warnings, installment.installmentId) ? ` · ${warnings[installment.installmentId]}` : ''
    }`,
    max: installment.residual,
    maxLabel: 'residuo',
    currency: installment.currency,
  }));
}
