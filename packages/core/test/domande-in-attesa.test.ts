import { describe, expect, it } from 'vitest';
import {
  AGENT_TASK_STATUSES,
  agentTaskOverdue,
  HEARTBEAT_SKIP_RESOLVER,
  HEARTBEAT_STOPPED_CODES,
  heartbeatDueForMessage,
  heartbeatMayRequest,
  heartbeatSkipStillValid,
  heartbeatWaitsForAnswers,
  nextHeartbeatAt,
} from '../src/index.js';

// Il compito che aspetta il proprietario (puntata 98): il battito non rifà le stesse domande, e la scadenza passata.

const T0 = new Date('2026-12-12T09:00:00.000Z');
const HOUR = 3_600_000;
const at = (ms: number) => new Date(T0.getTime() + ms);

describe('il battito aspetta le risposte', () => {
  it('domande aperte sul compito letto da chi le fa ⇒ aspetta; compito cambiato, versione illeggibile o nessuna domanda ⇒ no', () => {
    expect(heartbeatWaitsForAnswers({ readTaskVersion: 2, taskVersion: 2 })).toBe(true);
    expect(heartbeatWaitsForAnswers({ readTaskVersion: 2, taskVersion: 3 })).toBe(false);
    expect(heartbeatWaitsForAnswers({ readTaskVersion: null, taskVersion: 3 })).toBe(false);
    expect(heartbeatWaitsForAnswers(null)).toBe(false);
    expect(heartbeatWaitsForAnswers(undefined)).toBe(false);
  });

  it('finché aspetta non chiede, nemmeno dopo settimane, e il prossimo battito non ha un’ora', () => {
    for (const hours of [1, 23, 24, 25, 24 * 30]) {
      expect(heartbeatMayRequest(at(hours * HOUR), T0, '1h', null, 0, true)).toBe(false);
      expect(heartbeatMayRequest(at(hours * HOUR), T0, '1h', null, 0, false)).toBe(true);
      expect(nextHeartbeatAt(at(hours * HOUR), T0, '1h', null, 0, true)).toBeNull();
    }
    expect(nextHeartbeatAt(at(1), T0, '1h')).toEqual(at(HOUR));
  });

  it('la risposta anticipa il giro una volta sola: conta solo se scritta dopo l’ultima richiesta', () => {
    expect(heartbeatDueForMessage(T0, at(1))).toBe(true);
    expect(heartbeatMayRequest(at(2), T0, '24h', at(1), 0, false)).toBe(true);
    expect(heartbeatDueForMessage(at(2), at(1))).toBe(false);
    expect(heartbeatMayRequest(at(3), at(2), '24h', at(1), 0, false)).toBe(false);
  });

  it('il motivo ha già il suo avviso (non è un battito fermo) e vale solo finché si aspetta', () => {
    expect(HEARTBEAT_SKIP_RESOLVER.QUESTIONS_PENDING).toBe('other');
    expect(HEARTBEAT_STOPPED_CODES).not.toContain('QUESTIONS_PENDING');
    expect(heartbeatSkipStillValid('QUESTIONS_PENDING', { failures: 5, waitsForAnswers: true })).toBe(true);
    expect(heartbeatSkipStillValid('QUESTIONS_PENDING', { failures: 5, waitsForAnswers: false })).toBe(false);
  });
});

describe('scadenza passata', () => {
  it('il giorno stesso non è scaduto, quello dopo sì, secondo il giorno di Roma', () => {
    expect(agentTaskOverdue('open', '2026-12-12', T0)).toBe(false);
    expect(agentTaskOverdue('open', '2026-12-11', T0)).toBe(true);
    expect(agentTaskOverdue('open', '2026-12-13', T0)).toBe(false);
    expect(agentTaskOverdue('open', null, T0)).toBe(false);
    // 23:30 UTC a Roma è già il giorno dopo.
    expect(agentTaskOverdue('open', '2026-12-12', new Date('2026-12-12T22:30:00.000Z'))).toBe(false);
    expect(agentTaskOverdue('open', '2026-12-12', new Date('2026-12-12T23:30:00.000Z'))).toBe(true);
  });

  it('solo un compito attivo: uno proposto o concluso non è in ritardo', () => {
    expect(AGENT_TASK_STATUSES.filter((status) => agentTaskOverdue(status, '2026-12-01', T0)).sort()).toEqual(['blocked', 'in_progress', 'open']);
  });
});
