// Moduli della riconciliazione di un'azione incerta: verifica presso il fornitore (nessun campo) e chiusura a mano con
// la prova, i cui campi cambiano con l'esito («avvenuto»: riferimento dell'effetto; «non avvenuto»: come si evita un
// secondo effetto). Gli schemi sono quelli di @iconweave/contracts; l'API ricontrolla tutto, compreso se la chiusura
// a mano è ammessa. Provato in reconciliation-forms.test.ts.
import {
  type LedgerVerificationRequest,
  ledgerVerificationSchema,
  type ManualReconciliationInput,
  manualReconciliationSchema,
} from '@iconweave/contracts';
import { type FormSpec, text } from './crm-forms';

export const MANUAL_FIELDS = ['outcome', 'checked', 'remoteReference', 'duplicatePrevention'] as const;

/** Verifica presso il fornitore: nessun dato, la riga è nell'indirizzo e l'autore nella sessione. */
export const ledgerVerificationSpec: FormSpec<LedgerVerificationRequest> = {
  fields: [],
  schema: ledgerVerificationSchema,
  read: () => ({}),
};

/**
 * Chiusura a mano: si legge solo il campo dell'esito scelto (l'altro, se il modulo lo avesse ancora, non va all'API,
 * che lo rifiuterebbe). Esito mancante o sconosciuto ⇒ lo respinge lo schema, accanto alla scelta.
 */
export const manualReconciliationSpec: FormSpec<ManualReconciliationInput> = {
  fields: MANUAL_FIELDS,
  schema: manualReconciliationSchema,
  read: (form) => {
    const outcome = text(form, 'outcome');
    const checked = text(form, 'checked');
    if (outcome === 'occurred') return { outcome, checked, remoteReference: text(form, 'remoteReference') };
    if (outcome === 'not_occurred') return { outcome, checked, duplicatePrevention: text(form, 'duplicatePrevention') };
    return { outcome, checked } as unknown as ManualReconciliationInput;
  },
};

/** Codici d'errore dell'API senza `field` che riguardano un campo del modulo. */
export const RECONCILIATION_CODE_FIELDS: Readonly<Record<string, string>> = {};

export const RECONCILIATION_FORM_SPECS = {
  ledgerVerification: ledgerVerificationSpec,
  ledgerManualReconciliation: manualReconciliationSpec,
} as const;
