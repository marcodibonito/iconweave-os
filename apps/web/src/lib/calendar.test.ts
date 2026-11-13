import { describe, expect, it } from 'vitest';
import { dateLabel, isoDate, monthGrid, monthLabel, shiftMonth, timeLabel, zonedParts } from './calendar';

describe('zonedParts', () => {
  it("legge l'ora italiana in inverno (UTC+1)", () => {
    const parts = zonedParts(new Date('2026-11-13T06:45:00Z'));
    expect(parts).toEqual({ year: 2026, month: 11, day: 13, hour: 7, minute: 45, weekday: 5 });
  });

  it("legge l'ora italiana in estate (UTC+2) e il cambio di giorno", () => {
    const parts = zonedParts(new Date('2026-07-31T22:30:00Z'));
    expect(parts).toMatchObject({ year: 2026, month: 8, day: 1, hour: 0, minute: 30, weekday: 6 });
  });

  it('la domenica è il giorno 7', () => {
    expect(zonedParts(new Date('2026-11-15T10:00:00Z')).weekday).toBe(7);
  });
});

describe('etichette', () => {
  it("scrive l'ora a 24 ore con due cifre", () => {
    expect(timeLabel({ hour: 7, minute: 5 })).toBe('07:05');
    expect(timeLabel({ hour: 23, minute: 59 })).toBe('23:59');
  });

  it('scrive la data estesa in italiano con la maiuscola', () => {
    expect(dateLabel(new Date('2026-11-13T10:00:00Z'))).toBe('Venerdì 13 novembre 2026');
  });

  it('scrive mese e anno', () => {
    expect(monthLabel(2026, 11)).toBe('Novembre 2026');
  });

  it('scrive la data ISO', () => {
    expect(isoDate({ year: 2026, month: 3, day: 9 })).toBe('2026-03-09');
  });
});

describe('monthGrid', () => {
  it('parte dal lunedì e completa le settimane (novembre 2026)', () => {
    const weeks = monthGrid(2026, 11);
    // Il 1° novembre 2026 è domenica: sei giorni di ottobre prima.
    expect(weeks).toHaveLength(6);
    expect(weeks[0]?.[0]).toEqual({ iso: '2026-10-26', day: 26, inMonth: false });
    expect(weeks[0]?.[6]).toEqual({ iso: '2026-11-01', day: 1, inMonth: true });
    expect(weeks[5]?.[6]).toEqual({ iso: '2026-12-06', day: 6, inMonth: false });
    expect(weeks.flat().filter((day) => day.inMonth)).toHaveLength(30);
  });

  it('gestisce febbraio bisestile e un mese che inizia di lunedì', () => {
    const weeks = monthGrid(2027, 2);
    expect(weeks[0]?.[0]).toEqual({ iso: '2027-02-01', day: 1, inMonth: true });
    expect(weeks).toHaveLength(4);
    expect(monthGrid(2028, 2).flat().filter((day) => day.inMonth)).toHaveLength(29);
  });
});

describe('shiftMonth', () => {
  it("cambia anno in avanti e all'indietro", () => {
    expect(shiftMonth(2026, 12, 1)).toEqual({ year: 2027, month: 1 });
    expect(shiftMonth(2026, 1, -1)).toEqual({ year: 2025, month: 12 });
    expect(shiftMonth(2026, 11, -23)).toEqual({ year: 2024, month: 12 });
  });
});
