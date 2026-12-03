import { describe, expect, it } from 'vitest';
import {
  applyLoadThresholdLimits,
  type ApprovedLoadThresholdVersion,
  buildNextLoadThresholdVersion,
  checkLoadThresholdVersions,
  classifyThresholdChange,
  effectiveLoadThresholds,
  evaluateThreshold,
  isLoadThresholdApproverAllowed,
  isLoadThresholdKey,
  isLoadThresholdLimitAllowed,
  LOAD_THRESHOLD_BOUNDS,
  LOAD_THRESHOLD_KEYS,
  type LoadThresholdLimits,
  PROPOSED_LOAD_THRESHOLDS,
  proposedLoadThresholdLimits,
} from '../src/index.js';

// Soglie approvate della prova sotto carico (puntata 71): regole pure.

const proposed = proposedLoadThresholdLimits();
const limits = (patch: Partial<Record<keyof LoadThresholdLimits, number>> = {}): LoadThresholdLimits => ({ ...proposed, ...patch });
const version = (n: number, approvedAt: string, patch: Partial<Record<keyof LoadThresholdLimits, number>> = {}): ApprovedLoadThresholdVersion => ({
  version: n,
  approvedAt,
  approvedBy: 'proprietario',
  reason: `Motivo ${n}`,
  thresholds: limits(patch),
});

describe('soglie della capacità: chiavi, proposti e limiti di buon senso', () => {
  it('le chiavi sono quelle delle soglie proposte, ognuna con limiti e un proposto dentro i limiti', () => {
    expect([...LOAD_THRESHOLD_KEYS].sort()).toEqual(Object.keys(PROPOSED_LOAD_THRESHOLDS).sort());
    expect(Object.keys(LOAD_THRESHOLD_BOUNDS).sort()).toEqual([...LOAD_THRESHOLD_KEYS].sort());
    for (const key of LOAD_THRESHOLD_KEYS) {
      expect(isLoadThresholdKey(key)).toBe(true);
      expect(proposed[key]).toBe(PROPOSED_LOAD_THRESHOLDS[key].limit);
      expect(isLoadThresholdLimitAllowed(key, proposed[key])).toBe(true);
    }
    expect(isLoadThresholdKey('altro')).toBe(false);
  });

  it('valori ammessi: interi positivi dentro i limiti, estremi compresi', () => {
    const { min, max } = LOAD_THRESHOLD_BOUNDS.delivery_ms_p95;
    expect(isLoadThresholdLimitAllowed('delivery_ms_p95', min)).toBe(true);
    expect(isLoadThresholdLimitAllowed('delivery_ms_p95', max)).toBe(true);
    for (const bad of [0, -1, max + 1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(isLoadThresholdLimitAllowed('delivery_ms_p95', bad), String(bad)).toBe(false);
    }
  });

  it('chi approva: testo breve su una riga, mai un indirizzo email', () => {
    expect(isLoadThresholdApproverAllowed('proprietario')).toBe(true);
    for (const bad of ['', ' proprietario', 'a@b.it', 'riga\nnuova', 'x'.repeat(61)]) expect(isLoadThresholdApproverAllowed(bad), bad).toBe(false);
  });
});

describe('soglie della capacità: soglie in vigore', () => {
  it('nessuna versione ⇒ le proposte', () => {
    expect(effectiveLoadThresholds([])).toEqual({ source: { status: 'proposed' }, limits: proposed });
  });

  it('con versioni vale l’ultima, con la sua provenienza', () => {
    const v1 = version(1, '2026-12-03T10:00:00+01:00', { delivery_ms_p95: 400 });
    const v2 = { ...version(2, '2026-12-04T10:00:00+01:00', { delivery_ms_p95: 700 }), basedOnReport: 'prova-carico-20261202-163129-pieno.json' };
    const effective = effectiveLoadThresholds([v1, v2]);
    expect(effective.limits.delivery_ms_p95).toBe(700);
    expect(effective.source).toEqual({
      status: 'approved',
      version: 2,
      approvedAt: '2026-12-04T10:00:00+01:00',
      approvedBy: 'proprietario',
      reason: 'Motivo 2',
      basedOnReport: 'prova-carico-20261202-163129-pieno.json',
    });
    expect(effectiveLoadThresholds([v1]).source).toMatchObject({ version: 1, basedOnReport: null });
  });

  it('il confronto usa il limite in uso e riporta il proposto accanto', () => {
    const approved = limits({ delivery_ms_p95: 800 });
    expect(evaluateThreshold('delivery_ms_p95', 600, approved)).toMatchObject({ limit: 800, proposedLimit: 500, outcome: 'within' });
    expect(evaluateThreshold('delivery_ms_p95', 600)).toMatchObject({ limit: 500, proposedLimit: 500, outcome: 'over' });
    const reevaluated = applyLoadThresholdLimits([evaluateThreshold('delivery_ms_p95', 600), evaluateThreshold('briefing_ms', null)], approved);
    expect(reevaluated.map((t) => [t.key, t.limit, t.observed, t.outcome])).toEqual([
      ['delivery_ms_p95', 800, 600, 'within'],
      ['briefing_ms', 15000, null, 'not_measured'],
    ]);
  });
});

describe('soglie della capacità: ordine delle versioni', () => {
  it('versioni in fila da 1 e date non decrescenti (stesso istante ammesso)', () => {
    expect(checkLoadThresholdVersions([])).toEqual([]);
    expect(
      checkLoadThresholdVersions([
        version(1, '2026-12-03T10:00:00+01:00'),
        version(2, '2026-12-03T09:00:00Z'), // stesso istante, altro fuso
        version(3, '2026-12-05T08:00:00Z'),
      ]),
    ).toEqual([]);
  });

  it('numeri fuori fila, date all’indietro o illeggibili', () => {
    expect(checkLoadThresholdVersions([version(2, '2026-12-03T10:00:00Z')])).toEqual([{ index: 0, code: 'VERSION_NOT_IN_SEQUENCE' }]);
    expect(checkLoadThresholdVersions([version(1, '2026-12-03T10:00:00Z'), version(3, '2026-12-04T10:00:00Z')])).toEqual([
      { index: 1, code: 'VERSION_NOT_IN_SEQUENCE' },
    ]);
    expect(checkLoadThresholdVersions([version(1, '2026-12-03T10:00:00Z'), version(2, '2026-12-02T10:00:00Z')])).toEqual([
      { index: 1, code: 'DATE_BACKWARDS' },
    ]);
    expect(checkLoadThresholdVersions([version(1, 'ieri')])).toEqual([{ index: 0, code: 'DATE_INVALID' }]);
  });
});

describe('soglie della capacità: allentare o restringere', () => {
  it('un limite più alto allenta, più basso restringe, uguale resta', () => {
    const changes = classifyThresholdChange(proposed, limits({ delivery_ms_p95: 600, l2_denial_ms_p95: 200 }));
    expect(changes.map((c) => c.key)).toEqual([...LOAD_THRESHOLD_KEYS]);
    expect(changes.find((c) => c.key === 'delivery_ms_p95')).toEqual({ key: 'delivery_ms_p95', previous: 500, next: 600, change: 'loosened' });
    expect(changes.find((c) => c.key === 'l2_denial_ms_p95')).toEqual({ key: 'l2_denial_ms_p95', previous: 300, next: 200, change: 'tightened' });
    expect(changes.filter((c) => c.change === 'unchanged')).toHaveLength(LOAD_THRESHOLD_KEYS.length - 2);
  });
});

describe('soglie della capacità: nuova versione', () => {
  const base = {
    thresholds: limits({ delivery_ms_p95: 450 }),
    reason: '  Prova piena del 2/12 guardata  ',
    approvedBy: 'proprietario',
    approvedAt: '2026-12-03T10:00:00+01:00',
    basedOnReport: 'prova-carico-20261202-163129-pieno.json',
  };

  it('prima versione: numero 1, motivo senza spazi ai lati, rapporto guardato', () => {
    const built = buildNextLoadThresholdVersion({ ...base, previous: [] });
    expect(built).toEqual({
      ok: true,
      version: {
        version: 1,
        approvedAt: '2026-12-03T10:00:00+01:00',
        approvedBy: 'proprietario',
        reason: 'Prova piena del 2/12 guardata',
        basedOnReport: 'prova-carico-20261202-163129-pieno.json',
        thresholds: base.thresholds,
      },
    });
    const noReport = buildNextLoadThresholdVersion({ ...base, previous: [], basedOnReport: null });
    expect(noReport.ok && 'basedOnReport' in noReport.version).toBe(false);
  });

  it('versione successiva in fondo, mai prima dell’ultima data', () => {
    const previous = [version(1, '2026-12-03T10:00:00+01:00'), version(2, '2026-12-04T10:00:00+01:00')];
    const built = buildNextLoadThresholdVersion({ ...base, previous, approvedAt: '2026-12-05T10:00:00+01:00' });
    expect(built.ok && built.version.version).toBe(3);
    expect(buildNextLoadThresholdVersion({ ...base, previous, approvedAt: '2026-12-03T10:00:00+01:00' })).toEqual({
      ok: false,
      errors: [{ code: 'DATE_BACKWARDS' }],
    });
  });

  it('rifiuta valori fuori limite, motivo vuoto o lungo, email, rapporto con altro nome, versioni precedenti rotte', () => {
    const result = buildNextLoadThresholdVersion({
      previous: [version(2, '2026-12-01T10:00:00Z')],
      thresholds: limits({ delivery_ms_p95: 0, process_rss_mb_peak: 1_000_000 }),
      reason: '   ',
      approvedBy: 'marco@example.test',
      approvedAt: '2026-12-03T10:00:00Z',
      basedOnReport: '../segreti.json',
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toEqual([
      { code: 'PREVIOUS_VERSIONS_INVALID' },
      { code: 'THRESHOLD_OUT_OF_BOUNDS', key: 'delivery_ms_p95' },
      { code: 'THRESHOLD_OUT_OF_BOUNDS', key: 'process_rss_mb_peak' },
      { code: 'REASON_MISSING' },
      { code: 'APPROVED_BY_INVALID' },
      { code: 'REPORT_NAME_INVALID' },
    ]);
    expect(buildNextLoadThresholdVersion({ ...base, previous: [], reason: 'x'.repeat(501) })).toEqual({ ok: false, errors: [{ code: 'REASON_TOO_LONG' }] });
    expect(buildNextLoadThresholdVersion({ ...base, previous: [], approvedAt: 'oggi' })).toEqual({ ok: false, errors: [{ code: 'DATE_INVALID' }] });
  });
});
