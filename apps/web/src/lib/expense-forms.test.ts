import { describe, expect, it } from 'vitest';
import { prepare } from './crm-forms';
import {
  chosenMovements,
  expectedVersionOf,
  expenseBatchSpec,
  expenseClassificationCancelSpec,
  expenseClassificationSpec,
  manualExpenseCancelSpec,
  manualExpenseSpec,
} from './expense-forms';

// Moduli delle spese (puntata 59): dal modulo HTML al corpo della richiesta, con il controllo dello schema dei contratti.
// Dati inventati.

const CATEGORY = '00000000-0000-4000-8000-000000000001';
const MOVE_A = '00000000-0000-4000-8000-0000000000a1';
const MOVE_B = '00000000-0000-4000-8000-0000000000a2';

const form = (entries: Array<[string, string]>): FormData => {
  const data = new FormData();
  for (const [name, value] of entries) data.append(name, value);
  return data;
};

describe('classificazione di un movimento', () => {
  it('spesa: categoria, nota facoltativa e versione attesa', () => {
    const result = prepare(expenseClassificationSpec, form([['outcome', 'expense'], ['categoryId', CATEGORY], ['note', ''], ['expectedVersion', '2']]));
    expect(result).toEqual({ ok: true, input: { outcome: 'expense', categoryId: CATEGORY, note: null, expectedVersion: 2 } });
  });

  it('non spesa: il motivo è obbligatorio; la categoria non si manda', () => {
    const ok = prepare(expenseClassificationSpec, form([['outcome', 'not_expense'], ['reason', 'Prelievo'], ['categoryId', CATEGORY], ['expectedVersion', '0']]));
    expect(ok).toEqual({ ok: true, input: { outcome: 'not_expense', reason: 'Prelievo', expectedVersion: 0 } });
    const missing = prepare(expenseClassificationSpec, form([['outcome', 'not_expense'], ['reason', ' '], ['expectedVersion', '0']]));
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.state.fieldErrors.reason).toBeTruthy();
  });

  it('senza categoria l’errore dice di sceglierla, accanto al campo', () => {
    const result = prepare(expenseClassificationSpec, form([['outcome', 'expense'], ['categoryId', ''], ['expectedVersion', '0']]));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.state.fieldErrors.categoryId).toBe('Scegli una categoria');
  });

  it('la versione attesa illeggibile ferma l’invio con un messaggio in cima', () => {
    expect(expectedVersionOf(form([['expectedVersion', 'x']]))).toBeNaN();
    expect(expectedVersionOf(form([['expectedVersion', '7']]))).toBe(7);
    const result = prepare(expenseClassificationSpec, form([['outcome', 'expense'], ['categoryId', CATEGORY], ['expectedVersion', '']]));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.state.formError).toMatch(/Ricarica la pagina/);
  });

  it('annullamento: motivo obbligatorio e versione attesa', () => {
    expect(prepare(expenseClassificationCancelSpec, form([['reason', 'Errore'], ['expectedVersion', '1']]))).toEqual({ ok: true, input: { reason: 'Errore', expectedVersion: 1 } });
    expect(prepare(expenseClassificationCancelSpec, form([['reason', ''], ['expectedVersion', '1']])).ok).toBe(false);
  });
});

describe('classificazione in blocco', () => {
  it('i movimenti scelti nell’ordine del modulo, senza vuoti', () => {
    const data = form([['movimento', MOVE_A], ['movimento', ''], ['movimento', MOVE_B]]);
    expect(chosenMovements(data)).toEqual([MOVE_A, MOVE_B]);
    const result = prepare(expenseBatchSpec, form([['movimento', MOVE_A], ['movimento', MOVE_B], ['outcome', 'expense'], ['categoryId', CATEGORY]]));
    expect(result).toEqual({ ok: true, input: { outcome: 'expense', categoryId: CATEGORY, note: null, transactionIds: [MOVE_A, MOVE_B] } });
  });

  it('nessun movimento scelto: errore sui movimenti', () => {
    const result = prepare(expenseBatchSpec, form([['outcome', 'not_expense'], ['reason', 'Prelievo']]));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.state.fieldErrors.transactionIds).toBe('Scegli almeno un movimento');
  });
});

describe('spesa a mano', () => {
  const base: Array<[string, string]> = [
    ['spentOn', '2026-11-02'],
    ['amount', '1.250,50'],
    ['counterparty', 'Cartoleria'],
    ['categoryId', CATEGORY],
    ['description', 'Penne'],
    ['receiptNumber', '45'],
    ['receiptDate', ''],
    ['receiptIssuer', ''],
    ['bankTransactionId', ''],
  ];

  it('l’importo in formato italiano diventa quello dell’API; i vuoti facoltativi sono null', () => {
    const result = prepare(manualExpenseSpec, form(base));
    expect(result).toEqual({
      ok: true,
      input: {
        spentOn: '2026-11-02',
        amount: '1250.50',
        counterparty: 'Cartoleria',
        categoryId: CATEGORY,
        description: 'Penne',
        receiptNumber: '45',
        receiptDate: null,
        receiptIssuer: null,
        bankTransactionId: null,
      },
    });
  });

  it('senza riferimento della ricevuta l’errore va sul numero', () => {
    const result = prepare(manualExpenseSpec, form(base.map(([name, value]) => [name, name === 'receiptNumber' ? '' : value])));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.state.fieldErrors.receiptNumber).toMatch(/riferimento della ricevuta/);
  });

  it('importo zero o non valido: errore sull’importo', () => {
    for (const amount of ['0', '12,345', 'dodici']) {
      const result = prepare(manualExpenseSpec, form(base.map(([name, value]) => [name, name === 'amount' ? amount : value])));
      expect(result.ok, amount).toBe(false);
      if (!result.ok) expect(result.state.fieldErrors.amount, amount).toBeTruthy();
    }
  });

  it('annullamento: motivo obbligatorio', () => {
    expect(prepare(manualExpenseCancelSpec, form([['reason', 'Doppia']]))).toEqual({ ok: true, input: { reason: 'Doppia' } });
    expect(prepare(manualExpenseCancelSpec, form([['reason', '  ']])).ok).toBe(false);
  });
});
