import { describe, expect, it } from 'vitest';
import {
  DATA_STALE_HOURS,
  dataAge,
  READ_TURN_MAX_ATTEMPTS,
  READ_TURN_RETRY_MINUTES,
  type ReadAttemptEffect,
  type ReadTurnFacts,
  readTurnState,
  retryFailureNotifies,
} from '../src/index.js';

// Letture pianificate (puntata 101): il turno ancora dovuto, gli avvisi dei tentativi e l'età dei dati.

const NOW = new Date('2026-12-19T08:00:00.000Z');
const ago = (minutes: number, ms = 0) => new Date(NOW.getTime() - minutes * 60_000 + ms);
const facts = (input: Partial<ReadTurnFacts> = {}): ReadTurnFacts => ({ succeeded: false, active: false, attempts: [], ...input });
const attempt = (minutes: number, effect: ReadAttemptEffect = 'retry', ms = 0) => ({ finishedAt: ago(minutes, ms), effect });

describe('turno di una lettura', () => {
  it('nessun tentativo ⇒ dovuto, quanto tempo dopo non conta', () => {
    expect(readTurnState(facts(), NOW)).toBe('due');
  });

  it('una lettura riuscita chiude il turno, anche con errori e con un’altra in corso', () => {
    expect(readTurnState(facts({ succeeded: true, active: true, attempts: [attempt(60, 'stop')] }), NOW)).toBe('done');
  });

  it('una lettura in corso ferma il giro', () => {
    expect(readTurnState(facts({ active: true }), NOW)).toBe('active');
  });

  it('errore passeggero: si aspetta dalla fine dell’ultimo tentativo, confine compreso', () => {
    expect(READ_TURN_RETRY_MINUTES).toBe(15);
    expect(readTurnState(facts({ attempts: [attempt(15, 'retry', 1)] }), NOW)).toBe('waiting');
    expect(readTurnState(facts({ attempts: [attempt(15)] }), NOW)).toBe('due');
    expect(readTurnState(facts({ attempts: [attempt(60), attempt(5)] }), NOW)).toBe('waiting');
    expect(readTurnState(facts({ attempts: [attempt(5), attempt(60)] }), NOW)).toBe('waiting');
  });

  it('dopo tre tentativi, o dopo un errore che non passa da solo, niente fino al turno dopo', () => {
    expect(READ_TURN_MAX_ATTEMPTS).toBe(3);
    expect(readTurnState(facts({ attempts: [attempt(90), attempt(60), attempt(30)] }), NOW)).toBe('stopped');
    expect(readTurnState(facts({ attempts: [attempt(600, 'stop')] }), NOW)).toBe('stopped');
    expect(readTurnState(facts({ attempts: [attempt(600, 'stop'), attempt(300)] }), NOW)).toBe('stopped');
  });

  it('tentativi interrotti dal sonno del computer: non contano tra i tre e non fanno aspettare (puntata 107)', () => {
    const slept = (minutes: number) => attempt(minutes, 'ignore');
    expect(readTurnState(facts({ attempts: [slept(90), slept(60), slept(30), slept(1)] }), NOW)).toBe('due');
    expect(readTurnState(facts({ attempts: [attempt(90), slept(60), attempt(40), slept(1)] }), NOW)).toBe('due');
    expect(readTurnState(facts({ attempts: [attempt(90), attempt(60), slept(30), attempt(20)] }), NOW)).toBe('stopped');
    expect(readTurnState(facts({ attempts: [attempt(5), slept(1)] }), NOW)).toBe('waiting');
  });
});

describe('avvisi dei tentativi', () => {
  it('uno ogni tre errori passeggeri di fila', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7].filter(retryFailureNotifies)).toEqual([3, 6]);
  });
});

describe('età dei dati letti', () => {
  const hours = (value: number, ms = 0) => new Date(NOW.getTime() - value * 3_600_000 - ms);

  it('mai letti ⇒ «mai», non vecchi', () => {
    expect(dataAge(null, NOW)).toEqual({ state: 'never' });
  });

  it('vecchi solo oltre le 48 ore esatte', () => {
    expect(DATA_STALE_HOURS).toBe(48);
    expect(dataAge(hours(48), NOW)).toMatchObject({ state: 'fresh', days: 2 });
    expect(dataAge(hours(48, 1), NOW)).toMatchObject({ state: 'stale', days: 2 });
  });

  it('i giorni sono quelli del calendario di Roma', () => {
    expect(dataAge(new Date('2026-12-09T22:59:00.000Z'), NOW)).toMatchObject({ state: 'stale', days: 10 });
    expect(dataAge(new Date('2026-12-09T23:00:00.000Z'), NOW)).toMatchObject({ state: 'stale', days: 9 });
    // attraverso il cambio d'ora di ottobre
    expect(dataAge(new Date('2026-10-24T08:00:00.000Z'), new Date('2026-10-27T08:00:00.000Z'))).toMatchObject({ days: 3 });
  });

  it('un istante appena futuro (orologi diversi) non dà giorni negativi', () => {
    expect(dataAge(new Date('2026-12-19T23:30:00.000Z'), new Date('2026-12-19T22:30:00.000Z'))).toMatchObject({ state: 'fresh', days: 0 });
  });
});
