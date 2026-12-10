// Dati del briefing e della sera nelle due versioni (puntata 68), condivisi dalle prove dei consensi in coda e del
// riscontro dell'audit.

const run = { active: false, lastRun: null };
const aging = {
  open: '0.00',
  openInstallments: 0,
  overdue: '0.00',
  overdueInstallments: 0,
  overdueBuckets: (['days_1_30', 'days_31_60', 'days_61_90', 'days_over_90'] as const).map((code) => ({ code, amount: '0.00', installments: 0 })),
  dueNext7Days: { amount: '0.00', installments: 0 },
  dueNext30Days: { amount: '0.00', installments: 0 },
  undatedInstallments: 0,
  otherCurrencyInstallments: 0,
  paymentsNotRecorded: false,
};
const emptyWindow = { total: 0, byKind: [] };

export const briefingBase = {
  generatedAt: '2026-12-02T06:30:00.000Z',
  today: '2026-12-02',
  currency: 'EUR',
  emergencyStop: { active: false, since: null },
  deadlines: { overdue: emptyWindow, dueToday: emptyWindow, next7Days: emptyWindow },
  receivables: aging,
  payables: aging,
  cashOutlook: {
    windows: [],
    alreadyOverdue: { receivables: '0.00', payables: '0.00', taxPayments: '0.00', taxPaymentCount: 0 },
    taxPaymentsToComplete: 0,
    commissionsPayable: '0.00',
  },
  signals: { active: [], notEvaluated: [] },
  sales: {
    leads: { new: 0, qualifying: 0, qualified: 0, discarded: 0, converted: 0, createdLast7Days: 0 },
    opportunities: { open: 0, openValue: '0.00', openWithoutValue: 0, openOtherCurrency: 0, closingWithin30Days: { count: 0, value: '0.00' }, expectedCloseOverdue: 0 },
  },
  mail: { candidatesPending: 0 },
  taxPayments: { draftsToConfirm: 0, draftsToComplete: 0 },
  commissions: { toPayNow: '0.00', payableRows: 0, agentsToPay: 0, toRecover: '0.00', openReviews: 0 },
  actions: { uncertain: 0, uncertainOver24h: 0 },
  outboundEmails: { uncertain: 0, approvedNotSent: 0 },
  connections: { fattureInCloud: run, mailLeads: run, mailF24: run, calendar: run },
};
export const briefingV2 = {
  schemaVersion: 2,
  ...briefingBase,
  approvals: { pending: 5, oldestPendingHours: 3, queued: 7, oldestQueuedHours: 41, lastQueuedExpectedDay: '2026-12-04', approvedExpiringWithin24h: 0 },
};
export const briefingV1 = { schemaVersion: 1, ...briefingBase, approvals: { pending: 12, oldestPendingHours: 41, approvedExpiringWithin24h: 0 } };

const noRuns = { total: 0, byStatus: [], outcomes: [], warnings: [] };
const eveningBase = {
  generatedAt: '2026-12-02T18:00:00.000Z',
  day: { date: '2026-12-02', timeZone: 'Europe/Rome', start: '2026-12-01T23:00:00.000Z', end: '2026-12-02T23:00:00.000Z', generatedAtLocalTime: '19:00' },
  tomorrow: '2026-12-03',
  currency: 'EUR',
  emergencyStop: { active: false, since: null },
  deadlines: { closedToday: emptyWindow, overdueOpen: emptyWindow, dueTomorrow: emptyWindow },
  outboundEmails: { createdToday: { total: 0, byOrigin: [] }, sentToday: 0, failedToday: 0, uncertain: 0 },
  ledger: { createdToday: { total: 0, byStatus: [] }, uncertain: 0, uncertainOver24h: 0, uncertainThresholdHours: 24 },
  connections: { fattureInCloud: noRuns, mailLeads: noRuns, mailF24: noRuns, calendar: noRuns },
  sales: { leadsCreatedToday: { total: 0, bySource: [] }, mailCandidatesToday: 0, opportunitiesWonToday: 0, opportunitiesLostToday: 0, proposalsSentToday: 0 },
  agentReports: [],
  modelSpend: { budgetSet: false, spent: '0.0000', reserved: '0.0000', dailyLimit: null, remaining: null },
};
const today = { requestedToday: 9, approvedToday: 3, rejectedToday: 1, revokedToday: 0, expiredToday: 0, consumedToday: 2 };
export const eveningV2 = {
  schemaVersion: 2,
  ...eveningBase,
  approvals: { ...today, pending: 2, queued: 6, oldestQueuedHours: 11, lastQueuedExpectedDay: '2026-12-04' },
};
export const eveningV1 = { schemaVersion: 1, ...eveningBase, approvals: { ...today, pending: 8 } };
