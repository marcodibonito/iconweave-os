// Consuntivi dimostrativi (anteprima dello stile, solo in sviluppo): una trattativa vinta con i costi degli agenti, una
// persa chiusa prima che il sistema registrasse la data, e gli indicatori di un anno con dati insufficienti. Forma delle
// risposte dell'API (`GET /opportunities/{id}/outcome`, `GET /opportunities/outcomes/summary`); nessun numero calcolato qui.
import {
  type OpportunityOutcomeResponse,
  type OpportunityOutcomeSummaryResponse,
  outcomeBasis,
  type OutcomeBasisCode,
} from '@iconweave/contracts';

const BASIS: OutcomeBasisCode[] = [
  'AGENT_COSTS_FROM_REPORT_CALLS',
  'RUNNING_REPORTS_NOT_LINKED',
  'LEAD_QUALIFICATION_SHARED',
  'MAIL_TRIAGE_EXCLUDED',
  'BENCHMARK_EXCLUDED',
  'INTERVENTIONS_COUNTED',
  'PROPOSAL_NOT_REVENUE',
  'ACTUALS_NOT_TRACKED',
];

/** Trattativa vinta: lead qualificato, stima, parere, valutazione, due versioni, una inviata con il consenso. */
export const DEMO_OUTCOME_WON: OpportunityOutcomeResponse = {
  opportunityId: '00000000-0000-4000-8000-0000000000a1',
  title: 'Negozio online (demo)',
  stage: 'won',
  currency: 'EUR',
  computedAt: '2026-11-21T09:00:00.000Z',
  path: {
    leadArrivedAt: '2026-10-01T08:00:00.000Z',
    opportunityCreatedAt: '2026-10-02T09:30:00.000Z',
    firstQualification: { reportId: '00000000-0000-4000-8000-0000000000b1', at: '2026-10-01T20:00:00.000Z' },
    firstDraft: { reportId: '00000000-0000-4000-8000-0000000000b2', at: '2026-10-03T10:00:00.000Z' },
    firstEstimate: { reportId: '00000000-0000-4000-8000-0000000000b3', at: '2026-10-03T11:00:00.000Z' },
    firstReview: { reportId: '00000000-0000-4000-8000-0000000000b4', at: '2026-10-04T09:00:00.000Z' },
    firstAssessment: { reportId: '00000000-0000-4000-8000-0000000000b5', at: '2026-10-04T10:00:00.000Z' },
    versions: [
      { proposalId: '00000000-0000-4000-8000-0000000000c1', version: 1, status: 'draft', createdAt: '2026-10-03T12:00:00.000Z', sentAt: null },
      {
        proposalId: '00000000-0000-4000-8000-0000000000c2',
        version: 2,
        status: 'accepted',
        createdAt: '2026-10-04T12:00:00.000Z',
        sentAt: '2026-10-05T08:00:00.000Z',
      },
    ],
    firstSent: { proposalId: '00000000-0000-4000-8000-0000000000c2', version: 2, at: '2026-10-05T08:00:00.000Z' },
    closed: { stage: 'won', at: '2026-10-20T15:00:00.000Z' },
  },
  durations: {
    qualification: { value: { hours: '12.0', days: '0.5' }, reason: null },
    toFirstSend: { value: { hours: '96.0', days: '4.0' }, reason: null, from: 'lead' },
    sendToClose: { value: { hours: '367.0', days: '15.3' }, reason: null },
  },
  agentCosts: {
    tasks: [
      { taskKey: 'cmo.lead_qualification', reports: 1, calls: 1, chargedEur: '0.0450', reservedEur: '0.0000', interruptedCalls: 0, interruptedEur: '0.0000' },
      { taskKey: 'cmo.offer_draft', reports: 1, calls: 1, chargedEur: '0.0820', reservedEur: '0.0000', interruptedCalls: 0, interruptedEur: '0.0000' },
      { taskKey: 'cto.offer_estimate', reports: 2, calls: 3, chargedEur: '0.1300', reservedEur: '0.3000', interruptedCalls: 1, interruptedEur: '0.0900' },
      { taskKey: 'cfo.offer_review', reports: 1, calls: 1, chargedEur: '0.0610', reservedEur: '0.0000', interruptedCalls: 0, interruptedEur: '0.0000' },
      { taskKey: 'ceo.offer_assessment', reports: 1, calls: 1, chargedEur: '0.0700', reservedEur: '0.0000', interruptedCalls: 0, interruptedEur: '0.0000' },
    ],
    total: { reports: 6, calls: 7, chargedEur: '0.3880', reservedEur: '0.3000', interruptedCalls: 1, interruptedEur: '0.0900' },
  },
  interventions: { versionsCreated: 2, approvalsApproved: 1, approvalsRejected: 0, approvalsRevoked: 0, manualReports: 6, total: 9 },
  expectedMargin: {
    version: { proposalId: '00000000-0000-4000-8000-0000000000c2', version: 2 },
    reasons: [],
    value: {
      total: '7500.00',
      currency: 'EUR',
      basis: 'work_items',
      marginMin: '1250.00',
      marginMax: '3350.00',
      marginMinPercent: { value: '16.7', reason: null },
      marginMaxPercent: { value: '44.7', reason: null },
      belowThreshold: true,
    },
  },
  actualMargin: { value: null, reason: 'ACTUALS_NOT_TRACKED' },
  basis: outcomeBasis(BASIS),
};

/** Trattativa persa prima della migrazione 0038: senza lead, senza invio, senza data di chiusura. */
export const DEMO_OUTCOME_LOST_UNDATED: OpportunityOutcomeResponse = {
  opportunityId: '00000000-0000-4000-8000-0000000000a2',
  title: 'Gestionale magazzino (demo)',
  stage: 'lost',
  currency: 'EUR',
  computedAt: '2026-11-21T09:00:00.000Z',
  path: {
    leadArrivedAt: null,
    opportunityCreatedAt: '2026-09-10T09:00:00.000Z',
    firstQualification: null,
    firstDraft: null,
    firstEstimate: null,
    firstReview: null,
    firstAssessment: null,
    versions: [],
    firstSent: null,
    closed: { stage: 'lost', at: null },
  },
  durations: {
    qualification: { value: null, reason: 'NO_LEAD' },
    toFirstSend: { value: null, reason: 'NOT_SENT', from: 'opportunity' },
    sendToClose: { value: null, reason: 'NOT_SENT' },
  },
  agentCosts: { tasks: [], total: { reports: 0, calls: 0, chargedEur: '0.0000', reservedEur: '0.0000', interruptedCalls: 0, interruptedEur: '0.0000' } },
  interventions: { versionsCreated: 0, approvalsApproved: 0, approvalsRejected: 0, approvalsRevoked: 0, manualReports: 0, total: 0 },
  expectedMargin: { version: null, reasons: ['NOT_SENT'], value: null },
  actualMargin: { value: null, reason: 'ACTUALS_NOT_TRACKED' },
  basis: outcomeBasis([...BASIS, 'CLOSED_AT_BEFORE_TRACKING']),
};

/** Indicatori di un anno con due sole chiuse: nessuna media, il numero dei casi. */
export const DEMO_OUTCOME_SUMMARY: OpportunityOutcomeSummaryResponse = {
  year: 2026,
  currentYear: 2026,
  computedAt: '2026-11-21T09:00:00.000Z',
  minSample: 3,
  closed: 2,
  won: 1,
  lost: 1,
  closedWithoutDate: { total: 1, won: 0, lost: 1 },
  indicators: {
    conversion: { value: null, reason: 'INSUFFICIENT_DATA', sample: 2 },
    costPerWon: { value: null, reason: 'INSUFFICIENT_DATA', sample: 2, chargedEur: '0.3880', reservedEur: '0.3000', reservedPerWon: null },
    qualificationTime: { value: null, reason: 'INSUFFICIENT_DATA', sample: 1, days: null },
    interventions: { value: null, reason: 'INSUFFICIENT_DATA', sample: 2 },
    wonMarginMin: { value: null, reason: 'INSUFFICIENT_DATA', sample: 1 },
    wonMarginMax: { value: null, reason: 'INSUFFICIENT_DATA', sample: 1 },
  },
  items: [
    {
      opportunityId: DEMO_OUTCOME_WON.opportunityId,
      title: DEMO_OUTCOME_WON.title,
      stage: 'won',
      closedAt: '2026-10-20T15:00:00.000Z',
      chargedEur: '0.3880',
      reservedEur: '0.3000',
      interventions: 9,
      expectedMargin: DEMO_OUTCOME_WON.expectedMargin,
    },
    {
      opportunityId: '00000000-0000-4000-8000-0000000000a3',
      title: 'Sito vetrina (demo)',
      stage: 'lost',
      closedAt: '2026-11-02T10:00:00.000Z',
      chargedEur: '0.0000',
      reservedEur: '0.0000',
      interventions: 1,
      expectedMargin: { version: { proposalId: '00000000-0000-4000-8000-0000000000c3', version: 1 }, reasons: ['COST_NOT_SET'], value: null },
    },
  ],
  total: 2,
  limit: 50,
  offset: 0,
  basis: outcomeBasis([...BASIS, 'CLOSED_AT_BEFORE_TRACKING']),
};
