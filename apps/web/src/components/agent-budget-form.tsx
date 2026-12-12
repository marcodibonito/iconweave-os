'use client';

// Modulo del tetto di un agente (puntata 86): importo del mese oppure «nessun tetto proprio», con il motivo
// obbligatorio. Nessun valore proposto. La conferma dice se il tetto nasce, sale, scende, resta o si toglie
// (`agentBudgetChangeKind` dei contratti) e avverte, senza bloccare, se supera il tetto generale del mese.
import { useState } from 'react';
import type { AgentBudgetRowResponse } from '@iconweave/contracts';
import { AGENT_BUDGET_NO_LIMIT_FIELD, agentBudgetLimitInput } from '../lib/agent-budget-forms';
import { aboveGeneralWarning, agentBudgetAgentOf, agentBudgetConfirmText } from '../lib/agent-budget-labels';
import { AGENT_BUDGET_REASON_MAX } from '@iconweave/contracts';
import { ActionForm, CheckboxField, FormActions, type ServerFormAction, SubmitButton, TextAreaField, TextField } from './form';

export function AgentBudgetForm({
  row,
  generalMonthlyLimitEur,
  action,
}: {
  row: Pick<AgentBudgetRowResponse, 'agentKey' | 'limitEur' | 'version'>;
  generalMonthlyLimitEur: string | null;
  action: ServerFormAction;
}) {
  const [noLimit, setNoLimit] = useState(row.limitEur === null);
  const [amount, setAmount] = useState(row.limitEur ?? '');
  const warning = noLimit ? null : aboveGeneralWarning(amount.trim().replace(',', '.') || null, generalMonthlyLimitEur);
  return (
    <ActionForm
      action={action}
      spec="agentBudget"
      label={`Tetto del mese ${agentBudgetAgentOf(row.agentKey)}`}
      confirm={(data) => {
        const next = agentBudgetLimitInput(data);
        const message = agentBudgetConfirmText(row.agentKey, row.limitEur, next, generalMonthlyLimitEur);
        if (message === null) return null;
        return { title: `Tetto ${agentBudgetAgentOf(row.agentKey)}`, message, confirmLabel: 'Salva il tetto' };
      }}
    >
      <input type="hidden" name="expectedVersion" value={row.version} />
      <div className="ui-form-grid">
        <CheckboxField
          name={AGENT_BUDGET_NO_LIMIT_FIELD}
          label="Nessun tetto proprio: vale solo quello generale"
          defaultChecked={row.limitEur === null}
          onChange={setNoLimit}
        />
        {!noLimit && (
          <TextField
            name="monthlyLimitEur"
            label="Tetto del mese (euro)"
            required
            inputMode="decimal"
            value={amount}
            onValueChange={setAmount}
            hint="Nessun valore proposto: lo decidi tu. 0 ferma l’agente (nessuna chiamata, nemmeno ai modelli gratuiti)."
          />
        )}
      </div>
      {warning && <p className="ui-hint agent-budget-warning">{warning}</p>}
      <TextAreaField
        name="reason"
        label="Motivo"
        required
        rows={2}
        maxLength={AGENT_BUDGET_REASON_MAX}
        counter={{ maxChars: AGENT_BUDGET_REASON_MAX }}
        hint="Obbligatorio: finisce nell'audit con la versione nuova."
      />
      <FormActions>
        <SubmitButton pendingLabel="Salvataggio…">Salva una versione nuova</SubmitButton>
      </FormActions>
    </ActionForm>
  );
}
