import {
  GATE_DECISION_VALUES,
  GATE_EVIDENCE_CATALOG,
  GATE_EVIDENCE_KIND_VALUES,
  GATE_EVIDENCE_OUTCOME_VALUES,
  GATE_EVIDENCE_REASON_VALUES,
  GATE_KEY_VALUES,
  GATE_SYSTEM_EVIDENCE_REASONS as CONTRACT_SYSTEM_EVIDENCE_REASONS,
  GO_NO_GO_CHANGE_STATUS_VALUES,
  GO_NO_GO_ITEM_STATE_VALUES,
} from '@iconweave/contracts';
import {
  GATE_DECISIONS,
  GATE_EVIDENCE,
  GATE_EVIDENCE_KINDS,
  GATE_EVIDENCE_OUTCOMES,
  GATE_EVIDENCE_REASON_CODES,
  GATE_KEYS,
  GATE_SYSTEM_EVIDENCE_REASONS,
  GO_NO_GO_CHANGE_STATUSES,
  GO_NO_GO_ITEM_STATES,
} from '@iconweave/core';
import { describe, expect, it } from 'vitest';
import { parseGateKey } from './gates.service.js';

// Le liste chiuse dei gate nei contratti sono copie di quelle di core, nello stesso ordine; l'indirizzo accetta solo
// G1–G5.

describe('gate: copie delle liste di core', () => {
  it('gate, decisioni, tipi, esiti e motivi uguali a core', () => {
    expect([...GATE_KEY_VALUES]).toEqual([...GATE_KEYS]);
    expect([...GATE_DECISION_VALUES]).toEqual([...GATE_DECISIONS]);
    expect([...GATE_EVIDENCE_KIND_VALUES]).toEqual([...GATE_EVIDENCE_KINDS]);
    expect([...GATE_EVIDENCE_OUTCOME_VALUES]).toEqual([...GATE_EVIDENCE_OUTCOMES]);
    expect([...GATE_EVIDENCE_REASON_VALUES]).toEqual([...GATE_EVIDENCE_REASON_CODES]);
  });

  it('catalogo delle evidenze uguale a core: codice e tipo, nell’ordine', () => {
    for (const gate of GATE_KEYS) {
      expect(GATE_EVIDENCE_CATALOG[gate]).toEqual(GATE_EVIDENCE[gate].map((item) => ({ code: item.code, kind: item.kind })));
    }
  });

  it('motivi possibili delle evidenze del sistema uguali a core (guida al verbale)', () => {
    expect(CONTRACT_SYSTEM_EVIDENCE_REASONS).toEqual(GATE_SYSTEM_EVIDENCE_REASONS);
  });

  it('gate dell’indirizzo: solo G1–G5 maiuscoli, il resto è 404', () => {
    expect(parseGateKey('G4')).toBe('G4');
    for (const value of ['g1', 'G6', 'G', '', 'G1 ']) expect(() => parseGateKey(value)).toThrow(/Gate non trovato/);
  });

  it('stati del dossier del Go/No-Go uguali a core', () => {
    expect([...GO_NO_GO_ITEM_STATE_VALUES]).toEqual([...GO_NO_GO_ITEM_STATES]);
    expect([...GO_NO_GO_CHANGE_STATUS_VALUES]).toEqual([...GO_NO_GO_CHANGE_STATUSES]);
  });
});
