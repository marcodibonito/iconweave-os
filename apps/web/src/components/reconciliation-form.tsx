'use client';

// Modulo della chiusura a mano di un'azione incerta: l'esito si sceglie per primo e i campi della prova cambiano con
// lui («avvenuto»: dove si è visto l'effetto e il suo riferimento; «non avvenuto»: dove si è controllato e come si
// evita un secondo effetto). Prima dell'invio una conferma dice che cosa succede e perché non si torna indietro.
// L'API ricontrolla tutto: se la chiusura nel frattempo non è più ammessa, risponde 409 e la scheda si ricarica.
import { MANUAL_EVIDENCE_MAX, type ManualOutcomeValue } from '@iconweave/contracts';
import { useState } from 'react';
import { ActionForm, type ConfirmText, FieldMessage, FormActions, type ServerFormAction, SubmitButton, TextAreaField, TextField } from './form';

const CONFIRM: Record<ManualOutcomeValue, ConfirmText> = {
  occurred: {
    title: 'Chiudi come avvenuto?',
    message:
      "L'azione risulterà completata con la tua prova e il riferimento che hai scritto. Non si potrà riaprire e il sistema non la rieseguirà. Se invece l'effetto non c'è, chi dipende da questa azione (per esempio la sincronizzazione del calendario) la considererà fatta.",
    confirmLabel: 'Chiudi come avvenuto',
    danger: true,
  },
  not_occurred: {
    title: 'Chiudi come non avvenuto?',
    message:
      "L'azione risulterà fallita con la tua prova. Non si potrà riaprire e la stessa azione non si riesegue; chi ne ha bisogno ne preparerà una nuova (per esempio la sincronizzazione del calendario). Se l'effetto invece c'era, potrebbe nascerne un secondo: per questo serve dire come si evita.",
    confirmLabel: 'Chiudi come non avvenuto',
    danger: true,
  },
};

export function ManualReconciliationForm({ action }: { action: ServerFormAction }) {
  const [outcome, setOutcome] = useState<ManualOutcomeValue | ''>('');
  return (
    <ActionForm
      action={action}
      spec="ledgerManualReconciliation"
      label="Chiudi a mano"
      className="gov-manual-form"
      {...(outcome === '' ? {} : { confirm: CONFIRM[outcome] })}
    >
      <fieldset className="ui-fieldset">
        <legend className="ui-legend">Esito che hai verificato</legend>
        <div className="ui-choice-row">
          <label className="ui-choice">
            <input type="radio" name="outcome" value="occurred" checked={outcome === 'occurred'} onChange={() => setOutcome('occurred')} />
            Avvenuto: l&apos;effetto c&apos;è
          </label>
          <label className="ui-choice">
            <input
              type="radio"
              name="outcome"
              value="not_occurred"
              checked={outcome === 'not_occurred'}
              onChange={() => setOutcome('not_occurred')}
            />
            Non avvenuto: l&apos;effetto non c&apos;è
          </label>
        </div>
        <FieldMessage name="outcome" />
      </fieldset>
      {outcome !== '' && (
        <div className="ui-form-grid">
          <TextAreaField
            name="checked"
            label="Che cosa hai controllato e dove"
            hint="Per esempio: il calendario dedicato delle scadenze, vista web, il giorno dell'evento. Resta come prova nel registro."
            required
            maxLength={MANUAL_EVIDENCE_MAX.checked}
          />
          {outcome === 'occurred' ? (
            <TextField
              name="remoteReference"
              label="Riferimento dell'effetto presso il servizio"
              hint="L'identificativo che il servizio dà all'effetto (per esempio l'id dell'evento o del messaggio). Diventa il riferimento remoto della riga."
              required
              wide
              maxLength={MANUAL_EVIDENCE_MAX.remoteReference}
            />
          ) : (
            <TextAreaField
              name="duplicatePrevention"
              label="Come si evita un secondo effetto"
              hint="Per esempio: la prossima sincronizzazione prepara una nuova azione e il calendario rifiuta un evento con lo stesso identificativo."
              required
              maxLength={MANUAL_EVIDENCE_MAX.duplicatePrevention}
            />
          )}
        </div>
      )}
      <FormActions>
        <SubmitButton pendingLabel="Attendi…" variant="danger">
          Chiudi a mano
        </SubmitButton>
      </FormActions>
    </ActionForm>
  );
}
