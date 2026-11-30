import { describe, expect, it } from 'vitest';
import {
  INTERRUPTED_WORK_KINDS,
  WORKER_HEARTBEAT_INTERVAL_MS,
  WORKER_LOST_AFTER_MS,
  interruptedWorkEffect,
  interruptedWorkPicker,
  interruptionStale,
  isInterruptionCode,
  workerInstanceLost,
} from '../src/index.js';

describe('lavoro interrotto (T05, T12)', () => {
  it('riconosce i soli codici di interruzione', () => {
    expect(isInterruptionCode('WORKER_STOPPED')).toBe(true);
    expect(isInterruptionCode('WORKER_LOST')).toBe(true);
    expect(isInterruptionCode('LEASE_EXPIRED')).toBe(true);
    expect(isInterruptionCode('QUEUE_EXPIRED')).toBe(false);
    expect(isInterruptionCode(null)).toBe(false);
  });

  it('un battito perso più volte prima di dire persa l\'istanza', () => {
    expect(WORKER_LOST_AFTER_MS).toBeGreaterThanOrEqual(WORKER_HEARTBEAT_INTERVAL_MS * 3);
    const now = new Date('2026-11-30T10:00:00Z');
    expect(workerInstanceLost({ stoppedAt: null, lastSeenAt: new Date(now.getTime() - 60_000) }, now)).toBe(false);
    expect(workerInstanceLost({ stoppedAt: null, lastSeenAt: new Date(now.getTime() - 60_001) }, now)).toBe(true);
    expect(workerInstanceLost({ stoppedAt: now, lastSeenAt: new Date(0) }, now)).toBe(false);
  });

  it('chi riprende', () => {
    expect(interruptedWorkPicker('agent_report', 'manual')).toBe('owner');
    expect(interruptedWorkPicker('agent_report', 'scheduled')).toBe('schedule');
    expect(interruptedWorkPicker('agent_report', 'heartbeat')).toBe('schedule');
    expect(interruptedWorkPicker('model_comparison', null)).toBe('owner');
    expect(interruptedWorkPicker('ledger', null)).toBe('owner');
    expect(interruptedWorkPicker('backup', 'manual')).toBe('owner');
    expect(interruptedWorkPicker('backup', 'scheduled')).toBe('schedule');
    expect(interruptedWorkPicker('import', 'schedule')).toBe('schedule');
  });

  it('effetto possibile', () => {
    expect(interruptedWorkEffect('agent_report')).toBe('model_cost');
    expect(interruptedWorkEffect('model_comparison')).toBe('model_cost');
    expect(interruptedWorkEffect('ledger')).toBe('external_uncertain');
    expect(interruptedWorkEffect('calendar')).toBe('none');
    expect(interruptedWorkEffect('calendar', true)).toBe('external_uncertain');
    for (const kind of ['backup', 'import', 'mail'] as const) expect(interruptedWorkEffect(kind)).toBe('none');
    expect(INTERRUPTED_WORK_KINDS).toHaveLength(7);
  });

  it('aperta da troppo solo oltre 24 ore e solo se non ripresa', () => {
    const now = new Date('2026-11-30T10:00:00Z');
    const day = 24 * 3_600_000;
    expect(interruptionStale({ state: 'open', at: new Date(now.getTime() - day) }, now)).toBe(false);
    expect(interruptionStale({ state: 'open', at: new Date(now.getTime() - day - 1) }, now)).toBe(true);
    expect(interruptionStale({ state: 'resumed', at: new Date(0) }, now)).toBe(false);
  });
});
