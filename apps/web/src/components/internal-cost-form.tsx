'use client';

// Modulo del costo giornaliero interno: costo di una giornata di lavoro di una persona, soglia di margine e motivo
// obbligatorio. Nessun valore proposto né precompilato: senza una versione i campi sono vuoti; con una versione partono
// da quella in vigore. La conferma dice se il costo sale, scende o resta uguale (`internalCostConfirmText`, centesimi
// esatti): qui non si decide nulla, il margine lo calcola l'API.
import type { InternalCostResponse } from '@iconweave/contracts';
import { normalizeAmountInput } from '../lib/format';
import { percentInput } from '../lib/internal-cost-forms';
import { internalCostConfirmText } from '../lib/margin-labels';
import { ActionForm, FormActions, type ServerFormAction, SubmitButton, TextAreaField, TextField } from './form';

const value = (data: FormData, name: string): string => {
  const raw = data.get(name);
  return typeof raw === 'string' ? raw : '';
};

/** «350.00» ⇒ «350,00» per il campo; «25.00» ⇒ «25». */
const amountField = (amount: string): string => amount.replace('.', ',');
const percentField = (percent: string): string => percent.replace(/\.?0+$/, '').replace('.', ',');

export function InternalCostForm({ cost, action }: { cost: InternalCostResponse; action: ServerFormAction }) {
  const { current } = cost;
  return (
    <ActionForm
      action={action}
      spec="internalCost"
      label="Costo giornaliero interno"
      confirm={(data) => {
        const text = internalCostConfirmText(current, {
          dailyCost: normalizeAmountInput(value(data, 'dailyCost')),
          marginThresholdPercent: percentInput(value(data, 'marginThresholdPercent')),
        });
        return {
          title: text.title,
          message: text.message,
          confirmLabel: text.kind === 'increase' ? 'Alza il costo' : text.kind === 'decrease' ? 'Riduci il costo' : 'Salva il costo',
          danger: false,
        };
      }}
    >
      <input type="hidden" name="expectedVersion" value={cost.version} />
      {current === null && (
        <p className="ui-hint">Nessun costo dichiarato e nessun valore proposto: scrivi tu il costo di una giornata, la soglia e il motivo.</p>
      )}
      <div className="ui-form-grid">
        <TextField
          name="dailyCost"
          label="Costo di una giornata (euro)"
          required
          inputMode="decimal"
          defaultValue={current ? amountField(current.dailyCost) : ''}
          placeholder="per esempio 350,00"
          hint="Il costo per l’azienda di una giornata di lavoro di una persona, maggiore di zero, al più due decimali. Solo euro."
        />
        <TextField
          name="marginThresholdPercent"
          label="Soglia di margine (%)"
          required
          inputMode="decimal"
          defaultValue={current ? percentField(current.marginThresholdPercent) : ''}
          placeholder="per esempio 25"
          hint="Tra 0 e 100: una versione con il margine del caso peggiore sotto la soglia mostra un avviso, mai un blocco."
        />
      </div>
      <TextAreaField name="reason" label="Motivo" required rows={3} maxLength={500} counter={{ maxChars: 500 }} hint="Obbligatorio: finisce nell'audit con la versione nuova." />
      <FormActions>
        <SubmitButton pendingLabel="Salvataggio…">{current ? 'Salva una versione nuova' : 'Dichiara il costo'}</SubmitButton>
      </FormActions>
    </ActionForm>
  );
}
