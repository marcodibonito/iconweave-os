// Moduli dei modelli per agente: dal modulo HTML ai corpi di `PUT /models/assignments/{agente}`, `POST` e `PATCH
// /models/catalog`, revoca e rinnovo delle forzature. Le regole sono quelle di @iconweave/contracts e dell'API (classe
// dei dati, regione, capacità): qui si traduce soltanto, e si legge in modo difensivo l'elenco delle violazioni del 409.
// Provato in model-forms.test.ts.
import {
  isModelEndpointRoute,
  MODEL_AGENT_KEY_VALUES,
  MODEL_CALL_ATTRIBUTION_KINDS,
  MODEL_CALL_OUTCOME_FILTERS,
  MODEL_DATA_CLASSES,
  MODEL_DATA_REGIONS,
  MODEL_OVERRIDE_STATUSES,
  MODEL_ROLES,
  MODEL_TASK_KEYS,
  type ModelAgentKeyValue,
  type ModelAssignmentUpdateInput,
  modelAssignmentUpdateSchema,
  type ModelCatalogCreateInput,
  modelCatalogCreateSchema,
  type ModelCatalogUpdateInput,
  modelCatalogUpdateSchema,
  type ModelOverrideRenewRequest,
  modelOverrideRenewSchema,
  type ModelOverrideRevokeRequest,
  modelOverrideRevokeSchema,
  type ModelBudgetUpdateInput,
  modelBudgetUpdateSchema,
  type ModelViolationRef,
  type ModelViolationResponse,
} from '@iconweave/contracts';
import { checked, type ContractSchema, type FormSpec, text } from './crm-forms';
import { normalizeAmountInput } from './format';
import type { FormState, SchemaIssue } from './form-state';
import type { FilterSpec } from './list-params';

// ——— Letture comuni ———

/** Versione letta dalla pagina; un valore malformato diventa -1, che lo schema respinge. */
function version(form: FormData): number {
  const value = text(form, 'expectedVersion').trim();
  return /^\d{1,9}$/.test(value) ? Number(value) : -1;
}

/** Prezzo scritto con la virgola o con il punto ⇒ stringa decimale con il punto (lo schema decide se va bene). */
export const priceInput = (value: string): string => value.trim().replace(/\s/g, '').replace(',', '.');

/** Token di contesto scritti anche con i separatori delle migliaia; altro ⇒ NaN, che lo schema respinge. */
export function tokensInput(value: string): number {
  const clean = value.trim().replace(/[.\s']/g, '');
  return /^\d{1,10}$/.test(clean) ? Number(clean) : Number.NaN;
}

export const isModelAgentKey = (value: string): value is ModelAgentKeyValue => (MODEL_AGENT_KEY_VALUES as readonly string[]).includes(value);

// ——— Assegnazione e forzatura ———

/** Campo nascosto con le violazioni da forzare, come le ha date il 409 (solo compito, voce e ruolo). */
export const FORCE_VIOLATIONS_FIELD = 'force.violations';
export const FORCE_REASON_FIELD = 'force.reason';
export const FORCE_REASON_MAX = 2000;

export const ASSIGNMENT_FIELDS = ['primaryEntryId', 'fallbackEntryId', 'effort', FORCE_REASON_FIELD] as const;

/** Riferimenti delle violazioni ricevute, nello stesso ordine: è ciò che il proprietario conferma. */
export const violationRefs = (violations: readonly ModelViolationResponse[]): ModelViolationRef[] =>
  violations.map((violation) => ({ taskKey: violation.taskKey, entryId: violation.entryId, role: violation.role }));

/**
 * Esito del cambio di modello per il modulo: errori, oppure l'elenco delle violazioni della classe dei dati da mostrare
 * con «Annulla» e «Forza» (`mismatch`: l'elenco confermato non era più quello calcolato dall'API, va riconfermato).
 */
export type AssignmentResult =
  | { kind: 'state'; state: FormState }
  | { kind: 'violations'; violations: ModelViolationResponse[]; mismatch: boolean };

/** Pannello delle violazioni del modulo: chiuso (`violations` null), aperto, oppure aperto con il motivo della forzatura. */
export interface ViolationPanelState {
  violations: ModelViolationResponse[] | null;
  mismatch: boolean;
  forcing: boolean;
}

export const CLOSED_VIOLATION_PANEL: ViolationPanelState = { violations: null, mismatch: false, forcing: false };

/**
 * Pannello dopo un invio. Violazioni ⇒ il nuovo elenco (con `mismatch` si resta nella forzatura, da riconfermare);
 * riuscita ⇒ pannello chiuso, senza dipendere da un reindirizzamento della pagina; errore ⇒ invariato (il motivo
 * scritto resta, l'errore compare accanto al campo).
 */
export function violationPanelAfter(panel: ViolationPanelState, result: AssignmentResult): ViolationPanelState {
  if (result.kind === 'violations') {
    return { violations: result.violations, mismatch: result.mismatch, forcing: result.mismatch ? panel.forcing : false };
  }
  return result.state.status === 'success' ? CLOSED_VIOLATION_PANEL : panel;
}

/** Il campo nascosto letto in modo difensivo: JSON non valido o non un elenco ⇒ elenco vuoto (lo schema lo respinge). */
export function readViolationRefs(value: string): ModelViolationRef[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.map((item) => {
    const record = typeof item === 'object' && item !== null ? (item as Record<string, unknown>) : {};
    return {
      taskKey: typeof record.taskKey === 'string' ? record.taskKey : '',
      entryId: typeof record.entryId === 'string' ? record.entryId : '',
      role: (record.role === 'fallback' ? 'fallback' : record.role === 'primary' ? 'primary' : '') as ModelViolationRef['role'],
    };
  });
}

/**
 * Assegnazione completa con la versione letta. Senza il campo nascosto delle violazioni è un cambio semplice; con il
 * campo è la conferma della forzatura: motivo e violazioni esattamente come le ha date l'API.
 */
export const modelAssignmentSpec: FormSpec<ModelAssignmentUpdateInput> = {
  fields: ASSIGNMENT_FIELDS,
  schema: modelAssignmentUpdateSchema,
  read: (form) => {
    const fallback = text(form, 'fallbackEntryId').trim();
    const input: ModelAssignmentUpdateInput = {
      primaryEntryId: text(form, 'primaryEntryId').trim(),
      fallbackEntryId: fallback === '' ? null : fallback,
      effort: text(form, 'effort') as ModelAssignmentUpdateInput['effort'],
      expectedVersion: version(form),
    };
    const violations = text(form, FORCE_VIOLATIONS_FIELD);
    if (violations === '') return input;
    return { ...input, force: { reason: text(form, FORCE_REASON_FIELD), violations: readViolationRefs(violations) } };
  },
};

const isOneOf = <T extends string>(values: readonly T[], value: unknown): value is T => typeof value === 'string' && (values as readonly string[]).includes(value);

/**
 * Elenco delle violazioni nel corpo di un 409 `MODEL_DATA_CLASS_VIOLATION` o `MODEL_FORCE_MISMATCH`, letto senza fidarsi
 * della forma: una riga malformata fa scartare tutto (null), perché la conferma deve ripetere l'elenco esatto.
 */
export function readViolations(body: unknown): ModelViolationResponse[] | null {
  if (typeof body !== 'object' || body === null || !('violations' in body)) return null;
  const list = (body as { violations: unknown }).violations;
  if (!Array.isArray(list) || list.length === 0) return null;
  const result: ModelViolationResponse[] = [];
  for (const item of list) {
    if (typeof item !== 'object' || item === null) return null;
    const row = item as Record<string, unknown>;
    if (
      !isOneOf(MODEL_TASK_KEYS, row.taskKey) ||
      typeof row.taskLabel !== 'string' ||
      !isOneOf(MODEL_DATA_CLASSES, row.dataClass) ||
      typeof row.entryId !== 'string' ||
      typeof row.entryKey !== 'string' ||
      typeof row.entryLabel !== 'string' ||
      !(row.region === null || isOneOf(MODEL_DATA_REGIONS, row.region)) ||
      !isOneOf(MODEL_ROLES, row.role)
    ) {
      return null;
    }
    result.push({
      taskKey: row.taskKey,
      taskLabel: row.taskLabel,
      dataClass: row.dataClass,
      entryId: row.entryId,
      entryKey: row.entryKey,
      entryLabel: row.entryLabel,
      region: row.region,
      role: row.role,
    });
  }
  return result;
}

// ——— Catalogo ———

export const CATALOG_CREATE_FIELDS = [
  'key',
  'label',
  'route',
  'modelId',
  // `routeConfig` intera non è un campo del modulo: un suo errore va in cima
  'routeConfig.awsRegion',
  'routeConfig.endpoint',
  'retention',
  'dpa',
  'inputPricePerMTok',
  'outputPricePerMTok',
  'priceCurrency',
  'pricesAsOf',
  'capabilities.structuredOutput',
  'capabilities.maxContextTokens',
] as const;

/**
 * Configurazione della strada dal modulo: la regione AWS solo per Bedrock, l'endpoint solo per OpenAI e OpenRouter, vuota
 * per l'API diretta e LM Studio. Nessun controllo qui: un endpoint mancante o sbagliato lo respinge l'API con
 * `checkRouteConfig` (`field: 'routeConfig.endpoint'`), e l'errore compare accanto al campo.
 */
export function routeConfigInput(route: string, form: FormData): Record<string, string> {
  if (route === 'anthropic_bedrock') return { awsRegion: text(form, 'routeConfig.awsRegion').trim() };
  if (isModelEndpointRoute(route)) return { endpoint: text(form, 'routeConfig.endpoint').trim() };
  return {};
}

/** Nuova voce: la configurazione della strada la compone `routeConfigInput`. */
export const modelCatalogCreateSpec: FormSpec<ModelCatalogCreateInput> = {
  fields: CATALOG_CREATE_FIELDS,
  schema: modelCatalogCreateSchema,
  read: (form) => {
    const route = text(form, 'route');
    return {
      key: text(form, 'key'),
      label: text(form, 'label'),
      route: route as ModelCatalogCreateInput['route'],
      modelId: text(form, 'modelId'),
      routeConfig: routeConfigInput(route, form),
      retention: text(form, 'retention') as ModelCatalogCreateInput['retention'],
      dpa: checked(form, 'dpa'),
      inputPricePerMTok: priceInput(text(form, 'inputPricePerMTok')),
      outputPricePerMTok: priceInput(text(form, 'outputPricePerMTok')),
      priceCurrency: text(form, 'priceCurrency') as ModelCatalogCreateInput['priceCurrency'],
      pricesAsOf: text(form, 'pricesAsOf').trim(),
      capabilities: {
        structuredOutput: checked(form, 'capabilities.structuredOutput'),
        maxContextTokens: tokensInput(text(form, 'capabilities.maxContextTokens')),
      },
    };
  },
};

export const CATALOG_UPDATE_FIELDS = [
  'label',
  'retention',
  'dpa',
  'inputPricePerMTok',
  'outputPricePerMTok',
  'priceCurrency',
  'pricesAsOf',
  'capabilities.structuredOutput',
  'capabilities.maxContextTokens',
] as const;

/** Modifica dei soli campi ammessi (strada, modello, configurazione e chiave non si cambiano), con la versione letta. */
export const modelCatalogUpdateSpec: FormSpec<ModelCatalogUpdateInput> = {
  fields: CATALOG_UPDATE_FIELDS,
  schema: modelCatalogUpdateSchema,
  read: (form) => ({
    expectedVersion: version(form),
    label: text(form, 'label'),
    retention: text(form, 'retention') as NonNullable<ModelCatalogUpdateInput['retention']>,
    dpa: checked(form, 'dpa'),
    inputPricePerMTok: priceInput(text(form, 'inputPricePerMTok')),
    outputPricePerMTok: priceInput(text(form, 'outputPricePerMTok')),
    priceCurrency: text(form, 'priceCurrency') as NonNullable<ModelCatalogUpdateInput['priceCurrency']>,
    pricesAsOf: text(form, 'pricesAsOf').trim(),
    capabilities: {
      structuredOutput: checked(form, 'capabilities.structuredOutput'),
      maxContextTokens: tokensInput(text(form, 'capabilities.maxContextTokens')),
    },
  }),
};

/** Disattivazione o riattivazione: il valore da salvare è nel campo nascosto `active`. */
export const modelCatalogActiveSpec: FormSpec<ModelCatalogUpdateInput> = {
  fields: [],
  schema: modelCatalogUpdateSchema,
  read: (form) => ({ expectedVersion: version(form), active: text(form, 'active') === 'true' }),
};

// ——— Forzature ———

export const modelOverrideRevokeSpec: FormSpec<ModelOverrideRevokeRequest> = {
  fields: ['note'],
  schema: modelOverrideRevokeSchema,
  read: (form) => ({ note: text(form, 'note') }),
};

export const modelOverrideRenewSpec: FormSpec<ModelOverrideRenewRequest> = {
  fields: ['reason'],
  schema: modelOverrideRenewSchema,
  read: (form) => ({ reason: text(form, 'reason') }),
};

// ——— Tetto di spesa ———

export const BUDGET_FIELDS = ['monthlyLimitEur', 'dailyLimitEur', 'perCallLimitEur', 'usdEurRate', 'alertThresholds', 'reason'] as const;

/**
 * Soglie scritte come «50, 80» (virgole, punti e virgola o spazi; il simbolo % è ammesso) ⇒ numeri. Una voce che non è
 * un intero diventa NaN, che lo schema respinge sul campo `alertThresholds`; vuoto ⇒ nessuna soglia d'avviso.
 */
export function thresholdsInput(value: string): number[] {
  const parts = value.split(/[\s,;]+/).map((part) => part.replace(/%$/, '')).filter((part) => part !== '');
  return parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : Number.NaN));
}

/** Soglie per il campo del modulo: «50, 80». */
export const thresholdsValue = (thresholds: readonly number[]): string => thresholds.join(', ');

/** Schema dei contratti con gli errori delle singole soglie (`alertThresholds.1`) riportati sul campo unico. */
const budgetSchema: ContractSchema = {
  safeParse(value: unknown) {
    const result = modelBudgetUpdateSchema.safeParse(value);
    if (result.success) return { success: true };
    const issues: SchemaIssue[] = result.error.issues.map((issue) =>
      issue.path[0] === 'alertThresholds' ? { ...issue, path: ['alertThresholds'] } : issue,
    );
    return { success: false, error: { issues } };
  },
};

/**
 * Nuova versione del tetto: importi in formato italiano o con il punto, cambio con la virgola o con il punto, soglie
 * come elenco. Coerenza tra i valori (giornaliero entro il mensile…) la controlla l'API (422 accanto al campo).
 */
export const modelBudgetSpec: FormSpec<ModelBudgetUpdateInput> = {
  fields: BUDGET_FIELDS,
  schema: budgetSchema,
  read: (form) => ({
    expectedVersion: version(form),
    monthlyLimitEur: normalizeAmountInput(text(form, 'monthlyLimitEur')),
    dailyLimitEur: normalizeAmountInput(text(form, 'dailyLimitEur')),
    perCallLimitEur: normalizeAmountInput(text(form, 'perCallLimitEur')),
    usdEurRate: priceInput(text(form, 'usdEurRate')),
    alertThresholds: thresholdsInput(text(form, 'alertThresholds')),
    reason: text(form, 'reason'),
  }),
};

export const MODEL_FORM_SPECS = {
  modelBudget: modelBudgetSpec,
  modelAssignment: modelAssignmentSpec,
  modelCatalogCreate: modelCatalogCreateSpec,
  modelCatalogUpdate: modelCatalogUpdateSpec,
  modelCatalogActive: modelCatalogActiveSpec,
  modelOverrideRevoke: modelOverrideRevokeSpec,
  modelOverrideRenew: modelOverrideRenewSpec,
} as const;

// ——— Esiti dopo il ricaricamento (`?esito=`): solo questi valori ———

type Outcomes = Record<string, { tone: 'success' | 'error' | 'info'; text: string }>;

export const ASSIGNMENT_OUTCOMES = {
  'assegnazione-salvata': { tone: 'success', text: "Modello dell'agente salvato in una versione nuova. Oggi nessun agente chiama ancora un modello." },
  'assegnazione-forzata': {
    tone: 'success',
    text: "Modello dell'agente salvato con la forzatura della classe dei dati: dura 30 giorni, è nell'audit con il tuo motivo e la segnala la fascia in cima.",
  },
  'assegnazione-in-conflitto': {
    tone: 'error',
    text: "Il modello di questo agente era stato cambiato da un'altra parte dopo che avevi aperto la pagina: niente è stato salvato. La scheda mostra ora l'assegnazione vera: controllala e ripeti il cambio se serve ancora.",
  },
} as const satisfies Outcomes;

export const CATALOG_OUTCOMES = {
  'voce-creata': { tone: 'success', text: 'Voce aggiunta al catalogo, con la regione calcolata dal sistema.' },
  'voce-salvata': { tone: 'success', text: 'Voce salvata in una versione nuova.' },
  'voce-disattivata': { tone: 'success', text: 'Voce disattivata: non si può più scegliere, e le chiamate di chi la usa sarebbero negate.' },
  'voce-riattivata': { tone: 'success', text: 'Voce riattivata: si può di nuovo scegliere.' },
  'voce-in-conflitto': {
    tone: 'error',
    text: "La voce era stata cambiata da un'altra parte dopo che avevi aperto la pagina: niente è stato salvato. La scheda mostra ora i dati veri: ripeti la modifica se serve ancora.",
  },
} as const satisfies Outcomes;

export const BUDGET_OUTCOMES = {
  'tetto-salvato': { tone: 'success', text: "Tetto di spesa salvato: è una versione nuova, nell'audit con il tuo motivo. Le chiamate già partite restano sulla loro prenotazione." },
  'tetto-in-conflitto': {
    tone: 'error',
    text: 'Il tetto era stato cambiato da un’altra parte dopo che avevi aperto la pagina: niente è stato salvato. La pagina mostra ora la versione in vigore.',
  },
} as const satisfies Outcomes;

export const OVERRIDE_OUTCOMES = {
  'forzatura-revocata': { tone: 'success', text: 'Forzatura revocata: da adesso le chiamate di quel compito con quella voce sono negate.' },
  'forzatura-rinnovata': { tone: 'success', text: "Forzatura rinnovata: è una forzatura nuova di 30 giorni con il tuo motivo, nell'audit." },
  'forzatura-gia-revocata': { tone: 'error', text: "La forzatura era già stata revocata da un'altra parte: niente è cambiato." },
  'forzatura-non-rinnovabile': {
    tone: 'error',
    text: "La forzatura non si poteva più rinnovare (lo stato è cambiato dopo che avevi aperto la pagina): niente è stato salvato. L'elenco mostra ora il perché.",
  },
} as const satisfies Outcomes;

export function readOutcome<T extends Outcomes>(table: T, value: string | string[] | undefined): keyof T | null {
  const key = Array.isArray(value) ? value[0] : value;
  return key !== undefined && Object.hasOwn(table, key) ? (key as keyof T) : null;
}

// ——— Filtri degli elenchi ———

export const OVERRIDE_FILTERS: readonly FilterSpec[] = [
  { param: 'stato', apiParam: 'status', values: MODEL_OVERRIDE_STATUSES },
  { param: 'agente', apiParam: 'agentKey', values: MODEL_AGENT_KEY_VALUES },
];

export const CALL_FILTERS: readonly FilterSpec[] = [
  { param: 'agente', apiParam: 'agentKey', values: MODEL_AGENT_KEY_VALUES },
  { param: 'compito', apiParam: 'taskKey', values: MODEL_TASK_KEYS },
  { param: 'esito', apiParam: 'status', values: MODEL_CALL_OUTCOME_FILTERS },
  { param: 'forzate', apiParam: 'forced', values: ['true', 'false'] },
  { param: 'attribuzione', apiParam: 'attribution', values: MODEL_CALL_ATTRIBUTION_KINDS },
];

export const CATALOG_FILTERS: readonly FilterSpec[] = [{ param: 'attive', apiParam: 'active', values: ['true', 'false'] }];
