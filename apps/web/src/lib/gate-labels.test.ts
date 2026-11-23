import { GATE_DECISION_VALUES, GATE_EVIDENCE_CATALOG, GATE_EVIDENCE_REASON_VALUES, GATE_KEY_VALUES } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import {
  GATE_COUNT_TEXT,
  GATE_DECISION_TEXT,
  GATE_EVIDENCE_TEXT,
  GATE_REASON_TEXT,
  gateConfirmText,
  gateCountsText,
  gateDecisionHref,
  gateEvidenceStatus,
  gateHref,
  gateSummaryText,
  readGateParam,
} from './gate-labels';

// Parole dei gate: ogni codice del catalogo ha un titolo, ogni motivo e decisione le sue parole; nessun testo dice che
// un gate è «superato»; la conferma ripete decisione ed evidenze.

describe('parole dei gate', () => {
  it('ogni evidenza del catalogo, ogni motivo e ogni decisione hanno le parole', () => {
    for (const gate of GATE_KEY_VALUES) for (const item of GATE_EVIDENCE_CATALOG[gate]) expect(GATE_EVIDENCE_TEXT[item.code]).toBeDefined();
    expect(Object.keys(GATE_REASON_TEXT).sort()).toEqual([...GATE_EVIDENCE_REASON_VALUES].sort());
    expect(Object.keys(GATE_DECISION_TEXT).sort()).toEqual([...GATE_DECISION_VALUES].sort());
  });

  it('nessuna parola dice che un gate è superato', () => {
    const all = JSON.stringify([GATE_EVIDENCE_TEXT, GATE_REASON_TEXT, GATE_DECISION_TEXT, GATE_COUNT_TEXT]);
    expect(all).not.toMatch(/gate (è )?superat|superato il gate/i);
  });

  it('esito mai solo nel colore: simbolo e parola', () => {
    expect(gateEvidenceStatus({ kind: 'system', outcome: 'met' })).toMatchObject({ label: 'Dato presente', symbol: '✓' });
    expect(gateEvidenceStatus({ kind: 'system', outcome: 'not_met' })).toMatchObject({ label: 'Dato assente', symbol: '✗' });
    expect(gateEvidenceStatus({ kind: 'system', outcome: 'not_assessable' })).toMatchObject({ label: 'Non valutabile', symbol: '?' });
    expect(gateEvidenceStatus({ kind: 'owner', outcome: null })).toMatchObject({ label: 'Da attestare' });
  });

  it('indirizzi e parametro del gate', () => {
    expect(readGateParam('G3')).toBe('G3');
    expect(readGateParam('g3')).toBeNull();
    expect(readGateParam('G6')).toBeNull();
    expect(gateHref('G2')).toBe('/impostazioni/gate/G2');
    expect(gateDecisionHref('G2', 'a/b')).toBe('/impostazioni/gate/G2/verbali/a%2Fb');
  });

  it('conteggi come arrivano', () => {
    expect(gateCountsText({ ledgerRows: 3, uncertainOver24h: 1 })).toBe('righe del registro: 3 · incerte da oltre 24 ore: 1');
    expect(gateCountsText({})).toBe('');
  });

  it('conferma: decisione, attestate e confermate; con No-Go nulla da confermare', () => {
    const go = gateConfirmText({ gate: 'G1', decision: 'go_limited', releasedVersion: ' v1 ', attested: ['T01'], acknowledged: ['L2_CONSENT_CONSUMED'] });
    expect(go.title).toBe('Firmi il verbale del gate G1?');
    expect(go.message).toContain('Decisione: Go con perimetro limitato per «v1».');
    expect(go.message).toContain('Attesti: T01 · L2 senza consenso.');
    expect(go.message).toContain('Consenso L2 usato');
    expect(go.message).toContain('non cambia policy, capability, budget né autonomia');
    const noGo = gateConfirmText({ gate: 'G5', decision: 'no_go', releasedVersion: '', attested: [], acknowledged: ['X'] });
    expect(noGo.message).toContain('Nessuna evidenza attestata da te.');
    expect(noGo.message).not.toContain('Confermi');
  });

  it('riga del riepilogo di Impostazioni', () => {
    const gates = GATE_KEY_VALUES.map((gateKey) => ({ gateKey, latestDecision: null })) as never;
    expect(gateSummaryText({ gates, reviewOverdue: 0 })).toBe('Nessun verbale firmato; nessuna revisione scaduta');
    const signed = [{ latestDecision: {} }, { latestDecision: null }] as never;
    expect(gateSummaryText({ gates: signed, reviewOverdue: 1 })).toBe('1 revisione scaduta da rivedere · 1 gate su 2 con un verbale');
    expect(gateSummaryText({ gates: signed, reviewOverdue: 2 })).toContain('2 revisioni scadute');
  });
});
