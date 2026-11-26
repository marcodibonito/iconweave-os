import { FINANCE_REASON_CODES, FINANCE_SIGNAL_CODES, type FinanceThresholds } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import {
  averageDaysText,
  comparableLabel,
  countedText,
  exclusionText,
  formatChange,
  formatDaysChange,
  formatPercent,
  linkLabel,
  MEASURE_LABEL,
  measureText,
  periodText,
  ratioText,
  REASON_SHORT,
  reasonExplanation,
  SIGNAL_TITLE,
  signalMeasureLine,
  thresholdRows,
  vatBalanceWord,
} from './finance-labels';

// Parole del cruscotto: valori mancanti con il motivo, misure e soglie come arrivano dall'API, esclusioni, rimandi.

const nb = (text: string) => text.replace(/[  ]/g, ' ');

const THRESHOLDS: FinanceThresholds = {
  minimumPaidInstallments: 5,
  cashWindowsDays: [30, 60, 90],
  payablesDueSoonDays: 30,
  renewalWindowsDays: [30, 60],
  trailingMonths: 12,
  signals: {
    OVERDUE_RECEIVABLES_HIGH: { attentionPercent: 20, warningPercent: 40 },
    CLIENT_CONCENTRATION: { attentionPercent: 30, warningPercent: 50, fewClients: 3 },
    COSTS_OUTPACING_REVENUE: { attentionPoints: 10 },
    SLOW_COLLECTION: { attentionDays: 60, worseningDays: 15 },
    NEGATIVE_CASH_OUTLOOK: { windowDays: 30 },
    REVENUE_DECLINE: { declinePercent: 20, months: 3 },
    PURCHASED_RENEWALS_SOON: { windowDays: 30, minimumCount: 1 },
    OVERDUE_PAYABLES: { minimumCount: 1 },
    PAYMENTS_NOT_RECORDED: { months: 12 },
  },
};

describe('numeri', () => {
  it('percentuali e variazioni con la virgola e il meno tipografico', () => {
    expect(formatPercent('62.5')).toBe('62,5%');
    expect(formatPercent('1234.5')).toBe(nb('1.234,5%'));
    expect(formatChange('12.3')).toBe('+12,3%');
    expect(formatChange('-5.0')).toBe('−5,0%');
    expect(formatChange('0.0')).toBe('0,0%');
    expect(formatChange('-0.0')).toBe('0,0%');
  });
  it('variazione in giorni', () => {
    expect(formatDaysChange(12)).toBe('+12 giorni');
    expect(formatDaysChange(-1)).toBe('−1 giorno');
    expect(formatDaysChange(0)).toBe('nessuna variazione');
  });
});

describe('valori mancanti', () => {
  it('ogni motivo ha la sua frase, mai uno zero', () => {
    for (const reason of FINANCE_REASON_CODES) {
      const shown = ratioText({ value: null, reason });
      expect(shown).toEqual({ text: REASON_SHORT[reason], missing: true });
      expect(shown.text).not.toMatch(/^0|—$/);
      expect(reasonExplanation(reason, THRESHOLDS).length).toBeGreaterThan(10);
    }
    expect(ratioText({ value: null, reason: 'NON_POSITIVE_BASE' }).text).toBe('non calcolabile: base zero o negativa');
    expect(ratioText({ value: null, reason: 'PAYMENTS_NOT_RECORDED' }).text).toBe('non affidabile: pagamenti non registrati');
    expect(ratioText({ value: null, reason: null }).text).toBe('dati insufficienti');
  });
  it('un valore presente si mostra come arriva', () => {
    expect(ratioText({ value: '12.3', reason: null })).toEqual({ text: '12,3%', missing: false });
    expect(ratioText({ value: '-4.0', reason: null }, 'change')).toEqual({ text: '−4,0%', missing: false });
  });
  it('dati insufficienti per i tempi medi: quante rate ci sono sul minimo', () => {
    const period = { from: '2025-11-15', to: '2026-11-14' };
    expect(averageDaysText({ value: null, reason: 'INSUFFICIENT_DATA', period, installments: 2, amount: '100.00', minimumInstallments: 5 }).text).toBe(
      'dati insufficienti (2 rate pagate, ne servono 5)',
    );
    expect(averageDaysText({ value: null, reason: 'PAYMENTS_NOT_RECORDED', period, installments: 0, amount: '0.00', minimumInstallments: 5 }).text).toBe(
      'non affidabile: pagamenti non registrati',
    );
    expect(averageDaysText({ value: 45, reason: null, period, installments: 9, amount: '100.00', minimumInstallments: 5 })).toEqual({ text: '45 giorni', missing: false });
  });
  it('spiegazione con la soglia minima e che cosa fare', () => {
    expect(reasonExplanation('INSUFFICIENT_DATA', THRESHOLDS)).toContain('almeno 5 rate pagate negli ultimi 12 mesi');
    expect(reasonExplanation('PAYMENTS_NOT_RECORDED')).toContain('Registra gli incassi');
  });
});

describe('segnali', () => {
  it('ogni codice ha un titolo in parole', () => {
    for (const code of FINANCE_SIGNAL_CODES) expect(SIGNAL_TITLE[code]).toMatch(/^[A-Z]/);
    for (const label of Object.values(MEASURE_LABEL)) expect(label.length).toBeGreaterThan(2);
  });
  it('misurato e soglia affiancati, nella loro unità', () => {
    expect(signalMeasureLine({ trigger: 'OVERDUE_SHARE', measured: { unit: 'percent', value: '62.5' }, threshold: { unit: 'percent', value: '40.0' } })).toEqual({
      measured: 'scaduto 62,5%',
      threshold: 'soglia 40,0%',
    });
    const cash = signalMeasureLine({
      trigger: 'NEGATIVE_BALANCE',
      measured: { unit: 'amount', value: '-1250.50', currency: 'EUR' },
      threshold: { unit: 'amount', value: '0.00', currency: 'EUR' },
    });
    expect(nb(cash.measured)).toBe('saldo atteso −1.250,50 €');
    expect(nb(cash.threshold)).toBe('soglia 0,00 €');
    expect(measureText({ unit: 'days', value: 1 })).toBe('1 giorno');
    expect(measureText({ unit: 'points', value: '12.3' })).toBe('12,3 punti');
    expect(measureText({ unit: 'count', value: 3 })).toBe('3');
  });
  it('soglie in uso in parole, dai valori dell’API', () => {
    const rows = thresholdRows(THRESHOLDS);
    expect(rows.find((row) => row.key === 'OVERDUE_RECEIVABLES_HIGH')?.value).toContain('oltre il 20%');
    expect(rows.find((row) => row.key === 'OVERDUE_RECEIVABLES_HIGH')?.value).toContain('oltre il 40% (allarme)');
    expect(rows.find((row) => row.key === 'cashWindowsDays')?.value).toBe('30, 60, 90 giorni');
    expect(new Set(rows.map((row) => row.key)).size).toBe(rows.length);
  });
});

describe('periodi, base di calcolo, esclusioni, rimandi', () => {
  it('periodi', () => {
    expect(periodText(null)).toBe('situazione a oggi');
    expect(periodText({ from: '2026-01-01', to: '2026-11-14' })).toBe('dal 1 gen 2026 al 14 nov 2026');
    expect(comparableLabel(2026, 11)).toBe('gen–nov 2026');
    expect(comparableLabel(2025, 12)).toBe('tutto il 2025');
    expect(comparableLabel(2026, 1)).toBe('gennaio 2026');
  });
  it('contati ed esclusi', () => {
    expect(countedText(42, 2, 'documents')).toBe('Contati: 42 documenti, di cui 2 non più presenti in Fatture in Cloud.');
    expect(countedText(1, 0, 'installments')).toBe('Contati: 1 rata.');
    expect(exclusionText({ code: 'OTHER_CURRENCY', count: 3, currency: 'USD', amount: null })).toContain('3 record in USD');
    expect(nb(exclusionText({ code: 'NO_VALID_INSTALLMENTS', count: 1, currency: null, amount: '1220.00' }))).toContain('1.220,00 € lordi');
    expect(exclusionText({ code: 'TAX_PAYMENT_TO_COMPLETE', count: 2, currency: null, amount: null })).toContain('2 F24 da compilare');
    expect(exclusionText({ code: 'NO_ESTIMATED_VALUE', count: 1, currency: null, amount: null })).toContain('1 trattativa senza valore');
    expect(exclusionText({ code: 'RENEWAL_DATE_PASSED', count: 4, currency: null, amount: null })).toContain('rinnovo da registrare');
    expect(exclusionText({ code: 'CREDIT_NOTES', count: 2, currency: null, amount: null })).toContain('escluse dai tempi medi');
  });
  it('nome degli elenchi', () => {
    expect(linkLabel({ list: 'deadlines', query: { view: 'overdue', kind: 'invoice_collection' } })).toBe('Scadenze scadute · Incasso fattura');
    expect(linkLabel({ list: 'invoices', query: { direction: 'issued', paymentStatus: 'unpaid' } })).toBe('Fatture emesse da incassare');
    expect(linkLabel({ list: 'invoices', query: { direction: 'received', paymentStatus: 'paid' } })).toBe('Fatture ricevute pagate');
    expect(linkLabel({ list: 'invoices', query: { direction: 'issued', paymentStatus: 'reversed' } })).toBe('Fatture emesse stornate');
    expect(linkLabel({ list: 'invoice_monthly_summary', query: { direction: 'received', year: '2026' } })).toBe('Fatture ricevute per mese, 2026');
    expect(linkLabel({ list: 'tax_payments', query: { status: 'to_pay' } })).toBe('F24 da pagare');
    expect(linkLabel({ list: 'commissions', query: { status: 'payable' } })).toBe('Provvigioni liquidabili');
    expect(linkLabel({ list: 'commissions', query: { supplierId: 'x' } })).toBe('Provvigioni dell’agente');
    expect(linkLabel({ list: 'commission_reviews', query: { status: 'open' } })).toBe('Note di credito da esaminare');
    expect(linkLabel({ list: 'commission_payments', query: {} })).toBe('Pagamenti agli agenti');
    expect(linkLabel({ list: 'opportunities', query: { stage: 'open' } })).toBe('Trattative aperte');
    expect(linkLabel({ list: 'leads', query: { status: 'new' } })).toBe('Lead nuovi');
    expect(linkLabel({ list: 'subscriptions', query: { direction: 'purchased', status: 'active' } })).toBe('Abbonamenti acquistati attivi');
  });
  it('saldo dell’IVA dal segno dell’API', () => {
    expect(vatBalanceWord('120.00')).toBe('a debito');
    expect(vatBalanceWord('-120.00')).toBe('a credito');
    expect(vatBalanceWord('0.00')).toBe('in pari');
  });
});
