// Dati dimostrativi della scheda «Modelli» nell'anteprima dello stile (solo in sviluppo). Gli identificativi sono UUID
// fissi e dichiaratamente finti (prefisso 00000000-0000-4000-8000-…): passano lo schema dei contratti usato dal modulo,
// così la demo arriva al pannello delle violazioni come la pagina vera. Provato in models-preview-data.test.ts.
import {
  type ModelBudgetResponse,
  type ModelBudgetVersionResponse,
  type ModelCatalogEntryResponse,
  type ModelConnectionResponse,
  type ModelViolationResponse,
  PROPOSED_MODEL_BUDGET_VALUES,
} from '@iconweave/contracts';

export const DEMO_OPUS_ID = '00000000-0000-4000-8000-00000000d001';
export const DEMO_FABLE_ID = '00000000-0000-4000-8000-00000000d002';
export const DEMO_ASSIGNMENT_ID = '00000000-0000-4000-8000-00000000d003';
export const DEMO_OVERRIDE_ID = '00000000-0000-4000-8000-00000000d004';
export const DEMO_EXPIRED_OVERRIDE_ID = '00000000-0000-4000-8000-00000000d005';
export const DEMO_OPENAI_EU_ID = '00000000-0000-4000-8000-00000000d006';
export const DEMO_OPENROUTER_GLOBAL_ID = '00000000-0000-4000-8000-00000000d007';
export const DEMO_LMSTUDIO_ID = '00000000-0000-4000-8000-00000000d008';
export const DEMO_CHATGPT_PLAN_ID = '00000000-0000-4000-8000-00000000d009';

/** Le due violazioni con cui risponde l'azione dimostrativa (come un 409 `MODEL_DATA_CLASS_VIOLATION`). */
export const DEMO_VIOLATIONS: ModelViolationResponse[] = [
  {
    taskKey: 'cmo.drafting',
    taskLabel: 'Bozze di offerte ed email (demo)',
    dataClass: 'personal',
    entryId: DEMO_OPUS_ID,
    entryKey: 'opus-api',
    entryLabel: 'Opus 5.5, API diretta (demo)',
    region: 'us',
    role: 'primary',
  },
  {
    taskKey: 'cmo.mail_triage',
    taskLabel: 'Smistamento della posta in arrivo (demo)',
    dataClass: 'personal',
    entryId: DEMO_OPUS_ID,
    entryKey: 'opus-api',
    entryLabel: 'Opus 5.5, API diretta (demo)',
    region: 'us',
    role: 'primary',
  },
];

const demoEntry = (fields: Pick<ModelCatalogEntryResponse, 'id' | 'key' | 'label' | 'route' | 'modelId' | 'routeConfig' | 'endpoint' | 'region' | 'connection'> &
  Partial<ModelCatalogEntryResponse>): ModelCatalogEntryResponse => ({
  regionProblem: null,
  retention: 'standard',
  dpa: false,
  inputPricePerMTok: '1.25',
  outputPricePerMTok: '10.00',
  priceCurrency: 'USD',
  pricesAsOf: '2026-11-17',
  capabilities: { structuredOutput: true, maxContextTokens: 400000 },
  active: true,
  version: 1,
  createdBy: 'demo',
  createdAt: '2026-11-17T09:00:00.000Z',
  updatedAt: '2026-11-17T09:00:00.000Z',
  usedBy: [],
  ...fields,
});

/**
 * Una voce dimostrativa per ciascuna strada compatibile OpenAI, con regione e collegamento come li darebbe l'API:
 * OpenAI europeo con la sola chiave globale (strada configurata, endpoint europeo no), OpenRouter globale (Stati Uniti),
 * LM Studio locale con prezzo 0, più ChatGPT con l'abbonamento da riautorizzare (Stati Uniti, prezzo 0).
 */
export const DEMO_CATALOG: ModelCatalogEntryResponse[] = [
  demoEntry({
    id: DEMO_OPENAI_EU_ID,
    key: 'gpt-openai-eu',
    label: 'GPT-5.1, progetto europeo (demo)',
    route: 'openai',
    modelId: 'gpt-5.1',
    routeConfig: { endpoint: 'eu' },
    endpoint: 'eu',
    region: 'eu',
    connection: { route: 'yes', endpoint: 'no', reauthorizationRequired: false },
  }),
  demoEntry({
    id: DEMO_OPENROUTER_GLOBAL_ID,
    key: 'opus-openrouter',
    label: 'Opus 5.5 via OpenRouter (demo)',
    route: 'openrouter',
    modelId: 'anthropic/claude-opus-5-5',
    routeConfig: { endpoint: 'global' },
    endpoint: 'global',
    region: 'us',
    connection: { route: 'yes', endpoint: 'yes', reauthorizationRequired: false },
    inputPricePerMTok: '5.50',
    outputPricePerMTok: '25.00',
  }),
  demoEntry({
    id: DEMO_LMSTUDIO_ID,
    key: 'qwen-lmstudio',
    label: 'Qwen3 in LM Studio (demo)',
    route: 'lmstudio',
    modelId: 'qwen3-32b',
    routeConfig: {},
    endpoint: null,
    region: 'local',
    connection: { route: 'no', endpoint: null, reauthorizationRequired: false },
    retention: 'zero',
    inputPricePerMTok: '0.00',
    outputPricePerMTok: '0.00',
    capabilities: { structuredOutput: false, maxContextTokens: 32768 },
  }),  demoEntry({
    id: DEMO_CHATGPT_PLAN_ID,
    key: 'gpt-chatgpt-plan',
    label: 'GPT con l’abbonamento ChatGPT (demo)',
    route: 'openai_chatgpt',
    modelId: 'gpt-demo',
    routeConfig: {},
    endpoint: null,
    region: 'us',
    connection: { route: 'yes', endpoint: null, reauthorizationRequired: true },
    inputPricePerMTok: '0.00',
    outputPricePerMTok: '0.00',
    usedBy: [{ agentKey: 'cto', role: 'primary' }],
  }),
];

/** Collegamenti dimostrativi: una riga per strada, con ChatGPT con l'abbonamento da riautorizzare. */
export const DEMO_CONNECTION: ModelConnectionResponse = {
  emergencyStopActive: true,
  routes: [
    { route: 'anthropic_api', configured: 'yes', endpoints: [], reauthorizationRequired: false, declaredAt: '2026-11-17T08:00:00.000Z' },
    { route: 'anthropic_bedrock', configured: 'unknown', endpoints: [], reauthorizationRequired: false, declaredAt: null },
    { route: 'openai', configured: 'yes', endpoints: ['global'], reauthorizationRequired: false, declaredAt: '2026-11-17T08:00:00.000Z' },
    { route: 'openrouter', configured: 'yes', endpoints: ['eu', 'global'], reauthorizationRequired: false, declaredAt: '2026-11-17T08:00:00.000Z' },
    { route: 'lmstudio', configured: 'no', endpoints: [], reauthorizationRequired: false, declaredAt: '2026-11-17T08:00:00.000Z' },
    { route: 'openai_chatgpt', configured: 'yes', endpoints: [], reauthorizationRequired: true, declaredAt: '2026-11-17T08:00:00.000Z' },
  ],
};

// ——— Tetto di spesa (demo) ———

export const DEMO_BUDGET_V1_ID = '00000000-0000-4000-8000-00000000d00a';
export const DEMO_BUDGET_V2_ID = '00000000-0000-4000-8000-00000000d00b';
const DEMO_OWNER_ID = '00000000-0000-4000-8000-00000000d00c';

export const DEMO_BUDGET_VERSIONS: ModelBudgetVersionResponse[] = [
  {
    id: DEMO_BUDGET_V2_ID,
    version: 2,
    monthlyLimitEur: '100.00',
    dailyLimitEur: '8.00',
    perCallLimitEur: '2.00',
    usdEurRate: '0.920000',
    alertThresholds: [50, 80],
    reason: 'Ridotto il mese dopo la prima settimana di prova (demo)',
    createdBy: DEMO_OWNER_ID,
    createdAt: '2026-11-10T09:00:00.000Z',
  },
  {
    id: DEMO_BUDGET_V1_ID,
    version: 1,
    monthlyLimitEur: '120.00',
    dailyLimitEur: '8.00',
    perCallLimitEur: '2.00',
    usdEurRate: '0.930000',
    alertThresholds: [50, 80],
    reason: 'Primo tetto, valori della scheda D06 (demo)',
    createdBy: DEMO_OWNER_ID,
    createdAt: '2026-11-03T09:00:00.000Z',
  },
];

/** Mese oltre l'80% (righe), giorno al tetto (quadretti): importi inventati, come li darebbe l'API. */
export const DEMO_BUDGET: ModelBudgetResponse = {
  current: DEMO_BUDGET_VERSIONS[0] ?? null,
  version: 2,
  proposed: PROPOSED_MODEL_BUDGET_VALUES,
  timeZone: 'Europe/Rome',
  now: '2026-11-18T13:00:00.000Z',
  month: {
    label: '2026-11',
    start: '2026-10-31T23:00:00.000Z',
    end: '2026-11-30T23:00:00.000Z',
    spentEur: '82.4100',
    reservedEur: '0.2900',
    committedEur: '82.7000',
    limitEur: '100.0000',
    remainingEur: '17.3000',
    percent: 82,
    crossedThresholds: [50, 80],
    blocked: false,
  },
  day: {
    label: '2026-11-18',
    start: '2026-11-17T23:00:00.000Z',
    end: '2026-11-18T23:00:00.000Z',
    spentEur: '7.7100',
    reservedEur: '0.2900',
    committedEur: '8.0000',
    limitEur: '8.0000',
    remainingEur: '0.0000',
    percent: 100,
    crossedThresholds: [50, 80, 100],
    blocked: true,
  },
  openReservations: { count: 1, reservedEur: '0.2900', oldestStartedAt: '2026-11-18T12:58:00.000Z' },
  agentsWithModel: 2,
};

/** Lo stesso stato senza tetto: il modulo parte dai valori proposti. */
export const DEMO_BUDGET_UNSET: ModelBudgetResponse = {
  ...DEMO_BUDGET,
  current: null,
  version: 0,
  month: { ...DEMO_BUDGET.month, spentEur: '0.0000', reservedEur: '0.0000', committedEur: '0.0000', limitEur: null, remainingEur: null, percent: null, crossedThresholds: [], blocked: false },
  day: { ...DEMO_BUDGET.day, spentEur: '0.0000', reservedEur: '0.0000', committedEur: '0.0000', limitEur: null, remainingEur: null, percent: null, crossedThresholds: [], blocked: false },
  openReservations: { count: 0, reservedEur: '0.0000', oldestStartedAt: null },
};
