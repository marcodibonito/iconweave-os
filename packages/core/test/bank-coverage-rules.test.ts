import { describe, expect, it } from 'vitest';
import { addDays, BANK_STATEMENT_STALE_DAYS, bankAccountCoverage, dueDateCoverage, romeDate, worstDueCoverage } from '../src/index.js';

// Fino a che giorno si vede la banca (puntata 104): età dell'estratto di un conto e copertura di una scadenza.

const TODAY = '2026-12-21';
const period = (from: string, to: string) => ({ from, to });

describe('ultimo giorno coperto di un conto', () => {
  it('nessun estratto ⇒ mai; a 30 giorni è recente, a 31 vecchio', () => {
    expect(BANK_STATEMENT_STALE_DAYS).toBe(30);
    expect(bankAccountCoverage([], TODAY)).toEqual({ state: 'never', coveredUntil: null, days: null });
    expect(bankAccountCoverage([period('2026-11-01', '2026-11-21')], TODAY)).toEqual({ state: 'fresh', coveredUntil: '2026-11-21', days: 30 });
    expect(bankAccountCoverage([period('2026-11-01', '2026-11-20')], TODAY)).toEqual({ state: 'stale', coveredUntil: '2026-11-20', days: 31 });
  });

  it('più estratti in qualunque ordine: vale il più avanti, anche dopo un buco', () => {
    expect(bankAccountCoverage([period('2026-12-01', '2026-12-10'), period('2026-01-01', '2026-11-05')], TODAY)).toMatchObject({ coveredUntil: '2026-12-10', days: 11 });
  });

  it('fine nel futuro ⇒ oggi; un periodo tutto futuro non conta', () => {
    expect(bankAccountCoverage([period('2026-12-01', '2026-12-31')], TODAY)).toEqual({ state: 'fresh', coveredUntil: TODAY, days: 0 });
    expect(bankAccountCoverage([period('2027-01-01', '2027-01-31')], TODAY).state).toBe('never');
  });

  it('cambio d’ora: i giorni sono di calendario, e oggi è quello di Roma', () => {
    // 25/10/2026 e 28/3/2027: giorni da 25 e da 23 ore
    expect(bankAccountCoverage([period('2026-09-01', '2026-10-01')], '2026-10-31').days).toBe(30);
    expect(bankAccountCoverage([period('2027-02-01', '2027-03-01')], '2027-03-31').days).toBe(30);
    expect(bankAccountCoverage([period('2026-09-01', '2026-10-01')], romeDate(new Date('2026-10-31T22:59:00Z')))).toMatchObject({ state: 'fresh' });
    expect(bankAccountCoverage([period('2026-09-01', '2026-10-01')], romeDate(new Date('2026-10-31T23:00:00Z')))).toMatchObject({ state: 'stale' });
  });
});

describe('copertura di una scadenza', () => {
  const upTo = (to: string) => [period('2026-01-01', to)];

  it('senza conti attivi ⇒ no_account; un conto mai caricato ⇒ non coperta', () => {
    expect(dueDateCoverage([], '2026-10-31', TODAY)).toEqual({ state: 'no_account', dueDate: null, coveredUntil: null, stale: false });
    expect(dueDateCoverage([upTo('2026-12-20'), []], '2026-10-31', TODAY).state).toBe('not_covered');
  });

  it('serve almeno un giorno coperto dopo la scadenza', () => {
    expect(dueDateCoverage([upTo('2026-11-05')], '2026-11-04', TODAY)).toEqual({ state: 'covered_until', dueDate: '2026-11-04', coveredUntil: '2026-11-05', stale: true });
    expect(dueDateCoverage([upTo('2026-11-05')], '2026-11-05', TODAY)).toEqual({ state: 'not_covered', dueDate: '2026-11-05', coveredUntil: null, stale: false });
    expect(dueDateCoverage([upTo('2026-11-05')], '2026-11-06', TODAY).state).toBe('not_covered');
    expect(dueDateCoverage([[period('2026-10-02', '2026-12-20')]], '2026-10-01', TODAY).state).toBe('not_covered');
  });

  it('più conti: conta quello che si vede meno', () => {
    expect(dueDateCoverage([upTo('2026-12-20'), upTo('2026-12-01')], '2026-10-31', TODAY)).toMatchObject({ coveredUntil: '2026-12-01', stale: false });
    expect(dueDateCoverage([upTo('2026-12-20'), upTo('2026-10-20')], '2026-10-31', TODAY).state).toBe('not_covered');
  });

  it('buchi: la copertura si ferma al primo; estratti attaccati o sovrapposti la continuano, in qualunque ordine', () => {
    const gap = [period('2026-12-01', '2026-12-20'), period('2026-10-01', '2026-11-05')];
    expect(dueDateCoverage([gap], '2026-10-15', TODAY)).toMatchObject({ state: 'covered_until', coveredUntil: '2026-11-05' });
    expect(dueDateCoverage([gap], '2026-11-20', TODAY).state).toBe('not_covered');
    expect(dueDateCoverage([gap], '2026-12-01', TODAY)).toMatchObject({ state: 'covered_until', coveredUntil: '2026-12-20' });
    const joined = [period('2026-11-06', '2026-12-20'), period('2026-10-01', '2026-11-05'), period('2026-11-01', '2026-11-10')];
    expect(dueDateCoverage([joined], '2026-10-15', TODAY)).toMatchObject({ coveredUntil: '2026-12-20', stale: false });
  });

  it('mai oltre oggi', () => {
    expect(dueDateCoverage([upTo('2026-12-31')], '2026-12-20', TODAY)).toMatchObject({ state: 'covered_until', coveredUntil: TODAY });
    expect(dueDateCoverage([upTo('2026-12-31')], TODAY, TODAY).state).toBe('not_covered');
  });

  it('uguale al conto giorno per giorno su molti casi', () => {
    const days = Array.from({ length: 12 }, (_, index) => addDays('2026-12-10', index));
    const covers = (periods: Array<{ from: string; to: string }>, day: string) => day <= TODAY && periods.some((p) => p.from <= day && day <= p.to);
    let seed = 7;
    const next = (max: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % max;
    for (let round = 0; round < 500; round += 1) {
      const accounts = Array.from({ length: 1 + next(2) }, () =>
        Array.from({ length: next(4) }, () => {
          const from = next(12);
          return period(days[from] as string, days[Math.min(11, from + next(5))] as string);
        }),
      );
      const due = days[next(12)] as string;
      let until: string | null = null;
      for (let day = due; accounts.every((periods) => covers(periods, day)); day = addDays(day, 1)) until = day;
      const expected = until !== null && until > due ? until : null;
      expect(dueDateCoverage(accounts, due, TODAY).coveredUntil).toBe(expected);
    }
  });

  it('tra più scadenze vale la peggiore', () => {
    const gap = [period('2026-10-01', '2026-11-05'), period('2026-12-01', '2026-12-20')];
    expect(worstDueCoverage([gap], ['2026-12-05', '2026-10-15'], TODAY)).toMatchObject({ dueDate: '2026-10-15', coveredUntil: '2026-11-05' });
    expect(worstDueCoverage([gap], ['2026-10-15', '2026-11-25', '2026-11-20'], TODAY)).toMatchObject({ state: 'not_covered', dueDate: '2026-11-20' });
    expect(worstDueCoverage([], ['2026-10-15'], TODAY).state).toBe('no_account');
  });
});
