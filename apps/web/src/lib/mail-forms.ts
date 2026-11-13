// Moduli della posta: accettazione e scarto di un candidato lead. Le regole sono quelle di @iconweave/contracts;
// qui si traduce il modulo HTML nel corpo della richiesta. Provato in mail-forms.test.ts.
import {
  type MailCandidateAcceptInput,
  mailCandidateAcceptSchema,
  type MailCandidateDiscardInput,
  mailCandidateDiscardSchema,
} from '@iconweave/contracts';
import { type FormSpec, text } from './crm-forms';

/** Accettazione: campi vuoti ⇒ l'API usa il nome del mittente e la base del contatto predefinita. */
export const mailCandidateAcceptSpec: FormSpec<MailCandidateAcceptInput> = {
  fields: ['contactName', 'companyName', 'legalBasis'],
  schema: mailCandidateAcceptSchema,
  read: (form) => ({
    contactName: text(form, 'contactName'),
    companyName: text(form, 'companyName'),
    legalBasis: text(form, 'legalBasis'),
  }),
};

/** Scarto, con motivo facoltativo. */
export const mailCandidateDiscardSpec: FormSpec<MailCandidateDiscardInput> = {
  fields: ['reason'],
  schema: mailCandidateDiscardSchema,
  read: (form) => ({ reason: text(form, 'reason') }),
};

export const MAIL_FORM_SPECS = {
  mailCandidateAccept: mailCandidateAcceptSpec,
  mailCandidateDiscard: mailCandidateDiscardSpec,
} as const;
