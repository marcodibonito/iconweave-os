import {
  type Delegation,
  type DelegationActivityKey,
  type DelegationGateDecision,
  delegationExpired,
  documentHasDelegations,
  findDelegationActivity,
  missingDelegationGates,
} from '@iconweave/core';
import { type PolicySnapshot, validatePolicyDocument } from './policy.js';

// Decisione su un uso di una delega (puntata 80): pura e deterministica, con i dati già letti da chi chiama nella stessa
// transazione e sotto i lock. Usa SOLO campi chiusi (agente, stato, conteggi, importi): mai il titolo, la descrizione o il
// motivo scritti dal modello, che quindi non possono cambiare l'esito (regole 1 e 11).

/** Codici di un uso, nell'ordine in cui si controllano: vale il primo che nega. */
export const DELEGATION_DENY_CODES = [
  'EMERGENCY_STOP',
  'POLICY_INVALID',
  'DELEGATION_MISSING',
  'DELEGATION_SUSPENDED',
  'DELEGATION_EXPIRED',
  'GATE_MISSING',
  'AGENT_OUT_OF_SCOPE',
  'CHECKS_FAILED',
  'STOP_RULE_REACHED',
  'DAILY_LIMIT_REACHED',
  'TASK_COST_EXCEEDED',
  'PLAFOND_EXCEEDED',
] as const;
export type DelegationDenyCode = (typeof DELEGATION_DENY_CODES)[number];
export const DELEGATION_ALLOWED_CODE = 'DELEGATION_ALLOWED';

/** Quanto la delega ha già usato (solo usi ammessi di quel preciso identificativo). */
export interface DelegationUsage {
  /** Aperture nel giorno di Roma dell'uso. */
  usedToday: number;
  /** Somma dei tetti impegnati, mai liberata. */
  committedCents: number;
  /** Compiti aperti con la delega e poi annullati. */
  cancelled: number;
}

export interface DelegationRequest {
  emergencyStop: boolean;
  policy: PolicySnapshot;
  /** Agente che userebbe la delega. */
  agentKey: string;
  activity: DelegationActivityKey;
  /** Agente a cui andrebbe il compito. */
  targetAgentKey: string;
  /** Controlli deterministici del rapporto tutti superati. */
  checksPassed: boolean;
  /** Tetto del compito da impegnare; null = quello della delega. */
  costCents: number | null;
  /** Ultimo verbale di ogni gate. */
  gates: readonly DelegationGateDecision[];
  usage: DelegationUsage;
  now: Date;
}

export type DelegationDecision =
  | { allowed: true; code: typeof DELEGATION_ALLOWED_CODE; delegation: Delegation; costCents: number }
  | { allowed: false; code: DelegationDenyCode; delegation: Delegation | null };

const isCount = (value: number) => Number.isSafeInteger(value) && value >= 0;

export function evaluateDelegation(request: DelegationRequest): DelegationDecision {
  const { policy, usage, now } = request;
  const deny = (code: DelegationDenyCode, delegation: Delegation | null = null): DelegationDecision => ({ allowed: false, code, delegation });
  const validation = validatePolicyDocument(policy.document);
  const found =
    validation.ok && documentHasDelegations(validation.document)
      ? (validation.document.delegations?.find((d) => d.agentKey === request.agentKey && d.activity === request.activity) ?? null)
      : null;
  if (request.emergencyStop) return deny('EMERGENCY_STOP', found);
  if (!validation.ok) return deny('POLICY_INVALID');
  const activity = findDelegationActivity(request.activity);
  if (!found || !activity?.available) return deny('DELEGATION_MISSING');
  if (found.suspension) return deny('DELEGATION_SUSPENDED', found);
  if (delegationExpired(found, now)) return deny('DELEGATION_EXPIRED', found);
  if (missingDelegationGates(activity, request.gates, now).length > 0) return deny('GATE_MISSING', found);
  if (!found.targetAgents.includes(request.targetAgentKey)) return deny('AGENT_OUT_OF_SCOPE', found);
  if (request.checksPassed !== true) return deny('CHECKS_FAILED', found);
  // Un conteggio illeggibile non si interpreta: vale come limite raggiunto.
  if (!isCount(usage.cancelled) || usage.cancelled >= found.stopAfterCancelled) return deny('STOP_RULE_REACHED', found);
  if (!isCount(usage.usedToday) || usage.usedToday >= found.maxPerDay) return deny('DAILY_LIMIT_REACHED', found);
  const costCents = request.costCents ?? found.maxCostCentsPerTask;
  if (!Number.isSafeInteger(costCents) || costCents <= 0 || costCents > found.maxCostCentsPerTask) return deny('TASK_COST_EXCEEDED', found);
  if (!isCount(usage.committedCents) || usage.committedCents + costCents > found.plafondCents) return deny('PLAFOND_EXCEEDED', found);
  return { allowed: true, code: DELEGATION_ALLOWED_CODE, delegation: found, costCents };
}
