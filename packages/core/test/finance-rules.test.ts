import { describe, expect, it } from 'vitest';
import {
  AGING_BUCKETS,
  type AverageDaysResult,
  ageInstallments,
  agingBucketOf,
  annualAmount,
  averageDaysChange,
  commissionAgentDebt,
  comparablePeriod,
  daysBetween,
  daysOverdue,
  evaluateFinanceSignals,
  FINANCE_SIGNAL_CODES,
  FINANCE_SIGNAL_THRESHOLDS,
  type FinanceSignalInput,
  formatTenths,
  lastCompletedMonths,
  monthlyFromAnnual,
  monthsPeriod,
  parseAmountCents,
  paymentsNotRecorded,
  percentChange,
  percentShare,
  percentTenths,
  previousTrailingPeriod,
  quarterOf,
  quarterPeriod,
  quarterStatus,
  rankWithShares,
  romeDate,
  TOP_COMMISSION_AGENTS,
  trailingPeriod,
  weightedAverageDays,
  windowFrom,
} from '../src/index.js';

// Regole del cruscotto dell'amministrazione: funzioni pure, centesimi interi, arrotondamento half-up dichiarato.

describe('importi e percentuali', () => {
  it('aggregati del database in centesimi, anche negativi e oltre le 12 cifre intere', () => {
    expect(parseAmountCents('0.10')).toBe(10n);
    expect(parseAmountCents('-49.70')).toBe(-4970n);
    expect(parseAmountCents('1234567890123456.99')).toBe(123456789012345699n);
    expect(parseAmountCents('5')).toBe(500n);
    expect(() => parseAmountCents('1,50')).toThrow(RangeError);
    expect(() => parseAmountCents('1.234')).toThrow(RangeError);
  });

  it('decimi di punto con arrotondamento half-up, anche sotto zero', () => {
    expect(formatTenths(123n)).toBe('12.3');
    expect(formatTenths(0n)).toBe('0.0');
    expect(formatTenths(-5n)).toBe('-0.5');
    // 1/8 = 12,5% esatto; 1/3 = 33,333…% ⇒ 33,3; 2/3 = 66,666…% ⇒ 66,7
    expect(percentTenths(1n, 8n)).toBe(125n);
    expect(percentTenths(1n, 3n)).toBe(333n);
    expect(percentTenths(2n, 3n)).toBe(667n);
    // 0,05% esatto ⇒ 0,1 (la metà va verso l'alto); −0,05% ⇒ −0,1 (si allontana dallo zero)
    expect(percentTenths(1n, 2000n)).toBe(1n);
    expect(percentTenths(-1n, 2000n)).toBe(-1n);
  });

  it('quota: null con motivo se il totale è zero o negativo', () => {
    expect(percentShare(20n, 100n)).toEqual({ value: '20.0', reason: null });
    expect(percentShare(5n, 0n)).toEqual({ value: null, reason: 'NON_POSITIVE_BASE' });
    expect(percentShare(5n, -10n)).toEqual({ value: null, reason: 'NON_POSITIVE_BASE' });
    // una nota di credito può rendere negativa la parte
    expect(percentShare(-10n, 100n)).toEqual({ value: '-10.0', reason: null });
  });

  it('variazione: null con motivo se la base è zero o negativa (mai un infinito)', () => {
    expect(percentChange(110n, 100n)).toEqual({ value: '10.0', reason: null });
    expect(percentChange(50n, 100n)).toEqual({ value: '-50.0', reason: null });
    expect(percentChange(100n, 0n)).toEqual({ value: null, reason: 'NON_POSITIVE_BASE' });
    expect(percentChange(100n, -40n)).toEqual({ value: null, reason: 'NON_POSITIVE_BASE' });
    expect(percentChange(0n, 300n)).toEqual({ value: '-100.0', reason: null });
  });
});

describe('date', () => {
  it('giorni tra due date in UTC, anche a cavallo del cambio d’ora di Roma', () => {
    expect(daysBetween('2026-03-28', '2026-03-30')).toBe(2); // ora legale dal 29 marzo
    expect(daysBetween('2026-10-24', '2026-10-26')).toBe(2); // ora solare dal 25 ottobre
    expect(daysBetween('2028-02-28', '2028-03-01')).toBe(2); // anno bisestile
    expect(daysBetween('2026-11-14', '2026-11-13')).toBe(-1);
  });

  it('oggi a Roma nel giorno del cambio d’ora', () => {
    // 29 marzo 2026: alle 01:00 UTC Roma passa da +1 a +2
    expect(romeDate(new Date('2026-03-28T22:59:59Z'))).toBe('2026-03-28');
    expect(romeDate(new Date('2026-03-28T23:00:00Z'))).toBe('2026-03-29');
    expect(romeDate(new Date('2026-03-29T21:59:59Z'))).toBe('2026-03-29');
    expect(romeDate(new Date('2026-03-29T22:00:00Z'))).toBe('2026-03-30');
    // 25 ottobre 2026: alle 01:00 UTC Roma torna a +1
    expect(romeDate(new Date('2026-10-24T21:59:59Z'))).toBe('2026-10-24');
    expect(romeDate(new Date('2026-10-24T22:00:00Z'))).toBe('2026-10-25');
    expect(romeDate(new Date('2026-10-25T22:59:59Z'))).toBe('2026-10-25');
    expect(romeDate(new Date('2026-10-25T23:00:00Z'))).toBe('2026-10-26');
    // capodanno: alle 23:30 UTC del 31 dicembre a Roma è già l'anno nuovo
    expect(romeDate(new Date('2026-12-31T23:30:00Z'))).toBe('2027-01-01');
  });

  it('periodo mobile di 12 mesi e quello precedente, contigui e senza sovrapposizioni', () => {
    expect(trailingPeriod('2026-11-14')).toEqual({ from: '2025-11-15', to: '2026-11-14' });
    expect(previousTrailingPeriod('2026-11-14')).toEqual({ from: '2024-11-15', to: '2025-11-14' });
    // 29 febbraio: dodici mesi prima è il 28 febbraio
    expect(trailingPeriod('2028-02-29')).toEqual({ from: '2027-03-01', to: '2028-02-29' });
    expect(trailingPeriod('2026-03-31')).toEqual({ from: '2025-04-01', to: '2026-03-31' });
  });

  it('finestre da oggi compreso all’ultimo giorno compreso', () => {
    expect(windowFrom('2026-11-14', 30)).toEqual({ from: '2026-11-14', to: '2026-12-14' });
    expect(windowFrom('2026-12-15', 30)).toEqual({ from: '2026-12-15', to: '2027-01-14' });
  });

  it('ultimi mesi conclusi, anche a gennaio', () => {
    expect(lastCompletedMonths('2026-11-14', 3)).toEqual([
      { year: 2026, month: 8 },
      { year: 2026, month: 9 },
      { year: 2026, month: 10 },
    ]);
    expect(lastCompletedMonths('2026-01-31', 3)).toEqual([
      { year: 2025, month: 10 },
      { year: 2025, month: 11 },
      { year: 2025, month: 12 },
    ]);
    expect(lastCompletedMonths('2026-02-01', 3)).toEqual([
      { year: 2025, month: 11 },
      { year: 2025, month: 12 },
      { year: 2026, month: 1 },
    ]);
    expect(monthsPeriod(lastCompletedMonths('2028-03-01', 3))).toEqual({ from: '2027-12-01', to: '2028-02-29' });
  });

  it('periodo confrontabile: anno in corso fino al mese corrente, passato intero, futuro nessuno', () => {
    expect(comparablePeriod(2026, '2026-11-14')).toEqual({ throughMonth: 11, partial: true, future: false });
    expect(comparablePeriod(2025, '2026-11-14')).toEqual({ throughMonth: 12, partial: false, future: false });
    expect(comparablePeriod(2027, '2026-11-14')).toEqual({ throughMonth: 0, partial: false, future: true });
    expect(comparablePeriod(2026, '2026-01-01')).toEqual({ throughMonth: 1, partial: true, future: false });
  });

  it('trimestri: l’ultimo giorno il trimestre è ancora parziale', () => {
    expect(quarterOf(1)).toBe(1);
    expect(quarterOf(3)).toBe(1);
    expect(quarterOf(4)).toBe(2);
    expect(quarterOf(12)).toBe(4);
    expect(quarterPeriod(2028, 1)).toEqual({ from: '2028-01-01', to: '2028-03-31' });
    expect(quarterPeriod(2026, 4)).toEqual({ from: '2026-10-01', to: '2026-12-31' });
    expect(quarterStatus(2026, 3, '2026-09-30')).toBe('partial');
    expect(quarterStatus(2026, 3, '2026-10-01')).toBe('closed');
    expect(quarterStatus(2026, 4, '2026-09-30')).toBe('future');
    expect(quarterStatus(2026, 4, '2026-10-01')).toBe('partial');
  });
});

describe('anzianità dello scaduto', () => {
  it('fasce ai bordi: il giorno della scadenza non è scaduto', () => {
    expect(agingBucketOf(0)).toBeNull();
    expect(agingBucketOf(-3)).toBeNull();
    expect(agingBucketOf(1)).toBe('days_1_30');
    expect(agingBucketOf(30)).toBe('days_1_30');
    expect(agingBucketOf(31)).toBe('days_31_60');
    expect(agingBucketOf(60)).toBe('days_31_60');
    expect(agingBucketOf(61)).toBe('days_61_90');
    expect(agingBucketOf(90)).toBe('days_61_90');
    expect(agingBucketOf(91)).toBe('days_over_90');
    expect(agingBucketOf(4000)).toBe('days_over_90');
    expect(AGING_BUCKETS.map((bucket) => bucket.code)).toEqual(['days_1_30', 'days_31_60', 'days_61_90', 'days_over_90']);
  });

  it('giorni di ritardo dalla data di oggi', () => {
    expect(daysOverdue('2026-11-14', '2026-11-14')).toBe(0);
    expect(daysOverdue('2026-11-13', '2026-11-14')).toBe(1);
    expect(daysOverdue('2026-10-15', '2026-11-14')).toBe(30);
    expect(daysOverdue('2026-10-14', '2026-11-14')).toBe(31);
  });

  it('totale, scaduto, non scaduto, senza scadenza e fasce; le note di credito con il segno meno', () => {
    const today = '2026-11-14';
    const result = ageInstallments(
      [
        { dueDate: '2026-11-14', amount: 10000n, count: 1 }, // oggi: non scaduto
        { dueDate: '2026-11-13', amount: 2000n, count: 2 }, // 1 giorno
        { dueDate: '2026-10-15', amount: 300n, count: 1 }, // 30 giorni
        { dueDate: '2026-10-14', amount: 400n, count: 1 }, // 31 giorni
        { dueDate: '2026-09-15', amount: 500n, count: 1 }, // 60 giorni
        { dueDate: '2026-09-14', amount: 600n, count: 1 }, // 61 giorni
        { dueDate: '2026-08-16', amount: 700n, count: 1 }, // 90 giorni
        { dueDate: '2026-08-15', amount: 800n, count: 1 }, // 91 giorni
        { dueDate: '2026-11-01', amount: -1000n, count: 1 }, // nota di credito scaduta: 13 giorni
        { dueDate: null, amount: 50n, count: 1 }, // senza scadenza
      ],
      today,
    );
    expect(result.open).toBe(10000n + 2000n + 300n + 400n + 500n + 600n + 700n + 800n - 1000n + 50n);
    expect(result.count).toBe(11);
    expect(result.overdue).toBe(2000n + 300n + 400n + 500n + 600n + 700n + 800n - 1000n);
    expect(result.overdueCount).toBe(9);
    expect(result.notOverdue).toBe(10050n);
    expect(result.open).toBe(result.overdue + result.notOverdue);
    expect(result.undated).toEqual({ amount: 50n, count: 1 });
    expect(result.buckets.map((bucket) => [bucket.code, bucket.amount, bucket.count])).toEqual([
      ['days_1_30', 2000n + 300n - 1000n, 4],
      ['days_31_60', 900n, 2],
      ['days_61_90', 1300n, 2],
      ['days_over_90', 800n, 1],
    ]);
  });

  it('nessuna rata: tutto zero, nessun errore', () => {
    const result = ageInstallments([], '2026-11-14');
    expect(result.open).toBe(0n);
    expect(result.buckets.every((bucket) => bucket.amount === 0n && bucket.count === 0)).toBe(true);
  });
});

describe('tempo medio ponderato', () => {
  const paid = (issueDate: string, paidOn: string, amount: bigint, count = 1) => ({ issueDate, paidOn, amount, count });

  it('media ponderata per importo, giorni interi half-up', () => {
    // 1000 € a 10 giorni e 3000 € a 50 giorni ⇒ (10·1000 + 50·3000) / 4000 = 40
    const result = weightedAverageDays(
      [paid('2026-01-01', '2026-01-11', 100000n, 2), paid('2026-01-01', '2026-02-20', 300000n, 3)],
      5,
    );
    expect(result.value).toBe(40);
    expect(result.count).toBe(5);
    expect(result.amount).toBe(400000n);
    // 1 € a 1 giorno e 1 € a 2 giorni ⇒ 1,5 ⇒ 2 (half-up)
    expect(weightedAverageDays([paid('2026-01-01', '2026-01-02', 100n), paid('2026-01-01', '2026-01-03', 100n)], 2).value).toBe(2);
    // 3 € a 1 giorno e 1 € a 3 giorni ⇒ 1,5 ⇒ 2; 1,49… ⇒ 1
    expect(weightedAverageDays([paid('2026-01-01', '2026-01-02', 300n), paid('2026-01-01', '2026-01-04', 100n)], 2).value).toBe(2);
    expect(weightedAverageDays([paid('2026-01-01', '2026-01-02', 301n), paid('2026-01-01', '2026-01-04', 100n)], 2).value).toBe(1);
  });

  it('meno rate della soglia minima ⇒ null con motivo, mai uno zero', () => {
    const result = weightedAverageDays([paid('2026-01-01', '2026-01-11', 100n, 4)], 5);
    expect(result).toMatchObject({ value: null, reason: 'INSUFFICIENT_DATA', count: 4 });
    expect(weightedAverageDays([], 5)).toMatchObject({ value: null, reason: 'INSUFFICIENT_DATA', count: 0 });
    expect(weightedAverageDays([paid('2026-01-01', '2026-01-11', 100n, 5)], 5)).toMatchObject({ value: 10, reason: null });
  });

  it('peso nullo (rate a importo zero) ⇒ null', () => {
    expect(weightedAverageDays([paid('2026-01-01', '2026-01-11', 0n, 6)], 5)).toMatchObject({ value: null, reason: 'INSUFFICIENT_DATA' });
  });

  it('pagamento anticipato: giorni negativi, com’è', () => {
    expect(weightedAverageDays([paid('2026-01-10', '2026-01-05', 100n, 5)], 5).value).toBe(-5);
  });

  it('differenza tra due medie dal valore esatto', () => {
    const current = weightedAverageDays([paid('2026-01-01', '2026-01-02', 100n, 5), paid('2026-01-01', '2026-01-03', 100n)], 5); // 1,5
    const previous = weightedAverageDays([paid('2025-01-01', '2025-01-02', 100n, 5)], 5); // 1
    expect(current.value).toBe(2);
    // 1,5 − 1 = 0,5 ⇒ 1 (non 2 − 1 sui valori arrotondati per caso)
    expect(averageDaysChange(current, previous)).toBe(1);
    const missing = weightedAverageDays([], 5);
    expect(averageDaysChange(current, missing)).toBeNull();
  });
});

describe('classifiche con quote', () => {
  it('primi per importo, pari merito per nome, quota cumulata dal valore esatto', () => {
    const items = [
      { name: 'Beta', amount: 1000n },
      { name: 'Alfa', amount: 1000n },
      { name: 'Gamma', amount: 1000n },
      { name: 'Delta', amount: 0n },
      { name: 'Nota', amount: -500n },
    ];
    const ranked = rankWithShares(items, 3000n, 2, (a, b) => a.name.localeCompare(b.name));
    expect(ranked.map((entry) => entry.item.name)).toEqual(['Alfa', 'Beta']);
    expect(ranked.map((entry) => entry.share.value)).toEqual(['33.3', '33.3']);
    // 2000/3000 = 66,67 ⇒ 66,7, non 33,3 + 33,3 = 66,6
    expect(ranked.map((entry) => entry.cumulativeShare.value)).toEqual(['33.3', '66.7']);
  });

  it('totale zero o negativo: classifica senza quote', () => {
    const ranked = rankWithShares([{ amount: 100n }], -50n, 5, () => 0);
    expect(ranked[0]?.share).toEqual({ value: null, reason: 'NON_POSITIVE_BASE' });
  });
});

describe('ricorrente', () => {
  it('periodicità riportate all’anno, mese dall’anno con arrotondamento half-up', () => {
    expect(annualAmount(10000n, 'monthly')).toBe(120000n);
    expect(annualAmount(10000n, 'quarterly')).toBe(40000n);
    expect(annualAmount(10000n, 'semiannual')).toBe(20000n);
    expect(annualAmount(10000n, 'yearly')).toBe(10000n);
    expect(monthlyFromAnnual(120000n)).toBe(10000n);
    // 100 € l'anno ⇒ 8,333… ⇒ 8,33; 1,00 € ⇒ 0,0833 ⇒ 0,08; 0,06 € ⇒ 0,005 ⇒ 0,01
    expect(monthlyFromAnnual(10000n)).toBe(833n);
    expect(monthlyFromAnnual(100n)).toBe(8n);
    expect(monthlyFromAnnual(6n)).toBe(1n);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Segnali
// ---------------------------------------------------------------------------------------------------------------

const TODAY = '2026-11-14';
const average = (value: number | null, count = 10): AverageDaysResult =>
  value === null
    ? { value: null, reason: 'INSUFFICIENT_DATA', count: 0, amount: 0n, numerator: 0n, denominator: 0n }
    : { value, reason: null, count, amount: 100n, numerator: BigInt(value) * 100n, denominator: 100n };

/** Un'azienda «sana»: nessun segnale scatta, ogni regola è valutata. */
function healthy(): FinanceSignalInput {
  return {
    today: TODAY,
    receivables: { open: 100000n, count: 10, overdue: 10000n, overdueCountAllCurrencies: 1, paidRecentCountAllCurrencies: 20 },
    payablesReliable: true,
    collection: { current: average(30), previous: average(30), period: trailingPeriod(TODAY) },
    concentration: { period: { from: '2026-01-01', to: '2026-12-31' }, total: 100000n, clients: 10, top: { clientId: 'c1', amount: 20000n } },
    growth: {
      future: false,
      period: { from: '2026-01-01', to: '2026-11-30' },
      previousPeriod: { from: '2025-01-01', to: '2025-11-30' },
      previousDocuments: 50,
      revenue: { current: 110000n, previous: 100000n },
      costs: { current: 110000n, previous: 100000n },
      year: 2026,
    },
    cash30: { balance: 0n, period: windowFrom(TODAY, 30) },
    revenueDecline: { current: 85000n, previous: 100000n, period: { from: '2026-08-01', to: '2026-10-31' }, previousPeriod: { from: '2025-08-01', to: '2025-10-31' } },
    purchasedRenewals: { count: 0, amount: 0n, period: windowFrom(TODAY, 30) },
    payables: { supplierOverdue: 0n, supplierOverdueCount: 0, taxOverdueCount: 0, taxOverdueAmount: 0n },
  };
}

const codes = (input: FinanceSignalInput) => evaluateFinanceSignals(input).signals.map((signal) => signal.code);
const signal = (input: FinanceSignalInput, code: string) => evaluateFinanceSignals(input).signals.find((item) => item.code === code);
const skipped = (input: FinanceSignalInput, code: string) => evaluateFinanceSignals(input).notEvaluated.find((item) => item.code === code);

describe('segnali', () => {
  it('azienda sana: nessun segnale, tutte le regole valutate, ognuna una volta sola', () => {
    const result = evaluateFinanceSignals(healthy());
    expect(result.signals).toEqual([]);
    expect(result.notEvaluated).toEqual([]);
    expect(result.evaluated).toEqual([...FINANCE_SIGNAL_CODES]);
  });

  it('azienda senza dati: nessun segnale, nessun errore; ciò che non si può valutare è dichiarato', () => {
    const empty: FinanceSignalInput = {
      ...healthy(),
      receivables: { open: 0n, count: 0, overdue: 0n, overdueCountAllCurrencies: 0, paidRecentCountAllCurrencies: 0 },
      collection: { current: average(null), previous: average(null), period: trailingPeriod(TODAY) },
      concentration: { period: { from: '2026-01-01', to: '2026-12-31' }, total: 0n, clients: 0, top: null },
      growth: { ...healthy().growth, previousDocuments: 0, revenue: { current: 0n, previous: 0n }, costs: { current: 0n, previous: 0n } },
      revenueDecline: { ...healthy().revenueDecline, current: 0n, previous: 0n },
    };
    const result = evaluateFinanceSignals(empty);
    expect(result.signals).toEqual([]);
    expect(result.notEvaluated.map((item) => [item.code, item.reason])).toEqual([
      ['OVERDUE_RECEIVABLES_HIGH', 'NO_DATA'],
      ['CLIENT_CONCENTRATION', 'NO_DATA'],
      ['COSTS_OUTPACING_REVENUE', 'NO_PREVIOUS_YEAR'],
      ['SLOW_COLLECTION', 'INSUFFICIENT_DATA'],
      ['REVENUE_DECLINE', 'NON_POSITIVE_BASE'],
    ]);
    // ogni codice è valutato oppure non valutato, mai entrambi, mai nessuno
    const all = [...result.evaluated, ...result.notEvaluated.map((item) => item.code)].sort();
    expect(all).toEqual([...FINANCE_SIGNAL_CODES].sort());
  });

  it('OVERDUE_RECEIVABLES_HIGH: 20% esatto no, appena sopra attenzione; 40% esatto attenzione, sopra allarme', () => {
    const at = (overdue: bigint) => ({ ...healthy(), receivables: { ...healthy().receivables, open: 100000n, overdue } });
    expect(signal(at(20000n), 'OVERDUE_RECEIVABLES_HIGH')).toBeUndefined();
    expect(signal(at(20001n), 'OVERDUE_RECEIVABLES_HIGH')).toMatchObject({
      severity: 'attention',
      measured: { unit: 'percent', value: '20.0' }, // 20,001% mostrato con una cifra
      threshold: { unit: 'percent', value: '20.0' },
    });
    expect(signal(at(40000n), 'OVERDUE_RECEIVABLES_HIGH')?.severity).toBe('attention');
    expect(signal(at(40001n), 'OVERDUE_RECEIVABLES_HIGH')).toMatchObject({ severity: 'warning', threshold: { value: '40.0' } });
    expect(skipped({ ...at(0n), receivables: { ...at(0n).receivables, open: -10n } }, 'OVERDUE_RECEIVABLES_HIGH')?.reason).toBe('NON_POSITIVE_BASE');
  });

  it('CLIENT_CONCENTRATION: soglie strette; con meno di 3 clienti scatta e lo dichiara', () => {
    const at = (amount: bigint, clients = 10) => ({
      ...healthy(),
      concentration: { ...healthy().concentration, clients, top: { clientId: 'c1', amount } },
    });
    expect(signal(at(30000n), 'CLIENT_CONCENTRATION')).toBeUndefined();
    expect(signal(at(30001n), 'CLIENT_CONCENTRATION')).toMatchObject({ severity: 'attention', note: null });
    expect(signal(at(50000n), 'CLIENT_CONCENTRATION')?.severity).toBe('attention');
    const one = signal(at(100000n, 1), 'CLIENT_CONCENTRATION');
    expect(one).toMatchObject({ severity: 'warning', note: 'FEW_CLIENTS', measured: { value: '100.0' } });
    expect(one?.links[0]).toEqual({ list: 'invoices', query: { direction: 'issued', clientId: 'c1', from: '2026-01-01', to: '2026-12-31' } });
    expect(signal(at(60000n, 3), 'CLIENT_CONCENTRATION')?.note).toBeNull();
    expect(signal(at(60000n, 2), 'CLIENT_CONCENTRATION')?.note).toBe('FEW_CLIENTS');
    expect(skipped({ ...at(10n), concentration: { ...at(10n).concentration, total: 0n } }, 'CLIENT_CONCENTRATION')?.reason).toBe('NON_POSITIVE_BASE');
  });

  it('COSTS_OUTPACING_REVENUE: oltre 10 punti esatti; non valutato senza anno precedente o con base zero', () => {
    const at = (costs: bigint, revenue = 110000n) => ({
      ...healthy(),
      growth: { ...healthy().growth, revenue: { current: revenue, previous: 100000n }, costs: { current: costs, previous: 100000n } },
    });
    // ricavi +10%, costi +20%: 10 punti esatti ⇒ no
    expect(signal(at(120000n), 'COSTS_OUTPACING_REVENUE')).toBeUndefined();
    expect(signal(at(120001n), 'COSTS_OUTPACING_REVENUE')).toMatchObject({ measured: { unit: 'points', value: '10.0' }, threshold: { value: '10.0' } });
    // ricavi −5%, costi +6%: 11 punti
    expect(signal(at(106000n, 95000n), 'COSTS_OUTPACING_REVENUE')?.measured).toEqual({ unit: 'points', value: '11.0' });
    expect(skipped({ ...at(1n), growth: { ...at(1n).growth, previousDocuments: 0 } }, 'COSTS_OUTPACING_REVENUE')?.reason).toBe('NO_PREVIOUS_YEAR');
    expect(skipped({ ...at(1n), growth: { ...at(1n).growth, costs: { current: 5n, previous: 0n } } }, 'COSTS_OUTPACING_REVENUE')?.reason).toBe('NON_POSITIVE_BASE');
    expect(skipped({ ...at(1n), growth: { ...at(1n).growth, future: true } }, 'COSTS_OUTPACING_REVENUE')?.reason).toBe('FUTURE_PERIOD');
  });

  it('SLOW_COLLECTION: oltre 60 giorni, oppure peggiorato di oltre 15', () => {
    const at = (current: number | null, previous: number | null) => ({
      ...healthy(),
      collection: { current: average(current), previous: average(previous), period: trailingPeriod(TODAY) },
    });
    expect(signal(at(60, 60), 'SLOW_COLLECTION')).toBeUndefined();
    expect(signal(at(61, 61), 'SLOW_COLLECTION')).toMatchObject({ trigger: 'AVERAGE_DAYS', measured: { unit: 'days', value: 61 } });
    expect(signal(at(45, 30), 'SLOW_COLLECTION')).toBeUndefined(); // 15 esatti
    expect(signal(at(46, 30), 'SLOW_COLLECTION')).toMatchObject({ trigger: 'WORSENING_DAYS', measured: { value: 16 }, threshold: { value: 15 } });
    expect(signal(at(46, null), 'SLOW_COLLECTION')).toBeUndefined(); // niente confronto, sotto i 60
    expect(skipped(at(null, 30), 'SLOW_COLLECTION')?.reason).toBe('INSUFFICIENT_DATA');
  });

  it('NEGATIVE_CASH_OUTLOOK: zero no, un centesimo sotto zero allarme', () => {
    expect(signal(healthy(), 'NEGATIVE_CASH_OUTLOOK')).toBeUndefined();
    expect(signal({ ...healthy(), cash30: { ...healthy().cash30, balance: -1n } }, 'NEGATIVE_CASH_OUTLOOK')).toMatchObject({
      severity: 'warning',
      measured: { unit: 'amount', value: '-0.01', currency: 'EUR' },
      threshold: { unit: 'amount', value: '0.00' },
    });
  });

  it('REVENUE_DECLINE: oltre il 15% esatto; base zero non valutata', () => {
    const at = (current: bigint, previous = 100000n) => ({ ...healthy(), revenueDecline: { ...healthy().revenueDecline, current, previous } });
    expect(signal(at(85000n), 'REVENUE_DECLINE')).toBeUndefined();
    expect(signal(at(84999n), 'REVENUE_DECLINE')).toMatchObject({ measured: { unit: 'percent', value: '-15.0' }, threshold: { value: '-15.0' } });
    expect(signal(at(-100n), 'REVENUE_DECLINE')?.measured).toEqual({ unit: 'percent', value: '-100.1' });
    expect(skipped(at(500n, 0n), 'REVENUE_DECLINE')?.reason).toBe('NON_POSITIVE_BASE');
  });

  it('PURCHASED_RENEWALS_SOON: basta un rinnovo entro 30 giorni', () => {
    expect(signal({ ...healthy(), purchasedRenewals: { ...healthy().purchasedRenewals, count: 1, amount: 100n } }, 'PURCHASED_RENEWALS_SOON')).toMatchObject({
      severity: 'attention',
      measured: { unit: 'count', value: 1 },
    });
  });

  it('OVERDUE_PAYABLES: fornitori attenzione, F24 allarme (prevale); fornitori non valutati se i pagamenti non sono registrati', () => {
    const supplier = { ...healthy(), payables: { ...healthy().payables, supplierOverdue: 1n, supplierOverdueCount: 1 } };
    expect(signal(supplier, 'OVERDUE_PAYABLES')).toMatchObject({ severity: 'attention', trigger: 'SUPPLIER_OVERDUE', measured: { value: '0.01' } });
    const tax = { ...supplier, payables: { ...supplier.payables, taxOverdueCount: 2, taxOverdueAmount: 50000n } };
    expect(signal(tax, 'OVERDUE_PAYABLES')).toMatchObject({ severity: 'warning', trigger: 'TAX_PAYMENTS_OVERDUE', measured: { unit: 'count', value: 2 } });
    expect(evaluateFinanceSignals(tax).signals.filter((item) => item.code === 'OVERDUE_PAYABLES')).toHaveLength(1);
    expect(skipped({ ...supplier, payablesReliable: false }, 'OVERDUE_PAYABLES')?.reason).toBe('PAYMENTS_NOT_RECORDED');
    // l'F24 scaduto si segnala anche se i pagamenti ai fornitori non sono registrati
    expect(signal({ ...tax, payablesReliable: false }, 'OVERDUE_PAYABLES')?.trigger).toBe('TAX_PAYMENTS_OVERDUE');
  });

  it('PAYMENTS_NOT_RECORDED: rate scadute e nessun incasso in 12 mesi; scaduto e tempi non valutati', () => {
    expect(paymentsNotRecorded(0, 0)).toBe(false);
    expect(paymentsNotRecorded(3, 1)).toBe(false);
    expect(paymentsNotRecorded(3, 0)).toBe(true);
    const input: FinanceSignalInput = {
      ...healthy(),
      receivables: { open: 100000n, count: 10, overdue: 90000n, overdueCountAllCurrencies: 7, paidRecentCountAllCurrencies: 0 },
      collection: { current: average(null), previous: average(null), period: trailingPeriod(TODAY) },
    };
    const result = evaluateFinanceSignals(input);
    expect(result.signals.map((item) => item.code)).toEqual(['PAYMENTS_NOT_RECORDED']);
    expect(result.signals[0]).toMatchObject({ severity: 'attention', measured: { unit: 'count', value: 7 }, period: trailingPeriod(TODAY) });
    expect(skipped(input, 'OVERDUE_RECEIVABLES_HIGH')?.reason).toBe('PAYMENTS_NOT_RECORDED');
    expect(skipped(input, 'SLOW_COLLECTION')?.reason).toBe('PAYMENTS_NOT_RECORDED');
  });

  it('ordine: prima gli allarmi, poi le attenzioni, a parità nell’ordine dei codici', () => {
    const input: FinanceSignalInput = {
      ...healthy(),
      receivables: { ...healthy().receivables, overdue: 30000n },
      cash30: { ...healthy().cash30, balance: -100n },
      purchasedRenewals: { ...healthy().purchasedRenewals, count: 2 },
      concentration: { ...healthy().concentration, top: { clientId: 'c1', amount: 60000n } },
    };
    expect(codes(input)).toEqual(['CLIENT_CONCENTRATION', 'NEGATIVE_CASH_OUTLOOK', 'OVERDUE_RECEIVABLES_HIGH', 'PURCHASED_RENEWALS_SOON']);
  });

  it('le soglie sono costanti nominate (valori proposti)', () => {
    expect(FINANCE_SIGNAL_THRESHOLDS.OVERDUE_RECEIVABLES_HIGH).toEqual({ attentionPercent: 20, warningPercent: 40 });
    expect(FINANCE_SIGNAL_THRESHOLDS.CLIENT_CONCENTRATION).toEqual({ attentionPercent: 30, warningPercent: 50, fewClients: 3 });
    expect(FINANCE_SIGNAL_THRESHOLDS.SLOW_COLLECTION).toEqual({ attentionDays: 60, worseningDays: 15 });
    expect(FINANCE_SIGNAL_THRESHOLDS.REVENUE_DECLINE).toEqual({ declinePercent: 15, months: 3 });
  });
});

describe('provvigioni nel cruscotto: da pagare e da restituire dai totali del riepilogo', () => {
  const debt = (payable: bigint, pending: bigint, residual: bigint) => commissionAgentDebt({ payable, pending, residual });

  it('liquidabile positivo, nessuna riga pagata in eccesso ⇒ da pagare il liquidabile, niente da restituire', () => {
    // maturato 150, pagato 40: liquidabile 60, in attesa 50, residuo 110
    expect(debt(6000n, 5000n, 11000n)).toEqual({ toPay: 6000n, toRecover: 0n });
  });

  it('riga pagata e poi stornata ⇒ residuo negativo: tutto da restituire, nulla da pagare', () => {
    expect(debt(0n, 0n, -3000n)).toEqual({ toPay: 0n, toRecover: 3000n });
  });

  it('stesso agente con righe da pagare e righe pagate in eccesso: le due voci restano separate, non compensate', () => {
    // da pagare 20, pagato in eccesso 30: residuo −10 nel riepilogo
    expect(debt(2000n, 0n, -1000n)).toEqual({ toPay: 2000n, toRecover: 3000n });
  });

  it('liquidabile negativo (riga liquidabile pagata in parte e poi stornata oltre il resto) ⇒ da restituire, mai da pagare negativo', () => {
    expect(debt(-4000n, 0n, -4000n)).toEqual({ toPay: 0n, toRecover: 4000n });
  });

  it('tutto a zero ⇒ zero', () => {
    expect(debt(0n, 0n, 0n)).toEqual({ toPay: 0n, toRecover: 0n });
  });

  it('agenti mostrati nel cruscotto: un numero fisso', () => {
    expect(TOP_COMMISSION_AGENTS).toBe(10);
  });
});
