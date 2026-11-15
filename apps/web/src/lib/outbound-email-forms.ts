// Moduli dell'invio di email: email scritta dal proprietario, modello del sollecito (nuova versione e conferma),
// preparazione dei solleciti per i clienti scelti. Le regole sono quelle di @iconweave/contracts (gli schemi) e
// dell'API (tetti di oggetto e testo, destinatario in anagrafica): qui si traduce il modulo HTML nel corpo della
// richiesta. Provato in outbound-email-forms.test.ts.
import {
  OUTBOUND_EMAIL_LIMITS,
  type OutboundEmailCreateInput,
  outboundEmailCreateSchema,
  type PaymentReminderPrepareRequest,
  paymentReminderPrepareSchema,
  type ReminderTemplateConfirm,
  reminderTemplateConfirmSchema,
  type ReminderTemplateUpdate,
  reminderTemplateUpdateSchema,
} from '@iconweave/contracts';
import { type ContractSchema, type FormSpec, text } from './crm-forms';
import type { SchemaIssue } from './form-state';
import { parseRecipientValue } from './outbound-email-labels';

/** Tetti mostrati accanto ai campi (gli stessi che controlla l'API). */
export const SUBJECT_COUNTER = { maxChars: OUTBOUND_EMAIL_LIMITS.subjectChars } as const;
export const BODY_COUNTER = { maxChars: OUTBOUND_EMAIL_LIMITS.bodyChars, maxLines: OUTBOUND_EMAIL_LIMITS.bodyLines } as const;

/** Campi dell'API che nel modulo sono la scelta del destinatario. */
const RECIPIENT_FIELDS = new Set(['to', 'counterpartyKind', 'counterpartyId']);

/** Campo dell'API ⇒ campo del modulo (il destinatario è una sola scelta). */
export const outboundEmailField = (field: string): string => (RECIPIENT_FIELDS.has(field) ? 'recipient' : field);

/**
 * Schema della email: senza destinatario scelto, un solo messaggio chiaro sulla scelta; altrimenti lo schema dei
 * contratti, con i problemi del destinatario riportati sulla scelta.
 */
const outboundEmailSchema: ContractSchema = {
  safeParse(value: unknown) {
    const input = value as Partial<OutboundEmailCreateInput>;
    const issues: SchemaIssue[] = [];
    if (!input.to || !input.counterpartyId || !input.counterpartyKind) issues.push({ path: ['recipient'], message: 'Scegli a quale indirizzo scrivere.' });
    const result = outboundEmailCreateSchema.safeParse(value);
    if (!result.success) {
      for (const issue of result.error.issues) {
        const field = String(issue.path[0] ?? '');
        if (RECIPIENT_FIELDS.has(field)) {
          if (issues.length === 0) issues.push({ path: ['recipient'], message: 'Destinatario non valido: scegline uno dall’elenco.' });
        } else {
          issues.push({ path: issue.path, message: issue.message });
        }
      }
    }
    return issues.length === 0 ? { success: true } : { success: false, error: { issues } };
  },
};

export const outboundEmailCreateSpec: FormSpec<OutboundEmailCreateInput> = {
  fields: ['recipient', 'subject', 'body'],
  schema: outboundEmailSchema,
  read: (form) => {
    const recipient = parseRecipientValue(text(form, 'recipient'));
    return {
      // tipo non valido ⇒ lo respinge lo schema
      counterpartyKind: (recipient?.counterpartyKind ?? '') as OutboundEmailCreateInput['counterpartyKind'],
      counterpartyId: recipient?.counterpartyId ?? '',
      to: recipient?.to ?? '',
      // oggetto e testo così come sono scritti: la forma canonica la decide l'API
      subject: text(form, 'subject'),
      body: text(form, 'body'),
    };
  },
};

/** Versione letta dalla pagina; un valore malformato lo respinge lo schema. */
function versionField(form: FormData): number {
  const value = text(form, 'expectedVersion').trim();
  return /^\d{1,9}$/.test(value) ? Number(value) : -1;
}

/** Nuova versione del modello, sull'ultima letta. */
export const reminderTemplateUpdateSpec: FormSpec<ReminderTemplateUpdate> = {
  fields: ['subject', 'body'],
  schema: reminderTemplateUpdateSchema,
  read: (form) => ({ expectedVersion: versionField(form), subject: text(form, 'subject'), body: text(form, 'body') }),
};

/** Conferma dell'ultima versione (0: il modello predefinito proposto). */
export const reminderTemplateConfirmSpec: FormSpec<ReminderTemplateConfirm> = {
  fields: [],
  schema: reminderTemplateConfirmSchema,
  read: (form) => ({ expectedVersion: versionField(form) }),
};

/** Clienti scelti per i solleciti: le caselle spuntate, nell'ordine dell'elenco. */
export const paymentReminderPrepareSpec: FormSpec<PaymentReminderPrepareRequest> = {
  fields: ['clientIds'],
  schema: paymentReminderPrepareSchema,
  read: (form) => ({ clientIds: form.getAll('clientIds').filter((value): value is string => typeof value === 'string') }),
};

export const OUTBOUND_EMAIL_FORM_SPECS = {
  outboundEmailCreate: outboundEmailCreateSpec,
  reminderTemplateUpdate: reminderTemplateUpdateSpec,
  reminderTemplateConfirm: reminderTemplateConfirmSpec,
  paymentReminderPrepare: paymentReminderPrepareSpec,
} as const;
