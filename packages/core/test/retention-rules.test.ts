import { describe, expect, it } from 'vitest';
import {
  DOMAIN_EVENTS_RETENTION_DAYS_RANGE,
  PROPOSED_DOMAIN_EVENTS_RETENTION_DAYS,
  RETENTION_BATCH_SIZE,
  RETENTION_DAILY_MINUTE,
  RETENTION_DAILY_TIME,
  RETENTION_ERROR_CODES,
  RETENTION_MAX_ROWS_PER_RUN,
  RETENTION_RUN_TRANSITIONS,
  RETENTION_TABLES,
  WORKER_INSTANCE_RETENTION_DAYS,
  WORKER_LOST_AFTER_MS,
  checkRetentionSettings,
  domainEventsCutoff,
  nextHourlyTick,
  nextRetentionAt,
  retentionDueDate,
  retentionLockKey,
  retentionResetNeeded,
  workerInstanceDeletable,
  workerInstancesCutoff,
} from '../src/index.js';

const DAY = 86_400_000;

describe('conservazione: costanti', () => {
  it('elenco chiuso delle tabelle e valori fissati', () => {
    expect(RETENTION_TABLES).toEqual(['domain_events', 'worker_instances']);
    expect(PROPOSED_DOMAIN_EVENTS_RETENTION_DAYS).toBe(30);
    expect(DOMAIN_EVENTS_RETENTION_DAYS_RANGE).toEqual({ min: 1, max: 365 });
    expect(WORKER_INSTANCE_RETENTION_DAYS).toBe(90);
    expect(RETENTION_BATCH_SIZE).toBe(5000);
    expect(RETENTION_MAX_ROWS_PER_RUN).toBe(200_000);
    expect(RETENTION_DAILY_TIME).toBe('03:30');
    expect(RETENTION_DAILY_MINUTE).toBe(210);
    expect(RETENTION_ERROR_CODES).toContain('WORKER_LOST');
    expect(RETENTION_RUN_TRANSITIONS.queued).toEqual(['running', 'failed']);
    expect(RETENTION_RUN_TRANSITIONS.completed).toEqual([]);
    expect(retentionLockKey(null)).toBe('iconweave:retention:system');
    expect(retentionLockKey('abc')).toBe('iconweave:retention:abc');
  });
});

describe('impostazioni', () => {
  it('giorni interi da 1 a 365', () => {
    expect(checkRetentionSettings({ domainEventsDays: 1 })).toEqual({ ok: true });
    expect(checkRetentionSettings({ domainEventsDays: 365 })).toEqual({ ok: true });
    for (const bad of [0, 366, 1.5, Number.NaN]) {
      expect(checkRetentionSettings({ domainEventsDays: bad })).toMatchObject({ ok: false, field: 'domainEventsDays' });
    }
  });

  it('date limite', () => {
    const now = new Date('2026-12-01T10:00:00.000Z');
    expect(domainEventsCutoff(now, 30).toISOString()).toBe('2026-11-01T10:00:00.000Z');
    expect(workerInstancesCutoff(now).getTime()).toBe(now.getTime() - 90 * DAY);
  });
});

describe('istanze del worker', () => {
  const now = new Date('2026-12-01T10:00:00.000Z');
  const old = new Date(now.getTime() - 91 * DAY);

  it('chiusa, vecchia e non citata: si toglie', () => {
    expect(workerInstanceDeletable({ stoppedAt: old, lastSeenAt: old, referenced: false }, now)).toBe(true);
    // persa: senza arresto ma battito più vecchio della soglia
    expect(workerInstanceDeletable({ stoppedAt: null, lastSeenAt: old, referenced: false }, now)).toBe(true);
  });

  it('citata, recente o in funzione: resta', () => {
    expect(workerInstanceDeletable({ stoppedAt: old, lastSeenAt: old, referenced: true }, now)).toBe(false);
    const recent = new Date(now.getTime() - 89 * DAY);
    expect(workerInstanceDeletable({ stoppedAt: recent, lastSeenAt: recent, referenced: false }, now)).toBe(false);
    const alive = new Date(now.getTime() - WORKER_LOST_AFTER_MS + 1000);
    expect(workerInstanceDeletable({ stoppedAt: null, lastSeenAt: alive, referenced: false }, now)).toBe(false);
    // esattamente al limite dei 90 giorni: confronto stretto
    const edge = new Date(now.getTime() - 90 * DAY);
    expect(workerInstanceDeletable({ stoppedAt: edge, lastSeenAt: edge, referenced: false }, now)).toBe(false);
  });
});

describe('pianificazione', () => {
  it('dovuta solo dalle 03:30 di Roma', () => {
    // 1 dicembre: Roma = UTC+1
    expect(retentionDueDate(new Date('2026-12-01T02:29:00.000Z'))).toBeNull();
    expect(retentionDueDate(new Date('2026-12-01T02:30:00.000Z'))).toBe('2026-12-01');
    expect(retentionDueDate(new Date('2026-12-01T22:59:00.000Z'))).toBe('2026-12-01');
    // estate: Roma = UTC+2
    expect(retentionDueDate(new Date('2026-07-01T01:29:00.000Z'))).toBeNull();
    expect(retentionDueDate(new Date('2026-07-01T01:30:00.000Z'))).toBe('2026-07-01');
  });

  it('prossima pulizia', () => {
    const tick = new Date('2026-12-01T10:30:00.000Z');
    // prima delle 03:30: oggi alle 03:30
    expect(nextRetentionAt(new Date('2026-12-01T01:00:00.000Z'), { ranToday: false, nextTickAt: tick }).toISOString()).toBe('2026-12-01T02:30:00.000Z');
    // dopo, non ancora fatta: al prossimo giro
    expect(nextRetentionAt(new Date('2026-12-01T10:00:00.000Z'), { ranToday: false, nextTickAt: tick })).toEqual(tick);
    // dopo, già fatta: domani alle 03:30
    expect(nextRetentionAt(new Date('2026-12-01T10:00:00.000Z'), { ranToday: true, nextTickAt: tick }).toISOString()).toBe('2026-12-02T02:30:00.000Z');
  });

  it('prossimo giro orario al minuto 30', () => {
    expect(nextHourlyTick(new Date('2026-12-01T10:10:00.000Z'), 30).toISOString()).toBe('2026-12-01T10:30:00.000Z');
    expect(nextHourlyTick(new Date('2026-12-01T10:30:00.000Z'), 30).toISOString()).toBe('2026-12-01T11:30:00.000Z');
    expect(nextHourlyTick(new Date('2026-12-01T10:45:12.000Z'), 30).toISOString()).toBe('2026-12-01T11:30:00.000Z');
  });
});

describe('flusso degli eventi', () => {
  it('reset solo se la pulizia ha tolto un evento successivo a quello visto', () => {
    expect(retentionResetNeeded(10, null)).toBe(false);
    expect(retentionResetNeeded(10, 10)).toBe(false);
    expect(retentionResetNeeded(10, 9)).toBe(false);
    expect(retentionResetNeeded(10, 11)).toBe(true);
    expect(retentionResetNeeded(0, 1)).toBe(true);
  });
});
