'use client';

// Chiusura dell'esame di una nota di credito: storno (totale o parziale) di una o più righe, oppure «nessun effetto»
// con il motivo. Nessuno storno automatico: decide il proprietario. Lo storno è una riga collegata, mai una
// cancellazione; non si annulla.
import { useState } from 'react';
import { ActionForm, FormActions, type ServerFormAction, SubmitButton, TextAreaField } from '../../../../components/form';
import { centsDecimal } from '../../../../lib/commission-forms';
import { formatAmount } from '../../../../lib/format';
import { pickedSum, type PickRow, PickRows, usePick } from '../../pick-rows';

export function ReviewCloseForm({
  action,
  rows,
  currency,
  creditNote,
}: {
  action: ServerFormAction;
  rows: readonly PickRow[];
  currency: string;
  /** «Nota di credito 12 del 3 nov 2026». */
  creditNote: string;
}) {
  const [outcome, setOutcome] = useState<'reversed' | 'no_effect'>(rows.length > 0 ? 'reversed' : 'no_effect');
  const [pick, actions] = usePick();
  const sum = pickedSum(pick);
  const message =
    outcome === 'reversed'
      ? `Storni ${sum.count === 1 ? '1 riga' : `${sum.count} righe`} per ${formatAmount(centsDecimal(sum.cents), currency)} a fronte della ${creditNote}. Ogni storno diventa una riga collegata a quella stornata; se la riga era già pagata, l'agente dovrà restituire la somma. L'esame si chiude e non si riapre.`
      : `Chiudi l'esame della ${creditNote} senza effetto sulle provvigioni, con il motivo scritto. L'esame non si riapre.`;
  return (
    <ActionForm
      action={action}
      spec="commissionReviewClose"
      label="Chiusura dell'esame"
      confirm={{ title: outcome === 'reversed' ? 'Confermi lo storno?' : 'Chiudi senza effetto?', message, confirmLabel: 'Conferma' }}
    >
      <fieldset className="ui-fieldset">
        <legend className="ui-legend">Esito</legend>
        <div className="ui-choice-row">
          <label className="ui-choice">
            <input
              type="radio"
              name="outcome"
              value="reversed"
              checked={outcome === 'reversed'}
              onChange={() => setOutcome('reversed')}
              disabled={rows.length === 0}
            />
            <span>Storna una o più righe</span>
          </label>
          <label className="ui-choice">
            <input type="radio" name="outcome" value="no_effect" checked={outcome === 'no_effect'} onChange={() => setOutcome('no_effect')} />
            <span>Nessun effetto sulle provvigioni</span>
          </label>
        </div>
        {rows.length === 0 && (
          <p className="ui-hint">Nessuna riga stornabile: nessun maturato dello stesso cliente, precedente alla nota, con un residuo da stornare.</p>
        )}
      </fieldset>
      <div hidden={outcome !== 'reversed'}>
        <PickRows
          rows={rows}
          checkbox="reverse"
          listName="reversals"
          label="Righe da stornare"
          amountLabel="Importo da stornare"
          currency={currency}
          state={pick}
          actions={actions}
        />
        <p className="ui-form-note">
          Storno totale: lascia l&apos;importo proposto (tutto lo stornabile). Storno parziale: abbassalo.
        </p>
      </div>
      <div className="ui-form-grid">
        <TextAreaField
          name="note"
          label={outcome === 'no_effect' ? 'Motivo' : 'Nota (facoltativa)'}
          required={outcome === 'no_effect'}
          maxLength={1000}
          rows={3}
          hint={
            outcome === 'no_effect'
              ? 'Perché la nota di credito non tocca le provvigioni (per esempio: storna una fattura su cui non maturava nulla).'
              : 'Per esempio il motivo dello storno parziale.'
          }
        />
      </div>
      <FormActions>
        <SubmitButton pendingLabel="Chiusura…">{outcome === 'reversed' ? 'Storna e chiudi l’esame' : 'Chiudi senza effetto'}</SubmitButton>
      </FormActions>
    </ActionForm>
  );
}
