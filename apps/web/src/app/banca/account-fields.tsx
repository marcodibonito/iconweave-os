// Campi del conto bancario, comuni a inserimento e modifica. L'IBAN si scrive come si vuole (spazi e minuscole li
// toglie l'API, che fa anche il controllo vero); dopo il primo estratto è bloccato e il campo non c'è più.
import type { BankAccountKind, BankAccountResponse } from '@iconweave/contracts';
import { FieldGroup, SelectField, TextField } from '../../components/form';
import { DataList } from '../../components/ui';
import { BANK_ACCOUNT_KIND_LABEL, BANK_IBAN_LOCK_NOTE, BANK_PAYPAL_ACCOUNT_NOTE } from '../../lib/bank-labels';

/** Campi del conto; il tipo è fisso: in inserimento viene dalla scelta della pagina, in modifica dal conto. */
export function AccountFields({ account, kind = account?.kind ?? 'bank' }: { account?: BankAccountResponse; kind?: BankAccountKind }) {
  const locked = account?.hasStatements ?? false;
  if (kind === 'paypal') {
    return (
      <FieldGroup legend={BANK_ACCOUNT_KIND_LABEL.paypal}>
        {!account && <input type="hidden" name="kind" value="paypal" />}
        <p className="ui-form-note ui-field-wide">{BANK_PAYPAL_ACCOUNT_NOTE}</p>
        <TextField name="name" label="Nome del conto" required wide defaultValue={account?.name} maxLength={120} hint="L’etichetta del conto PayPal (per esempio «PayPal aziendale»): unica tra i conti PayPal." />
        {locked && account ? (
          <div className="ui-field ui-field-wide">
            <DataList items={[{ label: 'Codice commerciante', value: account.providerAccountRef ?? 'Non indicato' }]} />
            <p className="ui-hint">Fisso dopo il primo caricamento, come l’IBAN di un conto bancario.</p>
          </div>
        ) : (
          <TextField
            name="providerAccountRef"
            label="Codice commerciante (facoltativo)"
            wide
            defaultValue={account?.providerAccountRef ?? undefined}
            maxLength={32}
            autoComplete="off"
            hint="L’identificativo del conto commerciante PayPal (lettere e cifre), mai l’email. Si lascia vuoto se non lo conosci."
          />
        )}
        <ActiveField account={account} />
      </FieldGroup>
    );
  }
  return (
    <FieldGroup legend={BANK_ACCOUNT_KIND_LABEL.bank}>
      {!account && <input type="hidden" name="kind" value="bank" />}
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
          defaultValue={account?.iban ?? undefined}
          maxLength={64}
          autoComplete="off"
          hint="Il conto dell'azienda come compare negli estratti; spazi e minuscole vanno bene. Si cambia solo finché non carichi un estratto."
        />
      )}
      <ActiveField account={account} />
    </FieldGroup>
  );
}

function ActiveField({ account }: { account?: BankAccountResponse | undefined }) {
  return (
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
  );
}
