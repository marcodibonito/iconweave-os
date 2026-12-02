import { describe, expect, it } from 'vitest';
import {
  composeLoadTestVerdict,
  evaluateThreshold,
  isLoadTestDatabaseName,
  isLoadTestProfileKey,
  LOAD_TEST_PROFILE_KEYS,
  LOAD_TEST_PROFILES,
  loadCheck,
  loadTestReportBaseName,
  nearestRankPercentile,
  observedSustainableConcurrency,
  PROPOSED_LOAD_THRESHOLDS,
  roundMs,
  scenarioCheckOutcome,
  scenarioThresholdOutcome,
  summarizeLatencies,
} from '../src/index.js';

describe('prova sotto carico: percentili nearest-rank', () => {
  it('sempre uno dei valori, mai interpolato; ordine dei valori indifferente', () => {
    const values = Array.from({ length: 20 }, (_, i) => 20 - i); // 20..1
    expect(nearestRankPercentile(values, 50)).toBe(10);
    expect(nearestRankPercentile(values, 95)).toBe(19);
    expect(nearestRankPercentile(values, 99)).toBe(20);
    expect(nearestRankPercentile(values, 100)).toBe(20);
    expect(nearestRankPercentile([7], 1)).toBe(7);
    expect(nearestRankPercentile([3, 1, 2], 50)).toBe(2);
    expect(nearestRankPercentile([1, 2, 3, 4], 50)).toBe(2);
    expect(nearestRankPercentile([1, 2, 3, 4], 51)).toBe(3);
  });

  it('cento valori: p95 è il 95°, p99 il 99°', () => {
    const values = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(summarizeLatencies(values)).toEqual({ count: 100, p50: 50, p95: 95, p99: 99, max: 100 });
  });

  it('nessun valore ⇒ null; percentile fuori intervallo o valore non finito ⇒ errore', () => {
    expect(summarizeLatencies([])).toEqual({ count: 0, p50: null, p95: null, p99: null, max: null });
    expect(() => nearestRankPercentile([1], 0)).toThrow(RangeError);
    expect(() => nearestRankPercentile([1], 101)).toThrow(RangeError);
    expect(() => nearestRankPercentile([1, Number.NaN], 50)).toThrow(RangeError);
  });

  it('non modifica l’elenco ricevuto; arrotondamento al decimo', () => {
    const values = [3, 1, 2];
    nearestRankPercentile(values, 50);
    expect(values).toEqual([3, 1, 2]);
    expect(roundMs(1.25)).toBe(1.3);
    expect(roundMs(0.04)).toBe(0);
  });
});

describe('prova sotto carico: controlli, soglie e verdetto', () => {
  it('un controllo passa solo con l’osservato uguale all’atteso, tipo compreso', () => {
    expect(loadCheck('A', 'a', 3, 3).outcome).toBe('passed');
    expect(loadCheck('A', 'a', 3, 4).outcome).toBe('failed');
    expect(loadCheck('A', 'a', 0, '0').outcome).toBe('failed');
    expect(loadCheck('A', 'a', true, true).outcome).toBe('passed');
  });

  it('soglie proposte: uguale al limite è entro, oltre è over, senza valore non misurata', () => {
    const limit = PROPOSED_LOAD_THRESHOLDS.delivery_ms_p95.limit;
    expect(evaluateThreshold('delivery_ms_p95', limit).outcome).toBe('within');
    expect(evaluateThreshold('delivery_ms_p95', limit + 0.1).outcome).toBe('over');
    expect(evaluateThreshold('delivery_ms_p95', null)).toMatchObject({ outcome: 'not_measured', observed: null, unit: 'ms' });
    expect(scenarioThresholdOutcome([])).toBe('within');
    expect(scenarioThresholdOutcome([evaluateThreshold('briefing_ms', null)])).toBe('over');
  });

  it('esito dello scenario: un controllo fallito, nessun controllo o un’interruzione ⇒ failed', () => {
    const ok = loadCheck('A', 'a', 1, 1);
    const ko = loadCheck('B', 'b', 1, 2);
    expect(scenarioCheckOutcome([ok])).toBe('passed');
    expect(scenarioCheckOutcome([ok, ko])).toBe('failed');
    expect(scenarioCheckOutcome([])).toBe('failed');
    expect(scenarioCheckOutcome([ok], true)).toBe('failed');
  });

  it('verdetto: soglia superata non fa fallire, un controllo fallito sì; interruzione ⇒ uscita 1', () => {
    const ok = loadCheck('A', 'a', 1, 1);
    const over = evaluateThreshold('delivery_ms_p95', 99_999);
    const slow = { checks: [ok], thresholds: [over], interrupted: false, concurrency: 8 };
    const fast = { checks: [ok], thresholds: [evaluateThreshold('delivery_ms_p95', 1)], interrupted: false, concurrency: 4 };
    expect(composeLoadTestVerdict([slow, fast], false)).toEqual({
      outcome: 'passed',
      thresholds: 'over',
      checksTotal: 2,
      checksFailed: 0,
      thresholdsOver: 1,
      thresholdsNotMeasured: 0,
      exitCode: 0,
    });
    const failing = { ...fast, checks: [loadCheck('B', 'b', 0, 1)] };
    expect(composeLoadTestVerdict([fast, failing], false)).toMatchObject({ outcome: 'failed', checksFailed: 1, exitCode: 1 });
    expect(composeLoadTestVerdict([fast], true)).toMatchObject({ outcome: 'failed', exitCode: 1 });
    expect(composeLoadTestVerdict([], false)).toMatchObject({ outcome: 'failed', exitCode: 1 });
    // concorrenza sostenibile: solo dagli scenari riusciti ed entro le soglie
    expect(observedSustainableConcurrency([slow, fast])).toBe(4);
    expect(observedSustainableConcurrency([slow])).toBeNull();
  });
});

describe('prova sotto carico: profili, nomi e file', () => {
  it('due profili scritti nel codice; il piccolo è davvero piccolo', () => {
    expect(LOAD_TEST_PROFILE_KEYS).toEqual(['piccolo', 'pieno']);
    expect(isLoadTestProfileKey('piccolo')).toBe(true);
    expect(isLoadTestProfileKey('medio')).toBe(false);
    const small = LOAD_TEST_PROFILES.piccolo;
    const full = LOAD_TEST_PROFILES.pieno;
    expect(small.expectedSeconds).toBeLessThanOrEqual(20);
    expect(full.deliveries.actions).toBeGreaterThan(small.deliveries.actions);
    expect(full.queue.jobs).toBeGreaterThan(small.queue.jobs);
    for (const profile of [small, full]) {
      expect(profile.deliveries.copies).toBeGreaterThanOrEqual(2);
      expect(profile.emergencyStop.timeoutMs).toBeGreaterThan(profile.emergencyStop.callDelayMs);
      expect(Object.isFrozen(profile)).toBe(true);
    }
  });

  it('nome del database usa e getta: solo iw_load_ con 16 cifre esadecimali minuscole', () => {
    expect(isLoadTestDatabaseName('iw_load_0123456789abcdef')).toBe(true);
    for (const name of ['postgres', 'iconweave', 'iw_load_0123456789ABCDEF', 'iw_load_0123', 'iw_load_0123456789abcdef0', 'x_iw_load_0123456789abcdef']) {
      expect(isLoadTestDatabaseName(name), name).toBe(false);
    }
  });

  it('nome dei file del rapporto con data e ora UTC e profilo', () => {
    expect(loadTestReportBaseName(new Date('2026-12-02T08:05:09.000Z'), 'piccolo')).toBe('prova-carico-20261202-080509-piccolo');
  });
});
