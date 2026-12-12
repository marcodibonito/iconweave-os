// Modulo del tetto di spesa di un agente (puntata 86): dal modulo HTML al corpo di `PUT /models/budget/agents/{agente}`.
// «Nessun tetto proprio» manda null; un importo vuoto senza la casella è un errore dello schema accanto al campo. Il
// massimo lo controlla l'API (422 accanto al campo). Provato in agent-budget-forms.test.ts.
import { type AgentBudgetUpdateInput, agentBudgetUpdateSchema } from '@iconweave/contracts';
import { checked, type FormSpec, text } from './crm-forms';
import { normalizeAmountInput } from './format';

export const AGENT_BUDGET_FIELDS = ['monthlyLimitEur', 'reason'] as const;

/** Nome della casella «nessun tetto proprio». */
export const AGENT_BUDGET_NO_LIMIT_FIELD = 'noLimit';

function version(form: FormData): number {
  const value = text(form, 'expectedVersion').trim();
  return /^\d{1,9}$/.test(value) ? Number(value) : -1;
}

/** Importo scritto nel modulo, oppure null con la casella «nessun tetto proprio». */
export function agentBudgetLimitInput(form: FormData): string | null {
  if (checked(form, AGENT_BUDGET_NO_LIMIT_FIELD)) return null;
  return normalizeAmountInput(text(form, 'monthlyLimitEur'));
}

export const agentBudgetSpec: FormSpec<AgentBudgetUpdateInput> = {
  fields: AGENT_BUDGET_FIELDS,
  schema: agentBudgetUpdateSchema,
  read: (form) => ({
    expectedVersion: version(form),
    monthlyLimitEur: agentBudgetLimitInput(form),
    reason: text(form, 'reason'),
  }),
};

export const AGENT_BUDGET_FORM_SPECS = { agentBudget: agentBudgetSpec } as const;
