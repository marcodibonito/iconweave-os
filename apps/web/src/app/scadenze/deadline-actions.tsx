// Azioni su una scadenza: chiusura con evidenza (tutte le aperte), modifica e annullamento (solo manuali aperte).
// Le azioni che non si annullano passano dalla finestra di dialogo, che spiega cosa succede.
import type { DeadlineResponse } from '@iconweave/contracts';
import { ActionForm, DialogButton, DialogCancel, FormActions, SubmitButton, TextAreaField, TextField } from '../../components/form';
import { isManualDeadline } from '../../lib/accounting-labels';
import { formatDate } from '../../lib/format';
import { cancelDeadline, closeDeadline, updateDeadline } from './actions';

/** Campi di una scadenza manuale (inserimento e modifica). */
export function DeadlineFields({ deadline }: { deadline?: DeadlineResponse }) {
  return (
    <div className="ui-form-grid">
      <TextField name="title" label="Titolo" required wide defaultValue={deadline?.title} maxLength={200} />
      <TextField name="dueOn" label="Scade il" type="date" required defaultValue={deadline?.dueOn} />
      <TextField
        name="noticeDays"
        label="Giorni di preavviso"
        inputMode="numeric"
        defaultValue={deadline ? String(deadline.noticeDays) : ''}
        hint={deadline ? 'Da quanti giorni prima risulta "in scadenza".' : 'Vuoto: il preavviso predefinito delle scadenze manuali.'}
        maxLength={3}
      />
    </div>
  );
}

const isOpen = (deadline: DeadlineResponse): boolean => deadline.status === 'open';

export function DeadlineActions({ deadline }: { deadline: DeadlineResponse }) {
  if (!isOpen(deadline)) return null;
  const manual = isManualDeadline(deadline);
  return (
    <>
      <DialogButton
        label="Chiudi"
        variant="primary"
        title="Chiudi la scadenza"
        description={`${deadline.title} · ${formatDate(deadline.dueOn, 'long')}. La chiusura non si annulla: indica l'evidenza (per esempio l'incasso riconciliato, il rinnovo firmato, la quietanza).`}
      >
        <ActionForm action={closeDeadline.bind(null, deadline.id)} spec="deadlineClose" label={`Chiudi ${deadline.title}`}>
          <TextAreaField name="evidence" label="Evidenza" required rows={3} maxLength={1000} />
          <FormActions>
            <SubmitButton pendingLabel="Attendi…">Chiudi la scadenza</SubmitButton>
            <DialogCancel />
          </FormActions>
        </ActionForm>
      </DialogButton>
      {manual && (
        <>
          <DialogButton label="Modifica" title="Modifica la scadenza" description="Scadenza inserita a mano.">
            <ActionForm action={updateDeadline.bind(null, deadline.id)} spec="deadlineUpdate" label={`Modifica ${deadline.title}`}>
              <DeadlineFields deadline={deadline} />
              <FormActions>
                <SubmitButton>Salva</SubmitButton>
                <DialogCancel />
              </FormActions>
            </ActionForm>
          </DialogButton>
          <DialogButton
            label="Annulla"
            variant="ghost"
            title="Annulla la scadenza"
            description={`${deadline.title}: la scadenza esce dalle aperte e non si riapre. Usalo se non serve più; se è stata rispettata, chiudila con l'evidenza.`}
          >
            <ActionForm action={cancelDeadline.bind(null, deadline.id)} label={`Annulla ${deadline.title}`}>
              <FormActions>
                <SubmitButton pendingLabel="Attendi…">Annulla la scadenza</SubmitButton>
                <DialogCancel>Indietro</DialogCancel>
              </FormActions>
            </ActionForm>
          </DialogButton>
        </>
      )}
    </>
  );
}
