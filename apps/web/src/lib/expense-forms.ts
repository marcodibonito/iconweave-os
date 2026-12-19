// Moduli delle spese (puntata 59): classificazione di un movimento (spesa con la categoria e la nota, oppure non spesa con
// il motivo; versione attesa nascosta), annullamento con il motivo, classificazione in blocco delle uscite scelte, spesa
// inserita a mano e suo annullamento. Logica pura, provata in expense-forms.test.ts; i controlli veri li fa l'API.
import {
  EXPENSE_BATCH_MAX,
  EXPENSE_GROUP_SELECTION_MAX,
  type ExpenseClassificationBatchInput,
  expenseClassificationBatchSchema,
  type ExpenseClassificationCancel,
  expenseClassificationCancelSchema,
  type ExpenseClassificationCreateInput,
  expenseClassificationCreateSchema,
  type ManualExpenseCancel,
  manualExpenseCancelSchema,
  type ManualExpenseCreateInput,
  manualExpenseCreateSchema,
} from '@iconweave/contracts';
import { type ContractSchema, type FormSpec, text } from './crm-forms';
import type { SchemaIssue } from './form-state';
import { normalizeAmountInput } from './format';

/** Versione attesa dal campo nascosto: un intero, altrimenti NaN (lo schema la rifiuta). */
export function expectedVersionOf(form: FormData): number {
  const value = text(form, 'expectedVersion').trim();
  return /^\d{1,9}$/.test(value) ? Number(value) : Number.NaN;
}

/** Esito scelto: `not_expense` solo se indicato, altrimenti spesa. */
const outcomeOf = (form: FormData): 'expense' | 'not_expense' => (text(form, 'outcome') === 'not_expense' ? 'not_expense' : 'expense');

/** Messaggi più chiari per chi compila: la categoria è una scelta, non un identificativo da scrivere. */
function friendly(schema: { safeParse(value: unknown): { success: true } | { success: false; error: { issues: ReadonlyArray<unknown> } } }): ContractSchema {
  return {
    safeParse(value: unknown) {
      const result = schema.safeParse(value);
      if (result.success) return { success: true };
      const issues = (result.error.issues as ReadonlyArray<SchemaIssue>).map((issue) => {
        if (issue.path[0] === 'categoryId') return { path: ['categoryId'], message: 'Scegli una categoria' };
        if (issue.path[0] === 'bankTransactionId') return { path: ['bankTransactionId'], message: 'Scegli un movimento dall’elenco' };
        if (issue.path[0] === 'expectedVersion') return { path: [], message: 'Ricarica la pagina e riprova: la versione della classificazione non si legge.' };
        if (issue.path[0] === 'transactionIds') return { path: ['transactionIds'], message: issue.message };
        return issue;
      });
      return { success: false, error: { issues } };
    },
  };
}

const optional = (form: FormData, name: string): string | null => {
  const value = text(form, name);
  return value.trim() === '' ? null : value;
};

export const expenseClassificationSpec: FormSpec<ExpenseClassificationCreateInput> = {
  fields: ['outcome', 'categoryId', 'note', 'reason', 'expectedVersion'],
  schema: friendly(expenseClassificationCreateSchema),
  read: (form) =>
    outcomeOf(form) === 'not_expense'
      ? { outcome: 'not_expense', reason: text(form, 'reason'), expectedVersion: expectedVersionOf(form) }
      : { outcome: 'expense', categoryId: text(form, 'categoryId'), note: optional(form, 'note'), expectedVersion: expectedVersionOf(form) },
};

export const expenseClassificationCancelSpec: FormSpec<ExpenseClassificationCancel> = {
  fields: ['reason', 'expectedVersion'],
  schema: friendly(expenseClassificationCancelSchema),
  read: (form) => ({ reason: text(form, 'reason'), expectedVersion: expectedVersionOf(form) }),
};

/** Nome delle caselle (campi nascosti) dei movimenti scelti. */
export const BATCH_MOVEMENT_FIELD = 'movimento';

/** Movimenti scelti, nell'ordine del modulo e senza vuoti. */
export function chosenMovements(form: FormData): string[] {
  return form.getAll(BATCH_MOVEMENT_FIELD).filter((value): value is string => typeof value === 'string' && value !== '');
}

export const expenseBatchSpec: FormSpec<ExpenseClassificationBatchInput> = {
  fields: ['transactionIds', 'outcome', 'categoryId', 'note', 'reason'],
  schema: friendly(expenseClassificationBatchSchema),
  read: (form) =>
    outcomeOf(form) === 'not_expense'
      ? { outcome: 'not_expense', reason: text(form, 'reason'), transactionIds: chosenMovements(form) }
      : { outcome: 'expense', categoryId: text(form, 'categoryId'), note: optional(form, 'note'), transactionIds: chosenMovements(form) },
};

/**
 * Uscite di un gruppo (puntata 99): gli stessi campi, fino a `EXPENSE_GROUP_SELECTION_MAX` movimenti. Il tetto di un
 * blocco resta quello dell'API: la Server Action le divide, e ogni blocco ripassa dallo schema di sempre.
 */
export const expenseGroupBatchSpec: FormSpec<ExpenseClassificationBatchInput> = {
  ...expenseBatchSpec,
  read: (form) => {
    const input = expenseBatchSpec.read(form);
    return { ...input, transactionIds: [...new Set(input.transactionIds)] };
  },
  schema: {
    safeParse(value: unknown) {
      const ids = typeof value === 'object' && value !== null && 'transactionIds' in value && Array.isArray(value.transactionIds) ? value.transactionIds : [];
      if (ids.length > EXPENSE_GROUP_SELECTION_MAX) {
        return { success: false, error: { issues: [{ path: ['transactionIds'], message: `Al più ${EXPENSE_GROUP_SELECTION_MAX} uscite alla volta` }] } };
      }
      for (let start = EXPENSE_BATCH_MAX; start < ids.length; start += EXPENSE_BATCH_MAX) {
        const block = expenseBatchSpec.schema.safeParse({ ...(value as object), transactionIds: ids.slice(start, start + EXPENSE_BATCH_MAX) });
        if (!block.success) return block;
      }
      return expenseBatchSpec.schema.safeParse({ ...(value as object), transactionIds: ids.slice(0, EXPENSE_BATCH_MAX) });
    },
  },
};

export const MANUAL_EXPENSE_FIELDS = [
  'spentOn',
  'amount',
  'counterparty',
  'categoryId',
  'description',
  'receiptNumber',
  'receiptDate',
  'receiptIssuer',
  'bankTransactionId',
] as const;

export const manualExpenseSpec: FormSpec<ManualExpenseCreateInput> = {
  fields: MANUAL_EXPENSE_FIELDS,
  schema: friendly(manualExpenseCreateSchema),
  read: (form) => ({
    spentOn: text(form, 'spentOn'),
    amount: normalizeAmountInput(text(form, 'amount')),
    counterparty: text(form, 'counterparty'),
    categoryId: text(form, 'categoryId'),
    description: text(form, 'description'),
    receiptNumber: optional(form, 'receiptNumber'),
    receiptDate: optional(form, 'receiptDate'),
    receiptIssuer: optional(form, 'receiptIssuer'),
    bankTransactionId: optional(form, 'bankTransactionId'),
  }),
};

export const manualExpenseCancelSpec: FormSpec<ManualExpenseCancel> = {
  fields: ['reason'],
  schema: manualExpenseCancelSchema,
  read: (form) => ({ reason: text(form, 'reason') }),
};

export const EXPENSE_FORM_SPECS = {
  expenseClassification: expenseClassificationSpec,
  expenseClassificationCancel: expenseClassificationCancelSpec,
  expenseBatch: expenseBatchSpec,
  expenseGroupBatch: expenseGroupBatchSpec,
  manualExpense: manualExpenseSpec,
  manualExpenseCancel: manualExpenseCancelSpec,
} as const;
