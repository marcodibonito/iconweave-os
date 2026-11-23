// Campi del conto bancario, comuni a inserimento e modifica. L'IBAN si scrive come si vuole (spazi e minuscole li
// toglie l'API, che fa anche il controllo vero); dopo il primo estratto è bloccato e il campo non c'è più.
import type { BankAccountResponse } from '@iconweave/contracts';
import { FieldGroup, SelectField, TextField } from '../../components/form';
import { DataList } from '../../components/ui';
import { BANK_IBAN_LOCK_NOTE } from '../../lib/bank-labels';

export function AccountFields({ account }: { account?: BankAccountResponse }) {
  const locked = account?.hasStatements ?? false;
  return (
    <FieldGroup legend="Conto">
      <TextField name="name" label="Nome del conto" required wide defaultValue={account?.name} maxLength={120} hint="Come lo chiami tu (per esempio «Conto principale»)." />
      {locked && account ? (
        <div className="ui-field ui-field-wide">
          <DataList items={[{ label: 'IBAN', value: <span className="bank-iban">{account.ibanMasked}</span> }]} />
          <p className="ui-hint">{BANK_IBAN_LOCK_NOTE}</p>
        </div>
      ) : (
        <TextField
          name="iban"
          label="IBAN"
          required
          wide
          defaultValue={account?.iban}
          maxLength={64}
          autoComplete="off"
          hint="Il conto dell'azienda come compare negli estratti; spazi e minuscole vanno bene. Si cambia solo finché non carichi un estratto."
        />
      )}
      <SelectField
        name="active"
        label="Stato"
        required
        defaultValue={account ? String(account.active) : 'true'}
        hint="Un conto disattivato resta con i suoi movimenti ma non accetta estratti nuovi."
        options={[
          { value: 'true', label: 'Attivo' },
          { value: 'false', label: 'Disattivato' },
        ]}
      />
    </FieldGroup>
  );
}
