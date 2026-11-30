'use server';

// Server Actions del governo: arresto di emergenza, ripresa e modifiche della policy. Inoltrano all'API con il
// cookie del proprietario; ogni regola (motivo, evidenze, L3, versione attesa) la applica l'API con il Governor.
import type { EmergencyStopResponse, PolicyResponse, PolicyVersionResponse } from '@iconweave/contracts';
import { apiGet, apiSend } from '../../lib/api-data';
import { prepare, type FormSpec } from '../../lib/crm-forms';
import { type FormState, formError, success } from '../../lib/form-state';
import {
  capabilityGrantSpec,
  capabilityReactivateSpec,
  capabilityRevokeSpec,
  capabilitySuspendSpec,
  dailyDecisionCapSpec,
  emergencyStopSpec,
  GOVERNANCE_CODE_FIELDS,
  versionConflictMessage,
} from '../../lib/governance-forms';
import { operationLabel } from '../../lib/governance-labels';
import { concurrentResearchCapSpec, dailyInitiativeCapSpec, dailyTaskProposalCapSpec } from '../../lib/initiative-forms';
import { refreshPages } from '../../lib/submit';

async function sendStop(path: string, form: FormData, done: string): Promise<FormState> {
  const prepared = prepare(emergencyStopSpec, form);
  if (!prepared.ok) return prepared.state;
  const result = await apiSend<EmergencyStopResponse>(path, 'POST', prepared.input, {
    fields: emergencyStopSpec.fields,
    codeFields: GOVERNANCE_CODE_FIELDS,
  });
  // Già attivo o già tolto (409): un'altra scheda ha cambiato lo stato; la pagina si ricarica con quello vero.
  if (!result.ok) {
    if (result.status === 409) refreshPages();
    return result.state;
  }
  refreshPages();
  return success(done);
}

/** Arresto di emergenza: blocca le nuove azioni, non annulla quelle già partite. */
export async function activateEmergencyStop(form: FormData): Promise<FormState> {
  return sendStop('/company/emergency-stop', form, 'Arresto di emergenza attivato: le nuove azioni degli agenti sono negate.');
}

/** Ripresa: decisione del proprietario, con motivo. */
export async function resumeEmergencyStop(form: FormData): Promise<FormState> {
  return sendStop('/company/emergency-stop/resume', form, 'Arresto di emergenza tolto: il Governor torna ad applicare la policy.');
}

const SPECS = {
  grant: capabilityGrantSpec,
  suspend: capabilitySuspendSpec,
  reactivate: capabilityReactivateSpec,
  revoke: capabilityRevokeSpec,
  dailyCap: dailyDecisionCapSpec,
  initiativeCap: dailyInitiativeCapSpec,
  researchCap: concurrentResearchCapSpec,
  taskProposalCap: dailyTaskProposalCapSpec,
} as const satisfies Record<string, FormSpec<unknown>>;

export type PolicyAction = keyof typeof SPECS;

const DONE: Record<PolicyAction, string> = {
  grant: 'Permesso concesso',
  suspend: 'Permesso sospeso',
  reactivate: 'Permesso riattivato',
  revoke: 'Permesso revocato',
  dailyCap: 'Tetto giornaliero delle richieste di consenso cambiato',
  initiativeCap: 'Tetto delle iniziative autonome al giorno cambiato',
  researchCap: 'Tetto delle iniziative di ricerca contemporanee cambiato',
  taskProposalCap: 'Tetto dei compiti proposti dal CEO al giorno cambiato',
};

/**
 * Modifica della policy con la versione letta dalla pagina. Se un'altra modifica è arrivata prima (409) la pagina
 * lo dice e si ricarica con la versione corrente: la modifica non è applicata e va ripensata su quella.
 */
export async function changePolicy(action: PolicyAction, form: FormData): Promise<FormState> {
  // La Server Action si può chiamare anche fuori dall'interfaccia: il comando deve essere uno di quelli noti.
  if (!Object.hasOwn(SPECS, action)) return formError('Operazione sulla policy non riconosciuta.');
  const spec = SPECS[action];
  const prepared = prepare(spec, form);
  if (!prepared.ok) return prepared.state;
  const result = await apiSend<PolicyVersionResponse>('/policy/changes', 'POST', prepared.input, {
    fields: spec.fields,
    codeFields: GOVERNANCE_CODE_FIELDS,
  });
  if (!result.ok) {
    if (result.code !== 'POLICY_VERSION_CONFLICT') return result.state;
    refreshPages();
    const current = await apiGet<PolicyResponse>('/policy');
    return formError(versionConflictMessage(current.kind === 'ok' ? current.data.version : null));
  }
  refreshPages();
  if (action === 'dailyCap') {
    return success(`${DONE[action]}: ${result.data.limits.dailyDecisionCap} al giorno. La policy è ora alla versione ${result.data.version}.`);
  }
  if (action === 'initiativeCap') {
    return success(`${DONE[action]}: ${result.data.limits.dailyInitiativeCap} al giorno. La policy è ora alla versione ${result.data.version}.`);
  }
  if (action === 'researchCap') {
    return success(`${DONE[action]}: ${result.data.limits.concurrentResearchCap} alla volta. La policy è ora alla versione ${result.data.version}.`);
  }
  if (action === 'taskProposalCap') {
    return success(`${DONE[action]}: ${result.data.limits.dailyTaskProposalCap} al giorno. La policy è ora alla versione ${result.data.version}.`);
  }
  const operation = operationLabel(String(form.get('operationType') ?? ''));
  return success(`${DONE[action]}: ${operation}. La policy è ora alla versione ${result.data.version}.`);
}
