'use server';

// Server Actions delle spese (puntata 59): classificazione di un movimento e suo annullamento, classificazione in blocco,
// spesa inserita a mano e suo annullamento, inoltrati all'API con il cookie del proprietario. Nessuna regola qui: la
// categoria la sceglie il proprietario, i controlli li fa l'API. Un 409 o un 404 ricaricano la pagina con l'esito.
import type {
  BankTransactionClassificationResponse,
  ExpenseClassificationBatchResponse,
  ManualExpenseResponse,
} from '@iconweave/contracts';
import { redirect } from 'next/navigation';
import { batchClassificationState, blockersSentence, expenseConflictEsito, readBlockers } from '../../lib/expense-labels';
import { blocksState, classifyInBlocks } from '../../lib/expense-group-batch';
import { expenseBatchSpec, expenseGroupBatchSpec, expenseClassificationCancelSpec, expenseClassificationSpec, manualExpenseCancelSpec, manualExpenseSpec } from '../../lib/expense-forms';
import { prepare } from '../../lib/crm-forms';
import type { FormState } from '../../lib/form-state';
import { apiSend } from '../../lib/api-data';
import { refreshPages, segment, submitForm } from '../../lib/submit';

type Failure = { ok: false; state: FormState; status?: number; code?: string; body?: unknown };

/** Indirizzo con l'esito, prima dell'ancora. */
function withOutcome(back: string, esito: string, anchor = ''): string {
  return `${back}${back.includes('?') ? '&' : '?'}esito=${esito}${anchor}`;
}

/** Errore dell'API: 409 o 404 ⇒ pagina ricaricata con l'esito; motivi del rifiuto in parole nel modulo. */
function failed(failure: Failure, back: string, anchor = ''): FormState {
  const esito = expenseConflictEsito(failure.status ?? 0, failure.code);
  if (esito) {
    refreshPages();
    redirect(withOutcome(back, esito, anchor));
  }
  if (failure.code === 'EXPENSE_NOT_CLASSIFIABLE') {
    const text = blockersSentence(readBlockers(failure.body));
    if (text) return { ...failure.state, status: 'error', formError: text, fieldErrors: {} };
  }
  if (failure.code === 'EXPENSE_PAYMENT_NOT_ALLOWED') {
    const text = blockersSentence(readBlockers(failure.body), true);
    if (text) return { ...failure.state, status: 'error', fieldErrors: { ...failure.state.fieldErrors, bankTransactionId: text } };
  }
  return failure.state;
}

const movementPage = (id: string) => `/banca/movimenti/${segment(id)}`;

export async function classifyMovement(transactionId: string, form: FormData): Promise<FormState> {
  const back = movementPage(transactionId);
  const result = await submitForm<BankTransactionClassificationResponse>(expenseClassificationSpec, form, `/bank-transactions/${segment(transactionId)}/classification`, 'POST');
  if (!result.ok) return failed(result, back, '#spesa');
  refreshPages();
  redirect(withOutcome(back, result.data.state === 'not_expense' ? 'non-spesa' : 'classificata', '#spesa'));
}

export async function cancelClassification(transactionId: string, form: FormData): Promise<FormState> {
  const back = movementPage(transactionId);
  const result = await submitForm<BankTransactionClassificationResponse>(expenseClassificationCancelSpec, form, `/bank-transactions/${segment(transactionId)}/classification/cancel`, 'POST');
  if (!result.ok) return failed(result, back, '#spesa');
  refreshPages();
  redirect(withOutcome(back, 'annullata', '#spesa'));
}

/** Etichette arrivate dal browser (legate all'azione): solo testi brevi, mostrati come testo semplice. */
function safeLabels(labels: Record<string, string>): Record<string, string> {
  const safe: Record<string, string> = {};
  for (const [key, value] of Object.entries(labels)) if (typeof value === 'string') safe[key] = value.slice(0, 200);
  return safe;
}

/** In blocco: l'esito resta nel modulo, riga per riga (le righe riuscite escono dall'elenco). `labels` per movimento. */
export async function classifyBatch(outcome: 'expense' | 'not_expense', labels: Record<string, string>, form: FormData): Promise<FormState> {
  const safe = safeLabels(labels);
  // l'esito che conta è quello del pulsante premuto, non un campo modificabile del modulo
  form.set('outcome', outcome);
  const result = await submitForm<ExpenseClassificationBatchResponse>(expenseBatchSpec, form, '/bank-transactions/classification/batch', 'POST');
  if (!result.ok) return result.state;
  refreshPages();
  return batchClassificationState(outcome, result.data, safe);
}

/**
 * Uscite di un gruppo (puntata 99): fino a 200, in blocchi da 50 uno dopo l'altro sulla stessa rotta. Un blocco che non
 * risponde ferma il giro e l'esito dice quali sono andate e quali no; nulla si ritenta da solo.
 */
export async function classifyGroup(outcome: 'expense' | 'not_expense', labels: Record<string, string>, form: FormData): Promise<FormState> {
  form.set('outcome', outcome);
  const prepared = prepare(expenseGroupBatchSpec, form);
  if (!prepared.ok) return prepared.state;
  const { input } = prepared;
  const blocks = await classifyInBlocks(input.transactionIds, (transactionIds) =>
    apiSend<ExpenseClassificationBatchResponse>('/bank-transactions/classification/batch', 'POST', { ...input, transactionIds }, { fields: expenseGroupBatchSpec.fields }),
  );
  refreshPages();
  return blocksState(outcome, blocks, safeLabels(labels));
}

export async function createManualExpense(form: FormData): Promise<FormState> {
  const result = await submitForm<ManualExpenseResponse>(manualExpenseSpec, form, '/manual-expenses', 'POST');
  if (!result.ok) return failed(result, '/spese/nuova');
  refreshPages();
  redirect(`/spese/${segment(result.data.id)}?esito=spesa-registrata`);
}

export async function cancelManualExpense(id: string, form: FormData): Promise<FormState> {
  const back = `/spese/${segment(id)}`;
  const result = await submitForm<ManualExpenseResponse>(manualExpenseCancelSpec, form, `/manual-expenses/${segment(id)}/cancel`, 'POST');
  if (!result.ok) return failed(result, back);
  refreshPages();
  redirect(withOutcome(back, 'spesa-annullata'));
}
