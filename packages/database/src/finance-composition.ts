import {
  FINANCE_CASH_DISCLAIMER,
  FINANCE_VAT_DISCLAIMER,
  type FinanceAging,
  type FinanceAverageDays,
  type FinanceBasis,
  type FinanceBasisCode,
  type FinanceCashOutlook,
  type FinanceCommissionAgent,
  type FinanceCommissions,
  type FinanceConcentration,
  type FinanceConcentrationSide,
  type FinanceDashboardResponse,
  type FinanceDataQuality,
  type FinanceExclusion,
  type FinanceLink,
  type FinancePayables,
  type FinancePipeline,
  type FinanceReceivables,
  type FinanceRecurring,
  type FinanceRecurringSide,
  type FinanceThresholds,
  type FinanceTrend,
  type FinanceTrendTotals,
  type FinanceTrendYear,
  type FinanceVatEstimate,
  SUBSCRIPTION_PERIODS,
} from '@iconweave/contracts';
import {
  type AverageDaysResult,
  ageInstallments,
  annualAmount,
  averageDaysChange,
  CASH_WINDOWS_DAYS,
  commissionAgentDebt,
  comparablePeriod,
  evaluateFinanceSignals,
  FINANCE_CURRENCY,
  FINANCE_SIGNAL_THRESHOLDS,
  formatCents,
  inPeriod,
  lastCompletedMonths,
  MIN_PAID_INSTALLMENTS_FOR_AVERAGE,
  monthlyFromAnnual,
  monthsPeriod,
  PAYABLES_DUE_SOON_DAYS,
  type Period,
  parseAmountCents,
  paymentsNotRecorded,
  percentChange,
  percentShare,
  previousTrailingPeriod,
  quarterOf,
  quarterPeriod,
  quarterStatus,
  RENEWAL_WINDOWS_DAYS,
  rankWithShares,
  romeDate,
  TOP_COMMISSION_AGENTS,
  TOP_COUNTERPARTIES,
  TRAILING_MONTHS,
  trailingPeriod,
  weightedAverageDays,
  windowFrom,
} from '@iconweave/core';
import { type CommissionSummaryGroup, readCommissionSummary } from './commission-summary.js';
import type {
  FinanceDirection,
  FinanceDocumentType,
  FinanceFacts,
  FinanceFactsRange,
  FinanceOpenInstallmentFact,
} from './finance-dashboard.js';
import { FINANCE_READ_TRANSACTION, readFinanceFacts } from './finance-dashboard.js';
import type { Database } from './index.js';

// Composizione della risposta del cruscotto dai fatti letti (`readFinanceFacts`): funzione pura, senza database né
// framework, condivisa dall'API (`GET /finance/dashboard`) e dal worker (numero dei segnali nel riepilogo del mattino). Le regole (fasce, medie, quote, finestre, periodicità, segnali) sono in `@iconweave/core`; qui si
// applicano ai fatti e si dichiara, blocco per blocco, cosa è contato e cosa è escluso.

export interface FinanceDashboardContext {
  /** Anno scelto. */
  year: number;
  /** Oggi a Roma (`romeDate` dell'orologio). */
  today: string;
  /** Istante del calcolo, ISO 8601. */
  generatedAt: string;
}

const EUR = FINANCE_CURRENCY;
const isEur = (currency: string) => currency === EUR;
const cents = parseAmountCents;
/** Importo con il segno del documento: le note di credito si sottraggono. */
const signed = (documentType: FinanceDocumentType, amount: string) =>
  documentType === 'credit_note' ? -cents(amount) : cents(amount);
const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const byName = (a: { name: string; id: string }, b: { name: string; id: string }) =>
  a.name.localeCompare(b.name, 'it') || compareText(a.id, b.id);
const yearOf = (date: string) => Number(date.slice(0, 4));

/** Intervalli da leggere: documenti dei due anni del confronto e dei mesi dei segnali, rate pagate dei 24 mesi. */
export function financeFactsRange(year: number, today: string): FinanceFactsRange {
  const todayYear = yearOf(today);
  return {
    year,
    invoicesFrom: `${Math.min(year - 1, todayYear - 2)}-01-01`,
    invoicesTo: `${Math.max(year, todayYear)}-12-31`,
    paidFrom: previousTrailingPeriod(today).from,
    paidTo: today,
  };
}

/** Conteggio dei record in altre valute, per valuta. */
class CurrencyExclusions {
  private readonly counts = new Map<string, number>();
  add(currency: string, count: number): void {
    if (isEur(currency) || count === 0) return;
    this.counts.set(currency, (this.counts.get(currency) ?? 0) + count);
  }
  list(): FinanceExclusion[] {
    return [...this.counts.entries()]
      .sort(([a], [b]) => compareText(a, b))
      .map(([currency, count]) => ({ code: 'OTHER_CURRENCY', count, currency, amount: null }));
  }
}

function basis(codes: FinanceBasisCode[], text: string, counted: number, missingDocuments: number, excluded: FinanceExclusion[]): FinanceBasis {
  return { codes, text, counted, missingDocuments, excluded };
}

/**
 * Compone la risposta dai fatti e dal riepilogo delle provvigioni per agente e valuta (`readCommissionSummary`, la
 * stessa funzione di `GET /commissions/summary`, letta nella stessa transazione).
 */
export function composeFinanceDashboard(
  facts: FinanceFacts,
  context: FinanceDashboardContext,
  commissionSummary: readonly CommissionSummaryGroup[],
): FinanceDashboardResponse {
  const { year, today } = context;
  const currentYear = yearOf(today);
  const yearPeriod: Period = { from: `${year}-01-01`, to: `${year}-12-31` };
  const trailing = trailingPeriod(today);
  const previousTrailing = previousTrailingPeriod(today);

  // -------------------------------------------------------------------------------------------------------------
  // Ricavi e costi per mese (euro, imponibile con il segno)
  // -------------------------------------------------------------------------------------------------------------
  const monthKey = (y: number, m: number) => y * 100 + m;
  const monthly = new Map<number, { revenue: bigint; costs: bigint; issuedVat: bigint; receivedVat: bigint; issued: number; received: number; missing: number }>();
  const monthTotals = (y: number, m: number) => {
    const key = monthKey(y, m);
    let entry = monthly.get(key);
    if (!entry) {
      entry = { revenue: 0n, costs: 0n, issuedVat: 0n, receivedVat: 0n, issued: 0, received: 0, missing: 0 };
      monthly.set(key, entry);
    }
    return entry;
  };
  /** Documenti in altre valute per anno (per le esclusioni dei blocchi annuali). */
  const otherCurrencyByYear = new Map<number, CurrencyExclusions>();
  for (const fact of facts.invoiceMonths) {
    if (!isEur(fact.currency)) {
      const exclusions = otherCurrencyByYear.get(fact.year) ?? new CurrencyExclusions();
      exclusions.add(fact.currency, fact.count);
      otherCurrencyByYear.set(fact.year, exclusions);
      continue;
    }
    const entry = monthTotals(fact.year, fact.month);
    if (fact.direction === 'issued') {
      entry.revenue += signed(fact.documentType, fact.net);
      entry.issuedVat += signed(fact.documentType, fact.vat);
      entry.issued += fact.count;
    } else {
      entry.costs += signed(fact.documentType, fact.net);
      entry.receivedVat += signed(fact.documentType, fact.vat);
      entry.received += fact.count;
    }
    entry.missing += fact.missing;
  }
  const yearExclusions = (...years: number[]) => {
    const merged = new CurrencyExclusions();
    for (const y of years) for (const item of otherCurrencyByYear.get(y)?.list() ?? []) merged.add(item.currency ?? '', item.count);
    return merged.list();
  };
  const sumMonths = (y: number, fromMonth: number, toMonth: number) => {
    const total = { revenue: 0n, costs: 0n, issued: 0, received: 0, missing: 0 };
    for (let m = fromMonth; m <= toMonth; m += 1) {
      const entry = monthly.get(monthKey(y, m));
      if (!entry) continue;
      total.revenue += entry.revenue;
      total.costs += entry.costs;
      total.issued += entry.issued;
      total.received += entry.received;
      total.missing += entry.missing;
    }
    return total;
  };
  const toTotals = (total: { revenue: bigint; costs: bigint; issued: number; received: number }): FinanceTrendTotals => ({
    revenue: formatCents(total.revenue),
    costs: formatCents(total.costs),
    margin: formatCents(total.revenue - total.costs),
    issuedDocuments: total.issued,
    receivedDocuments: total.received,
  });
  const trendYear = (y: number): FinanceTrendYear => ({
    year: y,
    months: Array.from({ length: 12 }, (_, index) => ({ month: index + 1, ...toTotals(sumMonths(y, index + 1, index + 1)) })),
    total: toTotals(sumMonths(y, 1, 12)),
  });

  // 1. Andamento ------------------------------------------------------------------------------------------------
  const comparable = comparablePeriod(year, today);
  const comparableCurrent = sumMonths(year, 1, comparable.throughMonth);
  const comparablePrevious = sumMonths(year - 1, 1, comparable.throughMonth);
  const futureRatio = { value: null, reason: 'FUTURE_PERIOD' as const };
  const comparablePeriods = comparable.future
    ? null
    : {
        current: monthsPeriod([{ year, month: 1 }, { year, month: comparable.throughMonth }]),
        previous: monthsPeriod([{ year: year - 1, month: 1 }, { year: year - 1, month: comparable.throughMonth }]),
      };
  const chosenYear = sumMonths(year, 1, 12);
  const previousYear = sumMonths(year - 1, 1, 12);
  const trend: FinanceTrend = {
    current: trendYear(year),
    previous: trendYear(year - 1),
    comparable: {
      throughMonth: comparable.throughMonth,
      partial: comparable.partial,
      future: comparable.future,
      period: comparablePeriods?.current ?? null,
      previousPeriod: comparablePeriods?.previous ?? null,
      current: toTotals(comparableCurrent),
      previous: toTotals(comparablePrevious),
      change: comparable.future
        ? { revenue: futureRatio, costs: futureRatio, margin: futureRatio }
        : {
            revenue: percentChange(comparableCurrent.revenue, comparablePrevious.revenue),
            costs: percentChange(comparableCurrent.costs, comparablePrevious.costs),
            margin: percentChange(
              comparableCurrent.revenue - comparableCurrent.costs,
              comparablePrevious.revenue - comparablePrevious.costs,
            ),
          },
    },
    links: {
      revenue: { list: 'invoice_monthly_summary', query: { direction: 'issued', year: String(year) } },
      costs: { list: 'invoice_monthly_summary', query: { direction: 'received', year: String(year) } },
    },
    basis: basis(
      ['NET_AMOUNT', 'BY_ISSUE_DATE', 'CREDIT_NOTES_SUBTRACTED', 'EUR_ONLY', 'MISSING_DOCUMENTS_INCLUDED', 'INVOICES_ONLY'],
      "Imponibile delle fatture emesse (ricavi) e ricevute (costi) per data del documento, note di credito sottratte, solo in euro, compresi i documenti non più presenti in Fatture in Cloud come nell'elenco. Il margine è «da fatture»: non comprende personale, imposte, banca né altri costi che non passano da fatture, quindi non è un utile.",
      chosenYear.issued + chosenYear.received + previousYear.issued + previousYear.received,
      chosenYear.missing + previousYear.missing,
      yearExclusions(year, year - 1),
    ),
  };

  // -------------------------------------------------------------------------------------------------------------
  // 2–3. Crediti e debiti
  // -------------------------------------------------------------------------------------------------------------
  const open = (direction: FinanceDirection) => facts.openInstallments.filter((fact) => fact.direction === direction);
  const openEur = (direction: FinanceDirection) => open(direction).filter((fact) => isEur(fact.currency));
  const asInstallments = (items: FinanceOpenInstallmentFact[]) =>
    items.map((fact) => ({ dueDate: fact.dueDate, amount: signed(fact.documentType, fact.amount), count: fact.count }));
  const overdueAllCurrencies = (direction: FinanceDirection) =>
    open(direction)
      .filter((fact) => fact.dueDate !== null && fact.dueDate < today)
      .reduce((n, fact) => n + fact.count, 0);
  const paid = (direction: FinanceDirection, period: Period) =>
    facts.paidInstallments.filter((fact) => fact.direction === direction && inPeriod(fact.paidOn, period));
  const paidRecentAllCurrencies = (direction: FinanceDirection) => paid(direction, trailing).reduce((n, fact) => n + fact.count, 0);
  const averageDays = (direction: FinanceDirection, period: Period): { result: AverageDaysResult; response: FinanceAverageDays } => {
    const items = paid(direction, period)
      .filter((fact) => isEur(fact.currency) && fact.documentType === 'invoice')
      .map((fact) => ({ issueDate: fact.issueDate, paidOn: fact.paidOn, amount: cents(fact.amount), count: fact.count }));
    const result = weightedAverageDays(items, MIN_PAID_INSTALLMENTS_FOR_AVERAGE);
    return {
      result,
      response: {
        value: result.value,
        reason: result.reason,
        period,
        installments: result.count,
        amount: formatCents(result.amount),
        minimumInstallments: MIN_PAID_INSTALLMENTS_FOR_AVERAGE,
      },
    };
  };

  const notRecordedMessage = (direction: FinanceDirection) =>
    direction === 'issued'
      ? 'Ci sono rate emesse scadute ma nessuna rata emessa risulta pagata negli ultimi 12 mesi: probabilmente gli incassi non sono registrati in Fatture in Cloud. Crediti, scaduto e tempi di incasso non sono affidabili.'
      : 'Ci sono rate ricevute scadute ma nessuna rata ricevuta risulta pagata negli ultimi 12 mesi: probabilmente i pagamenti non sono registrati in Fatture in Cloud. Debiti, scaduto e tempi di pagamento non sono affidabili.';

  const agingOf = (direction: FinanceDirection) => {
    const eurItems = openEur(direction);
    const aging = ageInstallments(asInstallments(eurItems), today);
    const exclusions = new CurrencyExclusions();
    for (const fact of open(direction)) exclusions.add(fact.currency, fact.count);
    const withoutInstallments = facts.withoutInstallments.filter((fact) => fact.direction === direction);
    for (const fact of withoutInstallments) exclusions.add(fact.currency, fact.count);
    const noInstallmentsEur = withoutInstallments.filter((fact) => isEur(fact.currency));
    const excluded: FinanceExclusion[] = [...exclusions.list()];
    const noInstallmentsCount = noInstallmentsEur.reduce((n, fact) => n + fact.count, 0);
    if (noInstallmentsCount > 0) {
      excluded.push({
        code: 'NO_VALID_INSTALLMENTS',
        count: noInstallmentsCount,
        currency: null,
        amount: formatCents(noInstallmentsEur.reduce((sum, fact) => sum + signed(fact.documentType, fact.total), 0n)),
      });
    }
    const unreliable = paymentsNotRecorded(overdueAllCurrencies(direction), paidRecentAllCurrencies(direction));
    const dataQuality: FinanceDataQuality[] = unreliable ? [{ code: 'PAYMENTS_NOT_RECORDED', message: notRecordedMessage(direction) }] : [];
    const issued = direction === 'issued';
    const response: FinanceAging = {
      open: formatCents(aging.open),
      installments: aging.count,
      overdue: formatCents(aging.overdue),
      overdueInstallments: aging.overdueCount,
      notOverdue: formatCents(aging.notOverdue),
      undated: { amount: formatCents(aging.undated.amount), installments: aging.undated.count },
      overdueShare: percentShare(aging.overdue, aging.open),
      buckets: aging.buckets.map((bucket) => ({
        code: bucket.code,
        fromDays: bucket.fromDays,
        toDays: bucket.toDays,
        amount: formatCents(bucket.amount),
        installments: bucket.count,
      })),
      dataQuality,
      basis: basis(
        ['VALID_INSTALLMENTS', 'BY_DUE_DATE', 'TODAY_ROME', 'CREDIT_NOTES_SUBTRACTED', 'EUR_ONLY', 'MISSING_DOCUMENTS_INCLUDED'],
        `Rate valide (non rimosse, non stornate) non ancora pagate delle fatture ${issued ? 'emesse' : 'ricevute'}, solo in euro; le rate delle note di credito si sottraggono. Scaduto: scadenza prima di oggi a Roma (il giorno della scadenza non è scaduto). I documenti senza rate non hanno una scadenza e restano fuori; quelli con tutte le rate stornate non sono aperti.`,
        aging.count,
        eurItems.reduce((n, fact) => n + fact.missing, 0),
        excluded,
      ),
    };
    return { aging, response, unreliable, eurItems };
  };

  const timesOf = (direction: FinanceDirection) => {
    const current = averageDays(direction, trailing);
    const previous = averageDays(direction, previousTrailing);
    return {
      current,
      previous,
      response: { current: current.response, previous: previous.response, changeDays: averageDaysChange(current.result, previous.result) },
    };
  };

  /** Per controparte: da pagare (o incassare), scaduto, rate, scadenza più vecchia (tra tutte e tra le scadute). */
  const byCounterparty = (items: FinanceOpenInstallmentFact[]) => {
    const groups = new Map<string, { id: string; name: string; open: bigint; overdue: bigint; count: number; overdueCount: number; oldest: string | null; oldestOverdue: string | null }>();
    for (const fact of items) {
      const group = groups.get(fact.counterpartyId) ?? {
        id: fact.counterpartyId,
        name: fact.name,
        open: 0n,
        overdue: 0n,
        count: 0,
        overdueCount: 0,
        oldest: null,
        oldestOverdue: null,
      };
      const amount = signed(fact.documentType, fact.amount);
      group.open += amount;
      group.count += fact.count;
      if (fact.dueDate !== null) {
        if (group.oldest === null || fact.dueDate < group.oldest) group.oldest = fact.dueDate;
        if (fact.dueDate < today) {
          group.overdue += amount;
          group.overdueCount += fact.count;
          if (group.oldestOverdue === null || fact.dueDate < group.oldestOverdue) group.oldestOverdue = fact.dueDate;
        }
      }
      groups.set(fact.counterpartyId, group);
    }
    return [...groups.values()];
  };

  const issuedAging = agingOf('issued');
  const collection = timesOf('issued');
  const creditNotePaid = paid('issued', trailing).filter((fact) => isEur(fact.currency) && fact.documentType === 'credit_note');
  const receivablesBasis = issuedAging.response.basis;
  const creditNoteCount = creditNotePaid.reduce((n, fact) => n + fact.count, 0);
  if (creditNoteCount > 0) receivablesBasis.excluded.push({ code: 'CREDIT_NOTES', count: creditNoteCount, currency: null, amount: null });
  const receivables: FinanceReceivables = {
    ...issuedAging.response,
    collectionDays: collection.response,
    topOverdueClients: rankWithShares(
      byCounterparty(issuedAging.eurItems).map((group) => ({ ...group, amount: group.overdue })),
      issuedAging.aging.overdue,
      TOP_COUNTERPARTIES,
      byName,
    ).map(({ item }) => ({
      clientId: item.id,
      name: item.name,
      overdue: formatCents(item.overdue),
      installments: item.overdueCount,
      oldestDueDate: item.oldestOverdue ?? '',
      link: { list: 'invoices', query: { direction: 'issued', clientId: item.id } },
    })),
    links: {
      open: { list: 'deadlines', query: { view: 'open', kind: 'invoice_collection' } },
      overdue: { list: 'deadlines', query: { view: 'overdue', kind: 'invoice_collection' } },
    },
  };
  receivables.basis = {
    ...receivablesBasis,
    text: `${receivablesBasis.text} Tempo medio di incasso: media ponderata per importo dei giorni tra data del documento e data di pagamento delle rate pagate (note di credito escluse) negli ultimi ${TRAILING_MONTHS} mesi; con meno di ${MIN_PAID_INSTALLMENTS_FOR_AVERAGE} rate pagate non si mostra.`,
    codes: [...receivablesBasis.codes, 'BY_PAYMENT_DATE'],
  };

  const receivedAging = agingOf('received');
  const paymentTimes = timesOf('received');
  const dueSoonPeriod = windowFrom(today, PAYABLES_DUE_SOON_DAYS);
  const dueSoonItems = receivedAging.eurItems.filter((fact) => fact.dueDate !== null && inPeriod(fact.dueDate, dueSoonPeriod));
  const payables: FinancePayables = {
    ...receivedAging.response,
    dueSoon: {
      days: PAYABLES_DUE_SOON_DAYS,
      period: dueSoonPeriod,
      amount: formatCents(dueSoonItems.reduce((sum, fact) => sum + signed(fact.documentType, fact.amount), 0n)),
      installments: dueSoonItems.reduce((n, fact) => n + fact.count, 0),
    },
    paymentDays: paymentTimes.response,
    topSuppliers: rankWithShares(
      byCounterparty(receivedAging.eurItems).map((group) => ({ ...group, amount: group.open })),
      receivedAging.aging.open,
      TOP_COUNTERPARTIES,
      byName,
    ).map(({ item }) => ({
      supplierId: item.id,
      name: item.name,
      open: formatCents(item.open),
      overdue: formatCents(item.overdue),
      installments: item.count,
      oldestDueDate: item.oldest,
      link: { list: 'invoices', query: { direction: 'received', supplierId: item.id } },
    })),
    links: {
      open: { list: 'deadlines', query: { view: 'open', kind: 'supplier_payment' } },
      overdue: { list: 'deadlines', query: { view: 'overdue', kind: 'supplier_payment' } },
    },
  };
  payables.basis = {
    ...payables.basis,
    text: `${payables.basis.text} In scadenza: entro ${PAYABLES_DUE_SOON_DAYS} giorni da oggi compreso. Tempo medio di pagamento: stessa regola del tempo medio di incasso.`,
    codes: [...payables.basis.codes, 'BY_PAYMENT_DATE'],
  };

  // -------------------------------------------------------------------------------------------------------------
  // 4. Cassa attesa
  // -------------------------------------------------------------------------------------------------------------
  // -------------------------------------------------------------------------------------------------------------
  // Provvigioni da pagare (prima della cassa: il da pagare è lo stesso numero delle uscite per provvigioni)
  // -------------------------------------------------------------------------------------------------------------
  const commissions = composeCommissions(commissionSummary, facts.openCommissionReviews);
  const commissionsPayable = cents(commissions.toPay.amount);
  const commissionRows = commissions.toPay.rows;

  const taxEur = facts.taxPayments.filter((fact) => isEur(fact.currency));
  const sumDue = (items: FinanceOpenInstallmentFact[], period: Period) => {
    let amount = 0n;
    let count = 0;
    for (const fact of items) {
      if (fact.dueDate === null || !inPeriod(fact.dueDate, period)) continue;
      amount += signed(fact.documentType, fact.amount);
      count += fact.count;
    }
    return { amount, count };
  };
  const taxDue = (period: Period) => {
    let amount = 0n;
    let count = 0;
    for (const fact of taxEur) {
      if (!fact.hasAmount || fact.dueOn === null || !inPeriod(fact.dueOn, period)) continue;
      amount += cents(fact.amount);
      count += fact.count;
    }
    return { amount, count };
  };
  const windows = CASH_WINDOWS_DAYS.map((days) => {
    const period = windowFrom(today, days);
    const inflows = sumDue(issuedAging.eurItems, period);
    const supplier = sumDue(receivedAging.eurItems, period);
    const tax = taxDue(period);
    const outflows = supplier.amount + tax.amount + commissionsPayable;
    return {
      days,
      period,
      inflows: inflows.amount,
      response: {
        days,
        period,
        inflows: formatCents(inflows.amount),
        inflowInstallments: inflows.count,
        outflows: {
          supplierInstallments: formatCents(supplier.amount),
          taxPayments: formatCents(tax.amount),
          commissions: formatCents(commissionsPayable),
          total: formatCents(outflows),
        },
        outflowInstallments: supplier.count,
        taxPaymentCount: tax.count,
        balance: formatCents(inflows.amount - outflows),
      },
      balance: inflows.amount - outflows,
    };
  });
  const taxOverdue = facts.taxPayments.filter((fact) => fact.dueOn !== null && fact.dueOn < today);
  const taxOverdueAmount = taxOverdue.filter((fact) => isEur(fact.currency) && fact.hasAmount).reduce((sum, fact) => sum + cents(fact.amount), 0n);
  const taxOverdueCount = taxOverdue.reduce((n, fact) => n + fact.count, 0);
  const taxToComplete = facts.taxPayments.filter((fact) => !fact.hasAmount || fact.dueOn === null).reduce((n, fact) => n + fact.count, 0);
  const cashExclusions = new CurrencyExclusions();
  for (const fact of facts.openInstallments) cashExclusions.add(fact.currency, fact.count);
  for (const fact of facts.taxPayments) cashExclusions.add(fact.currency, fact.count);
  for (const group of commissionSummary) cashExclusions.add(group.item.currency, group.payableRows);
  for (const fact of facts.withoutInstallments) cashExclusions.add(fact.currency, fact.count);
  const cashExcluded: FinanceExclusion[] = [...cashExclusions.list()];
  if (taxToComplete > 0) cashExcluded.push({ code: 'TAX_PAYMENT_TO_COMPLETE', count: taxToComplete, currency: null, amount: null });
  const withoutInstallmentsEur = facts.withoutInstallments.filter((fact) => isEur(fact.currency)).reduce((n, fact) => n + fact.count, 0);
  if (withoutInstallmentsEur > 0) cashExcluded.push({ code: 'NO_VALID_INSTALLMENTS', count: withoutInstallmentsEur, currency: null, amount: null });
  const lastWindow = windows[windows.length - 1];
  const countedInWindows =
    (lastWindow?.response.inflowInstallments ?? 0) + (lastWindow?.response.outflowInstallments ?? 0) + (lastWindow?.response.taxPaymentCount ?? 0) + commissionRows;
  const cashOutlook: FinanceCashOutlook = {
    windows: windows.map((window) => window.response),
    alreadyOverdue: {
      receivables: receivables.overdue,
      receivableInstallments: receivables.overdueInstallments,
      payables: payables.overdue,
      payableInstallments: payables.overdueInstallments,
      taxPayments: formatCents(taxOverdueAmount),
      taxPaymentCount: taxOverdueCount,
    },
    taxPaymentsToComplete: { count: taxToComplete, link: { list: 'tax_payments', query: { status: 'draft' } } },
    commissionsPayable: { amount: commissions.toPay.amount, rows: commissionRows, link: commissions.toPay.link },
    disclaimer: FINANCE_CASH_DISCLAIMER,
    dataQuality: [...receivables.dataQuality, ...payables.dataQuality],
    links: {
      deadlines: { list: 'deadlines', query: { view: 'upcoming', from: today, to: windowFrom(today, CASH_WINDOWS_DAYS[CASH_WINDOWS_DAYS.length - 1] ?? 90).to } },
      taxPayments: { list: 'tax_payments', query: { status: 'to_pay' } },
    },
    basis: basis(
      ['NOT_BANK_BALANCE', 'VALID_INSTALLMENTS', 'BY_DUE_DATE', 'TODAY_ROME', 'CREDIT_NOTES_SUBTRACTED', 'EUR_ONLY', 'TAX_PAYMENTS_DRAFTS_INCLUDED', 'COMMISSIONS_PAYABLE_DUE_NOW', 'SUBSCRIPTIONS_EXCLUDED'],
      `Finestre cumulative da oggi compreso a oggi più ${CASH_WINDOWS_DAYS.join(', ')} giorni compresi. Entrate: rate valide non pagate delle fatture emesse in scadenza nella finestra. Uscite: rate valide non pagate delle ricevute, F24 non pagati e non annullati con importo e scadenza nella finestra (anche in bozza), provvigioni liquidabili non pagate (dovute da oggi, in ogni finestra). Ciò che è già scaduto è a parte. Gli abbonamenti non entrano: le loro fatture arrivano da Fatture in Cloud e sarebbero contate due volte. Solo euro. Non è un saldo di banca.`,
      countedInWindows,
      0,
      cashExcluded,
    ),
  };

  // -------------------------------------------------------------------------------------------------------------
  // 5. IVA (stima)
  // -------------------------------------------------------------------------------------------------------------
  const quarters = [1, 2, 3, 4].map((quarter) => {
    const totals = { issuedVat: 0n, receivedVat: 0n, issued: 0, received: 0 };
    for (let m = quarter * 3 - 2; m <= quarter * 3; m += 1) {
      const entry = monthly.get(monthKey(year, m));
      if (!entry || quarterOf(m) !== quarter) continue;
      totals.issuedVat += entry.issuedVat;
      totals.receivedVat += entry.receivedVat;
      totals.issued += entry.issued;
      totals.received += entry.received;
    }
    return { quarter, totals };
  });
  const vatTotal = quarters.reduce((sum, { totals }) => ({ issued: sum.issued + totals.issuedVat, received: sum.received + totals.receivedVat }), { issued: 0n, received: 0n });
  const vatEstimate: FinanceVatEstimate = {
    year,
    quarters: quarters.map(({ quarter, totals }) => ({
      quarter,
      period: quarterPeriod(year, quarter),
      status: quarterStatus(year, quarter, today),
      issuedVat: formatCents(totals.issuedVat),
      receivedVat: formatCents(totals.receivedVat),
      balance: formatCents(totals.issuedVat - totals.receivedVat),
      issuedDocuments: totals.issued,
      receivedDocuments: totals.received,
    })),
    total: { issuedVat: formatCents(vatTotal.issued), receivedVat: formatCents(vatTotal.received), balance: formatCents(vatTotal.issued - vatTotal.received) },
    disclaimer: FINANCE_VAT_DISCLAIMER,
    basis: basis(
      ['NOT_VAT_SETTLEMENT', 'VAT_AMOUNT', 'BY_ISSUE_DATE', 'CREDIT_NOTES_SUBTRACTED', 'EUR_ONLY', 'MISSING_DOCUMENTS_INCLUDED'],
      "IVA delle fatture emesse meno IVA delle fatture ricevute per trimestre, per data del documento, note di credito sottratte, solo in euro. È una stima indicativa, non la liquidazione: non considera detraibilità, regimi speciali, split payment, reverse charge, acconti né versamenti.",
      chosenYear.issued + chosenYear.received,
      chosenYear.missing,
      yearExclusions(year),
    ),
  };

  // -------------------------------------------------------------------------------------------------------------
  // 6. Concentrazione
  // -------------------------------------------------------------------------------------------------------------
  const concentrationSide = (direction: FinanceDirection): { side: FinanceConcentrationSide; total: bigint; top: { clientId: string; amount: bigint } | null } => {
    const groups = new Map<string, { id: string; name: string; amount: bigint; documents: number }>();
    const all = new Set<string>();
    for (const fact of facts.counterparties) {
      if (fact.direction !== direction) continue;
      all.add(fact.counterpartyId);
      if (!isEur(fact.currency)) continue;
      const group = groups.get(fact.counterpartyId) ?? { id: fact.counterpartyId, name: fact.name, amount: 0n, documents: 0 };
      group.amount += signed(fact.documentType, fact.net);
      group.documents += fact.count;
      groups.set(fact.counterpartyId, group);
    }
    const total = [...groups.values()].reduce((sum, group) => sum + group.amount, 0n);
    const ranked = rankWithShares([...groups.values()], total, TOP_COUNTERPARTIES, byName);
    const first = ranked[0];
    return {
      total,
      top: first ? { clientId: first.item.id, amount: first.item.amount } : null,
      side: {
        total: formatCents(total),
        counterparties: all.size,
        top: ranked.map(({ item, share, cumulativeShare }) => ({
          id: item.id,
          name: item.name,
          amount: formatCents(item.amount),
          share,
          cumulativeShare,
          documents: item.documents,
          link: {
            list: 'invoices',
            query: { direction, [direction === 'issued' ? 'clientId' : 'supplierId']: item.id, from: yearPeriod.from, to: yearPeriod.to },
          } satisfies FinanceLink,
        })),
      },
    };
  };
  const clientsSide = concentrationSide('issued');
  const suppliersSide = concentrationSide('received');
  const concentration: FinanceConcentration = {
    year,
    period: yearPeriod,
    clients: clientsSide.side,
    suppliers: suppliersSide.side,
    basis: basis(
      ['NET_AMOUNT', 'BY_ISSUE_DATE', 'CREDIT_NOTES_SUBTRACTED', 'EUR_ONLY', 'MISSING_DOCUMENTS_INCLUDED'],
      "Imponibile dell'anno per cliente (emesse) e per fornitore (ricevute), note di credito sottratte, solo in euro; quota sul totale dell'anno e quota cumulata dei primi. Il numero di clienti e fornitori conta chi ha almeno un documento nell'anno, in qualsiasi valuta.",
      chosenYear.issued + chosenYear.received,
      chosenYear.missing,
      yearExclusions(year),
    ),
  };

  // -------------------------------------------------------------------------------------------------------------
  // 7. Ricorrente
  // -------------------------------------------------------------------------------------------------------------
  const recurringExclusions = new CurrencyExclusions();
  const renewalPassed = { count: 0 };
  const recurringSide = (direction: 'sold' | 'purchased'): { side: FinanceRecurringSide; annual: bigint; monthly: bigint } => {
    const rows = facts.subscriptions.filter((fact) => fact.direction === direction);
    const active = rows.filter((fact) => fact.status === 'active');
    for (const fact of active) recurringExclusions.add(fact.currency, fact.count);
    const activeEur = active.filter((fact) => isEur(fact.currency));
    renewalPassed.count += activeEur.filter((fact) => fact.nextRenewalOn < today).reduce((n, fact) => n + fact.count, 0);
    const byPeriod = SUBSCRIPTION_PERIODS.map((period) => {
      const items = activeEur.filter((fact) => fact.period === period);
      const periodAmount = items.reduce((sum, fact) => sum + cents(fact.amount), 0n);
      return { period, count: items.reduce((n, fact) => n + fact.count, 0), periodAmount, annual: annualAmount(periodAmount, period) };
    }).filter((item) => item.count > 0);
    const annual = byPeriod.reduce((sum, item) => sum + item.annual, 0n);
    const monthlyAmount = monthlyFromAnnual(annual);
    return {
      annual,
      monthly: monthlyAmount,
      side: {
        active: activeEur.reduce((n, fact) => n + fact.count, 0),
        monthly: formatCents(monthlyAmount),
        annual: formatCents(annual),
        byPeriod: byPeriod.map((item) => ({ period: item.period, count: item.count, periodAmount: formatCents(item.periodAmount), annual: formatCents(item.annual) })),
        suspended: rows.filter((fact) => fact.status === 'suspended').reduce((n, fact) => n + fact.count, 0),
        link: { list: 'subscriptions', query: { direction, status: 'active' } },
      },
    };
  };
  const sold = recurringSide('sold');
  const purchased = recurringSide('purchased');
  const renewalsIn = (direction: 'sold' | 'purchased', period: Period) => {
    const items = facts.subscriptions.filter(
      (fact) => fact.direction === direction && fact.status === 'active' && isEur(fact.currency) && inPeriod(fact.nextRenewalOn, period),
    );
    return { count: items.reduce((n, fact) => n + fact.count, 0), amount: items.reduce((sum, fact) => sum + cents(fact.amount), 0n) };
  };
  const renewals = RENEWAL_WINDOWS_DAYS.map((days) => {
    const period = windowFrom(today, days);
    const soldRenewals = renewalsIn('sold', period);
    const purchasedRenewals = renewalsIn('purchased', period);
    return {
      days,
      period,
      purchasedRaw: purchasedRenewals,
      response: {
        days,
        period,
        sold: { count: soldRenewals.count, amount: formatCents(soldRenewals.amount) },
        purchased: { count: purchasedRenewals.count, amount: formatCents(purchasedRenewals.amount) },
      },
    };
  });
  const recurringExcluded: FinanceExclusion[] = [...recurringExclusions.list()];
  if (renewalPassed.count > 0) recurringExcluded.push({ code: 'RENEWAL_DATE_PASSED', count: renewalPassed.count, currency: null, amount: null });
  const recurring: FinanceRecurring = {
    sold: sold.side,
    purchased: purchased.side,
    difference: { monthly: formatCents(sold.monthly - purchased.monthly), annual: formatCents(sold.annual - purchased.annual) },
    renewals: renewals.map((window) => window.response),
    basis: basis(
      ['ACTIVE_SUBSCRIPTIONS', 'ANNUALIZED', 'EUR_ONLY', 'TODAY_ROME'],
      "Abbonamenti attivi in euro: annuo = importo del periodo × 12 (mensile), × 4 (trimestrale), × 2 (semestrale), × 1 (annuale); mensile = annuo ÷ 12 arrotondato al centesimo. La differenza mensile è tra i mensili mostrati. Rinnovi in arrivo: data del prossimo rinnovo da oggi compreso entro 30 e 60 giorni, con l'importo di un periodo. Sospesi e disdetti non entrano negli importi.",
      sold.side.active + purchased.side.active,
      0,
      recurringExcluded,
    ),
  };

  // -------------------------------------------------------------------------------------------------------------
  // 8. Vendite in arrivo
  // -------------------------------------------------------------------------------------------------------------
  const pipelineExclusions = new CurrencyExclusions();
  const openOpportunities = facts.opportunities.filter((fact) => fact.stage === 'open' || fact.stage === 'proposal');
  for (const fact of openOpportunities) pipelineExclusions.add(fact.currency, fact.valued);
  const closedIn = (stage: 'won' | 'lost') =>
    facts.opportunities.filter((fact) => fact.stage === stage && fact.closedOn !== null && inPeriod(fact.closedOn, trailing));
  const summarize = (items: typeof facts.opportunities) => ({
    count: items.reduce((n, fact) => n + fact.count, 0),
    value: items.filter((fact) => isEur(fact.currency)).reduce((sum, fact) => sum + cents(fact.value), 0n),
  });
  const won = summarize(closedIn('won'));
  const lost = summarize(closedIn('lost'));
  for (const fact of [...closedIn('won'), ...closedIn('lost')]) pipelineExclusions.add(fact.currency, fact.valued);
  const openSummary = summarize(openOpportunities);
  const withoutValue = openOpportunities.reduce((n, fact) => n + fact.count - fact.valued, 0);
  const leadCount = (status: 'new' | 'qualifying') => facts.leads.filter((fact) => fact.status === status).reduce((n, fact) => n + fact.count, 0);
  const pipelineExcluded: FinanceExclusion[] = [...pipelineExclusions.list()];
  if (withoutValue > 0) pipelineExcluded.push({ code: 'NO_ESTIMATED_VALUE', count: withoutValue, currency: null, amount: null });
  const closedCount = won.count + lost.count;
  const pipeline: FinancePipeline = {
    open: { count: openSummary.count, value: formatCents(openSummary.value), withoutValue, link: { list: 'opportunities', query: { stage: 'open' } } },
    closed: {
      period: trailing,
      won: { count: won.count, value: formatCents(won.value) },
      lost: { count: lost.count, value: formatCents(lost.value) },
      winRate: closedCount === 0 ? { value: null, reason: 'NO_DATA' } : percentShare(BigInt(won.count), BigInt(closedCount)),
      links: { won: { list: 'opportunities', query: { stage: 'won' } }, lost: { list: 'opportunities', query: { stage: 'lost' } } },
    },
    leadsToQualify: {
      count: leadCount('new') + leadCount('qualifying'),
      new: leadCount('new'),
      qualifying: leadCount('qualifying'),
      link: { list: 'leads', query: { status: 'new' } },
    },
    basis: basis(
      ['ESTIMATED_VALUE', 'CLOSED_BY_LAST_UPDATE', 'EUR_ONLY', 'TODAY_ROME'],
      `Trattative aperte: fasi «aperta» e «proposta»; il valore è la somma dei valori stimati in euro, quelle senza valore si contano a parte. Chiuse: vinte e perse negli ultimi ${TRAILING_MONTHS} mesi, con la data dell'ultimo aggiornamento (una trattativa chiusa non si modifica più); la quota di vinte è per numero. Lead da qualificare: nuovi e in qualifica.`,
      openSummary.count + closedCount,
      0,
      pipelineExcluded,
    ),
  };

  // -------------------------------------------------------------------------------------------------------------
  // 9. Segnali
  // -------------------------------------------------------------------------------------------------------------
  const declineMonths = lastCompletedMonths(today, FINANCE_SIGNAL_THRESHOLDS.REVENUE_DECLINE.months);
  const declinePrevious = declineMonths.map((item) => ({ year: item.year - 1, month: item.month }));
  const revenueOf = (months: typeof declineMonths) => months.reduce((sum, item) => sum + (monthly.get(monthKey(item.year, item.month))?.revenue ?? 0n), 0n);
  const window30 = windows.find((window) => window.days === FINANCE_SIGNAL_THRESHOLDS.NEGATIVE_CASH_OUTLOOK.windowDays);
  const renewals30 = renewals.find((window) => window.days === FINANCE_SIGNAL_THRESHOLDS.PURCHASED_RENEWALS_SOON.windowDays);
  const evaluation = evaluateFinanceSignals({
    today,
    receivables: {
      open: issuedAging.aging.open,
      count: issuedAging.aging.count,
      overdue: issuedAging.aging.overdue,
      overdueCountAllCurrencies: overdueAllCurrencies('issued'),
      paidRecentCountAllCurrencies: paidRecentAllCurrencies('issued'),
    },
    payablesReliable: !receivedAging.unreliable,
    collection: { current: collection.current.result, previous: collection.previous.result, period: trailing },
    concentration: { period: yearPeriod, total: clientsSide.total, clients: clientsSide.side.counterparties, top: clientsSide.top },
    growth: {
      future: comparable.future,
      period: comparablePeriods?.current ?? yearPeriod,
      previousPeriod: comparablePeriods?.previous ?? { from: `${year - 1}-01-01`, to: `${year - 1}-12-31` },
      previousDocuments: comparablePrevious.issued + comparablePrevious.received,
      revenue: { current: comparableCurrent.revenue, previous: comparablePrevious.revenue },
      costs: { current: comparableCurrent.costs, previous: comparablePrevious.costs },
      year,
    },
    cash30: { balance: window30?.balance ?? 0n, period: window30?.period ?? windowFrom(today, 30) },
    revenueDecline: {
      current: revenueOf(declineMonths),
      previous: revenueOf(declinePrevious),
      period: monthsPeriod(declineMonths),
      previousPeriod: monthsPeriod(declinePrevious),
    },
    purchasedRenewals: {
      count: renewals30?.purchasedRaw.count ?? 0,
      amount: renewals30?.purchasedRaw.amount ?? 0n,
      period: renewals30?.period ?? windowFrom(today, 30),
    },
    payables: {
      supplierOverdue: receivedAging.aging.overdue,
      supplierOverdueCount: receivedAging.aging.overdueCount,
      taxOverdueCount,
      taxOverdueAmount,
    },
  });

  return {
    generatedAt: context.generatedAt,
    today,
    year,
    currentYear,
    currency: 'EUR',
    trend,
    receivables,
    payables,
    cashOutlook,
    commissions,
    vatEstimate,
    concentration,
    recurring,
    pipeline,
    signals: evaluation.signals,
    notEvaluated: evaluation.notEvaluated,
    evaluated: evaluation.evaluated,
    thresholds: financeThresholds(),
  };
}

/**
 * Blocco delle provvigioni dal riepilogo per agente: solo le voci in euro (le altre valute contate a parte), per ogni
 * agente da pagare e da restituire con `commissionAgentDebt`; i totali sommano le voci degli agenti senza compensarle.
 */
export function composeCommissions(summary: readonly CommissionSummaryGroup[], openReviews: number): FinanceCommissions {
  const exclusions = new CurrencyExclusions();
  for (const group of summary) exclusions.add(group.item.currency, group.item.rows);
  const agents = summary
    .filter((group) => isEur(group.item.currency))
    .map((group) => {
      const { item } = group;
      const debt = commissionAgentDebt({ payable: cents(item.payable), pending: cents(item.pending), residual: cents(item.residual) });
      return {
        debt,
        pending: cents(item.pending),
        response: {
          supplierId: item.supplierId,
          name: item.supplierName,
          accrued: item.accrued,
          reversed: item.reversed,
          paid: item.paid,
          payable: item.payable,
          pending: item.pending,
          residual: item.residual,
          toPay: formatCents(debt.toPay),
          toRecover: formatCents(debt.toRecover),
          rows: item.rows,
          payableRows: group.payableRows,
          pendingRows: group.pendingRows,
          anomalies: item.anomalies,
          link: { list: 'commissions', query: { supplierId: item.supplierId } },
        } satisfies FinanceCommissionAgent,
        relevant: cents(item.accrued) !== 0n || cents(item.payable) !== 0n || cents(item.residual) !== 0n,
      };
    })
    .filter((agent) => agent.relevant);
  const sum = (list: typeof agents, pick: (agent: (typeof agents)[number]) => bigint) => list.reduce((total, agent) => total + pick(agent), 0n);
  // ordine: da pagare, poi da restituire (decrescenti), poi nome e id
  const ranked = [...agents].sort(
    (a, b) =>
      (a.debt.toPay === b.debt.toPay ? 0 : a.debt.toPay > b.debt.toPay ? -1 : 1) ||
      (a.debt.toRecover === b.debt.toRecover ? 0 : a.debt.toRecover > b.debt.toRecover ? -1 : 1) ||
      byName({ name: a.response.name, id: a.response.supplierId }, { name: b.response.name, id: b.response.supplierId }),
  );
  const shown = ranked.slice(0, TOP_COMMISSION_AGENTS);
  const others = ranked.slice(TOP_COMMISSION_AGENTS);
  const toPay = sum(agents, (agent) => agent.debt.toPay);
  const pending = sum(agents, (agent) => agent.pending);
  const toRecover = sum(agents, (agent) => agent.debt.toRecover);
  const payableRows = agents.reduce((n, agent) => n + agent.response.payableRows, 0);
  const pendingRows = agents.reduce((n, agent) => n + agent.response.pendingRows, 0);
  return {
    toPay: {
      amount: formatCents(toPay),
      rows: payableRows,
      agents: agents.filter((agent) => agent.debt.toPay > 0n).length,
      link: { list: 'commissions', query: { status: 'payable' } },
    },
    pending: {
      amount: formatCents(pending),
      rows: pendingRows,
      agents: agents.filter((agent) => agent.pending !== 0n).length,
      link: { list: 'commissions', query: { status: 'accrued' } },
    },
    toRecover: { amount: formatCents(toRecover), agents: agents.filter((agent) => agent.debt.toRecover > 0n).length },
    agents: shown.map((agent) => agent.response),
    otherAgents: {
      count: others.length,
      toPay: formatCents(sum(others, (agent) => agent.debt.toPay)),
      pending: formatCents(sum(others, (agent) => agent.pending)),
      toRecover: formatCents(sum(others, (agent) => agent.debt.toRecover)),
    },
    openReviews: { count: openReviews, link: { list: 'commission_reviews', query: { status: 'open' } } },
    anomalies: agents.reduce((n, agent) => n + agent.response.anomalies, 0),
    links: { commissions: { list: 'commissions', query: {} }, payments: { list: 'commission_payments', query: {} } },
    basis: basis(
      ['COMMISSIONS_SAME_AS_SUMMARY', 'COMMISSIONS_ACCRUED_NOT_PAYABLE', 'COMMISSIONS_NOT_COMPENSATED', 'COMMISSIONS_PAYABLE_DUE_NOW', 'EUR_ONLY'],
      "Stessi numeri del riepilogo per agente della pagina Provvigioni. Da pagare adesso: residuo delle righe liquidabili (maturato meno stornato meno pagato), agente per agente, sommando solo i residui positivi; è lo stesso importo che la cassa attesa conta tra le uscite, dovuto da oggi. Maturato non ancora pagabile: righe maturate che non sono ancora liquidabili (per esempio su una fattura non ancora incassata per intero, o sul valore di un contratto non ancora dichiarato liquidabile): non è un debito da saldare. Da restituire: somme già pagate a un agente e poi stornate; si mostrano a parte, non si sottraggono dal da pagare e non si compensano tra agenti. Gli esami delle note di credito ancora aperti possono cambiare il maturato. Il sistema non paga: registra i pagamenti già eseguiti. Solo euro.",
      agents.reduce((n, agent) => n + agent.response.rows, 0),
      0,
      exclusions.list(),
    ),
  };
}

/** Soglie in vigore, dalle costanti di `@iconweave/core`. */
export function financeThresholds(): FinanceThresholds {
  const t = FINANCE_SIGNAL_THRESHOLDS;
  return {
    minimumPaidInstallments: MIN_PAID_INSTALLMENTS_FOR_AVERAGE,
    cashWindowsDays: [...CASH_WINDOWS_DAYS],
    payablesDueSoonDays: PAYABLES_DUE_SOON_DAYS,
    renewalWindowsDays: [...RENEWAL_WINDOWS_DAYS],
    trailingMonths: TRAILING_MONTHS,
    signals: {
      OVERDUE_RECEIVABLES_HIGH: { ...t.OVERDUE_RECEIVABLES_HIGH },
      CLIENT_CONCENTRATION: { ...t.CLIENT_CONCENTRATION },
      COSTS_OUTPACING_REVENUE: { ...t.COSTS_OUTPACING_REVENUE },
      SLOW_COLLECTION: { ...t.SLOW_COLLECTION },
      NEGATIVE_CASH_OUTLOOK: { ...t.NEGATIVE_CASH_OUTLOOK },
      REVENUE_DECLINE: { ...t.REVENUE_DECLINE },
      PURCHASED_RENEWALS_SOON: { ...t.PURCHASED_RENEWALS_SOON },
      OVERDUE_PAYABLES: { ...t.OVERDUE_PAYABLES },
      PAYMENTS_NOT_RECORDED: { ...t.PAYMENTS_NOT_RECORDED },
    },
  };
}

/**
 * Cruscotto dell'amministrazione per un'azienda: fatti e riepilogo delle provvigioni nella stessa transazione di sola
 * lettura, poi la composizione pura. Unica strada per l'API (`GET /finance/dashboard`) e per il worker (numero dei
 * segnali nel riepilogo del mattino): stessi numeri per costruzione. Anno predefinito: quello in corso a Roma.
 */
export async function loadFinanceDashboard(
  db: Database,
  input: { organizationId: string; now: Date; year?: number },
): Promise<FinanceDashboardResponse> {
  const today = romeDate(input.now);
  const year = input.year ?? Number(today.slice(0, 4));
  const range = financeFactsRange(year, today);
  const { facts, commissions } = await db.transaction(
    async (tx) => ({
      facts: await readFinanceFacts(tx, input.organizationId, range),
      commissions: await readCommissionSummary(tx, input.organizationId),
    }),
    FINANCE_READ_TRANSACTION,
  );
  return composeFinanceDashboard(facts, { year, today, generatedAt: input.now.toISOString() }, commissions);
}
