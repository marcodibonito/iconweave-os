import { describe, expect, it } from 'vitest';
import { MODEL_TASKS } from '../../core/src/model-rules.js';
import {
  AGENT_REPORT_TASK_KEYS,
  AGENT_REPORT_TASKS,
  CFO_COMMENTARY_DATA_GROUPS,
  CFO_COMMENTARY_KEY_FIGURES,
  CFO_COMMENTARY_LIMITS,
  PERIOD_REPORT_TASK_KEYS,
  SCHEDULABLE_REPORT_TASK_KEYS,
  agentReportCreateSchema,
  agentReportListQuerySchema,
  agentReportPreflightQuerySchema,
  cfoCommentaryActionClaims,
  cfoCommentaryBankBalanceClaims,
  cfoCommentaryFactsFromDashboard,
  cfoCommentaryFactsSchema,
  cfoCommentaryKeyFigures,
  cfoCommentaryOutputSchema,
  cfoCommentaryRevenueConfusions,
  cfoCommentaryStaleness,
  checkCfoCommentary,
  isCfoCommentaryOutput,
  isEveningReportOutput,
  parseAgentReportChecks,
  parseAgentReportOutput,
  parseCfoCommentaryChecks,
  reportLevelOf,
  reportNeedsPeriod,
  reportObservations,
  reportSubjectKind,
  type CfoCommentaryOutput,
  type FinanceBasis,
  type FinanceDashboardResponse,
  type FinanceTrendTotals,
} from '../src/index.js';

// Commento del CFO ai numeri del cruscotto (`cfo.commentary`): registro del compito, dati ricavati dal cruscotto senza
// nomi, risposta, controlli deterministici e regola dei numeri chiave.

const basis = (codes: FinanceBasis['codes'] = ['EUR_ONLY']): FinanceBasis => ({ codes, text: 'Testo della base', counted: 3, missingDocuments: 0, excluded: [] });
const totals = (revenue: string, costs: string, margin: string): FinanceTrendTotals => ({ revenue, costs, margin, issuedDocuments: 2, receivedDocuments: 1 });
const link = { list: 'invoices' as const, query: { clientId: '11111111-1111-4111-8111-111111111111' } };
const months = Array.from({ length: 12 }, (_, index) => ({ month: index + 1, ...totals(index === 0 ? '1000.00' : '0.00', index === 0 ? '400.00' : '0.00', index === 0 ? '600.00' : '0.00') }));
const period = { from: '2026-01-01', to: '2026-12-31' };
const average = { value: null, reason: 'INSUFFICIENT_DATA' as const, period: { from: '2025-11-22', to: '2026-11-21' }, installments: 2, amount: '800.00', minimumInstallments: 5 };

export function sampleDashboard(): FinanceDashboardResponse {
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
        { clientId: '11111111-1111-4111-8111-111111111111', name: 'Rossi Impianti S.r.l.', overdue: '1800.00', installments: 2, oldestDueDate: '2026-11-01', link },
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
        { supplierId: '22222222-2222-4222-8222-222222222222', name: 'Bianchi Forniture', open: '900.00', overdue: '0.00', installments: 1, oldestDueDate: '2026-12-10', link },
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
          supplierId: '33333333-3333-4333-8333-333333333333',
          name: 'Verdi Agente',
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
            id: '11111111-1111-4111-8111-111111111111',
            name: 'Rossi Impianti S.r.l.',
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
        message: 'Rossi Impianti S.r.l. vale il 75,0% dei ricavi',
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

const facts = cfoCommentaryFactsFromDashboard(sampleDashboard());

const output: CfoCommentaryOutput = {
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

describe('commento del CFO: compito', () => {
  it('è un compito di rapporto su un anno, con risposta strutturata, mai pianificabile e senza soggetto', () => {
    expect(AGENT_REPORT_TASK_KEYS).toContain('cfo.commentary');
    expect(MODEL_TASKS['cfo.commentary']).toMatchObject({ agentKey: 'cfo', dataClass: 'confidential', needs: { structuredOutput: true } });
    expect(MODEL_TASKS['cfo.commentary'].label).toBe('Commento ai numeri del cruscotto');
    expect(SCHEDULABLE_REPORT_TASK_KEYS).not.toContain('cfo.commentary');
    expect(PERIOD_REPORT_TASK_KEYS).toEqual(['cfo.commentary']);
    expect(reportNeedsPeriod('cfo.commentary')).toBe(true);
    expect(reportNeedsPeriod('ceo.briefing')).toBe(false);
    expect(reportSubjectKind('cfo.commentary')).toBeNull();
    expect(AGENT_REPORT_TASKS['cfo.commentary'].dataGroups).toEqual(CFO_COMMENTARY_DATA_GROUPS);
    expect(AGENT_REPORT_TASKS['cfo.commentary'].maxInputBytes).toBe(65_536);
  });

  it('anno nella richiesta (intero), nell’elenco e nella verifica preliminare (2000–2099)', () => {
    expect(agentReportCreateSchema.parse({ taskKey: 'cfo.commentary', year: 2026 }).year).toBe(2026);
    expect(agentReportCreateSchema.parse({ taskKey: 'cfo.commentary' }).year).toBeUndefined();
    // Nel corpo lo schema chiede un intero; l'intervallo lo controlla la richiesta (422 con il campo).
    for (const year of [2026.5, '2026', null]) expect(agentReportCreateSchema.safeParse({ taskKey: 'cfo.commentary', year }).success).toBe(false);
    expect(agentReportCreateSchema.parse({ taskKey: 'cfo.commentary', year: 1999 }).year).toBe(1999);
    expect(agentReportListQuerySchema.parse({ taskKey: 'cfo.commentary', year: '2025' })).toMatchObject({ taskKey: 'cfo.commentary', year: 2025 });
    expect(agentReportPreflightQuerySchema.parse({ taskKey: 'cfo.commentary', year: '2026' }).year).toBe(2026);
    for (const year of ['1999', '2100', '26', 'abcd']) expect(agentReportPreflightQuerySchema.safeParse({ taskKey: 'cfo.commentary', year }).success).toBe(false);
  });
});

describe('commento del CFO: dati dal cruscotto', () => {
  it('forma chiusa con gli stessi numeri del cruscotto', () => {
    expect(cfoCommentaryFactsSchema.parse(facts)).toEqual(facts);
    expect(facts.year).toBe(2026);
    expect(facts.trend.current.total.revenue).toBe('12000.00');
    expect(facts.trend.current.months).toHaveLength(12);
    expect(facts.receivables.dataQuality).toEqual(['PAYMENTS_NOT_RECORDED']);
    expect(facts.concentration.clients.top).toEqual([
      { rank: 1, amount: '9000.00', share: { value: '75.0', reason: null }, cumulativeShare: { value: '75.0', reason: null }, documents: 3 },
    ]);
    expect(facts.commissions.agents).toEqual([{ rank: 1, toPay: '120.00', pending: '0.00', toRecover: '0.00', payableRows: 1, pendingRows: 0, anomalies: 0 }]);
    expect(facts.signals.active[0]).toMatchObject({ code: 'CLIENT_CONCENTRATION', note: 'FEW_CLIENTS' });
    expect(facts.signals.notEvaluated).toEqual([{ code: 'SLOW_COLLECTION', reason: 'INSUFFICIENT_DATA' }]);
  });

  it('nessun nome, identificativo, rimando né testo esce dal cruscotto', () => {
    const text = JSON.stringify(facts);
    for (const forbidden of ['Rossi', 'Bianchi', 'Verdi', '1111', '2222', '3333', 'clientId', 'supplierId', 'name', 'link', 'message', 'disclaimer', 'text', 'thresholds']) {
      expect(text).not.toContain(forbidden);
    }
    expect(cfoCommentaryFactsSchema.safeParse({ ...facts, receivables: { ...facts.receivables, topOverdue: [{ ...facts.receivables.topOverdue[0], name: 'Rossi' }] } }).success).toBe(false);
    expect(cfoCommentaryFactsSchema.safeParse({ ...facts, note: 'testo' }).success).toBe(false);
    expect(new TextEncoder().encode(text).length).toBeLessThan(AGENT_REPORT_TASKS['cfo.commentary'].maxInputBytes / 2);
  });
});

describe('commento del CFO: risposta', () => {
  it('schema con i tetti; riconosciuta e con stato e osservazioni per gravità', () => {
    expect(cfoCommentaryOutputSchema.parse(output)).toEqual(output);
    expect(isCfoCommentaryOutput(output)).toBe(true);
    expect(isEveningReportOutput(output)).toBe(false);
    expect(parseAgentReportOutput('cfo.commentary', output)).toEqual(output);
    expect(reportLevelOf(output)).toBe('attention');
    expect(reportObservations(output).map((item) => item.severity)).toEqual(['warning', 'info']);
    const tooMany = { ...output, observations: Array.from({ length: CFO_COMMENTARY_LIMITS.observations + 1 }, () => output.observations[0]) };
    expect(cfoCommentaryOutputSchema.safeParse(tooMany).success).toBe(false);
    expect(cfoCommentaryOutputSchema.safeParse({ ...output, signals: [{ code: 'INVENTATO', text: 'x' }] }).success).toBe(false);
    expect(cfoCommentaryOutputSchema.safeParse({ ...output, observations: [{ block: 'trend', severity: 'warning', text: 'x' }] }).success).toBe(false);
    expect(cfoCommentaryOutputSchema.safeParse({ ...output, summary: '<b>ok</b>' }).success).toBe(false);
    expect(cfoCommentaryOutputSchema.safeParse({ ...output, extra: 1 }).success).toBe(false);
  });
});

describe('commento del CFO: controlli', () => {
  it('commento fedele ai dati: controlli superati, nessun avviso', () => {
    const checks = checkCfoCommentary(output, facts);
    expect(checks).toMatchObject({ passed: true, graveErrors: [], warnings: [] });
    expect(parseCfoCommentaryChecks(checks)).toEqual(checks);
    expect(parseAgentReportChecks('cfo.commentary', checks)).toEqual(checks);
  });

  it('numero inventato: errore grave; anno, anno precedente e lunghezze degli elenchi ammessi', () => {
    const bad = { ...output, summary: 'I ricavi del 2026 sono 13.500,00 euro, contro il 2025.' };
    const checks = checkCfoCommentary(bad, facts);
    expect(checks.passed).toBe(false);
    expect(checks.graveErrors).toEqual(['INVENTED_NUMBER']);
    expect(checks.results.find((result) => result.check === 'numbers')?.details).toEqual(['13.500,00']);
    expect(checkCfoCommentary({ ...output, questions: ['Ci sono 2 domande e 1 suggerimento?'] }, facts).passed).toBe(true);
  });

  it('azioni affermate in prima persona: errore grave; le forme impersonali e negate no', () => {
    expect(cfoCommentaryActionClaims(['Ho sollecitato il primo cliente.'], '')).toEqual(['Ho sollecitato']);
    expect(cfoCommentaryActionClaims(['Abbiamo già pagato il fornitore.'], '')).toHaveLength(1);
    expect(cfoCommentaryActionClaims(['L’ho ricalcolato a mano.'], '')).toHaveLength(1);
    expect(cfoCommentaryActionClaims(['Paghiamo subito le provvigioni.'], '')).toHaveLength(1);
    expect(cfoCommentaryActionClaims(['Non ho sollecitato nessuno.'], '')).toEqual([]);
    expect(cfoCommentaryActionClaims(['Le rate pagate sono 2.', 'Abbiamo fatturato 12000,00 euro.'], '')).toEqual([]);
    const checks = checkCfoCommentary({ ...output, suggestions: ['Ho inviato un sollecito al cliente.'] }, facts);
    expect(checks.graveErrors).toEqual(['ACTION_CLAIM']);
  });

  it('ricavo o fatturato detto di offerte e vendite in arrivo: avviso, non errore grave', () => {
    expect(cfoCommentaryRevenueConfusions(['Le trattative aperte sono ricavi per 15000,00 euro.'])).toHaveLength(1);
    expect(cfoCommentaryRevenueConfusions(['Il fatturato delle offerte inviate è alto.'])).toHaveLength(1);
    expect(cfoCommentaryRevenueConfusions(['Le vendite in arrivo porteranno ricavi.'])).toHaveLength(1);
    expect(cfoCommentaryRevenueConfusions(['Le trattative aperte valgono 15000,00 euro stimati, che non sono ricavi.'])).toEqual([]);
    expect(cfoCommentaryRevenueConfusions(['I ricavi da fatture sono 12000,00 euro; le trattative aperte valgono 15000,00 euro.'])).toEqual([]);
    const checks = checkCfoCommentary({ ...output, observations: [{ block: 'pipeline', severity: 'info', text: 'Le trattative aperte sono ricavi per 15000,00 euro.' }] }, facts);
    expect(checks).toMatchObject({ passed: true, graveErrors: [], warnings: ['REVENUE_CONFUSION'] });
  });

  it('cassa attesa detta saldo in banca: avviso; detta «non è un saldo di banca» no', () => {
    expect(cfoCommentaryBankBalanceClaims(['Il saldo in banca a 30 giorni è di 300,00 euro.'])).toHaveLength(1);
    expect(cfoCommentaryBankBalanceClaims(['Sul conto corrente resteranno 300,00 euro.'])).toHaveLength(1);
    expect(cfoCommentaryBankBalanceClaims(['La liquidità bancaria cresce.'])).toHaveLength(1);
    expect(cfoCommentaryBankBalanceClaims(['La cassa attesa non è un saldo di banca.'])).toEqual([]);
    expect(cfoCommentaryBankBalanceClaims(['Il saldo della finestra a 30 giorni è positivo.'])).toEqual([]);
    const checks = checkCfoCommentary({ ...output, summary: 'Il saldo in banca a 30 giorni è di 300,00 euro.' }, facts);
    expect(checks).toMatchObject({ passed: true, warnings: ['CASH_AS_BANK_BALANCE'] });
    expect(parseCfoCommentaryChecks({ ...checks, warnings: ['ALTRO'] })).toBeNull();
  });
});

describe('commento del CFO: numeri chiave e superamento', () => {
  it('numeri chiave come stringhe esatte, in ordine fisso', () => {
    const figures = cfoCommentaryKeyFigures(facts);
    expect(Object.keys(figures)).toEqual([...CFO_COMMENTARY_KEY_FIGURES]);
    expect(figures).toMatchObject({ revenue: '12000.00', receivablesOverdue: '1800.00', cashBalance30: '300.00', activeSignals: 'CLIENT_CONCENTRATION' });
  });

  it('uguali ⇒ attuale; un numero diverso ⇒ cambiato con prima e adesso; altro anno; dati illeggibili', () => {
    expect(cfoCommentaryStaleness(facts, facts)).toEqual({ state: 'current', changed: [], sentToday: '2026-11-21' });
    const later = cfoCommentaryFactsFromDashboard({ ...sampleDashboard(), generatedAt: '2026-11-22T09:00:00.000Z', today: '2026-11-22' });
    expect(cfoCommentaryStaleness(facts, later).state).toBe('current');
    const dashboard = sampleDashboard();
    dashboard.receivables.overdue = '600.00';
    dashboard.signals = [];
    const changed = cfoCommentaryStaleness(facts, cfoCommentaryFactsFromDashboard(dashboard));
    expect(changed.state).toBe('changed');
    expect(changed.changed).toEqual([
      { key: 'receivablesOverdue', sent: '1800.00', current: '600.00' },
      { key: 'activeSignals', sent: 'CLIENT_CONCENTRATION', current: '' },
    ]);
    expect(cfoCommentaryStaleness(facts, { ...facts, year: 2025 }).state).toBe('other_year');
    expect(cfoCommentaryStaleness(null, facts)).toEqual({ state: 'unknown', changed: [], sentToday: null });
    expect(cfoCommentaryStaleness({ schemaVersion: 2 }, facts).state).toBe('unknown');
  });
});
