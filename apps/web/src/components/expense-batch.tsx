'use client';

// Classificazione in blocco delle uscite da classificare (puntata 59). Una casella per ogni uscita della pagina,
// nessuna spuntata all'apertura. Due esiti, ciascuno con il suo modulo: «È una spesa» (una categoria tra quelle lette da
// Fatture in Cloud, nota facoltativa) o «Non è una spesa» (un motivo, obbligatorio). Conteggio e somma delle scelte sono
// solo un aiuto, in centesimi esatti; i controlli veri li fa l'API, movimento per movimento. La conferma ripete numero e
// somma; l'esito arriva riga per riga nel modulo.
import { EXPENSE_BATCH_MAX, EXPENSE_TEXT_LIMITS } from '@iconweave/contracts';
import { createContext, type ReactNode, useContext, useEffect, useState } from 'react';
import { BATCH_MOVEMENT_FIELD } from '../lib/expense-forms';
import { type BatchMovement, batchSelectionSummary, batchTotalsText } from '../lib/expense-labels';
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

/** Selezione delle uscite della pagina, con i due moduli in blocco sopra l'elenco. */
export function ExpenseSelection({
  items,
  categories,
  expenseAction,
  notExpenseAction,
  children,
}: {
  items: readonly BatchMovement[];
  categories: readonly Option[];
  expenseAction: ServerFormAction;
  notExpenseAction: ServerFormAction;
  children: ReactNode;
}) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  // le uscite che dopo un aggiornamento non ci sono più escono dalla selezione
  const chosen = items.filter((item) => selected.has(item.id));
  const summary = batchSelectionSummary(chosen);
  const over = chosen.length > EXPENSE_BATCH_MAX;

  function toggle(id: string, on: boolean) {
    setSelected((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }
  const clear = () => setSelected(new Set());

  return (
    <SelectionContext.Provider value={{ selected, toggle }}>
      <section className="bank-batch" aria-label="Classificazione delle uscite scelte">
        {items.length > 0 && (
          <>
            <div className="ui-button-row">
              <button type="button" className="ui-button ui-button-ghost ui-button-sm" disabled={chosen.length === 0} onClick={clear}>
                Togli la selezione
              </button>
            </div>
            <p className="bank-batch-summary" aria-live="polite">
              {chosen.length === 0
                ? 'Nessuna uscita scelta: spunta le caselle dell’elenco.'
                : `Scelte: ${countText(summary.count)} per ${batchTotalsText(summary.totals)} (solo un aiuto: i controlli li fa l’API, uscita per uscita).`}
              {over && ` Al più ${EXPENSE_BATCH_MAX} alla volta.`}
            </p>
          </>
        )}
        <div className="bank-batch-forms">
          <ActionForm
            action={expenseAction}
            spec="expenseBatch"
            label="Classifica le uscite scelte come spese"
            confirm={(data) => {
              const picked = chosenOf(data, items);
              return {
                title: picked.length === 1 ? 'Classificare l’uscita scelta come spesa?' : `Classificare ${countText(picked.length)} come spese?`,
                message: `Classifichi come spesa ${summaryText(picked)}, tutte con la stessa categoria. Ognuna nella sua transazione: se una non va, le altre restano. Si annulla dopo, una per una, dalla scheda del movimento.`,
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
                  <TextAreaField name="note" label="Nota (facoltativa, una per tutte)" rows={2} maxLength={EXPENSE_TEXT_LIMITS.note} />
                  <FormActions>
                    <SubmitButton pendingLabel="Classificazione…">{chosen.length === 0 ? 'È una spesa' : `È una spesa (${chosen.length})`}</SubmitButton>
                  </FormActions>
                </>
              ))}
          </ActionForm>
          <ActionForm
            action={notExpenseAction}
            spec="expenseBatch"
            label="Classifica le uscite scelte come non spese"
            confirm={(data) => {
              const picked = chosenOf(data, items);
              return {
                title: picked.length === 1 ? 'L’uscita scelta non è una spesa?' : `${countText(picked.length)} non sono spese?`,
                message: `Classifichi come non spesa ${summaryText(picked)}, tutte con lo stesso motivo. Non entrano nell’elenco delle spese; si annulla dopo, una per una, dalla scheda del movimento.`,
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
