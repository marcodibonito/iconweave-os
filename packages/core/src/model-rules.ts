// Regole pure della scelta del modello per agente (scheda D03, «Un modello per agente, scelto dal proprietario», e
// «Classe dei dati: fissata dal codice, con forzatura del proprietario», 17/11/2026). Nessun framework, database, rete
// o LLM (regola 1): la classe dei dati di ogni compito è scritta qui, la regione di un modello la calcola solo questo
// codice dalla strada e dall'identificativo, e la decisione su una chiamata è una funzione pura dei fatti letti.
// Il proprietario sceglie il modello; il codice decide se la scelta può trattare i dati del compito. Una forzatura del
// proprietario vale solo per la classe dei dati: arresto di emergenza, agente disattivo e capacità mancanti negano
// comunque.

// ---------------------------------------------------------------------------------------------------------------
// Classi dei dati e regioni
// ---------------------------------------------------------------------------------------------------------------

/**
 * Classi dei dati, dalla meno alla più delicata: pubblici, interni (dell'azienda ma senza dati personali), riservati
 * (numeri e affari dell'azienda), personali (persone fisiche identificabili: posta, referenti, lead).
 */
export const DATA_CLASSES = ['public', 'internal', 'confidential', 'personal'] as const;
export type DataClass = (typeof DATA_CLASSES)[number];

/** Dove un modello tratta i dati: sui nostri server, nell'Unione europea, negli Stati Uniti (o ovunque). */
export const DATA_REGIONS = ['local', 'eu', 'us'] as const;
export type DataRegion = (typeof DATA_REGIONS)[number];

/** Regioni ammesse per classe. Regola di base del proprietario: dati personali solo a modelli locali o in UE. */
export const ALLOWED_REGIONS: Readonly<Record<DataClass, readonly DataRegion[]>> = {
  public: ['local', 'eu', 'us'],
  internal: ['local', 'eu', 'us'],
  confidential: ['local', 'eu'],
  personal: ['local', 'eu'],
};

export function isDataClass(value: unknown): value is DataClass {
  return typeof value === 'string' && (DATA_CLASSES as readonly string[]).includes(value);
}

export function isDataRegion(value: unknown): value is DataRegion {
  return typeof value === 'string' && (DATA_REGIONS as readonly string[]).includes(value);
}

/** La classe ammette la regione? Una regione sconosciuta non è mai ammessa. */
export function regionAllowed(dataClass: DataClass, region: DataRegion | null): boolean {
  return region !== null && ALLOWED_REGIONS[dataClass].includes(region);
}

// ---------------------------------------------------------------------------------------------------------------
// Compiti
// ---------------------------------------------------------------------------------------------------------------

export interface ModelTaskDefinition {
  /** Agente a cui appartiene il compito: la parte prima del punto nella chiave. */
  agentKey: string;
  label: string;
  /** Fissata dal codice: dalla dashboard non si abbassa. */
  dataClass: DataClass;
  needs: { structuredOutput: boolean };
}

/** Formato della chiave di un compito: `<agente>.<compito>`. Lo stesso controllo è nel database (migrazione 0020). */
export const MODEL_TASK_KEY_PATTERN = /^[a-z][a-z0-9_]{0,29}\.[a-z][a-z0-9_]{0,39}$/;

/**
 * Registro dei compiti che possono usare un modello. Oggi nessun codice applicativo li usa: sono i compiti dei
 * prossimi passi, con la loro classe dei dati. Un agente senza compiti (per esempio `notifier`) non può avere un modello.
 */
export const MODEL_TASKS = {
  'ceo.briefing': {
    agentKey: 'ceo',
    label: 'Riepilogo del mattino e della sera',
    dataClass: 'confidential',
    needs: { structuredOutput: false },
  },
  'cfo.commentary': {
    agentKey: 'cfo',
    label: 'Commento ai numeri del cruscotto',
    dataClass: 'confidential',
    needs: { structuredOutput: false },
  },
  'cmo.mail_triage': {
    agentKey: 'cmo',
    label: 'Smistamento della posta in arrivo',
    dataClass: 'personal',
    needs: { structuredOutput: true },
  },
  'cmo.drafting': {
    agentKey: 'cmo',
    label: 'Bozze di offerte ed email',
    dataClass: 'personal',
    needs: { structuredOutput: false },
  },
  'cto.coding': {
    agentKey: 'cto',
    label: 'Lavoro sul codice del repository pilota',
    dataClass: 'internal',
    needs: { structuredOutput: false },
  },
  'rnd.research': {
    agentKey: 'rnd',
    label: 'Ricerca su fonti pubbliche',
    dataClass: 'public',
    needs: { structuredOutput: false },
  },
} as const satisfies Record<string, ModelTaskDefinition>;

export type ModelTaskKey = keyof typeof MODEL_TASKS;
export type ModelTask = ModelTaskDefinition & { key: ModelTaskKey };

const TASK_KEYS = Object.keys(MODEL_TASKS).sort() as ModelTaskKey[];

/** Compito registrato con quella chiave, oppure null. Cerca solo chiavi proprie (niente `__proto__`, `toString`). */
export function findModelTask(key: string): ModelTask | null {
  if (!Object.prototype.hasOwnProperty.call(MODEL_TASKS, key)) return null;
  const task: ModelTaskDefinition = MODEL_TASKS[key as ModelTaskKey];
  return { key: key as ModelTaskKey, ...task, needs: { ...task.needs } };
}

/** Compiti di un agente, in ordine di chiave. Vuoto ⇒ l'agente non può avere un modello. */
export function tasksOfAgent(agentKey: string): ModelTask[] {
  return TASK_KEYS.filter((key) => MODEL_TASKS[key].agentKey === agentKey).map((key) => findModelTask(key) as ModelTask);
}

/** Agenti che hanno almeno un compito, in ordine di chiave: gli unici a cui si assegna un modello. */
export const MODEL_AGENT_KEYS: readonly string[] = [...new Set(TASK_KEYS.map((key) => MODEL_TASKS[key].agentKey))].sort();

export function agentCanUseModels(agentKey: string): boolean {
  return MODEL_AGENT_KEYS.includes(agentKey);
}

// ---------------------------------------------------------------------------------------------------------------
// Strade, configurazione e regione calcolata
// ---------------------------------------------------------------------------------------------------------------

/**
 * Strade verso un modello del primo blocco: l'API diretta di Anthropic e Claude in Amazon Bedrock. Le prossime
 * (adattatore compatibile OpenAI, modelli locali) si aggiungono qui e nel CHECK del database.
 */
export const MODEL_ROUTES = ['anthropic_api', 'anthropic_bedrock'] as const;
export type ModelRoute = (typeof MODEL_ROUTES)[number];

export function isModelRoute(value: unknown): value is ModelRoute {
  return typeof value === 'string' && (MODEL_ROUTES as readonly string[]).includes(value);
}

/** Configurazione della strada Bedrock: la regione AWS dell'endpoint. L'API diretta non ha configurazione. */
export interface BedrockRouteConfig {
  awsRegion: string;
}
export type RouteConfig = Record<string, never> | BedrockRouteConfig;

/** Regione AWS ben formata (`eu-west-1`, `eu-central-2`, `us-east-1`…). */
export const AWS_REGION_PATTERN = /^[a-z]{2,}(?:-[a-z]+)+-\d{1,2}$/;

/** Identificativo di modello ben formato (lo stesso controllo è nel database). */
export const MODEL_ID_PATTERN = /^[A-Za-z0-9._:/@-]{1,200}$/;

export type RouteConfigCheck =
  | { ok: true; config: RouteConfig }
  | { ok: false; field: string; message: string };

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;

/**
 * Controlla la configurazione di una strada. Servirà all'API per il catalogo: `field` è relativo a `routeConfig`.
 * Nessun campo in più è ammesso (la configurazione non porta mai credenziali).
 */
export function checkRouteConfig(route: string, config: unknown): RouteConfigCheck {
  if (!isModelRoute(route)) return { ok: false, field: 'route', message: 'Strada sconosciuta.' };
  if (!isPlainObject(config)) return { ok: false, field: 'routeConfig', message: 'La configurazione deve essere un oggetto.' };
  const keys = Object.keys(config);
  if (route === 'anthropic_api') {
    return keys.length === 0
      ? { ok: true, config: {} }
      : { ok: false, field: `routeConfig.${keys.sort()[0]}`, message: "L'API diretta non ha configurazione." };
  }
  const extra = keys.filter((key) => key !== 'awsRegion').sort();
  if (extra.length > 0) return { ok: false, field: `routeConfig.${extra[0]}`, message: 'Campo non ammesso.' };
  const awsRegion = config.awsRegion;
  if (typeof awsRegion !== 'string' || !AWS_REGION_PATTERN.test(awsRegion)) {
    return { ok: false, field: 'routeConfig.awsRegion', message: 'Indica una regione AWS valida (per esempio eu-central-1).' };
  }
  return { ok: true, config: { awsRegion } };
}

/**
 * Regione in cui il modello tratta i dati, calcolata SOLO dal codice (mai un dato modificabile):
 * - `anthropic_api` ⇒ `us`: oggi l'API diretta non offre una regione UE;
 * - `anthropic_bedrock` ⇒ `eu` solo se la regione AWS è europea (`eu-…`) E l'identificativo usa il profilo europeo
 *   (`eu.anthropic.…`) oppure nessun prefisso geografico (`anthropic.…`: modello servito nella regione stessa);
 *   prefisso `global.`, `us.`, `apac.` o qualsiasi altro, identificativo di altra forma o regione non europea ⇒ `us`,
 *   cioè la regione peggiore possibile;
 * - strada sconosciuta o configurazione non valida ⇒ null: la voce è inutilizzabile.
 *
 * DA CONFERMARE dal proprietario nella console AWS: la forma esatta degli identificativi di Bedrock (con il client
 * Mantle sono `anthropic.<modello>`; i profili d'inferenza tra regioni portano un prefisso geografico). Finché non è
 * confermata, ogni forma diversa da quelle sopra vale «Stati Uniti».
 */
export function modelRegion(route: string, modelId: string, routeConfig: unknown): DataRegion | null {
  if (!MODEL_ID_PATTERN.test(modelId)) return null;
  const config = checkRouteConfig(route, routeConfig);
  if (!config.ok) return null;
  if (route === 'anthropic_api') return 'us';
  const { awsRegion } = config.config as BedrockRouteConfig;
  if (!awsRegion.startsWith('eu-')) return 'us';
  if (/^anthropic\.[^.]/.test(modelId)) return 'eu';
  if (/^eu\.anthropic\.[^.]/.test(modelId)) return 'eu';
  return 'us';
}

// ---------------------------------------------------------------------------------------------------------------
// Livelli di ragionamento, forzature, prezzi
// ---------------------------------------------------------------------------------------------------------------

export const MODEL_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type ModelEffort = (typeof MODEL_EFFORTS)[number];

export function isModelEffort(value: unknown): value is ModelEffort {
  return typeof value === 'string' && (MODEL_EFFORTS as readonly string[]).includes(value);
}

/** Una forzatura della classe dei dati scade da sola dopo 30 giorni (confermato dal proprietario il 17/11/2026). */
export const OVERRIDE_TTL_DAYS = 30;
/** In ore esatte, come il database (`interval '720 hours'`): nessun effetto del cambio d'ora. */
export const OVERRIDE_TTL_MS = OVERRIDE_TTL_DAYS * 24 * 60 * 60 * 1000;

export function overrideExpiresAt(createdAt: Date): Date {
  return new Date(createdAt.getTime() + OVERRIDE_TTL_MS);
}

/** Conservazione dichiarata dal fornitore, scelta del proprietario nel catalogo (non verificabile dal codice). */
export const MODEL_RETENTIONS = ['standard', 'zero'] as const;
export type ModelRetention = (typeof MODEL_RETENTIONS)[number];

export const MODEL_PRICE_CURRENCIES = ['USD', 'EUR'] as const;
export type ModelPriceCurrency = (typeof MODEL_PRICE_CURRENCIES)[number];

/** Prezzo per milione di token: testo decimale non negativo, al più 6 cifre intere e 6 decimali. */
export const MODEL_PRICE_PATTERN = /^\d{1,6}(?:\.\d{1,6})?$/;

export class ModelRuleError extends Error {
  constructor(
    readonly code: 'PRICE_INVALID' | 'TOKENS_INVALID',
    message: string,
  ) {
    super(message);
    this.name = 'ModelRuleError';
  }
}

/** Prezzo ⇒ milionesimi di unità di valuta (bigint esatto). */
export function parsePricePerMTok(text: string): bigint {
  const trimmed = text.trim();
  const match = /^(\d{1,6})(?:\.(\d{1,6}))?$/.exec(trimmed);
  if (!match) throw new ModelRuleError('PRICE_INVALID', `Prezzo non valido: ${trimmed.slice(0, 20)}`);
  return BigInt(match[1] ?? '0') * 1_000_000n + BigInt((match[2] ?? '').padEnd(6, '0'));
}

/**
 * Moltiplicatori dei token della cache sul prezzo d'ingresso, come frazioni esatte [numeratore, denominatore].
 * Anthropic (API diretta e Bedrock): lettura 0,1×, scrittura 1,25× (cache di 5 minuti, la predefinita). Il catalogo
 * conserva solo i prezzi d'ingresso e d'uscita: questi multipli derivano gli altri.
 */
export const CACHE_PRICE_MULTIPLIERS: Readonly<Record<ModelRoute, { read: readonly [bigint, bigint]; write: readonly [bigint, bigint] }>> = {
  anthropic_api: { read: [1n, 10n], write: [5n, 4n] },
  anthropic_bedrock: { read: [1n, 10n], write: [5n, 4n] },
};

export interface ModelUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export interface ModelPrices {
  inputPerMTok: string;
  outputPerMTok: string;
  /** Moltiplicatori della cache; predefiniti: quelli di Anthropic. */
  cache?: { read: readonly [bigint, bigint]; write: readonly [bigint, bigint] };
}

/** Decimali del costo stimato: centesimi di centesimo. */
export const MODEL_COST_DECIMALS = 4;

const tokensOf = (value: number, name: string): bigint => {
  if (!Number.isSafeInteger(value) || value < 0) throw new ModelRuleError('TOKENS_INVALID', `Token non validi: ${name}`);
  return BigInt(value);
};

/**
 * Costo stimato esatto di una chiamata, in testo con quattro decimali (centesimi di centesimo), arrotondato a metà
 * verso l'alto. Nessun numero in virgola mobile: token × prezzo in milionesimi, frazioni della cache esatte.
 * È una stima dai prezzi dichiarati nel catalogo, non la fattura del fornitore.
 */
export function estimateModelCost(usage: ModelUsage, prices: ModelPrices): string {
  const input = parsePricePerMTok(prices.inputPerMTok);
  const output = parsePricePerMTok(prices.outputPerMTok);
  const cache = prices.cache ?? CACHE_PRICE_MULTIPLIERS.anthropic_api;
  const [readNum, readDen] = cache.read;
  const [writeNum, writeDen] = cache.write;
  if (readDen <= 0n || writeDen <= 0n || readNum < 0n || writeNum < 0n) {
    throw new ModelRuleError('PRICE_INVALID', 'Moltiplicatori della cache non validi.');
  }
  const common = readDen * writeDen;
  // Somma in (milionesimi di valuta × token) moltiplicata per il denominatore comune.
  const scaled =
    (tokensOf(usage.inputTokens, 'input') * input + tokensOf(usage.outputTokens, 'output') * output) * common +
    tokensOf(usage.cacheReadTokens, 'cacheRead') * input * readNum * writeDen +
    tokensOf(usage.cacheWriteTokens, 'cacheWrite') * input * writeNum * readDen;
  // token × milionesimi / 1e6 (per milione di token) / 1e6 (milionesimi) = valuta; × 1e4 per quattro decimali.
  const denominator = 100_000_000n * common;
  const units = (2n * scaled + denominator) / (2n * denominator);
  const text = units.toString().padStart(MODEL_COST_DECIMALS + 1, '0');
  return `${text.slice(0, -MODEL_COST_DECIMALS)}.${text.slice(-MODEL_COST_DECIMALS)}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Decisione su una chiamata
// ---------------------------------------------------------------------------------------------------------------

export const MODEL_DENY_CODES = [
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
export type ModelDenyCode = (typeof MODEL_DENY_CODES)[number];

/** Codici per cui un candidato si scarta: un sottoinsieme dei rifiuti. */
export type CandidateRejection = Extract<
  ModelDenyCode,
  'MODEL_INACTIVE' | 'MODEL_REGION_UNKNOWN' | 'MODEL_CAPABILITY_MISSING' | 'MODEL_DATA_CLASS_DENIED'
>;

export type CandidateRole = 'primary' | 'fallback';

/** Voce del catalogo come la vede la decisione: la regione NON è un dato, la calcola `modelRegion`. */
export interface CatalogEntryFacts {
  id: string;
  active: boolean;
  route: string;
  modelId: string;
  routeConfig: unknown;
  capabilities: { structuredOutput: boolean; maxContextTokens: number };
}

export interface AssignmentFacts {
  id: string;
  version: number;
  primaryEntryId: string;
  fallbackEntryId: string | null;
  effort: ModelEffort;
}

export interface OverrideFacts {
  id: string;
  agentKey: string;
  taskKey: string;
  entryId: string;
  expiresAt: Date;
  revokedAt: Date | null;
}

export interface ModelCallInput {
  emergencyStopActive: boolean;
  agentKey: string;
  /** Agente registrato nell'azienda, oppure null. */
  agent: { active: boolean } | null;
  taskKey: string;
  /** Assegnazione corrente dell'agente (l'ultima versione), oppure null. */
  assignment: AssignmentFacts | null;
  /** Voci del catalogo coinvolte (principale e riserva); le altre si ignorano. */
  entries: readonly CatalogEntryFacts[];
  /** Forzature lette per l'agente; la decisione tiene solo quelle valide adesso. */
  overrides: readonly OverrideFacts[];
  now: Date;
}

export interface ModelCandidate {
  role: CandidateRole;
  /** 1 principale, 2 riserva. */
  attempt: 1 | 2;
  entryId: string;
  route: ModelRoute;
  modelId: string;
  routeConfig: RouteConfig;
  region: DataRegion;
  /** Forzatura che rende ammesso questo candidato, oppure null se la classe lo ammette da sé. */
  forcedBy: string | null;
}

export interface RejectedCandidate {
  role: CandidateRole;
  entryId: string;
  code: CandidateRejection;
  region: DataRegion | null;
}

export type ModelCallDecision =
  | {
      allowed: false;
      code: ModelDenyCode;
      /** Compito riconosciuto, se lo è. */
      task: ModelTask | null;
      /** Candidati scartati, in ordine (principale, poi riserva). */
      rejected: RejectedCandidate[];
    }
  | {
      allowed: true;
      task: ModelTask;
      assignmentId: string;
      effort: ModelEffort;
      /** In ordine: principale, poi riserva. Mai vuoto. */
      candidates: ModelCandidate[];
      rejected: RejectedCandidate[];
    };

/** Forzatura valida adesso per quella terna agente–compito–voce: non revocata e non scaduta (`now < expiresAt`). */
export function validOverrideFor(
  overrides: readonly OverrideFacts[],
  terna: { agentKey: string; taskKey: string; entryId: string },
  now: Date,
): OverrideFacts | null {
  const valid = overrides
    .filter(
      (o) =>
        o.agentKey === terna.agentKey &&
        o.taskKey === terna.taskKey &&
        o.entryId === terna.entryId &&
        o.revokedAt === null &&
        now.getTime() < o.expiresAt.getTime(),
    )
    // la più recente prima (scadenza più lontana), poi per id: risultato deterministico
    .sort((a, b) => b.expiresAt.getTime() - a.expiresAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return valid[0] ?? null;
}

/**
 * Decide se un agente può chiamare un modello per un compito, e con quali candidati. Ordine dei controlli:
 * arresto di emergenza, agente attivo, compito noto e dell'agente, modello assegnato; poi per ogni candidato
 * (principale, poi riserva) voce attiva, regione calcolabile, capacità richieste dal compito, classe dei dati (o una
 * forzatura valida per quella terna). Nessun candidato rimasto ⇒ negata con il motivo del principale.
 */
export function decideModelCall(input: ModelCallInput): ModelCallDecision {
  const task = findModelTask(input.taskKey);
  const deny = (code: ModelDenyCode, rejected: RejectedCandidate[] = []): ModelCallDecision => ({
    allowed: false,
    code,
    task,
    rejected,
  });
  if (input.emergencyStopActive) return deny('EMERGENCY_STOP');
  if (!input.agent || !input.agent.active) return deny('AGENT_INACTIVE');
  if (!task) return deny('TASK_UNKNOWN');
  if (task.agentKey !== input.agentKey) return deny('TASK_NOT_OF_AGENT');
  const assignment = input.assignment;
  if (!assignment) return deny('MODEL_NOT_ASSIGNED');

  const slots: Array<{ role: CandidateRole; attempt: 1 | 2; entryId: string }> = [
    { role: 'primary', attempt: 1, entryId: assignment.primaryEntryId },
  ];
  if (assignment.fallbackEntryId !== null && assignment.fallbackEntryId !== assignment.primaryEntryId) {
    slots.push({ role: 'fallback', attempt: 2, entryId: assignment.fallbackEntryId });
  }

  const candidates: ModelCandidate[] = [];
  const rejected: RejectedCandidate[] = [];
  for (const slot of slots) {
    const entry = input.entries.find((e) => e.id === slot.entryId);
    // Voce non letta o disattivata: inutilizzabile.
    if (!entry || !entry.active) {
      rejected.push({ role: slot.role, entryId: slot.entryId, code: 'MODEL_INACTIVE', region: null });
      continue;
    }
    const region = modelRegion(entry.route, entry.modelId, entry.routeConfig);
    const config = checkRouteConfig(entry.route, entry.routeConfig);
    if (region === null || !config.ok || !isModelRoute(entry.route)) {
      rejected.push({ role: slot.role, entryId: slot.entryId, code: 'MODEL_REGION_UNKNOWN', region: null });
      continue;
    }
    if (task.needs.structuredOutput && !entry.capabilities.structuredOutput) {
      rejected.push({ role: slot.role, entryId: slot.entryId, code: 'MODEL_CAPABILITY_MISSING', region });
      continue;
    }
    let forcedBy: string | null = null;
    if (!regionAllowed(task.dataClass, region)) {
      const override = validOverrideFor(
        input.overrides,
        { agentKey: input.agentKey, taskKey: task.key, entryId: entry.id },
        input.now,
      );
      if (!override) {
        rejected.push({ role: slot.role, entryId: slot.entryId, code: 'MODEL_DATA_CLASS_DENIED', region });
        continue;
      }
      forcedBy = override.id;
    }
    candidates.push({
      role: slot.role,
      attempt: slot.attempt,
      entryId: entry.id,
      route: entry.route,
      modelId: entry.modelId,
      routeConfig: config.config,
      region,
      forcedBy,
    });
  }

  if (candidates.length === 0) return deny(rejected[0]?.code ?? 'MODEL_INACTIVE', rejected);
  return { allowed: true, task, assignmentId: assignment.id, effort: assignment.effort, candidates, rejected };
}

// ---------------------------------------------------------------------------------------------------------------
// Controllo di un'assegnazione proposta (servirà all'API)
// ---------------------------------------------------------------------------------------------------------------

export interface ProposedEntry {
  id: string;
  route: string;
  modelId: string;
  routeConfig: unknown;
}

export interface AssignmentViolation {
  taskKey: ModelTaskKey;
  dataClass: DataClass;
  entryId: string;
  role: CandidateRole;
  /** Regione calcolata, oppure null se non calcolabile (la voce non è utilizzabile). */
  region: DataRegion | null;
}

/**
 * Compiti dell'agente che la classe dei dati non ammette con la principale o la riserva proposte. Elenco ordinato e
 * deterministico: per chiave del compito, poi principale prima della riserva. Vuoto ⇒ nessuna forzatura serve.
 * Un agente senza compiti non ha violazioni, ma non può avere un modello (`agentCanUseModels`).
 */
export function assignmentViolations(
  agentKey: string,
  primaryEntry: ProposedEntry,
  fallbackEntry: ProposedEntry | null,
): AssignmentViolation[] {
  const entries: Array<{ role: CandidateRole; entry: ProposedEntry }> = [{ role: 'primary', entry: primaryEntry }];
  if (fallbackEntry) entries.push({ role: 'fallback', entry: fallbackEntry });
  const violations: AssignmentViolation[] = [];
  for (const task of tasksOfAgent(agentKey)) {
    for (const { role, entry } of entries) {
      const region = modelRegion(entry.route, entry.modelId, entry.routeConfig);
      if (!regionAllowed(task.dataClass, region)) {
        violations.push({ taskKey: task.key, dataClass: task.dataClass, entryId: entry.id, role, region });
      }
    }
  }
  return violations;
}
