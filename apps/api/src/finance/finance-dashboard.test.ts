import { FINANCE_REASON_CODES as CONTRACT_REASONS, FINANCE_SIGNAL_CODES as CONTRACT_CODES } from '@iconweave/contracts';
import { FINANCE_REASON_CODES, FINANCE_SIGNAL_CODES } from '@iconweave/core';
import type { FinanceFacts } from '@iconweave/database';
import { describe, expect, it } from 'vitest';
import { composeFinanceDashboard, financeFactsRange } from './finance-dashboard.js';

// Composizione del cruscotto dai fatti, senza database: segni, valute, periodi, motivi dei valori mancanti.

const emptyFacts = (): FinanceFacts => ({
  invoiceMonths: [],
  counterparties: [],
  openInstallments: [],
  withoutInstallments: [],
  paidInstallments: [],
  taxPayments: [],
  commissions: [],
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
    const body = composeFinanceDashboard(emptyFacts(), context);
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
    const body = composeFinanceDashboard(emptyFacts(), { ...context, year: 2027 });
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
    const body = composeFinanceDashboard(facts, context);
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
