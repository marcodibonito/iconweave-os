import { describe, expect, it } from 'vitest';
import {
  AGENT_REPORT_TASKS,
  BRIEFING_DATA_GROUPS,
  briefingFactsSchema,
  briefingFactsV1Schema,
  briefingStoredFactsSchema,
  checkEveningReport,
  EVENING_REPORT_DATA_GROUPS,
  eveningReportFactsSchema,
  eveningReportFactsV1Schema,
  eveningReportStoredFactsSchema,
  type EveningReportOutput,
  MODEL_ROUTE_VALUES,
  SYSTEM_REPORT_DATA_GROUPS,
  systemReportFactsSchema,
  systemReportFactsV1Schema,
  systemReportStoredFactsSchema,
  taskPlanningCompanySchema,
} from '../src/index.js';

// Puntata 68: nei dati dei rapporti (briefing, sera, CTO) «da decidere» sono solo le richieste presentate; quelle in
// coda per il tetto giornaliero si contano a parte. Schemi alla versione 2; i rapporti salvati con la versione 1 si
// rileggono con gli schemi «stored».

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

const briefingBase = {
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
const briefingV2 = {
  schemaVersion: 2,
  ...briefingBase,
  approvals: { pending: 5, oldestPendingHours: 3, queued: 7, oldestQueuedHours: 41, lastQueuedExpectedDay: '2026-12-04', approvedExpiringWithin24h: 0 },
};
const briefingV1 = { schemaVersion: 1, ...briefingBase, approvals: { pending: 12, oldestPendingHours: 41, approvedExpiringWithin24h: 0 } };

const runConnection = { configured: 'yes', active: false, lastRun: null, failedLast7Days: 0 };
const systemBase = {
  generatedAt: '2026-12-02T07:00:00.000Z',
  today: '2026-12-02',
  emergencyStop: { active: false, since: null },
  connections: {
    fattureInCloud: runConnection,
    mailLeads: runConnection,
    mailF24: runConnection,
    calendar: runConnection,
    mailSend: { configured: 'no', lastAction: null, failedLast7Days: 0, uncertain: 0 },
    telegram: {
      configured: 'no',
      linkConfigured: null,
      activeSince: null,
      reconfigureRequired: false,
      reconfigureCode: null,
      lastSentAt: null,
      lastMessage: null,
      failedLast7Days: 0,
    },
    models: MODEL_ROUTE_VALUES.map((route) => ({
      route,
      declared: false,
      configured: false,
      endpoints: [],
      reauthorizationRequired: false,
      declaredAt: null,
      lastCall: null,
      callsLast7Days: 0,
      failedLast7Days: 0,
    })),
  },
  ledger: { pending: 0, executing: 0, uncertain: 0, reconciling: 0, uncertainOver24h: 0, failedLast7Days: [] },
  notifications: { waiting: 0, blocked: [], uncertain: 0, failedLast7Days: 0, reconfigureRequired: false },
  modelCalls: { last7Days: [] },
  modelOverrides: { active: 0, expired: 0 },
  deadlines: { open: 0, overdue: 0, dueToday: 0, dueNext7Days: 0 },
  runWarningsLast7Days: { fattureInCloud: [], mail: [], calendar: [] },
};
const systemV2 = {
  schemaVersion: 2,
  ...systemBase,
  approvals: {
    pending: 5,
    oldestPendingSince: '2026-12-02T04:00:00.000Z',
    queued: 7,
    oldestQueuedHours: 41,
    lastQueuedExpectedDay: '2026-12-04',
    approvedUsable: 0,
    approvedExpiringWithin24h: 0,
  },
};
const systemV1 = {
  schemaVersion: 1,
  ...systemBase,
  approvals: { pending: 12, oldestPendingSince: '2026-11-30T13:00:00.000Z', approvedUsable: 0, approvedExpiringWithin24h: 0 },
};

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
const eveningV2 = {
  schemaVersion: 2,
  ...eveningBase,
  approvals: { ...today, pending: 2, queued: 6, oldestQueuedHours: 11, lastQueuedExpectedDay: '2026-12-04' },
};
const eveningV1 = { schemaVersion: 1, ...eveningBase, approvals: { ...today, pending: 8 } };

const SETS = [
  { name: 'briefing', current: briefingFactsSchema, v1: briefingFactsV1Schema, stored: briefingStoredFactsSchema, v2Facts: briefingV2, v1Facts: briefingV1 },
  { name: 'rapporto tecnico', current: systemReportFactsSchema, v1: systemReportFactsV1Schema, stored: systemReportStoredFactsSchema, v2Facts: systemV2, v1Facts: systemV1 },
  { name: 'rapporto della sera', current: eveningReportFactsSchema, v1: eveningReportFactsV1Schema, stored: eveningReportStoredFactsSchema, v2Facts: eveningV2, v1Facts: eveningV1 },
] as const;

describe('dati dei rapporti: versione 2 con la coda, versione 1 ancora leggibile', () => {
  for (const set of SETS) {
    it(`${set.name}: le richieste nuove sono solo versione 2, la versione 1 si rilegge`, () => {
      expect(set.current.safeParse(set.v2Facts).success).toBe(true);
      expect(set.current.safeParse(set.v1Facts).success).toBe(false);
      expect(set.v1.safeParse(set.v1Facts).success).toBe(true);
      expect(set.v1.safeParse(set.v2Facts).success).toBe(false);
      expect(set.stored.parse(set.v1Facts)).toEqual(set.v1Facts);
      expect(set.stored.parse(set.v2Facts)).toEqual(set.v2Facts);
      expect(set.stored.safeParse({ ...set.v2Facts, schemaVersion: 3 }).success).toBe(false);
    });

    it(`${set.name}: forma chiusa anche nei consensi; i campi della coda sono obbligatori nella versione 2`, () => {
      const approvals = set.v2Facts.approvals as Record<string, unknown>;
      const change = (patch: Record<string, unknown>) => ({ ...set.v2Facts, approvals: { ...approvals, ...patch } });
      expect(set.current.safeParse(change({ agentKey: 'cmo' })).success).toBe(false);
      expect(set.current.safeParse(change({ approvalIds: ['00000000-0000-4000-8000-000000000001'] })).success).toBe(false);
      for (const field of ['queued', 'oldestQueuedHours', 'lastQueuedExpectedDay']) {
        const { [field]: _omitted, ...rest } = approvals;
        expect(set.current.safeParse({ ...set.v2Facts, approvals: rest }).success, field).toBe(false);
      }
      // Coda vuota: ore e giorno nulli.
      expect(set.current.safeParse(change({ queued: 0, oldestQueuedHours: null, lastQueuedExpectedDay: null })).success).toBe(true);
      // Giorno solo come data AAAA-MM-GG; conteggi e ore interi non negativi.
      expect(set.current.safeParse(change({ lastQueuedExpectedDay: '04/12/2026' })).success).toBe(false);
      expect(set.current.safeParse(change({ lastQueuedExpectedDay: '2026-12-04T00:00:00.000Z' })).success).toBe(false);
      expect(set.current.safeParse(change({ queued: -1 })).success).toBe(false);
      expect(set.current.safeParse(change({ oldestQueuedHours: 1.5 })).success).toBe(false);
    });
  }

  it('i gruppi di dati restano le chiavi dello schema, nello stesso ordine', () => {
    expect(BRIEFING_DATA_GROUPS).toEqual(Object.keys(briefingFactsV1Schema.shape));
    expect(SYSTEM_REPORT_DATA_GROUPS).toEqual(Object.keys(systemReportFactsV1Schema.shape));
    expect(EVENING_REPORT_DATA_GROUPS).toEqual(Object.keys(eveningReportFactsV1Schema.shape));
  });

  it('il registro dei compiti controlla i dati nuovi con la versione 2', () => {
    expect(AGENT_REPORT_TASKS['ceo.briefing'].factsSchema).toBe(briefingFactsSchema);
    expect(AGENT_REPORT_TASKS['cto.system_report'].factsSchema).toBe(systemReportFactsSchema);
    expect(AGENT_REPORT_TASKS['ceo.evening_report'].factsSchema).toBe(eveningReportFactsSchema);
  });

  it('le proposte di compito del CEO tengono i consensi nella forma di sempre (tre campi)', () => {
    const company = {
      emergencyStop: briefingBase.emergencyStop,
      deadlines: briefingBase.deadlines,
      signals: briefingBase.signals,
      sales: briefingBase.sales,
      mail: briefingBase.mail,
      taxPayments: briefingBase.taxPayments,
      approvals: { pending: 5, oldestPendingHours: 3, approvedExpiringWithin24h: 0 },
      actions: briefingBase.actions,
    };
    expect(taskPlanningCompanySchema.safeParse(company).success).toBe(true);
    expect(taskPlanningCompanySchema.safeParse({ ...company, approvals: briefingV2.approvals }).success).toBe(false);
    expect(Object.keys(taskPlanningCompanySchema.shape)).toEqual(['emergencyStop', 'deadlines', 'signals', 'sales', 'mail', 'taxPayments', 'approvals', 'actions']);
  });
});

describe('rapporto della sera: i numeri della coda sono dati veri per INVENTED_NUMBER', () => {
  const facts = eveningReportFactsSchema.parse(eveningV2);
  const output = (text: string): EveningReportOutput => ({
    summary: 'Sintesi senza numeri.',
    status: 'ok',
    happened: [],
    stillOpen: [{ severity: 'info', area: 'approvals', text }],
    tomorrow: [],
    suggestions: [],
  });
  const numbersPassed = (text: string) => checkEveningReport(output(text), facts).results.find((result) => result.check === 'numbers');

  it('in coda, ore della più vecchia e giorno previsto si possono citare', () => {
    expect(numbersPassed('Restano 2 richieste da decidere; altre 6 sono in coda per il tetto giornaliero.')?.passed).toBe(true);
    expect(numbersPassed('La più vecchia in coda aspetta da 11 ore.')?.passed).toBe(true);
    expect(numbersPassed('L’ultima in coda è prevista per il 2026-12-04.')?.passed).toBe(true);
    expect(numbersPassed('L’ultima in coda è prevista per il 04/12/2026.')?.passed).toBe(true);
  });

  it('un numero che i dati non danno resta inventato', () => {
    const result = numbersPassed('Restano 8 richieste da decidere.');
    expect(result?.passed).toBe(false);
    expect(result?.details).toEqual(['8']);
    // Senza la coda nei dati, i suoi numeri non sono ammessi.
    const withoutQueue = eveningReportFactsSchema.parse({ ...eveningV2, approvals: { ...eveningV2.approvals, queued: 0, oldestQueuedHours: null, lastQueuedExpectedDay: null } });
    expect(checkEveningReport(output('Altre 6 sono in coda.'), withoutQueue).passed).toBe(false);
  });
});
