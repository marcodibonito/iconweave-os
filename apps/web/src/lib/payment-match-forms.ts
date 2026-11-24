// Moduli della riconciliazione (puntata 57): conferma di un abbinamento (un movimento e le rate scelte, ciascuna con
// l'importo; dalla proposta i campi sono nascosti, a mano si scelgono), scarto di una proposta con il motivo, annullamento
// con il motivo. Logica pura, provata in payment-match-forms.test.ts; i controlli veri (verso, valuta, residui) li fa
// l'API.
import {
  type BankTransactionResponse,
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
import { formatDate, normalizeAmountInput } from './format';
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

export const PAYMENT_MATCH_FORM_SPECS = {
  paymentMatchConfirm: paymentMatchConfirmSpec,
  paymentMatchDiscard: paymentMatchDiscardSpec,
  paymentMatchCancel: paymentMatchCancelSpec,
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

/** Rate compatibili (dall'API) come righe del modulo a mano: residuo della rata come massimo proposto. */
export function manualMatchRows(installments: readonly PaymentMatchInstallmentView[]): PickRow[] {
  return installments.map((installment) => ({
    id: installment.installmentId,
    title: `${installment.documentType === 'credit_note' ? 'Nota di credito' : 'Fattura'} ${installment.invoiceNumber}${installment.counterpartyName ? ` · ${installment.counterpartyName}` : ''}`,
    detail: installment.paidOn ? `pagata in Fatture in Cloud il ${formatDate(installment.paidOn)}` : installment.dueDate ? `scade il ${formatDate(installment.dueDate)}` : 'senza data',
    max: installment.residual,
    maxLabel: 'residuo',
    currency: installment.currency,
  }));
}
