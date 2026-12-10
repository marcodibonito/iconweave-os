import {
  compareLevels,
  DELEGATE_AGENT_KEY,
  DELEGATION_MAX_DAYS,
  DELEGATION_MAX_MS,
  type Delegation,
  type DelegationActivityKey,
  delegationExpired,
  type DelegationGateDecision,
  delegationIssues,
  findDelegationActivity,
  findOperation,
  GRANTABLE_LEVELS,
  type GrantableLevel,
  missingDelegationGates,
} from '@iconweave/core';
import {
  DAILY_DECISION_CAP_MAX,
  DAILY_DECISION_CAP_MIN,
  dailyDecisionCapOf,
  isValidDailyDecisionCap,
} from './decision-cap.js';
import {
  CONCURRENT_RESEARCH_CAP_MAX,
  CONCURRENT_RESEARCH_CAP_MIN,
  concurrentResearchCapOf,
  DAILY_INITIATIVE_CAP_MAX,
  DAILY_INITIATIVE_CAP_MIN,
  dailyInitiativeCapOf,
  isValidConcurrentResearchCap,
  isValidDailyInitiativeCap,
} from './initiative-caps.js';
import {
  DAILY_TASK_PROPOSAL_CAP_MAX,
  DAILY_TASK_PROPOSAL_CAP_MIN,
  dailyTaskProposalCapOf,
  isValidDailyTaskProposalCap,
} from './task-proposal-caps.js';

/**
 * Capability: permesso di un agente su un'operazione. Senza capability l'azione è negata, anche se L0.
 * `null` nelle liste significa «nessun vincolo»; una lista vuota non ammette nulla.
 */
export interface Capability {
  agentKey: string;
  operationType: string;
  /** Livello massimo concesso: mai L3. */
  maxLevel: GrantableLevel;
  allowedResources: string[] | null;
  /** Indirizzi esatti (`nome@dominio`) o interi domini (`@dominio`), in minuscolo. */
  allowedRecipients: string[] | null;
  /** Tetto del costo dichiarato per singola azione, in centesimi di euro. */
  maxCostCentsPerAction: number;
  /** Istante ISO dopo il quale la capability non vale più; `null` = senza scadenza. */
  expiresAt: string | null;
  suspension: { reason: string; at: string } | null;
}

/**
 * Limiti dell'azienda. Ogni campo è facoltativo: se manca vale il valore proposto (per il tetto delle decisioni
 * `PROPOSED_DAILY_DECISION_CAP`). Le policy salvate prima del campo restano valide.
 */
export interface PolicyLimits {
  /** Richieste di consenso ordinarie presentate al proprietario al giorno (fuso Europe/Rome), da 1 a 50. */
  dailyDecisionCap?: number;
  /** Nuove iniziative autonome (origine diversa dal proprietario) al giorno (fuso Europe/Rome), da 1 a 20. */
  dailyInitiativeCap?: number;
  /** Iniziative di ricerca contemporanee (autorizzate e non concluse), da 1 a 10. */
  concurrentResearchCap?: number;
  /** Compiti proposti dal CEO (origine `ceo`) creati al giorno (fuso Europe/Rome), da 1 a 20. */
  dailyTaskProposalCap?: number;
}

/** I campi ammessi in `limits`, con la loro regola e il messaggio. */
const LIMIT_RULES: ReadonlyArray<{ key: keyof PolicyLimits; valid: (value: unknown) => boolean; message: string }> = [
  {
    key: 'dailyDecisionCap',
    valid: isValidDailyDecisionCap,
    message: `Tetto delle decisioni: intero da ${DAILY_DECISION_CAP_MIN} a ${DAILY_DECISION_CAP_MAX}`,
  },
  {
    key: 'dailyInitiativeCap',
    valid: isValidDailyInitiativeCap,
    message: `Tetto delle iniziative autonome al giorno: intero da ${DAILY_INITIATIVE_CAP_MIN} a ${DAILY_INITIATIVE_CAP_MAX}`,
  },
  {
    key: 'concurrentResearchCap',
    valid: isValidConcurrentResearchCap,
    message: `Tetto della ricerca contemporanea: intero da ${CONCURRENT_RESEARCH_CAP_MIN} a ${CONCURRENT_RESEARCH_CAP_MAX}`,
  },
  {
    key: 'dailyTaskProposalCap',
    valid: isValidDailyTaskProposalCap,
    message: `Tetto dei compiti proposti dal CEO al giorno: intero da ${DAILY_TASK_PROPOSAL_CAP_MIN} a ${DAILY_TASK_PROPOSAL_CAP_MAX}`,
  },
];

export interface PolicyDocument {
  capabilities: Capability[];
  limits?: PolicyLimits;
  /** Deleghe a gradi (puntata 80). Assente = nessuna; le policy salvate prima del campo restano valide. */
  delegations?: Delegation[];
}

/** Policy vigente: versione 0 = nessuna versione salvata, nessuna capability. */
export interface PolicySnapshot {
  version: number;
  document: PolicyDocument;
}

export const EMPTY_POLICY: PolicySnapshot = Object.freeze({ version: 0, document: { capabilities: [] } });

export interface PolicyIssue {
  path: string;
  message: string;
}

export type ValidationResult = { ok: true; document: PolicyDocument } | { ok: false; issues: PolicyIssue[] };

const CAPABILITY_KEYS = [
  'agentKey',
  'operationType',
  'maxLevel',
  'allowedResources',
  'allowedRecipients',
  'maxCostCentsPerAction',
  'expiresAt',
  'suspension',
] as const;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const isIsoInstant = (value: unknown): value is string =>
  typeof value === 'string' && ISO_INSTANT.test(value) && !Number.isNaN(Date.parse(value));

const RECIPIENT_PATTERN = /^([^@\s]+)?@[^@\s]+\.[^@\s]+$/;

const stringList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string' && item.trim() !== '');

/**
 * Valida un documento di policy (letto dal database o costruito da un comando). Controlli: forma esatta, nessun campo
 * ignoto, operazione non L3, livello concedibile e non inferiore a quello di base dell'operazione, una sola capability
 * per agente e operazione.
 *
 * Una capability su un'operazione che non è (più) nel registro non rende la policy invalida: la storia è in sola
 * aggiunta e una versione salvata quando l'operazione esisteva resta leggibile. Il Governor la ignora (nega
 * l'operazione con `OPERATION_UNKNOWN` prima di cercare la capability) e `planPolicyChange` non la lascia concedere,
 * riattivare né sospendere: si può solo revocare. Di una capability così si controlla comunque la forma.
 */
export function validatePolicyDocument(value: unknown): ValidationResult {
  const issues: PolicyIssue[] = [];
  const add = (path: string, message: string) => issues.push({ path, message });
  if (!isPlainObject(value)) return { ok: false, issues: [{ path: '$', message: 'Il documento non è un oggetto' }] };
  for (const key of Object.keys(value)) {
    if (key !== 'capabilities' && key !== 'limits' && key !== 'delegations') add(`$.${key}`, 'Campo ignoto');
  }
  if ('delegations' in value) issues.push(...delegationIssues(value.delegations));
  if ('limits' in value) {
    const limits = value.limits;
    if (!isPlainObject(limits)) add('$.limits', 'I limiti non sono un oggetto');
    else {
      for (const key of Object.keys(limits)) {
        if (!LIMIT_RULES.some((rule) => rule.key === key)) add(`$.limits.${key}`, 'Campo ignoto');
      }
      for (const rule of LIMIT_RULES) {
        if (rule.key in limits && !rule.valid(limits[rule.key])) add(`$.limits.${rule.key}`, rule.message);
      }
    }
  }
  const list = value.capabilities;
  if (!Array.isArray(list)) return { ok: false, issues: [...issues, { path: '$.capabilities', message: 'Manca la lista' }] };
  const seen = new Set<string>();
  list.forEach((item: unknown, index) => {
    const path = `$.capabilities[${index}]`;
    if (!isPlainObject(item)) {
      add(path, 'Non è un oggetto');
      return;
    }
    for (const key of Object.keys(item)) {
      if (!(CAPABILITY_KEYS as readonly string[]).includes(key)) add(`${path}.${key}`, 'Campo ignoto');
    }
    for (const key of CAPABILITY_KEYS) if (!(key in item)) add(`${path}.${key}`, 'Campo mancante');
    const { agentKey, operationType, maxLevel, allowedResources, allowedRecipients, maxCostCentsPerAction } = item;
    if (typeof agentKey !== 'string' || agentKey.trim() === '') add(`${path}.agentKey`, 'Agente mancante');
    const operation = typeof operationType === 'string' ? findOperation(operationType) : undefined;
    if (typeof operationType !== 'string' || operationType.trim() === '') add(`${path}.operationType`, 'Operazione mancante');
    else if (operation?.baseLevel === 'L3') add(`${path}.operationType`, 'Operazione L3: mai concedibile');
    if (typeof maxLevel !== 'string' || !(GRANTABLE_LEVELS as readonly string[]).includes(maxLevel)) {
      add(`${path}.maxLevel`, 'Livello non concedibile: L0, L1 o L2');
    } else if (operation && operation.baseLevel !== 'L3' && compareLevels(maxLevel as GrantableLevel, operation.baseLevel) < 0) {
      add(`${path}.maxLevel`, `Livello inferiore a quello di base dell'operazione (${operation.baseLevel})`);
    }
    if (allowedResources !== null && !stringList(allowedResources)) add(`${path}.allowedResources`, 'Lista non valida');
    if (allowedRecipients !== null) {
      if (!stringList(allowedRecipients)) add(`${path}.allowedRecipients`, 'Lista non valida');
      else if (!allowedRecipients.every((r) => RECIPIENT_PATTERN.test(r) && r === r.toLowerCase())) {
        add(`${path}.allowedRecipients`, 'Destinatari: indirizzi o domini (@dominio) in minuscolo');
      }
    }
    if (
      typeof maxCostCentsPerAction !== 'number' ||
      !Number.isSafeInteger(maxCostCentsPerAction) ||
      maxCostCentsPerAction < 0
    ) {
      add(`${path}.maxCostCentsPerAction`, 'Tetto di costo: intero non negativo in centesimi');
    }
    if (item.expiresAt !== null && !isIsoInstant(item.expiresAt)) add(`${path}.expiresAt`, 'Scadenza non valida');
    const suspension = item.suspension;
    if (suspension !== null) {
      if (
        !isPlainObject(suspension) ||
        Object.keys(suspension).sort().join(',') !== 'at,reason' ||
        typeof suspension.reason !== 'string' ||
        suspension.reason.trim() === '' ||
        !isIsoInstant(suspension.at)
      ) {
        add(`${path}.suspension`, 'Sospensione non valida: motivo e istante');
      }
    }
    const pair = `${String(agentKey)}\u0000${String(operationType)}`;
    if (seen.has(pair)) add(path, 'Capability doppia per lo stesso agente e la stessa operazione');
    seen.add(pair);
  });
  return issues.length === 0 ? { ok: true, document: value as unknown as PolicyDocument } : { ok: false, issues };
}

/** Vero se l'operazione è nel registro di `@iconweave/core`. */
export const isRegisteredOperation = (operationType: string): boolean => findOperation(operationType) !== undefined;

/**
 * Capability della policy su operazioni che non sono più nel registro: restano nelle versioni salvate, il Governor le
 * ignora e si possono solo revocare.
 */
export const unregisteredCapabilities = (document: PolicyDocument): Capability[] =>
  document.capabilities.filter((capability) => !isRegisteredOperation(capability.operationType));

/** La capability dell'agente per l'operazione, se esiste. */
export const findCapability = (document: PolicyDocument, agentKey: string, operationType: string) =>
  document.capabilities.find((c) => c.agentKey === agentKey && c.operationType === operationType);

// ---------------------------------------------------------------------------------------------------------------
// Allentamento e restrizione
// ---------------------------------------------------------------------------------------------------------------

export type ChangeKind = 'loosening' | 'restriction' | 'none';

export interface PolicyClassification {
  kind: ChangeKind;
  loosenings: string[];
  restrictions: string[];
  /** Almeno un allentamento riguarda una delega: servono i gate della sua attività. */
  delegationLoosened: boolean;
}

/** Confronto di due insiemi facoltativi (`null` = nessun vincolo): cosa allenta e cosa restringe. */
function compareSets(before: string[] | null, after: string[] | null): { looser: boolean; stricter: boolean } {
  if (before === null && after === null) return { looser: false, stricter: false };
  if (before === null) return { looser: false, stricter: true };
  if (after === null) return { looser: true, stricter: false };
  const b = new Set(before);
  const a = new Set(after);
  return { looser: [...a].some((x) => !b.has(x)), stricter: [...b].some((x) => !a.has(x)) };
}

/** I tetti della policy, con le parole per la classificazione. */
const CAP_READERS: ReadonlyArray<readonly [string, (document: PolicyDocument) => { cap: number; proposed: boolean }]> = [
  ['tetto delle decisioni giornaliere', dailyDecisionCapOf],
  ['tetto delle iniziative autonome al giorno', dailyInitiativeCapOf],
  ['tetto della ricerca contemporanea', concurrentResearchCapOf],
  ['tetto dei compiti proposti dal CEO al giorno', dailyTaskProposalCapOf],
];

/**
 * Differenze tra due deleghe con lo stesso identificativo, o una concessa o revocata. Ogni aspetto che dà di più è un
 * allentamento; un'identità diversa è sempre una concessione nuova.
 */
function compareDelegations(before: PolicyDocument, after: PolicyDocument, loosenings: string[], restrictions: string[]): void {
  const previous = new Map((before.delegations ?? []).map((d) => [d.id, d]));
  const next = new Map((after.delegations ?? []).map((d) => [d.id, d]));
  const name = (d: Delegation) => `delega ${d.agentKey} ${d.activity}`;
  for (const [id, b] of previous) if (!next.has(id)) restrictions.push(`${name(b)}: revocata`);
  for (const [id, a] of next) {
    const b = previous.get(id);
    if (!b) {
      loosenings.push(`${name(a)}: concessa`);
      continue;
    }
    if (a.agentKey !== b.agentKey || a.activity !== b.activity || a.grantedAt !== b.grantedAt) {
      loosenings.push(`${name(a)}: identità cambiata`);
    }
    const targets = compareSets(b.targetAgents, a.targetAgents);
    if (targets.looser) loosenings.push(`${name(a)}: agenti allargati`);
    if (targets.stricter) restrictions.push(`${name(a)}: agenti ristretti`);
    for (const [label, from, to] of [
      ['aperture al giorno', b.maxPerDay, a.maxPerDay],
      ['centesimi per compito', b.maxCostCentsPerTask, a.maxCostCentsPerTask],
      ['centesimi di plafond', b.plafondCents, a.plafondCents],
      ['annullamenti prima dell’arresto', b.stopAfterCancelled, a.stopAfterCancelled],
    ] as const) {
      if (to > from) loosenings.push(`${name(a)}: ${label} ${from} → ${to}`);
      if (to < from) restrictions.push(`${name(a)}: ${label} ${from} → ${to}`);
    }
    if (a.heartbeatAllowed && !b.heartbeatAllowed) loosenings.push(`${name(a)}: battito ammesso`);
    if (!a.heartbeatAllowed && b.heartbeatAllowed) restrictions.push(`${name(a)}: battito non più ammesso`);
    const shift = Date.parse(a.expiresAt) - Date.parse(b.expiresAt);
    if (shift > 0) loosenings.push(`${name(a)}: scadenza più lontana`);
    if (shift < 0) restrictions.push(`${name(a)}: scadenza più vicina`);
    if (b.suspension && !a.suspension) loosenings.push(`${name(a)}: riattivata`);
    if (!b.suspension && a.suspension) restrictions.push(`${name(a)}: sospesa`);
  }
}

const expiryTime = (value: string | null) => (value === null ? Number.POSITIVE_INFINITY : Date.parse(value));

/**
 * Classifica una modifica della policy, capability per capability. Allentamento: concedere, alzare livello o tetto,
 * togliere o allargare vincoli su risorse e destinatari, spostare o togliere la scadenza, riattivare. Restrizione:
 * il contrario, compresa la revoca. Una modifica con almeno un allentamento è un allentamento.
 */
export function classifyPolicyChange(before: PolicyDocument, after: PolicyDocument): PolicyClassification {
  const loosenings: string[] = [];
  const restrictions: string[] = [];
  const key = (c: Capability) => `${c.agentKey} ${c.operationType}`;
  const previous = new Map(before.capabilities.map((c) => [key(c), c]));
  const next = new Map(after.capabilities.map((c) => [key(c), c]));
  for (const [name, b] of previous) if (!next.has(name)) restrictions.push(`${name}: revocata`);
  for (const [name, a] of next) {
    const b = previous.get(name);
    if (!b) {
      loosenings.push(`${name}: concessa`);
      continue;
    }
    const level = compareLevels(a.maxLevel, b.maxLevel);
    if (level > 0) loosenings.push(`${name}: livello ${b.maxLevel} → ${a.maxLevel}`);
    if (level < 0) restrictions.push(`${name}: livello ${b.maxLevel} → ${a.maxLevel}`);
    for (const [label, sets] of [
      ['risorse', compareSets(b.allowedResources, a.allowedResources)],
      ['destinatari', compareSets(b.allowedRecipients, a.allowedRecipients)],
    ] as const) {
      if (sets.looser) loosenings.push(`${name}: ${label} allargate`);
      if (sets.stricter) restrictions.push(`${name}: ${label} ristrette`);
    }
    if (a.maxCostCentsPerAction > b.maxCostCentsPerAction) loosenings.push(`${name}: tetto di costo più alto`);
    if (a.maxCostCentsPerAction < b.maxCostCentsPerAction) restrictions.push(`${name}: tetto di costo più basso`);
    const expiryAfter = expiryTime(a.expiresAt);
    const expiryBefore = expiryTime(b.expiresAt);
    if (expiryAfter > expiryBefore) loosenings.push(`${name}: scadenza più lontana`);
    if (expiryAfter < expiryBefore) restrictions.push(`${name}: scadenza più vicina`);
    if (b.suspension && !a.suspension) loosenings.push(`${name}: riattivata`);
    if (!b.suspension && a.suspension) restrictions.push(`${name}: sospesa`);
  }
  // Tetti (decisioni, iniziative autonome, ricerca contemporanea): un numero più alto è un allentamento, più basso una
  // restrizione. Fissare per la prima volta il valore proposto (da assente al suo valore) non cambia il numero ma lo rende
  // approvato: è una scelta del proprietario, quindi si tratta come un allentamento (un agente non può far passare per
  // approvato un parametro proposto).
  for (const [label, capOf] of CAP_READERS) {
    const capBefore = capOf(before);
    const capAfter = capOf(after);
    if (capAfter.cap > capBefore.cap) loosenings.push(`${label}: ${capBefore.cap} → ${capAfter.cap}`);
    else if (capAfter.cap < capBefore.cap) restrictions.push(`${label}: ${capBefore.cap} → ${capAfter.cap}`);
    else if (capBefore.proposed && !capAfter.proposed) {
      loosenings.push(`${label}: ${capAfter.cap} fissato (prima proposto)`);
    } else if (!capBefore.proposed && capAfter.proposed) {
      restrictions.push(`${label}: ${capAfter.cap} tornato al valore proposto`);
    }
  }
  const delegationLoosenings: string[] = [];
  compareDelegations(before, after, delegationLoosenings, restrictions);
  loosenings.push(...delegationLoosenings);
  const kind: ChangeKind = loosenings.length > 0 ? 'loosening' : restrictions.length > 0 ? 'restriction' : 'none';
  return { kind, loosenings, restrictions, delegationLoosened: delegationLoosenings.length > 0 };
}

// ---------------------------------------------------------------------------------------------------------------
// Comandi e autorizzazione della modifica
// ---------------------------------------------------------------------------------------------------------------

export type CapabilityGrant = Omit<Capability, 'suspension'>;

export type PolicyCommand =
  | { kind: 'grant'; capability: CapabilityGrant }
  | { kind: 'suspend'; agentKey: string; operationType: string; reason: string }
  | { kind: 'reactivate'; agentKey: string; operationType: string }
  | { kind: 'revoke'; agentKey: string; operationType: string }
  /** Tetto giornaliero delle richieste di consenso: alzarlo è un allentamento, abbassarlo una restrizione. */
  | { kind: 'set_daily_decision_cap'; cap: number }
  /** Nuove iniziative autonome al giorno: alzarlo è un allentamento, abbassarlo una restrizione. */
  | { kind: 'set_daily_initiative_cap'; cap: number }
  /** Iniziative di ricerca contemporanee: alzarlo è un allentamento, abbassarlo una restrizione. */
  | { kind: 'set_concurrent_research_cap'; cap: number }
  /** Compiti proposti dal CEO al giorno: alzarlo o fissarlo è un allentamento, abbassarlo una restrizione. */
  | { kind: 'set_daily_task_proposal_cap'; cap: number }
  /** Delega a gradi (puntata 80): una concessione nuova, con un identificativo nuovo dato dal server. */
  | { kind: 'grant_delegation'; delegation: DelegationGrant }
  | { kind: 'update_delegation'; delegationId: string; changes: DelegationChanges }
  | { kind: 'suspend_delegation'; delegationId: string; reason: string }
  | { kind: 'reactivate_delegation'; delegationId: string }
  | { kind: 'revoke_delegation'; delegationId: string };

/** Ciò che il proprietario sceglie concedendo: identificativo, istante e sospensione li mette il codice. */
export type DelegationGrant = Omit<Delegation, 'id' | 'grantedAt' | 'suspension' | 'activity'> & { activity: DelegationActivityKey };
/** Aspetti modificabili di una delega. Agente e attività no: serve una concessione nuova. */
export type DelegationChanges = { [K in Exclude<keyof DelegationGrant, 'agentKey' | 'activity'>]?: DelegationGrant[K] | undefined };

const DELEGATION_COMMANDS = ['grant_delegation', 'update_delegation', 'suspend_delegation', 'reactivate_delegation', 'revoke_delegation'] as const;
export type DelegationCommand = Extract<PolicyCommand, { kind: (typeof DELEGATION_COMMANDS)[number] }>;
export const isDelegationCommand = (command: PolicyCommand): command is DelegationCommand =>
  (DELEGATION_COMMANDS as readonly string[]).includes(command.kind);

/** Chi chiede la modifica: il proprietario (dalla sessione) o un agente. */
export type PolicyActor = { kind: 'owner'; userId: string } | { kind: 'agent'; agentKey: string };

export interface PolicyChangeRequest {
  current: PolicySnapshot;
  /** Versione su cui la modifica è stata pensata (compare-and-set). */
  expectedVersion: number;
  actor: PolicyActor;
  command: PolicyCommand;
  reason: string;
  evidence: string | null;
  now: Date;
  /** Chiavi degli agenti registrati nell'azienda. */
  knownAgentKeys: readonly string[];
  /** Solo per le deleghe: identificativo nuovo (generato dal server) e ultimi verbali dei gate, letti nella transazione. */
  delegation?: { newId: string; gates: readonly DelegationGateDecision[] };
}

export type PolicyErrorCode =
  | 'POLICY_VERSION_CONFLICT'
  | 'POLICY_REASON_REQUIRED'
  | 'POLICY_EVIDENCE_REQUIRED'
  | 'POLICY_LOOSENING_FORBIDDEN'
  | 'POLICY_NO_CHANGE'
  | 'POLICY_INVALID'
  | 'OPERATION_UNKNOWN'
  | 'L3_NOT_GRANTABLE'
  | 'AGENT_UNKNOWN'
  | 'CAPABILITY_NOT_FOUND'
  | 'DELEGATION_NOT_FOUND'
  | 'DELEGATION_EXISTS'
  | 'DELEGATION_ACTIVITY_UNAVAILABLE'
  | 'DELEGATION_AGENT_NOT_ALLOWED'
  | 'DELEGATION_EXPIRY_INVALID'
  | 'DELEGATION_STOP_RULE_LOCKED'
  | 'DELEGATION_GATE_MISSING';

export type PolicyChangePlan =
  | {
      ok: true;
      version: number;
      document: PolicyDocument;
      changeKind: Exclude<ChangeKind, 'none'>;
      classification: PolicyClassification;
    }
  | { ok: false; code: PolicyErrorCode; message: string; classification?: PolicyClassification; missingGates?: string[] };

const fail = (code: PolicyErrorCode, message: string, classification?: PolicyClassification): PolicyChangePlan => ({
  ok: false,
  code,
  message,
  ...(classification ? { classification } : {}),
});

const blank = (value: string | null | undefined) => value === null || value === undefined || value.trim() === '';

type AppliedCommand = { ok: true; document: PolicyDocument } | Extract<PolicyChangePlan, { ok: false }>;

/** Documento con le deleghe indicate; senza deleghe il campo sparisce (il documento torna quello di prima). */
function withDelegations(document: PolicyDocument, delegations: Delegation[]): PolicyDocument {
  const { delegations: _previous, ...rest } = document;
  return delegations.length === 0 ? rest : { ...rest, delegations };
}

function applyDelegationCommand(request: PolicyChangeRequest, command: DelegationCommand): AppliedCommand {
  const { now } = request;
  const document = request.current.document;
  const list = document.delegations ?? [];
  const refuse = (code: PolicyErrorCode, message: string): AppliedCommand => ({ ok: false, code, message });
  // Troppo lontana: oltre i giorni ammessi dalla concessione. Per proseguire serve una concessione nuova.
  const tooLong = (d: Delegation) => Date.parse(d.expiresAt) - Date.parse(d.grantedAt) > DELEGATION_MAX_MS;
  const tooLongMessage = `La delega dura al più ${DELEGATION_MAX_DAYS} giorni dalla concessione: per proseguire serve una concessione nuova.`;
  const normalized = (value: string) => (Number.isNaN(Date.parse(value)) ? value : new Date(value).toISOString());
  if (command.kind === 'grant_delegation') {
    const grant = command.delegation;
    const activity = findDelegationActivity(grant.activity);
    if (!activity?.available) {
      return refuse('DELEGATION_ACTIVITY_UNAVAILABLE', 'L’attività non è disponibile: non si può delegare.');
    }
    if (grant.agentKey !== DELEGATE_AGENT_KEY) return refuse('DELEGATION_AGENT_NOT_ALLOWED', 'Solo il CEO può ricevere una delega.');
    if (![grant.agentKey, ...grant.targetAgents].every((key) => request.knownAgentKeys.includes(key))) {
      return refuse('AGENT_UNKNOWN', 'Un agente indicato non è registrato.');
    }
    if (list.some((d) => d.agentKey === grant.agentKey && d.activity === grant.activity)) {
      return refuse('DELEGATION_EXISTS', 'C’è già una delega per questa attività: revocala prima di concederne una nuova.');
    }
    if (!request.delegation) return refuse('POLICY_INVALID', 'Manca l’identificativo della delega.');
    const delegation: Delegation = {
      id: request.delegation.newId,
      agentKey: grant.agentKey,
      activity: grant.activity,
      targetAgents: [...new Set(grant.targetAgents)].sort(),
      maxPerDay: grant.maxPerDay,
      maxCostCentsPerTask: grant.maxCostCentsPerTask,
      plafondCents: grant.plafondCents,
      heartbeatAllowed: grant.heartbeatAllowed,
      grantedAt: now.toISOString(),
      expiresAt: normalized(grant.expiresAt),
      stopAfterCancelled: grant.stopAfterCancelled,
      suspension: null,
    };
    if (delegationExpired(delegation, now)) return refuse('DELEGATION_EXPIRY_INVALID', 'La scadenza della delega è nel futuro.');
    if (tooLong(delegation)) return refuse('DELEGATION_EXPIRY_INVALID', tooLongMessage);
    return { ok: true, document: withDelegations(document, [...list, delegation]) };
  }
  const existing = list.find((d) => d.id === command.delegationId);
  if (!existing) return refuse('DELEGATION_NOT_FOUND', 'La delega non è nella policy in vigore.');
  const replace = (next: Delegation): AppliedCommand => ({
    ok: true,
    document: withDelegations(document, list.map((d) => (d === existing ? next : d))),
  });
  switch (command.kind) {
    case 'revoke_delegation':
      return { ok: true, document: withDelegations(document, list.filter((d) => d !== existing)) };
    case 'reactivate_delegation':
      return replace({ ...existing, suspension: null });
    case 'suspend_delegation':
      if (blank(command.reason)) return refuse('POLICY_REASON_REQUIRED', 'La sospensione richiede un motivo.');
      return replace(existing.suspension ? existing : { ...existing, suspension: { reason: command.reason.trim(), at: now.toISOString() } });
    case 'update_delegation': {
      const c = command.changes;
      // Solo gli aspetti modificabili, uno per uno: identità, concessione e sospensione restano quelle di prima.
      const next: Delegation = {
        ...existing,
        targetAgents: c.targetAgents === undefined ? existing.targetAgents : [...new Set(c.targetAgents)].sort(),
        maxPerDay: c.maxPerDay ?? existing.maxPerDay,
        maxCostCentsPerTask: c.maxCostCentsPerTask ?? existing.maxCostCentsPerTask,
        plafondCents: c.plafondCents ?? existing.plafondCents,
        heartbeatAllowed: c.heartbeatAllowed ?? existing.heartbeatAllowed,
        expiresAt: c.expiresAt === undefined ? existing.expiresAt : normalized(c.expiresAt),
        stopAfterCancelled: c.stopAfterCancelled ?? existing.stopAfterCancelled,
      };
      if (!next.targetAgents.every((key) => request.knownAgentKeys.includes(key))) return refuse('AGENT_UNKNOWN', 'Un agente indicato non è registrato.');
      if (next.expiresAt !== existing.expiresAt && delegationExpired(next, now)) {
        return refuse('DELEGATION_EXPIRY_INVALID', 'La scadenza della delega è nel futuro: per fermarla adesso revocala.');
      }
      if (tooLong(next)) return refuse('DELEGATION_EXPIRY_INVALID', tooLongMessage);
      // Alzare la soglia farebbe ripartire una delega ferma: la regola di arresto può solo stringersi.
      if (next.stopAfterCancelled > existing.stopAfterCancelled) {
        return refuse('DELEGATION_STOP_RULE_LOCKED', 'La regola di arresto non si allarga: serve una concessione nuova.');
      }
      return replace(next);
    }
  }
}

function applyCommand(
  document: PolicyDocument,
  command: Exclude<PolicyCommand, DelegationCommand>,
  now: Date,
  knownAgentKeys: readonly string[],
): AppliedCommand {
  if (command.kind === 'set_daily_decision_cap') {
    if (!isValidDailyDecisionCap(command.cap)) {
      return {
        ok: false,
        code: 'POLICY_INVALID',
        message: `Il tetto delle decisioni è un intero da ${DAILY_DECISION_CAP_MIN} a ${DAILY_DECISION_CAP_MAX}.`,
      };
    }
    return { ok: true, document: { ...document, limits: { ...document.limits, dailyDecisionCap: command.cap } } };
  }
  if (command.kind === 'set_daily_initiative_cap') {
    if (!isValidDailyInitiativeCap(command.cap)) {
      return {
        ok: false,
        code: 'POLICY_INVALID',
        message: `Il tetto delle iniziative autonome è un intero da ${DAILY_INITIATIVE_CAP_MIN} a ${DAILY_INITIATIVE_CAP_MAX}.`,
      };
    }
    return { ok: true, document: { ...document, limits: { ...document.limits, dailyInitiativeCap: command.cap } } };
  }
  if (command.kind === 'set_concurrent_research_cap') {
    if (!isValidConcurrentResearchCap(command.cap)) {
      return {
        ok: false,
        code: 'POLICY_INVALID',
        message: `Il tetto della ricerca contemporanea è un intero da ${CONCURRENT_RESEARCH_CAP_MIN} a ${CONCURRENT_RESEARCH_CAP_MAX}.`,
      };
    }
    return { ok: true, document: { ...document, limits: { ...document.limits, concurrentResearchCap: command.cap } } };
  }
  if (command.kind === 'set_daily_task_proposal_cap') {
    if (!isValidDailyTaskProposalCap(command.cap)) {
      return {
        ok: false,
        code: 'POLICY_INVALID',
        message: `Il tetto dei compiti proposti dal CEO è un intero da ${DAILY_TASK_PROPOSAL_CAP_MIN} a ${DAILY_TASK_PROPOSAL_CAP_MAX}.`,
      };
    }
    return { ok: true, document: { ...document, limits: { ...document.limits, dailyTaskProposalCap: command.cap } } };
  }
  const target = command.kind === 'grant' ? command.capability : command;
  const operation = findOperation(target.operationType);
  if (!operation) {
    // Operazione non (più) nel registro: nessuno la esegue. Non si concede né si riattiva o sospende; una capability
    // rimasta in una versione salvata si può solo revocare, che è una restrizione e pulisce la policy.
    const stale = findCapability(document, target.agentKey, target.operationType);
    if (command.kind === 'revoke' && stale) {
      return {
        ok: true,
        document: {
          ...document,
          capabilities: document.capabilities.filter((c) => c !== stale),
        },
      };
    }
    const type = target.operationType;
    const message =
      command.kind === 'grant'
        ? `L'operazione ${type} non è nel registro delle operazioni: non si può concedere.`
        : stale
          ? `L'operazione ${type} non è più nel registro delle operazioni: il permesso si può solo revocare.`
          : `L'operazione ${type} non è nel registro delle operazioni.`;
    return { ok: false, code: 'OPERATION_UNKNOWN', message };
  }
  if (operation.baseLevel === 'L3' || (command.kind === 'grant' && (command.capability.maxLevel as string) === 'L3')) {
    return { ok: false, code: 'L3_NOT_GRANTABLE', message: 'Le operazioni L3 non si concedono mai agli agenti.' };
  }
  const others = document.capabilities.filter(
    (c) => !(c.agentKey === target.agentKey && c.operationType === target.operationType),
  );
  const existing = findCapability(document, target.agentKey, target.operationType);
  switch (command.kind) {
    case 'grant': {
      if (!knownAgentKeys.includes(command.capability.agentKey)) {
        return { ok: false, code: 'AGENT_UNKNOWN', message: "L'agente non è registrato." };
      }
      const c = command.capability;
      const capability: Capability = {
        agentKey: c.agentKey,
        operationType: c.operationType,
        maxLevel: c.maxLevel,
        allowedResources: c.allowedResources === null ? null : [...new Set(c.allowedResources.map((r) => r.trim()))],
        allowedRecipients:
          c.allowedRecipients === null ? null : [...new Set(c.allowedRecipients.map((r) => r.trim().toLowerCase()))],
        maxCostCentsPerAction: c.maxCostCentsPerAction,
        expiresAt: c.expiresAt === null ? null : new Date(c.expiresAt).toISOString(),
        suspension: null,
      };
      return { ok: true, document: { ...document, capabilities: [...others, capability] } };
    }
    case 'suspend':
    case 'reactivate':
    case 'revoke': {
      if (!existing) return { ok: false, code: 'CAPABILITY_NOT_FOUND', message: 'Capability inesistente.' };
      if (command.kind === 'revoke') return { ok: true, document: { ...document, capabilities: others } };
      const suspension = command.kind === 'suspend' ? { reason: command.reason.trim(), at: now.toISOString() } : null;
      if (command.kind === 'suspend' && blank(command.reason)) {
        return { ok: false, code: 'POLICY_REASON_REQUIRED', message: 'La sospensione richiede un motivo.' };
      }
      // Una capability già sospesa resta com'è: risospenderla non è una modifica.
      const next = command.kind === 'suspend' && existing.suspension ? existing : { ...existing, suspension };
      return { ok: true, document: { ...document, capabilities: [...others, next] } };
    }
  }
}

/**
 * Pianifica una modifica della policy: compare-and-set sulla versione, applicazione del comando, validazione,
 * classificazione e regole sull'autore. Un agente può solo restringere; l'allentamento è del proprietario, con
 * motivazione ed evidenze. Funzione pura: chi la usa salva il documento come versione nuova.
 */
export function planPolicyChange(request: PolicyChangeRequest): PolicyChangePlan {
  const { current, command, actor } = request;
  if (request.expectedVersion !== current.version) {
    return fail('POLICY_VERSION_CONFLICT', `La policy è alla versione ${current.version}, non ${request.expectedVersion}.`);
  }
  if (blank(request.reason)) return fail('POLICY_REASON_REQUIRED', 'Ogni modifica della policy richiede una motivazione.');
  const applied = isDelegationCommand(command)
    ? applyDelegationCommand(request, command)
    : applyCommand(current.document, command, request.now, request.knownAgentKeys);
  if (!applied.ok) return applied;
  const validation = validatePolicyDocument(applied.document);
  if (!validation.ok) {
    return fail('POLICY_INVALID', validation.issues.map((issue) => `${issue.path}: ${issue.message}`).join('; '));
  }
  const classification = classifyPolicyChange(current.document, validation.document);
  if (classification.kind === 'none') return fail('POLICY_NO_CHANGE', 'La modifica non cambia la policy.', classification);
  if (classification.kind === 'loosening') {
    if (actor.kind !== 'owner') {
      return fail(
        'POLICY_LOOSENING_FORBIDDEN',
        `Un agente può solo restringere la policy: ${classification.loosenings.join('; ')}.`,
        classification,
      );
    }
    if (blank(request.evidence)) {
      return fail('POLICY_EVIDENCE_REQUIRED', "L'allentamento richiede le evidenze.", classification);
    }
    if (classification.delegationLoosened) {
      // Concedere, allargare o riattivare una delega chiede i verbali dei gate della sua attività, validi adesso.
      const missing = new Set(
        (validation.document.delegations ?? []).flatMap((d) => {
          const activity = findDelegationActivity(d.activity);
          return activity ? missingDelegationGates(activity, request.delegation?.gates ?? [], request.now) : [];
        }),
      );
      if (missing.size > 0) {
        const missingGates = [...missing].sort();
        return {
          ok: false,
          code: 'DELEGATION_GATE_MISSING',
          message: `Serve un verbale Go o Go limitato, con la revisione e la durata della delega non scadute, per: ${missingGates.join(', ')}.`,
          classification,
          missingGates,
        };
      }
    }
  }
  return {
    ok: true,
    version: current.version + 1,
    document: validation.document,
    changeKind: classification.kind,
    classification,
  };
}
