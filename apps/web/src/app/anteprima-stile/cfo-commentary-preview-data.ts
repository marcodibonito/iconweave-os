// Commento del CFO ai numeri del cruscotto per /anteprima-stile: un cruscotto dimostrativo (nomi inventati, mai dati veri),
// i dati che ne ricava la stessa regola del worker (`cfoCommentaryFactsFromDashboard`), tre commenti (controlli superati;
// un numero inventato e la cassa detta «saldo in banca»; un commento superato perché i numeri sono cambiati) e le verifiche
// preventive. I controlli sono quelli veri del codice (`checkCfoCommentary`), calcolati qui. Nessuna chiamata a un modello.
import {
  type AgentReportPreflightResponse,
  type AgentReportResponse,
  type AgentReportVerdictResponse,
  type TaskProposalResponse,
  type CfoCommentaryOutput,
  CFO_COMMENTARY_DATA_GROUPS,
  cfoCommentaryFactsFromDashboard,
  checkCfoCommentary,
  type FinanceBasis,
  type FinanceDashboardResponse,
  type FinanceTrendTotals,
} from '@iconweave/contracts';
import { DEMO_REPORT_DONE, DEMO_REPORT_PREFLIGHT, DEMO_REPORT_PREFLIGHT_BUDGET } from './reports-preview-data';

// nomi, risposta, controlli deterministici e regola dei numeri chiave.

const basis = (codes: FinanceBasis['codes'] = ['EUR_ONLY']): FinanceBasis => ({ codes, text: 'Base del calcolo (demo)', counted: 3, missingDocuments: 0, excluded: [] });
const totals = (revenue: string, costs: string, margin: string): FinanceTrendTotals => ({ revenue, costs, margin, issuedDocuments: 2, receivedDocuments: 1 });
const link = { list: 'invoices' as const, query: { clientId: '00000000-0000-4000-8000-00000000f001' } };
const months = Array.from({ length: 12 }, (_, index) => ({ month: index + 1, ...totals(index === 0 ? '1000.00' : '0.00', index === 0 ? '400.00' : '0.00', index === 0 ? '600.00' : '0.00') }));
const period = { from: '2026-01-01', to: '2026-12-31' };
const average = { value: null, reason: 'INSUFFICIENT_DATA' as const, period: { from: '2025-11-22', to: '2026-11-21' }, installments: 2, amount: '800.00', minimumInstallments: 5 };

function demoDashboard(): FinanceDashboardResponse {
  return {
    generatedAt: '2026-11-21T09:00:00.000Z',
    today: '2026-11-21',
    year: 2026,
    currentYear: 2026,
    currency: 'EUR',
    trend: {
      current: { year: 2026, months, total: totals('12000.00', '4800.00', '7200.00') },
      previous: { year: 2025, months: months.map((month) => ({ ...month })), total: totals('10000.00', '5000.00', '5000.00') },
      comparable: {
        throughMonth: 11,
        partial: true,
        future: false,
        period: { from: '2026-01-01', to: '2026-11-30' },
        previousPeriod: { from: '2025-01-01', to: '2025-11-30' },
        current: totals('12000.00', '4800.00', '7200.00'),
        previous: totals('10000.00', '5000.00', '5000.00'),
        change: { revenue: { value: '20.0', reason: null }, costs: { value: '-4.0', reason: null }, margin: { value: '44.0', reason: null } },
      },
      links: { revenue: link, costs: link },
      basis: basis(['NET_AMOUNT', 'BY_ISSUE_DATE', 'CREDIT_NOTES_SUBTRACTED']),
    },
    receivables: {
      open: '3000.00',
      installments: 4,
      overdue: '1800.00',
      overdueInstallments: 2,
      notOverdue: '1200.00',
      undated: { amount: '0.00', installments: 0 },
      overdueShare: { value: '60.0', reason: null },
      buckets: [
        { code: 'days_1_30', fromDays: 1, toDays: 30, amount: '1800.00', installments: 2 },
        { code: 'days_31_60', fromDays: 31, toDays: 60, amount: '0.00', installments: 0 },
        { code: 'days_61_90', fromDays: 61, toDays: 90, amount: '0.00', installments: 0 },
        { code: 'days_over_90', fromDays: 91, toDays: null, amount: '0.00', installments: 0 },
      ],
      dataQuality: [{ code: 'PAYMENTS_NOT_RECORDED', message: 'Pagamenti non registrati' }],
      basis: basis(['VALID_INSTALLMENTS']),
      collectionDays: { current: average, previous: average, changeDays: null },
      topOverdueClients: [
        { clientId: '00000000-0000-4000-8000-00000000f001', name: 'Cliente dimostrativo S.r.l.', overdue: '1800.00', installments: 2, oldestDueDate: '2026-11-01', link },
      ],
      links: { open: link, overdue: link },
    },
    payables: {
      open: '900.00',
      installments: 1,
      overdue: '0.00',
      overdueInstallments: 0,
      notOverdue: '900.00',
      undated: { amount: '0.00', installments: 0 },
      overdueShare: { value: '0.0', reason: null },
      buckets: [],
      dataQuality: [],
      basis: basis(),
      dueSoon: { days: 30, period: { from: '2026-11-21', to: '2026-12-21' }, amount: '900.00', installments: 1 },
      paymentDays: { current: average, previous: average, changeDays: null },
      topSuppliers: [
        { supplierId: '00000000-0000-4000-8000-00000000f002', name: 'Fornitore dimostrativo', open: '900.00', overdue: '0.00', installments: 1, oldestDueDate: '2026-12-10', link },
      ],
      links: { open: link, overdue: link },
    },
    cashOutlook: {
      windows: [30, 60, 90].map((days) => ({
        days,
        period: { from: '2026-11-21', to: '2026-12-21' },
        inflows: '1200.00',
        inflowInstallments: 1,
        outflows: { supplierInstallments: '900.00', taxPayments: '0.00', commissions: '0.00', total: '900.00' },
        outflowInstallments: 1,
        taxPaymentCount: 0,
        balance: '300.00',
      })),
      alreadyOverdue: { receivables: '1800.00', receivableInstallments: 2, payables: '0.00', payableInstallments: 0, taxPayments: '0.00', taxPaymentCount: 0 },
      taxPaymentsToComplete: { count: 0, link },
      commissionsPayable: { amount: '0.00', rows: 0, link },
      disclaimer: 'Non è un saldo di banca',
      dataQuality: [],
      links: { deadlines: link, taxPayments: link },
      basis: basis(['NOT_BANK_BALANCE']),
    },
    commissions: {
      toPay: { amount: '120.00', rows: 1, agents: 1, link },
      pending: { amount: '0.00', rows: 0, agents: 0, link },
      toRecover: { amount: '0.00', agents: 0 },
      agents: [
        {
          supplierId: '00000000-0000-4000-8000-00000000f003',
          name: 'Agente dimostrativo',
          accrued: '120.00',
          reversed: '0.00',
          paid: '0.00',
          payable: '120.00',
          pending: '0.00',
          residual: '120.00',
          toPay: '120.00',
          toRecover: '0.00',
          rows: 1,
          payableRows: 1,
          pendingRows: 0,
          anomalies: 0,
          link,
        },
      ],
      otherAgents: { count: 0, toPay: '0.00', pending: '0.00', toRecover: '0.00' },
      openReviews: { count: 0, link },
      anomalies: 0,
      links: { commissions: link, payments: link },
      basis: basis(['COMMISSIONS_SAME_AS_SUMMARY']),
    },
    vatEstimate: {
      year: 2026,
      quarters: [1, 2, 3, 4].map((quarter) => ({
        quarter,
        period,
        status: quarter < 4 ? ('closed' as const) : ('partial' as const),
        issuedVat: '220.00',
        receivedVat: '88.00',
        balance: '132.00',
        issuedDocuments: 1,
        receivedDocuments: 1,
      })),
      total: { issuedVat: '880.00', receivedVat: '352.00', balance: '528.00' },
      disclaimer: 'Stima',
      basis: basis(['NOT_VAT_SETTLEMENT']),
    },
    concentration: {
      year: 2026,
      period,
      clients: {
        total: '12000.00',
        counterparties: 2,
        top: [
          {
            id: '00000000-0000-4000-8000-00000000f001',
            name: 'Cliente dimostrativo S.r.l.',
            amount: '9000.00',
            share: { value: '75.0', reason: null },
            cumulativeShare: { value: '75.0', reason: null },
            documents: 3,
            link,
          },
        ],
      },
      suppliers: { total: '4800.00', counterparties: 1, top: [] },
      basis: basis(),
    },
    recurring: {
      sold: { active: 1, monthly: '100.00', annual: '1200.00', byPeriod: [{ period: 'monthly', count: 1, periodAmount: '100.00', annual: '1200.00' }], suspended: 0, link },
      purchased: { active: 0, monthly: '0.00', annual: '0.00', byPeriod: [], suspended: 0, link },
      difference: { monthly: '100.00', annual: '1200.00' },
      renewals: [{ days: 30, period: { from: '2026-11-21', to: '2026-12-21' }, sold: { count: 1, amount: '100.00' }, purchased: { count: 0, amount: '0.00' } }],
      basis: basis(['ACTIVE_SUBSCRIPTIONS', 'ANNUALIZED']),
    },
    pipeline: {
      open: { count: 2, value: '15000.00', withoutValue: 0, link },
      closed: {
        period: { from: '2025-11-22', to: '2026-11-21' },
        won: { count: 1, value: '5000.00' },
        lost: { count: 1, value: '2000.00' },
        winRate: { value: '50.0', reason: null },
        links: { won: link, lost: link },
      },
      leadsToQualify: { count: 1, new: 1, qualifying: 0, link },
      basis: basis(['ESTIMATED_VALUE']),
    },
    signals: [
      {
        code: 'CLIENT_CONCENTRATION',
        severity: 'warning',
        trigger: 'TOP_CLIENT_SHARE',
        measured: { unit: 'percent', value: '75.0' },
        threshold: { unit: 'percent', value: '50.0' },
        period,
        note: 'FEW_CLIENTS',
        message: 'Cliente dimostrativo S.r.l. vale il 75,0% dei ricavi',
        links: [link],
      },
    ],
    notEvaluated: [{ code: 'SLOW_COLLECTION', reason: 'INSUFFICIENT_DATA', message: 'Dati insufficienti' }],
    evaluated: ['CLIENT_CONCENTRATION', 'OVERDUE_RECEIVABLES_HIGH'],
    thresholds: {
      minimumPaidInstallments: 5,
      cashWindowsDays: [30, 60, 90],
      payablesDueSoonDays: 30,
      renewalWindowsDays: [30, 60],
      trailingMonths: 12,
      signals: {
        OVERDUE_RECEIVABLES_HIGH: { attentionPercent: 20, warningPercent: 40 },
        CLIENT_CONCENTRATION: { attentionPercent: 40, warningPercent: 60, fewClients: 3 },
        COSTS_OUTPACING_REVENUE: { attentionPoints: 10 },
        SLOW_COLLECTION: { attentionDays: 60, worseningDays: 15 },
        NEGATIVE_CASH_OUTLOOK: { windowDays: 30 },
        REVENUE_DECLINE: { declinePercent: 20, months: 3 },
        PURCHASED_RENEWALS_SOON: { windowDays: 30, minimumCount: 3 },
        OVERDUE_PAYABLES: { minimumCount: 1 },
        PAYMENTS_NOT_RECORDED: { months: 12 },
      },
    },
  };
}

export const DEMO_COMMENTARY_DASHBOARD: FinanceDashboardResponse = demoDashboard();
export const DEMO_COMMENTARY_FACTS = cfoCommentaryFactsFromDashboard(DEMO_COMMENTARY_DASHBOARD);

/** Il cruscotto di oggi, due giorni dopo: scaduto incassato in parte e segnale rientrato (per l'avviso del commento superato). */
export const DEMO_COMMENTARY_DASHBOARD_LATER: FinanceDashboardResponse = (() => {
  const dashboard = demoDashboard();
  dashboard.generatedAt = '2026-11-23T09:00:00.000Z';
  dashboard.today = '2026-11-23';
  dashboard.receivables.overdue = '600.00';
  dashboard.signals = [];
  return dashboard;
})();

export const DEMO_COMMENTARY_OUTPUT: CfoCommentaryOutput = {
  summary: 'I ricavi da fatture del 2026 sono 12000,00 euro, in crescita del 20,0%; lo scaduto dei crediti pesa il 60,0%.',
  status: 'attention',
  observations: [
    { block: 'receivables', severity: 'attenzione', text: 'Crediti scaduti per 1.800,00 euro su 2 rate.' },
    { block: 'cash', severity: 'info', text: 'La cassa attesa a 30 giorni ha un saldo di 300,00 euro: non è un saldo di banca.' },
  ],
  signals: [{ code: 'CLIENT_CONCENTRATION', text: 'Il primo cliente vale il 75,0% dei ricavi, oltre la soglia del 50,0%.' }],
  questions: ['Le 2 rate scadute sono state davvero pagate e non registrate?'],
  suggestions: ['Controlla in Fatture in Cloud i pagamenti delle rate scadute.'],
};

/** Un numero che i dati non contengono (13.500,00) e la cassa attesa detta «saldo in banca». */
export const DEMO_COMMENTARY_BAD_OUTPUT: CfoCommentaryOutput = {
  ...DEMO_COMMENTARY_OUTPUT,
  summary: 'I ricavi del 2026 arriveranno a 13.500,00 euro; il saldo in banca a 30 giorni è di 300,00 euro.',
  status: 'ok',
};

const commentaryBase = {
  taskKey: 'cfo.commentary',
  verdict: null,
  verdictHistory: [] as AgentReportVerdictResponse[],
  taskProposals: [] as TaskProposalResponse[],
  resumesReportId: null,
  resumedByReportId: null,
  agentKey: 'cfo',
  requestedBy: '00000000-0000-4000-8000-00000000e007',
  leaseUntil: null,
  origin: 'manual',
  scheduledFor: null,
  leadId: null,
  mailCandidateId: null,
  opportunityId: null,
  initiativeId: null,
  agentTaskId: null,
  commercialChainId: null,
  actionProposal: null,
  periodYear: 2026,
  status: 'completed',
  outcomeCode: null,
  reportStatus: 'attention',
  findings: { critical: 0, warning: 1, info: 1 },
  model: DEMO_REPORT_DONE.model,
  region: 'eu',
  forced: false,
  estimatedCost: '0.0350',
  currency: 'USD',
  modelCallIds: ['00000000-0000-4000-8000-00000000f011'] as string[],
  requestedAt: '2026-11-21T09:00:00.000Z',
  startedAt: '2026-11-21T09:00:01.000Z',
  finishedAt: '2026-11-21T09:00:30.000Z',
  input: DEMO_COMMENTARY_FACTS as unknown as Record<string, unknown>,
  inputHash: '7c1e3a5b9d2f4c6e8a0b2d4f6a8c0e2b4d6f8a0c2e4b6d8f0a2c4e6b8d0f2a4c',
} as const;

export const DEMO_COMMENTARY_DONE: AgentReportResponse = {
  ...commentaryBase,
  id: '00000000-0000-4000-8000-00000000f020',
  output: DEMO_COMMENTARY_OUTPUT,
  checks: checkCfoCommentary(DEMO_COMMENTARY_OUTPUT, DEMO_COMMENTARY_FACTS),
};

export const DEMO_COMMENTARY_BAD: AgentReportResponse = {
  ...commentaryBase,
  id: '00000000-0000-4000-8000-00000000f021',
  reportStatus: 'ok',
  output: DEMO_COMMENTARY_BAD_OUTPUT,
  checks: checkCfoCommentary(DEMO_COMMENTARY_BAD_OUTPUT, DEMO_COMMENTARY_FACTS),
};

/** Verifica preventiva per l'anno: dati riservati, voce in Europa, dati che partirebbero campo per campo. */
export const DEMO_COMMENTARY_PREFLIGHT: AgentReportPreflightResponse = {
  ...DEMO_REPORT_PREFLIGHT,
  taskKey: 'cfo.commentary',
  taskLabel: 'Commento ai numeri del cruscotto',
  agentKey: 'cfo',
  dataClass: 'confidential',
  allowedRegions: ['local', 'eu'],
  periodYear: 2026,
  facts: DEMO_COMMENTARY_FACTS as unknown as Record<string, unknown>,
  dataGroups: [...CFO_COMMENTARY_DATA_GROUPS],
};

/** La stessa verifica con il giorno al tetto: pulsante spento con il rimando alla spesa. */
export const DEMO_COMMENTARY_PREFLIGHT_BUDGET: AgentReportPreflightResponse = {
  ...DEMO_REPORT_PREFLIGHT_BUDGET,
  taskKey: 'cfo.commentary',
  taskLabel: 'Commento ai numeri del cruscotto',
  agentKey: 'cfo',
  dataClass: 'confidential',
  allowedRegions: ['local', 'eu'],
  periodYear: 2026,
  facts: DEMO_COMMENTARY_FACTS as unknown as Record<string, unknown>,
  dataGroups: [...CFO_COMMENTARY_DATA_GROUPS],
};
