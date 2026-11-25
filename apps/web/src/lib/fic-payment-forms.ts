// Moduli della registrazione su Fatture in Cloud (puntata 58): dalla rata (azione nascosta; per l'incasso o il pagamento
// data, conto e nota), dall'abbinamento (solo la rata e l'abbinamento: data e conto vengono dal movimento) e il
// collegamento di un conto bancario o PayPal a un conto di Fatture in Cloud. Logica pura, provata in
// fic-payment-forms.test.ts; i controlli veri (rata aperta, data, conto, permesso) li fa l'API.
import {
  type BankAccountFicLink,
  bankAccountFicLinkSchema,
  type InvoicePaymentUpdateCreate,
  invoicePaymentUpdateCreateSchema,
} from '@iconweave/contracts';
import { type FormSpec, text } from './crm-forms';

const optional = (form: FormData, name: string): string | undefined => {
  const value = text(form, name).trim();
  return value === '' ? undefined : value;
};

export const FIC_PAYMENT_FIELDS = ['invoicePaymentId', 'action', 'paidOn', 'ficPaymentAccountId', 'paymentMatchId', 'note'] as const;

export const ficPaymentCreateSpec: FormSpec<InvoicePaymentUpdateCreate> = {
  fields: FIC_PAYMENT_FIELDS,
  schema: invoicePaymentUpdateCreateSchema,
  read: (form) => {
    const action = text(form, 'action') as InvoicePaymentUpdateCreate['action'];
    const input: Record<string, unknown> = { invoicePaymentId: text(form, 'invoicePaymentId'), action };
    // Uno storno non ha data né conto: i campi non ci sono nel modulo, e qui non si mandano comunque.
    if (action !== 'reversed') {
      const paidOn = optional(form, 'paidOn');
      const account = optional(form, 'ficPaymentAccountId');
      if (paidOn) input.paidOn = paidOn;
      if (account) input.ficPaymentAccountId = account;
    }
    const match = optional(form, 'paymentMatchId');
    if (match) input.paymentMatchId = match;
    const note = optional(form, 'note');
    if (note) input.note = note;
    return input as InvoicePaymentUpdateCreate;
  },
};

export const bankAccountFicLinkSpec: FormSpec<BankAccountFicLink> = {
  fields: ['ficPaymentAccountId'],
  schema: bankAccountFicLinkSchema,
  read: (form) => ({ ficPaymentAccountId: optional(form, 'ficPaymentAccountId') ?? null }),
};

export const FIC_PAYMENT_FORM_SPECS = { ficPaymentCreate: ficPaymentCreateSpec, bankAccountFicLink: bankAccountFicLinkSpec } as const;
