import { describe, expect, it } from 'vitest';
import {
  AGENT_TASK_STATUSES,
  AGENT_TASK_TRANSITIONS,
  AGENT_TASK_UPDATE_TASK_KEYS,
  HEARTBEAT_INTERVALS,
  HEARTBEAT_INTERVAL_MINUTES,
  MODEL_TASKS,
  agentTaskDaysToDeadline,
  agentTaskUpdateKey,
  checkAgentTaskTransition,
  heartbeatBeatsInMonth,
  heartbeatDue,
  heartbeatMonthEstimate,
  heartbeatNothingNew,
  isAgentTaskTransitionAllowed,
  isHeartbeatInterval,
  nextHeartbeatAt,
  type AgentTaskStatus,
} from '../src/index.js';

const ALLOWED: [AgentTaskStatus, AgentTaskStatus][] = [
  ['proposed', 'open'],
  ['proposed', 'rejected'],
  ['open', 'in_progress'],
  ['open', 'blocked'],
  ['open', 'done'],
  ['open', 'cancelled'],
  ['in_progress', 'blocked'],
  ['in_progress', 'done'],
  ['in_progress', 'cancelled'],
  ['blocked', 'open'],
  ['blocked', 'in_progress'],
  ['blocked', 'cancelled'],
];

describe('transizioni dei compiti', () => {
  for (const from of AGENT_TASK_STATUSES) {
    for (const to of AGENT_TASK_STATUSES) {
      const allowed = ALLOWED.some(([f, t]) => f === from && t === to);
      it(`${from} → ${to} ${allowed ? 'ammessa' : 'vietata'}`, () => {
        expect(isAgentTaskTransitionAllowed(from, to)).toBe(allowed);
      });
    }
  }

  it('gli stati finali non hanno uscite', () => {
    expect(AGENT_TASK_TRANSITIONS.done).toEqual([]);
    expect(AGENT_TASK_TRANSITIONS.rejected).toEqual([]);
    expect(AGENT_TASK_TRANSITIONS.cancelled).toEqual([]);
  });

  it('motivo obbligatorio per blocked, rejected e cancelled', () => {
    expect(checkAgentTaskTransition('open', 'blocked', null)).toEqual({ ok: false, issue: 'REASON_REQUIRED' });
    expect(checkAgentTaskTransition('open', 'cancelled', '   ')).toEqual({ ok: false, issue: 'REASON_REQUIRED' });
    expect(checkAgentTaskTransition('proposed', 'rejected', undefined)).toEqual({ ok: false, issue: 'REASON_REQUIRED' });
    expect(checkAgentTaskTransition('open', 'blocked', 'Aspetto il cliente')).toEqual({ ok: true });
    expect(checkAgentTaskTransition('open', 'done', null)).toEqual({ ok: true });
    expect(checkAgentTaskTransition('open', 'done', 'x'.repeat(501))).toEqual({ ok: false, issue: 'REASON_TOO_LONG' });
    expect(checkAgentTaskTransition('done', 'open', 'riapro')).toEqual({ ok: false, issue: 'TRANSITION_NOT_ALLOWED' });
  });
});

describe('compiti di aggiornamento', () => {
  it('uno per agente, nel registro dei modelli, dati riservati con risposta strutturata', () => {
    expect(AGENT_TASK_UPDATE_TASK_KEYS.map((k) => k.split('.')[0])).toEqual(['ceo', 'cfo', 'cmo', 'cto', 'rnd']);
    for (const key of AGENT_TASK_UPDATE_TASK_KEYS) {
      expect(MODEL_TASKS[key].dataClass).toBe('confidential');
      expect(MODEL_TASKS[key].needs.structuredOutput).toBe(true);
    }
    expect(agentTaskUpdateKey('cfo')).toBe('cfo.task_update');
  });

  it('giorni alla scadenza nel fuso di Roma', () => {
    // 23:30 UTC del 30/11 è già il primo dicembre a Roma
    const now = new Date('2026-11-30T23:30:00Z');
    expect(agentTaskDaysToDeadline('2026-12-01', now)).toBe(0);
    expect(agentTaskDaysToDeadline('2026-11-30', now)).toBe(-1);
    expect(agentTaskDaysToDeadline('2026-12-08', now)).toBe(7);
    expect(agentTaskDaysToDeadline(null, now)).toBeNull();
  });
});

describe('battito', () => {
  const now = new Date('2026-11-27T10:00:00Z');

  it('intervalli ammessi, nessun predefinito', () => {
    expect(HEARTBEAT_INTERVALS).toEqual(['15m', '30m', '1h', '2h', '4h', '6h', '12h', '24h']);
    expect(isHeartbeatInterval('1h')).toBe(true);
    expect(isHeartbeatInterval('45m')).toBe(false);
    expect(isHeartbeatInterval('__proto__')).toBe(false);
  });

  for (const interval of HEARTBEAT_INTERVALS) {
    const ms = HEARTBEAT_INTERVAL_MINUTES[interval] * 60_000;
    it(`intervallo ${interval}: dovuto solo dopo ${HEARTBEAT_INTERVAL_MINUTES[interval]} minuti`, () => {
      expect(heartbeatDue(now, null, interval)).toBe(true);
      expect(heartbeatDue(now, new Date(now.getTime() - ms + 1000), interval)).toBe(false);
      expect(heartbeatDue(now, new Date(now.getTime() - ms), interval)).toBe(true);
      const last = new Date(now.getTime() - 60_000);
      expect(nextHeartbeatAt(now, last, interval)?.getTime()).toBe(ms > 60_000 ? last.getTime() + ms : now.getTime());
      expect(heartbeatBeatsInMonth(now, interval)).toBeGreaterThanOrEqual(1);
    });
  }

  it('battiti del mese fino alla mezzanotte di Roma del primo del mese dopo', () => {
    // 30/11 alle 23:00 di Roma (22:00 UTC): un'ora al primo dicembre
    const late = new Date('2026-11-30T22:00:00Z');
    expect(heartbeatBeatsInMonth(late, '15m')).toBe(4);
    expect(heartbeatBeatsInMonth(late, '1h')).toBe(1);
    expect(heartbeatBeatsInMonth(late, '24h')).toBe(1);
    // 27/11 alle 11:00 di Roma: 3 giorni e 13 ore
    expect(heartbeatBeatsInMonth(now, '24h')).toBe(4);
    expect(heartbeatBeatsInMonth(now, '12h')).toBe(8);
  });

  it('stima del mese: costo massimo × battiti, null senza costo', () => {
    expect(heartbeatMonthEstimate([1000n, 2000n], 4)).toBe(12000n);
    expect(heartbeatMonthEstimate([], 4)).toBe(0n);
    expect(heartbeatMonthEstimate([1000n, null], 4)).toBeNull();
    expect(heartbeatMonthEstimate([1000n], -1)).toBeNull();
  });

  it('nulla di nuovo: stesso compito e stesse note da meno di 24 ore', () => {
    const recent = { finishedAt: new Date(now.getTime() - 3_600_000), taskVersion: 3, noteCount: 2 };
    expect(heartbeatNothingNew({ now, lastCompleted: recent, taskVersion: 3, noteCount: 2 })).toBe(true);
    expect(heartbeatNothingNew({ now, lastCompleted: recent, taskVersion: 4, noteCount: 2 })).toBe(false);
    expect(heartbeatNothingNew({ now, lastCompleted: recent, taskVersion: 3, noteCount: 3 })).toBe(false);
    expect(heartbeatNothingNew({ now, lastCompleted: null, taskVersion: 3, noteCount: 2 })).toBe(false);
    const old = { ...recent, finishedAt: new Date(now.getTime() - 24 * 3_600_000) };
    expect(heartbeatNothingNew({ now, lastCompleted: old, taskVersion: 3, noteCount: 2 })).toBe(false);
  });
});

describe('battito anticipato da un messaggio in attesa (puntata 87)', () => {
  it('un messaggio scritto dopo l’ultima richiesta rende dovuto l’aggiornamento; uno già visto no', async () => {
    const { heartbeatDueForMessage, heartbeatDueNow, nextHeartbeatAt: next } = await import('../src/agent-task-rules.js');
    const now = new Date('2026-12-12T10:00:00.000Z');
    const last = new Date('2026-12-12T09:50:00.000Z');
    expect(heartbeatDueForMessage(last, null)).toBe(false);
    expect(heartbeatDueForMessage(last, new Date('2026-12-12T09:55:00.000Z'))).toBe(true);
    expect(heartbeatDueForMessage(last, new Date('2026-12-12T09:40:00.000Z'))).toBe(false);
    expect(heartbeatDueForMessage(last, last)).toBe(false);
    expect(heartbeatDueForMessage(null, new Date('2026-12-12T09:40:00.000Z'))).toBe(true);
    // intervallo di un'ora non passato: solo il messaggio lo anticipa
    expect(heartbeatDueNow(now, last, '1h')).toBe(false);
    expect(heartbeatDueNow(now, last, '1h', new Date('2026-12-12T09:55:00.000Z'))).toBe(true);
    expect(heartbeatDueNow(now, last, '1h', new Date('2026-12-12T09:40:00.000Z'))).toBe(false);
    expect(next(now, last, '1h', new Date('2026-12-12T09:55:00.000Z'))).toEqual(now);
    expect(next(now, last, '1h')).toEqual(new Date('2026-12-12T10:50:00.000Z'));
  });
});
