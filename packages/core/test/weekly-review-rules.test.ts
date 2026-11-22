import { describe, expect, it } from 'vitest';
import {
  INITIATIVE_JOURNAL_OPEN_STATUSES,
  INITIATIVE_STATUSES,
  MODEL_TASKS,
  REPORT_NOTICE_TASK_NAMES,
  WEEKLY_REVIEW_CLOSED_STATUSES,
  WEEKLY_REVIEW_OPEN_STATUSES,
  WEEKLY_REVIEW_WINDOW_DAYS,
  weeklyReviewDaysToDeadline,
  weeklyReviewIncludes,
  weeklyReviewRef,
  weeklyReviewWindow,
} from '../src/index.js';

describe('rassegna settimanale: compito', () => {
  it('compito dell’agente R&D, dati riservati, risposta strutturata; rnd.research invariato; nome fisso negli avvisi', () => {
    expect(MODEL_TASKS['rnd.weekly_review']).toEqual({
      agentKey: 'rnd',
      label: 'Rassegna settimanale della ricerca',
      dataClass: 'confidential',
      needs: { structuredOutput: true },
    });
    expect(MODEL_TASKS['rnd.research']).toMatchObject({ dataClass: 'public', needs: { structuredOutput: false } });
    expect(REPORT_NOTICE_TASK_NAMES['rnd.weekly_review']).toBe('Rassegna settimanale della ricerca');
  });
});

describe('rassegna settimanale: settimana nel fuso di Roma', () => {
  it('sette giorni, oggi compreso, con il cambio d’ora', () => {
    expect(WEEKLY_REVIEW_WINDOW_DAYS).toBe(7);
    // Lunedì 23/11/2026 alle 09:00 di Roma (08:00 UTC): dal 17 al 23.
    const w = weeklyReviewWindow(new Date('2026-11-23T08:00:00.000Z'));
    expect(w).toEqual({
      today: '2026-11-23',
      from: '2026-11-17',
      start: new Date('2026-11-16T23:00:00.000Z'),
      end: new Date('2026-11-23T23:00:00.000Z'),
    });
    // Poco dopo la mezzanotte di Roma è già il giorno dopo.
    expect(weeklyReviewWindow(new Date('2026-11-22T23:30:00.000Z')).today).toBe('2026-11-23');
    // Il 25/10/2026 torna l'ora solare: l'inizio del 20/10 è ancora in ora legale (22:00 UTC).
    const dst = weeklyReviewWindow(new Date('2026-10-26T10:00:00.000Z'));
    expect(dst.from).toBe('2026-10-20');
    expect(dst.start.toISOString()).toBe('2026-10-19T22:00:00.000Z');
    expect(dst.end.toISOString()).toBe('2026-10-26T23:00:00.000Z');
  });
});

describe('rassegna settimanale: perimetro', () => {
  const window = weeklyReviewWindow(new Date('2026-11-23T08:00:00.000Z'));

  it('aperte sempre, finali solo se chiuse dentro la settimana, le altre mai', () => {
    expect(WEEKLY_REVIEW_OPEN_STATUSES).toEqual(INITIATIVE_JOURNAL_OPEN_STATUSES);
    expect(WEEKLY_REVIEW_CLOSED_STATUSES).toEqual(['COMPLETED', 'CANCELLED', 'REJECTED']);
    for (const status of WEEKLY_REVIEW_OPEN_STATUSES) expect(weeklyReviewIncludes(status, null, window)).toBe(true);
    for (const status of WEEKLY_REVIEW_CLOSED_STATUSES) {
      expect(weeklyReviewIncludes(status, window.start, window)).toBe(true);
      expect(weeklyReviewIncludes(status, new Date(window.start.getTime() - 1), window)).toBe(false);
      expect(weeklyReviewIncludes(status, null, window)).toBe(false);
    }
    const others = INITIATIVE_STATUSES.filter((s) => !WEEKLY_REVIEW_OPEN_STATUSES.includes(s) && !WEEKLY_REVIEW_CLOSED_STATUSES.includes(s));
    expect(others).toEqual(['DRAFT', 'PROPOSED', 'EVALUATING']);
    for (const status of others) expect(weeklyReviewIncludes(status, window.start, window)).toBe(false);
  });

  it('giorni alla scadenza: zero il giorno stesso, negativi se passata, null senza', () => {
    expect(weeklyReviewDaysToDeadline('2026-11-23', '2026-11-23')).toBe(0);
    expect(weeklyReviewDaysToDeadline('2026-11-30', '2026-11-23')).toBe(7);
    expect(weeklyReviewDaysToDeadline('2026-11-20', '2026-11-23')).toBe(-3);
    expect(weeklyReviewDaysToDeadline('2027-01-01', '2026-12-31')).toBe(1);
    expect(weeklyReviewDaysToDeadline(null, '2026-11-23')).toBeNull();
  });

  it('riferimenti brevi dalla posizione', () => {
    expect([0, 1, 19].map(weeklyReviewRef)).toEqual(['I1', 'I2', 'I20']);
    expect(() => weeklyReviewRef(-1)).toThrow();
    expect(() => weeklyReviewRef(1.5)).toThrow();
  });
});
