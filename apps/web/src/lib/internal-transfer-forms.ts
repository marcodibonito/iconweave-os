// Moduli dei giroconti (puntata 56): conferma e scarto di una coppia (i due movimenti nei campi nascosti, motivo
// facoltativo allo scarto) e annullamento con il motivo obbligatorio. Logica pura, provata in
// internal-transfer-labels.test.ts; i controlli veri li fa l'API.
import {
  type InternalTransferCancel,
  internalTransferCancelSchema,
  type InternalTransferCreate,
  internalTransferCreateSchema,
  internalTransferDiscardSchema,
} from '@iconweave/contracts';
import { type FormSpec, text } from './crm-forms';

const pair = (form: FormData) => ({
  outgoingTransactionId: text(form, 'outgoingTransactionId'),
  incomingTransactionId: text(form, 'incomingTransactionId'),
});

export const internalTransferConfirmSpec: FormSpec<InternalTransferCreate> = {
  fields: ['outgoingTransactionId', 'incomingTransactionId'],
  schema: internalTransferCreateSchema,
  read: pair,
};

export const internalTransferDiscardSpec: FormSpec<{ outgoingTransactionId: string; incomingTransactionId: string; reason: string }> = {
  fields: ['outgoingTransactionId', 'incomingTransactionId', 'reason'],
  schema: internalTransferDiscardSchema,
  read: (form) => ({ ...pair(form), reason: text(form, 'reason') }),
};

export const internalTransferCancelSpec: FormSpec<InternalTransferCancel> = {
  fields: ['reason'],
  schema: internalTransferCancelSchema,
  read: (form) => ({ reason: text(form, 'reason') }),
};

export const INTERNAL_TRANSFER_FORM_SPECS = {
  internalTransferConfirm: internalTransferConfirmSpec,
  internalTransferDiscard: internalTransferDiscardSpec,
  internalTransferCancel: internalTransferCancelSpec,
} as const;
