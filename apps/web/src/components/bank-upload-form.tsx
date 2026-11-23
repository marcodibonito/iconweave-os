'use client';

// Modulo di caricamento di un estratto (puntate 55 e 56): scelta del formato; per CSV ed Excel il conto (il file non
// lo dice), i saldi facoltativi con la spiegazione e il rimando al profilo di lettura se il conto non ne ha uno. Il
// file lo legge l'API; qui solo i campi che cambiano con il formato.
import type { BankAccountResponse, BankStatementFormat } from '@iconweave/contracts';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { ServerFormAction } from './form';
import { ActionForm, FileField, FormActions, SelectField, SubmitButton, TextField, watchFormReset } from './form';
import {
  BANK_ACCOUNT_FIELD,
  BANK_CLOSING_FIELD,
  BANK_FILE_BALANCES_NOTE,
  accountLabel,
  BANK_FILE_FIELD,
  BANK_FORMAT_FIELD,
  BANK_FORMAT_LABEL,
  BANK_OPENING_FIELD,
  bankProfileHref,
} from '../lib/bank-labels';
import type { FormState } from '../lib/form-state';

/** Conto come serve al modulo: nome, IBAN coperto, profili di lettura. */
export type UploadAccount = Pick<BankAccountResponse, 'id' | 'name' | 'ibanMasked' | 'importProfiles'> & Partial<Pick<BankAccountResponse, 'kind'>>;

const ACCEPT: Readonly<Record<BankStatementFormat, string>> = {
  camt053: '.xml,application/xml,text/xml',
  csv: '.csv,text/csv',
  xlsx: '.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

const FILE_HINT: Readonly<Record<BankStatementFormat, string>> = {
  camt053: 'Al più 10 MB. Il conto si riconosce dall’IBAN scritto nel file: deve essere registrato e attivo. Un file con più conti si carica tutto o niente.',
  csv: 'Al più 10 MB. Le colonne si leggono con il profilo CSV del conto scelto. Un errore in una riga ferma tutto il file.',
  xlsx: 'Al più 10 MB, cartella di lavoro .xlsx senza macro (un vecchio .xls va salvato come .xlsx). Le formule non si calcolano: vale il valore salvato nel file.',
};

export function BankUploadForm({
  action,
  accounts,
  initialFormat = 'camt053',
  initialAccountId = null,
  initialState,
}: {
  action: ServerFormAction;
  accounts: readonly UploadAccount[];
  initialFormat?: BankStatementFormat;
  initialAccountId?: string | null;
  /** Stato iniziale (per la pagina di anteprima dello stile). */
  initialState?: FormState;
}) {
  const [format, setFormat] = useState<BankStatementFormat>(initialFormat);
  const [accountId, setAccountId] = useState<string>(initialAccountId ?? '');
  const account = accounts.find((item) => item.id === accountId) ?? null;
  const fileFormat = format === 'camt053' ? null : format;
  const profileMissing = fileFormat !== null && account !== null && account.importProfiles[fileFormat] === null;
  const anchor = useRef<HTMLSpanElement>(null);

  // dopo un caricamento riuscito il modulo si azzera: formato e conto tornano quelli iniziali, e con loro i campi
  useEffect(() => {
    const select = anchor.current?.closest('form')?.querySelector<HTMLSelectElement>(`select[name="${BANK_FORMAT_FIELD}"]`);
    if (!select) return;
    return watchFormReset(select, (value) => {
      setFormat(value === 'csv' || value === 'xlsx' ? value : 'camt053');
      setAccountId(initialAccountId ?? '');
    });
  }, [initialAccountId]);

  return (
    <ActionForm action={action} label="Carica un estratto conto" {...(initialState ? { initialState } : {})}>
      <span ref={anchor} hidden />
      <SelectField
        name={BANK_FORMAT_FIELD}
        label="Formato del file"
        required
        defaultValue={initialFormat}
        options={(Object.keys(BANK_FORMAT_LABEL) as BankStatementFormat[]).map((value) => ({ value, label: BANK_FORMAT_LABEL[value] }))}
        onValueChange={(value) => setFormat(value === 'csv' || value === 'xlsx' ? value : 'camt053')}
        hint="Se la banca esporta il CAMT.053, usalo: porta l’IBAN e i saldi. CSV ed Excel si leggono con il profilo del conto. Per un conto PayPal: il rapporto delle attività in CSV o Excel."
      />
      {fileFormat !== null && (
        <SelectField
          name={BANK_ACCOUNT_FIELD}
          label="Conto dell’estratto"
          required
          defaultValue={initialAccountId}
          placeholder="Scegli il conto"
          options={accounts.map((item) => ({ value: item.id, label: accountLabel(item) }))}
          onValueChange={setAccountId}
          hint="Un file CSV o Excel non dice il conto: sceglilo tu."
          extra={
            account !== null && (
              <p className="ui-form-note">
                {profileMissing ? (
                  <>
                    Il conto non ha ancora un profilo {BANK_FORMAT_LABEL[fileFormat]}:{' '}
                    <Link href={bankProfileHref(account.id, fileFormat)}>scrivilo prima</Link>, con un file di prova.
                  </>
                ) : (
                  <>
                    Profilo {BANK_FORMAT_LABEL[fileFormat]} alla versione {account.importProfiles[fileFormat]}:{' '}
                    <Link href={bankProfileHref(account.id, fileFormat)}>guardalo o cambialo</Link>.
                  </>
                )}
                {account.kind === 'paypal' && ' Conto PayPal: se il profilo legge il saldo progressivo, i saldi vengono dal file e quelli scritti qui devono coincidere.'}
              </p>
            )
          }
        />
      )}
      <FileField name={BANK_FILE_FIELD} label={`File dell’estratto (${BANK_FORMAT_LABEL[format]})`} required accept={ACCEPT[format]} hint={FILE_HINT[format]} />
      {fileFormat !== null && (
        <>
          <p className="ui-form-note bank-balances-note">{BANK_FILE_BALANCES_NOTE}</p>
          <TextField
            name={BANK_OPENING_FIELD}
            label="Saldo iniziale (facoltativo)"
            inputMode="decimal"
            placeholder="1234,56"
            hint="Il saldo prima del primo movimento del file, senza punti delle migliaia; il meno per un saldo a debito."
          />
          <TextField
            name={BANK_CLOSING_FIELD}
            label="Saldo finale (facoltativo)"
            inputMode="decimal"
            placeholder="1234,56"
            hint="Il saldo dopo l’ultimo movimento del file. Con tutti e due, il sistema controlla che tornino."
          />
        </>
      )}
      <FormActions>
        <SubmitButton pendingLabel="Caricamento…">Carica</SubmitButton>
      </FormActions>
    </ActionForm>
  );
}
