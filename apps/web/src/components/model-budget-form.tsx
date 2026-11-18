'use client';

// Modulo del tetto di spesa dei modelli (scheda D06): tre tetti in euro, cambio dichiarato e soglie d'avviso, con il
// motivo obbligatorio. I valori proposti dalla scheda si mostrano come «proposti» accanto a ogni campo e si
// precompilano solo quando non c'è ancora un tetto. La conferma dice se il cambio è un aumento (allentamento), una
// riduzione o un primo tetto: la natura la calcola `budgetChangeKind` dei contratti, qui non si decide nulla.
import type { ModelBudgetResponse } from '@iconweave/contracts';
import { normalizeAmountInput } from '../lib/format';
import { budgetConfirmText, eurText, thresholdsText } from '../lib/model-budget-labels';
import { thresholdsValue } from '../lib/model-forms';
import { ActionForm, FormActions, type ServerFormAction, SubmitButton, TextAreaField, TextField } from './form';

const value = (data: FormData, name: string): string => {
  const raw = data.get(name);
  return typeof raw === 'string' ? normalizeAmountInput(raw) : '';
};

export function ModelBudgetForm({ budget, action }: { budget: Pick<ModelBudgetResponse, 'current' | 'version' | 'proposed'>; action: ServerFormAction }) {
  const { current, proposed } = budget;
  // Senza tetto si parte dai valori proposti; con un tetto, sempre da quello in vigore (mai dai proposti).
  const start = current
    ? {
        monthlyLimitEur: current.monthlyLimitEur,
        dailyLimitEur: current.dailyLimitEur,
        perCallLimitEur: current.perCallLimitEur,
        usdEurRate: current.usdEurRate.replace(/0+$/, '').replace(/\.$/, ''),
        alertThresholds: thresholdsValue(current.alertThresholds),
      }
    : {
        monthlyLimitEur: proposed.monthlyLimitEur,
        dailyLimitEur: proposed.dailyLimitEur,
        perCallLimitEur: proposed.perCallLimitEur,
        usdEurRate: '',
        alertThresholds: thresholdsValue(proposed.alertThresholds),
      };
  const proposedHint = (amount: string) => `Proposto dalla scheda D06: ${eurText(amount)} (proposto, non approvato).`;

  return (
    <ActionForm
      action={action}
      spec="modelBudget"
      label="Tetto di spesa dei modelli"
      confirm={(data) => {
        const next = { monthlyLimitEur: value(data, 'monthlyLimitEur'), dailyLimitEur: value(data, 'dailyLimitEur'), perCallLimitEur: value(data, 'perCallLimitEur') };
        const text = budgetConfirmText(current, next);
        return {
          title: text.title,
          message: text.message,
          confirmLabel: text.kind === 'increase' || text.kind === 'mixed' ? 'Alza il tetto' : text.kind === 'decrease' ? 'Riduci il tetto' : 'Salva il tetto',
          danger: text.kind === 'increase' || text.kind === 'mixed',
        };
      }}
    >
      <input type="hidden" name="expectedVersion" value={budget.version} />
      {current === null && (
        <p className="ui-hint">
          Non c&apos;è ancora un tetto: i campi sono precompilati con i valori <strong>proposti</strong> dalla scheda D06, non approvati.
          Controllali, scrivi il cambio euro/dollaro e il motivo.
        </p>
      )}
      <div className="ui-form-grid">
        <TextField name="monthlyLimitEur" label="Tetto del mese (euro)" required inputMode="decimal" defaultValue={start.monthlyLimitEur} hint={proposedHint(proposed.monthlyLimitEur)} />
        <TextField name="dailyLimitEur" label="Tetto del giorno (euro)" required inputMode="decimal" defaultValue={start.dailyLimitEur} hint={proposedHint(proposed.dailyLimitEur)} />
        <TextField name="perCallLimitEur" label="Tetto per chiamata (euro)" required inputMode="decimal" defaultValue={start.perCallLimitEur} hint={proposedHint(proposed.perCallLimitEur)} />
        <TextField
          name="usdEurRate"
          label="Cambio: euro per un dollaro"
          required
          inputMode="decimal"
          defaultValue={start.usdEurRate}
          placeholder="per esempio 0,92"
          hint="Lo dichiari tu: converte le voci con i prezzi in dollari. Nessun valore proposto, nessun aggiornamento automatico."
        />
        <TextField
          name="alertThresholds"
          label="Soglie d'avviso (%)"
          inputMode="numeric"
          defaultValue={start.alertThresholds}
          hint={`Separate da virgole, tra 1 e 99; al 100% le chiamate si bloccano. Proposte: ${thresholdsText(proposed.alertThresholds)}.`}
        />
      </div>
      <TextAreaField name="reason" label="Motivo" required rows={3} maxLength={2000} counter={{ maxChars: 2000 }} hint="Obbligatorio: finisce nell'audit con la versione nuova." />
      <FormActions>
        <SubmitButton pendingLabel="Salvataggio…">{current ? 'Salva una versione nuova' : 'Decidi il tetto'}</SubmitButton>
      </FormActions>
    </ActionForm>
  );
}
