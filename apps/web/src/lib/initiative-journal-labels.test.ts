import type { InitiativeSpendingResponse } from '@iconweave/contracts';
import { INITIATIVE_JOURNAL_KINDS } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import {
  costDifferenceText,
  JOURNAL_KIND,
  JOURNAL_KIND_OPTIONS,
  journalClosedText,
  overMaxCostNote,
  reportCostHint,
  reversalConfirm,
  romeToday,
  signedAmount,
  signedAmountText,
  spendingCell,
  spendingLines,
  toCents,
} from './initiative-journal-labels';

// Diario in parole: tipi, diario chiuso secondo lo stato, speso e residuo, avviso del costo del consuntivo in centesimi
// esatti, differenza dall'API, conferme. La pagina mostra i numeri come arrivano.

const spending = (fields: Partial<InitiativeSpendingResponse> = {}): InitiativeSpendingResponse => ({
  spentEur: '0.00',
  expensesEur: '0.00',
  reversalsEur: '0.00',
  maxCostEur: '1500.00',
  remainingEur: '1500.00',
  overMaxCost: false,
  expenseCount: 0,
  reversedCount: 0,
  ...fields,
});

const nb = (text: string) => text.replace(/[  ]/g, ' ');

describe('diario delle iniziative in parole', () => {
  it('ogni tipo ha la sua parola; dal modulo non si scrive lo storno', () => {
    for (const kind of INITIATIVE_JOURNAL_KINDS) expect(JOURNAL_KIND[kind].label).not.toBe('');
    expect(JOURNAL_KIND.expense_reversal.label).toBe('Storno');
    expect(JOURNAL_KIND_OPTIONS.map((option) => option.value)).toEqual(['note', 'finding', 'expense']);
  });

  it('diario chiuso: prima dell’autorizzazione si apre più avanti, negli stati finali è chiuso', () => {
    expect(journalClosedText('EVALUATING')).toContain('si apre con l’autorizzazione');
    expect(journalClosedText('EVALUATING')).toContain('«in valutazione»');
    for (const status of ['COMPLETED', 'REJECTED', 'CANCELLED'] as const) expect(journalClosedText(status)).toContain('stato finale');
  });

  it('oggi nel fuso di Roma, anche a cavallo della mezzanotte UTC', () => {
    expect(romeToday(new Date('2026-11-22T23:30:00Z'))).toBe('2026-11-23');
    expect(romeToday(new Date('2026-07-31T22:30:00Z'))).toBe('2026-08-01');
    expect(romeToday(new Date('2026-11-22T10:00:00Z'))).toBe('2026-11-22');
  });

  it('centesimi esatti e importi con segno', () => {
    expect(toCents('1234.5')).toBe(123450n);
    expect(toCents('-0.01')).toBe(-1n);
    expect(toCents('12,30')).toBeNull();
    expect(toCents('1.234')).toBeNull();
    expect(signedAmount('-30.00')).toEqual({ negative: true, magnitude: expect.stringContaining('30,00') });
    expect(signedAmount('-0.00').negative).toBe(false);
    expect(nb(signedAmountText('-30.00'))).toBe('meno 30,00 €');
  });

  it('speso entro il costo massimo: residuo e nessun avviso', () => {
    const lines = spendingLines(spending({ spentEur: '500.00', expensesEur: '500.00', remainingEur: '1000.00', expenseCount: 1 }));
    expect(nb(lines.spent)).toBe('500,00 €');
    expect(nb(lines.remaining)).toBe('1.000,00 €');
    expect(lines.over).toBeNull();
    expect(lines.counts).toBe('1 spesa');
  });

  it('oltre il costo massimo: quanto oltre, in parole', () => {
    const lines = spendingLines(
      spending({ spentEur: '1530.00', expensesEur: '1650.00', reversalsEur: '120.00', remainingEur: '-30.00', overMaxCost: true, expenseCount: 2, reversedCount: 1 }),
    );
    expect(nb(lines.over ?? '')).toBe('30,00 € oltre il costo massimo di 1.500,00 €');
    expect(nb(lines.remaining)).toBe('nessuno (30,00 € oltre)');
    expect(lines.counts).toBe('2 spese, 1 stornata');
    expect(spendingCell(spending({ spentEur: '1530.00', overMaxCost: true, expenseCount: 2 }))).toEqual({ text: expect.stringContaining('1.530,00'), over: true });
  });

  it('uguale al costo massimo non è oltre; senza costo massimo nessun residuo', () => {
    expect(spendingLines(spending({ spentEur: '1500.00', remainingEur: '0.00', expenseCount: 1 })).over).toBeNull();
    const none = spendingLines(spending({ maxCostEur: null, remainingEur: null }));
    expect(none.maxCost).toBe('non indicato');
    expect(none.remaining).toBe('non calcolabile senza costo massimo');
    expect(spendingCell(spending()).text).toBe('—');
  });

  it('regola di stop: con o senza', () => {
    expect(overMaxCostNote('Fermarsi')).toContain('Regola di stop');
    expect(overMaxCostNote(null)).toContain('non ha una regola di stop');
  });

  it('avviso del costo del consuntivo: solo se diverso, in centesimi esatti, in formato italiano', () => {
    expect(reportCostHint('1530.00', '1530.00')).toBeNull();
    expect(reportCostHint('1.530,00', '1530.00')).toBeNull();
    expect(reportCostHint('1530', '1530.00')).toBeNull();
    expect(nb(reportCostHint('1530,01', '1530.00') ?? '')).toContain('Scrivi 0,01 € più del totale del diario (1.530,00 €)');
    expect(nb(reportCostHint('0', '0.10') ?? '')).toContain('Scrivi 0,10 € meno');
    expect(reportCostHint('', '10.00')).toBeNull();
    expect(reportCostHint('abc', '10.00')).toBeNull();
    expect(reportCostHint('-5', '10.00')).toBeNull();
  });

  it('differenza del consuntivo dall’API: niente se coincide', () => {
    expect(costDifferenceText(null, '10.00')).toBeNull();
    expect(costDifferenceText({ differenceEur: '0.00', matches: true }, '10.00')).toBeNull();
    expect(nb(costDifferenceText({ differenceEur: '150.00', matches: false }, '1650.00') ?? '')).toBe('150,00 € più del totale del diario (1.650,00 €).');
    expect(nb(costDifferenceText({ differenceEur: '-0.50', matches: false }, '10.50') ?? '')).toBe('0,50 € meno del totale del diario (10,50 €).');
  });

  it('conferma dello storno con l’importo e che non si annulla', () => {
    const confirm = reversalConfirm('120.00');
    expect(nb(confirm.message)).toContain('120,00 €');
    expect(confirm.message).toContain('una volta sola');
    expect(confirm.confirmLabel).toBe('Storna');
  });
});
