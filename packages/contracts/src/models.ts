import { z } from 'zod';
import { dateSchema, type ErrorResponse, idSchema, listQueryShape, requiredText } from './common.js';
import type { ModelBudgetSummary } from './model-budget.js';

// ---------------------------------------------------------------------------------------------------------------
// Un modello per agente, scelto dal proprietario (scheda D03, 17/11/2026; puntata 26)
// ---------------------------------------------------------------------------------------------------------------
// Il proprietario tiene il catalogo dei modelli e assegna a ogni agente una voce principale e una di riserva. La classe
// dei dati di ogni compito e la regione di ogni voce le calcola solo il codice (`@iconweave/core`, `model-rules.ts`):
// qui ne stanno le copie dei valori ammessi (controllate da una prova dell'API) e la forma di richieste e risposte.
// Una forzatura della classe dei dati vale 30 giorni per una terna agente–compito–voce, si revoca una volta e si
// rinnova con un motivo nuovo. Nessuna chiave né credenziale passa da qui.

/** Classi dei dati (copia di `DATA_CLASSES` di `@iconweave/core`). */
export const MODEL_DATA_CLASSES = ['public', 'internal', 'confidential', 'personal'] as const;
export type ModelDataClass = (typeof MODEL_DATA_CLASSES)[number];

/** Regioni in cui un modello tratta i dati (copia di `DATA_REGIONS`). */
export const MODEL_DATA_REGIONS = ['local', 'eu', 'us'] as const;
export type ModelDataRegion = (typeof MODEL_DATA_REGIONS)[number];

/** Strade verso un modello (copia di `MODEL_ROUTES`). */
export const MODEL_ROUTE_VALUES = ['anthropic_api', 'anthropic_bedrock', 'openai', 'openrouter', 'lmstudio', 'openai_chatgpt'] as const;
export type ModelRouteValue = (typeof MODEL_ROUTE_VALUES)[number];

/** Endpoint di OpenAI e OpenRouter (copia di `MODEL_ENDPOINTS`): mondiale o europeo, mai un indirizzo. */
export const MODEL_ENDPOINT_VALUES = ['global', 'eu'] as const;
export type ModelEndpointValue = (typeof MODEL_ENDPOINT_VALUES)[number];

/** Strade con un endpoint nella voce del catalogo (copia di `ENDPOINT_ROUTES`). */
export const MODEL_ENDPOINT_ROUTE_VALUES = ['openai', 'openrouter'] as const;
export type ModelEndpointRouteValue = (typeof MODEL_ENDPOINT_ROUTE_VALUES)[number];

export const isModelEndpointRoute = (route: string): route is ModelEndpointRouteValue =>
  (MODEL_ENDPOINT_ROUTE_VALUES as readonly string[]).includes(route);

/** Livelli di ragionamento (copia di `MODEL_EFFORTS`). */
export const MODEL_EFFORT_VALUES = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type ModelEffortValue = (typeof MODEL_EFFORT_VALUES)[number];

/** Conservazione dichiarata dal fornitore (copia di `MODEL_RETENTIONS`). */
export const MODEL_RETENTION_VALUES = ['standard', 'zero'] as const;
export type ModelRetentionValue = (typeof MODEL_RETENTION_VALUES)[number];

/** Valute dei prezzi (copia di `MODEL_PRICE_CURRENCIES`). */
export const MODEL_PRICE_CURRENCY_VALUES = ['USD', 'EUR'] as const;
export type ModelPriceCurrencyValue = (typeof MODEL_PRICE_CURRENCY_VALUES)[number];

/** Prezzo per milione di token (copia di `MODEL_PRICE_PATTERN`): al più 6 cifre intere e 6 decimali. */
export const MODEL_PRICE_TEXT_PATTERN = /^\d{1,6}(?:\.\d{1,6})?$/;

/** Chiavi dei compiti (copia delle chiavi di `MODEL_TASKS`). */
export const MODEL_TASK_KEYS = ['ceo.briefing', 'ceo.evening_report', 'ceo.initiative_recommendation', 'ceo.offer_assessment', 'ceo.task_planning', 'ceo.task_update', 'cfo.commentary', 'cfo.initiative_review', 'cfo.offer_review', 'cfo.task_update', 'cmo.drafting', 'cmo.initiative_review', 'cmo.lead_qualification', 'cmo.mail_triage', 'cmo.offer_draft', 'cmo.task_update', 'cto.coding', 'cto.initiative_review', 'cto.offer_estimate', 'cto.system_report', 'cto.task_update', 'rnd.initiative_dossier', 'rnd.research', 'rnd.task_update', 'rnd.weekly_review'] as const;
export type ModelTaskKeyValue = (typeof MODEL_TASK_KEYS)[number];

/** Agenti che possono avere un modello (copia di `MODEL_AGENT_KEYS`). */
export const MODEL_AGENT_KEY_VALUES = ['ceo', 'cfo', 'cmo', 'cto', 'rnd'] as const;
export type ModelAgentKeyValue = (typeof MODEL_AGENT_KEY_VALUES)[number];

/** Ruolo di una voce nell'assegnazione. */
export const MODEL_ROLES = ['primary', 'fallback'] as const;
export type ModelRole = (typeof MODEL_ROLES)[number];

/** Motivi per cui una chiamata è negata (copia di `MODEL_DENY_CODES`). */
export const MODEL_DENY_CODE_VALUES = [
  'EMERGENCY_STOP',
  'AGENT_INACTIVE',
  'TASK_UNKNOWN',
  'TASK_NOT_OF_AGENT',
  'MODEL_NOT_ASSIGNED',
  'MODEL_INACTIVE',
  'MODEL_REGION_UNKNOWN',
  'MODEL_CAPABILITY_MISSING',
  'MODEL_DATA_CLASS_DENIED',
] as const;
export type ModelDenyCodeValue = (typeof MODEL_DENY_CODE_VALUES)[number];

/** Motivi per cui una voce si scarta per un compito (sottoinsieme dei precedenti). */
export const MODEL_CANDIDATE_REJECTIONS = ['MODEL_INACTIVE', 'MODEL_REGION_UNKNOWN', 'MODEL_CAPABILITY_MISSING', 'MODEL_DATA_CLASS_DENIED'] as const;
export type ModelCandidateRejection = (typeof MODEL_CANDIDATE_REJECTIONS)[number];

/** Stati di una chiamata nel registro. */
export const MODEL_CALL_STATUSES = ['started', 'completed', 'refused', 'failed', 'denied'] as const;
export type ModelCallStatus = (typeof MODEL_CALL_STATUSES)[number];

/**
 * Codice d'errore di una chiamata chiusa come interrotta (puntata 106, migrazione 0084): il lavoro a cui apparteneva si
 * è fermato durante la chiamata. Stato `failed`, nessun token, addebitata tutta la prenotazione. Copia di
 * `MODEL_CALL_INTERRUPTED_CODE` di @iconweave/core, confrontata da una prova (i contratti non dipendono da core).
 */
export const MODEL_CALL_INTERRUPTED_ERROR_CODE = 'INTERRUPTED';
/** Copia di `MODEL_CALL_ORPHAN_AFTER_MINUTES` di core: dopo quanto una chiamata senza padrone si chiude come interrotta. */
export const MODEL_CALL_ORPHAN_AFTER_MINUTES_VALUE = 120;

/**
 * Esiti per il filtro dell'elenco delle chiamate: gli stati del registro più `interrupted` (chiamate `failed` con il codice
 * `INTERRUPTED`); `failed` esclude le interrotte, così i due insiemi non si sovrappongono.
 */
export const MODEL_CALL_OUTCOME_FILTERS = [...MODEL_CALL_STATUSES, 'interrupted'] as const;
export type ModelCallOutcomeFilter = (typeof MODEL_CALL_OUTCOME_FILTERS)[number];

/** Esito di una chiamata come lo si dice: lo stato del registro, oppure `interrupted` per le chiamate interrotte. */
export function modelCallOutcome(call: { status: ModelCallStatus; errorCode: string | null }): ModelCallOutcomeFilter {
  return call.status === 'failed' && call.errorCode === MODEL_CALL_INTERRUPTED_ERROR_CODE ? 'interrupted' : call.status;
}

/**
 * Stato di una forzatura, calcolato e mai salvato, in quest'ordine di precedenza:
 * - `revoked`: revocata dal proprietario;
 * - `expired`: oltre i 30 giorni;
 * - `superseded`: l'assegnazione corrente dell'agente non usa più quella voce, quindi non vale (tornerebbe a valere
 *   solo se la voce fosse riassegnata, e anche allora l'API chiede di nuovo la conferma della forzatura);
 * - `active`: vale adesso.
 */
export const MODEL_OVERRIDE_STATUSES = ['active', 'expired', 'revoked', 'superseded'] as const;
export type ModelOverrideStatus = (typeof MODEL_OVERRIDE_STATUSES)[number];

/** Tipi d'audit del proprietario sui modelli (migrazione 0020); sono anche in `AUDIT_KINDS` (prova in modelli.test.ts). */
export const MODEL_AUDIT_KINDS = [
  'model_catalog_changed',
  'model_assignment_changed',
  'model_override_created',
  'model_override_revoked',
  'model_budget_changed',
  'agent_budget_changed',
] as const;
export type ModelAuditKind = (typeof MODEL_AUDIT_KINDS)[number];

/**
 * Giorni prima della scadenza da cui una forzatura ancora attiva si può rinnovare (copia di `OVERRIDE_RENEW_WINDOW_DAYS`
 * di core, controllata da una prova; la stessa finestra fa partire l'avviso Telegram della forzatura in scadenza).
 */
export const OVERRIDE_RENEW_WINDOW_DAYS = 7;
/** Durata di una forzatura (copia di `OVERRIDE_TTL_DAYS`). */
export const MODEL_OVERRIDE_TTL_DAYS = 30;

// Codici d'errore dei modelli (oltre a REQUEST_INVALID, NOT_FOUND, REFERENCE_INVALID, DUPLICATE, DATABASE_UNAVAILABLE).
export const MODEL_CATALOG_VERSION_CONFLICT = 'MODEL_CATALOG_VERSION_CONFLICT' as const;
export const MODEL_ASSIGNMENT_VERSION_CONFLICT = 'MODEL_ASSIGNMENT_VERSION_CONFLICT' as const;
export const MODEL_DATA_CLASS_VIOLATION = 'MODEL_DATA_CLASS_VIOLATION' as const;
export const MODEL_FORCE_MISMATCH = 'MODEL_FORCE_MISMATCH' as const;
export const MODEL_FORCE_NOT_NEEDED = 'MODEL_FORCE_NOT_NEEDED' as const;
export const MODEL_OVERRIDE_ALREADY_REVOKED = 'MODEL_OVERRIDE_ALREADY_REVOKED' as const;
export const MODEL_OVERRIDE_NOT_RENEWABLE = 'MODEL_OVERRIDE_NOT_RENEWABLE' as const;

// ---------------------------------------------------------------------------------------------------------------
// Richieste
// ---------------------------------------------------------------------------------------------------------------

const pageShape = { limit: listQueryShape.limit, offset: listQueryShape.offset };

/** Chiave di una voce del catalogo (uguale al CHECK del database): minuscole, cifre e trattini, 2–60 caratteri. */
export const modelCatalogKeySchema = z
  .string('Chiave non valida')
  .trim()
  .regex(/^[a-z][a-z0-9-]{1,59}$/, 'Chiave non valida: minuscole, cifre e trattini, da 2 a 60 caratteri, prima una lettera');

/** Identificativo del modello presso il fornitore (uguale al CHECK del database). */
export const modelIdSchema = z
  .string('Identificativo del modello non valido')
  .trim()
  .regex(/^[A-Za-z0-9._:/@-]{1,200}$/, 'Identificativo del modello non valido: lettere, cifre e . _ : / @ -, al più 200 caratteri');

/** Prezzo per milione di token: stringa decimale con il punto, mai un numero in virgola mobile. */
export const modelPriceSchema = z
  .string('Prezzo non valido')
  .trim()
  .regex(MODEL_PRICE_TEXT_PATTERN, 'Prezzo non valido: stringa decimale con il punto, al più 6 cifre intere e 6 decimali (per esempio "3.00")');

export const modelCapabilitiesSchema = z.strictObject(
  {
    structuredOutput: z.boolean('Indica sì o no'),
    maxContextTokens: z
      .number('Numero di token non valido')
      .int('Numero intero')
      .min(1, 'Almeno 1 token')
      .max(9_999_999_999, 'Al più 9999999999 token'),
  },
  'Capacità: servono structuredOutput e maxContextTokens',
);
export type ModelCapabilities = z.output<typeof modelCapabilitiesSchema>;

/**
 * Nuova voce del catalogo. `routeConfig` la controlla l'API con `checkRouteConfig` di `@iconweave/core` (per
 * `anthropic_api`, `lmstudio` e `openai_chatgpt` vuota, per `anthropic_bedrock` solo `{ awsRegion }`, per `openai` e `openrouter` solo
 * `{ endpoint: 'global' | 'eu' }`): mai credenziali né indirizzi.
 */
export const modelCatalogCreateSchema = z.strictObject({
  key: modelCatalogKeySchema,
  label: requiredText(200),
  route: z.enum(MODEL_ROUTE_VALUES, 'Strada non valida: anthropic_api, anthropic_bedrock, openai, openrouter, lmstudio o openai_chatgpt'),
  modelId: modelIdSchema,
  routeConfig: z
    .custom<Record<string, unknown>>(
      (value) => typeof value === 'object' && value !== null && !Array.isArray(value),
      'La configurazione deve essere un oggetto',
    )
    .default({}),
  retention: z.enum(MODEL_RETENTION_VALUES, 'Conservazione non valida: standard o zero'),
  dpa: z.boolean('Indica se il DPA è firmato'),
  inputPricePerMTok: modelPriceSchema,
  outputPricePerMTok: modelPriceSchema,
  priceCurrency: z.enum(MODEL_PRICE_CURRENCY_VALUES, 'Valuta non valida: USD o EUR'),
  pricesAsOf: dateSchema,
  capabilities: modelCapabilitiesSchema,
});
export type ModelCatalogCreateRequest = z.output<typeof modelCatalogCreateSchema>;
export type ModelCatalogCreateInput = z.input<typeof modelCatalogCreateSchema>;

const immutable = (what: string) => z.never({ error: `${what} non si cambia: crea una voce nuova.` }).optional();

/**
 * Modifica di una voce con compare-and-set sulla versione. Strada, identificativo del modello, configurazione e chiave
 * non si cambiano (400 con il campo): un modello diverso è una voce nuova. Almeno un campo da cambiare.
 */
export const modelCatalogUpdateSchema = z
  .strictObject({
    expectedVersion: z.number('Versione non valida').int().min(1, 'Versione non valida'),
    label: requiredText(200).optional(),
    inputPricePerMTok: modelPriceSchema.optional(),
    outputPricePerMTok: modelPriceSchema.optional(),
    priceCurrency: z.enum(MODEL_PRICE_CURRENCY_VALUES, 'Valuta non valida: USD o EUR').optional(),
    pricesAsOf: dateSchema.optional(),
    retention: z.enum(MODEL_RETENTION_VALUES, 'Conservazione non valida: standard o zero').optional(),
    dpa: z.boolean('Indica se il DPA è firmato').optional(),
    capabilities: modelCapabilitiesSchema.optional(),
    active: z.boolean('Indica se la voce è attiva').optional(),
    key: immutable('La chiave'),
    route: immutable('La strada'),
    modelId: immutable("L'identificativo del modello"),
    routeConfig: immutable('La configurazione della strada'),
  })
  .refine((value) => Object.keys(value).some((key) => key !== 'expectedVersion'), {
    message: 'Nessun campo da cambiare.',
  });
export type ModelCatalogUpdateRequest = z.output<typeof modelCatalogUpdateSchema>;
export type ModelCatalogUpdateInput = z.input<typeof modelCatalogUpdateSchema>;

const queryBoolean = (label: string) =>
  z.enum(['true', 'false'], `${label}: true o false`).transform((value) => value === 'true');

export const modelCatalogListQuerySchema = z.strictObject({
  ...pageShape,
  active: queryBoolean('active').optional(),
});
export type ModelCatalogListQuery = z.output<typeof modelCatalogListQuerySchema>;

/** Una violazione confermata dal proprietario: compito, voce e ruolo, come li ha visti nel 409. */
export const modelViolationRefSchema = z.strictObject({
  taskKey: z.string('Compito non valido').trim().min(1).max(100),
  entryId: idSchema,
  role: z.enum(MODEL_ROLES, 'Ruolo non valido: primary o fallback'),
});
export type ModelViolationRef = z.output<typeof modelViolationRefSchema>;

/**
 * Assegnazione completa di un agente con compare-and-set (`expectedVersion` = versione letta, 0 se nessuna). Se la
 * classe dei dati di un compito non ammette la principale o la riserva, serve `force` con il motivo e l'elenco
 * esatto delle violazioni mostrate dal 409 `MODEL_DATA_CLASS_VIOLATION`.
 */
export const modelAssignmentUpdateSchema = z.strictObject({
  primaryEntryId: idSchema,
  fallbackEntryId: idSchema.nullable(),
  effort: z.enum(MODEL_EFFORT_VALUES, 'Livello di ragionamento non valido'),
  expectedVersion: z.number('Versione non valida').int().min(0, 'Versione non valida'),
  force: z
    .strictObject({
      reason: requiredText(2000),
      violations: z.array(modelViolationRefSchema).min(1, 'Indica le violazioni da forzare').max(50, 'Al più 50 violazioni'),
    })
    .optional(),
});
export type ModelAssignmentUpdateRequest = z.output<typeof modelAssignmentUpdateSchema>;
export type ModelAssignmentUpdateInput = z.input<typeof modelAssignmentUpdateSchema>;

export const modelAssignmentHistoryQuerySchema = z.strictObject(pageShape);
export type ModelAssignmentHistoryQuery = z.output<typeof modelAssignmentHistoryQuerySchema>;

export const modelOverrideListQuerySchema = z.strictObject({
  ...pageShape,
  status: z.enum(MODEL_OVERRIDE_STATUSES, 'Stato non valido: active, expired, revoked o superseded').optional(),
  agentKey: z.enum(MODEL_AGENT_KEY_VALUES, 'Agente non valido').optional(),
});
export type ModelOverrideListQuery = z.output<typeof modelOverrideListQuerySchema>;

/** Revoca di una forzatura: restrizione, nota facoltativa. */
export const modelOverrideRevokeSchema = z.strictObject({
  note: z
    .string('Nota non valida')
    .trim()
    .max(500, 'Al massimo 500 caratteri')
    .transform((value) => (value === '' ? null : value))
    .nullable()
    .optional(),
});
export type ModelOverrideRevokeRequest = z.output<typeof modelOverrideRevokeSchema>;

/** Rinnovo di una forzatura: è un nuovo allentamento, con un motivo nuovo. */
export const modelOverrideRenewSchema = z.strictObject({ reason: requiredText(2000) });
export type ModelOverrideRenewRequest = z.output<typeof modelOverrideRenewSchema>;

/**
 * A chi appartiene una chiamata (migrazione 0067): a un rapporto degli agenti, a una riga di un confronto tra modelli, a
 * nessuno («senza padrone»: le chiamate di rapporti interrotti prima della 0067, mai collegate).
 */
export const MODEL_CALL_ATTRIBUTION_KINDS = ['report', 'comparison', 'none'] as const;
export type ModelCallAttributionKind = (typeof MODEL_CALL_ATTRIBUTION_KINDS)[number];

export type ModelCallAttribution =
  | { kind: 'report'; reportId: string; taskKey: string }
  | { kind: 'comparison'; comparisonId: string; itemId: string }
  | { kind: 'none' };

export const modelCallListQuerySchema = z.strictObject({
  ...pageShape,
  agentKey: z.string().trim().regex(/^[a-z][a-z0-9_-]{0,39}$/, 'Agente non valido').optional(),
  taskKey: z.string().trim().regex(/^[a-z][a-z0-9_]{0,29}\.[a-z][a-z0-9_]{0,39}$/, 'Compito non valido').optional(),
  status: z.enum(MODEL_CALL_OUTCOME_FILTERS, 'Stato non valido').optional(),
  forced: queryBoolean('forced').optional(),
  attribution: z.enum(MODEL_CALL_ATTRIBUTION_KINDS, 'Attribuzione non valida').optional(),
});
export type ModelCallListQuery = z.output<typeof modelCallListQuerySchema>;

// ---------------------------------------------------------------------------------------------------------------
// Risposte
// ---------------------------------------------------------------------------------------------------------------

export interface ModelTaskResponse {
  key: ModelTaskKeyValue;
  agentKey: ModelAgentKeyValue;
  label: string;
  /** Fissata dal codice: dalla dashboard non si abbassa. */
  dataClass: ModelDataClass;
  allowedRegions: ModelDataRegion[];
  needs: { structuredOutput: boolean };
}

/** Voce del catalogo in breve, dentro assegnazioni, forzature e violazioni. */
export interface ModelEntryBrief {
  id: string;
  key: string;
  label: string;
  route: ModelRouteValue;
  modelId: string;
  /** Endpoint scelto (solo `openai` e `openrouter`), altrimenti null. */
  endpoint: ModelEndpointValue | null;
  /** Calcolata dal codice; null se la voce non è utilizzabile. */
  region: ModelDataRegion | null;
  active: boolean;
}

export interface ModelCatalogEntryResponse {
  id: string;
  key: string;
  label: string;
  route: ModelRouteValue;
  modelId: string;
  /** `{}` per l'API diretta e LM Studio, `{ awsRegion }` per Bedrock, `{ endpoint }` per OpenAI e OpenRouter. */
  routeConfig: Record<string, string>;
  /** Endpoint scelto (solo `openai` e `openrouter`: `global` o `eu`), altrimenti null. */
  endpoint: ModelEndpointValue | null;
  /** Regione calcolata da `modelRegion` (strada, identificativo, configurazione); null se inutilizzabile. */
  region: ModelDataRegion | null;
  /** Perché la regione non si calcola (null se si calcola). */
  regionProblem: string | null;
  /** Stato del collegamento della voce, dalla dichiarazione del worker (`entryConnectionState`). */
  connection: ModelEntryConnection;
  retention: ModelRetentionValue;
  dpa: boolean;
  /** Stringhe decimali, almeno due decimali (per esempio "3.00", "0.30", "1.2345"). */
  inputPricePerMTok: string;
  outputPricePerMTok: string;
  priceCurrency: ModelPriceCurrencyValue;
  pricesAsOf: string;
  capabilities: ModelCapabilities;
  active: boolean;
  version: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  /** Agenti la cui assegnazione corrente usa la voce (come principale o riserva), in ordine di chiave. */
  usedBy: { agentKey: string; role: ModelRole }[];
}

/** Risposta della modifica: la voce e, se è stata disattivata mentre un'assegnazione corrente la usa, quali agenti. */
export interface ModelCatalogUpdateResponse extends ModelCatalogEntryResponse {
  /** Agenti che d'ora in poi avranno le chiamate negate con `MODEL_INACTIVE` su questa voce (vuoto se nessuno). */
  deactivatedInUseBy: string[];
}

/** Forzatura in breve, dentro lo stato delle assegnazioni e la storia. */
export interface ModelOverrideBrief {
  id: string;
  reason: string;
  createdBy: string;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  status: ModelOverrideStatus;
}

/** Esito di una voce per un compito, dalla decisione pura di `@iconweave/core` (`decideModelCall`). */
export interface ModelTaskCandidateState {
  role: ModelRole;
  entryId: string;
  region: ModelDataRegion | null;
  /**
   * - `allowed`: la classe dei dati ammette la voce;
   * - `forced`: la ammette solo una forzatura valida (`override`);
   * - `denied`: voce inutilizzabile per il compito (`denyCode`), con l'eventuale forzatura scaduta (`expiredOverride`).
   */
  status: 'allowed' | 'forced' | 'denied';
  denyCode: ModelCandidateRejection | null;
  override: ModelOverrideBrief | null;
  /** La forzatura più recente di questa terna, se è scaduta (non revocata) e la voce è negata per la classe. */
  expiredOverride: ModelOverrideBrief | null;
}

export interface ModelTaskState {
  taskKey: ModelTaskKeyValue;
  label: string;
  dataClass: ModelDataClass;
  allowedRegions: ModelDataRegion[];
  needs: { structuredOutput: boolean };
  /** Principale e, se c'è, riserva. Vuoto se l'agente non ha un'assegnazione. */
  candidates: ModelTaskCandidateState[];
  /** Decisione su una chiamata adesso, con arresto di emergenza e agente attivo compresi. */
  decision: { allowed: boolean; denyCode: ModelDenyCodeValue | null };
}

export interface ModelAssignmentVersionResponse {
  id: string;
  version: number;
  primary: ModelEntryBrief;
  fallback: ModelEntryBrief | null;
  effort: ModelEffortValue;
  createdBy: string;
  createdAt: string;
}

export interface ModelAgentAssignmentResponse {
  agent: { key: ModelAgentKeyValue; name: string; active: boolean };
  /** Null se l'agente non ha mai avuto un modello (versione 0). */
  current: ModelAssignmentVersionResponse | null;
  /** Versione da mandare come `expectedVersion` nel `PUT` (0 se nessuna). */
  version: number;
  tasks: ModelTaskState[];
}

export interface ModelAssignmentsResponse {
  emergencyStopActive: boolean;
  items: ModelAgentAssignmentResponse[];
  /** Forzature valide adesso, contate per terna agente–compito–voce. */
  forcedActive: number;
  /** Terne dell'assegnazione corrente negate per la classe dei dati dopo la scadenza di una forzatura. */
  blockedByExpiry: number;
}

/** Riepilogo per la Home e per le Impostazioni. */
export interface ModelSummaryResponse {
  emergencyStopActive: boolean;
  /** Forzature valide adesso, per terna agente–compito–voce. */
  forcedActive: number;
  /** Di queste, quelle che scadono entro `OVERRIDE_RENEW_WINDOW_DAYS` giorni. */
  expiringSoon: number;
  blockedByExpiry: number;
  /** Terne dell'assegnazione corrente negate per la classe dei dati (scadute comprese). */
  deniedByDataClass: number;
  /** Agenti che possono avere un modello e non ne hanno uno. */
  agentsWithoutModel: number;
  /** Tetto di spesa: configurato, percentuali del mese e del giorno, agenti con un modello (migrazione 0024). */
  budget: ModelBudgetSummary;
}

export interface ModelAssignmentHistoryItem extends ModelAssignmentVersionResponse {
  /** Forzature nate con questa versione (non quelle riusate). */
  overrides: (ModelOverrideBrief & { taskKey: string; entryId: string })[];
}

/** Violazione della classe dei dati in un'assegnazione proposta. */
export interface ModelViolationResponse {
  taskKey: ModelTaskKeyValue;
  taskLabel: string;
  dataClass: ModelDataClass;
  entryId: string;
  entryKey: string;
  entryLabel: string;
  region: ModelDataRegion | null;
  role: ModelRole;
}

/** Corpo dei 409 `MODEL_DATA_CLASS_VIOLATION` e `MODEL_FORCE_MISMATCH`: l'elenco calcolato dall'API. */
export interface ModelViolationErrorResponse extends ErrorResponse {
  violations: ModelViolationResponse[];
}

export interface ModelAssignmentUpdateResponse {
  assignment: ModelAgentAssignmentResponse;
  /** Forzature create con questa versione. */
  createdOverrides: string[];
  /** Forzature ancora valide della stessa terna, riusate invece di duplicarle. */
  reusedOverrides: string[];
}

export interface ModelOverrideResponse {
  id: string;
  agentKey: string;
  agentName: string;
  taskKey: string;
  /** Null se il compito non è più registrato nel codice. */
  taskLabel: string | null;
  dataClass: ModelDataClass | null;
  entry: ModelEntryBrief;
  assignmentId: string;
  assignmentVersion: number;
  reason: string;
  createdBy: string;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  revokedBy: string | null;
  revokeNote: string | null;
  status: ModelOverrideStatus;
  /** Se e perché si può rinnovare adesso (`POST /models/overrides/{id}/renew`). */
  renewal: { allowed: boolean; blockedBy: ModelOverrideRenewBlock | null };
}

/**
 * Perché una forzatura non si rinnova:
 * - `REVOKED`: revocata (per forzare di nuovo si riassegna con `force`);
 * - `TOO_EARLY`: attiva e lontana dalla scadenza (più di `OVERRIDE_RENEW_WINDOW_DAYS` giorni);
 * - `NOT_IN_ASSIGNMENT`: l'assegnazione corrente non usa più quella voce;
 * - `NOT_NEEDED`: la classe dei dati ora ammette la voce (o il compito non è più registrato);
 * - `NEWER_OVERRIDE`: c'è già una forzatura più recente valida per la stessa terna.
 */
export const MODEL_OVERRIDE_RENEW_BLOCKS = ['REVOKED', 'TOO_EARLY', 'NOT_IN_ASSIGNMENT', 'NOT_NEEDED', 'NEWER_OVERRIDE'] as const;
export type ModelOverrideRenewBlock = (typeof MODEL_OVERRIDE_RENEW_BLOCKS)[number];

/** Corpo del 409 `MODEL_OVERRIDE_NOT_RENEWABLE`. */
export interface ModelOverrideNotRenewableResponse extends ErrorResponse {
  blockedBy: ModelOverrideRenewBlock;
}

export interface ModelCallResponse {
  id: string;
  agentKey: string;
  taskKey: string;
  dataClass: ModelDataClass | null;
  assignmentId: string | null;
  entry: { id: string; key: string; label: string } | null;
  route: ModelRouteValue | null;
  modelId: string | null;
  region: ModelDataRegion | null;
  overrideId: string | null;
  forced: boolean;
  attempt: 1 | 2 | null;
  status: ModelCallStatus;
  denyCode: string | null;
  errorCode: string | null;
  refusalCategory: string | null;
  usage: { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number } | null;
  /** Stima dai prezzi del catalogo (quattro decimali), non la fattura del fornitore. */
  estimatedCost: string | null;
  currency: ModelPriceCurrencyValue | null;
  /** Versione del tetto di spesa usata per la prenotazione (o letta al rifiuto per il tetto); null prima del tetto. */
  budgetVersionId: string | null;
  /** Costo massimo prenotato sul tetto, in euro (quattro decimali, al centesimo); null se la chiamata non è partita. */
  reservedEur: string | null;
  /**
   * Costo a carico del tetto, in euro (quattro decimali): dai token al cambio della versione, l'intera prenotazione
   * dopo un errore dall'esito incerto senza token, zero dopo un errore certo. Null finché la chiamata è in corso e per
   * le chiamate precedenti al tetto.
   */
  costEur: string | null;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  /** A chi appartiene la chiamata, dalla nascita (migrazione 0067); `none` se a nessuno. */
  attribution: ModelCallAttribution;
}

export type ModelConfiguredState = 'yes' | 'no' | 'unknown';

/** Stato dichiarato di una strada. */
export interface ModelRouteConnection {
  route: ModelRouteValue;
  configured: ModelConfiguredState;
  /**
   * Endpoint dichiarati configurati dal worker (solo `openai` e `openrouter`, in ordine `eu`, `global`; per OpenAI la
   * chiave globale e quella del progetto europeo sono distinte). Vuoto per le altre strade e prima della dichiarazione.
   */
  endpoints: ModelEndpointValue[];
  /**
   * «Da riautorizzare» (migrazione 0022): vale solo per `openai_chatgpt` configurata, quando il worker ha dichiarato che
   * OpenAI ha rifiutato in modo definitivo il rinnovo dell'accesso. Sempre false per le altre strade.
   */
  reauthorizationRequired: boolean;
  declaredAt: string | null;
}

export interface ModelConnectionResponse {
  emergencyStopActive: boolean;
  /** Una riga per strada, dalla dichiarazione del worker; mai chiavi né valori. */
  routes: ModelRouteConnection[];
}

/**
 * Collegamento di una voce del catalogo: la strada è configurata? E, per `openai` e `openrouter`, l'endpoint della
 * voce? `endpoint` è null per le strade senza endpoint. Una voce `eu` di OpenAI con la sola chiave globale vale
 * `{ route: 'yes', endpoint: 'no' }`: la porta d'ingresso non usa mai la chiave globale per l'endpoint europeo.
 */
export interface ModelEntryConnection {
  route: ModelConfiguredState;
  endpoint: ModelConfiguredState | null;
  /**
   * Strada configurata ma da riautorizzare: solo per `openai_chatgpt` (il worker ha le credenziali, ma OpenAI ha
   * rifiutato in modo definitivo il rinnovo). Sempre false per le altre strade e quando la strada non è configurata.
   */
  reauthorizationRequired: boolean;
}

/**
 * Collegamento di una voce, puro: dalla strada e dall'endpoint della voce e dalla riga dichiarata della strada.
 * «Da riautorizzare» vale solo per `openai_chatgpt` con la strada configurata.
 */
export function entryConnectionState(
  entry: { route: string; endpoint: ModelEndpointValue | null },
  status:
    | { configured: ModelConfiguredState; endpoints: readonly ModelEndpointValue[]; reauthorizationRequired?: boolean }
    | null
    | undefined,
): ModelEntryConnection {
  const route: ModelConfiguredState = status?.configured ?? 'unknown';
  const reauthorizationRequired = entry.route === 'openai_chatgpt' && route === 'yes' && status?.reauthorizationRequired === true;
  if (!isModelEndpointRoute(entry.route)) return { route, endpoint: null, reauthorizationRequired };
  if (route === 'unknown' || entry.endpoint === null) return { route, endpoint: 'unknown', reauthorizationRequired };
  if (route === 'no') return { route, endpoint: 'no', reauthorizationRequired };
  return { route, endpoint: status?.endpoints.includes(entry.endpoint) ? 'yes' : 'no', reauthorizationRequired };
}
