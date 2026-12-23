import { describe, expect, it } from 'vitest';
import {
  chargedCostEur,
  interruptedCallCostEur,
  interruptedCallDurationMs,
  longestModelLeaseSeconds,
  MODEL_CALL_INTERRUPTED_CODE,
  MODEL_CALL_MAX_DURATION_MS,
  MODEL_CALL_ORPHAN_AFTER_MINUTES,
  modelCallInterruption,
  routeTiming,
  UNCERTAIN_CHARGE_ERROR_CODES,
} from '../src/index.js';

const now = new Date('2026-12-22T10:00:00Z');
const minutesAgo = (m: number) => new Date(now.getTime() - m * 60_000);

describe('chiamate rimaste aperte: quando sono interrotte', () => {
  it('rapporto collegato: interrotta solo quando il rapporto non è più in coda né in corso', () => {
    for (const status of ['queued', 'running']) {
      expect(modelCallInterruption({ status: 'started', startedAt: minutesAgo(5000), owner: { kind: 'report', status }, now })).toBeNull();
    }
    for (const status of ['completed', 'failed', 'denied']) {
      expect(modelCallInterruption({ status: 'started', startedAt: now, owner: { kind: 'report', status }, now })).toBe('report_closed');
    }
  });

  it('riga di confronto: interrotta solo a riga finita', () => {
    for (const status of ['pending', 'running']) {
      expect(modelCallInterruption({ status: 'started', startedAt: minutesAgo(5000), owner: { kind: 'comparison_item', status }, now })).toBeNull();
    }
    for (const status of ['completed', 'failed', 'denied', 'refused', 'skipped', 'cancelled']) {
      expect(modelCallInterruption({ status: 'started', startedAt: now, owner: { kind: 'comparison_item', status }, now })).toBe(
        'comparison_item_closed',
      );
    }
  });

  it('senza padrone: interrotta solo oltre la soglia (uguale non basta)', () => {
    const owner = { kind: 'none' } as const;
    expect(modelCallInterruption({ status: 'started', startedAt: minutesAgo(MODEL_CALL_ORPHAN_AFTER_MINUTES), owner, now })).toBeNull();
    expect(modelCallInterruption({ status: 'started', startedAt: minutesAgo(MODEL_CALL_ORPHAN_AFTER_MINUTES - 1), owner, now })).toBeNull();
    expect(
      modelCallInterruption({ status: 'started', startedAt: new Date(minutesAgo(MODEL_CALL_ORPHAN_AFTER_MINUTES).getTime() - 1), owner, now }),
    ).toBe('orphan_expired');
    expect(modelCallInterruption({ status: 'started', startedAt: minutesAgo(10), owner, now, orphanAfterMinutes: 5 })).toBe('orphan_expired');
  });

  it('una chiamata già chiusa non si chiude di nuovo', () => {
    for (const status of ['completed', 'refused', 'failed', 'denied']) {
      expect(modelCallInterruption({ status, startedAt: minutesAgo(9999), owner: { kind: 'none' }, now })).toBeNull();
      expect(modelCallInterruption({ status, startedAt: now, owner: { kind: 'report', status: 'failed' }, now })).toBeNull();
    }
  });

  it('la soglia è ben oltre il lease più lungo (LM Studio) e oltre la scadenza della coda', () => {
    expect(longestModelLeaseSeconds()).toBe(routeTiming('lmstudio').leaseSeconds);
    expect(MODEL_CALL_ORPHAN_AFTER_MINUTES * 60).toBeGreaterThanOrEqual(2 * longestModelLeaseSeconds());
    expect(MODEL_CALL_ORPHAN_AFTER_MINUTES * 60).toBeGreaterThan(1500);
  });
});

describe('chiamate interrotte: costo e durata', () => {
  it('si addebita tutta la prenotazione, come per un esito incerto', () => {
    expect(interruptedCallCostEur(12_3400n)).toBe(12_3400n);
    expect(interruptedCallCostEur(0n)).toBe(0n);
    expect(interruptedCallCostEur(null)).toBeNull();
    expect(UNCERTAIN_CHARGE_ERROR_CODES).toContain(MODEL_CALL_INTERRUPTED_CODE);
    expect(chargedCostEur({ status: 'failed', errorCode: MODEL_CALL_INTERRUPTED_CODE, usageCost: null, reservationEur: 5_0000n })).toBe(5_0000n);
  });

  it('durata mai negativa e al più un intero a 32 bit', () => {
    expect(interruptedCallDurationMs(now, new Date(now.getTime() + 1250))).toBe(1250);
    expect(interruptedCallDurationMs(now, minutesAgo(1))).toBe(0);
    expect(interruptedCallDurationMs(new Date('2026-01-01T00:00:00Z'), now)).toBe(MODEL_CALL_MAX_DURATION_MS);
  });
});
