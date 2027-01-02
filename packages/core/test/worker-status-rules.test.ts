import { describe, expect, it } from 'vitest';
import {
  WORKER_LOST_AFTER_MS,
  type WorkerInstanceFact,
  workerNotRunning,
  workerStartsSince,
  workerStatus,
} from '../src/index.js';

// Stato del worker (puntata 113): regola pura su tutti i casi.

const now = new Date('2027-01-02T10:00:00Z');
const at = (msAgo: number) => new Date(now.getTime() - msAgo);
const instance = (over: Partial<WorkerInstanceFact> = {}): WorkerInstanceFact => ({
  startedAt: at(3_600_000),
  lastSeenAt: at(5_000),
  stoppedAt: null,
  codeVersion: '0086_richiesta_mai_partita',
  ...over,
});

describe('stato del worker', () => {
  it('mai avviato', () => {
    expect(workerStatus([], now)).toEqual({ state: 'never', since: null, lastSeenAt: null, codeVersion: null });
  });

  it('in funzione: da quando è partito, con la versione del codice', () => {
    const row = instance();
    expect(workerStatus([row], now)).toEqual({ state: 'running', since: row.startedAt, lastSeenAt: row.lastSeenAt, codeVersion: row.codeVersion });
  });

  it('arresto ordinato: da quando si è fermato', () => {
    const stoppedAt = at(120_000);
    const status = workerStatus([instance({ stoppedAt, lastSeenAt: stoppedAt })], now);
    expect(status).toMatchObject({ state: 'stopped', since: stoppedAt });
  });

  it('silenzioso oltre la soglia; sul confine vale ancora in funzione, come nel worker', () => {
    expect(workerStatus([instance({ lastSeenAt: at(WORKER_LOST_AFTER_MS) })], now).state).toBe('running');
    const lastSeenAt = at(WORKER_LOST_AFTER_MS + 1);
    expect(workerStatus([instance({ lastSeenAt })], now)).toMatchObject({ state: 'silent', since: lastSeenAt, lastSeenAt });
    expect(workerStatus([instance({ lastSeenAt: at(10_001) })], now, 10_000).state).toBe('silent');
  });

  it('orologio indietro rispetto all\'ultimo segno di vita: in funzione', () => {
    expect(workerStatus([instance({ lastSeenAt: new Date(now.getTime() + 30_000) })], now).state).toBe('running');
  });

  it('più istanze: vince quella in funzione, poi la più recente', () => {
    const oldRunning = instance({ startedAt: at(7_200_000), codeVersion: 'vecchia' });
    const newStopped = instance({ startedAt: at(60_000), stoppedAt: at(30_000), lastSeenAt: at(30_000), codeVersion: 'nuova' });
    expect(workerStatus([newStopped, oldRunning], now)).toMatchObject({ state: 'running', codeVersion: 'vecchia' });
    const silentOld = instance({ startedAt: at(7_200_000), lastSeenAt: at(3_000_000) });
    expect(workerStatus([silentOld, newStopped], now)).toMatchObject({ state: 'stopped', codeVersion: 'nuova' });
    const stoppedOld = instance({ startedAt: at(7_200_000), stoppedAt: at(7_000_000), lastSeenAt: at(7_000_000) });
    const silentNew = instance({ startedAt: at(600_000), lastSeenAt: at(500_000), codeVersion: 'nuova' });
    expect(workerStatus([stoppedOld, silentNew], now)).toMatchObject({ state: 'silent', since: silentNew.lastSeenAt, codeVersion: 'nuova' });
    const twoRunning = [instance({ startedAt: at(900_000), codeVersion: 'a' }), instance({ startedAt: at(300_000), codeVersion: 'b' })];
    expect(workerStatus(twoRunning, now)).toMatchObject({ state: 'running', since: at(300_000), codeVersion: 'b' });
  });

  it('avvii nelle ultime 24 ore, confronto stretto', () => {
    const day = 24 * 3_600_000;
    expect(workerStartsSince([], now)).toBe(0);
    expect(workerStartsSince([{ startedAt: at(day) }, { startedAt: at(day - 1) }, { startedAt: at(0) }], now)).toBe(2);
  });

  it('non in funzione', () => {
    expect(workerNotRunning('running')).toBe(false);
    for (const state of ['stopped', 'silent', 'never'] as const) expect(workerNotRunning(state)).toBe(true);
  });
});
