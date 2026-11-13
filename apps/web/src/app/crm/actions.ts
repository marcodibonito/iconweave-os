'use server';

// Server Actions di lead, trattative e offerte: inoltrano all'API con il cookie del proprietario.
// Nessuna azione verso l'esterno: "inviata" registra un invio già fatto dal proprietario.
import {
  type LeadConvertResponse,
  type LeadResponse,
  type OpportunityResponse,
  PROPOSAL_STATUSES,
  type ProposalResponse,
  type ProposalStatus,
} from '@iconweave/contracts';
import { redirect } from 'next/navigation';
import { apiSend } from '../../lib/api-data';
import {
  convertFieldName,
  leadConvertSpec,
  leadCreateSpec,
  leadDiscardSpec,
  leadStatusSpec,
  leadUpdateSpec,
  opportunityCloseSpec,
  opportunityCreateSpec,
  opportunityUpdateSpec,
  proposalCreateSpec,
  text,
} from '../../lib/crm-forms';
import { PROPOSAL_STATUS } from '../../lib/crm-labels';
import { type FormState, formError, success } from '../../lib/form-state';
import { refreshPages, segment, submitForm } from '../../lib/submit';

// ——— Lead ———

export async function createLead(form: FormData): Promise<FormState> {
  const result = await submitForm<LeadResponse>(leadCreateSpec, form, '/leads', 'POST');
  if (!result.ok) return result.state;
  refreshPages();
  redirect(`/crm/lead/${segment(result.data.id)}?esito=creato`);
}

export async function updateLead(id: string, form: FormData): Promise<FormState> {
  const result = await submitForm<LeadResponse>(leadUpdateSpec, form, `/leads/${segment(id)}`, 'PATCH');
  if (!result.ok) return result.state;
  refreshPages();
  redirect(`/crm/lead/${segment(id)}?esito=salvato`);
}

/** Qualifica: cambio di stato tra nuovo, in qualifica e qualificato. */
export async function setLeadStatus(id: string, form: FormData): Promise<FormState> {
  const result = await submitForm<LeadResponse>(leadStatusSpec, form, `/leads/${segment(id)}`, 'PATCH');
  if (!result.ok) return result.state;
  refreshPages();
  return success('Stato del lead aggiornato.');
}

export async function discardLead(id: string, form: FormData): Promise<FormState> {
  const result = await submitForm<LeadResponse>(leadDiscardSpec, form, `/leads/${segment(id)}/discard`, 'POST');
  if (!result.ok) return result.state;
  refreshPages();
  return success('Lead scartato.');
}

/** Conversione: al termine si apre la trattativa creata, altrimenti il cliente. */
export async function convertLead(id: string, form: FormData): Promise<FormState> {
  const mode = text(form, 'mode') === 'existing' ? 'existing' : 'new';
  const result = await submitForm<LeadConvertResponse>(leadConvertSpec, form, `/leads/${segment(id)}/convert`, 'POST', (field) =>
    convertFieldName(field, mode),
  );
  if (!result.ok) return result.state;
  refreshPages();
  const { client, opportunity } = result.data;
  redirect(
    opportunity
      ? `/crm/trattative/${segment(opportunity.id)}?esito=convertito`
      : `/clienti/${segment(client.id)}?esito=convertito`,
  );
}

// ——— Trattative ———

export async function createOpportunity(form: FormData): Promise<FormState> {
  const result = await submitForm<OpportunityResponse>(opportunityCreateSpec, form, '/opportunities', 'POST');
  if (!result.ok) return result.state;
  refreshPages();
  redirect(`/crm/trattative/${segment(result.data.id)}?esito=creato`);
}

export async function updateOpportunity(id: string, form: FormData): Promise<FormState> {
  const result = await submitForm<OpportunityResponse>(opportunityUpdateSpec, form, `/opportunities/${segment(id)}`, 'PATCH');
  if (!result.ok) return result.state;
  refreshPages();
  redirect(`/crm/trattative/${segment(id)}?esito=salvato`);
}

/** Chiusura come vinta o persa (con il motivo): l'esito arriva dal modulo. */
export async function closeOpportunity(id: string, form: FormData): Promise<FormState> {
  const result = await submitForm<OpportunityResponse>(opportunityCloseSpec, form, `/opportunities/${segment(id)}/close`, 'POST');
  if (!result.ok) return result.state;
  refreshPages();
  return success(result.data.stage === 'won' ? 'Trattativa chiusa come vinta.' : 'Trattativa chiusa come persa.');
}

// ——— Offerte ———

export async function addProposal(opportunityId: string, form: FormData): Promise<FormState> {
  const result = await submitForm<ProposalResponse>(
    proposalCreateSpec,
    form,
    `/opportunities/${segment(opportunityId)}/proposals`,
    'POST',
  );
  if (!result.ok) return result.state;
  refreshPages();
  return success(`Versione ${result.data.version} dell'offerta creata come bozza.`);
}

/**
 * Cambio di stato dell'offerta. Lo stato arriva legato al pulsante (non dal modulo); quali cambi sono ammessi lo
 * decide l'API secondo `PROPOSAL_TRANSITIONS`.
 */
export async function setProposalStatus(opportunityId: string, proposalId: string, status: string): Promise<FormState> {
  if (!(PROPOSAL_STATUSES as readonly string[]).includes(status)) return formError("Stato dell'offerta non valido.");
  const result = await apiSend<ProposalResponse>(
    `/opportunities/${segment(opportunityId)}/proposals/${segment(proposalId)}/status`,
    'PATCH',
    { status },
    { fields: [] },
  );
  if (!result.ok) return result.state;
  refreshPages();
  return success(`Offerta v${result.data.version}: ${PROPOSAL_STATUS[status as ProposalStatus].label.toLowerCase()}.`);
}
