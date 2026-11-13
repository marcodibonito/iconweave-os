// Campi del cliente, comuni a inserimento, modifica e conversione del lead (con il prefisso "client.").
import type { ClientResponse } from '@iconweave/contracts';
import { FieldGroup, SelectField, TextField } from '../../components/form';
import { CLIENT_KIND, CLIENT_STATUS } from '../../lib/crm-labels';

export function ClientFields({
  client,
  prefix = '',
  mode,
  defaultName,
  defaults = {},
}: {
  client?: ClientResponse;
  prefix?: string;
  /** In modifica lo stato comprende "disattivato"; un cliente nuovo è potenziale o attivo. */
  mode: 'create' | 'update';
  defaultName?: string;
  defaults?: { email?: string | null; phone?: string | null; kind?: 'company' | 'person' };
}) {
  const name = (field: string) => `${prefix}${field}`;
  const statuses = mode === 'update' ? (['prospect', 'active', 'inactive'] as const) : (['prospect', 'active'] as const);
  return (
    <>
      <FieldGroup legend="Anagrafica">
        <TextField name={name('name')} label="Ragione sociale o nome" required wide defaultValue={client?.name ?? defaultName} maxLength={200} autoComplete="organization" />
        <SelectField
          name={name('kind')}
          label="Tipo"
          required
          defaultValue={client?.kind ?? defaults.kind ?? 'company'}
          options={(['company', 'person'] as const).map((kind) => ({ value: kind, label: CLIENT_KIND[kind] }))}
        />
        <SelectField
          name={name('status')}
          label="Stato"
          required
          defaultValue={client?.status ?? 'prospect'}
          hint={mode === 'update' ? 'Un cliente disattivato non riceve nuove trattative.' : undefined}
          options={statuses.map((status) => ({ value: status, label: CLIENT_STATUS[status].label }))}
        />
      </FieldGroup>
      <FieldGroup legend="Dati fiscali">
        <TextField name={name('vatNumber')} label="Partita IVA" defaultValue={client?.vatNumber} hint="11 cifre; per l'estero il prefisso del paese." maxLength={20} />
        <TextField name={name('taxCode')} label="Codice fiscale" defaultValue={client?.taxCode} maxLength={16} />
        <TextField name={name('sdiCode')} label="Codice destinatario SDI" defaultValue={client?.sdiCode} hint="7 caratteri." maxLength={7} />
        <TextField name={name('pec')} label="PEC" type="email" defaultValue={client?.pec} />
      </FieldGroup>
      <FieldGroup legend="Contatti e indirizzo">
        <TextField name={name('email')} label="Email" type="email" defaultValue={client?.email ?? defaults.email} autoComplete="email" />
        <TextField name={name('phone')} label="Telefono" type="tel" defaultValue={client?.phone ?? defaults.phone} autoComplete="tel" maxLength={40} />
        <TextField name={name('address')} label="Indirizzo" wide defaultValue={client?.address} autoComplete="street-address" maxLength={300} />
        <TextField name={name('city')} label="Città" defaultValue={client?.city} autoComplete="address-level2" maxLength={120} />
        <TextField name={name('province')} label="Provincia" defaultValue={client?.province} hint="Sigla, per esempio NA." maxLength={2} />
        <TextField name={name('postalCode')} label="CAP" defaultValue={client?.postalCode} inputMode="numeric" autoComplete="postal-code" maxLength={5} />
        <TextField name={name('country')} label="Paese" defaultValue={client?.country ?? 'IT'} hint="Codice di 2 lettere." maxLength={2} />
      </FieldGroup>
    </>
  );
}
