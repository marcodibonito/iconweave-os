import { describe, expect, it } from 'vitest';
import {
  LOAD_THRESHOLD_BOUNDS_COPY,
  LOAD_THRESHOLD_KEY_VALUES,
  loadTestReportObservedSchema,
  loadThresholdSourceSchema,
  loadThresholdsFileSchema,
} from '../src/index.js';

// File delle soglie approvate della prova sotto carico (puntata 71): `docs/capacita/soglie.json`.

const thresholds = {
  delivery_ms_p95: 500,
  l2_denial_ms_p95: 300,
  approval_execution_ms_p95: 1000,
  emergency_stop_activation_ms: 2000,
  queue_pickup_ms_p95: 5000,
  briefing_ms: 15000,
  db_connections_peak: 80,
  process_rss_mb_peak: 1024,
};
const entry = (version: number, approvedAt: string, extra: Record<string, unknown> = {}) => ({
  version,
  approvedAt,
  approvedBy: 'proprietario',
  reason: 'Rapporto pieno guardato',
  thresholds,
  ...extra,
});
const file = (versions: unknown[]) => ({ formatVersion: 1, versions });

describe('soglie della capacità: schema del file', () => {
  it('valido: nessuna versione, una o più in fila con date non decrescenti, rapporto facoltativo', () => {
    expect(loadThresholdsFileSchema.safeParse(file([])).success).toBe(true);
    const ok = file([
      entry(1, '2026-12-03T10:00:00+01:00', { basedOnReport: 'prova-carico-20261202-163129-pieno.json' }),
      entry(2, '2026-12-03T09:00:00Z'),
      entry(3, '2026-12-10T08:00:00.000Z'),
    ]);
    expect(loadThresholdsFileSchema.parse(ok)).toEqual(ok);
    expect(Object.keys(thresholds)).toEqual([...LOAD_THRESHOLD_KEY_VALUES]);
  });

  it('chiavi delle soglie mancanti o in più, campi in più', () => {
    const { briefing_ms: _omitted, ...missing } = thresholds;
    expect(loadThresholdsFileSchema.safeParse(file([entry(1, '2026-12-03T10:00:00Z', { thresholds: missing })])).success).toBe(false);
    expect(loadThresholdsFileSchema.safeParse(file([entry(1, '2026-12-03T10:00:00Z', { thresholds: { ...thresholds, altra: 1 } })])).success).toBe(false);
    expect(loadThresholdsFileSchema.safeParse(file([entry(1, '2026-12-03T10:00:00Z', { note: 'x' })])).success).toBe(false);
    expect(loadThresholdsFileSchema.safeParse({ ...file([]), altro: true }).success).toBe(false);
    expect(loadThresholdsFileSchema.safeParse({ formatVersion: 2, versions: [] }).success).toBe(false);
  });

  it('valori fuori dai limiti di buon senso, non interi o non positivi', () => {
    for (const key of LOAD_THRESHOLD_KEY_VALUES) {
      const { min, max } = LOAD_THRESHOLD_BOUNDS_COPY[key];
      for (const value of [min - 1, max + 1, 1.5, -5, '500']) {
        const bad = file([entry(1, '2026-12-03T10:00:00Z', { thresholds: { ...thresholds, [key]: value } })]);
        expect(loadThresholdsFileSchema.safeParse(bad).success, `${key}=${value}`).toBe(false);
      }
      const edge = file([entry(1, '2026-12-03T10:00:00Z', { thresholds: { ...thresholds, [key]: max } })]);
      expect(loadThresholdsFileSchema.safeParse(edge).success, `${key}=${max}`).toBe(true);
    }
  });

  it('versioni non in fila e date all’indietro', () => {
    for (const versions of [
      [entry(2, '2026-12-03T10:00:00Z')],
      [entry(1, '2026-12-03T10:00:00Z'), entry(1, '2026-12-04T10:00:00Z')],
      [entry(1, '2026-12-03T10:00:00Z'), entry(3, '2026-12-04T10:00:00Z')],
      [entry(1, '2026-12-03T10:00:00Z'), entry(2, '2026-12-03T09:59:59Z')],
    ]) {
      expect(loadThresholdsFileSchema.safeParse(file(versions)).success).toBe(false);
    }
  });

  it('data senza fuso, motivo vuoto o troppo lungo, email in chi approva, rapporto con un altro nome', () => {
    for (const extra of [
      { approvedAt: '2026-12-03T10:00:00' },
      { approvedAt: '03/12/2026' },
      { reason: '   ' },
      { reason: 'x'.repeat(501) },
      { approvedBy: 'proprietario@example.test' },
      { approvedBy: '' },
      { basedOnReport: '../.env' },
      { basedOnReport: 'prova-carico-20261202-163129-pieno.txt' },
    ]) {
      expect(loadThresholdsFileSchema.safeParse(file([entry(1, '2026-12-03T10:00:00Z', extra)])).success, JSON.stringify(extra)).toBe(false);
    }
  });
});

describe('soglie della capacità: provenienza nel rapporto', () => {
  it('proposte oppure approvate con versione, data, autore, motivo e rapporto', () => {
    expect(loadThresholdSourceSchema.parse({ status: 'proposed' })).toEqual({ status: 'proposed' });
    const approved = {
      status: 'approved',
      version: 2,
      approvedAt: '2026-12-03T10:00:00+01:00',
      approvedBy: 'proprietario',
      reason: 'Motivo',
      basedOnReport: null,
    };
    expect(loadThresholdSourceSchema.parse(approved)).toEqual(approved);
    expect(loadThresholdSourceSchema.safeParse({ status: 'proposed', version: 1 }).success).toBe(false);
  });

  it('lettura tollerante dei rapporti salvati, anche di prima (versione 1)', () => {
    const report = { schemaVersion: 1, generatedAt: '2026-12-02T16:31:29.000Z', profile: 'pieno', scenarios: [{ thresholds: [{ key: 'delivery_ms_p95', observed: 12 }] }], altro: 1 };
    expect(loadTestReportObservedSchema.safeParse(report).success).toBe(true);
    expect(loadTestReportObservedSchema.safeParse({ ...report, schemaVersion: 3 }).success).toBe(false);
  });
});
