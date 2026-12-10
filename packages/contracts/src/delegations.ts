import { z } from 'zod';
import { dateTimeSchema, idSchema, listQueryShape, type ListResponse } from './common.js';
import type { GateKeyValue } from './gates.js';

// Deleghe a gradi (puntata 80): copie delle liste chiuse e dei limiti di `delegation-rules.ts` (core) e
// `delegation.ts` (governor), controllate da una prova; forma delle richieste (i cambi passano da `POST /policy/changes`) e
// risposte di `GET /delegations`, `GET /delegations/uses` e della delega di un compito. I valori proposti servono solo a
// precompilare il modulo: non sono approvati e non si applicano mai da soli. Importi in centesimi di euro.

export const DELEGATION_ACTIVITY_VALUES = ['task.open', 'initiative.draft', 'research.start'] as const;
export type DelegationActivityValue = (typeof DELEGATION_ACTIVITY_VALUES)[number];
export const DELEGATION_GRADE_VALUES = ['B', 'C', 'D'] as const;
export type DelegationGradeValue = (typeof DELEGATION_GRADE_VALUES)[number];
export const DELEGATION_TARGET_AGENT_VALUES = ['cfo', 'cmo', 'cto', 'rnd'] as const;
export type DelegationTargetAgentValue = (typeof DELEGATION_TARGET_AGENT_VALUES)[number];
export const DELEGATION_GATE_STATE_VALUES = ['ok', 'no_decision', 'no_go', 'review_overdue', 'delegation_ended'] as const;
export type DelegationGateStateValue = (typeof DELEGATION_GATE_STATE_VALUES)[number];

export const DELEGATION_MAX_DAYS_VALUE = 30;
export const DELEGATION_BOUND_VALUES = {
  maxPerDay: { min: 1, max: 5 },
  maxCostCentsPerTask: { min: 1, max: 1_000 },
  plafondCents: { min: 1, max: 10_000 },
  stopAfterCancelled: { min: 1, max: 5 },
} as const;
/** Valori proposti per il modulo: non approvati, mai applicati da soli. */
export const DELEGATION_PROPOSED_VALUES = {
  maxPerDay: 1,
  maxCostCentsPerTask: 200,
  plafondCents: 1_000,
  heartbeatAllowed: false,
  durationDays: 14,
  stopAfterCancelled: 2,
} as const;

/** Perché un uso è negato, nell'ordine in cui si controlla. */
export const DELEGATION_DENY_CODE_VALUES = [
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
export type DelegationDenyCodeValue = (typeof DELEGATION_DENY_CODE_VALUES)[number];
export const DELEGATION_USE_CODE_VALUES = ['DELEGATION_ALLOWED', ...DELEGATION_DENY_CODE_VALUES] as const;
export type DelegationUseCodeValue = (typeof DELEGATION_USE_CODE_VALUES)[number];

/** Perché una delega della policy non vale adesso. */
export const DELEGATION_INVALID_CODE_VALUES = [
  'DELEGATION_MISSING',
  'DELEGATION_SUSPENDED',
  'DELEGATION_EXPIRED',
  'GATE_MISSING',
  'STOP_RULE_REACHED',
] as const;
export type DelegationInvalidCodeValue = (typeof DELEGATION_INVALID_CODE_VALUES)[number];
/** Perché il battito non tocca un compito aperto con una delega, finché il proprietario non lo prende in carico. */
export const DELEGATION_HOLD_CODE_VALUES = [...DELEGATION_INVALID_CODE_VALUES, 'AGENT_OUT_OF_SCOPE', 'HEARTBEAT_NOT_ALLOWED'] as const;
export type DelegationHoldCodeValue = (typeof DELEGATION_HOLD_CODE_VALUES)[number];

/** Rifiuti di `POST /policy/changes` che riguardano le deleghe (gli altri sono quelli di sempre della policy). */
export const DELEGATION_POLICY_ERROR_CODES = [
  'DELEGATION_NOT_FOUND',
  'DELEGATION_EXISTS',
  'DELEGATION_ACTIVITY_UNAVAILABLE',
  'DELEGATION_AGENT_NOT_ALLOWED',
  'DELEGATION_EXPIRY_INVALID',
  'DELEGATION_STOP_RULE_LOCKED',
  'DELEGATION_GATE_MISSING',
] as const;
export type DelegationPolicyErrorCode = (typeof DELEGATION_POLICY_ERROR_CODES)[number];

// ---------------------------------------------------------------------------------------------------------------
// Richieste
// ---------------------------------------------------------------------------------------------------------------

const bounded = (field: keyof typeof DELEGATION_BOUND_VALUES) => {
  const { min, max } = DELEGATION_BOUND_VALUES[field];
  return z.number('Numero intero').int('Numero intero').min(min, `Almeno ${min}`).max(max, `Al massimo ${max}`);
};

const limitsShape = {
  targetAgents: z
    .array(z.enum(DELEGATION_TARGET_AGENT_VALUES, 'Agente non ammesso: cfo, cmo, cto o rnd, mai il CEO'))
    .min(1, 'Scegli almeno un agente')
    .refine((list) => new Set(list).size === list.length, 'Agente ripetuto'),
  maxPerDay: bounded('maxPerDay'),
  maxCostCentsPerTask: bounded('maxCostCentsPerTask'),
  plafondCents: bounded('plafondCents'),
  heartbeatAllowed: z.boolean('Battito: sì o no'),
  expiresAt: dateTimeSchema,
  stopAfterCancelled: bounded('stopAfterCancelled'),
};

/** Ciò che il proprietario sceglie concedendo: identificativo e istante li mette il server. */
export const delegationGrantSchema = z
  .strictObject({
    agentKey: z.string().trim().min(1, 'Agente obbligatorio').max(40),
    activity: z.enum(DELEGATION_ACTIVITY_VALUES, 'Attività non valida'),
    ...limitsShape,
  })
  .refine((value) => value.plafondCents >= value.maxCostCentsPerTask, {
    path: ['plafondCents'],
    message: 'Il plafond non è più basso del tetto di un compito',
  });

export const delegationChangesSchema = z
  .strictObject(limitsShape)
  .partial()
  .refine((value) => Object.values(value).some((item) => item !== undefined), 'Indica almeno un aspetto da cambiare');

export const delegationUseListQuerySchema = z.strictObject({
  limit: listQueryShape.limit,
  offset: listQueryShape.offset,
  outcome: z.enum(['allowed', 'denied'], 'Esito non valido: allowed o denied').optional(),
  code: z.enum(DELEGATION_USE_CODE_VALUES, 'Codice non valido').optional(),
  delegationId: idSchema.optional(),
});
export type DelegationUseListQuery = z.output<typeof delegationUseListQuerySchema>;

/** Presa in carico di un compito aperto con una delega: irreversibile. */
export const agentTaskTakeOverSchema = z.strictObject({
  expectedVersion: z.number('Versione non valida').int('Versione non valida').min(1, 'Versione non valida'),
});
export type AgentTaskTakeOverRequest = z.output<typeof agentTaskTakeOverSchema>;

// ---------------------------------------------------------------------------------------------------------------
// Risposte
// ---------------------------------------------------------------------------------------------------------------

/** La delega come è scritta nella policy. */
export interface DelegationResponse {
  id: string;
  agentKey: string;
  activity: DelegationActivityValue;
  targetAgents: string[];
  maxPerDay: number;
  maxCostCentsPerTask: number;
  plafondCents: number;
  heartbeatAllowed: boolean;
  grantedAt: string;
  expiresAt: string;
  stopAfterCancelled: number;
  suspension: { reason: string; at: string } | null;
}

/** Delega in vigore con stato e conteggi calcolati adesso, mai salvati. */
export interface DelegationStateResponse extends DelegationResponse {
  grade: DelegationGradeValue;
  /** Null = vale adesso. */
  invalid: DelegationInvalidCodeValue | null;
  missingGates: GateKeyValue[];
  /**
   * Perché adesso il CEO non aprirebbe nemmeno un compito in regola (arresto, delega non valida, quantità del giorno,
   * plafond); null = ne aprirebbe uno.
   */
  nextUseBlockedBy: DelegationDenyCodeValue | null;
  usage: {
    /** Aperture di oggi (Europe/Rome) e quante ne restano. */
    openedToday: number;
    remainingToday: number;
    /** Somma dei tetti impegnati, mai liberata, e ciò che resta del plafond. */
    committedCents: number;
    residualCents: number;
    /** Compiti aperti in tutto e, di questi, annullati. */
    opened: number;
    cancelled: number;
    /** Annullamenti che mancano all'arresto definitivo (0 = ferma per sempre). */
    cancelledBeforeStop: number;
  };
}

export interface DelegationGateResponse {
  gateKey: GateKeyValue;
  state: DelegationGateStateValue;
  /** Ultimo verbale, se c'è. */
  decision: string | null;
  version: number | null;
  reviewOn: string | null;
  /** «Delega fino a» firmata nel verbale (il giorno stesso vale ancora); null = nessun limite o nessun verbale. */
  delegationUntil: string | null;
}

export interface DelegationActivityResponse {
  key: DelegationActivityValue;
  grade: DelegationGradeValue;
  /** Falso: dichiarata, non realizzata, mai concedibile. */
  available: boolean;
  gates: DelegationGateResponse[];
  gatesOk: boolean;
}

/** Compiti fermi mostrati al più in `heldTasks.items`. */
export const DELEGATION_HELD_TASKS_MAX = 20;

/** Compito aperto con una delega, non concluso e non preso in carico, che adesso il battito non tocca. */
export interface DelegationHeldTaskResponse {
  id: string;
  title: string;
  agentKey: string;
  hold: DelegationHoldCodeValue;
  usedAt: string;
}

export interface DelegationsResponse {
  /** Da mandare come `expectedVersion` a `POST /policy/changes`. */
  policyVersion: number;
  /** Falso: la policy in vigore non è leggibile, nessuna delega vale. */
  policyValid: boolean;
  emergencyStop: boolean;
  evaluatedAt: string;
  activities: DelegationActivityResponse[];
  delegations: DelegationStateResponse[];
  /** Compiti fermi in attesa della presa in carico: quanti in tutto e i più recenti (anche di una delega revocata). */
  heldTasks: { count: number; items: DelegationHeldTaskResponse[] };
  bounds: typeof DELEGATION_BOUND_VALUES;
  maxDays: number;
  /** Proposti, non approvati, mai applicati da soli. */
  proposed: typeof DELEGATION_PROPOSED_VALUES;
}

export interface DelegationUseResponse {
  id: string;
  delegationId: string | null;
  policyVersion: number;
  activity: DelegationActivityValue;
  agentKey: string;
  targetAgentKey: string;
  reportId: string;
  task: { id: string; title: string; status: string };
  outcome: 'allowed' | 'denied';
  code: DelegationUseCodeValue;
  committedCents: number;
  usedAt: string;
  /** Quando il proprietario ha preso in carico il compito, se l'ha fatto. */
  takenOverAt: string | null;
}
export type DelegationUseListResponse = ListResponse<DelegationUseResponse>;

/** Che cosa la delega ha deciso su un compito proposto dal CEO (elenco e scheda dei compiti). */
export interface AgentTaskDelegationResponse {
  useId: string;
  delegationId: string | null;
  policyVersion: number;
  outcome: 'allowed' | 'denied';
  code: DelegationUseCodeValue;
  committedCents: number;
  usedAt: string;
  /** Solo per un compito aperto con la delega e non preso in carico: perché il battito non lo tocca adesso. */
  hold: DelegationHoldCodeValue | null;
  takenOver: { by: string; at: string } | null;
  /** Aperto con la delega, non concluso e non ancora preso in carico. */
  canTakeOver: boolean;
}
