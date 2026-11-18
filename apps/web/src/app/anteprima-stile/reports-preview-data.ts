// Dati dimostrativi della scheda «Rapporti» nell'anteprima dello stile (solo in sviluppo): un rapporto completato, uno
// negato e uno in preparazione, più la verifica preventiva. Identificativi UUID fissi e dichiaratamente finti (prefisso
// 00000000-0000-4000-8000-…); testi e numeri inventati, dichiarati come dimostrativi. Provato in
// reports-preview-data.test.ts (i dati inviati e il rapporto passano gli schemi dei contratti).
import type { AgentReportPreflightResponse, AgentReportResponse, SystemReportFacts, SystemReportOutput } from '@iconweave/contracts';

export const DEMO_REPORT_DONE_ID = '00000000-0000-4000-8000-00000000e001';
export const DEMO_REPORT_DENIED_ID = '00000000-0000-4000-8000-00000000e002';
export const DEMO_REPORT_RUNNING_ID = '00000000-0000-4000-8000-00000000e003';
export const DEMO_REPORT_ENTRY_ID = '00000000-0000-4000-8000-00000000e004';
export const DEMO_REPORT_CALL_ID = '00000000-0000-4000-8000-00000000e005';
export const DEMO_REPORT_DENIED_CALL_ID = '00000000-0000-4000-8000-00000000e006';
export const DEMO_REPORT_USER_ID = '00000000-0000-4000-8000-00000000e007';

const idle = { configured: 'yes', active: false, lastRun: null, failedLast7Days: 0 } as const;
const route = (name: SystemReportFacts['connections']['models'][number]['route']) => ({
  route: name,
  declared: false,
  configured: false,
  endpoints: [],
  reauthorizationRequired: false,
  declaredAt: null,
  lastCall: null,
  callsLast7Days: 0,
  failedLast7Days: 0,
});

export const DEMO_REPORT_FACTS: SystemReportFacts = {
  schemaVersion: 1,
  generatedAt: '2026-11-18T07:30:00.000Z',
  today: '2026-11-18',
  emergencyStop: { active: false, since: null },
  connections: {
    fattureInCloud: {
      configured: 'yes',
      active: false,
      lastRun: { status: 'completed', outcomeCode: null, ruleCode: null, requestedAt: '2026-11-18T06:00:00.000Z', finishedAt: '2026-11-18T06:01:10.000Z' },
      failedLast7Days: 0,
    },
    mailLeads: idle,
    mailF24: idle,
    calendar: {
      configured: 'yes',
      active: false,
      lastRun: { status: 'failed', outcomeCode: 'RATE_LIMITED', ruleCode: null, requestedAt: '2026-11-17T06:00:00.000Z', finishedAt: '2026-11-17T06:00:20.000Z' },
      failedLast7Days: 1,
    },
    mailSend: { configured: 'yes', lastAction: null, failedLast7Days: 0, uncertain: 1 },
    telegram: {
      configured: 'yes',
      linkConfigured: true,
      activeSince: '2026-11-16T09:00:00.000Z',
      reconfigureRequired: false,
      reconfigureCode: null,
      lastSentAt: '2026-11-18T06:30:00.000Z',
      lastMessage: { status: 'sent', errorCode: null, createdAt: '2026-11-18T06:30:00.000Z' },
      failedLast7Days: 0,
    },
    models: [
      route('anthropic_api'),
      { ...route('anthropic_bedrock'), declared: true, configured: true, declaredAt: '2026-11-18T05:00:00.000Z', callsLast7Days: 2 },
      route('openai'),
      route('openrouter'),
      route('lmstudio'),
      route('openai_chatgpt'),
    ],
  },
  ledger: { pending: 0, executing: 0, uncertain: 1, reconciling: 0, uncertainOver24h: 1, failedLast7Days: [{ code: 'RATE_LIMITED', count: 1 }] },
  approvals: { pending: 2, oldestPendingSince: '2026-11-17T10:00:00.000Z', approvedUsable: 0, approvedExpiringWithin24h: 0 },
  notifications: { waiting: 0, blocked: [], uncertain: 0, failedLast7Days: 0, reconfigureRequired: false },
  modelCalls: { last7Days: [{ status: 'completed', code: null, count: 2 }] },
  modelOverrides: { active: 0, expired: 0 },
  deadlines: { open: 14, overdue: 2, dueToday: 1, dueNext7Days: 3 },
  runWarningsLast7Days: { fattureInCloud: [], mail: [], calendar: [] },
};

export const DEMO_REPORT_OUTPUT: SystemReportOutput = {
  summary:
    'Testo dimostrativo, non scritto da un modello. Il sistema funziona; restano un’azione con esito incerto da oltre un giorno e due consensi in attesa.',
  status: 'attention',
  findings: [
    { severity: 'info', area: 'deadlines', text: 'Due scadenze sono già passate e una scade oggi (demo).' },
    { severity: 'warning', area: 'ledger', text: 'Un’azione ha l’esito incerto da oltre 24 ore: va chiarita dal registro (demo).' },
    { severity: 'warning', area: 'calendar', text: 'L’ultima sincronizzazione del calendario non è riuscita per troppe richieste (demo).' },
  ],
  suggestions: ['Apri il registro delle azioni e verifica presso il fornitore (demo).', 'Decidi le due richieste di consenso in attesa (demo).'],
};

const MODEL = {
  id: DEMO_REPORT_ENTRY_ID,
  key: 'fable-eu',
  label: 'Fable su Bedrock UE (demo)',
  route: 'anthropic_bedrock',
  modelId: 'eu.anthropic.fable-5-2',
  endpoint: null,
} as const;

const base = {
  taskKey: 'cto.system_report',
  agentKey: 'cto',
  requestedBy: DEMO_REPORT_USER_ID,
  leaseUntil: null,
} as const;

export const DEMO_REPORT_DONE: AgentReportResponse = {
  ...base,
  id: DEMO_REPORT_DONE_ID,
  status: 'completed',
  outcomeCode: null,
  reportStatus: 'attention',
  findings: { critical: 0, warning: 2, info: 1 },
  model: MODEL,
  region: 'eu',
  forced: false,
  estimatedCost: '0.0412',
  currency: 'USD',
  modelCallIds: [DEMO_REPORT_CALL_ID],
  requestedAt: '2026-11-18T07:29:50.000Z',
  startedAt: '2026-11-18T07:30:00.000Z',
  finishedAt: '2026-11-18T07:30:40.000Z',
  input: DEMO_REPORT_FACTS as unknown as Record<string, unknown>,
  inputHash: '0d3f5e8c1a2b4c6d8e0f1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f7',
  output: DEMO_REPORT_OUTPUT,
};

export const DEMO_REPORT_DENIED: AgentReportResponse = {
  ...base,
  id: DEMO_REPORT_DENIED_ID,
  status: 'denied',
  outcomeCode: 'EMERGENCY_STOP',
  reportStatus: null,
  findings: null,
  model: null,
  region: null,
  forced: null,
  estimatedCost: null,
  currency: null,
  modelCallIds: [DEMO_REPORT_DENIED_CALL_ID],
  requestedAt: '2026-11-17T18:00:00.000Z',
  startedAt: '2026-11-17T18:00:02.000Z',
  finishedAt: '2026-11-17T18:00:02.000Z',
  input: null,
  inputHash: null,
  output: null,
};

export const DEMO_REPORT_RUNNING: AgentReportResponse = {
  ...DEMO_REPORT_DENIED,
  id: DEMO_REPORT_RUNNING_ID,
  status: 'running',
  outcomeCode: null,
  modelCallIds: [],
  requestedAt: '2026-11-18T08:00:00.000Z',
  startedAt: '2026-11-18T08:00:01.000Z',
  finishedAt: null,
  leaseUntil: '2026-11-18T08:06:01.000Z',
};

export const DEMO_REPORT_PREFLIGHT: AgentReportPreflightResponse = {
  taskKey: 'cto.system_report',
  taskLabel: 'Rapporto tecnico sullo stato del sistema',
  agentKey: 'cto',
  dataClass: 'internal',
  allowedRegions: ['local', 'eu', 'us'],
  emergencyStopActive: false,
  agent: { exists: true, active: true },
  decision: { allowed: true, denyCode: null },
  candidates: [
    {
      role: 'primary',
      entry: { ...MODEL, active: true, inputPricePerMTok: '3.00', outputPricePerMTok: '15.00', priceCurrency: 'USD', pricesAsOf: '2026-11-17', structuredOutput: true },
      region: 'eu',
      status: 'allowed',
      denyCode: null,
      connection: { route: 'yes', endpoint: null, reauthorizationRequired: false },
      routeState: 'ready',
    },
  ],
  willUse: 'primary',
  pending: null,
  dataGroups: [
    'schemaVersion',
    'generatedAt',
    'today',
    'emergencyStop',
    'connections',
    'ledger',
    'approvals',
    'notifications',
    'modelCalls',
    'modelOverrides',
    'deadlines',
    'runWarningsLast7Days',
  ],
  blockers: [],
  canStart: true,
};

/** La stessa verifica con il rapporto in preparazione: il pulsante è spento e il rimando porta alla sua scheda. */
export const DEMO_REPORT_PREFLIGHT_PENDING: AgentReportPreflightResponse = {
  ...DEMO_REPORT_PREFLIGHT,
  pending: { id: DEMO_REPORT_RUNNING_ID, status: 'running', requestedAt: DEMO_REPORT_RUNNING.requestedAt },
  blockers: ['REPORT_PENDING'],
  canStart: false,
};
