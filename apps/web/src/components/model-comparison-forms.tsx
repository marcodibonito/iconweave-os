'use client';

// Moduli del confronto tra modelli: partenza con la conferma che ripete voci, casi, chiamate, costo massimo e tetto;
// voto per criterio; scoperta dei nomi; annullamento. I valori si ricontrollano nella Server Action e nell'API.
import type { BenchmarkCriterion } from '@iconweave/contracts';
import { ActionForm, CheckboxField, FormActions, SelectField, type ServerFormAction, SubmitButton, TextAreaField, TextField } from './form';
import { capBelowMax, normalizeCapInput, revealConfirmText, startConfirmText } from '../lib/model-comparison-labels';
import { eurText } from '../lib/model-budget-labels';

export function StartComparisonForm({
  action,
  entryIds,
  entryLabels,
  caseKeys,
  caseLabels,
  calls,
  maxCostEur,
  proposedCapEur,
}: {
  action: ServerFormAction;
  entryIds: readonly string[];
  entryLabels: readonly string[];
  caseKeys: readonly string[];
  caseLabels: readonly string[];
  calls: number;
  maxCostEur: string;
  proposedCapEur: string;
}) {
  return (
    <ActionForm
      action={action}
      label="Avvia il confronto"
      confirm={(data) => {
        const cap = normalizeCapInput(String(data.get('capEur') ?? ''));
        return {
          title: 'Avviare il confronto?',
          message: startConfirmText({
            entries: entryLabels,
            cases: caseLabels,
            calls,
            maxCostEur,
            capEur: cap,
            capBelowMax: capBelowMax(cap, maxCostEur),
          }),
          confirmLabel: 'Avvia il confronto',
        };
      }}
    >
      {entryIds.map((id) => (
        <input key={id} type="hidden" name="entryIds" value={id} />
      ))}
      {caseKeys.map((key) => (
        <input key={key} type="hidden" name="caseKeys" value={key} />
      ))}
      <input type="hidden" name="expectedMaxCostEur" value={maxCostEur} />
      <TextField
        name="capEur"
        label="Tetto del confronto (euro)"
        required
        inputMode="decimal"
        hint={`Le chiamate che non ci stanno restano «saltate». ${eurText(proposedCapEur)} è il valore proposto, non approvato: scrivi tu il tetto. Costo massimo di questo confronto: ${eurText(maxCostEur)}.`}
      />
      <CheckboxField
        name="acceptCapBelowMax"
        label="Parti anche se il tetto è sotto il costo massimo"
        hint="Serve solo con un tetto più basso del costo massimo: alcune chiamate potrebbero non partire."
      />
      <FormActions>
        <SubmitButton pendingLabel="Avvio…">Avvia il confronto</SubmitButton>
      </FormActions>
    </ActionForm>
  );
}

const SCORE_OPTIONS = [1, 2, 3, 4, 5].map((value) => ({ value: String(value), label: `${value}${value === 1 ? ' (pessimo)' : value === 5 ? ' (ottimo)' : ''}` }));

export function VoteForm({
  action,
  criteria,
  scores,
  note,
  version,
  label,
}: {
  action: ServerFormAction;
  criteria: readonly BenchmarkCriterion[];
  scores: Readonly<Record<string, number>> | null;
  note: string | null;
  version: number;
  label: string;
}) {
  return (
    <ActionForm action={action} label={label} className="comparison-vote">
      <input type="hidden" name="expectedVersion" value={String(version)} />
      {criteria.map((criterion) => (
        <SelectField
          key={criterion.key}
          name={`scores.${criterion.key}`}
          label={criterion.label}
          hint={criterion.description}
          required
          placeholder="Scegli un voto"
          options={SCORE_OPTIONS}
          defaultValue={scores?.[criterion.key] !== undefined ? String(scores[criterion.key]) : ''}
        />
      ))}
      <TextAreaField name="note" label="Nota (facoltativa)" defaultValue={note ?? ''} />
      <FormActions>
        <SubmitButton size="sm" pendingLabel="Salvataggio…">
          {version === 0 ? 'Salva il voto' : 'Cambia il voto'}
        </SubmitButton>
      </FormActions>
    </ActionForm>
  );
}

export function RevealForm({ action, early, missingVotes }: { action: ServerFormAction; early: boolean; missingVotes: number }) {
  return (
    <ActionForm
      action={action}
      label="Scopri i nomi"
      confirm={{ title: early ? 'Scoprire i nomi prima dei voti?' : 'Scoprire i nomi?', message: revealConfirmText(early, missingVotes), confirmLabel: 'Scopri i nomi', danger: early }}
    >
      <input type="hidden" name="confirmEarly" value={early ? 'true' : 'false'} />
      <FormActions>
        <SubmitButton variant={early ? 'secondary' : 'primary'} pendingLabel="Scoperta…">
          Scopri i nomi
        </SubmitButton>
      </FormActions>
    </ActionForm>
  );
}

export function CancelComparisonForm({ action, pending }: { action: ServerFormAction; pending: number }) {
  return (
    <ActionForm
      action={action}
      label="Annulla le chiamate non partite"
      confirm={{
        title: 'Annullare le chiamate non partite?',
        message: `${pending === 1 ? 'La chiamata non ancora partita sarà annullata' : `Le ${pending} chiamate non ancora partite saranno annullate`}; quella in corso, se c’è, finisce da sola. Non si annulla.`,
        confirmLabel: 'Annulla le chiamate',
        danger: true,
      }}
    >
      <FormActions>
        <SubmitButton variant="danger" size="sm" pendingLabel="Annullamento…">
          Annulla le chiamate non partite
        </SubmitButton>
      </FormActions>
    </ActionForm>
  );
}
