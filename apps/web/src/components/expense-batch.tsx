'use client';

// Classificazione in blocco delle uscite da classificare (puntata 59). Una casella per ogni uscita della pagina,
// nessuna spuntata all'apertura; «Seleziona tutte quelle mostrate» spunta le uscite della pagina (filtro e ricerca
// compresi) fino al tetto del blocco e, oltre, lo dice in parole; «Togli la selezione» le toglie. Nessuna regola sceglie
// le uscite né la categoria: si classifica solo col clic del proprietario. Due esiti, ciascuno con il suo modulo: «È una spesa» (una categoria tra quelle lette da
// Fatture in Cloud, nota facoltativa) o «Non è una spesa» (un motivo, obbligatorio). Conteggio e somma delle scelte sono
// solo un aiuto, in centesimi esatti; i controlli veri li fa l'API, movimento per movimento. La conferma ripete numero e
// somma; l'esito arriva riga per riga nel modulo.
// Nella pagina di un gruppo (`group`, puntata 99) il tetto è più alto, le uscite si scelgono anche per segnale, la
// conferma dice quali segnali hanno e un clic, mai da solo, compila la categoria dell'ultima volta o il motivo.
import { EXPENSE_BATCH_MAX, EXPENSE_GROUP_SELECTION_MAX, EXPENSE_TEXT_LIMITS } from '@iconweave/contracts';
import { createContext, type MouseEvent, type ReactNode, useContext, useEffect, useState } from 'react';
import { IN_INVOICE_REASON, signalConfirmLines } from '../lib/expense-group-labels';
import { BATCH_MOVEMENT_FIELD } from '../lib/expense-forms';
import { type BatchMovement, batchSelectionSummary, batchTotalsText, selectShownMovements, selectShownNotice } from '../lib/expense-labels';
import { ActionForm, FieldMessage, FormActions, type Option, type ServerFormAction, SelectField, SubmitButton, TextAreaField, useFormResult } from './form';

interface Selection {
  selected: ReadonlySet<string>;
  toggle(id: string, on: boolean): void;
}

const SelectionContext = createContext<Selection | null>(null);

const countText = (value: number) => (value === 1 ? '1 uscita' : `${value} uscite`);

function chosenOf(data: FormData, items: readonly BatchMovement[]): BatchMovement[] {
  const values = new Set(data.getAll(BATCH_MOVEMENT_FIELD).map(String));
  return items.filter((item) => values.has(item.id));
}

function summaryText(chosen: readonly BatchMovement[]): string {
  const summary = batchSelectionSummary(chosen);
  return `${countText(summary.count)} per ${batchTotalsText(summary.totals)}`;
}

/** Che cosa cambia nella pagina di un gruppo. */
export interface GroupSelection {
  /** Categoria dell'ultima volta, solo se si può ancora scegliere; altrimenti null. */
  lastCategory: Option | null;
}

/** Scrive un valore nel campo del modulo in cui sta il pulsante (i campi non sono controllati). */
export function fillField(form: { elements: { namedItem(name: string): unknown } } | null, name: string, value: string): boolean {
  const field = form?.elements.namedItem(name);
  if (typeof field !== 'object' || field === null || !('value' in field)) return false;
  field.value = value;
  if ('focus' in field && typeof field.focus === 'function') field.focus();
  return true;
}

const fill = (name: string, value: string) => (event: MouseEvent<HTMLButtonElement>) => {
  fillField(event.currentTarget.form, name, value);
};

/** Selezione delle uscite della pagina, con i due moduli in blocco sopra l'elenco. */
export function ExpenseSelection({
  items,
  categories,
  expenseAction,
  notExpenseAction,
  group,
  children,
}: {
  items: readonly BatchMovement[];
  categories: readonly Option[];
  expenseAction: ServerFormAction;
  notExpenseAction: ServerFormAction;
  group?: GroupSelection;
  children: ReactNode;
}) {
  const max = group ? EXPENSE_GROUP_SELECTION_MAX : EXPENSE_BATCH_MAX;
  const spec = group ? 'expenseGroupBatch' : 'expenseBatch';
  // nessuna uscita all'apertura: niente moduli; se l'elenco si svuota dopo, restano per mostrare l'esito
  const [started, setStarted] = useState(items.length > 0);
  if (!started && items.length > 0) setStarted(true);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  // avviso del tetto dopo «Seleziona tutte quelle mostrate»; ogni altra scelta lo toglie
  const [capNotice, setCapNotice] = useState<string | null>(null);
  // le uscite che dopo un aggiornamento non ci sono più escono dalla selezione
  const chosen = items.filter((item) => selected.has(item.id));
  const summary = batchSelectionSummary(chosen);
  const over = chosen.length > max;

  const pickOf = (rows: readonly BatchMovement[]) => {
    const pick = selectShownMovements(rows, max);
    // spento quando le uscite che spunterebbe sono già proprio quelle scelte
    return { ...pick, done: chosen.length === pick.ids.length && pick.ids.every((id) => selected.has(id)) };
  };
  const shownPick = pickOf(items);
  const cleanPick = pickOf(items.filter((item) => !item.signal));
  const invoicedPick = pickOf(items.filter((item) => item.signal === 'IN_RECEIVED_INVOICE'));

  function toggle(id: string, on: boolean) {
    setCapNotice(null);
    setSelected((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }
  const clear = () => {
    setCapNotice(null);
    setSelected(new Set());
  };
  function select(pick: ReturnType<typeof pickOf>) {
    setSelected(new Set(pick.ids));
    setCapNotice(selectShownNotice(pick, max));
  }
  const selectButton = (label: string, pick: ReturnType<typeof pickOf>) => (
    <button type="button" className="ui-button ui-button-secondary ui-button-sm" disabled={pick.done || pick.ids.length === 0} onClick={() => select(pick)}>
      {label} ({pick.ids.length})
    </button>
  );

  if (!started && items.length === 0) return children;

  return (
    <SelectionContext.Provider value={{ selected, toggle }}>
      <section className="bank-batch" aria-label="Classificazione delle uscite scelte">
        {items.length > 0 && (
          <>
            <div className="ui-button-row">
              {group && selectButton('Seleziona quelle senza segnali', cleanPick)}
              {group && invoicedPick.ids.length > 0 && selectButton('Seleziona quelle già in una fattura', invoicedPick)}
              {selectButton(group ? 'Seleziona tutte' : 'Seleziona tutte quelle mostrate', shownPick)}
              <button type="button" className="ui-button ui-button-ghost ui-button-sm" disabled={chosen.length === 0} onClick={clear}>
                Togli la selezione
              </button>
            </div>
            <p className="bank-batch-summary" aria-live="polite">
              {chosen.length === 0
                ? group
                  ? 'Nessuna uscita scelta: spunta le caselle dell’elenco, oppure usa i pulsanti qui sopra.'
                  : 'Nessuna uscita scelta: spunta le caselle dell’elenco, oppure «Seleziona tutte quelle mostrate».'
                : `Scelte: ${countText(summary.count)} per ${batchTotalsText(summary.totals)} (solo un aiuto: i controlli li fa l’API, uscita per uscita).`}
              {over && ` Al più ${max} alla volta.`}
            </p>
            {capNotice && (
              <p className="bank-batch-summary" role="status">
                {capNotice}
              </p>
            )}
          </>
        )}
        <div className="bank-batch-forms">
          <ActionForm
            action={expenseAction}
            spec={spec}
            label="Classifica le uscite scelte come spese"
            confirm={(data) => {
              const picked = chosenOf(data, items);
              return {
                title: picked.length === 1 ? 'Classificare l’uscita scelta come spesa?' : `Classificare ${countText(picked.length)} come spese?`,
                message: `Classifichi come spesa ${summaryText(picked)}, tutte con la stessa categoria. Ognuna nella sua transazione: se una non va, le altre restano. Si annulla dopo, una per una, dalla scheda del movimento.`,
                details: group ? signalConfirmLines(picked, 'expense') : [],
                confirmLabel: picked.length === 1 ? 'Classifica come spesa' : 'Classifica come spese',
              };
            }}
          >
            <h3 className="report-subtitle">È una spesa</h3>
            <Chosen chosen={chosen} onSuccess={clear} />
            <input type="hidden" name="outcome" value="expense" />
            <FieldMessage name="transactionIds" />
            {items.length > 0 &&
              (categories.length === 0 ? (
                <p className="ui-form-note">Nessuna categoria da scegliere: le categorie non sono ancora state lette da Fatture in Cloud.</p>
              ) : (
                <>
                  <SelectField name="categoryId" label="Categoria (una per tutte)" required options={categories} placeholder="Scegli la categoria" />
                  {group?.lastCategory && (
                    <div className="ui-button-row">
                      <button type="button" className="ui-button ui-button-ghost ui-button-sm" onClick={fill('categoryId', group.lastCategory.value)}>
                        Usa la categoria dell’ultima volta: {group.lastCategory.label}
                      </button>
                    </div>
                  )}
                  <TextAreaField name="note" label="Nota (facoltativa, una per tutte)" rows={2} maxLength={EXPENSE_TEXT_LIMITS.note} />
                  <FormActions>
                    <SubmitButton pendingLabel="Classificazione…">{chosen.length === 0 ? 'È una spesa' : `È una spesa (${chosen.length})`}</SubmitButton>
                  </FormActions>
                </>
              ))}
          </ActionForm>
          <ActionForm
            action={notExpenseAction}
            spec={spec}
            label="Classifica le uscite scelte come non spese"
            confirm={(data) => {
              const picked = chosenOf(data, items);
              return {
                title: picked.length === 1 ? 'L’uscita scelta non è una spesa?' : `${countText(picked.length)} non sono spese?`,
                message: `Classifichi come non spesa ${summaryText(picked)}, tutte con lo stesso motivo. Non entrano nell’elenco delle spese; si annulla dopo, una per una, dalla scheda del movimento.`,
                details: group ? signalConfirmLines(picked, 'not_expense') : [],
                confirmLabel: 'Non sono spese',
              };
            }}
          >
            <h3 className="report-subtitle">Non è una spesa</h3>
            <Chosen chosen={chosen} onSuccess={clear} />
            <input type="hidden" name="outcome" value="not_expense" />
            <FieldMessage name="transactionIds" />
            {items.length > 0 && (
              <>
                <TextAreaField name="reason" label="Perché non sono spese (uno per tutte)" required rows={2} maxLength={EXPENSE_TEXT_LIMITS.reason} />
                {group && invoicedPick.ids.length > 0 && (
                  <div className="ui-button-row">
                    <button type="button" className="ui-button ui-button-ghost ui-button-sm" onClick={fill('reason', IN_INVOICE_REASON)}>
                      Scrivi «{IN_INVOICE_REASON}»
                    </button>
                  </div>
                )}
                <FormActions>
                  <SubmitButton variant="secondary" pendingLabel="Classificazione…">
                    {chosen.length === 0 ? 'Non è una spesa' : `Non è una spesa (${chosen.length})`}
                  </SubmitButton>
                </FormActions>
              </>
            )}
          </ActionForm>
        </div>
      </section>
      {children}
    </SelectionContext.Provider>
  );
}

/** Le uscite scelte come campi nascosti; dopo un esito riuscito la scelta riparte da zero. */
function Chosen({ chosen, onSuccess }: { chosen: readonly BatchMovement[]; onSuccess: () => void }) {
  const result = useFormResult();
  useEffect(() => {
    if (result.status === 'success') onSuccess();
  }, [result]);
  return (
    <>
      {chosen.map((item) => (
        <input key={item.id} type="hidden" name={BATCH_MOVEMENT_FIELD} value={item.id} />
      ))}
    </>
  );
}

/** Casella di un'uscita; fuori dalla selezione (nessun contesto) non c'è. */
export function MovementCheckbox({ movementId, label }: { movementId: string; label: string }) {
  const selection = useContext(SelectionContext);
  if (!selection) return null;
  return (
    <input
      type="checkbox"
      className="bank-batch-check"
      checked={selection.selected.has(movementId)}
      onChange={(event) => selection.toggle(movementId, event.currentTarget.checked)}
      aria-label={`Scegli: ${label}`}
    />
  );
}
