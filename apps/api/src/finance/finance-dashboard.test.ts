import { FINANCE_REASON_CODES as CONTRACT_REASONS, FINANCE_SIGNAL_CODES as CONTRACT_CODES } from '@iconweave/contracts';
import { FINANCE_REASON_CODES, FINANCE_SIGNAL_CODES } from '@iconweave/core';
import type { FinanceFacts } from '@iconweave/database';
import { describe, expect, it } from 'vitest';
import type { CommissionSummaryGroup } from '../commissions/commission-records.js';
import { composeCommissions, composeFinanceDashboard, financeFactsRange } from './finance-dashboard.js';

// Composizione del cruscotto dai fatti, senza database: segni, valute, periodi, motivi dei valori mancanti.

const emptyFacts = (): FinanceFacts => ({
  invoiceMonths: [],
  counterparties: [],
  openInstallments: [],
  withoutInstallments: [],
  paidInstallments: [],
  taxPayments: [],
  openCommissionReviews: 0,
  subscriptions: [],
  opportunities: [],
  leads: [],
});

const context = { year: 2026, today: '2026-11-14', generatedAt: '2026-11-14T08:00:00.000Z' };

describe('composizione del cruscotto', () => {
  it('codici dei segnali e dei motivi uguali tra regole pure e contratto dell’API', () => {
    expect([...CONTRACT_CODES]).toEqual([...FINANCE_SIGNAL_CODES]);
    expect([...CONTRACT_REASONS]).toEqual([...FINANCE_REASON_CODES]);
  });

  it('intervalli letti: due anni del confronto, mesi dei segnali, 24 mesi di pagamenti', () => {
    expect(financeFactsRange(2026, '2026-11-14')).toEqual({
      year: 2026,
      invoicesFrom: '2024-01-01',
      invoicesTo: '2026-12-31',
      paidFrom: '2024-11-15',
      paidTo: '2026-11-14',
    });
    expect(financeFactsRange(2019, '2026-11-14')).toMatchObject({ invoicesFrom: '2018-01-01', invoicesTo: '2026-12-31' });
    expect(financeFactsRange(2028, '2026-11-14')).toMatchObject({ invoicesFrom: '2024-01-01', invoicesTo: '2028-12-31' });
  });

  it('azienda senza dati: zeri e null con motivo, nessun segnale', () => {
    const body = composeFinanceDashboard(emptyFacts(), context, []);
    expect(body).toMatchObject({ today: '2026-11-14', year: 2026, currentYear: 2026, currency: 'EUR' });
    expect(body.trend.current.months).toHaveLength(12);
    expect(body.trend.comparable).toMatchObject({ throughMonth: 11, partial: true, future: false });
    expect(body.trend.comparable.change.revenue).toEqual({ value: null, reason: 'NON_POSITIVE_BASE' });
    expect(body.receivables).toMatchObject({ open: '0.00', overdue: '0.00', overdueShare: { value: null, reason: 'NON_POSITIVE_BASE' } });
    expect(body.receivables.collectionDays.current).toMatchObject({ value: null, reason: 'INSUFFICIENT_DATA', installments: 0 });
    expect(body.cashOutlook.windows.map((window) => [window.days, window.balance])).toEqual([
      [30, '0.00'],
      [60, '0.00'],
      [90, '0.00'],
    ]);
    expect(body.vatEstimate.quarters.map((quarter) => quarter.status)).toEqual(['closed', 'closed', 'closed', 'partial']);
    expect(body.pipeline.closed.winRate).toEqual({ value: null, reason: 'NO_DATA' });
    expect(body.recurring.sold).toMatchObject({ active: 0, monthly: '0.00', annual: '0.00', byPeriod: [] });
    expect(body.signals).toEqual([]);
    expect([...body.evaluated, ...body.notEvaluated.map((item) => item.code)].sort()).toEqual([...FINANCE_SIGNAL_CODES].sort());
  });

  it('anno futuro: nessun periodo confrontabile, variazioni null con FUTURE_PERIOD', () => {
    const body = composeFinanceDashboard(emptyFacts(), { ...context, year: 2027 }, []);
    expect(body.trend.comparable).toMatchObject({ future: true, period: null, previousPeriod: null });
    expect(body.trend.comparable.change.costs).toEqual({ value: null, reason: 'FUTURE_PERIOD' });
    expect(body.vatEstimate.quarters.every((quarter) => quarter.status === 'future')).toBe(true);
    expect(body.notEvaluated.find((item) => item.code === 'COSTS_OUTPACING_REVENUE')?.reason).toBe('FUTURE_PERIOD');
  });

  it('note di credito sottratte, altre valute contate a parte, documenti non più presenti dichiarati', () => {
    const facts = emptyFacts();
    facts.invoiceMonths.push(
      { direction: 'issued', year: 2026, month: 3, currency: 'EUR', documentType: 'invoice', count: 2, missing: 1, net: '1000.10', vat: '220.02' },
      { direction: 'issued', year: 2026, month: 3, currency: 'EUR', documentType: 'credit_note', count: 1, missing: 0, net: '100.00', vat: '22.00' },
      { direction: 'issued', year: 2026, month: 3, currency: 'USD', documentType: 'invoice', count: 4, missing: 0, net: '9999.00', vat: '0.00' },
      { direction: 'received', year: 2026, month: 3, currency: 'EUR', documentType: 'invoice', count: 1, missing: 0, net: '0.20', vat: '0.04' },
      { direction: 'issued', year: 2025, month: 3, currency: 'EUR', documentType: 'invoice', count: 1, missing: 0, net: '500.00', vat: '110.00' },
    );
    const body = composeFinanceDashboard(facts, context, []);
    expect(body.trend.current.months[2]).toEqual({
      month: 3,
      revenue: '900.10',
      costs: '0.20',
      margin: '899.90',
      issuedDocuments: 3,
      receivedDocuments: 1,
    });
    expect(body.trend.comparable.change.revenue).toEqual({ value: '80.0', reason: null });
    expect(body.trend.basis.excluded).toEqual([{ code: 'OTHER_CURRENCY', count: 4, currency: 'USD', amount: null }]);
    expect(body.trend.basis).toMatchObject({ counted: 5, missingDocuments: 1 });
    expect(body.vatEstimate.quarters[0]).toMatchObject({ issuedVat: '198.02', receivedVat: '0.04', balance: '197.98', status: 'closed' });
  });
});

// Blocco delle provvigioni dal riepilogo per agente (senza database): totali senza compensazioni, valute a parte,
// primi agenti per da pagare e gli altri contati con i loro importi, coerenza con la cassa attesa.
const group = (name: string, totals: Partial<CommissionSummaryGroup['item']> & { payableRows?: number; pendingRows?: number }): CommissionSummaryGroup => {
  const { payableRows = 0, pendingRows = 0, ...item } = totals;
  return {
    item: {
      supplierId: `id-${name}`,
      supplierName: name,
      currency: 'EUR',
      accrued: '0.00',
      reversed: '0.00',
      paid: '0.00',
      payable: '0.00',
      pending: '0.00',
      residual: '0.00',
      rows: payableRows + pendingRows,
      anomalies: 0,
      ...item,
    },
    payableRows,
    pendingRows,
  };
};

describe('provvigioni nel cruscotto (composizione)', () => {
  it('nessuna provvigione ⇒ blocco a zero, senza agenti, e cassa attesa senza provvigioni', () => {
    const block = composeCommissions([], 0);
    expect(block).toMatchObject({
      toPay: { amount: '0.00', rows: 0, agents: 0, link: { list: 'commissions', query: { status: 'payable' } } },
      pending: { amount: '0.00', rows: 0, agents: 0 },
      toRecover: { amount: '0.00', agents: 0 },
      agents: [],
      otherAgents: { count: 0, toPay: '0.00', pending: '0.00', toRecover: '0.00' },
      openReviews: { count: 0, link: { list: 'commission_reviews', query: { status: 'open' } } },
      links: { commissions: { list: 'commissions', query: {} }, payments: { list: 'commission_payments', query: {} } },
    });
    const body = composeFinanceDashboard(emptyFacts(), context, []);
    expect(body.commissions.toPay.amount).toBe('0.00');
    expect(body.cashOutlook.commissionsPayable).toMatchObject({ amount: '0.00', rows: 0 });
  });

  it('residuo negativo di un agente: da restituire a parte, mai sottratto dal da pagare degli altri', () => {
    const summary = [
      group('Alfa', { accrued: '150.00', paid: '40.00', payable: '60.00', pending: '50.00', residual: '110.00', payableRows: 1, pendingRows: 1 }),
      group('Beta', { accrued: '100.00', reversed: '30.00', paid: '100.00', residual: '-30.00', rows: 1 }),
    ];
    const block = composeCommissions(summary, 2);
    expect(block.toPay).toMatchObject({ amount: '60.00', rows: 1, agents: 1 });
    expect(block.pending).toMatchObject({ amount: '50.00', rows: 1, agents: 1 });
    expect(block.toRecover).toEqual({ amount: '30.00', agents: 1 });
    expect(block.agents.map((agent) => [agent.name, agent.toPay, agent.toRecover, agent.residual])).toEqual([
      ['Alfa', '60.00', '0.00', '110.00'],
      ['Beta', '0.00', '30.00', '-30.00'],
    ]);
    expect(block.openReviews.count).toBe(2);
    expect(block.agents[0]?.link).toEqual({ list: 'commissions', query: { supplierId: 'id-Alfa' } });
    // la cassa attesa usa lo stesso numero, una volta sola
    const body = composeFinanceDashboard(emptyFacts(), context, summary);
    expect(body.cashOutlook.commissionsPayable).toEqual({ amount: '60.00', rows: 1, link: block.toPay.link });
    expect(body.cashOutlook.windows.map((window) => window.outflows.commissions)).toEqual(['60.00', '60.00', '60.00']);
    expect(body.cashOutlook.windows.map((window) => window.outflows.total)).toEqual(['60.00', '60.00', '60.00']);
  });

  it('altre valute contate a parte; agenti senza nulla di maturato fuori; oltre i primi dieci contati con i loro importi', () => {
    const many = Array.from({ length: 12 }, (_, index) =>
      group(`Agente ${String(index).padStart(2, '0')}`, { accrued: `${index + 1}.00`, payable: `${index + 1}.00`, residual: `${index + 1}.00`, payableRows: 1 }),
    );
    const summary = [
      ...many,
      group('Dollari', { currency: 'USD', accrued: '500.00', payable: '500.00', residual: '500.00', payableRows: 2 }),
      group('Vuoto', { rows: 1 }),
    ];
    const block = composeCommissions(summary, 0);
    expect(block.agents).toHaveLength(10);
    expect(block.agents[0]?.name).toBe('Agente 11');
    expect(block.otherAgents).toEqual({ count: 2, toPay: '3.00', pending: '0.00', toRecover: '0.00' });
    expect(block.toPay).toMatchObject({ amount: '78.00', rows: 12, agents: 12 });
    expect(block.basis.excluded).toEqual([{ code: 'OTHER_CURRENCY', count: 2, currency: 'USD', amount: null }]);
    expect(block.agents.some((agent) => agent.name === 'Vuoto')).toBe(false);
    const body = composeFinanceDashboard(emptyFacts(), context, summary);
    expect(body.cashOutlook.basis.excluded).toEqual(expect.arrayContaining([{ code: 'OTHER_CURRENCY', count: 2, currency: 'USD', amount: null }]));
  });
});
