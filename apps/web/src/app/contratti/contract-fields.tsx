// Campi del contratto, comuni a inserimento e modifica.
import { CONTRACT_KINDS, type ContractResponse } from '@iconweave/contracts';
import { CheckboxField, FieldGroup, SelectField, TextField } from '../../components/form';
import { CONTRACT_KIND } from '../../lib/accounting-labels';
import type { Choices } from '../../lib/lookups';

const amountInput = (value: string | null | undefined): string | null => (value ? value.replace('.', ',') : null);

export function ContractFields({
  contract,
  mode,
  clients,
  defaultClientId,
  proposals,
}: {
  contract?: ContractResponse;
  mode: 'create' | 'update';
  /** Clienti attivi (solo inserimento: il cliente non si cambia). */
  clients?: Choices;
  defaultClientId?: string;
  /** Offerte del cliente; `undefined` se il cliente non è ancora scelto. */
  proposals?: Choices;
}) {
  return (
    <>
      <FieldGroup legend="Contratto">
        {mode === 'create' && clients && (
          <SelectField
            name="clientId"
            label="Cliente"
            required
            wide
            placeholder="Scegli un cliente attivo"
            defaultValue={defaultClientId}
            options={clients.options}
            hint={
              clients.unreachable
                ? 'Elenco dei clienti non disponibile: servizio non raggiungibile.'
                : clients.truncated
                  ? 'Elenco limitato ai primi 100 clienti attivi.'
                  : clients.options.length === 0
                    ? 'Nessun cliente attivo: attiva prima un cliente dalla sua scheda.'
                    : 'Solo i clienti attivi.'
            }
          />
        )}
        <TextField name="code" label="Codice" required defaultValue={contract?.code} maxLength={50} hint="Per esempio 2026-014." />
        <SelectField
          name="kind"
          label="Tipo"
          required
          defaultValue={contract?.kind ?? 'recurring'}
          options={CONTRACT_KINDS.map((kind) => ({ value: kind, label: CONTRACT_KIND[kind] }))}
        />
        <TextField name="title" label="Titolo" required wide defaultValue={contract?.title} maxLength={200} />
        {mode === 'create' && (
          <SelectField
            name="status"
            label="Stato iniziale"
            required
            defaultValue="draft"
            options={[
              { value: 'draft', label: 'Bozza (non ancora firmato)' },
              { value: 'active', label: 'Attivo (già firmato)' },
            ]}
            hint="Un contratto attivo richiede la data di firma."
          />
        )}
      </FieldGroup>
      <FieldGroup legend="Date e rinnovo">
        <TextField name="signedOn" label="Firmato il" type="date" defaultValue={contract?.signedOn} />
        <TextField name="startsOn" label="Decorrenza" type="date" defaultValue={contract?.startsOn} />
        <TextField
          name="endsOn"
          label="Data di fine"
          type="date"
          defaultValue={contract?.endsOn}
          hint="Con la data di fine, un contratto attivo o sospeso ha la sua scadenza nello scadenzario."
        />
        <TextField
          name="renewalNoticeDays"
          label="Preavviso (giorni)"
          inputMode="numeric"
          defaultValue={contract?.renewalNoticeDays === null || contract?.renewalNoticeDays === undefined ? '' : String(contract.renewalNoticeDays)}
          hint="Vuoto: il preavviso predefinito dei contratti."
          maxLength={3}
        />
        <CheckboxField name="autoRenew" label="Rinnovo automatico" defaultChecked={contract?.autoRenew ?? false} />
      </FieldGroup>
      <FieldGroup legend="Importo e documento">
        <TextField name="totalAmount" label="Importo totale" inputMode="decimal" defaultValue={amountInput(contract?.totalAmount)} hint="IVA esclusa, per esempio 12.000,00." />
        <TextField name="currency" label="Valuta" defaultValue={contract?.currency ?? 'EUR'} hint="Codice di 3 lettere." maxLength={3} />
        <TextField name="documentRef" label="Documento" wide defaultValue={contract?.documentRef} hint="Percorso o indirizzo del contratto firmato (nessun caricamento di file)." maxLength={500} />
        {proposals ? (
          <SelectField
            name="proposalId"
            label="Offerta collegata"
            wide
            placeholder="Nessuna offerta"
            defaultValue={contract?.proposalId}
            options={proposals.options}
            hint={proposals.unreachable ? 'Offerte non disponibili: servizio non raggiungibile.' : 'Facoltativa: l\'offerta del cliente da cui nasce il contratto.'}
          />
        ) : (
          mode === 'create' && (
            <p className="ui-hint ui-field-wide">Per collegare un&apos;offerta, inserisci il contratto dalla scheda del cliente.</p>
          )
        )}
      </FieldGroup>
    </>
  );
}
