// Dati dimostrativi del tetto per agente (anteprima dello stile, solo in sviluppo; puntata 86): un agente sotto il
// tetto, uno all'80%, uno fermo (tetto raggiunto), uno con tetto zero e uno senza tetto proprio. Importi inventati.
import type { AgentBudgetRowResponse, AgentBudgetsResponse, AgentBudgetVersionResponse } from '@iconweave/contracts';

const USER = '00000000-0000-4000-8000-000000000001';

const version = (agentKey: AgentBudgetRowResponse['agentKey'], n: number, monthlyLimitEur: string | null, reason: string): AgentBudgetVersionResponse => ({
  id: `00000000-0000-4000-8000-0000000086${String(n).padStart(2, '0')}`,
  agentKey,
  version: n,
  monthlyLimitEur,
  reason,
  createdBy: USER,
  createdAt: '2026-12-01T08:00:00.000Z',
});

export const DEMO_AGENT_BUDGETS: AgentBudgetsResponse = {
  timeZone: 'Europe/Rome',
  now: '2026-12-12T10:00:00.000Z',
  month: '2026-12',
  generalMonthlyLimitEur: '120.00',
  agents: [
    {
      agentKey: 'ceo',
      current: version('ceo', 1, '40.00', 'Briefing e rapporti della sera'),
      version: 1,
      limitEur: '40.00',
      spentEur: '12.3400',
      reservedEur: '0.6000',
      committedEur: '12.9400',
      remainingEur: '27.0600',
      percent: 32,
      crossedThresholds: [],
      blocked: false,
      aboveGeneral: false,
    },
    {
      agentKey: 'cfo',
      current: version('cfo', 2, '20.00', 'Pareri sulle offerte del mese'),
      version: 2,
      limitEur: '20.00',
      spentEur: '16.1000',
      reservedEur: '0.4000',
      committedEur: '16.5000',
      remainingEur: '3.5000',
      percent: 82,
      crossedThresholds: [80],
      blocked: false,
      aboveGeneral: false,
    },
    {
      agentKey: 'cmo',
      current: version('cmo', 1, '15.00', 'Smistamento della posta'),
      version: 1,
      limitEur: '15.00',
      spentEur: '15.2000',
      reservedEur: '0.0000',
      committedEur: '15.2000',
      remainingEur: '-0.2000',
      percent: 101,
      crossedThresholds: [80, 100],
      blocked: true,
      aboveGeneral: false,
    },
    {
      agentKey: 'cto',
      current: version('cto', 3, '0.00', 'Fermo finché non scelgo il modello'),
      version: 3,
      limitEur: '0.00',
      spentEur: '0.0000',
      reservedEur: '0.0000',
      committedEur: '0.0000',
      remainingEur: '0.0000',
      percent: null,
      crossedThresholds: [],
      blocked: true,
      aboveGeneral: false,
    },
    {
      agentKey: 'rnd',
      current: null,
      version: 0,
      limitEur: null,
      spentEur: '2.5000',
      reservedEur: '0.0000',
      committedEur: '2.5000',
      remainingEur: null,
      percent: null,
      crossedThresholds: [],
      blocked: false,
      aboveGeneral: false,
    },
  ],
};

export const DEMO_AGENT_BUDGET_VERSIONS: AgentBudgetVersionResponse[] = [
  version('cfo', 2, '20.00', 'Pareri sulle offerte del mese'),
  version('cfo', 1, null, 'Prima solo il tetto generale'),
];
