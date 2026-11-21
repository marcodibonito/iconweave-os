// Moduli del costo degli agenti: giudizio del proprietario su un rapporto completato (esito, nota facoltativa, versione
// letta dalla pagina) e riferimento manuale di un compito (minuti per risultato, costo orario facoltativo in euro,
// campione e motivo obbligatori, versione letta dalla pagina). La forma la controllano gli schemi dei contratti; i
// valori fuori regola li respinge l'API (422 accanto al campo). Logica pura, provata in agent-cost-forms.test.ts.
import {
  type AgentReportVerdictUpdateInput,
  agentReportVerdictUpdateSchema,
  type ManualBaselineUpdateInput,
  manualBaselineUpdateSchema,
} from '@iconweave/contracts';
import { type FormSpec, text } from './crm-forms';
import { normalizeAmountInput } from './format';

export const VERDICT_FIELDS = ['verdict', 'note'] as const;
export const MANUAL_BASELINE_FIELDS = ['minutesPerResult', 'hourlyCost', 'sample', 'reason'] as const;

/** Versione letta dalla pagina; un valore malformato diventa -1, che lo schema respinge. */
function version(form: FormData): number {
  const value = text(form, 'expectedVersion').trim();
  return /^\d{1,9}$/.test(value) ? Number(value) : -1;
}

/** Minuti interi; altro testo resta testo, così lo schema lo respinge sul campo. */
export function minutesInput(value: string): number | string {
  const trimmed = value.trim();
  return /^\d{1,9}$/.test(trimmed) ? Number(trimmed) : trimmed;
}

/** Costo orario: vuoto ⇒ null (non dichiarato); «40,50» ⇒ «40.50». */
export function hourlyCostInput(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === '' ? null : normalizeAmountInput(trimmed);
}

export const verdictSpec: FormSpec<AgentReportVerdictUpdateInput> = {
  fields: VERDICT_FIELDS,
  schema: agentReportVerdictUpdateSchema,
  read: (form) => ({
    verdict: text(form, 'verdict') as AgentReportVerdictUpdateInput['verdict'],
    note: text(form, 'note'),
    expectedVersion: version(form),
  }),
};

export const manualBaselineSpec: FormSpec<ManualBaselineUpdateInput> = {
  fields: MANUAL_BASELINE_FIELDS,
  schema: manualBaselineUpdateSchema,
  read: (form) => ({
    expectedVersion: version(form),
    minutesPerResult: minutesInput(text(form, 'minutesPerResult')) as number,
    hourlyCost: hourlyCostInput(text(form, 'hourlyCost')),
    currency: 'EUR',
    sample: text(form, 'sample'),
    reason: text(form, 'reason'),
  }),
};

export const AGENT_COST_FORM_SPECS = { agentReportVerdict: verdictSpec, manualBaseline: manualBaselineSpec } as const;
