// Dati dimostrativi dei compiti degli agenti e del battito (anteprima dello stile, solo in sviluppo): un compito in corso
// con il battito acceso e un tetto di spesa, uno bloccato, una proposta del CEO, un aggiornamento con un errore grave nei
// controlli, la verifica preventiva e il battito acceso con un compito saltato. Nessun dato vero.
import type {
  AgentTaskUpdateChecks,
  AgentReportListItem,
  AgentReportPreflightResponse,
  AgentReportResponse,
  AgentReportVerdictResponse,
  TaskProposalResponse,
  AgentTaskDetailResponse,
  AgentTaskHeartbeatResponse,
  AgentTaskHeartbeatVersionResponse,
  AgentTaskNoteResponse,
  AgentTaskResponse,
  AgentTaskUpdateOutput,
  TaskPlanningChecks,
  TaskPlanningFacts,
  TaskPlanningFactsV1,
  TaskPlanningOutput,
} from '@iconweave/contracts';
import { TASK_PLANNING_DATA_GROUPS } from '@iconweave/contracts';
import { DEMO_BRIEFING_FACTS, DEMO_REPORT_ENTRY_ID, DEMO_REPORT_PREFLIGHT, DEMO_REPORT_USER_ID } from './reports-preview-data';

const TASK_ID = '00000000-0000-4000-8000-00000000f001';
const TASK_BLOCKED_ID = '00000000-0000-4000-8000-00000000f002';
const TASK_PROPOSED_ID = '00000000-0000-4000-8000-00000000f003';
const UPDATE_ID = '00000000-0000-4000-8000-00000000f010';
const UPDATE_OLD_ID = '00000000-0000-4000-8000-00000000f011';
const CALL_ID = '00000000-0000-4000-8000-00000000f020';

const baseTask = {
  origin: 'owner',
  description: '',
  deadline: null,
  daysToDeadline: null,
  maxCostEur: null,
  link: null,
  heartbeatEnabled: false,
  mayProposeEmail: false,
  version: 1,
  createdBy: DEMO_REPORT_USER_ID,
  createdAt: '2026-11-20T09:00:00.000Z',
  updatedAt: '2026-11-20T09:00:00.000Z',
  noteCount: 0,
  waitingMessages: 0,
  spending: { maxCostEur: null, chargedEur: '0.0000', reservedEur: '0.0000', reached: false },
  lastUpdate: null,
  proposedBy: null,
  proposalIssues: null,
  delegation: null,
  parentTaskId: null,
  closurePending: false,
  questionsOpen: false,
  overdue: false,
  childCounts: { total: 0, open: 0, byStatus: { proposed: 0, open: 0, in_progress: 0, blocked: 0, done: 0, rejected: 0, cancelled: 0 } },
} as const;

export const DEMO_TASK: AgentTaskResponse = {
  ...baseTask,
  id: TASK_ID,
  agentKey: 'cfo',
  title: 'Controllare le spese di novembre (demo)',
  description:
    'Guarda le uscite di novembre ancora da classificare e dimmi quali categorie mancano. Testo dimostrativo: <b>il markup resta testo</b>, https://esempio.invalid non è un collegamento.',
  status: 'in_progress',
  deadline: '2026-11-30',
  daysToDeadline: 3,
  maxCostEur: '2.00',
  link: { kind: 'initiative', id: '00000000-0000-4000-8000-00000000f030', title: 'Nuovo servizio di manutenzione (demo)' },
  heartbeatEnabled: true,
  version: 3,
  updatedAt: '2026-11-26T10:00:00.000Z',
  noteCount: 2,
  waitingMessages: 1,
  spending: { maxCostEur: '2.00', chargedEur: '0.1240', reservedEur: '0.0000', reached: false },
  lastUpdate: { id: UPDATE_ID, status: 'completed', origin: 'heartbeat', requestedAt: '2026-11-27T06:00:00.000Z', finishedAt: '2026-11-27T06:00:30.000Z' },
};

export const DEMO_TASKS: AgentTaskResponse[] = [
  DEMO_TASK,
  {
    ...baseTask,
    id: TASK_BLOCKED_ID,
    agentKey: 'cto',
    title: 'Rivedere i tempi del worker (demo)',
    status: 'blocked',
    deadline: '2026-11-25',
    daysToDeadline: -2,
    maxCostEur: '0.50',
    spending: { maxCostEur: '0.50', chargedEur: '0.4100', reservedEur: '0.1000', reached: true },
    questionsOpen: true,
    overdue: true,
  },
  { ...baseTask, id: TASK_PROPOSED_ID, origin: 'ceo', agentKey: 'cmo', title: 'Preparare tre domande per i lead di dicembre (demo)', status: 'proposed', proposalIssues: [] },
];

export const DEMO_TASK_DETAIL: AgentTaskDetailResponse = {
  ...DEMO_TASK,
  transitions: [
    { id: '00000000-0000-4000-8000-00000000f040', version: 1, fromStatus: null, toStatus: 'open', reason: null, actorUserId: DEMO_REPORT_USER_ID, actorAgentKey: null, createdAt: '2026-11-20T09:00:00.000Z', closureReportId: null },
    { id: '00000000-0000-4000-8000-00000000f041', version: 2, fromStatus: 'open', toStatus: 'blocked', reason: 'Mancano gli estratti conto di ottobre (demo).', actorUserId: DEMO_REPORT_USER_ID, actorAgentKey: null, createdAt: '2026-11-22T09:00:00.000Z', closureReportId: null },
    { id: '00000000-0000-4000-8000-00000000f042', version: 3, fromStatus: 'blocked', toStatus: 'in_progress', reason: null, actorUserId: DEMO_REPORT_USER_ID, actorAgentKey: null, createdAt: '2026-11-26T10:00:00.000Z', closureReportId: null },
  ],
  allowedTransitions: [
    { to: 'blocked', reasonRequired: true },
    { to: 'done', reasonRequired: false },
    { to: 'cancelled', reasonRequired: true },
  ],
  editable: true,
  notesOpen: true,
  updateAllowed: true,
  updateTaskKey: 'cfo.task_update',
  heartbeat: { companyEnabled: true, interval: '6h', active: true, nextAt: '2026-11-27T12:00:30.000Z', skip: { code: 'NOTHING_NEW', since: '2026-11-27T12:01:00.000Z' }, waitsForAnswers: false },
  parent: null,
  children: [],
  familySpending: { chargedEur: '0.1240', reservedEur: '0.0000', children: 0 },
  canHaveChildren: true,
  closure: null,
  openQuestions: null,
};

export const DEMO_TASK_NOTES: AgentTaskNoteResponse[] = [
  {
    id: '00000000-0000-4000-8000-00000000f050',
    body: 'Gli estratti di ottobre sono caricati: ti basta per finire? (demo)',
    createdBy: DEMO_REPORT_USER_ID,
    createdAt: '2026-11-27T08:05:00.000Z',
    replyToReportId: null,
    expectsAnswer: true,
    declinesClosure: false,
    answer: null,
    answerState: 'waiting',
  },
  {
    id: '00000000-0000-4000-8000-00000000f051',
    body: 'Lascia fuori le commissioni PayPal (demo).',
    createdBy: DEMO_REPORT_USER_ID,
    createdAt: '2026-11-21T15:00:00.000Z',
    replyToReportId: null,
    expectsAnswer: false,
    declinesClosure: false,
    answer: null,
    answerState: 'none',
  },
];

export const DEMO_UPDATE_OUTPUT: AgentTaskUpdateOutput = {
  summary: 'Testo dimostrativo, non scritto da un modello. Restano 14 uscite di novembre da classificare (demo).',
  progress: 'Le uscite di ottobre sono a posto; quelle di novembre sono in parte da guardare (demo).',
  nextStep: 'Classificare prima le uscite della banca, poi le altre (demo).',
  questions: ['Le spese di rappresentanza vanno in una categoria a parte? (demo)'],
  obstacles: [],
  suggestedStatus: 'continua',
  suggestedStatusReason: 'Il lavoro va avanti e non serve nulla da te per ora (demo).',
  proposedEmail: null,
  replies: [],
  proposedSubtasks: [],
  closure: null,
};

const updateBase = {
  taskKey: 'cfo.task_update',
  agentKey: 'cfo',
  requestedBy: DEMO_REPORT_USER_ID,
  leaseUntil: null,
  scheduledFor: null,
  leadId: null,
  mailCandidateId: null,
  opportunityId: null,
  initiativeId: null,
  agentTaskId: TASK_ID,
  commercialChainId: null,
  actionProposal: null,
  periodYear: null,
  verdict: null,
  verdictHistory: [] as AgentReportVerdictResponse[],
  taskProposals: [] as TaskProposalResponse[],
  resumesReportId: null,
  resumedByReportId: null,
  outcomeCode: null,
  reportStatus: null,
  findings: null,
  region: 'eu',
  forced: false,
  estimatedCost: '0.0310',
  currency: 'USD',
  model: { id: DEMO_REPORT_ENTRY_ID, key: 'fable-eu', label: 'Fable su Bedrock UE (demo)', route: 'anthropic_bedrock', modelId: 'eu.anthropic.fable-5-2', endpoint: null },
} as const;

/** Aggiornamento completato dal battito, con un numero che i dati non contengono: errore grave nei controlli. */
export const DEMO_UPDATE: AgentReportResponse = {
  ...updateBase,
  id: UPDATE_ID,
  origin: 'heartbeat',
  status: 'completed',
  modelCallIds: [CALL_ID],
  requestedAt: '2026-11-27T06:00:00.000Z',
  startedAt: '2026-11-27T06:00:01.000Z',
  finishedAt: '2026-11-27T06:00:30.000Z',
  input: { schemaVersion: 1, task: { version: 2 }, notes: { total: 1 } },
  inputHash: '1f2e3d4c5b6a79881f2e3d4c5b6a79881f2e3d4c5b6a79881f2e3d4c5b6a7988',
  output: DEMO_UPDATE_OUTPUT,
  checks: {
    results: [
      { check: 'numbers', severity: 'grave', passed: false, details: ['14'], count: 1 },
      { check: 'actions', severity: 'grave', passed: true, details: [], count: 0 },
    ],
    graveErrors: ['INVENTED_NUMBER'],
    passed: false,
  },
};

export const DEMO_UPDATE_ITEMS: AgentReportListItem[] = [
  { ...(DEMO_UPDATE as unknown as AgentReportListItem) },
  {
    ...(DEMO_UPDATE as unknown as AgentReportListItem),
    id: UPDATE_OLD_ID,
    origin: 'manual',
    status: 'denied',
    outcomeCode: 'BUDGET_DAY_EXCEEDED',
    requestedAt: '2026-11-26T11:00:00.000Z',
    finishedAt: '2026-11-26T11:00:01.000Z',
  },
];

export const DEMO_UPDATE_PREFLIGHT: AgentReportPreflightResponse = {
  ...DEMO_REPORT_PREFLIGHT,
  taskKey: 'cfo.task_update',
  taskLabel: 'Aggiornamento su un compito',
  agentKey: 'cfo',
  dataClass: 'confidential',
  allowedRegions: ['local', 'eu'],
  subject: { kind: 'agent_task', id: TASK_ID },
  dataGroups: ['schemaVersion', 'today', 'agentKey', 'task', 'spending', 'messages', 'updates', 'link'],
};

/** La stessa verifica su una proposta del CEO non ancora accettata. */
export const DEMO_UPDATE_PREFLIGHT_PROPOSED: AgentReportPreflightResponse = {
  ...DEMO_UPDATE_PREFLIGHT,
  blockers: ['SUBJECT_NOT_OPEN'],
  canStart: false,
};

export const DEMO_HEARTBEAT: AgentTaskHeartbeatResponse = {
  version: 2,
  enabled: true,
  interval: '6h',
  reason: 'Prova del battito sui compiti del CFO (demo).',
  createdBy: DEMO_REPORT_USER_ID,
  createdAt: '2026-11-25T09:00:00.000Z',
  intervals: ['15m', '30m', '1h', '2h', '4h', '6h', '12h', '24h'],
  activeTasks: 2,
  estimate: {
    interval: '6h',
    beatsPerTask: 15,
    monthEur: '4.3500',
    tasks: [
      { taskId: TASK_ID, title: DEMO_TASK.title, agentKey: 'cfo', maxCostEur: '0.2900' },
      { taskId: TASK_BLOCKED_ID, title: 'Rivedere i tempi del worker (demo)', agentKey: 'cto', maxCostEur: null },
    ],
  },
  skipped: [
    { taskId: TASK_ID, title: DEMO_TASK.title, agentKey: 'cfo', code: 'NOTHING_NEW', since: '2026-11-27T12:01:00.000Z' },
    { taskId: TASK_BLOCKED_ID, title: 'Rivedere i tempi del worker (demo)', agentKey: 'cto', code: 'TASK_BUDGET_REACHED', since: '2026-11-26T18:00:00.000Z' },
  ],
  now: '2026-11-27T12:30:00.000Z',
};

const FAILED_REPORT_ID = '00000000-0000-4000-8000-00000000f0e1';

/** Fermo per gli errori: tre aggiornamenti scaduti di fila (puntata 96). */
export const DEMO_HEARTBEAT_FAILING_SKIPS: AgentTaskHeartbeatResponse['skipped'] = [
  {
    taskId: '00000000-0000-4000-8000-00000000f008',
    title: 'Confrontare due fonti sul mercato (demo)',
    agentKey: 'rnd',
    code: 'UPDATES_FAILING',
    since: '2026-11-27T10:21:00.000Z',
    failures: { count: 3, stopped: true, lastOutcomeCode: 'TIMEOUT', lastReportId: FAILED_REPORT_ID, lastAt: '2026-11-27T10:20:00.000Z' },
  },
];

/** Scheda di un compito fermo per gli errori: nessun prossimo giro. */
export const DEMO_TASK_FAILING: AgentTaskDetailResponse = {
  ...DEMO_TASK_DETAIL,
  agentKey: 'rnd',
  heartbeat: {
    companyEnabled: true,
    interval: '1h',
    active: true,
    nextAt: null,
    skip: { code: 'UPDATES_FAILING', since: '2026-11-27T10:21:00.000Z' },
    failures: { count: 3, stopped: true, lastOutcomeCode: 'TIMEOUT', lastReportId: FAILED_REPORT_ID, lastAt: '2026-11-27T10:20:00.000Z' },
    waitsForAnswers: false,
  },
};

/** In attesa più lunga dopo due errori di fila. */
export const DEMO_TASK_RETRYING: AgentTaskDetailResponse = {
  ...DEMO_TASK_FAILING,
  heartbeat: {
    companyEnabled: true,
    interval: '1h',
    active: true,
    nextAt: '2026-11-27T13:00:00.000Z',
    skip: null,
    failures: { count: 2, stopped: false, lastOutcomeCode: 'NETWORK', lastReportId: FAILED_REPORT_ID, lastAt: '2026-11-27T11:01:00.000Z' },
    waitsForAnswers: false,
  },
};

/** Compiti fermi per la spesa, un motivo per riga: i primi tre chiedono il proprietario, gli ultimi due si sciolgono da soli. */
export const DEMO_HEARTBEAT_SPENDING_SKIPS: AgentTaskHeartbeatResponse['skipped'] = [
  { taskId: '00000000-0000-4000-8000-00000000f004', title: 'Riassumere le prove lente (demo)', agentKey: 'cto', code: 'CALL_BUDGET_EXCEEDED', since: '2026-11-27T08:01:00.000Z' },
  { taskId: '00000000-0000-4000-8000-00000000f005', title: 'Seguire le offerte aperte (demo)', agentKey: 'cmo', code: 'COST_NOT_COMPUTABLE', since: '2026-11-27T08:01:00.000Z' },
  { taskId: '00000000-0000-4000-8000-00000000f006', title: 'Raccogliere le fonti sul mercato (demo)', agentKey: 'rnd', code: 'AGENT_BUDGET_TOO_LOW', since: '2026-11-27T08:01:00.000Z' },
  { taskId: TASK_ID, title: DEMO_TASK.title, agentKey: 'cfo', code: 'BUDGET_EXHAUSTED', since: '2026-11-27T12:01:00.000Z' },
  { taskId: '00000000-0000-4000-8000-00000000f007', title: 'Ordinare le priorità della settimana (demo)', agentKey: 'ceo', code: 'AGENT_BUDGET_REACHED', since: '2026-11-27T12:01:00.000Z' },
];

/** Battito mai impostato: spento, nessun intervallo proposto. */
export const DEMO_HEARTBEAT_OFF: AgentTaskHeartbeatResponse = {
  ...DEMO_HEARTBEAT,
  version: 0,
  enabled: false,
  interval: null,
  reason: null,
  createdBy: null,
  createdAt: null,
  activeTasks: 0,
  estimate: { interval: null, beatsPerTask: 0, monthEur: null, tasks: [] },
  skipped: [],
};

export const DEMO_HEARTBEAT_VERSIONS: AgentTaskHeartbeatVersionResponse[] = [
  { id: '00000000-0000-4000-8000-00000000f060', version: 2, enabled: true, interval: '6h', reason: DEMO_HEARTBEAT.reason ?? '', createdBy: DEMO_REPORT_USER_ID, createdAt: '2026-11-25T09:00:00.000Z' },
  { id: '00000000-0000-4000-8000-00000000f061', version: 1, enabled: false, interval: null, reason: 'Spento per ora (demo).', createdBy: DEMO_REPORT_USER_ID, createdAt: '2026-11-24T09:00:00.000Z' },
];

// ---------------------------------------------------------------------------------------------------------------
// Proposte di compito del CEO (Prompt 2 della puntata 62)
// ---------------------------------------------------------------------------------------------------------------

const PLANNING_ID = '00000000-0000-4000-8000-00000000f060';
const PLANNING_GRAVE_ID = '00000000-0000-4000-8000-00000000f061';
const PROPOSAL_ROW_BASE = '00000000-0000-4000-8000-00000000f07';

/** Tetto dei compiti proposti come lo dà la policy che non lo fissa: valore proposto. */
export const DEMO_TASK_PROPOSAL_LIMITS = { dailyTaskProposalCap: 3, dailyTaskProposalCapIsProposed: true } as const;

/** Compito nato dalla prima proposta del rapporto, in attesa della decisione del proprietario. */
export const DEMO_PROPOSED_TASK: AgentTaskResponse = {
  ...baseTask,
  id: TASK_PROPOSED_ID,
  origin: 'ceo',
  createdBy: null,
  agentKey: 'cmo',
  title: 'Preparare tre domande per i lead di dicembre (demo)',
  description: 'Tre domande brevi per capire il bisogno dei lead arrivati a dicembre (demo).',
  status: 'proposed',
  link: { kind: 'initiative', id: '00000000-0000-4000-8000-00000000f030', title: 'Nuovo servizio di manutenzione (demo)' },
  createdAt: '2026-11-27T07:00:40.000Z',
  updatedAt: '2026-11-27T07:00:40.000Z',
  proposedBy: { reportId: PLANNING_ID, position: 1, reason: 'Ci sono lead nuovi senza qualificazione (demo).' },
  proposalIssues: [],
  delegation: null,
};

export const DEMO_PLANNING_OUTPUT: TaskPlanningOutput = {
  summary: 'Testo dimostrativo, non scritto da un modello. Ci sono lead nuovi e spese da classificare (demo).',
  status: 'attention',
  proposals: [
    {
      agentKey: 'cmo',
      title: 'Preparare tre domande per i lead di dicembre (demo)',
      description: 'Tre domande brevi per capire il bisogno dei lead arrivati a dicembre (demo).',
      reason: 'Ci sono lead nuovi senza qualificazione (demo).',
      linkRef: 'I1',
    },
    {
      agentKey: 'cfo',
      title: 'Ricontrollare le bozze F24 da confermare (demo)',
      description: 'Guardare le bozze F24 arrivate dalla posta e dire quali mancano di importo o scadenza (demo).',
      reason: 'Le bozze aspettano da qualche giorno (demo).',
      linkRef: null,
    },
    {
      agentKey: 'cfo',
      title: 'Controllare le spese di novembre (demo)',
      description: 'Le uscite di novembre ancora da classificare (demo).',
      reason: 'Restano uscite da classificare (demo).',
      linkRef: null,
    },
  ],
  notes: ['Le proposte sono tre perché il tetto proposto è tre al giorno (demo).'],
};

const planningChecks = (overrides: Partial<TaskPlanningChecks>): TaskPlanningChecks => ({
  results: [
    { check: 'numbers', severity: 'grave', passed: true, details: [], count: 0 },
    { check: 'actions', severity: 'grave', passed: true, details: [], count: 0 },
    { check: 'refs', severity: 'grave', passed: true, details: [], count: 0 },
    { check: 'duplicates', severity: 'warning', passed: true, details: [], count: 0 },
  ],
  graveErrors: [],
  warnings: [],
  unknownRefProposals: [],
  duplicateProposals: [],
  passed: true,
  ...overrides,
});

/** Controlli superati con un avviso: la terza proposta è il doppione di un compito in corso. */
export const DEMO_PLANNING_CHECKS = planningChecks({
  results: [
    { check: 'numbers', severity: 'grave', passed: true, details: [], count: 0 },
    { check: 'actions', severity: 'grave', passed: true, details: [], count: 0 },
    { check: 'refs', severity: 'grave', passed: true, details: [], count: 0 },
    { check: 'duplicates', severity: 'warning', passed: false, details: ['Controllare le spese di novembre (demo)'], count: 1 },
  ],
  warnings: ['DUPLICATE_PROPOSAL'],
  duplicateProposals: [3],
});

const proposalRow = (position: number, overrides: Partial<TaskProposalResponse>): TaskProposalResponse => {
  const proposal = DEMO_PLANNING_OUTPUT.proposals[position - 1]!;
  return {
    id: `${PROPOSAL_ROW_BASE}${position}`,
    position,
    agentKey: proposal.agentKey,
    title: proposal.title,
    description: proposal.description,
    reason: proposal.reason,
    linkRef: proposal.linkRef,
    link: null,
    outcome: 'discarded',
    discardReason: null,
    agentTaskId: null,
    createdAt: '2026-11-27T07:00:40.000Z',
    parentTaskId: null,
    openedByDelegation: null,
    ...overrides,
  };
};

/**
 * Esito delle tre proposte: la prima è nata come compito proposto, la seconda è scartata perché il tetto del giorno era
 * già raggiunto (due proposte accettate prima, demo), la terza come doppione.
 */
export const DEMO_PLANNING_PROPOSALS: TaskProposalResponse[] = [
  proposalRow(1, { outcome: 'created', agentTaskId: TASK_PROPOSED_ID, link: { kind: 'initiative', id: '00000000-0000-4000-8000-00000000f030' } }),
  proposalRow(2, { discardReason: 'CAP_REACHED' }),
  proposalRow(3, { discardReason: 'DUPLICATE' }),
];

/** Risposta con un riferimento che i dati non contengono: errore grave, nessun compito nato. */
export const DEMO_PLANNING_GRAVE_OUTPUT: TaskPlanningOutput = {
  summary: 'Testo dimostrativo, non scritto da un modello. Una trattativa va seguita (demo).',
  status: 'attention',
  proposals: [
    {
      agentKey: 'cmo',
      title: 'Seguire la trattativa O9 (demo)',
      description: 'Scrivere il prossimo passo della trattativa (demo).',
      reason: 'La chiusura prevista è vicina (demo).',
      linkRef: 'O9',
    },
    {
      agentKey: 'cto',
      title: 'Stimare il lavoro dell’offerta aperta (demo)',
      description: 'Una stima delle giornate (demo).',
      reason: 'Manca una stima (demo).',
      linkRef: null,
    },
  ],
  notes: [],
};

export const DEMO_PLANNING_GRAVE_CHECKS = planningChecks({
  results: [
    { check: 'numbers', severity: 'grave', passed: true, details: [], count: 0 },
    { check: 'actions', severity: 'grave', passed: true, details: [], count: 0 },
    { check: 'refs', severity: 'grave', passed: false, details: ['O9'], count: 1 },
    { check: 'duplicates', severity: 'warning', passed: true, details: [], count: 0 },
  ],
  graveErrors: ['UNKNOWN_REF'],
  unknownRefProposals: [1],
  passed: false,
});

export const DEMO_PLANNING_GRAVE_PROPOSALS: TaskProposalResponse[] = [
  { ...proposalRow(1, { discardReason: 'UNKNOWN_REF' }), id: `${PROPOSAL_ROW_BASE}4`, title: 'Seguire la trattativa O9 (demo)', description: 'Scrivere il prossimo passo della trattativa (demo).', reason: 'La chiusura prevista è vicina (demo).', agentKey: 'cmo', linkRef: 'O9' },
  { ...proposalRow(2, { discardReason: 'CHECKS_FAILED' }), id: `${PROPOSAL_ROW_BASE}5`, title: 'Stimare il lavoro dell’offerta aperta (demo)', description: 'Una stima delle giornate (demo).', reason: 'Manca una stima (demo).', agentKey: 'cto', linkRef: null },
];

/** Verifica preventiva delle proposte del CEO. */
export const DEMO_PLANNING_PREFLIGHT: AgentReportPreflightResponse = {
  ...DEMO_REPORT_PREFLIGHT,
  taskKey: 'ceo.task_planning',
  taskLabel: 'Proposte di compito',
  agentKey: 'ceo',
  dataClass: 'confidential',
  allowedRegions: ['local', 'eu'],
  dataGroups: [...TASK_PLANNING_DATA_GROUPS],
};

export const DEMO_PLANNING_IDS = { report: PLANNING_ID, grave: PLANNING_GRAVE_ID } as const;

/**
 * La sola parte dei dati inviati che serve a dire i collegamenti in parole (tipo e titolo ripulito per riferimento); gli
 * altri gruppi non servono alla resa e qui mancano.
 */
export const DEMO_PLANNING_INPUT = {
  linkables: {
    initiatives: {
      items: [{ ref: 'I1', id: '00000000-0000-4000-8000-00000000f030', kind: 'strategic', status: 'IN_PROGRESS', title: 'Nuovo servizio di manutenzione (demo)' }],
      omitted: 0,
    },
    opportunities: { items: [{ ref: 'O1', id: '00000000-0000-4000-8000-00000000f031', stage: 'proposal', title: 'Rinnovo del sito (demo)' }], omitted: 0 },
    leads: { items: [], omitted: 0 },
  },
} as const;

/**
 * Dati inviati completi di una richiesta di proposte (versione 2, puntata 73): i numeri del briefing dimostrativo, con le
 * richieste da decidere e quelle in coda per il tetto giornaliero contate a parte, il giorno previsto per l'ultima in coda.
 */
export const DEMO_PLANNING_FACTS: TaskPlanningFacts = {
  schemaVersion: 2,
  today: DEMO_BRIEFING_FACTS.today,
  company: {
    emergencyStop: DEMO_BRIEFING_FACTS.emergencyStop,
    deadlines: DEMO_BRIEFING_FACTS.deadlines,
    signals: DEMO_BRIEFING_FACTS.signals,
    sales: DEMO_BRIEFING_FACTS.sales,
    mail: DEMO_BRIEFING_FACTS.mail,
    taxPayments: DEMO_BRIEFING_FACTS.taxPayments,
    approvals: DEMO_BRIEFING_FACTS.approvals,
    actions: DEMO_BRIEFING_FACTS.actions,
  },
  tasks: {
    byAgentStatus: [{ agentKey: 'cmo', status: 'in_progress', count: 1 }],
    items: [
      {
        ref: 'T1',
        id: '00000000-0000-4000-8000-00000000f061',
        agentKey: 'cmo',
        status: 'in_progress',
        origin: 'owner',
        title: 'Qualificare i lead nuovi (demo)',
        deadline: null,
        daysToDeadline: null,
      },
    ],
    omitted: 0,
  },
  linkables: {
    initiatives: { items: [...DEMO_PLANNING_INPUT.linkables.initiatives.items], omitted: 0 },
    opportunities: { items: [...DEMO_PLANNING_INPUT.linkables.opportunities.items], omitted: 0 },
    leads: { items: [], omitted: 0 },
  },
  proposals: { cap: 3, capIsProposed: true, createdToday: 0, remainingToday: 3 },
};

/** Gli stessi dati come li salvava una richiesta di prima della puntata 73 (versione 1): consensi in tre campi, senza coda. */
export const DEMO_PLANNING_FACTS_V1: TaskPlanningFactsV1 = {
  ...DEMO_PLANNING_FACTS,
  schemaVersion: 1,
  company: {
    ...DEMO_PLANNING_FACTS.company,
    approvals: {
      pending: DEMO_PLANNING_FACTS.company.approvals.pending,
      oldestPendingHours: DEMO_PLANNING_FACTS.company.approvals.oldestPendingHours,
      approvedExpiringWithin24h: DEMO_PLANNING_FACTS.company.approvals.approvedExpiringWithin24h,
    },
  },
};

// ---------------------------------------------------------------------------------------------------------------
// Email proposta dall'agente in un compito (puntata 85): creata, in coda, scartata per i controlli, scartata per il
// permesso spento. Testi dimostrativi, non scritti da un modello.

const EMAIL_PROPOSAL_ID = '00000000-0000-4000-8000-00000000f0a0';
const EMAIL_ID = '00000000-0000-4000-8000-00000000f0a1';
const EMAIL_APPROVAL_ID = '00000000-0000-4000-8000-00000000f0a2';

const DEMO_EMAIL = {
  recipientRef: 'R1',
  subject: 'Una domanda sul vostro progetto (demo)',
  body: 'Buongiorno,\nci può dire quando è disponibile per una breve chiamata? <b>Il markup resta testo</b> (demo).\n\nIl team commerciale',
  reason: 'Il lead non risponde da una settimana e serve sapere se è ancora interessato (demo).',
} as const;

const demoEmailOutput = (body: string = DEMO_EMAIL.body): AgentTaskUpdateOutput => ({
  ...DEMO_UPDATE_OUTPUT,
  summary: 'Testo dimostrativo, non scritto da un modello. Il lead non ha ancora risposto (demo).',
  progress: 'Manca una risposta del lead (demo).',
  nextStep: 'Aspettare il tuo consenso sull’email proposta (demo).',
  proposedEmail: { ...DEMO_EMAIL, body },
});

const demoEmailInput = { schemaVersion: 2, emailRecipients: { fingerprint: 'f'.repeat(64), items: [{ ref: 'R1', role: 'email del lead' }] } };

const demoProposal = (fields: Partial<AgentReportResponse['actionProposal'] & object>) => ({
  id: EMAIL_PROPOSAL_ID,
  kind: 'email' as const,
  outcome: 'created' as const,
  reasonCode: null,
  ruleCode: null,
  recipientRef: 'R1',
  outboundEmailId: EMAIL_ID,
  approvalId: EMAIL_APPROVAL_ID,
  approvalQueued: false,
  createdAt: '2026-11-27T06:00:30.000Z',
  ...fields,
});

const emailUpdate = (output: AgentTaskUpdateOutput, actionProposal: AgentReportResponse['actionProposal'], checks: AgentReportResponse['checks']): AgentReportResponse => ({
  ...DEMO_UPDATE,
  taskKey: 'cmo.task_update',
  agentKey: 'cmo',
  input: demoEmailInput,
  output,
  checks,
  actionProposal,
});

const PASSED_CHECKS: AgentTaskUpdateChecks = {
  results: [
    { check: 'numbers', severity: 'grave', passed: true, details: [], count: 0 },
    { check: 'actions', severity: 'grave', passed: true, details: [], count: 0 },
    { check: 'email_terms', severity: 'grave', passed: true, details: [], count: 0 },
    { check: 'email_contacts', severity: 'grave', passed: true, details: [], count: 0 },
  ],
  graveErrors: [],
  warnings: [],
  passed: true,
};

/** Creata: richiesta di consenso in attesa. */
export const DEMO_EMAIL_CREATED = emailUpdate(demoEmailOutput(), demoProposal({}), PASSED_CHECKS);
/** Creata in coda: il tetto delle decisioni di oggi è raggiunto. */
export const DEMO_EMAIL_QUEUED = emailUpdate(demoEmailOutput(), demoProposal({ approvalQueued: true }), PASSED_CHECKS);
/** Scartata per i controlli: un prezzo e un indirizzo nel testo. */
export const DEMO_EMAIL_DISCARDED_CHECKS = emailUpdate(
  demoEmailOutput('Buongiorno,\nle proponiamo un prezzo di favore; scriva a commerciale@esempio.invalid (demo).\n\nIl team commerciale'),
  demoProposal({ outcome: 'discarded', reasonCode: 'CHECKS_FAILED', outboundEmailId: null, approvalId: null }),
  {
    results: [
      { check: 'numbers', severity: 'grave', passed: true, details: [], count: 0 },
      { check: 'actions', severity: 'grave', passed: true, details: [], count: 0 },
      { check: 'email_terms', severity: 'grave', passed: false, details: ['prezzo'], count: 1 },
      { check: 'email_contacts', severity: 'grave', passed: false, details: ['commerciale@esempio.invalid'], count: 1 },
    ],
    graveErrors: ['COMMERCIAL_TERMS', 'CONTACT_DATA'],
    warnings: [],
    passed: false,
  } satisfies AgentTaskUpdateChecks,
);
/** Scartata per il permesso spento durante l'aggiornamento. */
export const DEMO_EMAIL_DISCARDED_PERMISSION = emailUpdate(
  demoEmailOutput(),
  demoProposal({ outcome: 'discarded', reasonCode: 'PERMISSION_OFF', outboundEmailId: null, approvalId: null }),
  PASSED_CHECKS,
);
/** Compito con il permesso acceso, collegato a un lead. */
export const DEMO_EMAIL_TASK_DETAIL: AgentTaskDetailResponse = {
  ...DEMO_TASK_DETAIL,
  agentKey: 'cmo',
  title: 'Ricontattare il lead di novembre (demo)',
  link: { kind: 'lead', id: '00000000-0000-4000-8000-00000000f0a3', title: 'Nuovo lead (demo)' },
  mayProposeEmail: true,
  updateTaskKey: 'cmo.task_update',
};

// ---------------------------------------------------------------------------------------------------------------
// Proposte del CEO pulite (puntata 105): le proposte vere del 30/11 e del 10/12/2026, in attesa e con gli avvisi
// calcolati alla lettura, e l'esito di una risposta con i tre motivi nuovi.
// ---------------------------------------------------------------------------------------------------------------

const CLEAN_OPEN_TASK_ID = '00000000-0000-4000-8000-00000000f0b0';
const CLEAN_PAY_ID = '00000000-0000-4000-8000-00000000f0b1';
const CLEAN_GOOD_ID = '00000000-0000-4000-8000-00000000f0b2';
const CLEAN_PLANNING_ID = '00000000-0000-4000-8000-00000000f0b3';

/** Le due proposte vere del CFO e una buona del CTO, in attesa della decisione del proprietario. */
export const DEMO_PROPOSED_TASKS_WITH_ISSUES: AgentTaskResponse[] = [
  {
    ...DEMO_PROPOSED_TASK,
    id: CLEAN_PAY_ID,
    agentKey: 'cfo',
    title: 'Confermare e avviare pagamento in ritardo per fornitori ([importo omesso])',
    description:
      'Verificare la correttezza del pagamento in ritardo per fornitori, coordinare con il team amministrativo e procedere all’invio del pagamento previsto.',
    link: null,
    proposedBy: { reportId: CLEAN_PLANNING_ID, position: 1, reason: 'Ci sono pagamenti ai fornitori in ritardo.' },
    proposalIssues: [
      { code: 'OWNER_ONLY_ACTION', phrases: ['avviare pagamento', "procedere all'invio del pagamento"] },
      { code: 'REDACTED_TEXT', placeholders: ['[importo omesso]'] },
      { code: 'SIMILAR_TASK', taskId: CLEAN_OPEN_TASK_ID, title: 'Verifica e gestione pagamento in ritardo fornitori (62,34€)' },
    ],
  },
  {
    ...DEMO_PROPOSED_TASK,
    id: CLEAN_GOOD_ID,
    agentKey: 'cto',
    title: 'Preparare documentazione tecnica per sviluppo portale web su pratiche di recupero crediti (O1)',
    description: 'Raccogliere i requisiti e preparare la documentazione tecnica del portale.',
    link: { kind: 'opportunity', id: '00000000-0000-4000-8000-00000000f031', title: 'Rinnovo del sito (demo)' },
    proposedBy: { reportId: CLEAN_PLANNING_ID, position: 2, reason: 'La trattativa è aperta e manca la parte tecnica.' },
    proposalIssues: [],
  },
];

/** Risposta del CEO con le proposte vere: una nasce, tre si scartano con i motivi nuovi. */
export const DEMO_CLEAN_PLANNING_OUTPUT: TaskPlanningOutput = {
  summary: 'Testo dimostrativo, non scritto da un modello. Ci sono fornitori in ritardo e una trattativa aperta (demo).',
  status: 'attention',
  proposals: [
    {
      agentKey: 'cfo',
      title: 'Confermare e avviare il saldo ai fornitori in ritardo',
      description: 'Coordinare con il team amministrativo e procedere all’invio del pagamento previsto.',
      reason: 'Il fornitore aspetta.',
      linkRef: null,
    },
    {
      agentKey: 'cfo',
      title: 'Fornitori in ritardo ([importo omesso])',
      description: 'Ricostruire lo stato delle uscite da guardare.',
      reason: 'Ci sono uscite aperte.',
      linkRef: null,
    },
    {
      agentKey: 'cmo',
      title: 'Seguire-up su proposta commerciale per servizi di banqueting (O2)',
      description: 'Preparare il richiamo della trattativa.',
      reason: 'La trattativa aspetta una risposta.',
      linkRef: null,
    },
    {
      agentKey: 'cto',
      title: 'Preparare documentazione tecnica per sviluppo portale web su pratiche di recupero crediti (O1)',
      description: 'Raccogliere i requisiti e preparare la documentazione tecnica del portale.',
      reason: 'La trattativa è aperta e manca la parte tecnica.',
      linkRef: 'O1',
    },
  ],
  notes: [],
};

const cleanRow = (position: number, overrides: Partial<TaskProposalResponse>): TaskProposalResponse => {
  const proposal = DEMO_CLEAN_PLANNING_OUTPUT.proposals[position - 1]!;
  return {
    id: `00000000-0000-4000-8000-00000000f0c${position}`,
    position,
    agentKey: proposal.agentKey,
    title: proposal.title,
    description: proposal.description,
    reason: proposal.reason,
    linkRef: proposal.linkRef,
    link: null,
    outcome: 'discarded',
    discardReason: null,
    agentTaskId: null,
    createdAt: '2026-12-10T07:00:40.000Z',
    parentTaskId: null,
    openedByDelegation: null,
    ...overrides,
  };
};

export const DEMO_CLEAN_PLANNING_PROPOSALS: TaskProposalResponse[] = [
  cleanRow(1, { discardReason: 'OWNER_ONLY_ACTION' }),
  cleanRow(2, { discardReason: 'REDACTED_TEXT' }),
  cleanRow(3, { discardReason: 'SIMILAR_TASK' }),
  cleanRow(4, { outcome: 'created', agentTaskId: CLEAN_GOOD_ID, link: { kind: 'opportunity', id: '00000000-0000-4000-8000-00000000f031' } }),
];

/** Controlli della risposta con le proposte vere: senza errori gravi (gli scarti nuovi vengono dopo i controlli). */
export const DEMO_CLEAN_PLANNING_CHECKS = planningChecks({});
