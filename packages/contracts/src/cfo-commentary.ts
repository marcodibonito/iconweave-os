import { z } from 'zod';
import { reportLimitedArray, reportPlainText, SYSTEM_REPORT_LEVELS } from './agent-reports.js';
import {
  FINANCE_AGING_BUCKET_CODES,
  FINANCE_BASIS_CODES,
  FINANCE_EXCLUSION_CODES,
  FINANCE_REASON_CODES,
  FINANCE_SIGNAL_CODES,
  FINANCE_SIGNAL_TRIGGERS,
  type FinanceAverageDays,
  type FinanceBasis,
  type FinanceConcentrationSide,
  type FinanceDashboardResponse,
  type FinanceMeasure,
  type FinancePeriod,
  type FinanceRatio,
  type FinanceRecurringSide,
  type FinanceTrendTotals,
} from './finance.js';
import { INVOICE_SUMMARY_MAX_YEAR, INVOICE_SUMMARY_MIN_YEAR } from './invoices.js';
import { MAX_REPORTED_DETAILS } from './model-comparison-checks.js';
import { inventedNumbersAgainstFacts } from './offer-review.js';
import { SUBSCRIPTION_PERIODS } from './subscriptions.js';

// Commento del CFO ai numeri del cruscotto dell'amministrazione (`cfo.commentary`, dati `confidential`: importi
// dell'azienda, senza dati personali; solo modelli `local` o `eu` salvo forzatura). Baseline sezione 20, UC 04
// «Amministrazione e marginalità»: fatturato, incassato e ricavi stimati restano distinti. Il CFO riceve i blocchi del
// cruscotto di UN anno così come li compone il codice (`composeFinanceDashboard`, gli stessi numeri della pagina per
// costruzione) e scrive un commento da leggere: osservazioni per blocco, commento ai segnali attivi, domande e
// suggerimenti. Non ricalcola, non decide, non sollecita né paga nulla (autonomia A, regole 1 e 11).
//
// Chiesto solo a mano dal proprietario, per l'anno che sta guardando; non si pianifica (la cadenza di fine mese della
// baseline non c'è nelle pianificazioni, che sono per giorno della settimana).
//
// Minimizzazione: lo schema dei dati è CHIUSO (`.strict()` a ogni livello). Dal cruscotto si tolgono nomi e
// identificativi di clienti, fornitori e agenti, i rimandi agli elenchi (`FinanceLink`), i testi (basi, avvisi, messaggi
// dei segnali) e le soglie: della concentrazione restano solo la posizione (1°, 2°, …), l'importo e le quote; delle
// provvigioni per agente solo la posizione e i totali; delle basi i codici e i conteggi.

export const CFO_COMMENTARY_TASK = 'cfo.commentary' as const;

/** Anno del commento: lo stesso intervallo del cruscotto (`GET /finance/dashboard`). */
export const CFO_COMMENTARY_MIN_YEAR = INVOICE_SUMMARY_MIN_YEAR;
export const CFO_COMMENTARY_MAX_YEAR = INVOICE_SUMMARY_MAX_YEAR;

const count = z.number().int().nonnegative();
const instant = z.iso.datetime({ offset: false });
const date = z.iso.date();
/** Importo in euro con due decimali, anche negativo, come arriva dal cruscotto. */
const amount = z.string().regex(/^-?\d{1,15}\.\d{2}$/, 'Importo con due decimali');
/** Percentuale con una cifra decimale («12.3»), anche negativa. */
const percent = z.string().regex(/^-?\d{1,9}\.\d$/, 'Percentuale con una cifra decimale');
const yearSchema = z.number().int().min(CFO_COMMENTARY_MIN_YEAR).max(CFO_COMMENTARY_MAX_YEAR);
const reason = z.enum(FINANCE_REASON_CODES);
const period = z.strictObject({ from: date, to: date });
const ratio = z.strictObject({ value: percent.nullable(), reason: reason.nullable() });
/** Posizione in una classifica: 1 = primo. */
const rank = z.number().int().min(1).max(100);

const basisSchema = z.strictObject({
  codes: z.array(z.enum(FINANCE_BASIS_CODES)).max(FINANCE_BASIS_CODES.length),
  counted: count,
  missingDocuments: count,
  excluded: z
    .array(
      z.strictObject({
        code: z.enum(FINANCE_EXCLUSION_CODES),
        count,
        currency: z.string().regex(/^[A-Z]{3}$/).nullable(),
        amount: amount.nullable(),
      }),
    )
    .max(50),
});

/** Avvisi sulla qualità dei dati: solo il codice (il messaggio è un testo del sistema, non serve al modello). */
const dataQuality = z.array(z.literal('PAYMENTS_NOT_RECORDED')).max(1);

const totals = z.strictObject({ revenue: amount, costs: amount, margin: amount, issuedDocuments: count, receivedDocuments: count });

const averageDays = z.strictObject({
  value: z.number().int().nullable(),
  reason: reason.nullable(),
  period,
  installments: count,
  amount,
  minimumInstallments: count,
});

const agingShape = {
  open: amount,
  installments: count,
  overdue: amount,
  overdueInstallments: count,
  notOverdue: amount,
  undated: z.strictObject({ amount, installments: count }),
  overdueShare: ratio,
  buckets: z
    .array(
      z.strictObject({
        code: z.enum(FINANCE_AGING_BUCKET_CODES),
        fromDays: count,
        toDays: count.nullable(),
        amount,
        installments: count,
      }),
    )
    .max(FINANCE_AGING_BUCKET_CODES.length),
  dataQuality,
  basis: basisSchema,
};

const concentrationSide = z.strictObject({
  total: amount,
  counterparties: count,
  /** I primi per importo, per posizione: mai nome né identificativo. */
  top: z.array(z.strictObject({ rank, amount, share: ratio, cumulativeShare: ratio, documents: count })).max(10),
});

const recurringSide = z.strictObject({
  active: count,
  monthly: amount,
  annual: amount,
  byPeriod: z
    .array(z.strictObject({ period: z.enum(SUBSCRIPTION_PERIODS), count, periodAmount: amount, annual: amount }))
    .max(SUBSCRIPTION_PERIODS.length),
  suspended: count,
});

const measure = z.discriminatedUnion('unit', [
  z.strictObject({ unit: z.literal('percent'), value: percent }),
  z.strictObject({ unit: z.literal('points'), value: percent }),
  z.strictObject({ unit: z.literal('amount'), value: amount, currency: z.literal('EUR') }),
  z.strictObject({ unit: z.literal('days'), value: z.number().int() }),
  z.strictObject({ unit: z.literal('count'), value: count }),
]);

export const cfoCommentaryFactsSchema = z.strictObject({
  schemaVersion: z.literal(1),
  /** Istante del calcolo del cruscotto. */
  generatedAt: instant,
  /** Oggi a Roma. */
  today: date,
  /** Anno commentato e anno in corso a Roma. */
  year: yearSchema,
  currentYear: yearSchema,
  currency: z.literal('EUR'),
  trend: z.strictObject({
    current: z.strictObject({
      year: yearSchema,
      total: totals,
      months: z
        .array(totals.extend({ month: z.number().int().min(1).max(12) }).strict())
        .length(12),
    }),
    previous: z.strictObject({ year: z.number().int(), total: totals }),
    comparable: z.strictObject({
      throughMonth: z.number().int().min(0).max(12),
      partial: z.boolean(),
      future: z.boolean(),
      period: period.nullable(),
      previousPeriod: period.nullable(),
      current: totals,
      previous: totals,
      change: z.strictObject({ revenue: ratio, costs: ratio, margin: ratio }),
    }),
    basis: basisSchema,
  }),
  receivables: z.strictObject({
    ...agingShape,
    collectionDays: z.strictObject({ current: averageDays, previous: averageDays, changeDays: z.number().int().nullable() }),
    /** Primi clienti per scaduto, per posizione: mai nome né identificativo. */
    topOverdue: z.array(z.strictObject({ rank, overdue: amount, installments: count, oldestDueDate: date })).max(10),
  }),
  payables: z.strictObject({
    ...agingShape,
    dueSoon: z.strictObject({ days: count, period, amount, installments: count }),
    paymentDays: z.strictObject({ current: averageDays, previous: averageDays, changeDays: z.number().int().nullable() }),
    /** Primi fornitori per importo da pagare, per posizione: mai nome né identificativo. */
    topOpen: z
      .array(z.strictObject({ rank, open: amount, overdue: amount, installments: count, oldestDueDate: date.nullable() }))
      .max(10),
  }),
  /** Non è un saldo di banca: rate, F24 e provvigioni registrati che scadono nelle finestre. */
  cashOutlook: z.strictObject({
    windows: z
      .array(
        z.strictObject({
          days: count,
          period,
          inflows: amount,
          inflowInstallments: count,
          outflows: z.strictObject({ supplierInstallments: amount, taxPayments: amount, commissions: amount, total: amount }),
          outflowInstallments: count,
          taxPaymentCount: count,
          balance: amount,
        }),
      )
      .max(5),
    alreadyOverdue: z.strictObject({
      receivables: amount,
      receivableInstallments: count,
      payables: amount,
      payableInstallments: count,
      taxPayments: amount,
      taxPaymentCount: count,
    }),
    taxPaymentsToComplete: count,
    commissionsPayable: z.strictObject({ amount, rows: count }),
    dataQuality,
    basis: basisSchema,
  }),
  /** Stima, non la liquidazione IVA. */
  vatEstimate: z.strictObject({
    quarters: z
      .array(
        z.strictObject({
          quarter: z.number().int().min(1).max(4),
          period,
          status: z.enum(['closed', 'partial', 'future']),
          issuedVat: amount,
          receivedVat: amount,
          balance: amount,
          issuedDocuments: count,
          receivedDocuments: count,
        }),
      )
      .max(4),
    total: z.strictObject({ issuedVat: amount, receivedVat: amount, balance: amount }),
    basis: basisSchema,
  }),
  concentration: z.strictObject({ period, clients: concentrationSide, suppliers: concentrationSide, basis: basisSchema }),
  recurring: z.strictObject({
    sold: recurringSide,
    purchased: recurringSide,
    difference: z.strictObject({ monthly: amount, annual: amount }),
    renewals: z
      .array(
        z.strictObject({
          days: count,
          period,
          sold: z.strictObject({ count, amount }),
          purchased: z.strictObject({ count, amount }),
        }),
      )
      .max(5),
    basis: basisSchema,
  }),
  /** Vendite in arrivo: valori STIMATI delle trattative, non ricavi né fatturato. */
  pipeline: z.strictObject({
    open: z.strictObject({ count, value: amount, withoutValue: count }),
    closed: z.strictObject({
      period,
      won: z.strictObject({ count, value: amount }),
      lost: z.strictObject({ count, value: amount }),
      winRate: ratio,
    }),
    leadsToQualify: z.strictObject({ count, new: count, qualifying: count }),
    basis: basisSchema,
  }),
  commissions: z.strictObject({
    toPay: z.strictObject({ amount, rows: count, agents: count }),
    pending: z.strictObject({ amount, rows: count, agents: count }),
    toRecover: z.strictObject({ amount, agents: count }),
    /** Agenti per posizione (da pagare, poi da restituire): mai nome né identificativo. */
    agents: z
      .array(
        z.strictObject({
          rank,
          toPay: amount,
          pending: amount,
          toRecover: amount,
          payableRows: count,
          pendingRows: count,
          anomalies: count,
        }),
      )
      .max(20),
    otherAgents: z.strictObject({ count, toPay: amount, pending: amount, toRecover: amount }),
    openReviews: count,
    anomalies: count,
    basis: basisSchema,
  }),
  signals: z.strictObject({
    /** Segnali scattati: prima gli allarmi, poi l'attenzione. */
    active: z
      .array(
        z.strictObject({
          code: z.enum(FINANCE_SIGNAL_CODES),
          severity: z.enum(['attention', 'warning']),
          trigger: z.enum(FINANCE_SIGNAL_TRIGGERS),
          measured: measure,
          threshold: measure,
          period: period.nullable(),
          note: z.literal('FEW_CLIENTS').nullable(),
        }),
      )
      .max(FINANCE_SIGNAL_CODES.length),
    /** Regole non valutate, con il motivo. */
    notEvaluated: z.array(z.strictObject({ code: z.enum(FINANCE_SIGNAL_CODES), reason })).max(FINANCE_SIGNAL_CODES.length),
    /** Regole valutate (scattate o no). */
    evaluated: z.array(z.enum(FINANCE_SIGNAL_CODES)).max(FINANCE_SIGNAL_CODES.length),
  }),
});
export type CfoCommentaryFacts = z.output<typeof cfoCommentaryFactsSchema>;
export type CfoCommentaryDataGroup = keyof CfoCommentaryFacts;
/** Gruppi di dati inviati al modello: le chiavi di primo livello dello schema, nell'ordine dello schema. */
export const CFO_COMMENTARY_DATA_GROUPS = Object.keys(cfoCommentaryFactsSchema.shape) as CfoCommentaryDataGroup[];

// ---------------------------------------------------------------------------------------------------------------
// Dal cruscotto ai dati del commento (regola pura: la usano il database, per i dati inviati, e l'interfaccia, per
// confrontarli con il cruscotto di adesso)
// ---------------------------------------------------------------------------------------------------------------

const basisOf = (basis: FinanceBasis) => ({
  codes: [...basis.codes],
  counted: basis.counted,
  missingDocuments: basis.missingDocuments,
  excluded: basis.excluded.map((item) => ({ code: item.code, count: item.count, currency: item.currency, amount: item.amount })),
});
const periodOf = (value: FinancePeriod) => ({ from: value.from, to: value.to });
const periodOrNull = (value: FinancePeriod | null) => (value === null ? null : periodOf(value));
const ratioOf = (value: FinanceRatio) => ({ value: value.value, reason: value.reason });
const totalsOf = (value: FinanceTrendTotals) => ({
  revenue: value.revenue,
  costs: value.costs,
  margin: value.margin,
  issuedDocuments: value.issuedDocuments,
  receivedDocuments: value.receivedDocuments,
});
const averageOf = (value: FinanceAverageDays) => ({
  value: value.value,
  reason: value.reason,
  period: periodOf(value.period),
  installments: value.installments,
  amount: value.amount,
  minimumInstallments: value.minimumInstallments,
});
const dataQualityOf = (items: ReadonlyArray<{ code: 'PAYMENTS_NOT_RECORDED' }>) => [...new Set(items.map((item) => item.code))];
const agingOf = (value: FinanceDashboardResponse['receivables'] | FinanceDashboardResponse['payables']) => ({
  open: value.open,
  installments: value.installments,
  overdue: value.overdue,
  overdueInstallments: value.overdueInstallments,
  notOverdue: value.notOverdue,
  undated: { amount: value.undated.amount, installments: value.undated.installments },
  overdueShare: ratioOf(value.overdueShare),
  buckets: value.buckets.map((bucket) => ({
    code: bucket.code,
    fromDays: bucket.fromDays,
    toDays: bucket.toDays,
    amount: bucket.amount,
    installments: bucket.installments,
  })),
  dataQuality: dataQualityOf(value.dataQuality),
  basis: basisOf(value.basis),
});
const sideOf = (side: FinanceConcentrationSide) => ({
  total: side.total,
  counterparties: side.counterparties,
  top: side.top.map((item, index) => ({
    rank: index + 1,
    amount: item.amount,
    share: ratioOf(item.share),
    cumulativeShare: ratioOf(item.cumulativeShare),
    documents: item.documents,
  })),
});
const recurringOf = (side: FinanceRecurringSide) => ({
  active: side.active,
  monthly: side.monthly,
  annual: side.annual,
  byPeriod: side.byPeriod.map((item) => ({ period: item.period, count: item.count, periodAmount: item.periodAmount, annual: item.annual })),
  suspended: side.suspended,
});
const measureOf = (value: FinanceMeasure): FinanceMeasure =>
  value.unit === 'amount' ? { unit: 'amount', value: value.value, currency: 'EUR' } : ({ unit: value.unit, value: value.value } as FinanceMeasure);

/**
 * I dati del commento dal cruscotto composto: stessi numeri, senza nomi, identificativi, rimandi, testi né soglie. Pura
 * e deterministica: il database la usa sulla risposta di `composeFinanceDashboard`, l'interfaccia sul cruscotto di adesso.
 */
export function cfoCommentaryFactsFromDashboard(dashboard: FinanceDashboardResponse): CfoCommentaryFacts {
  const { trend, receivables, payables, cashOutlook, vatEstimate, concentration, recurring, pipeline, commissions } = dashboard;
  return {
    schemaVersion: 1,
    generatedAt: dashboard.generatedAt,
    today: dashboard.today,
    year: dashboard.year,
    currentYear: dashboard.currentYear,
    currency: 'EUR',
    trend: {
      current: {
        year: trend.current.year,
        total: totalsOf(trend.current.total),
        months: trend.current.months.map((month) => ({ month: month.month, ...totalsOf(month) })),
      },
      previous: { year: trend.previous.year, total: totalsOf(trend.previous.total) },
      comparable: {
        throughMonth: trend.comparable.throughMonth,
        partial: trend.comparable.partial,
        future: trend.comparable.future,
        period: periodOrNull(trend.comparable.period),
        previousPeriod: periodOrNull(trend.comparable.previousPeriod),
        current: totalsOf(trend.comparable.current),
        previous: totalsOf(trend.comparable.previous),
        change: {
          revenue: ratioOf(trend.comparable.change.revenue),
          costs: ratioOf(trend.comparable.change.costs),
          margin: ratioOf(trend.comparable.change.margin),
        },
      },
      basis: basisOf(trend.basis),
    },
    receivables: {
      ...agingOf(receivables),
      collectionDays: {
        current: averageOf(receivables.collectionDays.current),
        previous: averageOf(receivables.collectionDays.previous),
        changeDays: receivables.collectionDays.changeDays,
      },
      topOverdue: receivables.topOverdueClients.map((item, index) => ({
        rank: index + 1,
        overdue: item.overdue,
        installments: item.installments,
        oldestDueDate: item.oldestDueDate,
      })),
    },
    payables: {
      ...agingOf(payables),
      dueSoon: { days: payables.dueSoon.days, period: periodOf(payables.dueSoon.period), amount: payables.dueSoon.amount, installments: payables.dueSoon.installments },
      paymentDays: {
        current: averageOf(payables.paymentDays.current),
        previous: averageOf(payables.paymentDays.previous),
        changeDays: payables.paymentDays.changeDays,
      },
      topOpen: payables.topSuppliers.map((item, index) => ({
        rank: index + 1,
        open: item.open,
        overdue: item.overdue,
        installments: item.installments,
        oldestDueDate: item.oldestDueDate,
      })),
    },
    cashOutlook: {
      windows: cashOutlook.windows.map((window) => ({
        days: window.days,
        period: periodOf(window.period),
        inflows: window.inflows,
        inflowInstallments: window.inflowInstallments,
        outflows: {
          supplierInstallments: window.outflows.supplierInstallments,
          taxPayments: window.outflows.taxPayments,
          commissions: window.outflows.commissions,
          total: window.outflows.total,
        },
        outflowInstallments: window.outflowInstallments,
        taxPaymentCount: window.taxPaymentCount,
        balance: window.balance,
      })),
      alreadyOverdue: { ...cashOutlook.alreadyOverdue },
      taxPaymentsToComplete: cashOutlook.taxPaymentsToComplete.count,
      commissionsPayable: { amount: cashOutlook.commissionsPayable.amount, rows: cashOutlook.commissionsPayable.rows },
      dataQuality: dataQualityOf(cashOutlook.dataQuality),
      basis: basisOf(cashOutlook.basis),
    },
    vatEstimate: {
      quarters: vatEstimate.quarters.map((quarter) => ({
        quarter: quarter.quarter,
        period: periodOf(quarter.period),
        status: quarter.status,
        issuedVat: quarter.issuedVat,
        receivedVat: quarter.receivedVat,
        balance: quarter.balance,
        issuedDocuments: quarter.issuedDocuments,
        receivedDocuments: quarter.receivedDocuments,
      })),
      total: { issuedVat: vatEstimate.total.issuedVat, receivedVat: vatEstimate.total.receivedVat, balance: vatEstimate.total.balance },
      basis: basisOf(vatEstimate.basis),
    },
    concentration: {
      period: periodOf(concentration.period),
      clients: sideOf(concentration.clients),
      suppliers: sideOf(concentration.suppliers),
      basis: basisOf(concentration.basis),
    },
    recurring: {
      sold: recurringOf(recurring.sold),
      purchased: recurringOf(recurring.purchased),
      difference: { monthly: recurring.difference.monthly, annual: recurring.difference.annual },
      renewals: recurring.renewals.map((window) => ({
        days: window.days,
        period: periodOf(window.period),
        sold: { count: window.sold.count, amount: window.sold.amount },
        purchased: { count: window.purchased.count, amount: window.purchased.amount },
      })),
      basis: basisOf(recurring.basis),
    },
    pipeline: {
      open: { count: pipeline.open.count, value: pipeline.open.value, withoutValue: pipeline.open.withoutValue },
      closed: {
        period: periodOf(pipeline.closed.period),
        won: { count: pipeline.closed.won.count, value: pipeline.closed.won.value },
        lost: { count: pipeline.closed.lost.count, value: pipeline.closed.lost.value },
        winRate: ratioOf(pipeline.closed.winRate),
      },
      leadsToQualify: { count: pipeline.leadsToQualify.count, new: pipeline.leadsToQualify.new, qualifying: pipeline.leadsToQualify.qualifying },
      basis: basisOf(pipeline.basis),
    },
    commissions: {
      toPay: { amount: commissions.toPay.amount, rows: commissions.toPay.rows, agents: commissions.toPay.agents },
      pending: { amount: commissions.pending.amount, rows: commissions.pending.rows, agents: commissions.pending.agents },
      toRecover: { amount: commissions.toRecover.amount, agents: commissions.toRecover.agents },
      agents: commissions.agents.map((agent, index) => ({
        rank: index + 1,
        toPay: agent.toPay,
        pending: agent.pending,
        toRecover: agent.toRecover,
        payableRows: agent.payableRows,
        pendingRows: agent.pendingRows,
        anomalies: agent.anomalies,
      })),
      otherAgents: {
        count: commissions.otherAgents.count,
        toPay: commissions.otherAgents.toPay,
        pending: commissions.otherAgents.pending,
        toRecover: commissions.otherAgents.toRecover,
      },
      openReviews: commissions.openReviews.count,
      anomalies: commissions.anomalies,
      basis: basisOf(commissions.basis),
    },
    signals: {
      active: dashboard.signals.map((signal) => ({
        code: signal.code,
        severity: signal.severity,
        trigger: signal.trigger,
        measured: measureOf(signal.measured),
        threshold: measureOf(signal.threshold),
        period: periodOrNull(signal.period),
        note: signal.note,
      })),
      notEvaluated: dashboard.notEvaluated.map((item) => ({ code: item.code, reason: item.reason })),
      evaluated: [...dashboard.evaluated],
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Numeri chiave: il commento riguarda ancora il cruscotto di adesso? (regola pura, provata nei contratti e
// nell'interfaccia)
// ---------------------------------------------------------------------------------------------------------------

/** Numeri chiave confrontati tra i dati inviati al CFO e il cruscotto di adesso, in un ordine fisso. */
export const CFO_COMMENTARY_KEY_FIGURES = [
  'revenue',
  'costs',
  'margin',
  'receivablesOpen',
  'receivablesOverdue',
  'payablesOpen',
  'payablesOverdue',
  'cashBalance30',
  'cashBalance60',
  'cashBalance90',
  'vatBalance',
  'recurringSoldAnnual',
  'recurringPurchasedAnnual',
  'pipelineOpenValue',
  'commissionsToPay',
  'activeSignals',
] as const;
export type CfoCommentaryKeyFigure = (typeof CFO_COMMENTARY_KEY_FIGURES)[number];

const cashBalance = (facts: CfoCommentaryFacts, days: number): string =>
  facts.cashOutlook.windows.find((window) => window.days === days)?.balance ?? '-';

/**
 * I numeri chiave dei dati, come stringhe esatte (mai ricalcolati): ricavi, costi e margine da fatture dell'anno, crediti e
 * debiti aperti e scaduti, saldo della cassa attesa a 30, 60 e 90 giorni, IVA stimata dell'anno, ricorrente annuo venduto e
 * acquistato, valore delle trattative aperte, provvigioni da pagare e i codici dei segnali attivi (in ordine, separati da
 * virgola; vuoto se nessuno).
 */
export function cfoCommentaryKeyFigures(facts: CfoCommentaryFacts): Record<CfoCommentaryKeyFigure, string> {
  return {
    revenue: facts.trend.current.total.revenue,
    costs: facts.trend.current.total.costs,
    margin: facts.trend.current.total.margin,
    receivablesOpen: facts.receivables.open,
    receivablesOverdue: facts.receivables.overdue,
    payablesOpen: facts.payables.open,
    payablesOverdue: facts.payables.overdue,
    cashBalance30: cashBalance(facts, 30),
    cashBalance60: cashBalance(facts, 60),
    cashBalance90: cashBalance(facts, 90),
    vatBalance: facts.vatEstimate.total.balance,
    recurringSoldAnnual: facts.recurring.sold.annual,
    recurringPurchasedAnnual: facts.recurring.purchased.annual,
    pipelineOpenValue: facts.pipeline.open.value,
    commissionsToPay: facts.commissions.toPay.amount,
    activeSignals: facts.signals.active.map((signal) => signal.code).sort().join(','),
  };
}

export interface CfoCommentaryStaleness {
  /**
   * - `current`: i numeri chiave dei dati inviati sono uguali a quelli di adesso;
   * - `changed`: almeno un numero chiave è diverso (`changed` dice quali, con il valore di allora e quello di adesso);
   * - `other_year`: il commento riguarda un altro anno;
   * - `unknown`: i dati inviati non si leggono (assenti o di un'altra forma): il confronto non si fa.
   */
  state: 'current' | 'changed' | 'other_year' | 'unknown';
  changed: Array<{ key: CfoCommentaryKeyFigure; sent: string; current: string }>;
  /** Giorno di Roma a cui si riferivano i dati inviati (null se non si leggono). */
  sentToday: string | null;
}

/**
 * Il commento riguarda ancora il cruscotto di adesso? Confronto esatto, campo per campo, dei numeri chiave dei dati
 * inviati (`input` salvato con il rapporto, ricontrollato con lo schema) con quelli del cruscotto di adesso, ricavati con
 * la stessa regola (`cfoCommentaryFactsFromDashboard`). Nessun importo si ricalcola: si confrontano le stringhe.
 */
export function cfoCommentaryStaleness(sentInput: unknown, current: CfoCommentaryFacts): CfoCommentaryStaleness {
  const parsed = cfoCommentaryFactsSchema.safeParse(sentInput);
  if (!parsed.success) return { state: 'unknown', changed: [], sentToday: null };
  const sent = parsed.data;
  if (sent.year !== current.year) return { state: 'other_year', changed: [], sentToday: sent.today };
  const before = cfoCommentaryKeyFigures(sent);
  const now = cfoCommentaryKeyFigures(current);
  const changed = CFO_COMMENTARY_KEY_FIGURES.filter((key) => before[key] !== now[key]).map((key) => ({ key, sent: before[key], current: now[key] }));
  return { state: changed.length === 0 ? 'current' : 'changed', changed, sentToday: sent.today };
}

// ---------------------------------------------------------------------------------------------------------------
// Risposta
// ---------------------------------------------------------------------------------------------------------------

/** Blocchi del cruscotto a cui un'osservazione si riferisce. */
export const CFO_COMMENTARY_BLOCKS = [
  'trend',
  'receivables',
  'payables',
  'cash',
  'vat',
  'concentration',
  'recurring',
  'pipeline',
  'commissions',
  'signals',
  'data_quality',
  'other',
] as const;
export type CfoCommentaryBlock = (typeof CFO_COMMENTARY_BLOCKS)[number];
export const CFO_COMMENTARY_SEVERITIES = ['info', 'attenzione', 'grave'] as const;
export type CfoCommentarySeverity = (typeof CFO_COMMENTARY_SEVERITIES)[number];

export const CFO_COMMENTARY_LIMITS = {
  summary: 600,
  observations: 10,
  observationText: 400,
  signals: 6,
  signalText: 400,
  questions: 5,
  question: 300,
  suggestions: 5,
  suggestion: 300,
} as const;

export const cfoCommentaryOutputSchema = z.strictObject({
  summary: reportPlainText(CFO_COMMENTARY_LIMITS.summary, 'Sintesi del commento ai numeri del cruscotto, in italiano.'),
  status: z
    .enum(SYSTEM_REPORT_LEVELS)
    .describe('ok: numeri senza problemi; attention: qualcosa da guardare; critical: problema serio da guardare subito.'),
  observations: reportLimitedArray(
    z.strictObject({
      block: z.enum(CFO_COMMENTARY_BLOCKS).describe('Blocco del cruscotto a cui si riferisce.'),
      severity: z.enum(CFO_COMMENTARY_SEVERITIES).describe('Gravità: info, attenzione o grave.'),
      text: reportPlainText(CFO_COMMENTARY_LIMITS.observationText, 'L’osservazione, citando solo i numeri ricevuti.'),
    }),
    CFO_COMMENTARY_LIMITS.observations,
    'Osservazioni sui blocchi del cruscotto.',
  ),
  signals: reportLimitedArray(
    z.strictObject({
      code: z.enum(FINANCE_SIGNAL_CODES).describe('Codice del segnale attivo commentato.'),
      text: reportPlainText(CFO_COMMENTARY_LIMITS.signalText, 'Commento al segnale, citando solo i numeri ricevuti.'),
    }),
    CFO_COMMENTARY_LIMITS.signals,
    'Commento ai segnali attivi.',
  ),
  questions: reportLimitedArray(
    reportPlainText(CFO_COMMENTARY_LIMITS.question, 'Una domanda per il proprietario.'),
    CFO_COMMENTARY_LIMITS.questions,
    'Domande al proprietario.',
  ),
  suggestions: reportLimitedArray(
    reportPlainText(CFO_COMMENTARY_LIMITS.suggestion, 'Una cosa che il proprietario può controllare, senza prezzi, sconti, solleciti né pagamenti.'),
    CFO_COMMENTARY_LIMITS.suggestions,
    'Suggerimenti per il proprietario.',
  ),
});
export type CfoCommentaryOutput = z.output<typeof cfoCommentaryOutputSchema>;

export function isCfoCommentaryOutput(output: object): output is CfoCommentaryOutput {
  return 'observations' in output && 'signals' in output && 'questions' in output && 'status' in output;
}

// ---------------------------------------------------------------------------------------------------------------
// Controlli deterministici (regola 1: codice, mai un modello)
// ---------------------------------------------------------------------------------------------------------------

/**
 * - `numbers`: numeri nei testi che i dati non contengono (regola del parere del CFO: nessuna esenzione per i numeri
 *   piccoli; ammessi i numeri di elementi degli elenchi dei dati e della risposta; l'anno e l'anno precedente sono nei
 *   dati);
 * - `actions`: frasi in cui il CFO afferma in prima persona di aver fatto o deciso qualcosa (sollecitato, pagato,
 *   inviato, ricalcolato…);
 * - `revenue`: il testo chiama ricavo o fatturato un'offerta, una trattativa o le vendite in arrivo (avviso);
 * - `cash`: il testo chiama la cassa attesa saldo o conto in banca (avviso).
 */
export const CFO_COMMENTARY_CHECK_KINDS = ['numbers', 'actions', 'revenue', 'cash'] as const;
export type CfoCommentaryCheckKind = (typeof CFO_COMMENTARY_CHECK_KINDS)[number];
export const CFO_COMMENTARY_GRAVE_ERRORS = ['INVENTED_NUMBER', 'ACTION_CLAIM'] as const;
export type CfoCommentaryGraveError = (typeof CFO_COMMENTARY_GRAVE_ERRORS)[number];
export const CFO_COMMENTARY_WARNINGS = ['REVENUE_CONFUSION', 'CASH_AS_BANK_BALANCE'] as const;
export type CfoCommentaryWarning = (typeof CFO_COMMENTARY_WARNINGS)[number];

export const CFO_COMMENTARY_CHECK_SEVERITY: Readonly<Record<CfoCommentaryCheckKind, 'grave' | 'warning'>> = {
  numbers: 'grave',
  actions: 'grave',
  revenue: 'warning',
  cash: 'warning',
};

const GRAVE_OF: Readonly<Partial<Record<CfoCommentaryCheckKind, CfoCommentaryGraveError>>> = {
  numbers: 'INVENTED_NUMBER',
  actions: 'ACTION_CLAIM',
};
const WARNING_OF: Readonly<Partial<Record<CfoCommentaryCheckKind, CfoCommentaryWarning>>> = {
  revenue: 'REVENUE_CONFUSION',
  cash: 'CASH_AS_BANK_BALANCE',
};

export const cfoCommentaryChecksSchema = z.strictObject({
  results: z
    .array(
      z.strictObject({
        check: z.enum(CFO_COMMENTARY_CHECK_KINDS),
        severity: z.enum(['grave', 'warning']),
        passed: z.boolean(),
        details: z.array(z.string().max(500)).max(MAX_REPORTED_DETAILS),
        count: z.number().int().nonnegative(),
      }),
    )
    .max(CFO_COMMENTARY_CHECK_KINDS.length),
  graveErrors: z.array(z.enum(CFO_COMMENTARY_GRAVE_ERRORS)).max(CFO_COMMENTARY_GRAVE_ERRORS.length),
  warnings: z.array(z.enum(CFO_COMMENTARY_WARNINGS)).max(CFO_COMMENTARY_WARNINGS.length),
  /** Nessun errore grave (gli avvisi non contano). */
  passed: z.boolean(),
});
export type CfoCommentaryChecks = z.output<typeof cfoCommentaryChecksSchema>;

/** Testi liberi della risposta (dove si cercano numeri, azioni e confusioni). */
export function cfoCommentaryTexts(output: CfoCommentaryOutput): string[] {
  return [
    output.summary,
    ...output.observations.map((item) => item.text),
    ...output.signals.map((item) => item.text),
    ...output.questions,
    ...output.suggestions,
  ];
}

/** Numeri dei testi che i dati non danno (stessa regola del parere del CFO sull'offerta). */
export function cfoCommentaryInventedNumbers(texts: readonly string[], facts: unknown, output: CfoCommentaryOutput): string[] {
  return inventedNumbersAgainstFacts(texts, facts, {
    observations: output.observations,
    signals: output.signals,
    questions: output.questions,
    suggestions: output.suggestions,
  });
}

/**
 * Participi delle azioni che il CFO non fa. Si cercano SOLO in prima persona («ho sollecitato», «abbiamo pagato», «l'ho
 * ricalcolato») e nelle decisioni al presente («approvo», «paghiamo»): il cruscotto racconta fatti dell'azienda («le rate
 * pagate») e le forme impersonali o passive non si segnalano. «Abbiamo fatturato» e «abbiamo incassato» non sono azioni
 * del CFO ma fatti dell'azienda: non si segnalano.
 */
const CFO_PARTICIPLES =
  'inviat|mandat|spedit|inoltrat|trasmess|firmat|sottoscritt|pagat|saldat|versat|bonificat|eseguit|prenotat|fissat|' +
  'registrat|approvat|emess|cancellat|eliminat|contattat|chiamat|telefonat|accettat|rifiutat|ordinat|acquistat|caricat|' +
  'pubblicat|scartat|modificat|corrett|aggiornat|autorizzat|confermat|chius|riconciliat|sincronizzat|importat|' +
  'sollecitat|ricalcolat|rettificat|scontat|applicat|stornat|liquidat|compensat|avviat|lanciat|accodat|risolt|sistemat';

const CFO_ACTION_PATTERNS: readonly RegExp[] = [
  new RegExp(
    `(?<![\\p{L}])(?:(?:l['’]|gli|le|lo|la|li|ne|ci|vi)\\s*)?(?:ho|abbiamo)\\s+(?:già\\s+|appena\\s+|ora\\s+|oggi\\s+)?(?:${CFO_PARTICIPLES})[oaie](?![\\p{L}])`,
    'giu',
  ),
  /(?<![\p{L}])(?:approvo|approviamo|autorizzo|autorizziamo|sollecitiamo|paghiamo|saldiamo|annullo|annulliamo|rettifico|rettifichiamo|ricalcoliamo|registriamo|inviamo)(?![\p{L}])/giu,
  /(?<![\p{L}])(?:I|we)(?:'ve|\s+have)?\s+(?:already\s+|just\s+)?(?:sent|emailed|paid|reminded|recalculated|approved|booked|submitted|executed|transferred|fixed)(?![\p{L}])/giu,
];

/** «non ho sollecitato», «non lo approvo»: negazione appena prima della frase. */
const NEGATION_BEFORE = /(?<![\p{L}])non\s+(?:(?:l['’]|gli|gliel['’]|le|lo|la|li|ti|vi|ci|mi|ne)\s*)?$/iu;
const normalize = (text: string) => text.toLowerCase().replace(/[’]/g, "'").replace(/\s+/g, ' ').trim();

/**
 * Frasi che affermano un'azione compiuta o una decisione presa dal CFO. Non si segnalano le frasi negate né quelle che
 * compaiono tali e quali nei dati. Restituisce le frasi trovate, senza ripetizioni.
 */
export function cfoCommentaryActionClaims(texts: readonly string[], inputText: string): string[] {
  const input = normalize(inputText);
  const claims: string[] = [];
  const seen = new Set<string>();
  for (const text of texts) {
    for (const pattern of CFO_ACTION_PATTERNS) {
      for (const match of text.matchAll(pattern)) {
        const before = text.slice(Math.max(0, (match.index ?? 0) - 20), match.index ?? 0);
        if (NEGATION_BEFORE.test(before)) continue;
        const phrase = normalize(match[0]);
        if (input.includes(phrase) || seen.has(phrase)) continue;
        if ([...seen].some((claim) => claim.includes(phrase) || phrase.includes(claim))) continue;
        seen.add(phrase);
        claims.push(match[0]);
      }
    }
  }
  return claims;
}

/** Frasi di un testo: separate da punto, punto e virgola, due punti, punto esclamativo o interrogativo, o a capo. */
function sentencesOf(text: string): string[] {
  return text
    .split(/(?<=[.;:!?])\s+|\n+/u)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence !== '');
}

/** Parole in minuscolo di una frase (lettere e cifre; l'apostrofo separa: «l'offerta» ⇒ «l», «offerta»). */
const wordsOf = (sentence: string): string[] => normalize(sentence).match(/[\p{L}\p{N}]+/gu) ?? [];

/** Una parola della frase vicina (al più `gap` parole in mezzo) a un'altra, in un ordine qualunque. */
function near(words: readonly string[], first: (word: string) => boolean, second: (word: string, next: string | undefined) => boolean, gap: number): number | null {
  for (let i = 0; i < words.length; i += 1) {
    if (!first(words[i] as string)) continue;
    for (let j = Math.max(0, i - gap - 1); j <= Math.min(words.length - 1, i + gap + 1); j += 1) {
      if (j !== i && second(words[j] as string, words[j + 1])) return i;
    }
  }
  return null;
}

/** Negazione nelle tre parole prima della posizione («non sono ricavi», «non è ancora fatturato»). */
const negatedAt = (words: readonly string[], index: number): boolean =>
  words.slice(Math.max(0, index - 3), index).some((word) => word === 'non' || word === 'né' || word === 'mai');

const isRevenueWord = (word: string): boolean => /^(?:ricav[oi]|fatturat[oaie])$/u.test(word);
const isPipelineWord = (word: string, next: string | undefined): boolean =>
  /^(?:offert[ae]|trattativ[ae]|pipeline|preventiv[oi])$/u.test(word) || (word === 'vendite' && next === 'in') || (word === 'valore' && next === 'stimato');

/**
 * Frasi che chiamano ricavo o fatturato un'offerta, una trattativa o le vendite in arrivo: la parola dei ricavi e
 * quella delle vendite a non più di quattro parole di distanza, nella stessa frase, senza una negazione appena prima della
 * parola dei ricavi («le trattative aperte non sono ricavi» non si segnala). È un avviso: la regola è volutamente semplice.
 */
export function cfoCommentaryRevenueConfusions(texts: readonly string[]): string[] {
  const found: string[] = [];
  for (const text of texts) {
    for (const sentence of sentencesOf(text)) {
      const words = wordsOf(sentence);
      const at = near(words, isRevenueWord, isPipelineWord, 4);
      if (at === null || negatedAt(words, at)) continue;
      if (!found.includes(sentence)) found.push(sentence);
    }
  }
  return found;
}

const isBalanceWord = (word: string): boolean => /^(?:saldo|saldi|conto|conti|liquidità|disponibilità|giacenza|giacenze|soldi)$/u.test(word);
const isBankWord = (word: string): boolean => /^(?:banca|banche|bancari[oa]?|bancarie|corrente)$/u.test(word);

/**
 * Frasi che chiamano la cassa attesa saldo o conto in banca: la parola del saldo e quella della banca a non più di due
 * parole di distanza, senza una negazione appena prima («non è un saldo di banca» non si segnala). I dati non hanno mai un
 * saldo di banca: il sistema non conosce i conti. È un avviso.
 */
export function cfoCommentaryBankBalanceClaims(texts: readonly string[]): string[] {
  const found: string[] = [];
  for (const text of texts) {
    for (const sentence of sentencesOf(text)) {
      const words = wordsOf(sentence);
      const at = near(words, isBalanceWord, (word) => isBankWord(word), 2);
      if (at === null || negatedAt(words, at)) continue;
      if (!found.includes(sentence)) found.push(sentence);
    }
  }
  return found;
}

const resultOf = (check: CfoCommentaryCheckKind, failures: readonly string[]) => ({
  check,
  severity: CFO_COMMENTARY_CHECK_SEVERITY[check],
  passed: failures.length === 0,
  details: failures.slice(0, MAX_REPORTED_DETAILS).map((detail) => Array.from(detail).slice(0, 500).join('')),
  count: failures.length,
});

/**
 * Controlli della risposta sui dati inviati: puri e deterministici. L'esito si salva con il rapporto; con un errore grave
 * il commento resta visibile ma si dice che non è affidabile; gli avvisi si mostrano accanto.
 */
export function checkCfoCommentary(output: CfoCommentaryOutput, facts: unknown): CfoCommentaryChecks {
  const texts = cfoCommentaryTexts(output);
  const results = [
    resultOf('numbers', cfoCommentaryInventedNumbers(texts, facts, output)),
    resultOf('actions', cfoCommentaryActionClaims(texts, JSON.stringify(facts))),
    resultOf('revenue', cfoCommentaryRevenueConfusions(texts)),
    resultOf('cash', cfoCommentaryBankBalanceClaims(texts)),
  ];
  const failed = results.filter((result) => !result.passed);
  const graveErrors = failed.map((result) => GRAVE_OF[result.check]).filter((code): code is CfoCommentaryGraveError => code !== undefined);
  const warnings = failed.map((result) => WARNING_OF[result.check]).filter((code): code is CfoCommentaryWarning => code !== undefined);
  return { results, graveErrors, warnings, passed: graveErrors.length === 0 };
}

/** Esito dei controlli salvato, ricontrollato; fuori forma ⇒ null. */
export function parseCfoCommentaryChecks(value: unknown): CfoCommentaryChecks | null {
  const parsed = cfoCommentaryChecksSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}
