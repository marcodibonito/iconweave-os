'use server';

// Server Actions della posta: inoltrano all'API con il cookie del proprietario. La lettura la esegue il worker, tramite
// il Governor e il Tool Gateway: qui si chiede soltanto di accodarla. Accettare o scartare un candidato è una
// decisione del proprietario, che non si ripete.
import type { MailCandidateAcceptResponse, MailCandidateResponse, MailEnqueueResponse } from '@iconweave/contracts';
import { redirect } from 'next/navigation';
import { apiSend } from '../../lib/api-data';
import { type FormState, success } from '../../lib/form-state';
import { mailCandidateAcceptSpec, mailCandidateDiscardSpec } from '../../lib/mail-forms';
import { refreshPages, segment, submitForm } from '../../lib/submit';

/** «Leggi ora»: le due letture (commerciale e amministrativa), ognuna con il suo agente e i suoi permessi. */
export async function startMailRead(): Promise<FormState> {
  const result = await apiSend<MailEnqueueResponse>('/mail/imports', 'POST', {}, { fields: [] });
  if (!result.ok) return result.state;
  refreshPages();
  const already = result.data.runs.filter((item) => item.alreadyActive).length;
  if (already === result.data.runs.length) {
    return success('Le letture erano già in coda o in corso: non ne sono state aggiunte altre. Lo stato si aggiorna da sé.');
  }
  return success(
    already > 0
      ? 'Lettura in coda; un’altra era già in coda o in corso. Le esegue il worker: lo stato si aggiorna da sé.'
      : 'Letture in coda: le esegue il worker. Lo stato si aggiorna da sé; se il worker non è avviato, restano in coda.',
  );
}

/** Accettazione: nasce il lead (origine email) e si apre la sua scheda nel CRM. */
export async function acceptCandidate(id: string, form: FormData): Promise<FormState> {
  const result = await submitForm<MailCandidateAcceptResponse>(mailCandidateAcceptSpec, form, `/mail/candidates/${segment(id)}/accept`, 'POST');
  if (!result.ok) return result.state;
  refreshPages();
  redirect(`/crm/lead/${segment(result.data.lead.id)}?esito=da-posta`);
}

export async function discardCandidate(id: string, form: FormData): Promise<FormState> {
  const result = await submitForm<MailCandidateResponse>(mailCandidateDiscardSpec, form, `/mail/candidates/${segment(id)}/discard`, 'POST');
  if (!result.ok) return result.state;
  refreshPages();
  return success('Candidato scartato.');
}
