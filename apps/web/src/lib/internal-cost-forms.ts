// Modulo del costo giornaliero interno: costo in euro (formato italiano o con il punto), soglia di margine in
// percentuale (virgola o punto, simbolo % ammesso), motivo obbligatorio e versione letta dalla pagina. La forma la
// controlla lo schema dei contratti; la coerenza (costo maggiore di zero, soglia entro 100) la controlla l'API (422
// accanto al campo). Logica pura, provata in internal-cost-forms.test.ts.
import { type InternalCostUpdateInput, internalCostUpdateSchema } from '@iconweave/contracts';
import { type FormSpec, text } from './crm-forms';
import { normalizeAmountInput } from './format';

export const INTERNAL_COST_FIELDS = ['dailyCost', 'marginThresholdPercent', 'reason'] as const;

/** Versione letta dalla pagina; un valore malformato diventa -1, che lo schema respinge. */
function version(form: FormData): number {
  const value = text(form, 'expectedVersion').trim();
  return /^\d{1,9}$/.test(value) ? Number(value) : -1;
}

/** «25», «12,5», «12.5 %» ⇒ «25», «12.5»; il resto com'è (lo schema decide). */
export const percentInput = (value: string): string => value.trim().replace(/\s/g, '').replace(/%$/, '').replace(',', '.');

export const internalCostSpec: FormSpec<InternalCostUpdateInput> = {
  fields: INTERNAL_COST_FIELDS,
  schema: internalCostUpdateSchema,
  read: (form) => ({
    expectedVersion: version(form),
    dailyCost: normalizeAmountInput(text(form, 'dailyCost')),
    currency: 'EUR',
    marginThresholdPercent: percentInput(text(form, 'marginThresholdPercent')),
    reason: text(form, 'reason'),
  }),
};

export const INTERNAL_COST_FORM_SPECS = { internalCost: internalCostSpec } as const;
