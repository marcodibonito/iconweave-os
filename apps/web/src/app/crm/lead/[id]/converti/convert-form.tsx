'use client';

// Modulo di conversione del lead: cliente nuovo o esistente, trattativa facoltativa.
// Le parti nascoste restano nel modulo ma non si inviano: le legge solo la scelta fatta (vedi leadConvertSpec).
import { type ReactNode, useState } from 'react';
import { ActionForm, CheckboxField, FormActions, type Option, SelectField, type ServerFormAction, SubmitButton } from '../../../../../components/form';

export function ConvertForm({
  action,
  leadTitle,
  clients,
  clientsNote,
  newClientFields,
  opportunityFields,
  cancelHref,
}: {
  action: ServerFormAction;
  leadTitle: string;
  clients: readonly Option[];
  clientsNote?: string;
  newClientFields: ReactNode;
  opportunityFields: ReactNode;
  cancelHref: string;
}) {
  const [mode, setMode] = useState<'new' | 'existing'>('new');
  const [withOpportunity, setWithOpportunity] = useState(true);
  return (
    <ActionForm
      action={action}
      spec="leadConvert"
      label="Conversione del lead"
      confirm={{
        title: 'Confermi la conversione?',
        message: `${leadTitle} diventa ${mode === 'new' ? 'un cliente nuovo' : 'un cliente esistente'}${withOpportunity ? ' con una trattativa aperta' : ''}. Un lead convertito non si modifica più: l'operazione non si annulla.`,
        confirmLabel: 'Converti',
      }}
    >
      <fieldset className="ui-fieldset">
        <legend className="ui-legend">Cliente</legend>
        <div className="ui-choice-row">
          <label className="ui-choice">
            <input type="radio" name="mode" value="new" checked={mode === 'new'} onChange={() => setMode('new')} />
            <span>Cliente nuovo</span>
          </label>
          <label className="ui-choice">
            <input type="radio" name="mode" value="existing" checked={mode === 'existing'} onChange={() => setMode('existing')} />
            <span>Cliente già in archivio</span>
          </label>
        </div>
      </fieldset>
      <div hidden={mode !== 'new'}>
        <p className="ui-form-note">Il nome del contatto del lead diventa il referente principale del cliente nuovo.</p>
        {newClientFields}
      </div>
      <div hidden={mode !== 'existing'} className="ui-form-grid">
        <SelectField name="clientId" label="Cliente" required wide placeholder="Scegli il cliente" options={clients} hint={clientsNote} />
      </div>
      <fieldset className="ui-fieldset">
        <legend className="ui-legend">Trattativa</legend>
        <div className="ui-form-grid">
          <CheckboxField name="withOpportunity" label="Apri una trattativa per questo cliente" defaultChecked onChange={setWithOpportunity} />
        </div>
        <div hidden={!withOpportunity} className="ui-form-grid">
          {opportunityFields}
        </div>
      </fieldset>
      <FormActions>
        <SubmitButton pendingLabel="Conversione…">Converti il lead</SubmitButton>
        <a className="ui-button ui-button-secondary" href={cancelHref}>
          Annulla
        </a>
      </FormActions>
    </ActionForm>
  );
}
