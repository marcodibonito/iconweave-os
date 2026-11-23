import { describe, expect, it } from 'vitest';
import { AUDIT_KINDS, GATE_EVIDENCE_CATALOG, GATE_KEY_VALUES, gateDecisionCreateSchema, isGateKeyValue } from '../src/index.js';

// Verbale di un gate (migrazione 0048): forma della richiesta con il campo che non va; la coerenza con le evidenze, la
// decisione e le date la controlla l'API.

const valid = {
  expectedVersion: 0,
  decision: 'go_limited',
  releasedVersion: 'v0.1 pilota',
  ownerName: 'Proprietario',
  reviewOn: '2026-12-15',
  reason: 'Perimetro limitato provato',
};

const fieldOf = (body: unknown): string | undefined => {
  const parsed = gateDecisionCreateSchema.safeParse(body);
  if (parsed.success) return undefined;
  const issue = parsed.error.issues[0];
  const keys = issue && issue.code === 'unrecognized_keys' ? issue.keys : [];
  return [...(issue?.path ?? []), ...keys].join('.');
};

describe('verbale di un gate', () => {
  it('richiesta minima: elenchi vuoti per difetto, testi facoltativi assenti', () => {
    const parsed = gateDecisionCreateSchema.parse(valid);
    expect(parsed).toMatchObject({ ...valid, attested: [], acknowledgedUnmet: [] });
    expect(parsed.resubmitConditions).toBeUndefined();
  });

  it('testi facoltativi: vuoto ⇒ null; spazi tolti', () => {
    const parsed = gateDecisionCreateSchema.parse({ ...valid, residualDefects: '  ', allowedCapabilities: ' Solo lettura ', attested: [{ code: 'T01', note: '' }] });
    expect(parsed.residualDefects).toBeNull();
    expect(parsed.allowedCapabilities).toBe('Solo lettura');
    expect(parsed.attested).toEqual([{ code: 'T01', note: null }]);
  });

  it('forma sbagliata ⇒ il campo', () => {
    expect(fieldOf({ ...valid, decision: 'forse' })).toBe('decision');
    expect(fieldOf({ ...valid, releasedVersion: ' ' })).toBe('releasedVersion');
    expect(fieldOf({ ...valid, releasedVersion: 'v'.repeat(101) })).toBe('releasedVersion');
    expect(fieldOf({ ...valid, ownerName: '' })).toBe('ownerName');
    expect(fieldOf({ ...valid, reviewOn: '15/12/2026' })).toBe('reviewOn');
    expect(fieldOf({ ...valid, delegationUntil: 'domani' })).toBe('delegationUntil');
    expect(fieldOf({ ...valid, approvedBudgetEur: '400,00' })).toBe('approvedBudgetEur');
    expect(fieldOf({ ...valid, reason: 'x'.repeat(2001) })).toBe('reason');
    expect(fieldOf({ ...valid, attested: [{ code: 't01', note: null }] })).toBe('attested.0.code');
    expect(fieldOf({ ...valid, attested: [{ code: 'T01', note: 'x'.repeat(501) }] })).toBe('attested.0.note');
    expect(fieldOf({ ...valid, attested: [{ code: 'T01', extra: 1 }] })).toBe('attested.0.extra');
    expect(fieldOf({ ...valid, acknowledgedUnmet: ['NO DATA'] })).toBe('acknowledgedUnmet.0');
    expect(fieldOf({ ...valid, expectedVersion: -1 })).toBe('expectedVersion');
    expect(fieldOf({ ...valid, applyCapabilities: true })).toBe('applyCapabilities');
  });

  it('catalogo delle evidenze per i cinque gate, codici unici nel gate; tipo d’audit del verbale', () => {
    expect(Object.keys(GATE_EVIDENCE_CATALOG)).toEqual([...GATE_KEY_VALUES]);
    for (const gate of GATE_KEY_VALUES) {
      const codes = GATE_EVIDENCE_CATALOG[gate].map((item) => item.code);
      expect(new Set(codes).size).toBe(codes.length);
    }
    expect(isGateKeyValue('G2')).toBe(true);
    expect(isGateKeyValue('G0')).toBe(false);
    expect(AUDIT_KINDS).toContain('gate_decision_recorded');
  });
});
