// Moduli dei conti bancari (puntata 55): nome, IBAN (scritto come si vuole: spazi e minuscole li toglie l'API, che fa
// anche il controllo vero, 422 accanto al campo) e stato. Dalla puntata 56 anche il tipo (conto bancario o PayPal, fisso
// dopo la creazione) e, per PayPal, l'identificativo facoltativo del conto commerciante (vuoto ⇒ nessuno). In modifica l'IBAN manca dal modulo quando è bloccato (il
// conto ha già estratti): allora non si manda. Logica pura, provata in bank-forms.test.ts.
import {
  type BankAccountCreateInput,
  bankAccountCreateSchema,
  type BankAccountUpdateInput,
  bankAccountUpdateSchema,
} from '@iconweave/contracts';
import { type FormSpec, text } from './crm-forms';

export const BANK_ACCOUNT_FIELDS = ['kind', 'name', 'iban', 'providerAccountRef', 'active'] as const;

/** Tipo del conto dal campo nascosto del modulo: solo `paypal` o `bank`; altro ⇒ assente (vale `bank`). */
function kind(form: FormData): 'bank' | 'paypal' | undefined {
  const value = text(form, 'kind');
  return value === 'paypal' || value === 'bank' ? value : undefined;
}

/** Identificativo del conto commerciante: vuoto ⇒ null (nessuno). */
function providerRef(form: FormData): string | null {
  const value = text(form, 'providerAccountRef');
  return value === '' ? null : value;
}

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
    const type = kind(form);
    const iban = text(form, 'iban');
    return {
      ...(type === undefined ? {} : { kind: type }),
      name: text(form, 'name'),
      ...(type === 'paypal' ? (iban === '' ? {} : { iban }) : { iban }),
      ...(type === 'paypal' ? { providerAccountRef: providerRef(form) } : {}),
      ...(state === undefined ? {} : { active: state }),
    };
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
      ...(form.has('providerAccountRef') ? { providerAccountRef: providerRef(form) } : {}),
      ...(state === undefined ? {} : { active: state }),
    };
  },
};

export const BANK_FORM_SPECS = { bankAccountCreate: bankAccountCreateSpec, bankAccountUpdate: bankAccountUpdateSpec } as const;
