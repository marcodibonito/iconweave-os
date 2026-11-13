// Campi dell'abbonamento: venduto (contratto del cliente) o acquistato (fornitore, contratto facoltativo).
import { SUBSCRIPTION_PERIODS, type SubscriptionDirection, type SubscriptionResponse } from '@iconweave/contracts';
import { CheckboxField, FieldGroup, SelectField, TextField } from '../../components/form';
import { SUBSCRIPTION_PERIOD } from '../../lib/accounting-labels';
import type { Choices } from '../../lib/lookups';

const choicesHint = (choices: Choices, empty: string, normal: string): string =>
  choices.unreachable
    ? 'Elenco non disponibile: servizio non raggiungibile.'
    : choices.truncated
      ? 'Elenco limitato ai primi 100.'
      : choices.options.length === 0
        ? empty
        : normal;

export function SubscriptionFields({
  direction,
  subscription,
  contracts,
  suppliers,
  defaultContract,
  defaultSupplier,
}: {
  direction: SubscriptionDirection;
  subscription?: SubscriptionResponse;
  /** Contratti tra cui scegliere (per i venduti nel formato "cliente:contratto"). Assente: il contratto non si cambia. */
  contracts?: Choices;
  /** Fornitori (solo inserimento di un acquistato). */
  suppliers?: Choices;
  defaultContract?: string;
  defaultSupplier?: string;
}) {
  const sold = direction === 'sold';
  return (
    <>
      <input type="hidden" name="direction" value={direction} />
      <FieldGroup legend={sold ? 'Cliente e contratto' : 'Fornitore'}>
        {!sold && suppliers && (
          <SelectField
            name="supplierId"
            label="Fornitore"
            required
            wide
            placeholder="Scegli un fornitore attivo"
            defaultValue={defaultSupplier}
            options={suppliers.options}
            hint={choicesHint(suppliers, 'Nessun fornitore attivo: inseriscilo prima tra i fornitori.', 'Solo i fornitori attivi.')}
          />
        )}
        {contracts && (
          <SelectField
            name="contractId"
            label={sold ? 'Contratto del cliente' : 'Contratto collegato'}
            required={sold}
            wide
            placeholder={sold ? 'Scegli il contratto' : 'Nessun contratto'}
            defaultValue={defaultContract}
            options={contracts.options}
            hint={
              sold
                ? choicesHint(contracts, 'Nessun contratto in bozza, attivo o sospeso: registra prima il contratto.', 'Il cliente è quello del contratto.')
                : choicesHint(contracts, 'Nessun contratto aperto da collegare.', 'Facoltativo.')
            }
          />
        )}
      </FieldGroup>
      <FieldGroup legend="Servizio e canone">
        <TextField name="serviceName" label="Servizio" required wide defaultValue={subscription?.serviceName} maxLength={200} />
        <SelectField
          name="period"
          label="Periodicità"
          required
          defaultValue={subscription?.period ?? 'yearly'}
          options={SUBSCRIPTION_PERIODS.map((period) => ({ value: period, label: SUBSCRIPTION_PERIOD[period] }))}
        />
        <TextField
          name="amount"
          label="Canone per periodo"
          required
          inputMode="decimal"
          defaultValue={subscription?.amount.replace('.', ',')}
          hint="IVA esclusa, per esempio 1.200,00."
        />
        <TextField name="currency" label="Valuta" defaultValue={subscription?.currency ?? 'EUR'} hint="Codice di 3 lettere." maxLength={3} />
      </FieldGroup>
      <FieldGroup legend="Date e rinnovo">
        <TextField name="startsOn" label="Decorrenza" type="date" required defaultValue={subscription?.startsOn} />
        <TextField
          name="nextRenewalOn"
          label="Prossimo rinnovo"
          type="date"
          defaultValue={subscription?.nextRenewalOn}
          hint={subscription ? 'La scadenza del rinnovo si sposta con questa data.' : 'Vuoto: un periodo dopo la decorrenza.'}
        />
        <TextField
          name="renewalNoticeDays"
          label="Preavviso (giorni)"
          inputMode="numeric"
          defaultValue={subscription?.renewalNoticeDays === null || subscription?.renewalNoticeDays === undefined ? '' : String(subscription.renewalNoticeDays)}
          hint="Vuoto: il preavviso predefinito degli abbonamenti."
          maxLength={3}
        />
        <CheckboxField name="autoRenew" label="Rinnovo automatico" defaultChecked={subscription?.autoRenew ?? true} />
      </FieldGroup>
    </>
  );
}
