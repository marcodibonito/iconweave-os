'use client';

// Moduli del diario delle iniziative: nuova voce con i campi che cambiano secondo il tipo (nota, risultato, spesa) e il
// «Costo effettivo (€)» del consuntivo precompilato dal diario, con l'avviso d'aiuto se il valore scritto è diverso. Le
// regole vere le controllano lo schema dei contratti e l'API; l'avviso non blocca nulla.
import { useEffect, useRef, useState } from 'react';
import { CERTAINTY_OPTIONS } from '../lib/initiative-labels';
import { INITIATIVE_JOURNAL_LIMITS } from '@iconweave/contracts';
import { JOURNAL_ENTRY_CONFIRM, JOURNAL_KIND_HINT, JOURNAL_KIND_OPTIONS, reportCostFromJournal, reportCostHint } from '../lib/initiative-journal-labels';
import { ActionForm, FormActions, SelectField, type ServerFormAction, SubmitButton, TextAreaField, TextField, watchFormReset } from './form';

type WritableKind = keyof typeof JOURNAL_KIND_HINT;

const TEXT_LABEL: Readonly<Record<WritableKind, string>> = {
  note: 'Nota',
  finding: 'Che cosa si è scoperto',
  expense: 'Descrizione della spesa',
};

const isWritableKind = (value: string): value is WritableKind => Object.hasOwn(JOURNAL_KIND_HINT, value);

/** Campi della voce secondo il tipo scelto; dopo un invio riuscito il modulo torna alla nota. */
function JournalFields({ today }: { today: string }) {
  const [kind, setKind] = useState<WritableKind>('note');
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const select = ref.current?.querySelector<HTMLSelectElement>('select[name="kind"]');
    if (!select) return;
    return watchFormReset(select, (value) => setKind(isWritableKind(value) ? value : 'note'));
  }, []);

  return (
    <div ref={ref} className="ui-form-grid">
      <SelectField
        name="kind"
        label="Tipo di voce"
        required
        options={JOURNAL_KIND_OPTIONS}
        defaultValue="note"
        hint={JOURNAL_KIND_HINT[kind]}
        onValueChange={(value) => setKind(isWritableKind(value) ? value : 'note')}
      />
      <TextAreaField name="text" label={TEXT_LABEL[kind]} required rows={3} maxLength={INITIATIVE_JOURNAL_LIMITS.text} />
      {kind === 'finding' && (
        <>
          <TextField name="source" label="Fonte" required maxLength={INITIATIVE_JOURNAL_LIMITS.source} hint="Da dove viene: un documento, una prova, un colloquio." />
          <SelectField name="certainty" label="Certezza" required options={CERTAINTY_OPTIONS} defaultValue="" placeholder="Quanto è certo" />
        </>
      )}
      {kind === 'expense' && (
        <>
          <TextField name="amountEur" label="Importo (€)" required inputMode="decimal" hint="Maggiore di zero, per esempio 120,50." />
          <TextField name="spentOn" label="Giorno della spesa" required type="date" defaultValue={today} hint="Una spesa già sostenuta: mai nel futuro." />
        </>
      )}
    </div>
  );
}

export function JournalEntryForm({ action, today }: { action: ServerFormAction; today: string }) {
  return (
    <ActionForm action={action} spec="initiativeJournal" label="Nuova voce del diario" confirm={JOURNAL_ENTRY_CONFIRM}>
      <JournalFields today={today} />
      <FormActions>
        <SubmitButton pendingLabel="Attendi…">Aggiungi al diario</SubmitButton>
      </FormActions>
    </ActionForm>
  );
}

/** «Costo effettivo (€)» del consuntivo: dal totale del diario, modificabile; un valore diverso è detto, non bloccato. */
export function ReportCostField({ spentEur }: { spentEur: string }) {
  const [value, setValue] = useState(spentEur);
  const warning = reportCostHint(value, spentEur);
  return (
    <div className="ini-cost-field">
      <TextField
        name="report.actualCostEur"
        label="Costo effettivo (€)"
        required
        inputMode="decimal"
        value={value}
        onValueChange={setValue}
        hint={`${reportCostFromJournal(spentEur)} Anche 0.`}
      />
      {warning && (
        <p className="card-note ini-cost-warning" role="status">
          {warning}
        </p>
      )}
    </div>
  );
}
