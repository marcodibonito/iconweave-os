// Modulo della fattura importata: l'unica modifica ammessa è il collegamento a un contratto o a un abbonamento.
// Lo schema è quello di @iconweave/contracts; la coerenza (stesso cliente o fornitore) la controlla l'API.
// Provato in invoice-forms.test.ts.
import { type InvoiceUpdateInput, invoiceUpdateSchema } from '@iconweave/contracts';
import { type FormSpec, text } from './crm-forms';

export const INVOICE_LINK_FIELDS = ['contractId', 'subscriptionId'] as const;

/** Campo presente nel modulo: la scelta vuota toglie il collegamento (null); un campo assente non si invia. */
const link = (form: FormData, name: string): string | null | undefined => {
  if (!form.has(name)) return undefined;
  const value = text(form, name).trim();
  return value === '' ? null : value;
};

export const invoiceLinkSpec: FormSpec<InvoiceUpdateInput> = {
  fields: INVOICE_LINK_FIELDS,
  read: (form) => {
    const input: InvoiceUpdateInput = {};
    const contractId = link(form, 'contractId');
    const subscriptionId = link(form, 'subscriptionId');
    if (contractId !== undefined) input.contractId = contractId;
    if (subscriptionId !== undefined) input.subscriptionId = subscriptionId;
    return input;
  },
  schema: invoiceUpdateSchema,
};

export const INVOICE_FORM_SPECS = {
  invoiceLink: invoiceLinkSpec,
} as const;
