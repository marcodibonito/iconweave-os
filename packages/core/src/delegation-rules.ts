import { romeDate } from './deadline-rules.js';
import type { GateKey } from './gate-rules.js';

// Deleghe a gradi (puntata 80; regole 1, 6, 9 e 12 di CLAUDE.md). Una delega è un permesso stretto, a termine e revocabile
// che il proprietario scrive nella policy a versioni: il CEO può fare da solo UNA cosa, aprire i compiti che ha appena
// proposto, entro agenti, quantità al giorno, tetto per compito, plafond, scadenza e regola di arresto. Qui stanno il
// registro chiuso delle attività, la forma della delega, i limiti e le regole calcolate (gate, sospensione, scadenza,
// arresto); la decisione su un uso è `evaluateDelegation` del Governor. Le stesse regole le impone il database (migrazione
// 0068). Nessun framework, database, rete o LLM; l'orologio arriva da fuori. Nel dubbio si nega.

/** Gradi di autonomia del CEO che una delega può dare (il grado A è «osserva e suggerisce»: nessuna delega). */
export const DELEGATION_GRADES = ['B', 'C', 'D'] as const;
export type DelegationGrade = (typeof DELEGATION_GRADES)[number];

export const DELEGATION_ACTIVITY_KEYS = ['task.open', 'initiative.draft', 'research.start'] as const;
export type DelegationActivityKey = (typeof DELEGATION_ACTIVITY_KEYS)[number];

export interface DelegationActivity {
  key: DelegationActivityKey;
  grade: DelegationGrade;
  /** Gate il cui ultimo verbale deve essere un Go (anche limitato) con revisione e durata della delega non passate. */
  gates: readonly GateKey[];
  /** Falso: dichiarata ma non realizzata, MAI concedibile. */
  available: boolean;
}

/** Registro chiuso delle attività delegabili. Solo `task.open` è realizzata. */
export const DELEGATION_ACTIVITIES: Readonly<Record<DelegationActivityKey, DelegationActivity>> = Object.freeze({
  'task.open': { key: 'task.open', grade: 'B', gates: ['G2'], available: true },
  'initiative.draft': { key: 'initiative.draft', grade: 'C', gates: ['G3'], available: false },
  'research.start': { key: 'research.start', grade: 'D', gates: ['G4', 'G5'], available: false },
});

export function findDelegationActivity(key: unknown): DelegationActivity | undefined {
  return typeof key === 'string' && (DELEGATION_ACTIVITY_KEYS as readonly string[]).includes(key)
    ? DELEGATION_ACTIVITIES[key as DelegationActivityKey]
    : undefined;
}

/** L'unico agente che può ricevere una delega. */
export const DELEGATE_AGENT_KEY = 'ceo';
/** Agenti a cui il CEO può affidare un compito con una delega: mai sé stesso (regola 11). */
export const DELEGATION_TARGET_AGENT_KEYS = ['cfo', 'cmo', 'cto', 'rnd'] as const;
export type DelegationTargetAgentKey = (typeof DELEGATION_TARGET_AGENT_KEYS)[number];

/** Durata massima di una delega dalla concessione (proposta, da confermare): oltre serve una concessione nuova. */
export const DELEGATION_MAX_DAYS = 30;
export const DELEGATION_MAX_MS = DELEGATION_MAX_DAYS * 86_400_000;

/** Limiti ammessi dei numeri (proposti, uguali ai controlli del database). Importi in centesimi di euro. */
export const DELEGATION_BOUNDS = Object.freeze({
  maxPerDay: { min: 1, max: 5 },
  maxCostCentsPerTask: { min: 1, max: 1_000 },
  plafondCents: { min: 1, max: 10_000 },
  stopAfterCancelled: { min: 1, max: 5 },
} as const);
export type DelegationNumberField = keyof typeof DELEGATION_BOUNDS;

/** Valori proposti per il modulo: non approvati e MAI applicati da soli. */
export const PROPOSED_DELEGATION_VALUES = Object.freeze({
  maxPerDay: 1,
  maxCostCentsPerTask: 200,
  plafondCents: 1_000,
  heartbeatAllowed: false,
  durationDays: 14,
  stopAfterCancelled: 2,
} as const);

export interface Delegation {
  /** Generato dal server e mai riusato: una concessione nuova riparte da zero. */
  id: string;
  agentKey: string;
  activity: DelegationActivityKey;
  targetAgents: string[];
  /** Compiti aperti al giorno (Europe/Rome). */
  maxPerDay: number;
  /** Tetto di spesa dei modelli di ogni compito aperto. */
  maxCostCentsPerTask: number;
  /** Somma dei tetti dei compiti aperti, mai liberata. */
  plafondCents: number;
  /** Il compito aperto nasce col battito acceso; se falso il battito non lo tocca finché il proprietario non lo prende. */
  heartbeatAllowed: boolean;
  grantedAt: string;
  expiresAt: string;
  /** Compiti aperti con la delega e poi annullati: raggiunto il numero, la delega è ferma per sempre. */
  stopAfterCancelled: number;
  suspension: { reason: string; at: string } | null;
}

const DELEGATION_KEYS = [
  'id',
  'agentKey',
  'activity',
  'targetAgents',
  'maxPerDay',
  'maxCostCentsPerTask',
  'plafondCents',
  'heartbeatAllowed',
  'grantedAt',
  'expiresAt',
  'stopAfterCancelled',
  'suspension',
] as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const isInstant = (value: unknown): value is string =>
  typeof value === 'string' && ISO_INSTANT.test(value) && !Number.isNaN(Date.parse(value));
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export interface DelegationIssue {
  path: string;
  message: string;
}

/**
 * Problemi di forma dell'elenco `delegations` di una policy (vuoto = valido). Forma esatta, nessun campo ignoto, solo il
 * CEO, solo attività disponibili, agenti ammessi e mai il CEO, numeri nei limiti, plafond non sotto il tetto di un compito,
 * scadenza dopo la concessione ed entro `DELEGATION_MAX_DAYS`, al più una delega per agente e attività.
 */
export function delegationIssues(value: unknown, path = '$.delegations'): DelegationIssue[] {
  if (!Array.isArray(value)) return [{ path, message: 'Non è una lista' }];
  const issues: DelegationIssue[] = [];
  const add = (where: string, message: string) => issues.push({ path: where, message });
  const ids = new Set<unknown>();
  const pairs = new Set<string>();
  value.forEach((item: unknown, index) => {
    const at = `${path}[${index}]`;
    if (!isObject(item)) return add(at, 'Non è un oggetto');
    for (const key of Object.keys(item)) if (!(DELEGATION_KEYS as readonly string[]).includes(key)) add(`${at}.${key}`, 'Campo ignoto');
    for (const key of DELEGATION_KEYS) if (!Object.hasOwn(item, key)) add(`${at}.${key}`, 'Campo mancante');
    if (typeof item.id !== 'string' || !UUID.test(item.id)) add(`${at}.id`, 'Identificativo non valido');
    else if (ids.has(item.id)) add(`${at}.id`, 'Identificativo doppio');
    ids.add(item.id);
    if (item.agentKey !== DELEGATE_AGENT_KEY) add(`${at}.agentKey`, 'Solo il CEO può ricevere una delega');
    const activity = findDelegationActivity(item.activity);
    if (!activity) add(`${at}.activity`, 'Attività sconosciuta');
    else if (!activity.available) add(`${at}.activity`, 'Attività non disponibile: mai concedibile');
    const targets = item.targetAgents;
    if (
      !Array.isArray(targets) ||
      targets.length === 0 ||
      !targets.every((key) => (DELEGATION_TARGET_AGENT_KEYS as readonly unknown[]).includes(key)) ||
      new Set(targets).size !== targets.length
    ) {
      add(`${at}.targetAgents`, `Agenti: almeno uno tra ${DELEGATION_TARGET_AGENT_KEYS.join(', ')}, senza ripetizioni, mai il CEO`);
    }
    for (const [field, { min, max }] of Object.entries(DELEGATION_BOUNDS)) {
      const number = item[field];
      if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < min || number > max) {
        add(`${at}.${field}`, `Intero da ${min} a ${max}`);
      }
    }
    if (
      typeof item.plafondCents === 'number' &&
      typeof item.maxCostCentsPerTask === 'number' &&
      item.plafondCents < item.maxCostCentsPerTask
    ) {
      add(`${at}.plafondCents`, 'Il plafond non è più basso del tetto di un compito');
    }
    if (typeof item.heartbeatAllowed !== 'boolean') add(`${at}.heartbeatAllowed`, 'Sì o no');
    if (!isInstant(item.grantedAt)) add(`${at}.grantedAt`, 'Istante della concessione non valido');
    if (!isInstant(item.expiresAt)) add(`${at}.expiresAt`, 'Scadenza obbligatoria e valida');
    if (isInstant(item.grantedAt) && isInstant(item.expiresAt)) {
      const length = Date.parse(item.expiresAt) - Date.parse(item.grantedAt);
      if (length <= 0) add(`${at}.expiresAt`, 'La scadenza è dopo la concessione');
      if (length > DELEGATION_MAX_MS) add(`${at}.expiresAt`, `Al più ${DELEGATION_MAX_DAYS} giorni dalla concessione`);
    }
    const suspension = item.suspension;
    if (
      suspension !== null &&
      (!isObject(suspension) ||
        Object.keys(suspension).sort().join(',') !== 'at,reason' ||
        typeof suspension.reason !== 'string' ||
        suspension.reason.trim() === '' ||
        !isInstant(suspension.at))
    ) {
      add(`${at}.suspension`, 'Sospensione non valida: motivo e istante');
    }
    const pair = `${String(item.agentKey)} ${String(item.activity)}`;
    if (pairs.has(pair)) add(at, 'Al più una delega per agente e attività');
    pairs.add(pair);
  });
  return issues;
}

/** Vero se il documento nomina almeno una delega (anche in una forma non valida): senza, nulla si valuta. */
export function documentHasDelegations(document: unknown): boolean {
  if (!isObject(document) || !Object.hasOwn(document, 'delegations')) return false;
  return !Array.isArray(document.delegations) || document.delegations.length > 0;
}

/** Deleghe del documento: vuoto se non ce ne sono, `null` se la forma non è valida (nulla è ammesso). */
export function delegationsOf(document: unknown): Delegation[] | null {
  if (!isObject(document)) return null;
  if (!Object.hasOwn(document, 'delegations')) return [];
  return delegationIssues(document.delegations).length === 0 ? (document.delegations as Delegation[]) : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Gate
// ---------------------------------------------------------------------------------------------------------------

/** Ultimo verbale di un gate, quanto basta per le deleghe. */
export interface DelegationGateDecision {
  gateKey: string;
  version: number;
  decision: string;
  reviewOn: string;
  /** «Delega fino a» del verbale (AAAA-MM-GG, il giorno stesso vale ancora); null = nessun limite. */
  delegationUntil: string | null;
}

export const DELEGATION_GATE_STATES = ['ok', 'no_decision', 'no_go', 'review_overdue', 'delegation_ended'] as const;
export type DelegationGateState = (typeof DELEGATION_GATE_STATES)[number];

/**
 * Stato di un gate: valgono solo Go o Go limitato, con la data di revisione e la durata della delega firmata nel verbale non
 * passate (giorno di Roma, il giorno stesso vale ancora). Con entrambe passate si dice la revisione.
 */
export function delegationGateState(latest: DelegationGateDecision | undefined, now: Date): DelegationGateState {
  if (!latest) return 'no_decision';
  if (latest.decision !== 'go' && latest.decision !== 'go_limited') return 'no_go';
  const today = romeDate(now);
  if (latest.reviewOn < today) return 'review_overdue';
  return latest.delegationUntil !== null && latest.delegationUntil < today ? 'delegation_ended' : 'ok';
}

/** Gate richiesti dall'attività che adesso non valgono (attività sconosciuta: nessun gate può bastare, si veda chi chiama). */
export function missingDelegationGates(
  activity: DelegationActivity,
  latest: readonly DelegationGateDecision[],
  now: Date,
): GateKey[] {
  return activity.gates.filter((gate) => delegationGateState(latest.find((row) => row.gateKey === gate), now) !== 'ok');
}

// ---------------------------------------------------------------------------------------------------------------
// Validità calcolata
// ---------------------------------------------------------------------------------------------------------------

/** Perché una delega non vale, nell'ordine in cui si controlla. Null = vale. */
export const DELEGATION_INVALID_CODES = [
  'DELEGATION_MISSING',
  'DELEGATION_SUSPENDED',
  'DELEGATION_EXPIRED',
  'GATE_MISSING',
  'STOP_RULE_REACHED',
] as const;
export type DelegationInvalidCode = (typeof DELEGATION_INVALID_CODES)[number];

/** Scadenza: all'istante esatto non vale più. Una data illeggibile vale come scaduta. */
export const delegationExpired = (delegation: Pick<Delegation, 'expiresAt'>, now: Date): boolean => {
  const expires = Date.parse(delegation.expiresAt);
  return Number.isNaN(expires) || expires <= now.getTime();
};

export function delegationInvalidity(input: {
  delegation: Delegation | null;
  gates: readonly DelegationGateDecision[];
  /** Compiti aperti con questa delega e poi annullati. */
  cancelled: number;
  now: Date;
}): DelegationInvalidCode | null {
  const { delegation, now } = input;
  const activity = delegation ? findDelegationActivity(delegation.activity) : undefined;
  if (!delegation || !activity?.available) return 'DELEGATION_MISSING';
  if (delegation.suspension) return 'DELEGATION_SUSPENDED';
  if (delegationExpired(delegation, now)) return 'DELEGATION_EXPIRED';
  if (missingDelegationGates(activity, input.gates, now).length > 0) return 'GATE_MISSING';
  if (input.cancelled >= delegation.stopAfterCancelled) return 'STOP_RULE_REACHED';
  return null;
}

/**
 * Perché il battito non tocca un compito aperto con una delega (finché il proprietario non lo prende in carico): la delega
 * non vale più, il responsabile non è più tra gli agenti ammessi, oppure la delega non ammette il battito. La quantità del
 * giorno e il plafond raggiunti NON fermano i compiti già aperti.
 */
export const DELEGATION_HOLD_CODES = [...DELEGATION_INVALID_CODES, 'AGENT_OUT_OF_SCOPE', 'HEARTBEAT_NOT_ALLOWED'] as const;
export type DelegationHoldCode = (typeof DELEGATION_HOLD_CODES)[number];

export function delegationHold(input: {
  delegation: Delegation | null;
  gates: readonly DelegationGateDecision[];
  cancelled: number;
  /** Responsabile del compito adesso. */
  taskAgentKey: string;
  now: Date;
}): DelegationHoldCode | null {
  const invalid = delegationInvalidity(input);
  if (invalid || !input.delegation) return invalid ?? 'DELEGATION_MISSING';
  if (!input.delegation.targetAgents.includes(input.taskAgentKey)) return 'AGENT_OUT_OF_SCOPE';
  return input.delegation.heartbeatAllowed ? null : 'HEARTBEAT_NOT_ALLOWED';
}

/**
 * Tetto di un compito aperto con una delega e non ancora preso in carico, in decimillesimi di euro: il più basso tra
 * l'importo impegnato all'apertura e il tetto del compito di adesso. Alzarlo o toglierlo a mano non allarga la delega.
 */
export function delegatedTaskCapEur(committedCents: number, taskMaxCostEur: bigint | null): bigint {
  const committed = BigInt(committedCents) * 100n;
  return taskMaxCostEur !== null && taskMaxCostEur < committed ? taskMaxCostEur : committed;
}

/** La prossima chiamata ci sta: impegnato (addebitato più prenotato) più il suo costo massimo entro il tetto. */
export const delegatedTaskCallFits = (input: { capEur: bigint; committedEur: bigint; reservationEur: bigint }): boolean =>
  input.committedEur + input.reservationEur <= input.capEur;
