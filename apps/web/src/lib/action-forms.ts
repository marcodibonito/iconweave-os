// Modulo della verifica presso il fornitore dalla scheda di un'azione logica: nessun dato, l'azione è nell'indirizzo
// e l'autore nella sessione. Provato in action-labels.test.ts.
import { type ActionReconcileRequest, actionReconcileSchema } from '@iconweave/contracts';
import type { FormSpec } from './crm-forms';

export const actionReconcileSpec: FormSpec<ActionReconcileRequest> = {
  fields: [],
  schema: actionReconcileSchema,
  read: () => ({}),
};

export const ACTION_FORM_SPECS = { actionReconcile: actionReconcileSpec } as const;
