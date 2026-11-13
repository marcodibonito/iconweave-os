// Campi del lead, comuni a inserimento e modifica.
import { LEAD_SOURCES, type LeadResponse, OPEN_LEAD_STATUSES } from '@iconweave/contracts';
import { FieldGroup, SelectField, TextAreaField, TextField } from '../../components/form';
import { LEAD_SOURCE, LEAD_STATUS } from '../../lib/crm-labels';
import { toLocalDateTimeInput } from '../../lib/format';

export function LeadFields({ lead }: { lead?: LeadResponse }) {
  return (
    <>
      <FieldGroup legend="Chi è">
        <TextField name="contactName" label="Nome del contatto" defaultValue={lead?.contactName} autoComplete="name" maxLength={200} />
        <TextField name="companyName" label="Azienda" defaultValue={lead?.companyName} autoComplete="organization" maxLength={200} />
        <TextField name="email" label="Email" type="email" defaultValue={lead?.email} autoComplete="email" />
        <TextField name="phone" label="Telefono" type="tel" defaultValue={lead?.phone} autoComplete="tel" maxLength={40} />
        <p className="ui-hint ui-field-wide">Serve almeno uno tra nome, azienda, email e telefono.</p>
      </FieldGroup>
      <FieldGroup legend="Richiesta">
        <SelectField
          name="source"
          label="Origine"
          required
          defaultValue={lead?.source ?? 'manual'}
          options={LEAD_SOURCES.map((source) => ({ value: source, label: LEAD_SOURCE[source] }))}
        />
        <TextField name="sourceRef" label="Riferimento dell'origine" defaultValue={lead?.sourceRef} hint="Per esempio l'oggetto dell'email o chi l'ha segnalato." maxLength={200} />
        <TextField
          name="receivedAt"
          label="Ricevuto il"
          type="datetime-local"
          defaultValue={toLocalDateTimeInput(lead?.receivedAt ?? null)}
          hint={lead ? 'Ora italiana.' : 'Ora italiana. Se lo lasci vuoto vale il momento dell\'inserimento.'}
        />
        {!lead && (
          <SelectField
            name="status"
            label="Stato"
            required
            defaultValue="new"
            options={OPEN_LEAD_STATUSES.map((status) => ({ value: status, label: LEAD_STATUS[status].label }))}
          />
        )}
        <TextAreaField name="message" label="Messaggio o note" defaultValue={lead?.message} maxLength={5000} />
        <TextField
          name="legalBasis"
          label="Base giuridica del trattamento"
          required
          wide
          defaultValue={lead?.legalBasis}
          hint="Perché puoi conservare e usare questi dati, per esempio la richiesta di contatto dell'interessato."
          maxLength={300}
        />
      </FieldGroup>
    </>
  );
}
