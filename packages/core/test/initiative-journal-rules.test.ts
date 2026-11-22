import { describe, expect, it } from 'vitest';
import {
  computeInitiativeSpending,
  INITIATIVE_JOURNAL_KINDS,
  INITIATIVE_JOURNAL_LIMITS,
  INITIATIVE_JOURNAL_OPEN_STATUSES,
  INITIATIVE_STATUSES,
  InitiativeJournalRuleError,
  isInitiativeJournalOpen,
  reportCostDifference,
  spendingFromTotals,
} from '../src/index.js';

// Diario delle iniziative (migrazione 0044): stati aperti, totale speso in centesimi esatti (spese meno storni), residuo
// rispetto al costo massimo con il confronto stretto, differenza con il costo dichiarato nel consuntivo.

describe('tipi e stati', () => {
  it('quattro tipi di voce', () => {
    expect(INITIATIVE_JOURNAL_KINDS).toEqual(['note', 'finding', 'expense', 'expense_reversal']);
    expect(INITIATIVE_JOURNAL_LIMITS).toEqual({ text: 2000, source: 500 });
  });

  it('aperto dall’autorizzazione alla revisione, chiuso prima e dopo', () => {
    expect(INITIATIVE_JOURNAL_OPEN_STATUSES).toEqual(['AUTHORIZED', 'IN_PROGRESS', 'BLOCKED', 'UNDER_REVIEW']);
    const open = INITIATIVE_STATUSES.filter(isInitiativeJournalOpen);
    expect(open).toEqual(['AUTHORIZED', 'IN_PROGRESS', 'UNDER_REVIEW', 'BLOCKED']);
    for (const status of ['DRAFT', 'PROPOSED', 'EVALUATING', 'COMPLETED', 'REJECTED', 'CANCELLED'] as const) {
      expect(isInitiativeJournalOpen(status), status).toBe(false);
    }
  });
});

describe('totale speso', () => {
  it('diario vuoto: zero, residuo uguale al costo massimo', () => {
    expect(computeInitiativeSpending({ maxCostEur: '1500.00', entries: [] })).toEqual({
      spentEur: '0.00',
      expensesEur: '0.00',
      reversalsEur: '0.00',
      maxCostEur: '1500.00',
      remainingEur: '1500.00',
      overMaxCost: false,
      expenseCount: 0,
      reversedCount: 0,
    });
  });

  it('spese meno storni, note e risultati non contano, centesimi esatti', () => {
    const spending = computeInitiativeSpending({
      maxCostEur: '1000',
      entries: [
        { kind: 'note', amountEur: null },
        { kind: 'expense', amountEur: '0.1' },
        { kind: 'expense', amountEur: '0.2' },
        { kind: 'finding', amountEur: null },
        { kind: 'expense', amountEur: '300.05' },
        { kind: 'expense_reversal', amountEur: '0.2' },
      ],
    });
    expect(spending).toMatchObject({
      spentEur: '300.15',
      expensesEur: '300.35',
      reversalsEur: '0.20',
      remainingEur: '699.85',
      overMaxCost: false,
      expenseCount: 3,
      reversedCount: 1,
    });
  });

  it('uguale al costo massimo non è oltre; un centesimo in più sì, con il residuo negativo', () => {
    expect(computeInitiativeSpending({ maxCostEur: '100.00', entries: [{ kind: 'expense', amountEur: '100' }] })).toMatchObject({
      remainingEur: '0.00',
      overMaxCost: false,
    });
    expect(computeInitiativeSpending({ maxCostEur: '100.00', entries: [{ kind: 'expense', amountEur: '100.01' }] })).toMatchObject({
      remainingEur: '-0.01',
      overMaxCost: true,
    });
    expect(
      computeInitiativeSpending({
        maxCostEur: '1500',
        entries: [
          { kind: 'expense', amountEur: '1200' },
          { kind: 'expense', amountEur: '450.50' },
        ],
      }),
    ).toMatchObject({ spentEur: '1650.50', remainingEur: '-150.50', overMaxCost: true });
  });

  it('senza costo massimo: residuo null, mai oltre', () => {
    expect(computeInitiativeSpending({ maxCostEur: null, entries: [{ kind: 'expense', amountEur: '99999' }] })).toMatchObject({
      spentEur: '99999.00',
      maxCostEur: null,
      remainingEur: null,
      overMaxCost: false,
    });
  });

  it('una spesa stornata torna sotto il costo massimo', () => {
    expect(
      computeInitiativeSpending({
        maxCostEur: '500',
        entries: [
          { kind: 'expense', amountEur: '600' },
          { kind: 'expense_reversal', amountEur: '600' },
          { kind: 'expense', amountEur: '60' },
        ],
      }),
    ).toMatchObject({ spentEur: '60.00', remainingEur: '440.00', overMaxCost: false, expenseCount: 2, reversedCount: 1 });
  });

  it('importi grandi senza perdita (oltre la precisione dei numeri in virgola mobile)', () => {
    const entries = Array.from({ length: 3 }, () => ({ kind: 'expense' as const, amountEur: '9999999999.99' }));
    expect(computeInitiativeSpending({ maxCostEur: '9999999999.99', entries })).toMatchObject({
      spentEur: '29999999999.97',
      remainingEur: '-19999999999.98',
      overMaxCost: true,
    });
  });

  it('importi malformati, mancanti o non positivi ⇒ errore con il codice', () => {
    for (const amountEur of ['abc', '1,50', '1.234', null, '0', '-5']) {
      expect(() => computeInitiativeSpending({ maxCostEur: null, entries: [{ kind: 'expense', amountEur }] }), String(amountEur)).toThrow(
        InitiativeJournalRuleError,
      );
    }
    try {
      computeInitiativeSpending({ maxCostEur: 'x', entries: [] });
      expect.unreachable();
    } catch (error) {
      expect((error as InitiativeJournalRuleError).code).toBe('INITIATIVE_JOURNAL_AMOUNT_INVALID');
    }
  });

  it('dai totali già sommati: lo stesso risultato', () => {
    expect(
      spendingFromTotals({ maxCostEur: '1000.00', expensesEur: '300.35', reversalsEur: '0.20', expenseCount: 3, reversedCount: 1 }),
    ).toEqual(
      computeInitiativeSpending({
        maxCostEur: '1000.00',
        entries: [
          { kind: 'expense', amountEur: '0.1' },
          { kind: 'expense', amountEur: '0.2' },
          { kind: 'expense', amountEur: '300.05' },
          { kind: 'expense_reversal', amountEur: '0.2' },
        ],
      }),
    );
  });
});

describe('costo dichiarato e diario', () => {
  it('uguali, anche scritti in modo diverso', () => {
    expect(reportCostDifference('300.1', '300.10')).toEqual({ differenceEur: '0.00', matches: true });
  });

  it('differenza esatta con il segno: positiva se dichiarato di più', () => {
    expect(reportCostDifference('350', '300.15')).toEqual({ differenceEur: '49.85', matches: false });
    expect(reportCostDifference('0', '0.01')).toEqual({ differenceEur: '-0.01', matches: false });
  });

  it('importo malformato ⇒ errore', () => {
    expect(() => reportCostDifference('trecento', '0')).toThrow(InitiativeJournalRuleError);
  });
});
