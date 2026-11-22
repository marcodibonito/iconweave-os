// Dati dimostrativi delle iniziative (anteprima dello stile, solo in sviluppo): tetti proposti con la ricerca al tetto,
// un elenco con un'iniziativa scaduta e una oltre il costo massimo, una in valutazione con i requisiti mancanti e una
// conclusa con il consuntivo e la storia. Nessuna chiamata all'API.
import type { InitiativeCapsResponse, InitiativeDetailResponse, InitiativeResponse } from '@iconweave/contracts';

export const DEMO_INITIATIVE_CAPS: InitiativeCapsResponse = {
  dailyInitiativeCap: 3,
  dailyIsProposed: true,
  autonomousToday: 0,
  concurrentResearchCap: 2,
  researchIsProposed: true,
  researchActive: 2,
  today: '2026-11-22',
};

const base: InitiativeResponse = {
  id: '00000000-0000-4000-8000-000000000101',
  origin: 'owner',
  kind: 'research',
  title: 'Assistente per le offerte',
  objective: 'Ridurre del 30% il tempo di preparazione di un’offerta',
  responsibleAgentKey: 'rnd',
  evidence: [],
  risks: [],
  alternatives: [],
  maxCostEur: '1500.00',
  deadline: '2026-12-31',
  environment: null,
  completionCriterion: null,
  stopRule: null,
  leadId: null,
  opportunityId: null,
  status: 'IN_PROGRESS',
  outcome: null,
  actualCostEur: null,
  decision: null,
  report: null,
  reviewedBy: null,
  completedAt: null,
  version: 5,
  createdBy: '00000000-0000-4000-8000-000000000001',
  createdAt: '2026-11-02T09:00:00.000Z',
  updatedAt: '2026-11-10T09:00:00.000Z',
  overBudget: false,
  overdue: false,
};

export const DEMO_INITIATIVES: InitiativeResponse[] = [
  base,
  {
    ...base,
    id: '00000000-0000-4000-8000-000000000102',
    kind: 'strategic',
    title: 'Servizio di manutenzione annuale per i siti di commercio elettronico, con un nome molto lungo da mandare a capo',
    responsibleAgentKey: 'ceo',
    status: 'EVALUATING',
    maxCostEur: null,
    deadline: '2026-11-15',
    overdue: true,
    version: 3,
  },
  { ...base, id: '00000000-0000-4000-8000-000000000103', title: 'Prova di un modello locale', status: 'COMPLETED', actualCostEur: '1800.00', overBudget: true },
];

const transition = (version: number, fromStatus: InitiativeResponse['status'] | null, toStatus: InitiativeResponse['status'], reason: string | null = null) => ({
  id: `00000000-0000-4000-8000-00000000020${version}`,
  version,
  fromStatus,
  toStatus,
  reason,
  actorUserId: '00000000-0000-4000-8000-000000000001',
  actorAgentKey: null,
  createdAt: `2026-11-0${version}T09:00:00.000Z`,
});

const caps = DEMO_INITIATIVE_CAPS;

export const DEMO_INITIATIVE_EVALUATING: InitiativeDetailResponse = {
  ...(DEMO_INITIATIVES[1] as InitiativeResponse),
  alternatives: ['Non fare nulla'],
  transitions: [transition(1, null, 'DRAFT'), transition(2, 'DRAFT', 'PROPOSED'), transition(3, 'PROPOSED', 'EVALUATING')],
  allowedTransitions: [],
  blockers: [
    { code: 'ALTERNATIVES_TOO_FEW', field: 'alternatives' },
    { code: 'MAX_COST_MISSING', field: 'maxCostEur' },
    { code: 'DEADLINE_PASSED', field: 'deadline' },
    { code: 'STOP_RULE_MISSING', field: 'stopRule' },
    { code: 'COMPLETION_CRITERION_MISSING', field: 'completionCriterion' },
    { code: 'EVIDENCE_MISSING', field: 'evidence' },
  ],
  editable: true,
  lead: null,
  opportunity: null,
  caps,
};

export const DEMO_INITIATIVE_COMPLETED: InitiativeDetailResponse = {
  ...(DEMO_INITIATIVES[2] as InitiativeResponse),
  evidence: [
    { source: 'Colloqui con tre clienti <b>non è markup</b>', certainty: 'fact', note: 'Tutti preparano le offerte a mano' },
    { source: 'Tempi misurati su dieci offerte', certainty: 'inference', note: null },
    { source: 'Un modello locale basta', certainty: 'hypothesis', note: null },
  ],
  alternatives: ['Non fare nulla', 'Comprare un prodotto', 'Affidarlo a un consulente'],
  risks: ['Il modello locale è lento sul Mac del worker'],
  completionCriterion: 'Due offerte preparate con lo strumento',
  stopRule: 'Fermarsi se dopo un mese nessuno lo usa',
  outcome: 'goal_met',
  decision: 'continue_with_new_decision',
  report: 'Due offerte fatte in metà tempo; costo oltre il massimo per l’hardware.',
  reviewedBy: '00000000-0000-4000-8000-000000000001',
  completedAt: '2026-11-09T09:00:00.000Z',
  version: 7,
  transitions: [
    transition(1, null, 'DRAFT'),
    transition(2, 'DRAFT', 'PROPOSED'),
    transition(3, 'PROPOSED', 'EVALUATING'),
    transition(4, 'EVALUATING', 'AUTHORIZED'),
    transition(5, 'AUTHORIZED', 'IN_PROGRESS'),
    transition(6, 'IN_PROGRESS', 'UNDER_REVIEW'),
    transition(7, 'UNDER_REVIEW', 'COMPLETED', 'Criterio raggiunto'),
  ],
  allowedTransitions: [],
  blockers: [],
  editable: false,
  lead: null,
  opportunity: null,
  caps,
};
