// Moduli dei consensi: approvare, rifiutare (con motivo obbligatorio), revocare (con motivo), rilanciare l'esecuzione,
// guardare subito una richiesta in coda. L'impronta del payload e
// la versione della richiesta sono quelle che la scheda ha mostrato (campi nascosti): l'API le confronta con le sue e,
// se sono cambiate, rifiuta con 409. Gli schemi sono quelli di @iconweave/contracts. Provato in approval-forms.test.ts.
import {
  type ApprovalDecisionInput,
  approvalDecisionSchema,
  type ApprovalPresentInput,
  approvalPresentSchema,
  type ApprovalRequeueInput,
  approvalRequeueSchema,
  type ApprovalRevokeInput,
  approvalRevokeSchema,
} from '@iconweave/contracts';
import { type FormSpec, text } from './crm-forms';

/** Versione letta dalla pagina; un valore malformato lo respinge lo schema. */
function versionField(form: FormData): number {
  const value = text(form, 'expectedVersion').trim();
  return /^\d{1,9}$/.test(value) ? Number(value) : -1;
}

const decision = (kind: 'approve' | 'reject', form: FormData): ApprovalDecisionInput => ({
  decision: kind,
  expectedPayloadHash: text(form, 'expectedPayloadHash'),
  expectedVersion: versionField(form),
  reason: text(form, 'reason'),
});

/** Approvazione: la nota è facoltativa (finisce nell'audit). */
export const approvalApproveSpec: FormSpec<ApprovalDecisionInput> = {
  fields: ['reason'],
  schema: approvalDecisionSchema,
  read: (form) => decision('approve', form),
};

/** Rifiuto: il motivo è obbligatorio. */
export const approvalRejectSpec: FormSpec<ApprovalDecisionInput> = {
  fields: ['reason'],
  schema: approvalDecisionSchema,
  read: (form) => decision('reject', form),
};

/** Revoca di un consenso dato e non ancora usato: motivo obbligatorio. */
export const approvalRevokeSpec: FormSpec<ApprovalRevokeInput> = {
  fields: ['reason'],
  schema: approvalRevokeSchema,
  read: (form) => ({ expectedVersion: versionField(form), reason: text(form, 'reason') }),
};

/** Rilancio dell'esecuzione di un consenso dato: solo la versione letta (nessun motivo, il consenso non cambia). */
export const approvalRequeueSpec: FormSpec<ApprovalRequeueInput> = {
  fields: [],
  schema: approvalRequeueSchema,
  read: (form) => ({ expectedVersion: versionField(form) }),
};

/**
 * «Guarda adesso» su una richiesta in coda per il tetto giornaliero: solo la versione letta. Non decide nulla e non
 * consuma il tetto del giorno; la richiesta resta in attesa della decisione.
 */
export const approvalPresentSpec: FormSpec<ApprovalPresentInput> = {
  fields: [],
  schema: approvalPresentSchema,
  read: (form) => ({ expectedVersion: versionField(form) }),
};

/** Codici d'errore dell'API senza `field` che riguardano il motivo. */
export const APPROVAL_CODE_FIELDS: Readonly<Record<string, string>> = { APPROVAL_REASON_REQUIRED: 'reason' };

export const APPROVAL_FORM_SPECS = {
  approvalApprove: approvalApproveSpec,
  approvalReject: approvalRejectSpec,
  approvalRevoke: approvalRevokeSpec,
  approvalRequeue: approvalRequeueSpec,
  approvalPresent: approvalPresentSpec,
} as const;
