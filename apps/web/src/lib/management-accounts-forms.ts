// Modulo dell'aliquota presunta di una categoria delle spese (puntata 60): aliquota scelta tra quelle ammesse, motivo
// facoltativo, versione attesa nascosta. Logica pura; il controllo vero lo fa l'API (422 accanto al campo, 409 se la
// versione è cambiata).
import { type CategoryVatRateUpdateInput, categoryVatRateUpdateSchema } from '@iconweave/contracts';
import { type FormSpec, text } from './crm-forms';
import { expectedVersionOf } from './expense-forms';

export const categoryVatRateSpec: FormSpec<CategoryVatRateUpdateInput> = {
  fields: ['vatRate', 'reason', 'expectedVersion'],
  schema: categoryVatRateUpdateSchema,
  read: (form) => {
    const reason = text(form, 'reason');
    return { vatRate: text(form, 'vatRate'), reason: reason.trim() === '' ? null : reason, expectedVersion: expectedVersionOf(form) };
  },
};
