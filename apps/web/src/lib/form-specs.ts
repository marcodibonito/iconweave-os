// Tutti i moduli che una pagina può indicare per nome al modulo nel browser (components/form.tsx):
// anagrafiche e CRM, più contratti, abbonamenti, F24 e scadenze.
import { ACCOUNTING_FORM_SPECS } from './accounting-forms';
import { FORM_SPECS as CRM_FORM_SPECS } from './crm-forms';

export const FORM_SPECS = { ...CRM_FORM_SPECS, ...ACCOUNTING_FORM_SPECS } as const;

export type FormSpecName = keyof typeof FORM_SPECS;
