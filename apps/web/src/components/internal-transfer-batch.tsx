'use client';

// Giroconti confermati in blocco (puntata 99), sul modello della riconciliazione. Una casella per ogni coppia non ambigua
// della pagina, nessuna spuntata all'apertura; le ambigue si decidono una per una. Conteggio e somma sono solo un aiuto,
// in centesimi esatti; ogni coppia la controlla l'API nella sua transazione e l'esito arriva riga per riga.
import { INTERNAL_TRANSFER_BATCH_MAX } from '@iconweave/contracts';
import { createContext, type ReactNode, useContext, useEffect, useState } from 'react';
import { batchSelectionSummary } from '../lib/expense-labels';
import { formatAmount } from '../lib/format';
import { BATCH_PAIR_FIELD } from '../lib/internal-transfer-forms';
import type { BatchPair } from '../lib/internal-transfer-labels';
import { ActionForm, FieldMessage, FormActions, type ServerFormAction, SubmitButton, useFormResult } from './form';

interface Selection {
  selected: ReadonlySet<string>;
  toggle(value: string, on: boolean): void;
}

const SelectionContext = createContext<Selection | null>(null);

/** «3 coppie per 120,00 €». */
export function pairsSummary(pairs: readonly BatchPair[]): string {
  const { count, totals } = batchSelectionSummary(pairs);
  const sum = totals.length === 0 ? formatAmount('0.00', 'EUR') : totals.map((total) => formatAmount(total.amount, total.currency)).join(' + ');
  return `${count === 1 ? '1 coppia' : `${count} coppie`} per ${sum}`;
}

/** Testo della conferma: quante coppie, la somma e che cosa succede. */
export function transferConfirmText(picked: readonly BatchPair[]) {
  return {
    title: picked.length === 1 ? 'Confermare il giroconto scelto?' : `Confermare ${picked.length} giroconti?`,
    message: `Confermi ${pairsSummary(picked)}. I movimenti diventano giroconti: non sono costi né incassi. Ogni coppia si conferma nella sua transazione: se una non va, le altre restano. Un giroconto si annulla dopo, uno per uno, con il motivo.`,
    confirmLabel: picked.length === 1 ? 'Conferma il giroconto' : 'Conferma i giroconti',
  };
}

export function TransferSelection({
  items,
  shown,
  confirmAction,
  children,
}: {
  /** Solo le coppie non ambigue della pagina. */
  items: readonly BatchPair[];
  /** Tutte le proposte della pagina, per dire quante non hanno la casella. */
  shown: number;
  confirmAction: ServerFormAction;
  children: ReactNode;
}) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [started, setStarted] = useState(items.length > 0);
  if (!started && items.length > 0) setStarted(true);
  // le coppie che dopo un aggiornamento non ci sono più escono dalla selezione
  const chosen = items.filter((item) => selected.has(item.value));
  const pick = items.slice(0, INTERNAL_TRANSFER_BATCH_MAX);
  const ambiguous = shown - items.length;

  function toggle(value: string, on: boolean) {
    setSelected((current) => {
      const next = new Set(current);
      if (on) next.add(value);
      else next.delete(value);
      return next;
    });
  }
  const clear = () => setSelected(new Set());

  if (!started && items.length === 0) return children;
  return (
    <SelectionContext.Provider value={{ selected, toggle }}>
      <section className="bank-batch" aria-label="Conferma dei giroconti scelti">
        {items.length > 0 && (
          <>
            <div className="ui-button-row">
              <button
                type="button"
                className="ui-button ui-button-secondary ui-button-sm"
                disabled={chosen.length === pick.length && pick.every((item) => selected.has(item.value))}
                onClick={() => setSelected(new Set(pick.map((item) => item.value)))}
              >
                Seleziona tutte quelle mostrate ({pick.length})
              </button>
              <button type="button" className="ui-button ui-button-ghost ui-button-sm" disabled={chosen.length === 0} onClick={clear}>
                Togli la selezione
              </button>
            </div>
            <p className="bank-batch-summary" aria-live="polite">
              {chosen.length === 0 ? 'Nessuna coppia scelta.' : `Scelte: ${pairsSummary(chosen)} (solo un aiuto: i controlli li fa l’API, coppia per coppia).`}
              {chosen.length > INTERNAL_TRANSFER_BATCH_MAX && ` Al più ${INTERNAL_TRANSFER_BATCH_MAX} alla volta.`}
              {items.length > pick.length && ` «Seleziona tutte» ne spunta ${INTERNAL_TRANSFER_BATCH_MAX}, il massimo di un blocco.`}
              {ambiguous > 0 && ` ${ambiguous === 1 ? 'Una proposta da scegliere non ha' : `${ambiguous} proposte da scegliere non hanno`} la casella: si decidono una per una.`}
            </p>
          </>
        )}
        <ActionForm
          action={confirmAction}
          spec="internalTransferBatch"
          label="Conferma dei giroconti scelti"
          confirm={(data) => {
            const values = new Set(data.getAll(BATCH_PAIR_FIELD).map(String));
            return transferConfirmText(items.filter((item) => values.has(item.value)));
          }}
        >
          <Chosen chosen={chosen} onSuccess={clear} />
          <FieldMessage name="pairs" />
          {items.length > 0 && (
            <FormActions>
              <SubmitButton pendingLabel="Conferma in corso…">{chosen.length === 0 ? 'Conferma le scelte' : `Conferma le scelte (${chosen.length})`}</SubmitButton>
            </FormActions>
          )}
        </ActionForm>
      </section>
      {children}
    </SelectionContext.Provider>
  );
}

/** Le coppie scelte come campi nascosti; dopo un esito riuscito la scelta riparte da zero. */
function Chosen({ chosen, onSuccess }: { chosen: readonly BatchPair[]; onSuccess: () => void }) {
  const result = useFormResult();
  useEffect(() => {
    if (result.status === 'success') onSuccess();
  }, [result]);
  return (
    <>
      {chosen.map((item) => (
        <input key={item.value} type="hidden" name={BATCH_PAIR_FIELD} value={item.value} />
      ))}
    </>
  );
}

/** Casella di una coppia; fuori dalla selezione (nessun contesto) non c'è. */
export function PairCheckbox({ value, label }: { value: string; label: string }) {
  const selection = useContext(SelectionContext);
  if (!selection) return null;
  return (
    <input
      type="checkbox"
      className="bank-batch-check"
      checked={selection.selected.has(value)}
      onChange={(event) => selection.toggle(value, event.currentTarget.checked)}
      aria-label={`Scegli il giroconto: ${label}`}
    />
  );
}
