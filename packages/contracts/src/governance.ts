import { z } from 'zod';
import { dateTimeSchema, idSchema, listQueryShape, optionalField, requiredText } from './common.js';

// ---------------------------------------------------------------------------------------------------------------
// Governo delle azioni: arresto di emergenza, policy a versioni con capability, agenti, audit e ledger.
// L'azienda e l'autore vengono sempre dalla sessione del proprietario, mai dal corpo della richiesta.
// Le regole (operazioni dichiarate, L3 mai concedibile, allentamento con evidenze) le applica il Governor:
// qui solo la forma delle richieste.
// ---------------------------------------------------------------------------------------------------------------

export const RISK_LEVELS = ['L0', 'L1', 'L2', 'L3'] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];
/** Livelli concedibili a una capability: L3 mai. */
export const GRANTABLE_LEVELS = ['L0', 'L1', 'L2'] as const;
export type GrantableLevel = (typeof GRANTABLE_LEVELS)[number];

export const LEDGER_STATUSES = ['PENDING', 'EXECUTING', 'COMPLETED', 'FAILED', 'UNKNOWN', 'RECONCILING', 'CANCELLED'] as const;
export type LedgerStatus = (typeof LEDGER_STATUSES)[number];

export const DECISION_OUTCOMES = ['ALLOW', 'REQUIRE_APPROVAL', 'DENY'] as const;
export type DecisionOutcome = (typeof DECISION_OUTCOMES)[number];

export const AUDIT_KINDS = [
  'governor_decision',
  'action_result',
  'reconciliation',
  'policy_changed',
  'policy_change_rejected',
  'emergency_stop_activated',
  'emergency_stop_released',
  'approval_requested',
  'approval_approved',
  'approval_rejected',
  'approval_revoked',
  'approval_consumed',
  'approval_expired',
  'approval_requeued',
] as const;
export type AuditKind = (typeof AUDIT_KINDS)[number];

const agentKeySchema = z.string().trim().regex(/^[a-z][a-z0-9_-]{1,39}$/, 'Chiave agente non valida');
const operationTypeSchema = z
  .string()
  .trim()
  .regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/, 'Tipo di operazione non valido (per esempio mail.message.send)');
const recipientPatternSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^([^@\s]+)?@[^@\s]+\.[^@\s]+$/, 'Destinatario: indirizzo (nome@dominio) o dominio (@dominio)');

/** Arresto di emergenza o ripresa: il motivo è obbligatorio e finisce nell'audit. */
export const emergencyStopSchema = z.strictObject({ reason: requiredText(1000) });
export type EmergencyStopRequest = z.output<typeof emergencyStopSchema>;
export type EmergencyStopInput = z.input<typeof emergencyStopSchema>;

export const capabilityGrantSchema = z.strictObject({
  agentKey: agentKeySchema,
  operationType: operationTypeSchema,
  maxLevel: z.enum(GRANTABLE_LEVELS, 'Livello concedibile: L0, L1 o L2 (L3 mai)'),
  /** `null` = nessun vincolo; lista vuota = nessuna risorsa. */
  allowedResources: z.array(requiredText(200)).max(50, 'Al massimo 50 risorse').nullable(),
  allowedRecipients: z.array(recipientPatternSchema).max(50, 'Al massimo 50 destinatari').nullable(),
  /** Tetto del costo dichiarato per singola azione, in centesimi. */
  maxCostCentsPerAction: z.number().int('Centesimi interi').min(0).max(100_000_000),
  expiresAt: dateTimeSchema.nullable(),
});

const capabilityRef = { agentKey: agentKeySchema, operationType: operationTypeSchema };

export const policyCommandSchema = z.discriminatedUnion(
  'kind',
  [
    z.strictObject({ kind: z.literal('grant'), capability: capabilityGrantSchema }),
    z.strictObject({ kind: z.literal('suspend'), ...capabilityRef, reason: requiredText(1000) }),
    z.strictObject({ kind: z.literal('reactivate'), ...capabilityRef }),
    z.strictObject({ kind: z.literal('revoke'), ...capabilityRef }),
  ],
  { error: 'Comando non valido: grant, suspend, reactivate o revoke' },
);

/**
 * Modifica della policy con compare-and-set: `expectedVersion` è la versione letta. Se nel frattempo è cambiata la
 * richiesta è rifiutata (409). L'allentamento (concedere, allargare, riattivare) richiede le evidenze.
 */
export const policyChangeSchema = z.strictObject({
  expectedVersion: z.number().int().min(0, 'Versione non valida'),
  command: policyCommandSchema,
  reason: requiredText(1000),
  evidence: optionalField(z.string().max(4000, 'Al massimo 4000 caratteri')),
});
export type PolicyChangeRequest = z.output<typeof policyChangeSchema>;
export type PolicyChangeInput = z.input<typeof policyChangeSchema>;

const pageShape = { limit: listQueryShape.limit, offset: listQueryShape.offset };

export const policyHistoryQuerySchema = z.strictObject(pageShape);
export type PolicyHistoryQuery = z.output<typeof policyHistoryQuerySchema>;

export const auditListQuerySchema = z.strictObject({
  ...pageShape,
  kind: z.enum(AUDIT_KINDS, 'Tipo di evento non valido').optional(),
  outcome: z.enum(DECISION_OUTCOMES, 'Esito non valido: ALLOW, REQUIRE_APPROVAL o DENY').optional(),
  ruleCode: z.string().trim().regex(/^[A-Z0-9_]{1,60}$/, 'Codice di regola non valido').optional(),
  agentKey: agentKeySchema.optional(),
  operationType: operationTypeSchema.optional(),
  ledgerId: idSchema.optional(),
});
export type AuditListQuery = z.output<typeof auditListQuerySchema>;

export const ledgerListQuerySchema = z.strictObject({
  ...pageShape,
  status: z.enum(LEDGER_STATUSES, 'Stato non valido').optional(),
  operationType: operationTypeSchema.optional(),
  agentKey: agentKeySchema.optional(),
});
export type LedgerListQuery = z.output<typeof ledgerListQuerySchema>;

// ---------------------------------------------------------------------------------------------------------------
// Risposte
// ---------------------------------------------------------------------------------------------------------------

export interface EmergencyStopResponse {
  active: boolean;
  lastChangeReason: string | null;
  changedBy: string | null;
  changedAt: string | null;
  /** Azioni con esito da chiarire (EXECUTING, UNKNOWN, RECONCILING): da riconciliare prima della ripresa. */
  uncertainActions: number;
}

export interface CapabilityResponse {
  agentKey: string;
  operationType: string;
  maxLevel: GrantableLevel;
  allowedResources: string[] | null;
  allowedRecipients: string[] | null;
  maxCostCentsPerAction: number;
  expiresAt: string | null;
  suspension: { reason: string; at: string } | null;
}

/** Policy vigente; versione 0 = nessuna versione salvata, nessuna capability. */
export interface PolicyResponse {
  version: number;
  capabilities: CapabilityResponse[];
}

export interface PolicyVersionResponse {
  version: number;
  capabilities: CapabilityResponse[];
  changeKind: 'loosening' | 'restriction';
  actorKind: 'owner' | 'agent';
  actorUserId: string | null;
  actorAgentKey: string | null;
  reason: string;
  evidence: string | null;
  changes: string[];
  createdAt: string;
}

export interface AgentResponse {
  id: string;
  key: string;
  name: string;
  active: boolean;
  createdAt: string;
}

export interface AuditEventResponse {
  id: string;
  kind: AuditKind;
  actorKind: 'owner' | 'agent' | 'system';
  actorUserId: string | null;
  agentKey: string | null;
  operationType: string | null;
  riskLevel: RiskLevel | null;
  outcome: DecisionOutcome | null;
  ruleCode: string | null;
  payloadHash: string | null;
  policyVersion: number | null;
  logicalActionId: string | null;
  ledgerId: string | null;
  /** Richiesta di consenso collegata all'evento (eventi del consenso e decisioni su un'azione L2), se c'è. */
  approvalId: string | null;
  reason: string | null;
  details: Record<string, unknown>;
  createdAt: string;
}

export interface LedgerEntryResponse {
  id: string;
  logicalActionId: string;
  idempotencyKey: string;
  operationType: string;
  provider: string;
  agentKey: string;
  taskId: string | null;
  payload: Record<string, unknown>;
  payloadHash: string;
  riskLevel: RiskLevel;
  policyVersion: number;
  approvalId: string | null;
  status: LedgerStatus;
  attemptCount: number;
  leaseExpiresAt: string | null;
  remoteOperationId: string | null;
  result: unknown;
  costCents: number | null;
  lastError: string | null;
  reconciliationEvidence: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
}
