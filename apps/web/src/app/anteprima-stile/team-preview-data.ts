// Dati dimostrativi dell'organigramma (puntata 89), con la forma esatta di `GET /agents/overview`: un CEO con proposte da
// decidere e sotto-compiti affidati a CMO e CTO, un CFO con messaggi in attesa da oltre un giorno, un CMO fermo per il
// tetto con un compito bloccato e il battito che salta, un CTO senza modello e un R&D tranquillo. Nessun dato vero.
import type { AgentOverviewAgentResponse, AgentOverviewResponse, AgentTaskAgentKey } from '@iconweave/contracts';

const zeroStatuses = { proposed: 0, open: 0, in_progress: 0, blocked: 0, done: 0, rejected: 0, cancelled: 0 };
const zeroChildren = { ceo: 0, cfo: 0, cmo: 0, cto: 0, rnd: 0 };

const model = (key: string, label: string, fallback: string | null) => ({
  version: 1,
  effort: 'medium' as const,
  primary: { entryId: '00000000-0000-4000-8000-0000000000a1', key, label, route: 'anthropic_bedrock' as const, modelId: 'eu.anthropic.demo', active: true },
  fallback: fallback
    ? { entryId: '00000000-0000-4000-8000-0000000000a2', key: `${key}-riserva`, label: fallback, route: 'lmstudio' as const, modelId: 'demo-locale', active: true }
    : null,
});

function agent(agentKey: AgentTaskAgentKey, overrides: Partial<AgentOverviewAgentResponse>): AgentOverviewAgentResponse {
  return {
    agentKey,
    role: agentKey === 'ceo' ? 'coordinator' : 'department',
    registered: true,
    active: true,
    model: model(`demo-${agentKey}`, 'Modello europeo (demo)', 'Modello locale (demo)'),
    tasks: { byStatus: { ...zeroStatuses }, notFinal: 0 },
    subtasks: { openAsChild: 0, parentsWithOpenChildren: 0, openChildrenByAgent: { ...zeroChildren } },
    messages: { waiting: 0, waitingOverThreshold: 0, oldestWaitingAt: null },
    proposalsToDecide: 0,
    closuresToDecide: 0,
    questionsToAnswer: 0,
    budget: { limitEur: null, spentEur: '0.0000', reservedEur: '0.0000', committedEur: '0.0000', remainingEur: null, percent: null, crossedThresholds: [], blocked: false },
    delegations: [],
    lastReport: null,
    lastTaskUpdate: null,
    heartbeatSkips: { total: 0, byCode: [], oldestSince: null },
    signals: [],
    ...overrides,
  };
}

export const DEMO_TEAM: AgentOverviewResponse = {
  timeZone: 'Europe/Rome',
  now: '2026-12-14T10:00:00.000Z',
  month: '2026-12',
  emergencyStop: false,
  generalMonthlyLimitEur: '100.00',
  heartbeatEnabled: true,
  thresholds: { messageWaitingHours: 24, budgetNearPercent: 80 },
  agents: [
    agent('ceo', {
      tasks: { byStatus: { ...zeroStatuses, proposed: 2, open: 1, in_progress: 1, done: 3 }, notFinal: 4 },
      subtasks: { openAsChild: 0, parentsWithOpenChildren: 1, openChildrenByAgent: { ...zeroChildren, cmo: 2, cto: 1 } },
      proposalsToDecide: 2,
      budget: { limitEur: '20.00', spentEur: '6.4000', reservedEur: '0.4000', committedEur: '6.8000', remainingEur: '13.2000', percent: 34, crossedThresholds: [], blocked: false },
      delegations: [{ id: 'demo-delega', activity: 'task.open', role: 'delegate', invalid: null, expiresAt: '2026-12-31T22:59:59.000Z', heartbeatAllowed: true }],
      lastReport: {
        id: '00000000-0000-4000-8000-0000000000b1',
        taskKey: 'ceo.task_planning',
        status: 'completed',
        outcomeCode: null,
        origin: 'manual',
        requestedAt: '2026-12-14T07:00:00.000Z',
        finishedAt: '2026-12-14T07:01:10.000Z',
      },
      signals: ['PROPOSALS_TO_DECIDE'],
    }),
    agent('cfo', {
      tasks: { byStatus: { ...zeroStatuses, open: 1, in_progress: 1 }, notFinal: 2 },
      messages: { waiting: 2, waitingOverThreshold: 1, oldestWaitingAt: '2026-12-12T15:30:00.000Z' },
      budget: { limitEur: '15.00', spentEur: '12.6000', reservedEur: '0.0000', committedEur: '12.6000', remainingEur: '2.4000', percent: 84, crossedThresholds: [80], blocked: false },
      delegations: [{ id: 'demo-delega', activity: 'task.open', role: 'target', invalid: null, expiresAt: '2026-12-31T22:59:59.000Z', heartbeatAllowed: true }],
      lastTaskUpdate: {
        id: '00000000-0000-4000-8000-0000000000b2',
        taskKey: 'cfo.task_update',
        status: 'completed',
        outcomeCode: null,
        origin: 'heartbeat',
        requestedAt: '2026-12-13T09:00:00.000Z',
        finishedAt: '2026-12-13T09:00:40.000Z',
        agentTaskId: '00000000-0000-4000-8000-0000000000c1',
      },
      closuresToDecide: 1,
      questionsToAnswer: 1,
      signals: ['BUDGET_NEAR', 'MESSAGES_WAITING_24H', 'CLOSURES_TO_DECIDE', 'QUESTIONS_TO_ANSWER'],
    }),
    agent('cmo', {
      tasks: { byStatus: { ...zeroStatuses, open: 1, blocked: 1, in_progress: 1 }, notFinal: 3 },
      subtasks: { openAsChild: 2, parentsWithOpenChildren: 0, openChildrenByAgent: { ...zeroChildren } },
      budget: { limitEur: '10.00', spentEur: '10.0000', reservedEur: '0.0000', committedEur: '10.0000', remainingEur: '0.0000', percent: 100, crossedThresholds: [80, 100], blocked: true },
      heartbeatSkips: { total: 2, byCode: [{ code: 'AGENT_BUDGET_REACHED', count: 2 }], oldestSince: '2026-12-13T18:00:00.000Z' },
      delegations: [{ id: 'demo-delega', activity: 'task.open', role: 'target', invalid: null, expiresAt: '2026-12-31T22:59:59.000Z', heartbeatAllowed: true }],
      lastReport: {
        id: '00000000-0000-4000-8000-0000000000b3',
        taskKey: 'cmo.mail_triage',
        status: 'denied',
        outcomeCode: 'BUDGET_AGENT_MONTH_EXCEEDED',
        origin: 'manual',
        requestedAt: '2026-12-13T17:40:00.000Z',
        finishedAt: '2026-12-13T17:40:01.000Z',
      },
      signals: ['BUDGET_STOPPED', 'TASKS_BLOCKED', 'HEARTBEAT_SKIPPING'],
    }),
    agent('cto', {
      model: null,
      tasks: { byStatus: { ...zeroStatuses, open: 1 }, notFinal: 1 },
      subtasks: { openAsChild: 1, parentsWithOpenChildren: 0, openChildrenByAgent: { ...zeroChildren } },
      heartbeatSkips: { total: 1, byCode: [{ code: 'MODEL_NOT_ASSIGNED', count: 1 }], oldestSince: '2026-12-14T08:00:00.000Z' },
      signals: ['NO_MODEL', 'HEARTBEAT_SKIPPING'],
    }),
    agent('rnd', {
      tasks: { byStatus: { ...zeroStatuses, done: 1 }, notFinal: 0 },
      lastReport: {
        id: '00000000-0000-4000-8000-0000000000b4',
        taskKey: 'rnd.weekly_review',
        status: 'completed',
        outcomeCode: null,
        origin: 'scheduled',
        requestedAt: '2026-12-14T08:00:00.000Z',
        finishedAt: '2026-12-14T08:01:30.000Z',
      },
    }),
  ],
  links: [
    { from: 'ceo', to: 'cfo', openSubtasks: 0, coveredByDelegation: true },
    { from: 'ceo', to: 'cmo', openSubtasks: 2, coveredByDelegation: true },
    { from: 'ceo', to: 'cto', openSubtasks: 1, coveredByDelegation: false },
    { from: 'ceo', to: 'rnd', openSubtasks: 0, coveredByDelegation: false },
  ],
};
