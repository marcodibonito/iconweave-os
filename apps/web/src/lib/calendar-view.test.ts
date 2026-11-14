import { describe, expect, it } from 'vitest';
import { isoDate, monthGrid, zonedParts } from './calendar';
import { dayHeading, groupByDay, monthBounds, monthHref, monthKey, monthOfDate, parseMonth, readMonth, weekdayOf } from './calendar-view';

describe('mese dall’indirizzo', () => {
  it('legge AAAA-MM e lo riscrive uguale', () => {
    expect(parseMonth('2026-03')).toEqual({ year: 2026, month: 3 });
    expect(monthKey({ year: 2026, month: 3 })).toBe('2026-03');
    expect(monthHref({ year: 2027, month: 1 })).toBe('/calendario?mese=2027-01');
  });

  it('valori malformati o fuori misura si ignorano', () => {
    for (const value of ['2026-13', '2026-00', '2026-3', '26-03', '2026-03-01', 'marzo', '', '1999-12', '2101-01']) {
      expect(parseMonth(value)).toBeNull();
    }
    expect(parseMonth(['2026-05', '2026-06'])).toEqual({ year: 2026, month: 5 });
    expect(parseMonth(undefined)).toBeNull();
  });

  it('senza mese valido vale il mese di oggi (data dell’API)', () => {
    expect(readMonth({}, '2026-11-14')).toEqual({ year: 2026, month: 11 });
    expect(readMonth({ mese: 'boh' }, '2026-11-14')).toEqual({ year: 2026, month: 11 });
    expect(readMonth({ mese: '2026-02' }, '2026-11-14')).toEqual({ year: 2026, month: 2 });
  });

  it('il mese di una data di calendario non passa da un fuso', () => {
    expect(monthOfDate('2026-12-31')).toEqual({ year: 2026, month: 12 });
    expect(monthOfDate('2027-01-01')).toEqual({ year: 2027, month: 1 });
  });
});

describe('limiti del mese', () => {
  it('primo e ultimo giorno, anche a febbraio e a dicembre', () => {
    expect(monthBounds({ year: 2026, month: 11 })).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(monthBounds({ year: 2028, month: 2 })).toEqual({ from: '2028-02-01', to: '2028-02-29' });
    expect(monthBounds({ year: 2026, month: 12 })).toEqual({ from: '2026-12-01', to: '2026-12-31' });
  });

  it('i mesi con il cambio dell’ora hanno tutti i giorni, una volta sola', () => {
    // 29 marzo 2026: si va all'ora legale; 25 ottobre 2026: si torna all'ora solare.
    for (const [year, month, days] of [
      [2026, 3, 31],
      [2026, 10, 31],
    ] as const) {
      const inMonth = monthGrid(year, month)
        .flat()
        .filter((day) => day.inMonth)
        .map((day) => day.iso);
      expect(inMonth).toHaveLength(days);
      expect(new Set(inMonth).size).toBe(days);
      expect(inMonth[0]).toBe(monthBounds({ year, month }).from);
      expect(inMonth.at(-1)).toBe(monthBounds({ year, month }).to);
    }
    expect(monthGrid(2026, 3).flat().map((day) => day.iso)).toContain('2026-03-29');
    expect(monthGrid(2026, 10).flat().map((day) => day.iso)).toContain('2026-10-25');
  });

  it('un mese che inizia di domenica ha sei giorni del mese prima e il 1° nell’ultima colonna', () => {
    // 1° marzo 2026 e 1° novembre 2026 sono domeniche.
    for (const month of [3, 11]) {
      const [firstWeek] = monthGrid(2026, month);
      expect(firstWeek?.filter((day) => !day.inMonth)).toHaveLength(6);
      expect(firstWeek?.[6]).toMatchObject({ day: 1, inMonth: true });
      expect(weekdayOf(`2026-${String(month).padStart(2, '0')}-01`)).toBe(7);
    }
  });
});

describe('giorno di oggi nel fuso di Roma', () => {
  it('a mezzanotte e mezza dopo il cambio dell’ora il giorno è già quello nuovo', () => {
    // 25/10/2026 00:30 a Roma (ancora ora legale, UTC+2) = 24/10 22:30 UTC.
    expect(isoDate(zonedParts(new Date('2026-10-24T22:30:00Z')))).toBe('2026-10-25');
    // 29/03/2026 00:30 a Roma (ancora ora solare, UTC+1) = 28/03 23:30 UTC.
    expect(isoDate(zonedParts(new Date('2026-03-28T23:30:00Z')))).toBe('2026-03-29');
    // 1/11/2026 00:30 a Roma (ora solare) = 31/10 23:30 UTC: il mese è già novembre.
    expect(monthOfDate(isoDate(zonedParts(new Date('2026-10-31T23:30:00Z'))))).toEqual({ year: 2026, month: 11 });
  });

  it('il titolo del giorno non slitta, nemmeno nei giorni del cambio dell’ora', () => {
    expect(dayHeading('2026-10-25')).toBe('Domenica 25 ottobre');
    expect(dayHeading('2026-03-29')).toBe('Domenica 29 marzo');
    expect(dayHeading('2026-11-01')).toBe('Domenica 1 novembre');
  });

  it('il giorno della settimana di una data di calendario è quello italiano (lunedì = 1)', () => {
    expect(weekdayOf('2026-11-16')).toBe(1);
    expect(weekdayOf('2026-10-25')).toBe(7);
    expect(weekdayOf('2026-03-29')).toBe(7);
  });
});

describe('scadenze per giorno', () => {
  it('raggruppa per data, in ordine, mantenendo l’ordine dentro il giorno', () => {
    const items = [
      { id: 'c', dueOn: '2026-11-20' },
      { id: 'a', dueOn: '2026-11-03' },
      { id: 'b', dueOn: '2026-11-20' },
    ];
    const days = groupByDay(items);
    expect([...days.keys()]).toEqual(['2026-11-03', '2026-11-20']);
    expect(days.get('2026-11-20')?.map((item) => item.id)).toEqual(['c', 'b']);
  });
});
