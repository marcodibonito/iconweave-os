'use client';

// Conferme e scarti in blocco della riconciliazione (puntata 57, Prompt 2). Una casella per ogni proposta sicura o
// probabile della pagina, nessuna spuntata all'apertura; le «da scegliere» non hanno la casella. «Seleziona le sicure»
// spunta le sole sicure della pagina. Conteggio e somma delle scelte sono solo un aiuto, in centesimi esatti; il controllo
// vero (verso, valuta, residui) lo fa l'API, proposta per proposta. «Conferma le scelte» e «Scarta le scelte» chiedono
// conferma; lo scarto vuole un solo motivo per tutte. L'esito arriva riga per riga nel modulo.
import { PAYMENT_MATCH_REASON_MAX } from '@iconweave/contracts';
import { createContext, type ReactNode, useContext, useEffect, useState } from 'react';
import { BATCH_CHOICE_FIELD, type BatchProposal, batchSelectable, selectionSummary } from '../lib/payment-match-forms';
import { selectionTotalsText } from '../lib/payment-match-labels';
import { ActionForm, FieldMessage, FormActions, type ServerFormAction, SubmitButton, TextAreaField, useFormResult } from './form';

interface Selection {
  selected: ReadonlySet<string>;
  toggle(key: string, on: boolean): void;
}

const SelectionContext = createContext<Selection | null>(null);

const countText = (value: number) => (value === 1 ? '1 proposta' : `${value} proposte`);

/** Le scelte del modulo (i campi nascosti) ritrovate tra le proposte della pagina. */
function chosenOf(data: FormData, items: readonly BatchProposal[]): BatchProposal[] {
  const values = new Set(data.getAll(BATCH_CHOICE_FIELD).map(String));
  return items.filter((item) => values.has(item.value));
}

function summaryText(chosen: readonly BatchProposal[]): string {
  const summary = selectionSummary(chosen);
  return `${countText(summary.count)} per ${selectionTotalsText(summary.totals)}; ${summary.invoices.length === 1 ? 'fattura' : 'fatture'} ${summary.invoices.join(', ')}`;
}

/**
 * Selezione delle proposte della pagina, con la barra delle operazioni in blocco sopra l'elenco. Resta montata anche
 * quando l'elenco si svuota, così l'esito dell'ultima operazione si legge ancora.
 */
export function ProposalSelection({
  items,
  confirmAction,
  discardAction,
  children,
}: {
  items: readonly BatchProposal[];
  confirmAction: ServerFormAction;
  discardAction: ServerFormAction;
  children: ReactNode;
}) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const selectable = items.filter((item) => batchSelectable(item.confidence));
  // le proposte che dopo un aggiornamento non ci sono più escono dalla selezione
  const chosen = selectable.filter((item) => selected.has(item.key));
  const sure = selectable.filter((item) => item.confidence === 'sure');
  const summary = selectionSummary(chosen);

  function toggle(key: string, on: boolean) {
    setSelected((current) => {
      const next = new Set(current);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  }
  const clear = () => setSelected(new Set());

  return (
    <SelectionContext.Provider value={{ selected, toggle }}>
      <section className="bank-batch" aria-label="Operazioni sulle proposte scelte">
        {selectable.length > 0 && (
          <>
            <div className="ui-button-row">
              <button type="button" className="ui-button ui-button-secondary ui-button-sm" disabled={sure.length === 0} onClick={() => setSelected(new Set(sure.map((item) => item.key)))}>
                Seleziona le sicure{sure.length > 0 ? ` (${sure.length})` : ''}
              </button>
              <button type="button" className="ui-button ui-button-ghost ui-button-sm" disabled={chosen.length === 0} onClick={clear}>
                Togli la selezione
              </button>
            </div>
            <p className="bank-batch-summary" aria-live="polite">
              {chosen.length === 0
                ? 'Nessuna proposta scelta. Le «da scegliere» non hanno la casella: si decidono una per una.'
                : `Scelte: ${countText(summary.count)} per ${selectionTotalsText(summary.totals)} (solo un aiuto: i controlli li fa l’API, proposta per proposta).`}
            </p>
          </>
        )}
        <div className="bank-batch-forms">
          <ActionForm
            action={confirmAction}
            spec="paymentMatchBatch"
            label="Conferma delle proposte scelte"
            confirm={(data) => {
              const picked = chosenOf(data, items);
              return {
                title: picked.length === 1 ? 'Confermare la proposta scelta?' : `Confermare ${countText(picked.length)}?`,
                message: `Confermi ${summaryText(picked)}. Ognuna si conferma nella sua transazione: se una non va, le altre restano. Fatture in Cloud non cambia; un abbinamento si annulla dopo, uno per uno, con il motivo.`,
                confirmLabel: picked.length === 1 ? 'Conferma la proposta' : 'Conferma le proposte',
              };
            }}
          >
            <Chosen chosen={chosen} onSuccess={clear} />
            <FieldMessage name="proposals" />
            {selectable.length > 0 && (
              <FormActions>
                <SubmitButton pendingLabel="Conferma in corso…">{chosen.length === 0 ? 'Conferma le scelte' : `Conferma le scelte (${chosen.length})`}</SubmitButton>
              </FormActions>
            )}
          </ActionForm>
          <ActionForm
            action={discardAction}
            spec="paymentMatchDiscardBatch"
            label="Scarto delle proposte scelte"
            confirm={(data) => {
              const picked = chosenOf(data, items);
              return {
                title: picked.length === 1 ? 'Scartare la proposta scelta?' : `Scartare ${countText(picked.length)}?`,
                message: `Scarti ${summaryText(picked)}, tutte con lo stesso motivo. Non tornano tra le proposte; un movimento si può ancora abbinare a mano dalla sua scheda.`,
                confirmLabel: picked.length === 1 ? 'Scarta la proposta' : 'Scarta le proposte',
              };
            }}
          >
            <Chosen chosen={chosen} onSuccess={clear} />
            {selectable.length > 0 && (
              <>
                <TextAreaField name="reason" label="Motivo dello scarto (uno per tutte)" required rows={2} maxLength={PAYMENT_MATCH_REASON_MAX} />
                <FormActions>
                  <SubmitButton variant="secondary" pendingLabel="Scarto in corso…">
                    {chosen.length === 0 ? 'Scarta le scelte' : `Scarta le scelte (${chosen.length})`}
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

/** Le proposte scelte come campi nascosti; dopo un esito riuscito la scelta riparte da zero. */
function Chosen({ chosen, onSuccess }: { chosen: readonly BatchProposal[]; onSuccess: () => void }) {
  const result = useFormResult();
  useEffect(() => {
    // solo quando arriva un esito nuovo (come la scelta dei solleciti)
    if (result.status === 'success') onSuccess();
  }, [result]);
  return (
    <>
      {chosen.map((item) => (
        <input key={item.key} type="hidden" name={BATCH_CHOICE_FIELD} value={item.value} />
      ))}
    </>
  );
}

/** Casella di una proposta sicura o probabile; fuori dalla selezione (nessun contesto) non c'è. */
export function ProposalCheckbox({ proposalKey, label }: { proposalKey: string; label: string }) {
  const selection = useContext(SelectionContext);
  if (!selection) return null;
  return (
    <input
      type="checkbox"
      className="bank-batch-check"
      checked={selection.selected.has(proposalKey)}
      onChange={(event) => selection.toggle(proposalKey, event.currentTarget.checked)}
      aria-label={`Scegli la proposta: ${label}`}
    />
  );
}
