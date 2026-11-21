'use client';

// Moduli del costo degli agenti: giudizio del proprietario su un rapporto completato e riferimento manuale di un
// compito. Nessun valore proposto né precompilato oltre a quello in vigore; la conferma dice che cosa cambia. Il
// salvataggio passa dalle Server Actions con `expectedVersion` letto dalla pagina.
import type { AgentReportVerdictResponse, ManualBaselineState } from '@iconweave/contracts';
import { baselineConfirmText, VERDICT_LABEL, VERDICT_OPTIONS, verdictConfirmText } from '../lib/agent-cost-labels';
import { normalizeAmountInput } from '../lib/format';
import { ActionForm, FormActions, type ServerFormAction, SelectField, SubmitButton, TextAreaField, TextField } from './form';

const value = (data: FormData, name: string): string => {
  const raw = data.get(name);
  return typeof raw === 'string' ? raw : '';
};

export function VerdictForm({
  current,
  version,
  action,
}: {
  current: AgentReportVerdictResponse | null;
  version: number;
  action: ServerFormAction;
}) {
  return (
    <ActionForm
      action={action}
      spec="agentReportVerdict"
      label="Il tuo giudizio sul rapporto"
      confirm={(data) => {
        const text = verdictConfirmText(current, value(data, 'verdict'));
        return { title: text.title, message: text.message, confirmLabel: 'Salva il giudizio', danger: false };
      }}
    >
      <input type="hidden" name="expectedVersion" value={version} />
      <SelectField
        name="verdict"
        label="Giudizio"
        required
        options={VERDICT_OPTIONS}
        placeholder="Scegli un giudizio"
        hint={`${VERDICT_LABEL.accepted.label}: ${VERDICT_LABEL.accepted.text} ${VERDICT_LABEL.rework.label}: ${VERDICT_LABEL.rework.text} ${VERDICT_LABEL.rejected.label}: ${VERDICT_LABEL.rejected.text}`}
      />
      <TextAreaField name="note" label="Nota" rows={2} maxLength={500} counter={{ maxChars: 500 }} hint="Facoltativa: finisce nell'audit con il giudizio." />
      <FormActions>
        <SubmitButton pendingLabel="Salvataggio…">{current ? 'Salva un giudizio nuovo' : 'Salva il giudizio'}</SubmitButton>
      </FormActions>
    </ActionForm>
  );
}

const hourlyField = (amount: string): string => amount.replace('.', ',');

export function ManualBaselineForm({ state, taskTitle, action }: { state: ManualBaselineState; taskTitle: string; action: ServerFormAction }) {
  const { current } = state;
  return (
    <ActionForm
      action={action}
      spec="manualBaseline"
      label={`Riferimento manuale: ${taskTitle}`}
      confirm={(data) => {
        const hourly = value(data, 'hourlyCost');
        const text = baselineConfirmText(
          current,
          { minutesPerResult: value(data, 'minutesPerResult'), hourlyCost: hourly.trim() === '' ? '' : normalizeAmountInput(hourly) },
          taskTitle,
        );
        return { title: text.title, message: text.message, confirmLabel: current ? 'Salva la versione nuova' : 'Dichiara il riferimento', danger: false };
      }}
    >
      <input type="hidden" name="expectedVersion" value={state.version} />
      <div className="ui-form-grid">
        <TextField
          name="minutesPerResult"
          label="Minuti per risultato"
          required
          inputMode="numeric"
          defaultValue={current ? String(current.minutesPerResult) : ''}
          placeholder="per esempio 45"
          hint="Minuti di una persona per lo stesso risultato, preparazione e revisione comprese: un intero da 1 a 6000."
        />
        <TextField
          name="hourlyCost"
          label="Costo orario (euro)"
          inputMode="decimal"
          defaultValue={current?.hourlyCost ? hourlyField(current.hourlyCost) : ''}
          placeholder="facoltativo, per esempio 40,00"
          hint="Facoltativo, maggiore di zero, al più due decimali. Senza, si confrontano solo i minuti."
        />
      </div>
      <TextAreaField
        name="sample"
        label="Campione"
        required
        rows={2}
        maxLength={500}
        counter={{ maxChars: 500 }}
        defaultValue={current?.sample ?? ''}
        hint="Su quali risultati e in quale periodo hai misurato il tempo."
      />
      <TextAreaField name="reason" label="Motivo" required rows={2} maxLength={500} counter={{ maxChars: 500 }} hint="Obbligatorio: finisce nell'audit con la versione nuova." />
      <FormActions>
        <SubmitButton pendingLabel="Salvataggio…">{current ? 'Salva una versione nuova' : 'Dichiara il riferimento'}</SubmitButton>
      </FormActions>
    </ActionForm>
  );
}
