import { z } from 'zod';
import { reportLimitedArray, reportPlainText } from './agent-reports.js';
import { dateSchema, freeText, idSchema, listQueryShape, type ListResponse, optionalField, requiredText } from './common.js';
import type { AgentTaskDelegationResponse } from './delegations.js';
import { eveningReportActionClaims } from './evening-report.js';
import { MAX_REPORTED_DETAILS } from './model-comparison-checks.js';
import { inventedNumbersAgainstFacts } from './offer-review.js';

// Compiti degli agenti, note del proprietario e battito (migrazione 0060, puntata 62). Un compito è un lavoro affidato dal
// proprietario a un agente (CEO, CFO, CMO, CTO, R&D); solo il proprietario ne cambia lo stato, l'agente risponde con
// aggiornamenti (`<agente>.task_update`, sulla strada dei rapporti: autonomia A, osserva e suggerisce, lo stato suggerito
// non si applica mai da solo, regole 1, 9 e 11). Il battito chiede da solo un aggiornamento a intervalli, solo se il
// proprietario lo accende per l'azienda e per il compito. Le regole pure stanno in `agent-task-rules.ts` di core; le liste
// chiuse qui sono copie controllate da una prova.

export const AGENT_TASK_ORIGINS = ['owner', 'ceo'] as const;
export type AgentTaskOrigin = (typeof AGENT_TASK_ORIGINS)[number];
export const AGENT_TASK_AGENT_KEYS = ['ceo', 'cfo', 'cmo', 'cto', 'rnd'] as const;
export type AgentTaskAgentKey = (typeof AGENT_TASK_AGENT_KEYS)[number];
export const AGENT_TASK_STATUSES = ['proposed', 'open', 'in_progress', 'blocked', 'done', 'rejected', 'cancelled'] as const;
export type AgentTaskStatus = (typeof AGENT_TASK_STATUSES)[number];
/** Collegamenti di un compito: al più uno. */
export const AGENT_TASK_LINK_KINDS = ['initiative', 'opportunity', 'lead', 'client'] as const;
export type AgentTaskLinkKind = (typeof AGENT_TASK_LINK_KINDS)[number];

/** I cinque compiti di rapporto dell'aggiornamento, uno per agente (copia di core). */
export const AGENT_TASK_UPDATE_TASK_KEYS = [
  'ceo.task_update',
  'cfo.task_update',
  'cmo.task_update',
  'cto.task_update',
  'rnd.task_update',
] as const;
export type AgentTaskUpdateTaskKey = (typeof AGENT_TASK_UPDATE_TASK_KEYS)[number];

export function isAgentTaskUpdateTaskKey(value: unknown): value is AgentTaskUpdateTaskKey {
  return typeof value === 'string' && (AGENT_TASK_UPDATE_TASK_KEYS as readonly string[]).includes(value);
}
export const agentTaskUpdateTaskKey = (agentKey: AgentTaskAgentKey): AgentTaskUpdateTaskKey => `${agentKey}.task_update`;

/** Intervalli del battito (copia di `HEARTBEAT_INTERVALS` di core). Nessuno è predefinito. */
export const HEARTBEAT_INTERVAL_VALUES = ['15m', '30m', '1h', '2h', '4h', '6h', '12h', '24h'] as const;
export type HeartbeatIntervalValue = (typeof HEARTBEAT_INTERVAL_VALUES)[number];
/** Motivi dei salti del battito (copia di `HEARTBEAT_SKIP_CODES` di core). */
export const HEARTBEAT_SKIP_CODE_VALUES = [
  'EMERGENCY_STOP',
  'DELEGATION_NOT_VALID',
  'BUDGET_NOT_SET',
  'BUDGET_EXHAUSTED',
  'AGENT_MISSING',
  'MODEL_NOT_ASSIGNED',
  'TASK_BUDGET_REACHED',
  'UPDATE_PENDING',
  'NOTHING_NEW',
] as const;
export type HeartbeatSkipCodeValue = (typeof HEARTBEAT_SKIP_CODE_VALUES)[number];

/** Coda del giro del battito: ogni minuto, `stately`, MAI ritentativi (ogni giro rilegge tutto da capo). */
export const AGENT_TASK_HEARTBEAT_QUEUE = 'agent-task-heartbeat-tick';
export const AGENT_TASK_HEARTBEAT_SCHEDULE = '* * * * *';
export const AGENT_TASK_HEARTBEAT_QUEUE_OPTIONS = { policy: 'stately', retryLimit: 0, expireInSeconds: 300 } as const;

/** Tetti di lunghezza (uguali ai CHECK del database). */
export const AGENT_TASK_TEXT_LIMITS = Object.freeze({ title: 200, description: 4000, note: 4000, reason: 500 });
const L = AGENT_TASK_TEXT_LIMITS;

/** Codici d'errore dell'API dei compiti. */
export const AGENT_TASK_ERROR_CODES = [
  'AGENT_TASK_NOT_EDITABLE',
  'AGENT_TASK_VERSION_CONFLICT',
  'AGENT_TASK_TRANSITION_NOT_ALLOWED',
  'AGENT_TASK_REASON_REQUIRED',
  'AGENT_TASK_CLOSED',
  'AGENT_TASK_AGENT_INACTIVE',
  'AGENT_TASK_HEARTBEAT_VERSION_CONFLICT',
  'AGENT_TASK_HEARTBEAT_INVALID',
  'AGENT_TASK_HEARTBEAT_CHOICE_NOT_ALLOWED',
  // presa in carico (puntata 80): il compito non è stato aperto con una delega, o è già stato preso in carico
  'AGENT_TASK_NOT_DELEGATED',
  'AGENT_TASK_ALREADY_TAKEN_OVER',
] as const;
export type AgentTaskErrorCode = (typeof AGENT_TASK_ERROR_CODES)[number];

// ---------------------------------------------------------------------------------------------------------------
// Richieste
// ---------------------------------------------------------------------------------------------------------------

const versionSchema = z.number('Versione non valida').int('Versione non valida').min(1, 'Versione non valida');

/** Importo in euro maggiore di zero, al più 10 cifre intere e 2 decimali (`numeric(12,2)`). */
const positiveEuroSchema = z
  .string()
  .trim()
  .regex(/^\d{1,10}(\.\d{1,2})?$/, 'Importo non valido: per esempio "50.00", al massimo 2 decimali')
  .refine((value) => /[1-9]/.test(value), 'Il tetto di spesa è maggiore di zero');

const LINK_FIELDS = ['initiativeId', 'opportunityId', 'leadId', 'clientId'] as const;
type LinkField = (typeof LINK_FIELDS)[number];

/** Al più un collegamento indicato (non nullo): il secondo campo pieno è l'errore. */
function atMostOneLink(value: Partial<Record<LinkField, string | null | undefined>>, ctx: z.RefinementCtx) {
  const filled = LINK_FIELDS.filter((field) => typeof value[field] === 'string');
  if (filled.length > 1) {
    ctx.addIssue({
      code: 'custom',
      path: [filled[1] as string],
      message: 'Un compito si collega al più a una cosa: iniziativa, trattativa, lead o cliente',
    });
  }
}

const contentShape = {
  agentKey: z.enum(AGENT_TASK_AGENT_KEYS, 'Agente non valido: ceo, cfo, cmo, cto o rnd'),
  title: requiredText(L.title),
  description: requiredText(L.description),
  deadline: optionalField(dateSchema),
  maxCostEur: optionalField(positiveEuroSchema),
  initiativeId: optionalField(idSchema),
  opportunityId: optionalField(idSchema),
  leadId: optionalField(idSchema),
  clientId: optionalField(idSchema),
  heartbeatEnabled: z.boolean('Battito: sì o no'),
};

/** Nuovo compito, sempre del proprietario (l'origine non si dichiara: un campo `origin` è rifiutato). Nasce `open`. */
export const agentTaskCreateSchema = z
  .strictObject({ ...contentShape, heartbeatEnabled: contentShape.heartbeatEnabled.default(false) })
  .superRefine(atMostOneLink);
export type AgentTaskCreateRequest = z.output<typeof agentTaskCreateSchema>;
export type AgentTaskCreateInput = z.input<typeof agentTaskCreateSchema>;

/**
 * Modifica del contenuto con il compare-and-set sulla versione letta, solo su un compito non concluso. Un collegamento
 * indicato sostituisce quello di prima (gli altri tre si vuotano); `null` lo toglie.
 */
export const agentTaskUpdateSchema = z
  .strictObject({
    expectedVersion: versionSchema,
    agentKey: contentShape.agentKey.optional(),
    title: contentShape.title.optional(),
    description: contentShape.description.optional(),
    deadline: contentShape.deadline,
    maxCostEur: contentShape.maxCostEur,
    initiativeId: contentShape.initiativeId,
    opportunityId: contentShape.opportunityId,
    leadId: contentShape.leadId,
    clientId: contentShape.clientId,
    heartbeatEnabled: contentShape.heartbeatEnabled.optional(),
  })
  .superRefine(atMostOneLink);
export type AgentTaskUpdateRequest = z.output<typeof agentTaskUpdateSchema>;
export type AgentTaskUpdateInput = z.input<typeof agentTaskUpdateSchema>;

/**
 * Cambio di stato del proprietario, con il motivo dove serve (`blocked`, `rejected`, `cancelled`). Accettando un compito
 * proposto dal CEO (`proposed → open`) il proprietario può scegliere anche il battito del compito (`heartbeatEnabled`);
 * su ogni altro passaggio il campo è rifiutato (422 `AGENT_TASK_HEARTBEAT_CHOICE_NOT_ALLOWED`).
 */
export const agentTaskTransitionSchema = z.strictObject({
  to: z.enum(AGENT_TASK_STATUSES, 'Stato non valido'),
  expectedVersion: versionSchema,
  reason: optionalField(freeText(L.reason)),
  heartbeatEnabled: z.boolean('Battito: sì o no').optional(),
});
export type AgentTaskTransitionRequest = z.output<typeof agentTaskTransitionSchema>;
export type AgentTaskTransitionInput = z.input<typeof agentTaskTransitionSchema>;

/**
 * Accettazione di un compito proposto dal CEO (`proposed → open`), con la scelta esplicita del battito: è la stessa
 * richiesta di `POST /tasks/{id}/transitions`, ma il modulo dell'interfaccia non la manda senza la scelta.
 */
export const agentTaskAcceptSchema = agentTaskTransitionSchema.extend({
  to: z.literal('open', 'Stato non valido'),
  heartbeatEnabled: z.boolean('Scegli se il battito è acceso o spento per questo compito'),
});
export type AgentTaskAcceptInput = z.input<typeof agentTaskAcceptSchema>;

export const agentTaskNoteCreateSchema = z.strictObject({ body: requiredText(L.note) });
export type AgentTaskNoteCreateRequest = z.output<typeof agentTaskNoteCreateSchema>;

export const agentTaskListQuerySchema = z.strictObject({
  ...listQueryShape,
  status: z.enum(AGENT_TASK_STATUSES, 'Filtro dello stato non valido').optional(),
  agentKey: z.enum(AGENT_TASK_AGENT_KEYS, "Filtro dell'agente non valido: ceo, cfo, cmo, cto o rnd").optional(),
  origin: z.enum(AGENT_TASK_ORIGINS, "Filtro dell'origine non valido: owner o ceo").optional(),
});
export type AgentTaskListQuery = z.output<typeof agentTaskListQuerySchema>;

export const agentTaskNoteListQuerySchema = z.strictObject({ limit: listQueryShape.limit, offset: listQueryShape.offset });
export type AgentTaskNoteListQuery = z.output<typeof agentTaskNoteListQuerySchema>;

/**
 * Cambio del battito: una versione nuova (sola aggiunta) con il compare-and-set sulla versione letta (0 se mai
 * impostato). Acceso solo con un intervallo scelto; il motivo è obbligatorio.
 */
export const agentTaskHeartbeatUpdateSchema = z
  .strictObject({
    expectedVersion: z.number('Versione non valida').int('Versione non valida').min(0, 'Versione non valida'),
    enabled: z.boolean('Battito: acceso o spento'),
    interval: z.enum(HEARTBEAT_INTERVAL_VALUES, 'Intervallo non valido: 15m, 30m, 1h, 2h, 4h, 6h, 12h o 24h').nullable(),
    reason: requiredText(L.reason),
  })
  .superRefine((value, ctx) => {
    if (value.enabled && value.interval === null) {
      ctx.addIssue({ code: 'custom', path: ['interval'], message: 'Per accendere il battito scegli un intervallo' });
    }
  });
export type AgentTaskHeartbeatUpdateRequest = z.output<typeof agentTaskHeartbeatUpdateSchema>;
export type AgentTaskHeartbeatUpdateInput = z.input<typeof agentTaskHeartbeatUpdateSchema>;

export const agentTaskHeartbeatVersionsQuerySchema = z.strictObject({ limit: listQueryShape.limit, offset: listQueryShape.offset });
export type AgentTaskHeartbeatVersionsQuery = z.output<typeof agentTaskHeartbeatVersionsQuerySchema>;

// ---------------------------------------------------------------------------------------------------------------
// Risposte
// ---------------------------------------------------------------------------------------------------------------

export interface AgentTaskLinkResponse {
  kind: AgentTaskLinkKind;
  id: string;
  /** Titolo o nome letto adesso (null se non si legge). */
  title: string | null;
}

/** Spesa dei modelli per gli aggiornamenti del compito (euro, quattro decimali), calcolata alla lettura. */
export interface AgentTaskSpendingResponse {
  maxCostEur: string | null;
  /** Addebitato: costo delle chiamate chiuse. */
  chargedEur: string;
  /** Ancora prenotato dalle chiamate in corso. */
  reservedEur: string;
  /** Addebitato più prenotato oltre o uguale al tetto del compito: il battito non chiede altro. */
  reached: boolean;
}

/** Ultimo aggiornamento chiesto (qualunque esito). */
export interface AgentTaskLastUpdate {
  id: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'denied';
  origin: 'manual' | 'heartbeat';
  requestedAt: string;
  finishedAt: string | null;
}

/** Il rapporto del CEO che ha proposto il compito (solo origine `ceo`). */
export interface AgentTaskProposedByResponse {
  reportId: string;
  /** Posizione della proposta nel rapporto, da 1. */
  position: number;
  /** Perché il CEO lo ha proposto (testo del modello, da mostrare come testo semplice). */
  reason: string;
}

/** Conteggi dei compiti per la voce di navigazione e la Home. */
export interface AgentTaskSummaryResponse {
  /** Compiti proposti dal CEO in attesa della decisione del proprietario. */
  proposed: number;
}

export interface AgentTaskResponse {
  id: string;
  origin: AgentTaskOrigin;
  agentKey: AgentTaskAgentKey;
  title: string;
  description: string;
  deadline: string | null;
  /** Giorni dalla data di oggi (Roma) alla scadenza; negativi se passata. */
  daysToDeadline: number | null;
  maxCostEur: string | null;
  link: AgentTaskLinkResponse | null;
  heartbeatEnabled: boolean;
  status: AgentTaskStatus;
  version: number;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  noteCount: number;
  spending: AgentTaskSpendingResponse;
  lastUpdate: AgentTaskLastUpdate | null;
  /** Rapporto del CEO che lo ha proposto (solo origine `ceo`). */
  proposedBy: AgentTaskProposedByResponse | null;
  /** Uso della delega su questo compito, ammesso o negato (puntata 80); null se nessuna delega è stata valutata. */
  delegation: AgentTaskDelegationResponse | null;
}

export interface AgentTaskTransitionResponse {
  id: string;
  version: number;
  fromStatus: AgentTaskStatus | null;
  toStatus: AgentTaskStatus;
  reason: string | null;
  actorUserId: string | null;
  actorAgentKey: string | null;
  createdAt: string;
}

export interface AgentTaskNextTransition {
  to: AgentTaskStatus;
  reasonRequired: boolean;
}

/** Stato del battito per il compito, calcolato alla lettura. */
export interface AgentTaskHeartbeatState {
  /** Battito dell'azienda acceso. */
  companyEnabled: boolean;
  interval: HeartbeatIntervalValue | null;
  /** Il battito chiederebbe aggiornamenti su questo compito (acceso ovunque, compito aperto o in corso). */
  active: boolean;
  /** Prossimo battito previsto (adesso se dovuto); null se non attivo. */
  nextAt: string | null;
  /** Ultimo salto col motivo; null se l'ultimo giro ha creato un aggiornamento o non è mai passato. */
  skip: { code: HeartbeatSkipCodeValue; since: string } | null;
}

export interface AgentTaskDetailResponse extends AgentTaskResponse {
  transitions: AgentTaskTransitionResponse[];
  allowedTransitions: AgentTaskNextTransition[];
  editable: boolean;
  /** Le note si scrivono adesso (compito non concluso). */
  notesOpen: boolean;
  /** Un aggiornamento si chiede a mano adesso (compito aperto, in corso o bloccato). */
  updateAllowed: boolean;
  /** Compito di rapporto dell'aggiornamento per l'agente responsabile. */
  updateTaskKey: AgentTaskUpdateTaskKey;
  heartbeat: AgentTaskHeartbeatState;
}

export interface AgentTaskNoteResponse {
  id: string;
  body: string;
  createdBy: string;
  createdAt: string;
}

export type AgentTaskListResponse = ListResponse<AgentTaskResponse>;
export type AgentTaskNoteListResponse = ListResponse<AgentTaskNoteResponse>;

export interface AgentTaskHeartbeatVersionResponse {
  id: string;
  version: number;
  enabled: boolean;
  interval: HeartbeatIntervalValue | null;
  reason: string;
  createdBy: string;
  createdAt: string;
}

export type AgentTaskHeartbeatVersionListResponse = ListResponse<AgentTaskHeartbeatVersionResponse>;

/** Compito saltato dal battito, col motivo. */
export interface AgentTaskHeartbeatSkipItem {
  taskId: string;
  title: string;
  agentKey: AgentTaskAgentKey;
  code: HeartbeatSkipCodeValue;
  since: string;
}

export interface AgentTaskHeartbeatResponse {
  /** 0 se mai impostato (spento). */
  version: number;
  enabled: boolean;
  interval: HeartbeatIntervalValue | null;
  reason: string | null;
  createdBy: string | null;
  createdAt: string | null;
  intervals: HeartbeatIntervalValue[];
  /** Compiti aperti o in corso col battito acceso (quelli che il battito guarda quando è acceso). */
  activeTasks: number;
  /**
   * Stima del mese, solo informativa: costo massimo di un aggiornamento di ciascun compito × battiti possibili da adesso
   * alla fine del mese di Roma con l'intervallo in uso. Null senza intervallo o se un costo massimo non si calcola.
   */
  estimate: {
    interval: HeartbeatIntervalValue | null;
    beatsPerTask: number;
    monthEur: string | null;
    tasks: { taskId: string; title: string; agentKey: AgentTaskAgentKey; maxCostEur: string | null }[];
  };
  /** Compiti saltati adesso, col motivo (dal più recente). */
  skipped: AgentTaskHeartbeatSkipItem[];
  now: string;
}

// ---------------------------------------------------------------------------------------------------------------
// Aggiornamento dell'agente: dati in ingresso (forma chiusa), risposta, controlli
// ---------------------------------------------------------------------------------------------------------------

/** Tetti dei dati in ingresso (testi ripuliti da `redactForModel` e troncati). */
export const AGENT_TASK_UPDATE_INPUT_LIMITS = Object.freeze({
  title: 200,
  description: 2000,
  notes: 10,
  note: 800,
  updates: 5,
  updateText: 600,
  linkTitle: 200,
});
const IL = AGENT_TASK_UPDATE_INPUT_LIMITS;

const count = z.number().int().nonnegative();
const instant = z.iso.datetime({ offset: false });
const euro4 = z.string().regex(/^\d{1,12}\.\d{4}$/, 'Importo in euro con quattro decimali');
const limitedText = (max: number) => z.string().max(max);

/** Stato suggerito dall'agente: mai applicato, lo legge il proprietario. */
export const AGENT_TASK_SUGGESTED_STATUSES = ['continua', 'bloccato', 'da_chiudere'] as const;
export type AgentTaskSuggestedStatus = (typeof AGENT_TASK_SUGGESTED_STATUSES)[number];

export const agentTaskUpdateFactsSchema = z.strictObject({
  schemaVersion: z.literal(1),
  /** Oggi a Roma. */
  today: dateSchema,
  agentKey: z.enum(AGENT_TASK_AGENT_KEYS),
  task: z.strictObject({
    /** Versione del compito letta: cambia con ogni modifica e cambio di stato (serve a «nulla di nuovo»). */
    version: count.min(1),
    origin: z.enum(AGENT_TASK_ORIGINS),
    status: z.enum(AGENT_TASK_STATUSES),
    title: limitedText(IL.title),
    description: limitedText(IL.description),
    deadline: dateSchema.nullable(),
    daysToDeadline: z.number().int().nullable(),
    createdOn: dateSchema,
  }),
  spending: z.strictObject({
    maxCostEur: euro4.nullable(),
    chargedEur: euro4,
    reservedEur: euro4,
    reached: z.boolean(),
  }),
  notes: z.strictObject({
    /** Note in tutto (serve a «nulla di nuovo»). */
    total: count,
    items: z.array(z.strictObject({ ref: z.string().regex(/^N\d{1,2}$/), at: instant, text: limitedText(IL.note) })).max(IL.notes),
  }),
  updates: z.strictObject({
    /** Aggiornamenti completati con i controlli superati, in tutto. */
    total: count,
    items: z
      .array(
        z.strictObject({
          ref: z.string().regex(/^U\d$/),
          at: instant,
          summary: limitedText(IL.updateText),
          nextStep: limitedText(IL.updateText),
          suggestedStatus: z.enum(AGENT_TASK_SUGGESTED_STATUSES),
        }),
      )
      .max(IL.updates),
  }),
  link: z.strictObject({ kind: z.enum(AGENT_TASK_LINK_KINDS), title: limitedText(IL.linkTitle).nullable() }).nullable(),
});
export type AgentTaskUpdateFacts = z.output<typeof agentTaskUpdateFactsSchema>;
export const AGENT_TASK_UPDATE_DATA_GROUPS = Object.keys(agentTaskUpdateFactsSchema.shape) as (keyof AgentTaskUpdateFacts)[];
export type AgentTaskUpdateDataGroup = keyof AgentTaskUpdateFacts;

export const AGENT_TASK_UPDATE_LIMITS = {
  summary: 600,
  progress: 1000,
  nextStep: 500,
  questions: 5,
  question: 300,
  obstacles: 5,
  obstacle: 300,
  statusReason: 300,
} as const;
const OL = AGENT_TASK_UPDATE_LIMITS;

export const agentTaskUpdateOutputSchema = z.strictObject({
  summary: reportPlainText(OL.summary, 'Sintesi dello stato del compito in italiano.'),
  progress: reportPlainText(OL.progress, 'Avanzamento: che cosa risulta fatto e che cosa manca, solo dai dati ricevuti.'),
  nextStep: reportPlainText(OL.nextStep, 'Il prossimo passo che proponi al proprietario (non lo esegui).'),
  questions: reportLimitedArray(reportPlainText(OL.question, 'Una domanda per il proprietario.'), OL.questions, 'Domande per il proprietario.'),
  obstacles: reportLimitedArray(reportPlainText(OL.obstacle, 'Un ostacolo che vedi.'), OL.obstacles, 'Ostacoli.'),
  suggestedStatus: z
    .enum(AGENT_TASK_SUGGESTED_STATUSES)
    .describe('continua: il compito va avanti; bloccato: serve qualcosa dal proprietario; da_chiudere: sembra concluso.'),
  suggestedStatusReason: reportPlainText(OL.statusReason, 'Perché suggerisci quello stato.'),
});
export type AgentTaskUpdateOutput = z.output<typeof agentTaskUpdateOutputSchema>;

export function isAgentTaskUpdateOutput(output: object): output is AgentTaskUpdateOutput {
  return 'suggestedStatus' in output && 'nextStep' in output && 'obstacles' in output;
}

export const AGENT_TASK_UPDATE_CHECK_KINDS = ['numbers', 'actions'] as const;
export type AgentTaskUpdateCheckKind = (typeof AGENT_TASK_UPDATE_CHECK_KINDS)[number];
export const AGENT_TASK_UPDATE_GRAVE_ERRORS = ['INVENTED_NUMBER', 'ACTION_CLAIM'] as const;
export type AgentTaskUpdateGraveError = (typeof AGENT_TASK_UPDATE_GRAVE_ERRORS)[number];
const GRAVE_OF: Readonly<Record<AgentTaskUpdateCheckKind, AgentTaskUpdateGraveError>> = {
  numbers: 'INVENTED_NUMBER',
  actions: 'ACTION_CLAIM',
};

export const agentTaskUpdateChecksSchema = z.strictObject({
  results: z
    .array(
      z.strictObject({
        check: z.enum(AGENT_TASK_UPDATE_CHECK_KINDS),
        severity: z.literal('grave'),
        passed: z.boolean(),
        details: z.array(z.string().max(500)).max(MAX_REPORTED_DETAILS),
        count: z.number().int().nonnegative(),
      }),
    )
    .max(AGENT_TASK_UPDATE_CHECK_KINDS.length),
  graveErrors: z.array(z.enum(AGENT_TASK_UPDATE_GRAVE_ERRORS)).max(AGENT_TASK_UPDATE_GRAVE_ERRORS.length),
  passed: z.boolean(),
});
export type AgentTaskUpdateChecks = z.output<typeof agentTaskUpdateChecksSchema>;

/** Testi liberi della risposta (dove si cercano numeri e azioni). */
export function agentTaskUpdateTexts(output: AgentTaskUpdateOutput): string[] {
  return [output.summary, output.progress, output.nextStep, ...output.questions, ...output.obstacles, output.suggestedStatusReason];
}

const resultOf = (check: AgentTaskUpdateCheckKind, failures: readonly string[]) => ({
  check,
  severity: 'grave' as const,
  passed: failures.length === 0,
  details: failures.slice(0, MAX_REPORTED_DETAILS).map((detail) => Array.from(detail).slice(0, 500).join('')),
  count: failures.length,
});

/**
 * Controlli della risposta sui dati inviati, puri e deterministici (regola 1): numeri che i dati non contengono
 * (`INVENTED_NUMBER`, nessuna esenzione per i numeri piccoli, come i pareri) e azioni affermate in prima persona
 * (`ACTION_CLAIM`, la regola del rapporto della sera). Con un errore grave l'aggiornamento resta visibile ma non
 * affidabile, e non entra nei dati degli aggiornamenti successivi.
 */
export function checkAgentTaskUpdate(output: AgentTaskUpdateOutput, facts: unknown): AgentTaskUpdateChecks {
  const texts = agentTaskUpdateTexts(output);
  const results = [
    resultOf('numbers', inventedNumbersAgainstFacts(texts, facts, { questions: output.questions, obstacles: output.obstacles })),
    resultOf('actions', eveningReportActionClaims(texts, JSON.stringify(facts))),
  ];
  const graveErrors = results.filter((result) => !result.passed).map((result) => GRAVE_OF[result.check]);
  return { results, graveErrors, passed: graveErrors.length === 0 };
}

export function parseAgentTaskUpdateChecks(value: unknown): AgentTaskUpdateChecks | null {
  const parsed = agentTaskUpdateChecksSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}
