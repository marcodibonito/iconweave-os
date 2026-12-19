// Componenti delle spese (puntata 59): importo col segno, categoria di una fattura ricevuta, colonne e riga di totale
// dell'elenco, totali per categoria, esclusioni, fascia dei mesi, sezione «Spesa» della scheda di un movimento e scheda
// di una spesa a mano. Importi e stati come arrivano dall'API, mai ricalcolati; controparti, causali e note sono testo
// semplice. La categoria la sceglie il proprietario.
import {
  type BankTransactionClassificationResponse,
  EXPENSE_TEXT_LIMITS,
  type ExpenseExclusionsResponse,
  type ExpenseLineResponse,
  type ExpenseSummaryResponse,
  type ExpenseTotalsResponse,
  type ManualExpenseResponse,
  type UnclassifiedMovementResponse,
} from '@iconweave/contracts';
import Link from 'next/link';
import type { CSSProperties } from 'react';
import { isNegative } from '../lib/commission-labels';
import {
  categoryText,
  CLASSIFICATION_STATE,
  classificationActions,
  classificationVersionText,
  type ExpenseBandColumn,
  exclusionTexts,
  expenseBandColumns,
  lineHref,
  lineOriginLabel,
  MANUAL_CANCEL_NOTE,
  MANUAL_EXPENSE_STATUS,
  otherCurrenciesText,
  UNCATEGORIZED_INVOICE_NOTE,
  UNCATEGORIZED_LABEL,
  blockersSentence,
  batchMovementLabel,
  movementKindLabel,
} from '../lib/expense-labels';
import { formatAmount, formatDate, formatDateTime } from '../lib/format';
import { BandScroll } from './band-scroll';
import { TransactionDetails } from './bank';
import { MovementCheckbox } from './expense-batch';
import { ActionForm, FormActions, type Option, type ServerFormAction, SelectField, SubmitButton, TextAreaField } from './form';
import { buttonClass, type Column, DataList, DataTable, Notice, Pill } from './ui';

/** Importo col segno: negativo in rosso col meno, letto «meno» dai lettori di schermo. */
export function ExpenseAmount({ amount, currency = 'EUR' }: { amount: string; currency?: string }) {
  const magnitude = formatAmount(amount.trim().replace(/^-/, ''), currency);
  if (!isNegative(amount)) return <>{magnitude}</>;
  return (
    <span className="inv-negative">
      <span aria-hidden="true">−</span>
      <span className="sr-only">meno </span>
      {magnitude}
    </span>
  );
}

/** Categoria di una fattura ricevuta: quella di Fatture in Cloud, oppure «Da classificare» con la spiegazione. */
export function InvoiceCategory({ category }: { category: string | null }) {
  if (category !== null) return <span className="bank-text">{category}</span>;
  return (
    <span className="ui-cell-stack">
      <Pill tone="warning">{UNCATEGORIZED_LABEL}</Pill>
      <span className="ui-item-detail">{UNCATEGORIZED_INVOICE_NOTE}</span>
    </span>
  );
}

function CategoryCell({ category }: { category: string | null }) {
  return category === null ? <Pill tone="warning">{UNCATEGORIZED_LABEL}</Pill> : <span className="bank-text">{category}</span>;
}

/** Colonne dell'elenco delle spese. La data porta alla scheda d'origine. */
export const expenseColumns: ReadonlyArray<Column<ExpenseLineResponse>> = [
  {
    header: 'Data',
    primary: true,
    cell: (line) => (
      <Link href={lineHref(line).href} className="ui-row-link">
        {formatDate(line.date)}
      </Link>
    ),
  },
  {
    header: 'Origine',
    cell: (line) => (
      <span className="ui-cell-stack">
        <span>
          {lineOriginLabel(line)}
          {line.number ? ` n. ${line.number}` : ''}
        </span>
        {line.accountName && <span className="ui-item-detail">{line.accountName}</span>}
        <Link href={lineHref(line).href} className="ui-item-detail">
          {lineHref(line).label}
        </Link>
      </span>
    ),
  },
  {
    header: 'Controparte',
    cell: (line) => (
      <span className="ui-cell-stack">
        {line.counterpartyName ? (
          line.supplierId ? (
            <Link href={`/fornitori/${encodeURIComponent(line.supplierId)}`} className="bank-text">
              {line.counterpartyName}
            </Link>
          ) : (
            <span className="bank-text">{line.counterpartyName}</span>
          )
        ) : (
          '—'
        )}
        {line.description && <span className="ui-item-detail bank-text">{line.description}</span>}
      </span>
    ),
  },
  { header: 'Categoria', cell: (line) => <CategoryCell category={line.category} /> },
  {
    header: 'Imponibile (IVA)',
    numeric: true,
    cell: (line) =>
      line.netAmount !== null && line.vatAmount !== null ? (
        <span className="inv-net">
          <ExpenseAmount amount={line.netAmount} currency={line.currency} />{' '}
          <span className="inv-vat">
            <span className="sr-only">IVA </span>(<ExpenseAmount amount={line.vatAmount} currency={line.currency} />)
          </span>
        </span>
      ) : (
        <span className="ui-item-detail">IVA non nota</span>
      ),
  },
  { header: 'Totale', numeric: true, cell: (line) => <ExpenseAmount amount={line.totalAmount} currency={line.currency} /> },
];

/**
 * Righe di totale in fondo all'elenco, sempre (anche vuoto): in euro su tutte le spese filtrate, non solo la pagina;
 * imponibile e IVA sono quelli delle sole fatture.
 */
export function ExpenseTotalsFooter({ totals, shown }: { totals: ExpenseTotalsResponse; shown: number }) {
  const more = totals.count > shown ? ` (tutte le ${totals.count} spese filtrate, non solo questa pagina)` : '';
  return (
    <tr className="ui-table-total">
      <th scope="row" colSpan={4} className="ui-cell-primary">
        Totale in euro{more}
      </th>
      <td data-label="Imponibile (IVA) delle fatture" className="ui-num">
        <span className="inv-net">
          <ExpenseAmount amount={totals.netAmount} />{' '}
          <span className="inv-vat">
            <span className="sr-only">IVA </span>(<ExpenseAmount amount={totals.vatAmount} />)
          </span>
        </span>
      </td>
      <td data-label="Totale" className="ui-num">
        <ExpenseAmount amount={totals.total} />
      </td>
    </tr>
  );
}

/** Totali per categoria (in euro) e, sotto, le spese in altra valuta e le esclusioni in parole. */
export function ExpenseCategoryTotals({ totals, categoryHref }: { totals: ExpenseTotalsResponse; categoryHref?: (category: string | null) => string }) {
  const others = otherCurrenciesText(totals.otherCurrencies);
  return (
    <>
      <DataTable
        caption="Totali per categoria, in euro"
        rows={totals.byCategory}
        rowKey={(row) => row.category ?? '__da-classificare'}
        columns={[
          {
            header: 'Categoria',
            primary: true,
            cell: (row) =>
              categoryHref ? (
                <Link href={categoryHref(row.category)} className="ui-row-link">
                  {categoryText(row.category)}
                </Link>
              ) : (
                categoryText(row.category)
              ),
          },
          { header: 'Spese', numeric: true, cell: (row) => String(row.count) },
          { header: 'Totale', numeric: true, cell: (row) => <ExpenseAmount amount={row.total} /> },
        ]}
        footer={
          <tr className="ui-table-total">
            <th scope="row" colSpan={2} className="ui-cell-primary">
              Totale in euro
            </th>
            <td data-label="Totale" className="ui-num">
              <ExpenseAmount amount={totals.total} />
            </td>
          </tr>
        }
      />
      {others && <p className="card-note">{others}</p>}
    </>
  );
}

/** Che cosa è rimasto fuori dall'elenco, in parole. */
export function ExpenseExclusions({ exclusions }: { exclusions: ExpenseExclusionsResponse }) {
  const texts = exclusionTexts(exclusions);
  if (texts.length === 0) return null;
  return (
    <ul className="card-note expense-exclusions">
      {texts.map((text) => (
        <li key={text}>{text}</li>
      ))}
    </ul>
  );
}

function BandColumnBody({ column }: { column: ExpenseBandColumn }) {
  return (
    <>
      <span className="inv-month-name">{column.label}</span>
      <span className="inv-month-count">{column.countText}</span>
      <span className="inv-month-amount">
        {column.amountText}
        {column.otherCurrency && <span aria-hidden="true">*</span>}
      </span>
    </>
  );
}

/**
 * Fascia dei mesi delle spese: anno precedente, dodici mesi, anno successivo e «Seleziona tutto», come quella delle
 * fatture. Ogni colonna è un collegamento vero; numeri dall'API (`GET /expenses/summary`).
 */
export function ExpenseMonthBand({
  summary,
  selectedMonth,
  hrefFor,
}: {
  summary: ExpenseSummaryResponse;
  selectedMonth: number | null;
  hrefFor: (year: number, month: number | null) => string;
}) {
  const columns = expenseBandColumns(summary, selectedMonth, hrefFor);
  const allSelected = selectedMonth === null;
  const others = summary.months.some((month) => month.otherCurrencies.length > 0);
  return (
    <div className="inv-band-wrap">
      <nav className="inv-band" aria-label={`Spese per mese del ${summary.year}`}>
        <BandScroll selectedKey={`${summary.year}-${selectedMonth ?? 'tutto'}`} className="inv-band-scroll">
          <ol className="inv-band-list">
            {columns.map((column) => (
              <li key={column.key} className="inv-band-item">
                {column.href === null ? (
                  <span className="inv-month inv-month-side inv-month-off" aria-label={`${column.name} (fuori dall'intervallo consultabile)`}>
                    <BandColumnBody column={column} />
                  </span>
                ) : (
                  <Link
                    href={column.href}
                    className={column.side ? 'inv-month inv-month-side' : 'inv-month'}
                    aria-label={column.name}
                    aria-current={column.current ? 'page' : undefined}
                    style={column.side ? undefined : ({ '--bar': String(column.ratio) } as CSSProperties)}
                  >
                    <BandColumnBody column={column} />
                  </Link>
                )}
              </li>
            ))}
          </ol>
        </BandScroll>
        <Link
          href={hrefFor(summary.year, null)}
          className={buttonClass(allSelected ? 'primary' : 'secondary', 'sm')}
          aria-current={allSelected ? 'page' : undefined}
          aria-label={`Seleziona tutto il ${summary.year}`}
        >
          Seleziona tutto
        </Link>
      </nav>
      <p className="card-note">
        Per ogni mese: le spese con la data in quel mese (data del documento, del movimento o della spesa a mano) e la somma in
        euro; le note di credito si sottraggono. Ai lati, l&apos;anno precedente e il successivo.
        {others && <> I mesi con * hanno anche spese in altra valuta, contate a parte e mai sommate.</>}
      </p>
    </div>
  );
}

// ——— Uscite da classificare ———

/** Colonne delle uscite da classificare; con `selection` la casella accanto alla data (dentro `ExpenseSelection`). */
export function unclassifiedColumns<Row extends UnclassifiedMovementResponse = UnclassifiedMovementResponse>(selection: boolean): ReadonlyArray<Column<Row>> {
  return [
    {
      header: 'Data',
      primary: true,
      cell: (row) => (
        <span className="bank-batch-cell">
          {selection && <MovementCheckbox movementId={row.transactionId} label={batchMovementLabel(row)} />}
          <Link href={`/banca/movimenti/${encodeURIComponent(row.transactionId)}#spesa`} className="ui-row-link">
            {formatDate(row.bookingDate)}
          </Link>
        </span>
      ),
    },
    {
      header: 'Conto',
      cell: (row) => (
        <span className="ui-cell-stack">
          <span>{row.accountName}</span>
          <span className="ui-item-detail">{movementKindLabel(row.entryKind)}</span>
        </span>
      ),
    },
    { header: 'Controparte', cell: (row) => <span className="bank-text">{row.counterpartyName ?? '—'}</span> },
    {
      header: 'Causale e dettagli',
      cell: (row) => (
        <span className="ui-cell-stack">
          {row.remittance ? <span className="bank-text bank-remittance">{row.remittance}</span> : '—'}
          <TransactionDetails details={row.details} />
        </span>
      ),
    },
    { header: 'Importo', numeric: true, cell: (row) => <ExpenseAmount amount={row.amount} currency={row.currency} /> },
  ];
}

// ——— Scheda del movimento: la sezione «Spesa» ———

/**
 * Stato della classificazione del movimento, i comandi ammessi e la storia delle versioni. Le azioni sono le Server
 * Actions già legate al movimento; senza azioni (anteprima) i comandi non compaiono.
 */
export function MovementExpenseSection({
  classification,
  categories,
  classifyAction,
  cancelAction,
}: {
  classification: BankTransactionClassificationResponse;
  categories: readonly Option[];
  classifyAction?: ServerFormAction;
  cancelAction?: ServerFormAction;
}) {
  const state = CLASSIFICATION_STATE[classification.state];
  const actions = classificationActions(classification);
  const current = classification.current;
  const blockers = blockersSentence(classification.blockers);
  return (
    <>
      <p>
        <Pill tone={state.tone}>{state.label}</Pill> <span className="ui-item-detail">{state.text}</span>
      </p>
      {classification.state === 'expense' && current && (
        <DataList
          items={[
            { label: 'Categoria', value: current.categoryName ?? 'non più presente in Fatture in Cloud' },
            { label: 'Nota', value: current.note ? <span className="bank-text">{current.note}</span> : null },
            { label: 'Classificata il', value: formatDateTime(current.createdAt) },
          ]}
        />
      )}
      {classification.state === 'not_expense' && current && (
        <DataList
          items={[
            { label: 'Motivo', value: <span className="bank-text">{current.reason ?? '—'}</span> },
            { label: 'Classificata il', value: formatDateTime(current.createdAt) },
          ]}
        />
      )}
      {classification.state === 'not_classifiable' && blockers && <p className="ui-form-note">{blockers}</p>}
      {classification.manualExpense && (
        <p className="ui-form-note">
          È il pagamento della spesa a mano del {formatDate(classification.manualExpense.spentOn)} ({formatAmount(classification.manualExpense.amount)},{' '}
          <span className="bank-text">{classification.manualExpense.description}</span>):{' '}
          <Link href={`/spese/${encodeURIComponent(classification.manualExpense.id)}`}>apri la spesa</Link>.
        </p>
      )}
      {actions.classify && classifyAction && <ClassifyForms action={classifyAction} categories={categories} version={classification.version} />}
      {actions.cancel && cancelAction && (
        <ActionForm
          action={cancelAction}
          spec="expenseClassificationCancel"
          label="Annullamento della classificazione"
          confirm={{
            title: 'Annullare la classificazione?',
            message: 'Il movimento torna da classificare ed esce dall’elenco delle spese (se era una spesa). La classificazione di prima resta nella storia.',
            confirmLabel: 'Annulla la classificazione',
          }}
        >
          <input type="hidden" name="expectedVersion" value={classification.version} />
          <TextAreaField name="reason" label="Motivo dell’annullamento" required rows={2} maxLength={EXPENSE_TEXT_LIMITS.reason} />
          <FormActions>
            <SubmitButton variant="secondary" pendingLabel="Annullamento…">
              Annulla la classificazione
            </SubmitButton>
          </FormActions>
        </ActionForm>
      )}
      {classification.history.length > 0 && (
        <>
          <h3 className="report-subtitle">Storia della classificazione</h3>
          <DataTable
            caption="Versioni della classificazione, dalla più recente"
            rows={classification.history}
            rowKey={(row) => row.id}
            columns={[
              { header: 'Versione', primary: true, cell: (row) => `${row.version}` },
              { header: 'Esito', cell: (row) => <span className="bank-text">{classificationVersionText(row)}</span> },
              { header: 'Quando', cell: (row) => formatDateTime(row.createdAt) },
            ]}
          />
        </>
      )}
    </>
  );
}

/** I due esiti, ciascuno con il suo modulo: spesa (categoria tra quelle lette, nota facoltativa) o non spesa (motivo). */
export function ClassifyForms({ action, categories, version }: { action: ServerFormAction; categories: readonly Option[]; version: number }) {
  return (
    <div className="expense-classify">
      <ActionForm action={action} spec="expenseClassification" label="È una spesa">
        <h3 className="report-subtitle">È una spesa</h3>
        <input type="hidden" name="outcome" value="expense" />
        <input type="hidden" name="expectedVersion" value={version} />
        {categories.length === 0 ? (
          <p className="ui-form-note">Nessuna categoria da scegliere: le categorie non sono ancora state lette da Fatture in Cloud (vedi la pagina Spese).</p>
        ) : (
          <>
            <SelectField name="categoryId" label="Categoria" required options={categories} placeholder="Scegli la categoria" />
            <TextAreaField name="note" label="Nota (facoltativa)" rows={2} maxLength={EXPENSE_TEXT_LIMITS.note} />
            <FormActions>
              <SubmitButton pendingLabel="Classificazione…">Classifica come spesa</SubmitButton>
            </FormActions>
          </>
        )}
      </ActionForm>
      <ActionForm action={action} spec="expenseClassification" label="Non è una spesa">
        <h3 className="report-subtitle">Non è una spesa</h3>
        <input type="hidden" name="outcome" value="not_expense" />
        <input type="hidden" name="expectedVersion" value={version} />
        <TextAreaField name="reason" label="Perché non è una spesa" hint="Per esempio: prelievo, rimborso, versamento del socio." required rows={2} maxLength={EXPENSE_TEXT_LIMITS.reason} />
        <FormActions>
          <SubmitButton variant="secondary" pendingLabel="Classificazione…">
            Non è una spesa
          </SubmitButton>
        </FormActions>
      </ActionForm>
    </div>
  );
}

// ——— Scheda di una spesa a mano ———

export function ManualExpenseDetails({ expense }: { expense: ManualExpenseResponse }) {
  const status = MANUAL_EXPENSE_STATUS[expense.status];
  return (
    <DataList
      items={[
        { label: 'Stato', value: <Pill tone={status.tone}>{status.label}</Pill> },
        { label: 'Giorno della spesa', value: formatDate(expense.spentOn, 'long') },
        { label: 'Importo', value: formatAmount(expense.amount, expense.currency) },
        { label: 'Controparte', value: <span className="bank-text">{expense.counterparty}</span> },
        { label: 'Categoria', value: <span className="bank-text">{expense.categoryName}</span> },
        { label: 'Descrizione', value: <span className="bank-text">{expense.description}</span> },
        { label: 'Numero della ricevuta', value: expense.receiptNumber ? <span className="bank-text">{expense.receiptNumber}</span> : null },
        { label: 'Data della ricevuta', value: expense.receiptDate ? formatDate(expense.receiptDate, 'long') : null },
        { label: 'Emittente della ricevuta', value: expense.receiptIssuer ? <span className="bank-text">{expense.receiptIssuer}</span> : null },
        {
          label: 'Pagamento',
          value: expense.bankTransaction ? (
            <>
              <Link href={`/banca/movimenti/${encodeURIComponent(expense.bankTransaction.id)}`}>
                uscita del {formatDate(expense.bankTransaction.bookingDate)}
              </Link>{' '}
              (<ExpenseAmount amount={expense.bankTransaction.amount} />) su{' '}
              <Link href={`/banca/conti/${encodeURIComponent(expense.bankTransaction.accountId)}`}>{expense.bankTransaction.accountName}</Link>
            </>
          ) : (
            'nessun movimento collegato'
          ),
        },
        { label: 'Registrata il', value: formatDateTime(expense.createdAt) },
        { label: 'Annullata il', value: expense.cancelledAt ? formatDateTime(expense.cancelledAt) : null },
        { label: 'Motivo dell’annullamento', value: expense.cancelReason ? <span className="bank-text">{expense.cancelReason}</span> : null },
      ]}
    />
  );
}

/** Annullamento di una spesa a mano: motivo e conferma; la correzione è una spesa nuova. */
export function ManualExpenseCancelForm({ action }: { action: ServerFormAction }) {
  return (
    <>
      <Notice tone="info">{MANUAL_CANCEL_NOTE}</Notice>
      <ActionForm
        action={action}
        spec="manualExpenseCancel"
        label="Annullamento della spesa"
        confirm={{
          title: 'Annullare la spesa?',
          message: 'La spesa esce dall’elenco delle spese e non si riattiva. Se c’è un movimento collegato, torna da classificare. Per correggerla, inseriscine una nuova.',
          confirmLabel: 'Annulla la spesa',
          danger: true,
        }}
      >
        <TextAreaField name="reason" label="Motivo dell’annullamento" required rows={2} maxLength={EXPENSE_TEXT_LIMITS.reason} />
        <FormActions>
          <SubmitButton variant="danger" pendingLabel="Annullamento…">
            Annulla la spesa
          </SubmitButton>
        </FormActions>
      </ActionForm>
    </>
  );
}
