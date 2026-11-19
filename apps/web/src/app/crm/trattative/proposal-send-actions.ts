'use server';

// Server Action di «Prepara l'invio» di una versione dell'offerta: inoltra all'API con il cookie del proprietario solo la
// versione e il destinatario scelto (oggetto e testo li compone l'API dal contenuto della versione). Non invia nulla:
// nasce la richiesta di consenso L2 sul testo esatto e la versione passa «In approvazione»; parte solo dopo
// l'approvazione, dal worker. L'API resta l'autorità su destinatario, contenuto, stato della versione e permessi.
import type { OutboundEmailCreateResponse } from '@iconweave/contracts';
import { redirect } from 'next/navigation';
import { type FormState } from '../../../lib/form-state';
import { outboundEmailField, proposalEmailCreateSpec } from '../../../lib/outbound-email-forms';
import { isUuid } from '../../../lib/outbound-email-labels';
import { refreshPages, segment, submitForm } from '../../../lib/submit';

/**
 * Riuscita ⇒ la scheda della richiesta di consenso con l'esito che lo ripete. Negata dal Governor ⇒ il messaggio in
 * cima al modulo con la regola. Una email già in attesa per la versione (409) o una versione non più in bozza ⇒ la
 * scheda della trattativa, ricaricata, che lo dice in parole; senza ritentare.
 */
export async function createProposalEmail(opportunityId: string, form: FormData): Promise<FormState> {
  if (!isUuid(opportunityId)) return { status: 'error', formError: 'Trattativa non valida.', fieldErrors: {} };
  const back = `/crm/trattative/${segment(opportunityId)}`;
  const result = await submitForm<OutboundEmailCreateResponse>(proposalEmailCreateSpec, form, '/outbound-emails/proposal', 'POST', outboundEmailField);
  if (!result.ok) {
    if (result.code === 'OUTBOUND_EMAIL_DENIED') {
      const state: FormState = { ...result.state, errorCode: result.code };
      if (result.ruleCode !== undefined) state.ruleCode = result.ruleCode;
      return state;
    }
    if (result.status === 409 && result.code === 'PROPOSAL_SEND_PENDING') {
      refreshPages();
      redirect(`${back}?esito=invio-in-attesa`);
    }
    // Contenuto non più componibile: il messaggio dell'API in cima; la pagina si ricarica con i blocchi aggiornati.
    if (result.code === 'PROPOSAL_NOT_SENDABLE') refreshPages();
    return result.state;
  }
  refreshPages();
  redirect(`/approvazioni/${segment(result.data.approvalId)}?esito=email-preparata`);
}
