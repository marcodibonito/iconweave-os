// Dati dimostrativi del costo degli agenti (anteprima dello stile, solo in sviluppo): dati sufficienti con il riferimento
// completo, campione insufficiente, riferimento non dichiarato, costo orario non dichiarato, un rapporto giudicato. I
// numeri sono scritti a mano come li darebbe l'API: la pagina non li calcola.
import type {
  AgentCostIndicatorsResponse,
  AgentCostResponse,
  AgentCostTaskResponse,
  AgentReportVerdictResponse,
  ManualBaselineState,
  ManualBaselineVersionResponse,
} from '@iconweave/contracts';

const USER = '00000000-0000-4000-8000-00000000e007';

const baseline = (taskKey: ManualBaselineVersionResponse['taskKey'], minutes: number, hourly: string | null): ManualBaselineVersionResponse => ({
  id: `00000000-0000-4000-8000-0000000c${String(minutes).padStart(4, '0')}`,
  taskKey,
  version: 1,
  minutesPerResult: minutes,
  hourlyCost: hourly,
  currency: 'EUR',
  sample: 'Cinque risultati preparati a mano a ottobre 2026 (demo)',
  reason: 'Prima misura (demo)',
  createdBy: USER,
  createdAt: '2026-11-02T09:00:00.000Z',
});

const empty: AgentCostIndicatorsResponse = {
  requested: { total: 0, manual: 0, scheduled: 0 },
  completed: 0,
  denied: 0,
  failed: 0,
  active: 0,
  judged: { total: 0, accepted: 0, rework: 0, rejected: 0 },
  unjudged: 0,
  acceptanceRate: { value: null, numerator: 0, denominator: 0, reason: 'INSUFFICIENT_DATA' },
  reworkRate: { value: null, numerator: 0, denominator: 0, reason: 'INSUFFICIENT_DATA' },
  calls: 0,
  chargedEur: '0.0000',
  reservedEur: '0.0000',
  interruptedCalls: 0,
  interruptedEur: '0.0000',
  costPerAccepted: { value: null, reason: 'NO_ACCEPTED' },
  manualMinutes: { value: null, reason: 'NO_ACCEPTED' },
  manualCostPerResult: { value: null, reason: 'BASELINE_NOT_SET' },
  manualCostTotal: { value: null, reason: 'NO_ACCEPTED' },
  differencePerAccepted: { value: null, reason: 'NO_ACCEPTED' },
  ownerInterventions: { manualRequests: 0, verdictsGiven: 0 },
};

/** Briefing: dati sufficienti, riferimento completo. */
const briefing: AgentCostTaskResponse = {
  ...empty,
  taskKey: 'ceo.briefing',
  requested: { total: 20, manual: 2, scheduled: 18 },
  completed: 19,
  failed: 1,
  judged: { total: 15, accepted: 12, rework: 2, rejected: 1 },
  unjudged: 4,
  acceptanceRate: { value: '80.0', numerator: 12, denominator: 15, reason: null },
  reworkRate: { value: '13.3', numerator: 2, denominator: 15, reason: null },
  calls: 20,
  chargedEur: '2.4000',
  reservedEur: '0.0000',
  // Una chiamata interrotta dal worker fermato: addebitata tutta la prenotazione, già compresa nei 2,40 € (puntata 106).
  interruptedCalls: 1,
  interruptedEur: '0.1200',
  costPerAccepted: { value: '0.2000', reason: null },
  manualMinutes: { value: 360, reason: null },
  manualCostPerResult: { value: '20.0000', reason: null },
  manualCostTotal: { value: '240.0000', reason: null },
  differencePerAccepted: { value: '19.8000', reason: null },
  ownerInterventions: { manualRequests: 2, verdictsGiven: 16 },
  baseline: baseline('ceo.briefing', 30, '40.00'),
};

/** Rapporto del CTO: campione insufficiente (due giudicati). */
const system: AgentCostTaskResponse = {
  ...empty,
  taskKey: 'cto.system_report',
  requested: { total: 3, manual: 3, scheduled: 0 },
  completed: 2,
  active: 1,
  judged: { total: 2, accepted: 2, rework: 0, rejected: 0 },
  acceptanceRate: { value: null, numerator: 2, denominator: 2, reason: 'INSUFFICIENT_DATA' },
  reworkRate: { value: null, numerator: 0, denominator: 2, reason: 'INSUFFICIENT_DATA' },
  calls: 2,
  chargedEur: '0.0820',
  reservedEur: '0.0500',
  costPerAccepted: { value: null, reason: 'INSUFFICIENT_DATA' },
  manualMinutes: { value: 90, reason: null },
  manualCostPerResult: { value: '30.0000', reason: null },
  manualCostTotal: { value: '60.0000', reason: null },
  differencePerAccepted: { value: null, reason: 'INSUFFICIENT_DATA' },
  ownerInterventions: { manualRequests: 3, verdictsGiven: 2 },
  baseline: baseline('cto.system_report', 45, '40.00'),
};

/** Qualificazione dei lead: riferimento non dichiarato. */
const lead: AgentCostTaskResponse = {
  ...empty,
  taskKey: 'cmo.lead_qualification',
  requested: { total: 4, manual: 4, scheduled: 0 },
  completed: 4,
  judged: { total: 4, accepted: 3, rework: 1, rejected: 0 },
  acceptanceRate: { value: '75.0', numerator: 3, denominator: 4, reason: null },
  reworkRate: { value: '25.0', numerator: 1, denominator: 4, reason: null },
  calls: 4,
  chargedEur: '0.1600',
  costPerAccepted: { value: '0.0533', reason: null },
  manualMinutes: { value: null, reason: 'BASELINE_NOT_SET' },
  manualCostPerResult: { value: null, reason: 'BASELINE_NOT_SET' },
  manualCostTotal: { value: null, reason: 'BASELINE_NOT_SET' },
  differencePerAccepted: { value: null, reason: 'BASELINE_NOT_SET' },
  ownerInterventions: { manualRequests: 4, verdictsGiven: 4 },
  baseline: null,
};

/** Smistamento della posta: riferimento senza costo orario. */
const mail: AgentCostTaskResponse = {
  ...empty,
  taskKey: 'cmo.mail_triage',
  requested: { total: 6, manual: 6, scheduled: 0 },
  completed: 6,
  judged: { total: 5, accepted: 5, rework: 0, rejected: 0 },
  unjudged: 1,
  acceptanceRate: { value: '100.0', numerator: 5, denominator: 5, reason: null },
  reworkRate: { value: '0.0', numerator: 0, denominator: 5, reason: null },
  calls: 6,
  chargedEur: '0.0600',
  costPerAccepted: { value: '0.0120', reason: null },
  manualMinutes: { value: 25, reason: null },
  manualCostPerResult: { value: null, reason: 'HOURLY_COST_NOT_SET' },
  manualCostTotal: { value: null, reason: 'HOURLY_COST_NOT_SET' },
  differencePerAccepted: { value: null, reason: 'HOURLY_COST_NOT_SET' },
  ownerInterventions: { manualRequests: 6, verdictsGiven: 5 },
  baseline: baseline('cmo.mail_triage', 5, null),
};

export const DEMO_AGENT_COSTS: AgentCostResponse = {
  year: 2026,
  month: 11,
  currentYear: 2026,
  period: { from: '2026-11-01', until: '2026-12-01' },
  computedAt: '2026-11-21T18:00:00.000Z',
  minSample: 3,
  tasks: [briefing, system, lead, mail],
  total: {
    ...empty,
    requested: { total: 33, manual: 15, scheduled: 18 },
    completed: 31,
    failed: 1,
    active: 1,
    judged: { total: 26, accepted: 22, rework: 3, rejected: 1 },
    unjudged: 5,
    acceptanceRate: { value: '84.6', numerator: 22, denominator: 26, reason: null },
    reworkRate: { value: '11.5', numerator: 3, denominator: 26, reason: null },
    calls: 32,
    chargedEur: '2.7020',
    reservedEur: '0.0500',
    costPerAccepted: { value: '0.1228', reason: null },
    manualMinutes: { value: null, reason: 'BASELINE_NOT_SET' },
    manualCostPerResult: { value: null, reason: 'BASELINE_NOT_SET' },
    manualCostTotal: { value: null, reason: 'BASELINE_NOT_SET' },
    differencePerAccepted: { value: null, reason: 'BASELINE_NOT_SET' },
    ownerInterventions: { manualRequests: 15, verdictsGiven: 27 },
  },
};

export const DEMO_VERDICT_HISTORY: AgentReportVerdictResponse[] = [
  { id: '00000000-0000-4000-8000-0000000d0002', version: 2, verdict: 'accepted', note: null, decidedBy: USER, decidedAt: '2026-11-18T09:10:00.000Z' },
  {
    id: '00000000-0000-4000-8000-0000000d0001',
    version: 1,
    verdict: 'rework',
    note: 'Manca il registro delle azioni incerte (demo).',
    decidedBy: USER,
    decidedAt: '2026-11-18T08:40:00.000Z',
  },
];

export const DEMO_BASELINE_EMPTY: ManualBaselineState = { taskKey: 'cmo.lead_qualification', current: null, version: 0 };
export const DEMO_BASELINE_SET: ManualBaselineState = { taskKey: 'ceo.briefing', current: briefing.baseline, version: 1 };
