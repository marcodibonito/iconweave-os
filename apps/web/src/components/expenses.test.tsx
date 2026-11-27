import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  DEMO_CLASSIFICATION_EXPENSE,
  DEMO_CLASSIFICATION_NOT_EXPENSE,
  DEMO_CLASSIFICATION_PAYS_MANUAL,
  DEMO_EXPENSES,
  DEMO_MANUAL_CANCELLED,
} from '../app/anteprima-stile/expense-preview-data';
import { ExpenseAmount, ExpenseTotalsFooter, InvoiceCategory, ManualExpenseDetails, MovementExpenseSection } from './expenses';
import { EXPENSE_BATCH_MAX } from '@iconweave/contracts';
import { DEMO_UNCLASSIFIED, DEMO_UNCLASSIFIED_OVER_CAP } from '../app/anteprima-stile/expense-preview-data';
import { batchMovementLabel } from '../lib/expense-labels';
import type { FormState } from '../lib/form-state';
import { ExpenseSelection } from './expense-batch';
import { DataTable } from './ui';
import { unclassifiedColumns } from './expenses';
import { expenseColumns } from './expenses';

// Componenti delle spese (puntata 59) resi come testo, con i dati dell'anteprima (inventati).

describe('spese', () => {
  it('importo negativo in rosso con il meno, letto «meno»', () => {
    const html = renderToStaticMarkup(<ExpenseAmount amount="-12.20" />);
    expect(html).toContain('inv-negative');
    expect(html).toContain('meno ');
    expect(renderToStaticMarkup(<ExpenseAmount amount="5.00" currency="USD" />)).not.toContain('inv-negative');
  });

  it('fattura senza categoria: «Da classificare» con la spiegazione', () => {
    expect(renderToStaticMarkup(<InvoiceCategory category={null} />)).toContain('Da classificare');
    expect(renderToStaticMarkup(<InvoiceCategory category="Software" />)).toContain('Software');
  });

  it('la tabella ha la riga di totale anche vuota, e i rimandi alle origini', () => {
    const empty = renderToStaticMarkup(
      <DataTable
        caption="Spese"
        rows={[]}
        columns={expenseColumns}
        rowKey={(line) => line.key}
        footer={<ExpenseTotalsFooter totals={{ count: 0, netAmount: '0.00', vatAmount: '0.00', total: '0.00', byCategory: [], byOrigin: [], otherCurrencies: [] }} shown={0} />}
      />,
    );
    expect(empty).toContain('<tfoot>');
    expect(empty).toContain('Totale in euro');
    const full = renderToStaticMarkup(
      <DataTable caption="Spese" rows={DEMO_EXPENSES.items} columns={expenseColumns} rowKey={(line) => line.key} footer={<ExpenseTotalsFooter totals={DEMO_EXPENSES.totals} shown={2} />} />,
    );
    expect(full).toContain('/fatture/');
    expect(full).toContain('/banca/movimenti/');
    expect(full).toContain('/spese/');
    expect(full).toContain('Nota di credito ricevuta');
    expect(full).toContain('tutte le 5 spese filtrate');
    expect(full).toContain('135,55');
  });

  it('sezione «Spesa» del movimento: stato, motivo e storia; senza azioni nessun comando', () => {
    const expense = renderToStaticMarkup(<MovementExpenseSection classification={DEMO_CLASSIFICATION_EXPENSE} categories={[]} />);
    expect(expense).toContain('Servizi bancari');
    expect(expense).not.toContain('Annulla la classificazione');
    const notExpense = renderToStaticMarkup(<MovementExpenseSection classification={DEMO_CLASSIFICATION_NOT_EXPENSE} categories={[]} />);
    expect(notExpense).toContain('Non è una spesa');
    expect(notExpense).toContain('Storia della classificazione');
    const pays = renderToStaticMarkup(<MovementExpenseSection classification={DEMO_CLASSIFICATION_PAYS_MANUAL} categories={[]} />);
    expect(pays).toContain('apri la spesa');
  });

  it('spesa a mano annullata: stato e motivo', () => {
    const html = renderToStaticMarkup(<ManualExpenseDetails expense={DEMO_MANUAL_CANCELLED} />);
    expect(html).toContain('Annullata');
    expect(html).toContain('Importo sbagliato');
  });

  it('scelta in blocco: nessuna casella spuntata all’apertura, «Seleziona tutte quelle mostrate» col tetto e «Togli la selezione»', () => {
    const noop = async (): Promise<FormState> => ({ status: 'idle', fieldErrors: {} });
    const render = (rows: typeof DEMO_UNCLASSIFIED.items) =>
      renderToStaticMarkup(
        <ExpenseSelection
          items={rows.map((row) => ({ id: row.transactionId, amount: row.amount, currency: row.currency, label: batchMovementLabel(row) }))}
          categories={[{ value: 'c1', label: 'Servizi bancari' }]}
          expenseAction={noop}
          notExpenseAction={noop}
        >
          <DataTable caption="Uscite" rows={rows} columns={unclassifiedColumns(true)} rowKey={(row) => row.transactionId} />
        </ExpenseSelection>,
      );
    const html = render(DEMO_UNCLASSIFIED.items);
    expect(html).toContain('type="checkbox"');
    expect(html).not.toMatch(/checked/);
    expect(html).toContain('Seleziona tutte quelle mostrate (3)');
    expect(html).toContain('Togli la selezione');
    expect(html).toContain('Nessuna uscita scelta');
    expect(html).toContain('Commissione PayPal');
    // nessuna uscita scelta in partenza: nessun campo nascosto con un movimento
    expect(html).not.toMatch(/type="hidden" name="movimento"/);
    const over = render(DEMO_UNCLASSIFIED_OVER_CAP.items);
    expect(over).toContain(`Seleziona tutte quelle mostrate (${EXPENSE_BATCH_MAX})`);
    expect(over).not.toMatch(/checked/);
  });
});
