// Moduli dei conti bancari (puntata 55): nome, IBAN (scritto come si vuole: spazi e minuscole li toglie l'API, che fa
// anche il controllo vero, 422 accanto al campo) e stato. In modifica l'IBAN manca dal modulo quando è bloccato (il
// conto ha già estratti): allora non si manda. Logica pura, provata in bank-forms.test.ts.
import {
  type BankAccountCreateInput,
  bankAccountCreateSchema,
  type BankAccountUpdateInput,
  bankAccountUpdateSchema,
} from '@iconweave/contracts';
import { type FormSpec, text } from './crm-forms';

export const BANK_ACCOUNT_FIELDS = ['name', 'iban', 'active'] as const;

/** «true»/«false» della scelta dello stato; assente o altro ⇒ assente. */
function active(form: FormData): boolean | undefined {
  const value = text(form, 'active');
  if (value === 'true') return true;
  if (value === 'false') return false;
  return undefined;
}

export const bankAccountCreateSpec: FormSpec<BankAccountCreateInput> = {
  fields: BANK_ACCOUNT_FIELDS,
  schema: bankAccountCreateSchema,
  read: (form) => {
    const state = active(form);
    return { name: text(form, 'name'), iban: text(form, 'iban'), ...(state === undefined ? {} : { active: state }) };
  },
};

export const bankAccountUpdateSpec: FormSpec<BankAccountUpdateInput> = {
  fields: BANK_ACCOUNT_FIELDS,
  schema: bankAccountUpdateSchema,
  read: (form) => {
    const state = active(form);
    return {
      name: text(form, 'name'),
      ...(form.has('iban') ? { iban: text(form, 'iban') } : {}),
      ...(state === undefined ? {} : { active: state }),
    };
  },
};

export const BANK_FORM_SPECS = { bankAccountCreate: bankAccountCreateSpec, bankAccountUpdate: bankAccountUpdateSpec } as const;
