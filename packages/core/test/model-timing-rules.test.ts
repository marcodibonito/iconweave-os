import { describe, expect, it } from 'vitest';
import {
  LOCAL_MODEL_TIMEOUT_SECONDS,
  MODEL_CALL_ATTEMPTS_MAX,
  MODEL_LEASE_MARGIN_SECONDS,
  MODEL_ROUTES,
  MODEL_ROUTE_TIMEOUT_SECONDS,
  NETWORK_MODEL_TIMEOUT_SECONDS,
  leaseForTimeout,
  reportModelTiming,
  routeTimeoutSeconds,
  routeTiming,
} from '../src/index.js';

describe('tempi per strada dei modelli (puntata 65)', () => {
  it('ogni strada ha un timeout e LM Studio è più lungo delle strade in rete', () => {
    for (const route of MODEL_ROUTES) {
      expect(MODEL_ROUTE_TIMEOUT_SECONDS[route]).toBeGreaterThan(0);
      if (route !== 'lmstudio') expect(MODEL_ROUTE_TIMEOUT_SECONDS.lmstudio).toBeGreaterThan(MODEL_ROUTE_TIMEOUT_SECONDS[route]);
    }
    expect(routeTimeoutSeconds('lmstudio')).toBe(LOCAL_MODEL_TIMEOUT_SECONDS);
    expect(routeTimeoutSeconds('anthropic_api')).toBe(NETWORK_MODEL_TIMEOUT_SECONDS);
  });

  it('il lease supera sempre il timeout più il margine, per ogni strada', () => {
    for (const route of MODEL_ROUTES) {
      const t = routeTiming(route);
      expect(t.leaseSeconds).toBeGreaterThanOrEqual(t.timeoutSeconds + MODEL_LEASE_MARGIN_SECONDS);
      expect(t.leaseSeconds).toBeGreaterThanOrEqual(t.timeoutSeconds * MODEL_CALL_ATTEMPTS_MAX + MODEL_LEASE_MARGIN_SECONDS);
    }
    expect(leaseForTimeout(120)).toBe(360);
    expect(leaseForTimeout(600)).toBe(1320);
  });

  it('un rapporto prende il timeout più lungo tra principale e riserva', () => {
    expect(reportModelTiming(['anthropic_api'])).toEqual({ timeoutSeconds: 120, leaseSeconds: 360 });
    expect(reportModelTiming(['anthropic_api', 'lmstudio'])).toEqual({ timeoutSeconds: 600, leaseSeconds: 1320 });
    expect(reportModelTiming([])).toEqual({ timeoutSeconds: 120, leaseSeconds: 360 });
  });

  it('una strada sconosciuta vale come una strada in rete', () => {
    expect(routeTimeoutSeconds('sconosciuta' as never)).toBe(NETWORK_MODEL_TIMEOUT_SECONDS);
  });
});
