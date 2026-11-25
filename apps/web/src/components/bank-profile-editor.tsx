'use client';

// Profilo di lettura di un conto per i file CSV o Excel (puntata 56): file di prova per l'anteprima (mai salvato, non
// parte nemmeno con il salvataggio), campi del profilo con scelte chiuse, anteprima delle righe e dei movimenti letti,
// «Salva il profilo» con la conferma. Il profilo lo valida lo schema dei contratti; la lettura la fa l'API.
import {
  BANK_CSV_DELIMITERS,
  BANK_CSV_ENCODINGS,
  BANK_DATE_FORMATS,
  BANK_DECIMAL_SEPARATORS,
  BANK_THOUSANDS_SEPARATORS,
  bankColumnLetter,
  type BankFileFormat,
} from '@iconweave/contracts';
import { useId, useRef, useState, useTransition } from 'react';
import type { BankPreviewOutcome } from '../app/banca/actions';
import { BANK_FILE_FIELD, BANK_FORMAT_LABEL } from '../lib/bank-labels';
import {
  DATE_FORMAT_LABEL,
  DECIMAL_LABEL,
  DELIMITER_LABEL,
  ENCODING_LABEL,
  PROFILE_ACTIVITY_FIELDS,
  PROFILE_ACTIVITY_HINT,
  PROFILE_BASE_COLUMN_FIELDS,
  PROFILE_BASE_HINT,
  PROFILE_COLUMN_FIELDS,
  PROFILE_COLUMN_LABEL,
  PROFILE_STATUSES_FIELD,
  type ProfileColumnField,
  type ProfileFormValues,
  requiredColumns,
  THOUSANDS_LABEL,
} from '../lib/bank-profile-forms';
import { UNREACHABLE_MESSAGE } from '../lib/unreachable';
import { BankPreviewInterpretationView, BankRawRowsTable } from './bank-file-preview';
import { ActionForm, FieldGroup, FormActions, type ServerFormAction, SelectField, SubmitButton, TextAreaField, TextField } from './form';
import { Notice } from './ui';

/** Nomi dei campi del modulo in parole (errori del profilo nell'anteprima). */
const FIELD_LABEL: Readonly<Record<string, string>> = {
  headerRow: 'Riga delle intestazioni',
  skipTop: 'Righe da saltare sopra',
  skipBottom: 'Righe da saltare in fondo',
  dateFormat: 'Formato della data',
  decimalSeparator: 'Separatore dei decimali',
  thousandsSeparator: 'Separatore delle migliaia',
  delimiter: 'Separatore delle colonne',
  encoding: 'Codifica',
  sheetIndex: 'Numero del foglio',
  sheetName: 'Nome del foglio',
  ...Object.fromEntries(PROFILE_COLUMN_FIELDS.map((name) => [`col.${name}`, PROFILE_COLUMN_LABEL[name]])),
  [PROFILE_STATUSES_FIELD]: 'Stati completati',
};

const columnHint = (by: 'header' | 'letter'): string =>
  by === 'header' ? 'Il testo della riga delle intestazioni, come nel file (maiuscole e spazi non contano).' : 'La lettera della colonna (A, B, … BH).';

export function BankProfileEditor({
  format,
  values,
  version,
  save,
  preview,
}: {
  format: BankFileFormat;
  values: ProfileFormValues;
  /** Ultima versione salvata (0 se non c'è ancora). */
  version: number;
  save: ServerFormAction;
  preview: (form: FormData) => Promise<BankPreviewOutcome>;
}) {
  const [columnsBy, setColumnsBy] = useState(values.columnsBy);
  const [amountMode, setAmountMode] = useState(values.amountMode);
  const [sheetKind, setSheetKind] = useState(values.sheetKind);
  const [outcome, setOutcome] = useState<BankPreviewOutcome | null>(null);
  const [headerRow, setHeaderRow] = useState<number | null>(values.headerRow === '' ? null : Number(values.headerRow));
  const [pending, startTransition] = useTransition();
  const fileRef = useRef<HTMLInputElement>(null);
  const anchor = useRef<HTMLSpanElement>(null);
  const fileId = useId();
  const columns: ProfileColumnField[] = PROFILE_BASE_COLUMN_FIELDS.filter((name) =>
    amountMode === 'single' ? name !== 'debit' && name !== 'credit' : name !== 'amount',
  );
  const required = requiredColumns(amountMode);

  function runPreview() {
    const form = anchor.current?.closest('form');
    if (!form) return;
    const data = new FormData(form);
    const file = fileRef.current?.files?.[0];
    if (file) data.set(BANK_FILE_FIELD, file);
    const typedHeader = data.get('headerRow');
    setHeaderRow(typeof typedHeader === 'string' && /^\d+$/.test(typedHeader.trim()) ? Number(typedHeader) : null);
    startTransition(async () => {
      try {
        setOutcome(await preview(data));
      } catch (error) {
        if (error instanceof Error && 'digest' in error) throw error;
        setOutcome({ status: 'error', message: UNREACHABLE_MESSAGE, fieldErrors: {}, sheets: null });
      }
    });
  }

  const confirmText = {
    title: version === 0 ? 'Salvare il profilo?' : `Salvare la versione ${version + 1}?`,
    message:
      version === 0
        ? `I file ${BANK_FORMAT_LABEL[format]} di questo conto si leggeranno con questo profilo. Prima guarda l’anteprima con un file di prova.`
        : `I prossimi file ${BANK_FORMAT_LABEL[format]} si leggeranno con la versione ${version + 1}; i caricamenti di prima restano legati alla loro. La versione ${version} resta nella storia.`,
    confirmLabel: 'Salva il profilo',
  };

  return (
    <div className="bank-profile-editor">
      <div className="ui-field ui-field-wide">
        <label htmlFor={fileId} className="ui-label">
          File di prova ({BANK_FORMAT_LABEL[format]})
        </label>
        <input
          ref={fileRef}
          id={fileId}
          type="file"
          className="ui-input ui-input-file"
          accept={format === 'csv' ? '.csv,text/csv' : '.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}
          aria-describedby={`${fileId}-hint`}
        />
        <p id={`${fileId}-hint`} className="ui-hint">
          Serve solo all’anteprima: si legge e si butta, non si salva e non si carica. Al più 10 MB.
        </p>
      </div>
      <ActionForm action={save} label={`Profilo di lettura ${BANK_FORMAT_LABEL[format]}`} confirm={confirmText}>
        <span ref={anchor} hidden />
        <FieldGroup legend={format === 'csv' ? 'File' : 'Foglio'}>
          {format === 'csv' ? (
            <>
              <SelectField
                name="delimiter"
                label="Separatore delle colonne"
                required
                defaultValue={values.delimiter}
                options={BANK_CSV_DELIMITERS.map((value) => ({ value, label: DELIMITER_LABEL[value] }))}
              />
              <SelectField
                name="encoding"
                label="Codifica"
                required
                defaultValue={values.encoding}
                options={BANK_CSV_ENCODINGS.map((value) => ({ value, label: ENCODING_LABEL[value] }))}
                hint="Lettere accentate sbagliate nell’anteprima? Prova Windows-1252."
              />
            </>
          ) : (
            <>
              <SelectField
                name="sheetKind"
                label="Foglio"
                required
                defaultValue={values.sheetKind}
                options={[
                  { value: 'index', label: 'Per numero (1 = il primo)' },
                  { value: 'name', label: 'Per nome' },
                ]}
                onValueChange={(value) => setSheetKind(value === 'name' ? 'name' : 'index')}
              />
              {sheetKind === 'index' ? (
                <TextField name="sheetIndex" label="Numero del foglio" required inputMode="numeric" defaultValue={values.sheetIndex} />
              ) : (
                <TextField name="sheetName" label="Nome del foglio" required defaultValue={values.sheetName} maxLength={31} />
              )}
            </>
          )}
        </FieldGroup>
        <FieldGroup legend="Righe">
          <TextField
            name="headerRow"
            label="Riga delle intestazioni"
            inputMode="numeric"
            defaultValue={values.headerRow}
            hint="Il numero della riga con i titoli delle colonne (da 1). Vuoto se il file non ne ha: allora le colonne si indicano per lettera."
          />
          <TextField
            name="skipTop"
            label="Righe da saltare sopra"
            inputMode="numeric"
            defaultValue={values.skipTop}
            hint="Dopo la riga delle intestazioni (o dall’inizio, se non c’è): righe che non sono movimenti."
          />
          <TextField
            name="skipBottom"
            label="Righe da saltare in fondo"
            inputMode="numeric"
            defaultValue={values.skipBottom}
            hint="Per esempio la riga dei totali o del saldo. Le righe vuote in fondo non contano."
          />
        </FieldGroup>
        <FieldGroup legend="Date e numeri">
          <SelectField
            name="dateFormat"
            label="Formato della data"
            required
            defaultValue={values.dateFormat}
            options={BANK_DATE_FORMATS.map((value) => ({ value, label: DATE_FORMAT_LABEL[value] }))}
            hint={format === 'xlsx' ? 'Le date salvate come date di Excel si leggono comunque; questo formato vale per le date scritte come testo.' : undefined}
          />
          <SelectField
            name="decimalSeparator"
            label="Separatore dei decimali"
            required
            defaultValue={values.decimalSeparator}
            options={BANK_DECIMAL_SEPARATORS.map((value) => ({ value, label: DECIMAL_LABEL[value] }))}
          />
          <SelectField
            name="thousandsSeparator"
            label="Separatore delle migliaia"
            required
            defaultValue={values.thousandsSeparator}
            options={BANK_THOUSANDS_SEPARATORS.map((value) => ({ value, label: THOUSANDS_LABEL[value] }))}
          />
        </FieldGroup>
        <FieldGroup legend="Colonne">
          <SelectField
            name="columnsBy"
            label="Le colonne si indicano"
            required
            defaultValue={values.columnsBy}
            options={[
              { value: 'header', label: 'Per intestazione (consigliato: regge se la banca sposta le colonne)' },
              { value: 'letter', label: 'Per lettera (A, B, C…)' },
            ]}
            onValueChange={(value) => setColumnsBy(value === 'letter' ? 'letter' : 'header')}
          />
          <SelectField
            name="amountMode"
            label="Importo"
            required
            defaultValue={values.amountMode}
            options={[
              { value: 'single', label: 'Una colonna con il segno (meno = uscita)' },
              { value: 'debit_credit', label: 'Due colonne: dare (uscite) e avere (entrate)' },
            ]}
            onValueChange={(value) => setAmountMode(value === 'debit_credit' ? 'debit_credit' : 'single')}
          />
          {columns.map((name) => (
            <TextField
              key={`${name}-${columnsBy}`}
              name={`col.${name}`}
              label={required.includes(name) ? PROFILE_COLUMN_LABEL[name] : `${PROFILE_COLUMN_LABEL[name]} (facoltativa)`}
              required={required.includes(name)}
              defaultValue={values.columnsBy === columnsBy ? values.columns[name] : ''}
              hint={name === 'bookingDate' ? columnHint(columnsBy) : name === 'amount' || name === 'debit' || name === 'credit' ? undefined : PROFILE_BASE_HINT[name]}
              maxLength={columnsBy === 'letter' ? 2 : 120}
            />
          ))}
        </FieldGroup>
        <FieldGroup legend="Rapporto delle attività (PayPal, facoltative)">
          <p className="ui-form-note ui-field-wide">
            Solo per i file con una riga per transazione, come il rapporto «Attività» di PayPal: con una di queste colonne l’importo è il lordo, la
            commissione diventa un movimento a parte e il saldo progressivo si controlla riga per riga. Per un estratto bancario lasciale vuote.
          </p>
          {PROFILE_ACTIVITY_FIELDS.map((name) => (
            <TextField
              key={`${name}-${columnsBy}`}
              name={`col.${name}`}
              label={`${PROFILE_COLUMN_LABEL[name]} (facoltativa)`}
              defaultValue={values.columnsBy === columnsBy ? values.columns[name] : ''}
              hint={PROFILE_ACTIVITY_HINT[name]}
              maxLength={columnsBy === 'letter' ? 2 : 120}
            />
          ))}
          <TextAreaField
            name={PROFILE_STATUSES_FIELD}
            label="Stati completati"
            rows={3}
            maxLength={1300}
            defaultValue={values.completedStatuses}
            hint="Uno per riga, scritti come nel file (per esempio «Completata»). Servono solo con la colonna dello stato: le righe con un altro stato si saltano."
          />
        </FieldGroup>
        <FormActions>
          <button type="button" className="ui-button ui-button-secondary" onClick={runPreview} disabled={pending} aria-busy={pending || undefined}>
            {pending ? 'Lettura…' : 'Mostra l’anteprima'}
          </button>
          <SubmitButton>Salva il profilo</SubmitButton>
        </FormActions>
      </ActionForm>
      <div aria-live="polite" className="bank-profile-preview">
        {outcome && <PreviewOutcomeView outcome={outcome} headerRow={headerRow} />}
      </div>
    </div>
  );
}

/** Esito dell'anteprima: righe del file, movimenti letti o il motivo; errori del profilo con il nome del campo. */
export function PreviewOutcomeView({ outcome, headerRow }: { outcome: BankPreviewOutcome; headerRow: number | null }) {
  if (outcome.status === 'error') {
    const fields = Object.entries(outcome.fieldErrors);
    return (
      <>
        <Notice tone="error">{outcome.message}</Notice>
        {outcome.sheets && outcome.sheets.length > 0 && <p className="ui-form-note">Fogli del file: {outcome.sheets.map((sheet, index) => `${index + 1}. «${sheet}»`).join(', ')}.</p>}
        {fields.length > 0 && (
          <ul className="bank-profile-issues">
            {fields.map(([field, message]) => (
              <li key={field}>
                {FIELD_LABEL[field] ?? field}: {message}
              </li>
            ))}
          </ul>
        )}
      </>
    );
  }
  const { preview, profileErrors } = outcome;
  const issues = profileErrors ? Object.entries(profileErrors) : [];
  return (
    <>
      {preview.sheets && preview.sheets.length > 1 && (
        <p className="ui-form-note">Fogli del file: {preview.sheets.map((sheet, index) => `${index + 1}. «${sheet}»`).join(', ')}.</p>
      )}
      <BankRawRowsTable preview={preview} headerRow={headerRow} />
      {issues.length > 0 && (
        <>
          <Notice tone="info">Il profilo non è ancora completo: qui sopra le righe del file così come sono. Completa i campi e guarda di nuovo l’anteprima.</Notice>
          <ul className="bank-profile-issues">
            {issues.map(([field, message]) => (
              <li key={field}>
                {FIELD_LABEL[field] ?? field}: {message}
              </li>
            ))}
          </ul>
        </>
      )}
      {preview.interpretation && <BankPreviewInterpretationView interpretation={preview.interpretation} />}
      {preview.columnCount > 0 && !preview.interpretation && issues.length === 0 && (
        <p className="ui-form-note">Colonne del file: da A a {bankColumnLetter(Math.max(preview.columnCount - 1, 0))}.</p>
      )}
    </>
  );
}
