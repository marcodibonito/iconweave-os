import { describe, expect, it } from 'vitest';
import {
  HEARTBEAT_FAILURES_MAX_EXTRA_HOURS,
  HEARTBEAT_FAILURES_STOP,
  HEARTBEAT_INTERVAL_MINUTES,
  HEARTBEAT_INTERVALS,
  HEARTBEAT_SKIP_CODES,
  HEARTBEAT_STOPPED_CODES,
  heartbeatDue,
  heartbeatDueNow,
  heartbeatFailuresInARow,
  heartbeatMayRequest,
  heartbeatSkipStillValid,
  heartbeatStoppedByFailures,
  type HeartbeatUpdateEffect,
  heartbeatWaitMs,
  nextHeartbeatAt,
} from '../src/index.js';

// Freno agli errori ripetuti del battito (puntata 96): conto degli errori di fila, attesa, fermata.

const T0 = new Date('2026-12-14T08:00:00.000Z');
const MIN = 60_000;
const HOUR = 60 * MIN;
const at = (ms: number) => new Date(T0.getTime() + ms);
/** Un aggiornamento all'ora, dal più vecchio. */
const updates = (...effects: HeartbeatUpdateEffect[]) => effects.map((effect, index) => ({ effect, requestedAt: at(index * HOUR), n: index }));
const count = (effects: HeartbeatUpdateEffect[], resetAt: Date | null = null) => heartbeatFailuresInARow(updates(...effects), resetAt).length;

describe('errori di fila', () => {
  it('si contano dal più recente fino al primo completato', () => {
    expect(count([])).toBe(0);
    expect(count(['counts'])).toBe(1);
    expect(count(['counts', 'counts', 'counts'])).toBe(3);
    expect(count(['counts', 'counts', 'completed'])).toBe(0);
    expect(count(['counts', 'counts', 'completed', 'counts'])).toBe(1);
    expect(count(Array<HeartbeatUpdateEffect>(11).fill('counts'))).toBe(11);
  });

  it('i neutri non contano e non interrompono la fila', () => {
    expect(count(['neutral', 'neutral', 'neutral', 'neutral'])).toBe(0);
    expect(count(['counts', 'neutral', 'counts', 'neutral', 'neutral', 'counts', 'neutral'])).toBe(3);
    expect(count(['counts', 'completed', 'neutral', 'counts'])).toBe(1);
  });

  it('l’ordine in cui arrivano non conta; il primo restituito è il più recente', () => {
    const rows = updates('completed', 'counts', 'neutral', 'counts');
    expect(heartbeatFailuresInARow([rows[2], rows[0], rows[3], rows[1]].flatMap((row) => row ?? []), null).map((row) => row.n)).toEqual([3, 1]);
    // l'ingresso resta com'era
    expect(rows.map((row) => row.n)).toEqual([0, 1, 2, 3]);
  });

  it('contano solo quelli chiesti dopo l’azzeramento; allo stesso istante non contano', () => {
    const three: HeartbeatUpdateEffect[] = ['counts', 'counts', 'counts'];
    expect(count(three, at(-1))).toBe(3);
    expect(count(three, at(0))).toBe(2);
    expect(count(three, at(90 * MIN))).toBe(1);
    expect(count(three, at(2 * HOUR))).toBe(0);
    expect(count(three, at(5 * HOUR))).toBe(0);
  });
});

describe('attesa prima di riprovare', () => {
  it.each(HEARTBEAT_INTERVALS)('%s: normale dopo il primo errore, doppia dopo il secondo, mai oltre 24 ore in più', (interval) => {
    const base = HEARTBEAT_INTERVAL_MINUTES[interval] * MIN;
    expect(heartbeatWaitMs(interval, 0)).toBe(base);
    expect(heartbeatWaitMs(interval, 1)).toBe(base);
    expect(heartbeatWaitMs(interval, 2)).toBe(2 * base);
    const extra = HEARTBEAT_FAILURES_MAX_EXTRA_HOURS * HOUR;
    for (const failures of [3, 4, 8, 50]) {
      expect(heartbeatWaitMs(interval, failures)).toBe(Math.min(base * 2 ** (failures - 1), base + extra));
    }
    expect(heartbeatWaitMs(interval, 5000)).toBe(base + extra);
    // al millisecondo
    expect(heartbeatDue(at(2 * base - 1), T0, interval, 2)).toBe(false);
    expect(heartbeatDue(at(2 * base), T0, interval, 2)).toBe(true);
    expect(nextHeartbeatAt(at(base), T0, interval, null, 2)).toEqual(at(2 * base));
  });

  it('durante l’attesa non è dovuto; un messaggio in attesa lo rende dovuto lo stesso', () => {
    expect(heartbeatDueNow(at(90 * MIN), T0, '1h', null, 1)).toBe(true);
    expect(heartbeatDueNow(at(90 * MIN), T0, '1h', null, 2)).toBe(false);
    expect(heartbeatDueNow(at(90 * MIN), T0, '1h', at(80 * MIN), 2)).toBe(true);
    expect(heartbeatMayRequest(at(90 * MIN), T0, '1h', null, 2, false)).toBe(false);
    expect(heartbeatMayRequest(at(2 * HOUR), T0, '1h', null, 2, false)).toBe(true);
  });
});

describe('fermata al terzo errore', () => {
  it('il giro guarda subito il compito, ma non può chiedere nulla, nemmeno dopo giorni', () => {
    expect(HEARTBEAT_FAILURES_STOP).toBe(3);
    expect([0, 1, 2, 3, 4].map(heartbeatStoppedByFailures)).toEqual([false, false, false, true, true]);
    for (const ms of [1, HOUR, 72 * HOUR]) {
      expect(heartbeatDueNow(at(ms), T0, '1h', null, 3)).toBe(true);
      expect(heartbeatMayRequest(at(ms), T0, '1h', null, 3, false)).toBe(false);
      expect(nextHeartbeatAt(at(ms), T0, '1h', null, 3)).toBeNull();
    }
    // senza richieste non c'è nulla da contare
    expect(heartbeatMayRequest(T0, null, '1h', null, 0, false)).toBe(true);
  });

  it('il motivo avvisa, viene dopo gli altri e prima di «nulla di nuovo», e vale finché gli errori ci sono', () => {
    expect(HEARTBEAT_STOPPED_CODES).toContain('UPDATES_FAILING');
    expect(HEARTBEAT_SKIP_CODES.slice(-2)).toEqual(['UPDATES_FAILING', 'NOTHING_NEW']);
    expect(heartbeatSkipStillValid('UPDATES_FAILING', { failures: 3, waitsForAnswers: false })).toBe(true);
    expect(heartbeatSkipStillValid('UPDATES_FAILING', { failures: 2, waitsForAnswers: true })).toBe(false);
    for (const code of HEARTBEAT_SKIP_CODES) {
      if (code !== 'UPDATES_FAILING' && code !== 'QUESTIONS_PENDING') expect(heartbeatSkipStillValid(code, { failures: 0, waitsForAnswers: false })).toBe(true);
    }
  });
});
