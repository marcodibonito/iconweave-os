// Dati dimostrativi della catena commerciale (anteprima dello stile, solo in sviluppo): anteprima con ostacoli e avvisi,
// anteprima che può partire, catena in corso, pronta per il consenso, ferma per il tetto, ferma per il margine non
// calcolabile, annullata. Numeri e identificativi inventati.
import type {
  CommercialChainEventView,
  CommercialChainPreviewResponse,
  CommercialChainPreviewStep,
  CommercialChainResponse,
  CommercialChainStepView,
} from '@iconweave/contracts';

const OPPORTUNITY_ID = '00000000-0000-4000-8000-00000000c001';
const PROPOSAL_ID = '00000000-0000-4000-8000-00000000c0a1';
const report = (n: number): string => `00000000-0000-4000-8000-00000000c1${String(n).padStart(2, '0')}`;

const step = (value: CommercialChainPreviewStep['step'], agentKey: string | null, maxCostEur: string | null, extra: Partial<CommercialChainPreviewStep> = {}): CommercialChainPreviewStep => ({
  step: value,
  agentKey,
  allowed: agentKey === null ? null : true,
  denyCode: null,
  candidates:
    agentKey === null
      ? []
      : [
          {
            role: 'primary',
            entryId: '00000000-0000-4000-8000-00000000c201',
            route: 'anthropic_bedrock',
            modelId: 'eu.anthropic.claude-sonnet',
            region: 'eu',
            forced: false,
            maxCostEur,
          },
        ],
  maxCostEur: agentKey === null ? '0.0000' : maxCostEur,
  ...extra,
});

const READY_STEPS: CommercialChainPreviewStep[] = [
  step('cmo.lead_qualification', 'cmo', '0.0420'),
  step('cmo.offer_draft', 'cmo', '0.0610'),
  step('proposal_version', null, '0.0000'),
  step('cto.offer_estimate', 'cto', '0.0580'),
  step('cfo.offer_review', 'cfo', '0.0550'),
  step('ceo.offer_assessment', 'ceo', '0.0590'),
];

export const DEMO_CHAIN_PREVIEW_READY: CommercialChainPreviewResponse = {
  opportunityId: OPPORTUNITY_ID,
  currency: 'EUR',
  steps: READY_STEPS,
  qualificationSkipped: null,
  maxCostEur: '0.2750',
  budget: { configured: true, monthRemainingEur: '312.4000', dayRemainingEur: '18.2000' },
  emergencyStopActive: false,
  runningChainId: null,
  blockers: [],
  warnings: ['CATALOG_ITEMS_INCOMPLETE'],
  canStart: true,
  sendsNothing: true,
};

export const DEMO_CHAIN_PREVIEW_BLOCKED: CommercialChainPreviewResponse = {
  ...DEMO_CHAIN_PREVIEW_READY,
  steps: [
    step('cmo.offer_draft', 'cmo', '0.0610'),
    step('proposal_version', null, '0.0000'),
    step('cto.offer_estimate', 'cto', '0.0580'),
    step('cfo.offer_review', 'cfo', '0.0550'),
    step('ceo.offer_assessment', 'ceo', null, { allowed: false, denyCode: 'MODEL_NOT_ASSIGNED', candidates: [] }),
  ],
  qualificationSkipped: 'ALREADY_QUALIFIED',
  maxCostEur: null,
  budget: { configured: true, monthRemainingEur: '0.1500', dayRemainingEur: '0.1000' },
  blockers: ['STEP_MODEL_DENIED', 'INTERNAL_COST_NOT_SET'],
  warnings: ['CATALOG_ITEMS_INCOMPLETE', 'TOTAL_OVER_DAY_REMAINING'],
  canStart: false,
};

const view = (value: CommercialChainStepView['step'], state: CommercialChainStepView['state'], n: number | null, extra: Partial<CommercialChainStepView> = {}): CommercialChainStepView => ({
  step: value,
  state,
  reportId: n === null ? null : report(n),
  outcomeCode: null,
  checksPassed: state === 'completed' && value !== 'proposal_version' ? true : null,
  maxCostEur: value === 'proposal_version' || n === null ? null : '0.0600',
  chargedEur: state === 'completed' && value !== 'proposal_version' ? '0.0184' : '0.0000',
  reservedEur: state === 'running' ? '0.0600' : '0.0000',
  queuedAt: n === null ? null : '2026-12-11T09:00:00.000Z',
  finishedAt: state === 'completed' ? '2026-12-11T09:02:00.000Z' : null,
  ...extra,
});

const BASE: Omit<CommercialChainResponse, 'status' | 'steps' | 'currentStep' | 'events'> = {
  id: '00000000-0000-4000-8000-00000000c301',
  opportunityId: OPPORTUNITY_ID,
  plannedSteps: ['cmo.lead_qualification', 'cmo.offer_draft', 'proposal_version', 'cto.offer_estimate', 'cfo.offer_review', 'ceo.offer_assessment'],
  capEur: '1.00',
  maxCostEur: '0.2750',
  committedEur: '0.0368',
  chargedEur: '0.0368',
  reservedEur: '0.0000',
  remainingEur: '0.9632',
  startedAt: '2026-12-11T09:00:00.000Z',
  startedBy: '00000000-0000-4000-8000-00000000c401',
  finishedAt: null,
  stopCode: null,
  stopDetail: null,
  cancelReason: null,
  cancelledBy: null,
  proposalId: null,
  proposalVersion: null,
};

const event = (kind: CommercialChainEventView['kind'], at: string, extra: Partial<CommercialChainEventView> = {}): CommercialChainEventView => ({
  kind,
  step: null,
  reportId: null,
  proposalId: null,
  code: null,
  maxCostEur: null,
  committedEur: null,
  at,
  ...extra,
});

export const DEMO_CHAIN_RUNNING: CommercialChainResponse = {
  ...BASE,
  status: 'running',
  currentStep: 'cto.offer_estimate',
  committedEur: '0.0968',
  reservedEur: '0.0600',
  remainingEur: '0.9032',
  proposalId: PROPOSAL_ID,
  proposalVersion: 2,
  steps: [
    view('cmo.lead_qualification', 'completed', 1),
    view('cmo.offer_draft', 'completed', 2),
    view('proposal_version', 'completed', null),
    view('cto.offer_estimate', 'running', 3),
    view('cfo.offer_review', 'pending', null),
    view('ceo.offer_assessment', 'pending', null),
  ],
  events: [
    event('started', '2026-12-11T09:00:00.000Z', { maxCostEur: '0.2750' }),
    event('step_queued', '2026-12-11T09:00:00.000Z', { step: 'cmo.lead_qualification', reportId: report(1), maxCostEur: '0.0420' }),
    event('step_queued', '2026-12-11T09:02:00.000Z', { step: 'cmo.offer_draft', reportId: report(2), maxCostEur: '0.0610' }),
    event('proposal_created', '2026-12-11T09:04:00.000Z', { step: 'proposal_version', proposalId: PROPOSAL_ID }),
    event('step_queued', '2026-12-11T09:04:00.000Z', { step: 'cto.offer_estimate', reportId: report(3), maxCostEur: '0.0580' }),
  ],
};

export const DEMO_CHAIN_READY: CommercialChainResponse = {
  ...BASE,
  status: 'ready_for_consent',
  currentStep: 'ceo.offer_assessment',
  committedEur: '0.0920',
  chargedEur: '0.0920',
  remainingEur: '0.9080',
  finishedAt: '2026-12-11T09:12:00.000Z',
  proposalId: PROPOSAL_ID,
  proposalVersion: 2,
  steps: [
    view('cmo.lead_qualification', 'completed', 1),
    view('cmo.offer_draft', 'completed', 2),
    view('proposal_version', 'completed', null),
    view('cto.offer_estimate', 'completed', 3),
    view('cfo.offer_review', 'completed', 4),
    view('ceo.offer_assessment', 'completed', 5),
  ],
  events: [event('started', '2026-12-11T09:00:00.000Z'), event('ready_for_consent', '2026-12-11T09:12:00.000Z', { proposalId: PROPOSAL_ID })],
};

export const DEMO_CHAIN_STOPPED_CAP: CommercialChainResponse = {
  ...BASE,
  status: 'stopped',
  currentStep: 'cfo.offer_review',
  capEur: '0.10',
  committedEur: '0.0920',
  chargedEur: '0.0920',
  remainingEur: '0.0080',
  finishedAt: '2026-12-11T09:08:00.000Z',
  stopCode: 'CHAIN_BUDGET_REACHED',
  proposalId: PROPOSAL_ID,
  proposalVersion: 2,
  steps: [
    view('cmo.offer_draft', 'completed', 2),
    view('proposal_version', 'completed', null),
    view('cto.offer_estimate', 'completed', 3),
    view('cfo.offer_review', 'denied', 4, { outcomeCode: 'CHAIN_BUDGET_REACHED' }),
    view('ceo.offer_assessment', 'not_reached', null),
  ],
  plannedSteps: ['cmo.offer_draft', 'proposal_version', 'cto.offer_estimate', 'cfo.offer_review', 'ceo.offer_assessment'],
  events: [event('started', '2026-12-11T09:00:00.000Z'), event('stopped', '2026-12-11T09:08:00.000Z', { step: 'cfo.offer_review', code: 'CHAIN_BUDGET_REACHED' })],
};

export const DEMO_CHAIN_STOPPED_MARGIN: CommercialChainResponse = {
  ...BASE,
  status: 'stopped',
  currentStep: 'proposal_version',
  committedEur: '0.0368',
  finishedAt: '2026-12-11T09:05:00.000Z',
  stopCode: 'MARGIN_NOT_AVAILABLE',
  stopDetail: 'COST_NOT_SET',
  proposalId: PROPOSAL_ID,
  proposalVersion: 2,
  steps: [
    view('cmo.lead_qualification', 'completed', 1),
    view('cmo.offer_draft', 'completed', 2),
    view('proposal_version', 'completed', null),
    view('cto.offer_estimate', 'not_reached', null),
    view('cfo.offer_review', 'not_reached', null),
    view('ceo.offer_assessment', 'not_reached', null),
  ],
  events: [event('started', '2026-12-11T09:00:00.000Z'), event('stopped', '2026-12-11T09:05:00.000Z', { step: 'proposal_version', code: 'MARGIN_NOT_AVAILABLE' })],
};

export const DEMO_CHAIN_CANCELLED: CommercialChainResponse = {
  ...BASE,
  status: 'cancelled',
  currentStep: 'cmo.offer_draft',
  committedEur: '0.0184',
  chargedEur: '0.0184',
  remainingEur: '0.9816',
  finishedAt: '2026-12-11T09:03:00.000Z',
  cancelReason: 'Il cliente ha chiesto di aspettare gennaio: <b>non</b> è un markup.',
  cancelledBy: '00000000-0000-4000-8000-00000000c401',
  steps: [
    view('cmo.lead_qualification', 'completed', 1),
    view('cmo.offer_draft', 'denied', 2, { outcomeCode: 'CHAIN_CANCELLED' }),
    view('proposal_version', 'not_reached', null),
    view('cto.offer_estimate', 'not_reached', null),
    view('cfo.offer_review', 'not_reached', null),
    view('ceo.offer_assessment', 'not_reached', null),
  ],
  events: [event('started', '2026-12-11T09:00:00.000Z'), event('cancelled', '2026-12-11T09:03:00.000Z')],
};

export const DEMO_OPPORTUNITY_ID = OPPORTUNITY_ID;
