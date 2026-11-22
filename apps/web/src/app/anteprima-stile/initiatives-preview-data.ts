// Dati dimostrativi delle iniziative (anteprima dello stile, solo in sviluppo): tetti proposti con la ricerca al tetto,
// un elenco con un'iniziativa scaduta e una oltre il costo massimo, una in valutazione con i requisiti mancanti e una
// conclusa con il consuntivo e la storia; il diario di un'iniziativa in corso oltre il costo massimo (nota, risultato, spesa
// stornata) e di una conclusa con il costo dichiarato diverso dal diario. Nessuna chiamata all'API.
import type {
  InitiativeCapsResponse,
  InitiativeDetailResponse,
  InitiativeJournalEntryResponse,
  InitiativeResponse,
  InitiativeSpendingResponse,
} from '@iconweave/contracts';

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
  spending: {
    spentEur: '0.00',
    expensesEur: '0.00',
    reversalsEur: '0.00',
    maxCostEur: '1500.00',
    remainingEur: '1500.00',
    overMaxCost: false,
    expenseCount: 0,
    reversedCount: 0,
  },
};

/** Diario oltre il costo massimo: 1.650 € di spese, 120 € stornati, su 1.500 €. */
export const DEMO_SPENDING_OVER: InitiativeSpendingResponse = {
  spentEur: '1530.00',
  expensesEur: '1650.00',
  reversalsEur: '120.00',
  maxCostEur: '1500.00',
  remainingEur: '-30.00',
  overMaxCost: true,
  expenseCount: 2,
  reversedCount: 1,
};

export const DEMO_INITIATIVES: InitiativeResponse[] = [
  { ...base, stopRule: 'Fermarsi se il costo supera 1.500 € <script>alert(1)</script> o https://esempio.it/stop', spending: DEMO_SPENDING_OVER },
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
    spending: { ...base.spending, maxCostEur: null, remainingEur: null },
  },
  { ...base, id: '00000000-0000-4000-8000-000000000103', title: 'Prova di un modello locale', status: 'COMPLETED', actualCostEur: '1800.00', overBudget: true, spending: { ...base.spending, spentEur: '1650.00', expensesEur: '1650.00', remainingEur: '-150.00', overMaxCost: true, expenseCount: 3 } },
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
  journalOpen: false,
  costDifference: null,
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
  journalOpen: false,
  costDifference: { differenceEur: '150.00', matches: false },
};

const entry = (id: number, fields: Partial<InitiativeJournalEntryResponse>): InitiativeJournalEntryResponse => ({
  id: `00000000-0000-4000-8000-00000000030${id}`,
  initiativeId: base.id,
  kind: 'note',
  text: '',
  source: null,
  certainty: null,
  amountEur: null,
  spentOn: null,
  reversesId: null,
  reverses: null,
  reversedBy: null,
  createdBy: '00000000-0000-4000-8000-000000000001',
  createdAt: `2026-11-1${id}T10:00:00.000Z`,
  ...fields,
});

const EXPENSE_WRONG = entry(2, { kind: 'expense', text: 'Licenza annuale (importo sbagliato)', amountEur: '120.00', spentOn: '2026-11-12' });
const REVERSAL = entry(5, {
  kind: 'expense_reversal',
  text: 'Doppione della fattura del fornitore <b>non è markup</b>',
  amountEur: '120.00',
  spentOn: '2026-11-15',
  reversesId: EXPENSE_WRONG.id,
  reverses: { id: EXPENSE_WRONG.id, text: EXPENSE_WRONG.text, amountEur: '120.00', spentOn: '2026-11-12' },
});

/** Voci del diario, dalla più recente: storno, spesa, risultato, spesa stornata, nota. */
export const DEMO_JOURNAL: InitiativeJournalEntryResponse[] = [
  REVERSAL,
  entry(4, { kind: 'expense', text: 'Mac mini per il modello locale', amountEur: '1530.00', spentOn: '2026-11-14' }),
  entry(3, {
    kind: 'finding',
    text: 'Il modello locale prepara una bozza in 40 secondi\nsu dieci offerte di prova',
    source: 'Prova del 13/11 https://esempio.it/misure <script>x</script>',
    certainty: 'inference',
  }),
  { ...EXPENSE_WRONG, reversedBy: { id: REVERSAL.id, text: REVERSAL.text, spentOn: '2026-11-15', createdAt: REVERSAL.createdAt } },
  entry(1, { text: 'Avviato il lavoro: prima riunione con il CTO' }),
];
