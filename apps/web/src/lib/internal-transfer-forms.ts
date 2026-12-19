// Moduli dei giroconti (puntata 56): conferma e scarto di una coppia (i due movimenti nei campi nascosti, motivo
// facoltativo allo scarto) e annullamento con il motivo obbligatorio. Logica pura, provata in
// internal-transfer-labels.test.ts; i controlli veri li fa l'API.
import {
  type InternalTransferBatchInput,
  internalTransferBatchSchema,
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

/** Campo ripetuto delle coppie scelte in blocco (puntata 99): `uscita|entrata`. */
export const BATCH_PAIR_FIELD = 'coppia';

type PairIds = { outgoingTransactionId: string; incomingTransactionId: string };

export const pairValue = (pair: PairIds): string => `${pair.outgoingTransactionId}|${pair.incomingTransactionId}`;

/** Coppie scelte, nell'ordine del modulo; un valore senza la barra resta e lo rifiuta lo schema. */
export function chosenPairs(form: FormData): PairIds[] {
  return form.getAll(BATCH_PAIR_FIELD).map((value) => {
    const [outgoingTransactionId = '', incomingTransactionId = ''] = String(value).split('|');
    return { outgoingTransactionId, incomingTransactionId };
  });
}

export const internalTransferBatchSpec: FormSpec<InternalTransferBatchInput> = {
  fields: ['pairs'],
  schema: internalTransferBatchSchema,
  read: (form) => ({ pairs: chosenPairs(form) }),
};

export const INTERNAL_TRANSFER_FORM_SPECS = {
  internalTransferBatch: internalTransferBatchSpec,
  internalTransferConfirm: internalTransferConfirmSpec,
  internalTransferDiscard: internalTransferDiscardSpec,
  internalTransferCancel: internalTransferCancelSpec,
} as const;
