import {
  AGENT_REPORT_LEASE_SECONDS,
  AGENT_REPORT_QUEUE_OPTIONS,
  INTERRUPTED_WORK_EFFECT_VALUES,
  INTERRUPTED_WORK_KIND_VALUES,
  INTERRUPTED_WORK_PICKER_VALUES,
  INTERRUPTED_WORK_STATE_VALUES,
  INTERRUPTED_WORK_WINDOW_DAYS_VALUE,
  MODEL_COMPARISON_OUTCOME_CODES,
} from '@iconweave/contracts';
import {
  INTERRUPTED_WORK_EFFECTS,
  INTERRUPTED_WORK_KINDS,
  INTERRUPTED_WORK_PICKERS,
  INTERRUPTED_WORK_STATES,
  INTERRUPTED_WORK_WINDOW_DAYS,
  INTERRUPTION_CODES,
  MODEL_ROUTES,
  routeTiming,
} from '@iconweave/core';
import { describe, expect, it } from 'vitest';

// Le costanti del lavoro interrotto nei contratti sono copie di quelle di core (i contratti non dipendono da core).
describe('lavoro interrotto: copie dei contratti uguali a core', () => {
  it('tipi, stati, chi riprende, effetti e finestra', () => {
    expect([...INTERRUPTED_WORK_KIND_VALUES]).toEqual([...INTERRUPTED_WORK_KINDS]);
    expect([...INTERRUPTED_WORK_STATE_VALUES]).toEqual([...INTERRUPTED_WORK_STATES]);
    expect([...INTERRUPTED_WORK_PICKER_VALUES]).toEqual([...INTERRUPTED_WORK_PICKERS]);
    expect([...INTERRUPTED_WORK_EFFECT_VALUES]).toEqual([...INTERRUPTED_WORK_EFFECTS]);
    expect(INTERRUPTED_WORK_WINDOW_DAYS_VALUE).toBe(INTERRUPTED_WORK_WINDOW_DAYS);
  });

  it('i codici d\'interruzione dei confronti sono quelli di core', () => {
    const codes = [MODEL_COMPARISON_OUTCOME_CODES.workerStopped, MODEL_COMPARISON_OUTCOME_CODES.workerLost, MODEL_COMPARISON_OUTCOME_CODES.leaseExpired];
    expect(codes.sort()).toEqual([...INTERRUPTION_CODES].sort());
  });
});

describe('tempi dei rapporti e della coda', () => {
  it('la scadenza del lavoro supera il lease più lungo; il lease predefinito è quello delle strade in rete', () => {
    const longest = Math.max(...MODEL_ROUTES.map((route) => routeTiming(route).leaseSeconds));
    expect(AGENT_REPORT_QUEUE_OPTIONS.expireInSeconds).toBeGreaterThan(longest);
    expect(AGENT_REPORT_LEASE_SECONDS).toBe(routeTiming('anthropic_api').leaseSeconds);
  });
});
