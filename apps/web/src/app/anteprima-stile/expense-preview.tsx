// Anteprima delle spese (puntata 59): elenco con fattura, nota di credito senza categoria, uscita di banca, commissione
// PayPal e spesa a mano; fascia dei mesi; totali per categoria; avviso delle categorie non lette; uscite da classificare
// a gruppi con i segnali (puntata 99) e una per una, con l'esito riga per riga e «Seleziona tutte quelle mostrate», anche oltre il tetto del blocco; sezione «Spesa» del movimento in più stati; spesa a mano annullata. Dati inventati, nessuna
// chiamata all'API.
import { EXPENSE_BATCH_MAX } from '@iconweave/contracts';
import { GroupIntro, GroupMovements, GroupTable, ReadLimits, UnclassifiedTabs } from '../../components/expense-groups';
import { ExpenseSelection } from '../../components/expense-batch';
import {
  ExpenseCategoryTotals,
  ExpenseExclusions,
  ExpenseMonthBand,
  expenseColumns,
  ExpenseTotalsFooter,
  ManualExpenseDetails,
  MovementExpenseSection,
  unclassifiedColumns,
} from '../../components/expenses';
import { FormStateMessages } from '../../components/form';
import { Card, DataTable, Notice } from '../../components/ui';
import {
  type BatchMovement,
  batchClassificationState,
  batchMovementLabel,
  CATEGORY_CHOICE_NOTE,
  categoriesNotice,
  categoryOptions,
  MANUAL_CANCEL_NOTE,
  otherCurrenciesText,
} from '../../lib/expense-labels';
import { blocksState } from '../../lib/expense-group-batch';
import { expenseGroupHref } from '../../lib/expense-group-labels';
import { previewExpenseBatch, previewExpenseClassification, previewExpenseGroup } from './actions';
import { DEMO_EXPENSE_GROUP, DEMO_EXPENSE_GROUP_EMPTY, DEMO_EXPENSE_GROUP_INTERRUPTED, DEMO_EXPENSE_GROUPS, DEMO_GROUP_LABELS } from './expense-group-preview-data';
import {
  DEMO_CATEGORIES,
  DEMO_CATEGORIES_NOT_READ,
  DEMO_CLASSIFICATION_EXPENSE,
  DEMO_CLASSIFICATION_NOT_EXPENSE,
  DEMO_CLASSIFICATION_PAYS_MANUAL,
  DEMO_CLASSIFICATION_UNCLASSIFIED,
  DEMO_EXPENSE_BATCH_RESPONSE,
  DEMO_EXPENSE_SUMMARY,
  DEMO_EXPENSES,
  DEMO_MANUAL_CANCELLED,
  DEMO_UNCLASSIFIED,
  DEMO_UNCLASSIFIED_OVER_CAP,
} from './expense-preview-data';

const demoHref = (year: number, month: number | null) => `/anteprima-stile?anno=${year}${month === null ? '' : `&mese=${month}`}#spese`;

export function ExpensePreview() {
  const options = categoryOptions(DEMO_CATEGORIES);
  const items: BatchMovement[] = DEMO_UNCLASSIFIED.items.map((row) => ({ id: row.transactionId, amount: row.amount, currency: row.currency, label: batchMovementLabel(row) }));
  const overCap: BatchMovement[] = DEMO_UNCLASSIFIED_OVER_CAP.items.map((row) => ({ id: row.transactionId, amount: row.amount, currency: row.currency, label: batchMovementLabel(row) }));
  const labels = Object.fromEntries([...items, ...overCap].map((item) => [item.id, item.label]));
  const others = otherCurrenciesText(DEMO_EXPENSES.totals.otherCurrencies);
  return (
    <>
      <Card title="Spese: categorie non lette (demo)" className="span-12" id="spese">
        <Notice tone="info">{categoriesNotice(DEMO_CATEGORIES_NOT_READ)}</Notice>
      </Card>
      <section className="ui-card inv-band-card span-12" aria-label="Spese per mese (demo)">
        <ExpenseMonthBand summary={DEMO_EXPENSE_SUMMARY} selectedMonth={null} hrefFor={demoHref} />
      </section>
      <Card title="Spese di tutto il 2026 (demo)" className="span-12">
        <p className="card-note">{CATEGORY_CHOICE_NOTE}</p>
        <DataTable
          caption="Spese (demo)"
          rows={DEMO_EXPENSES.items}
          columns={expenseColumns}
          rowKey={(line) => line.key}
          footer={<ExpenseTotalsFooter totals={DEMO_EXPENSES.totals} shown={DEMO_EXPENSES.items.length} />}
        />
        {others && <p className="card-note">{others}</p>}
        <ExpenseExclusions exclusions={DEMO_EXPENSES.exclusions} />
      </Card>
      <Card title="Spese per categoria (demo)" className="span-6">
        <ExpenseCategoryTotals totals={DEMO_EXPENSES.totals} />
      </Card>
      <Card title="Spese: elenco vuoto, con il totale a zero (demo)" className="span-6">
        <DataTable
          caption="Spese, nessuna nel periodo (demo)"
          rows={[]}
          columns={expenseColumns}
          rowKey={(line) => line.key}
          footer={
            <ExpenseTotalsFooter
              totals={{ count: 0, netAmount: '0.00', vatAmount: '0.00', total: '0.00', byCategory: [], byOrigin: [], otherCurrencies: [] }}
              shown={0}
            />
          }
        />
      </Card>
      <Card title="Uscite da classificare, a gruppi (demo)" className="span-12" id="uscite-a-gruppi">
        <UnclassifiedTabs active="groups" />
        <ReadLimits info={{ ...DEMO_EXPENSE_GROUPS, partialEvidence: true }} />
        <GroupTable data={DEMO_EXPENSE_GROUPS} hrefFor={expenseGroupHref} />
      </Card>
      <Card title="Un gruppo: precedente e un segnale di ogni tipo (demo)" className="span-12" id="gruppo-di-uscite">
        <GroupIntro data={DEMO_EXPENSE_GROUP} />
        <GroupMovements
          data={DEMO_EXPENSE_GROUP}
          categories={options}
          expenseAction={(names) => previewExpenseGroup.bind(null, 'expense', names)}
          notExpenseAction={(names) => previewExpenseGroup.bind(null, 'not_expense', names)}
        />
      </Card>
      <Card title="Un gruppo: esito interrotto a metà (demo)" className="span-6">
        <FormStateMessages state={blocksState('expense', DEMO_EXPENSE_GROUP_INTERRUPTED, DEMO_GROUP_LABELS)} />
      </Card>
      <Card title="Un gruppo finito, categoria dell’ultima volta sparita (demo)" className="span-6">
        <GroupIntro data={DEMO_EXPENSE_GROUP_EMPTY} />
        <GroupMovements
          data={DEMO_EXPENSE_GROUP_EMPTY}
          categories={options}
          expenseAction={(names) => previewExpenseGroup.bind(null, 'expense', names)}
          notExpenseAction={(names) => previewExpenseGroup.bind(null, 'not_expense', names)}
        />
      </Card>
      <Card title="Uscite da classificare, scelta in blocco (demo)" className="span-12">
        <p className="card-note">
          <strong>3 uscite in euro da classificare, per −245,65 €</strong>
        </p>
        <ExpenseSelection
          items={items}
          categories={options}
          expenseAction={previewExpenseBatch.bind(null, 'expense', labels)}
          notExpenseAction={previewExpenseBatch.bind(null, 'not_expense', labels)}
        >
          <DataTable caption="Uscite da classificare (demo)" rows={DEMO_UNCLASSIFIED.items} columns={unclassifiedColumns(true)} rowKey={(row) => row.transactionId} />
        </ExpenseSelection>
      </Card>
      <Card title="Uscite da classificare: più del tetto del blocco (demo)" className="span-12">
        <p className="card-note">
          55 commissioni della banca, uscite come le altre. «Seleziona tutte quelle mostrate» ne spunta {EXPENSE_BATCH_MAX} e lo dice; la
          tabella mostra solo le prime 5, la selezione le conta tutte.
        </p>
        <ExpenseSelection
          items={overCap}
          categories={options}
          expenseAction={previewExpenseBatch.bind(null, 'expense', labels)}
          notExpenseAction={previewExpenseBatch.bind(null, 'not_expense', labels)}
        >
          <DataTable
            caption="Uscite da classificare oltre il tetto (demo, prime 5)"
            rows={DEMO_UNCLASSIFIED_OVER_CAP.items.slice(0, 5)}
            columns={unclassifiedColumns(true)}
            rowKey={(row) => row.transactionId}
          />
        </ExpenseSelection>
      </Card>
      <Card title="Uscite da classificare: esito misto riga per riga (demo)" className="span-12">
        <FormStateMessages state={batchClassificationState('expense', DEMO_EXPENSE_BATCH_RESPONSE, labels)} />
      </Card>
      <Card title="Scheda del movimento: da classificare (demo)" className="span-12">
        <MovementExpenseSection classification={DEMO_CLASSIFICATION_UNCLASSIFIED} categories={options} classifyAction={previewExpenseClassification} />
      </Card>
      <Card title="Scheda del movimento: classificato come spesa (demo, senza comandi)" className="span-6">
        <MovementExpenseSection classification={DEMO_CLASSIFICATION_EXPENSE} categories={options} />
      </Card>
      <Card title="Scheda del movimento: non è una spesa, con la storia (demo, senza comandi)" className="span-6">
        <MovementExpenseSection classification={DEMO_CLASSIFICATION_NOT_EXPENSE} categories={options} />
      </Card>
      <Card title="Scheda del movimento: pagamento di una spesa a mano (demo)" className="span-6">
        <MovementExpenseSection classification={DEMO_CLASSIFICATION_PAYS_MANUAL} categories={options} />
      </Card>
      <Card title="Spesa a mano annullata (demo)" className="span-6">
        <Notice tone="info">{MANUAL_CANCEL_NOTE}</Notice>
        <ManualExpenseDetails expense={DEMO_MANUAL_CANCELLED} />
      </Card>
    </>
  );
}
