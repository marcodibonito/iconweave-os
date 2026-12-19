import { describe, expect, it } from 'vitest';
import { isCronSchedule, lastPlannedTurn } from './cron.js';

// Ultima ora prevista di una lettura pianificata: ora di Roma, cambio d'ora compreso.

const turn = (expression: string, now: string) => lastPlannedTurn(expression, new Date(now)).toISOString();

describe('ultima ora prevista', () => {
  it('ogni giorno alle 06:00: compresa dall’istante esatto, prima vale quella di ieri', () => {
    expect(turn('0 6 * * *', '2026-12-19T05:00:00.000Z')).toBe('2026-12-19T05:00:00.000Z');
    expect(turn('0 6 * * *', '2026-12-19T04:59:59.999Z')).toBe('2026-12-18T05:00:00.000Z');
    expect(turn('0 6 * * *', '2026-12-19T23:30:00.000Z')).toBe('2026-12-19T05:00:00.000Z');
  });

  it('settimanale: resta il lunedì per tutta la settimana', () => {
    expect(turn('0 6 * * 1', '2026-12-20T22:59:00.000Z')).toBe('2026-12-14T05:00:00.000Z');
    expect(turn('0 6 * * 1', '2026-12-21T05:00:00.000Z')).toBe('2026-12-21T05:00:00.000Z');
  });

  it('le 06:00 restano le 06:00 di Roma ai due cambi d’ora', () => {
    expect(turn('0 6 * * *', '2026-10-24T20:00:00.000Z')).toBe('2026-10-24T04:00:00.000Z');
    expect(turn('0 6 * * *', '2026-10-25T08:00:00.000Z')).toBe('2026-10-25T05:00:00.000Z');
    expect(turn('0 6 * * *', '2026-03-29T08:00:00.000Z')).toBe('2026-03-29T04:00:00.000Z');
  });

  it('ora ripetuta: vale la prima volta, quindi un turno solo', () => {
    for (const now of ['2026-10-25T00:30:00.000Z', '2026-10-25T01:30:00.000Z', '2026-10-25T09:00:00.000Z']) {
      expect(turn('30 2 * * *', now)).toBe('2026-10-25T00:30:00.000Z');
    }
    expect(turn('*/10 2 * * *', '2026-10-25T01:10:00.000Z')).toBe('2026-10-25T00:50:00.000Z');
    // ogni ora: gli istanti sono davvero due
    expect(turn('0 * * * *', '2026-10-25T01:10:00.000Z')).toBe('2026-10-25T01:00:00.000Z');
  });

  it('ora che non esiste: il turno c’è lo stesso, un’ora dopo', () => {
    expect(turn('30 2 * * *', '2026-03-29T01:29:00.000Z')).toBe('2026-03-28T01:30:00.000Z');
    expect(turn('30 2 * * *', '2026-03-29T08:00:00.000Z')).toBe('2026-03-29T01:30:00.000Z');
  });

  it('un campo «H» dà sempre la stessa ora', () => {
    expect(turn('H 6 * * *', '2026-12-19T12:00:00.000Z')).toBe(turn('H 6 * * *', '2026-12-19T12:01:00.000Z'));
  });
});

describe('espressioni ammesse', () => {
  it.each(['0 6 * * *', '30 7 * * 1-5', '0 6 1 * *', '0 6 29 2 *'])('%s', (expression) => {
    expect(isCronSchedule(expression)).toBe(true);
  });
  it.each(['', '0 6 * *', '0 0 6 * * *', '0 25 * * *', 'a b c d e', '0 6 31 2 *', '@daily'])('rifiutata: «%s»', (expression) => {
    expect(isCronSchedule(expression)).toBe(false);
  });
});
