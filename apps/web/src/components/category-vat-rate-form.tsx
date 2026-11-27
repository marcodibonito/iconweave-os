'use client';

// Modulo dell'aliquota presunta di una categoria delle spese (puntata 60): scelta tra le aliquote ammesse, motivo
// facoltativo, conferma che dice da quale a quale aliquota si passa. Qui non si calcola nulla: il bilancio lo fa l'API.
import { type CategoryVatRateSummary, PRESUMED_VAT_RATE_VALUES, presumedVatRateOf } from '@iconweave/contracts';
import { rateLabel, vatRateConfirm } from '../lib/management-accounts-labels';
import { ActionForm, FormActions, type ServerFormAction, SelectField, SubmitButton, TextAreaField } from './form';

export function CategoryVatRateForm({ category, action }: { category: CategoryVatRateSummary; action: ServerFormAction }) {
  return (
    <ActionForm
      action={action}
      label={`Aliquota presunta di ${category.name}`}
      confirm={(data) => {
        const raw = data.get('vatRate');
        const to = presumedVatRateOf(typeof raw === 'string' ? raw : '');
        if (to === null) return null;
        return { title: 'Cambiare l’aliquota presunta?', message: vatRateConfirm(category.name, category.vatRate, to), confirmLabel: 'Salva l’aliquota' };
      }}
    >
      <input type="hidden" name="expectedVersion" value={category.version} />
      <div className="ui-form-grid">
        <SelectField
          name="vatRate"
          label="Aliquota presunta"
          required
          defaultValue={category.vatRate}
          options={PRESUMED_VAT_RATE_VALUES.map((rate) => ({ value: rate, label: rateLabel(rate) }))}
          hint="Serve solo a scorporare l’imponibile delle spese senza fattura (banca e a mano) di questa categoria."
        />
      </div>
      <TextAreaField name="reason" label="Motivo (facoltativo)" rows={2} maxLength={500} counter={{ maxChars: 500 }} />
      <FormActions>
        <SubmitButton pendingLabel="Salvataggio…">Salva l’aliquota</SubmitButton>
      </FormActions>
    </ActionForm>
  );
}
