import { z } from 'zod';
import { AGENT_TASK_AGENT_KEYS, AGENT_TASK_STATUSES, HEARTBEAT_SKIP_CODE_VALUES } from './agent-tasks.js';
import { DELEGATION_ACTIVITY_VALUES, DELEGATION_INVALID_CODE_VALUES } from './delegations.js';
import { MODEL_EFFORT_VALUES, MODEL_ROUTE_VALUES } from './models.js';

// Organigramma degli agenti (puntata 89): `GET /agents/overview`, la squadra in una sola lettura. Solo conteggi, codici,
// date e somme decimali esatte in stringa: nessun testo dei modelli, nessun titolo di compito, nessun nome di cliente o
// indirizzo. La forma è chiusa (`.strict()` a ogni livello), così un campo in più fa fallire le prove.
// La regola dei segnali sta in `agent-overview-rules.ts` di core; qui le copie dei codici (controllate da una prova).

/** Segnali, in ordine fisso (copia di `AGENT_OVERVIEW_SIGNALS` di core). */
export const AGENT_OVERVIEW_SIGNAL_VALUES = [
  'AGENT_INACTIVE',
  'NO_MODEL',
  'BUDGET_STOPPED',
  'BUDGET_NEAR',
  'TASKS_BLOCKED',
  'MESSAGES_WAITING_24H',
  'PROPOSALS_TO_DECIDE',
  'CLOSURES_TO_DECIDE',
  'QUESTIONS_TO_ANSWER',
  'HEARTBEAT_SKIPPING',
  'DELEGATION_SUSPENDED',
  'DELEGATION_EXPIRED',
] as const;
export type AgentOverviewSignalValue = (typeof AGENT_OVERVIEW_SIGNAL_VALUES)[number];

/** Reparti sotto il CEO, nell'ordine della pagina (copia di `AGENT_OVERVIEW_DEPARTMENTS` di core). */
export const AGENT_OVERVIEW_DEPARTMENT_VALUES = ['cfo', 'cmo', 'cto', 'rnd'] as const;
export type AgentOverviewDepartmentValue = (typeof AGENT_OVERVIEW_DEPARTMENT_VALUES)[number];

/** Soglie proposte (copie di core): messaggi in attesa da oltre 24 ore, tetto dell'agente dall'80%. */
export const AGENT_OVERVIEW_MESSAGE_WAITING_HOURS_VALUE = 24;
export const AGENT_OVERVIEW_BUDGET_NEAR_PERCENT_VALUE = 80;

const iso = z.iso.datetime({ offset: true });
const count = z.number().int().min(0);
/** Euro con quattro decimali, anche negativo (residuo oltre il tetto). */
const eur4 = z.string().regex(/^-?\d+\.\d{4}$/);
/** Euro con al più due decimali (tetti scritti dal proprietario). */
const eurLimit = z.string().regex(/^\d+(?:\.\d{1,2})?$/);
const agentKey = z.enum(AGENT_TASK_AGENT_KEYS);

const modelEntrySchema = z.strictObject({
  entryId: z.guid(),
  key: z.string(),
  label: z.string(),
  route: z.enum(MODEL_ROUTE_VALUES),
  modelId: z.string(),
  active: z.boolean(),
});

const reportBriefSchema = z.strictObject({
  id: z.guid(),
  taskKey: z.string(),
  status: z.string(),
  outcomeCode: z.string().nullable(),
  origin: z.string(),
  requestedAt: iso,
  finishedAt: iso.nullable(),
});

const delegationBriefSchema = z.strictObject({
  id: z.string(),
  activity: z.enum(DELEGATION_ACTIVITY_VALUES),
  /** Il CEO è il delegato; un reparto è tra gli agenti a cui il CEO può affidare compiti. */
  role: z.enum(['delegate', 'target']),
  /** null = in regola adesso; altrimenti il motivo (le stesse regole di `GET /delegations`). */
  invalid: z.enum(DELEGATION_INVALID_CODE_VALUES).nullable(),
  expiresAt: iso,
  heartbeatAllowed: z.boolean(),
});

export const agentOverviewAgentSchema = z.strictObject({
  agentKey,
  /** Il CEO coordina, gli altri sono reparti. */
  role: z.enum(['coordinator', 'department']),
  /** Riga presente nel registro degli agenti dell'azienda. */
  registered: z.boolean(),
  active: z.boolean(),
  model: z
    .strictObject({
      version: z.number().int().min(1),
      effort: z.enum(MODEL_EFFORT_VALUES),
      primary: modelEntrySchema,
      fallback: modelEntrySchema.nullable(),
    })
    .nullable(),
  tasks: z.strictObject({
    /** Compiti di cui l'agente è responsabile, per stato (tutti e sette gli stati, anche a zero). */
    byStatus: z.strictObject(Object.fromEntries(AGENT_TASK_STATUSES.map((status) => [status, count])) as Record<(typeof AGENT_TASK_STATUSES)[number], typeof count>),
    /** Non conclusi: proposto, aperto, in corso, bloccato. */
    notFinal: count,
  }),
  subtasks: z.strictObject({
    /** Sotto-compiti non conclusi di cui l'agente è responsabile. */
    openAsChild: count,
    /** Compiti dell'agente non conclusi con almeno un sotto-compito non concluso. */
    parentsWithOpenChildren: count,
    /** Sotto-compiti non conclusi dei compiti di questo agente, per agente del figlio. */
    openChildrenByAgent: z.strictObject(Object.fromEntries(AGENT_TASK_AGENT_KEYS.map((key) => [key, count])) as Record<(typeof AGENT_TASK_AGENT_KEYS)[number], typeof count>),
  }),
  messages: z.strictObject({
    /** Messaggi del proprietario in attesa di risposta sui compiti non conclusi dell'agente. */
    waiting: count,
    /** Di questi, scritti da oltre `AGENT_OVERVIEW_MESSAGE_WAITING_HOURS_VALUE` ore. */
    waitingOverThreshold: count,
    oldestWaitingAt: iso.nullable(),
  }),
  /** Compiti proposti dal CEO da accettare o rifiutare: solo sulla scheda del CEO (altrove 0). */
  proposalsToDecide: count,
  /** Chiusure proposte dall'agente sui suoi compiti, in attesa del proprietario (puntata 91). */
  closuresToDecide: count,
  /** Compiti dell'agente con domande senza una risposta del proprietario (puntata 98). */
  questionsToAnswer: count,
  budget: z.strictObject({
    /** Tetto proprio in vigore; null = nessun tetto proprio (vale solo quello generale). */
    limitEur: eurLimit.nullable(),
    spentEur: eur4,
    reservedEur: eur4,
    committedEur: eur4,
    remainingEur: eur4.nullable(),
    percent: z.number().int().min(0).nullable(),
    crossedThresholds: z.array(z.number().int()),
    blocked: z.boolean(),
  }),
  delegations: z.array(delegationBriefSchema),
  lastReport: reportBriefSchema.nullable(),
  lastTaskUpdate: reportBriefSchema.extend({ agentTaskId: z.guid().nullable() }).nullable(),
  heartbeatSkips: z.strictObject({
    /** Salti del battito in corso (con un motivo) sui compiti non conclusi dell'agente. */
    total: count,
    byCode: z.array(z.strictObject({ code: z.enum(HEARTBEAT_SKIP_CODE_VALUES), count })),
    oldestSince: iso.nullable(),
  }),
  signals: z.array(z.enum(AGENT_OVERVIEW_SIGNAL_VALUES)),
});
export type AgentOverviewAgentResponse = z.output<typeof agentOverviewAgentSchema>;

export const agentOverviewLinkSchema = z.strictObject({
  from: z.literal('ceo'),
  to: z.enum(AGENT_OVERVIEW_DEPARTMENT_VALUES),
  /** Sotto-compiti non conclusi del reparto con un padre del CEO. */
  openSubtasks: count,
  /** Almeno una delega in regola del CEO copre questo reparto. */
  coveredByDelegation: z.boolean(),
});
export type AgentOverviewLinkResponse = z.output<typeof agentOverviewLinkSchema>;

export const agentOverviewResponseSchema = z.strictObject({
  timeZone: z.literal('Europe/Rome'),
  now: iso,
  /** Mese di Roma della spesa (AAAA-MM). */
  month: z.string().regex(/^\d{4}-\d{2}$/),
  emergencyStop: z.boolean(),
  /** Tetto generale del mese; null se il proprietario non l'ha fissato. */
  generalMonthlyLimitEur: eurLimit.nullable(),
  /** Il battito è acceso per l'azienda (ultima versione). */
  heartbeatEnabled: z.boolean(),
  thresholds: z.strictObject({ messageWaitingHours: z.number().int(), budgetNearPercent: z.number().int() }),
  agents: z.array(agentOverviewAgentSchema),
  links: z.array(agentOverviewLinkSchema),
});
export type AgentOverviewResponse = z.output<typeof agentOverviewResponseSchema>;
