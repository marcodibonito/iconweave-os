import { describe, expect, it } from 'vitest';
import {
  dailyDecisionCapFromDocument,
  expectedPresentationDay,
  freeSlotsToday,
  isValidDailyDecisionCap,
  PROPOSED_DAILY_DECISION_CAP,
} from '../src/index.js';

// Regole del tetto giornaliero delle decisioni condivise da Governor e database (puntata 68): il tetto in uso si legge
// da un documento di policy qualunque, il giorno previsto è quello di `/approvazioni`.

describe('tetto in uso da un documento di policy', () => {
  it('il valore scritto e valido vale; altrimenti il proposto', () => {
    expect(dailyDecisionCapFromDocument({ limits: { dailyDecisionCap: 2 } })).toEqual({ cap: 2, proposed: false });
    expect(dailyDecisionCapFromDocument({ limits: {} })).toEqual({ cap: PROPOSED_DAILY_DECISION_CAP, proposed: true });
    for (const document of [null, undefined, 'testo', 3, [], { limits: null }, { limits: { dailyDecisionCap: 0 } }, { limits: { dailyDecisionCap: 51 } }, { limits: { dailyDecisionCap: 2.5 } }, { limits: { dailyDecisionCap: '3' } }]) {
      expect(dailyDecisionCapFromDocument(document), JSON.stringify(document)).toEqual({ cap: PROPOSED_DAILY_DECISION_CAP, proposed: true });
    }
  });

  it('limiti ammessi da 1 a 50', () => {
    expect([0, 1, 50, 51].map(isValidDailyDecisionCap)).toEqual([false, true, true, false]);
  });
});

describe('giorno previsto per l’ultima in coda', () => {
  it('con il tetto pieno l’ultima di sette in coda, a cinque al giorno, va al secondo giorno dopo', () => {
    expect(freeSlotsToday(5, 5)).toBe(0);
    expect(expectedPresentationDay({ today: '2026-12-02', cap: 5, presentedToday: 5, position: 7 })).toBe('2026-12-04');
    expect(expectedPresentationDay({ today: '2026-12-02', cap: 2, presentedToday: 2, position: 7 })).toBe('2026-12-06');
    expect(expectedPresentationDay({ today: '2026-12-02', cap: 10, presentedToday: 3, position: 7 })).toBe('2026-12-02');
  });
});
