'use server';

// Server Actions dei modelli per agente: assegnazione (con la forzatura della classe dei dati), catalogo, revoca e
// rinnovo delle forzature. Inoltrano all'API con il cookie del proprietario dopo il controllo con gli schemi di
// @iconweave/contracts. Classe dei dati, regione e violazioni le calcola l'API; nessuna di queste azioni chiama un modello.
import {
  AGENT_BUDGET_VERSION_CONFLICT,
  type AgentBudgetsResponse,
  isAgentBudgetAgentKeyValue,
  MODEL_ASSIGNMENT_VERSION_CONFLICT,
  MODEL_BUDGET_VERSION_CONFLICT,
  MODEL_CATALOG_VERSION_CONFLICT,
  MODEL_DATA_CLASS_VIOLATION,
  MODEL_FORCE_MISMATCH,
  MODEL_OVERRIDE_ALREADY_REVOKED,
  MODEL_OVERRIDE_NOT_RENEWABLE,
  type ModelAssignmentUpdateResponse,
  type ModelBudgetResponse,
  type ModelCatalogEntryResponse,
  type ModelCatalogUpdateResponse,
  type ModelOverrideResponse,
} from '@iconweave/contracts';
import { redirect } from 'next/navigation';
import { agentBudgetSpec } from '../../../lib/agent-budget-forms';
import { apiSend } from '../../../lib/api-data';
import { prepare } from '../../../lib/crm-forms';
import { type FormState, formError } from '../../../lib/form-state';
import {
  type AssignmentResult,
  isModelAgentKey,
  modelAssignmentSpec,
  modelBudgetSpec,
  modelCatalogActiveSpec,
  modelCatalogCreateSpec,
  modelCatalogUpdateSpec,
  modelOverrideRenewSpec,
  modelOverrideRevokeSpec,
  readViolations,
} from '../../../lib/model-forms';
import { refreshPages, segment } from '../../../lib/submit';

const BASE = '/impostazioni/modelli';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Cambio di modello: salvato o in conflitto di versione ⇒ la pagina si ricarica; altrimenti `AssignmentResult`. */
export async function saveModelAssignment(agentKey: string, form: FormData): Promise<AssignmentResult> {
  if (!isModelAgentKey(agentKey)) return { kind: 'state', state: formError('Agente non riconosciuto.') };
  const prepared = prepare(modelAssignmentSpec, form);
  if (!prepared.ok) return { kind: 'state', state: prepared.state };
  const forced = prepared.input.force !== undefined;
  const result = await apiSend<ModelAssignmentUpdateResponse>(`/models/assignments/${segment(agentKey)}`, 'PUT', prepared.input, {
    fields: modelAssignmentSpec.fields,
  });
  const anchor = `#agente-${agentKey}`;
  if (!result.ok) {
    if (result.code === MODEL_DATA_CLASS_VIOLATION || result.code === MODEL_FORCE_MISMATCH) {
      const violations = readViolations(result.body);
      // Senza un elenco leggibile non si può chiedere una conferma esatta: si dice il messaggio dell'API.
      if (violations === null) return { kind: 'state', state: result.state };
      return { kind: 'violations', violations, mismatch: result.code === MODEL_FORCE_MISMATCH };
    }
    if (result.code !== MODEL_ASSIGNMENT_VERSION_CONFLICT) return { kind: 'state', state: result.state };
    refreshPages();
    redirect(`${BASE}?esito=assegnazione-in-conflitto${anchor}`);
  }
  refreshPages();
  redirect(`${BASE}?esito=${forced ? 'assegnazione-forzata' : 'assegnazione-salvata'}${anchor}`);
}

// ——— Catalogo ———

export async function createCatalogEntry(form: FormData): Promise<FormState> {
  const prepared = prepare(modelCatalogCreateSpec, form);
  if (!prepared.ok) return prepared.state;
  const result = await apiSend<ModelCatalogEntryResponse>('/models/catalog', 'POST', prepared.input, { fields: modelCatalogCreateSpec.fields });
  if (!result.ok) return result.state;
  refreshPages();
  redirect(`${BASE}/catalogo/${segment(result.data.id)}?esito=voce-creata`);
}

async function patchEntry(id: string, body: unknown, fields: readonly string[], done: string): Promise<FormState> {
  const href = `${BASE}/catalogo/${segment(id)}`;
  const result = await apiSend<ModelCatalogUpdateResponse>(`/models/catalog/${segment(id)}`, 'PATCH', body, { fields });
  if (!result.ok) {
    if (result.code !== MODEL_CATALOG_VERSION_CONFLICT) return result.state;
    refreshPages();
    redirect(`${href}?esito=voce-in-conflitto`);
  }
  refreshPages();
  redirect(`${href}?esito=${done}`);
}

export async function updateCatalogEntry(id: string, form: FormData): Promise<FormState> {
  if (!UUID.test(id)) return formError('Voce del catalogo non riconosciuta.');
  const prepared = prepare(modelCatalogUpdateSpec, form);
  if (!prepared.ok) return prepared.state;
  return patchEntry(id, prepared.input, modelCatalogUpdateSpec.fields, 'voce-salvata');
}

export async function setCatalogEntryActive(id: string, form: FormData): Promise<FormState> {
  if (!UUID.test(id)) return formError('Voce del catalogo non riconosciuta.');
  const prepared = prepare(modelCatalogActiveSpec, form);
  if (!prepared.ok) return prepared.state;
  return patchEntry(id, prepared.input, modelCatalogActiveSpec.fields, prepared.input.active ? 'voce-riattivata' : 'voce-disattivata');
}

// ——— Forzature ———

/** Dopo revoca o rinnovo si torna all'elenco da cui si è partiti (solo indirizzi interni delle forzature). */
function backTo(form: FormData): string {
  const value = form.get('back');
  return typeof value === 'string' && /^\/impostazioni\/modelli(\/forzature)?(\?[A-Za-z0-9=&_%-]*)?$/.test(value) ? value : `${BASE}/forzature`;
}

const withOutcome = (href: string, outcome: string): string => {
  const [path, query = ''] = href.split('?');
  const params = new URLSearchParams(query);
  params.set('esito', outcome);
  return `${path}?${params.toString()}`;
};

export async function revokeModelOverride(id: string, form: FormData): Promise<FormState> {
  if (!UUID.test(id)) return formError('Forzatura non riconosciuta.');
  const prepared = prepare(modelOverrideRevokeSpec, form);
  if (!prepared.ok) return prepared.state;
  const result = await apiSend<ModelOverrideResponse>(`/models/overrides/${segment(id)}/revoke`, 'POST', prepared.input, { fields: modelOverrideRevokeSpec.fields });
  const back = backTo(form);
  if (!result.ok) {
    if (result.code !== MODEL_OVERRIDE_ALREADY_REVOKED) return result.state;
    refreshPages();
    redirect(withOutcome(back, 'forzatura-gia-revocata'));
  }
  refreshPages();
  redirect(withOutcome(back, 'forzatura-revocata'));
}

export async function renewModelOverride(id: string, form: FormData): Promise<FormState> {
  if (!UUID.test(id)) return formError('Forzatura non riconosciuta.');
  const prepared = prepare(modelOverrideRenewSpec, form);
  if (!prepared.ok) return prepared.state;
  const result = await apiSend<ModelOverrideResponse>(`/models/overrides/${segment(id)}/renew`, 'POST', prepared.input, { fields: modelOverrideRenewSpec.fields });
  const back = backTo(form);
  if (!result.ok) {
    if (result.code !== MODEL_OVERRIDE_NOT_RENEWABLE) return result.state;
    refreshPages();
    redirect(withOutcome(back, 'forzatura-non-rinnovabile'));
  }
  refreshPages();
  redirect(withOutcome(back, 'forzatura-rinnovata'));
}

// ——— Tetto di spesa ———

/**
 * Nuova versione del tetto di spesa (`PUT /models/budget`): salvata ⇒ la pagina della spesa si ricarica con l'esito;
 * versione cambiata nel frattempo ⇒ si ricarica e lo dice; valori incoerenti (422) ⇒ errore accanto al campo.
 */
export async function saveModelBudget(form: FormData): Promise<FormState> {
  const prepared = prepare(modelBudgetSpec, form);
  if (!prepared.ok) return prepared.state;
  const result = await apiSend<ModelBudgetResponse>('/models/budget', 'PUT', prepared.input, { fields: modelBudgetSpec.fields });
  if (!result.ok) {
    if (result.code !== MODEL_BUDGET_VERSION_CONFLICT) return result.state;
    refreshPages();
    redirect(`${BASE}/spesa?esito=tetto-in-conflitto`);
  }
  refreshPages();
  redirect(`${BASE}/spesa?esito=tetto-salvato`);
}

/**
 * Nuova versione del tetto di un agente (`PUT /models/budget/agents/{agente}`, puntata 86): salvata ⇒ la pagina della
 * spesa si ricarica con l'esito sulla sezione; versione cambiata nel frattempo ⇒ si ricarica e lo dice; valore oltre il
 * massimo (422) ⇒ errore accanto al campo.
 */
export async function saveAgentBudget(agentKey: string, form: FormData): Promise<FormState> {
  if (!isAgentBudgetAgentKeyValue(agentKey)) return formError('Agente non valido.');
  const prepared = prepare(agentBudgetSpec, form);
  if (!prepared.ok) return prepared.state;
  const result = await apiSend<AgentBudgetsResponse>(`/models/budget/agents/${agentKey}`, 'PUT', prepared.input, { fields: agentBudgetSpec.fields });
  if (!result.ok) {
    if (result.code !== AGENT_BUDGET_VERSION_CONFLICT) return result.state;
    refreshPages();
    redirect(`${BASE}/spesa?esito=tetto-agente-in-conflitto&agente=${agentKey}#tetto-agenti`);
  }
  refreshPages();
  redirect(`${BASE}/spesa?esito=tetto-agente-salvato&agente=${agentKey}#tetto-agenti`);
}
