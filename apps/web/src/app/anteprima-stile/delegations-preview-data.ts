// Deleghe a gradi con dati inventati (anteprima dello stile, solo in sviluppo). Le forme sono quelle di `GET /delegations`
// e `GET /delegations/uses`; i conteggi sono scritti a mano, coerenti tra loro.
import {
  type AgentTaskDelegationResponse,
  type AgentTaskResponse,
  DELEGATION_BOUND_VALUES,
  DELEGATION_MAX_DAYS_VALUE,
  DELEGATION_PROPOSED_VALUES,
  type DelegationActivityResponse,
  type DelegationGateResponse,
  type DelegationsResponse,
  type DelegationStateResponse,
  type DelegationUseResponse,
} from '@iconweave/contracts';
import { DEMO_PROPOSED_TASK } from './tasks-preview-data';

const DELEGATION_ID = '00000000-0000-4000-8000-00000000d001';
const REPORT_ID = '00000000-0000-4000-8000-00000000d002';
const USER_ID = '00000000-0000-4000-8000-00000000d003';
const id = (n: number): string => `00000000-0000-4000-8000-00000000d1${String(n).padStart(2, '0')}`;

const gate = (gateKey: DelegationGateResponse['gateKey'], patch: Partial<DelegationGateResponse> = {}): DelegationGateResponse => ({
  gateKey,
  state: 'no_decision',
  decision: null,
  version: null,
  reviewOn: null,
  delegationUntil: null,
  ...patch,
});
const G2_OK = gate('G2', { state: 'ok', decision: 'go_limited', version: 1, reviewOn: '2027-01-31', delegationUntil: '2026-12-20' });

const activities = (g2: DelegationGateResponse): DelegationActivityResponse[] => [
  { key: 'task.open', grade: 'B', available: true, gates: [g2], gatesOk: g2.state === 'ok' },
  { key: 'initiative.draft', grade: 'C', available: false, gates: [gate('G3')], gatesOk: false },
  { key: 'research.start', grade: 'D', available: false, gates: [gate('G4'), gate('G5')], gatesOk: false },
];

const ACTIVE: DelegationStateResponse = {
  id: DELEGATION_ID,
  agentKey: 'ceo',
  activity: 'task.open',
  targetAgents: ['cfo', 'cmo'],
  maxPerDay: 2,
  maxCostCentsPerTask: 200,
  plafondCents: 1000,
  heartbeatAllowed: true,
  grantedAt: '2026-12-08T09:00:00.000Z',
  expiresAt: '2026-12-22T22:59:59.999Z',
  stopAfterCancelled: 2,
  suspension: null,
  grade: 'B',
  invalid: null,
  missingGates: [],
  nextUseBlockedBy: null,
  usage: { openedToday: 1, remainingToday: 1, committedCents: 400, residualCents: 600, opened: 2, cancelled: 0, cancelledBeforeStop: 2 },
};

const overview = (delegations: DelegationStateResponse[], g2: DelegationGateResponse, patch: Partial<DelegationsResponse> = {}): DelegationsResponse => ({
  policyVersion: 24,
  policyValid: true,
  emergencyStop: false,
  evaluatedAt: '2026-12-10T10:00:00.000Z',
  activities: activities(g2),
  delegations,
  heldTasks: { count: 0, items: [] },
  bounds: DELEGATION_BOUND_VALUES,
  maxDays: DELEGATION_MAX_DAYS_VALUE,
  proposed: DELEGATION_PROPOSED_VALUES,
  ...patch,
});

export const DEMO_DELEGATIONS_NONE = overview([], gate('G2'));
export const DEMO_DELEGATIONS_READY = overview([], G2_OK);
export const DEMO_DELEGATIONS_ACTIVE = overview([ACTIVE], G2_OK);
export const DEMO_DELEGATIONS_ALMOST = overview(
  [
    {
      ...ACTIVE,
      nextUseBlockedBy: 'PLAFOND_EXCEEDED',
      usage: { openedToday: 0, remainingToday: 2, committedCents: 900, residualCents: 100, opened: 5, cancelled: 1, cancelledBeforeStop: 1 },
    },
  ],
  G2_OK,
);
export const DEMO_DELEGATIONS_SUSPENDED = overview(
  [
    {
      ...ACTIVE,
      suspension: { reason: 'Voglio rileggere i compiti aperti questa settimana (demo).', at: '2026-12-10T08:30:00.000Z' },
      invalid: 'DELEGATION_SUSPENDED',
      nextUseBlockedBy: 'DELEGATION_SUSPENDED',
      missingGates: ['G2'],
    },
  ],
  gate('G2', { state: 'no_go', decision: 'no_go', version: 2, reviewOn: '2027-01-31' }),
);
export const DEMO_DELEGATIONS_STOPPED = overview(
  [
    {
      ...ACTIVE,
      invalid: 'STOP_RULE_REACHED',
      nextUseBlockedBy: 'STOP_RULE_REACHED',
      usage: { openedToday: 0, remainingToday: 2, committedCents: 600, residualCents: 400, opened: 3, cancelled: 2, cancelledBeforeStop: 0 },
    },
  ],
  G2_OK,
  { heldTasks: { count: 1, items: [{ id: id(1), title: 'Ricontrollare le bozze F24 da confermare (demo)', agentKey: 'cfo', hold: 'STOP_RULE_REACHED', usedAt: '2026-12-09T07:02:00.000Z' }] } },
);
export const DEMO_DELEGATIONS_EXPIRED = overview(
  [{ ...ACTIVE, grantedAt: '2026-11-20T09:00:00.000Z', expiresAt: '2026-12-04T22:59:59.999Z', invalid: 'DELEGATION_EXPIRED', nextUseBlockedBy: 'DELEGATION_EXPIRED' }],
  G2_OK,
);

const use = (n: number, title: string, patch: Partial<DelegationUseResponse>): DelegationUseResponse => ({
  id: id(50 + n),
  delegationId: DELEGATION_ID,
  policyVersion: 24,
  activity: 'task.open',
  agentKey: 'ceo',
  targetAgentKey: 'cfo',
  reportId: REPORT_ID,
  task: { id: id(n), title, status: 'proposed' },
  outcome: 'denied',
  code: 'DAILY_LIMIT_REACHED',
  committedCents: 0,
  usedAt: '2026-12-10T07:02:00.000Z',
  takenOverAt: null,
  ...patch,
});

export const DEMO_DELEGATION_USES: DelegationUseResponse[] = [
  use(1, 'Ricontrollare le bozze F24 da confermare (demo)', {
    outcome: 'allowed',
    code: 'DELEGATION_ALLOWED',
    committedCents: 200,
    task: { id: id(1), title: 'Ricontrollare le bozze F24 da confermare (demo)', status: 'open' },
  }),
  use(2, 'Controllare le spese di novembre ancora da classificare (demo)', {}),
  use(3, 'Rivedere la stima di una trattativa aperta (demo)', { targetAgentKey: 'cto', code: 'AGENT_OUT_OF_SCOPE', usedAt: '2026-12-09T07:02:00.000Z' }),
  use(4, 'Preparare tre domande per i lead di dicembre (demo)', {
    targetAgentKey: 'cmo',
    outcome: 'allowed',
    code: 'DELEGATION_ALLOWED',
    committedCents: 200,
    usedAt: '2026-12-09T07:02:00.000Z',
    takenOverAt: '2026-12-09T16:20:00.000Z',
    task: { id: id(4), title: 'Preparare tre domande per i lead di dicembre (demo)', status: 'in_progress' },
  }),
];

const opened: AgentTaskDelegationResponse = {
  useId: id(51),
  delegationId: DELEGATION_ID,
  policyVersion: 24,
  outcome: 'allowed',
  code: 'DELEGATION_ALLOWED',
  committedCents: 200,
  usedAt: '2026-12-09T07:02:00.000Z',
  hold: null,
  takenOver: null,
  canTakeOver: true,
};

export const DEMO_TASK_HELD: AgentTaskResponse = {
  ...DEMO_PROPOSED_TASK,
  id: id(1),
  agentKey: 'cfo',
  title: 'Ricontrollare le bozze F24 da confermare (demo)',
  status: 'open',
  heartbeatEnabled: true,
  maxCostEur: '2.00',
  spending: { maxCostEur: '2.0000', chargedEur: '0.4200', reservedEur: '0.0000', reached: false },
  delegation: { ...opened, hold: 'STOP_RULE_REACHED' },
};
export const DEMO_TASK_TAKEN: AgentTaskResponse = {
  ...DEMO_TASK_HELD,
  id: id(4),
  agentKey: 'cmo',
  title: 'Preparare tre domande per i lead di dicembre (demo)',
  status: 'in_progress',
  delegation: { ...opened, takenOver: { by: USER_ID, at: '2026-12-09T16:20:00.000Z' }, canTakeOver: false },
};
export const DEMO_TASK_NOT_OPENED: AgentTaskResponse = {
  ...DEMO_PROPOSED_TASK,
  id: id(2),
  agentKey: 'cfo',
  title: 'Controllare le spese di novembre ancora da classificare (demo)',
  delegation: { ...opened, outcome: 'denied', code: 'DAILY_LIMIT_REACHED', committedCents: 0, canTakeOver: false },
};
