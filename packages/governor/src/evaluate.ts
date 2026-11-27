import {
  CanonicalJsonError,
  compareLevels,
  findOperation,
  idempotencyKey,
  type JsonObject,
  LOGICAL_ACTION_ID_PATTERN,
  maxLevel,
  type OperationDefinition,
  payloadHash,
  type RiskLevel,
} from '@iconweave/core';
import { type ApprovalSnapshot, checkApproval } from './approval.js';
import { findCapability, type PolicySnapshot, validatePolicyDocument } from './policy.js';

/**
 * Azione proposta da un agente. Il livello non è un campo: lo decide il Governor.
 * Risorsa e destinatari si ricavano dal payload (coperto dall'hash), mai da campi a parte.
 */
export interface ActionRequest {
  organizationId: string;
  agentKey: string;
  /** Identità stabile dell'effetto: la stessa a ogni riconsegna. */
  logicalActionId: string;
  operationType: string;
  payload: JsonObject;
  /** Costo massimo dichiarato, in centesimi di euro. */
  maxCostCents: number;
  taskId?: string | null;
  /**
   * Consenso del proprietario da usare per un'azione L2. Da solo non autorizza nulla: il Governor confronta il consenso
   * caricato dal database (`GovernorInput.approval`) con l'azione. Su un'azione non L2 è rifiutato.
   */
  approvalId?: string | null;
}

const ACTION_KEYS = new Set([
  'organizationId',
  'agentKey',
  'logicalActionId',
  'operationType',
  'payload',
  'maxCostCents',
  'taskId',
  'approvalId',
]);

export interface AgentRecord {
  id: string;
  key: string;
  active: boolean;
}

export interface GovernorInput {
  /** L'azione come arriva: si valida qui, campo per campo. */
  action: unknown;
  /** Azienda in cui si valuta (dal contesto del Gateway, non dall'agente). */
  organizationId?: string;
  /** L'agente registrato con la chiave indicata nell'azione, oppure null. */
  agent: AgentRecord | null;
  policy: PolicySnapshot;
  emergencyStop: boolean;
  now: Date;
  /**
   * Il consenso con l'identificativo indicato nell'azione, caricato dal Tool Gateway nell'azienda del contesto
   * (null o assente se non esiste o se l'azione non ne indica uno).
   */
  approval?: ApprovalSnapshot | null;
  /** Prenotazione già esistente nel ledger per l'azione logica (riconsegna, reclamo), se c'è. */
  ledgerId?: string | null;
}

export type GovernorOutcome = 'ALLOW' | 'REQUIRE_APPROVAL' | 'DENY';

/** Codici delle regole, nell'ordine in cui il Governor le controlla. */
export const RULE_CODES = [
  'EMERGENCY_STOP',
  'OPERATION_UNKNOWN',
  'ATTRIBUTE_MISSING',
  'ATTRIBUTE_INVALID',
  'LEVEL_L3_RESERVED',
  'AGENT_UNKNOWN',
  'AGENT_INACTIVE',
  'POLICY_INVALID',
  'CAPABILITY_MISSING',
  'CAPABILITY_SUSPENDED',
  'CAPABILITY_EXPIRED',
  'CAPABILITY_LEVEL_EXCEEDED',
  'CAPABILITY_RESOURCE_NOT_ALLOWED',
  'CAPABILITY_RECIPIENT_NOT_ALLOWED',
  'CAPABILITY_COST_EXCEEDED',
  'APPROVAL_NOT_APPLICABLE',
  'APPROVAL_NOT_FOUND',
  'APPROVAL_ACTION_MISMATCH',
  'APPROVAL_HASH_MISMATCH',
  'APPROVAL_PENDING',
  'APPROVAL_REJECTED',
  'APPROVAL_REVOKED',
  'APPROVAL_EXPIRED',
  'APPROVAL_CONSUMED',
  'ALLOWED',
  'ALLOWED_WITH_APPROVAL',
  'APPROVAL_REQUIRED',
] as const;
export type RuleCode = (typeof RULE_CODES)[number];

export interface GovernorDecision {
  outcome: GovernorOutcome;
  ruleCode: RuleCode;
  reason: string;
  /** Tipo dell'operazione come richiesto (anche se non dichiarato), se è un testo. */
  operationType: string | null;
  /** Livello effettivo (base più condizioni), quando l'operazione è dichiarata e gli attributi sono validi. */
  level: RiskLevel | null;
  effect: 'read' | 'effect' | null;
  provider: string | null;
  /** Hash canonico del payload, se il payload è rappresentabile. */
  payloadHash: string | null;
  /** Chiave assegnata all'azione logica: solo per gli effetti consentiti o in attesa di consenso. */
  idempotencyKey: string | null;
  policyVersion: number;
  resource: string | null;
  recipients: string[];
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;

const isPresent = (value: unknown) =>
  value !== undefined &&
  value !== null &&
  !(typeof value === 'string' && value.trim() === '') &&
  !(Array.isArray(value) && value.length === 0);

const ADDRESS = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const hasOwn = (record: Record<string, unknown>, key: string) => Object.prototype.hasOwnProperty.call(record, key);

/** Un destinatario è ammesso da un indirizzo identico o dal suo dominio (`@dominio`), senza distinguere maiuscole. */
const recipientAllowed = (recipient: string, allowed: string[]) =>
  allowed.some((pattern) => (pattern.startsWith('@') ? recipient.endsWith(pattern) : recipient === pattern));

/**
 * Il Governor: funzione pura e deterministica. Stessi dati ⇒ stessa decisione. Nessun LLM, database o rete.
 *
 * Ordine dei controlli: arresto di emergenza (tranne la notifica Telegram) → operazione sconosciuta → attributi
 * mancanti o non validi → L3 negato → agente inesistente o non attivo → policy illeggibile → capability (mancante,
 * sospesa, scaduta, livello insufficiente, risorsa, destinatari, costo) → L0/L1 consentiti (un consenso indicato su
 * un'azione non L2 è rifiutato) → L2: senza consenso indicato REQUIRE_APPROVAL; con un consenso valido (stessa azienda,
 * azione logica, agente, operazione e hash; approvato e non scaduto) ALLOW; altrimenti DENY con il motivo.
 */
export function evaluate(input: GovernorInput): GovernorDecision {
  const raw = input.action;
  const action: Record<string, unknown> = isPlainObject(raw) ? raw : {};
  const operationType = typeof action.operationType === 'string' ? action.operationType : null;
  const operation: OperationDefinition | undefined =
    operationType !== null ? findOperation(operationType) : undefined;

  let hash: string | null = null;
  let hashError = false;
  try {
    hash = action.payload === undefined ? null : payloadHash(action.payload);
  } catch (error) {
    if (!(error instanceof CanonicalJsonError)) throw error;
    hashError = true;
  }

  const decision = {
    operationType,
    level: null as RiskLevel | null,
    effect: operation?.effect ?? null,
    provider: operation?.provider ?? null,
    payloadHash: hash,
    idempotencyKey: null as string | null,
    policyVersion: input.policy.version,
    resource: null as string | null,
    recipients: [] as string[],
  };
  const deny = (ruleCode: RuleCode, reason: string): GovernorDecision => ({ ...decision, outcome: 'DENY', ruleCode, reason });

  // 1. Arresto di emergenza
  if (input.emergencyStop && !operation?.allowedDuringEmergencyStop) {
    return deny('EMERGENCY_STOP', "Arresto di emergenza attivo: è ammessa solo la notifica Telegram.");
  }
  // 2. Operazione dichiarata
  if (!operation) return deny('OPERATION_UNKNOWN', 'Operazione non dichiarata nel registro.');

  // 3. Attributi: campi comuni, poi payload
  if (!isPlainObject(raw)) return deny('ATTRIBUTE_INVALID', "L'azione non è un oggetto.");
  const unknownField = Object.keys(action).find((key) => !ACTION_KEYS.has(key));
  if (unknownField) return deny('ATTRIBUTE_INVALID', `Campo non previsto nell'azione: ${unknownField}.`);
  for (const field of ['organizationId', 'agentKey', 'logicalActionId', 'payload', 'maxCostCents'] as const) {
    if (!isPresent(action[field])) return deny('ATTRIBUTE_MISSING', `Attributo obbligatorio mancante: ${field}.`);
  }
  if (typeof action.organizationId !== 'string' || (input.organizationId && action.organizationId !== input.organizationId)) {
    return deny('ATTRIBUTE_INVALID', "L'azione appartiene a un'altra azienda.");
  }
  if (typeof action.agentKey !== 'string') return deny('ATTRIBUTE_INVALID', 'Agente non valido.');
  if (typeof action.logicalActionId !== 'string' || !LOGICAL_ACTION_ID_PATTERN.test(action.logicalActionId)) {
    return deny('ATTRIBUTE_INVALID', 'Identificativo dell\'azione logica non valido.');
  }
  const cost = action.maxCostCents;
  if (typeof cost !== 'number' || !Number.isSafeInteger(cost) || cost < 0) {
    return deny('ATTRIBUTE_INVALID', 'Costo massimo: intero non negativo in centesimi.');
  }
  for (const field of ['taskId', 'approvalId'] as const) {
    const value = action[field];
    if (value !== undefined && value !== null && typeof value !== 'string') {
      return deny('ATTRIBUTE_INVALID', `${field} non valido.`);
    }
  }
  if (hashError || !isPlainObject(action.payload)) {
    return deny('ATTRIBUTE_INVALID', 'Il payload deve essere un oggetto JSON rappresentabile in forma canonica.');
  }
  const payload = action.payload;
  for (const field of operation.requiredFields) {
    if (!hasOwn(payload, field) || !isPresent(payload[field])) {
      return deny('ATTRIBUTE_MISSING', `Attributo obbligatorio mancante: payload.${field}.`);
    }
  }
  let resource: string | null = null;
  if (operation.resourceField) {
    const value = payload[operation.resourceField];
    if (typeof value !== 'string') return deny('ATTRIBUTE_INVALID', `payload.${operation.resourceField}: testo atteso.`);
    resource = value.trim();
  }
  let recipients: string[] = [];
  if (operation.recipientsField && hasOwn(payload, operation.recipientsField)) {
    const value = payload[operation.recipientsField];
    if (!Array.isArray(value) || !value.every((item) => typeof item === 'string' && ADDRESS.test(item.trim()))) {
      return deny('ATTRIBUTE_INVALID', `payload.${operation.recipientsField}: lista di indirizzi attesa.`);
    }
    recipients = value.map((item) => (item as string).trim().toLowerCase());
  }
  decision.resource = resource;
  decision.recipients = recipients;

  // Livello effettivo: parte dal livello di base e può solo salire.
  let level: RiskLevel = operation.baseLevel;
  for (const escalation of operation.escalations) {
    if (escalation.when === 'recipients_present') {
      if (recipients.length > 0) level = maxLevel(level, escalation.level);
    } else if (hasOwn(payload, escalation.field) && payload[escalation.field] !== null) {
      const value = payload[escalation.field];
      if (typeof value !== 'number') return deny('ATTRIBUTE_INVALID', `payload.${escalation.field}: numero atteso.`);
      if (value > escalation.threshold) level = maxLevel(level, escalation.level);
    }
  }
  decision.level = level;

  // 4. L3: mai eseguito da agenti
  if (level === 'L3') return deny('LEVEL_L3_RESERVED', 'Operazione L3: la esegue solo il proprietario.');

  // 5. Agente
  if (!input.agent || input.agent.key !== action.agentKey) return deny('AGENT_UNKNOWN', 'Agente non registrato.');
  if (!input.agent.active) return deny('AGENT_INACTIVE', 'Agente non attivo.');

  // 6. Capability nella policy vigente. Le capability su operazioni non più nel registro non la rendono invalida: non
  // vengono mai cercate, perché un'operazione assente è già negata al passo 2.
  const policy = validatePolicyDocument(input.policy.document);
  if (!policy.ok) return deny('POLICY_INVALID', 'La policy vigente non è valida: nego tutto.');
  const capability = findCapability(policy.document, input.agent.key, operation.type);
  if (!capability) return deny('CAPABILITY_MISSING', "Nessuna capability per l'agente su questa operazione.");
  if (capability.suspension) return deny('CAPABILITY_SUSPENDED', `Capability sospesa: ${capability.suspension.reason}`);
  if (capability.expiresAt !== null && Date.parse(capability.expiresAt) <= input.now.getTime()) {
    return deny('CAPABILITY_EXPIRED', 'Capability scaduta.');
  }
  if (compareLevels(level, capability.maxLevel) > 0) {
    return deny('CAPABILITY_LEVEL_EXCEEDED', `Livello ${level} oltre quello concesso (${capability.maxLevel}).`);
  }
  if (capability.allowedResources !== null && (resource === null || !capability.allowedResources.includes(resource))) {
    return deny('CAPABILITY_RESOURCE_NOT_ALLOWED', 'Risorsa non ammessa dalla capability.');
  }
  if (capability.allowedRecipients !== null) {
    const allowed = capability.allowedRecipients;
    if (!recipients.every((recipient) => recipientAllowed(recipient, allowed))) {
      return deny('CAPABILITY_RECIPIENT_NOT_ALLOWED', 'Destinatario non ammesso dalla capability.');
    }
  }
  if (cost > capability.maxCostCentsPerAction) {
    return deny('CAPABILITY_COST_EXCEEDED', 'Costo dichiarato oltre il tetto della capability.');
  }

  // 7. Esito
  const key =
    operation.effect === 'effect' && hash !== null
      ? idempotencyKey({
          organizationId: action.organizationId,
          logicalActionId: action.logicalActionId,
          operationType: operation.type,
          payloadHash: hash,
        })
      : null;
  const approvalId = typeof action.approvalId === 'string' ? action.approvalId : null;
  if (level !== 'L2') {
    if (approvalId !== null) {
      return deny('APPROVAL_NOT_APPLICABLE', `Un consenso vale solo per un'operazione L2, non ${level}.`);
    }
    return { ...decision, idempotencyKey: key, outcome: 'ALLOW', ruleCode: 'ALLOWED', reason: `Operazione ${level} consentita.` };
  }
  if (approvalId === null) {
    return {
      ...decision,
      idempotencyKey: key,
      outcome: 'REQUIRE_APPROVAL',
      ruleCode: 'APPROVAL_REQUIRED',
      reason: 'Operazione L2: serve il consenso del proprietario sul payload esatto.',
    };
  }
  const check = checkApproval({
    approval: input.approval ?? null,
    approvalId,
    organizationId: action.organizationId,
    logicalActionId: action.logicalActionId,
    agentKey: action.agentKey,
    operationType: operation.type,
    payloadHash: hash as string,
    level,
    ledgerId: input.ledgerId ?? null,
    now: input.now,
  });
  if (!check.ok) return deny(check.code, check.reason);
  return {
    ...decision,
    idempotencyKey: key,
    outcome: 'ALLOW',
    ruleCode: 'ALLOWED_WITH_APPROVAL',
    reason: 'Operazione L2 consentita dal consenso del proprietario sul payload esatto.',
  };
}
