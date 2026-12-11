import { GO_NO_GO_CHANGE_STATUS_VALUES, GO_NO_GO_ITEM_STATE_VALUES } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import * as labels from './go-no-go-labels';
import {
  GO_NO_GO_CHANGE_TEXT,
  GO_NO_GO_HREF,
  GO_NO_GO_NOTE,
  GO_NO_GO_STATE_TEXT,
  goNoGoAddedText,
  goNoGoEvidenceStatus,
  goNoGoHashText,
  goNoGoMissingSummary,
  goNoGoOutcomeText,
} from './go-no-go-labels';

// Parole del dossier del Go/No-Go: ogni stato e ogni cambio con le sue parole e un simbolo; avvertenza fissa con il
// proprietario che decide, il grado D per singola capability e il 100% della batteria; nessuna parola di verdetto.

/** Parole di verdetto vietate in tutti i testi del modulo. «Go» compare solo dentro «Go/No-Go». */
const VERDICT = /superat|promoss|pass|pronto per il rilascio|\bpront[oaie]\b|verdetto|via libera/i;

describe('parole del dossier del Go/No-Go', () => {
  it('ogni stato e ogni cambio hanno le parole', () => {
    expect(Object.keys(GO_NO_GO_STATE_TEXT).sort()).toEqual([...GO_NO_GO_ITEM_STATE_VALUES].sort());
    expect(Object.keys(GO_NO_GO_CHANGE_TEXT).sort()).toEqual([...GO_NO_GO_CHANGE_STATUS_VALUES].sort());
    for (const state of GO_NO_GO_ITEM_STATE_VALUES) expect(GO_NO_GO_STATE_TEXT[state].symbol).not.toBe('');
  });

  it('nessuna parola di verdetto nei testi; «Go» solo in «Go/No-Go»', () => {
    const texts = JSON.stringify(
      Object.values(labels).filter((value) => typeof value !== 'function'),
    );
    expect(texts).not.toMatch(VERDICT);
    expect(texts.replaceAll('Go/No-Go', '')).not.toMatch(/\bGo\b/);
    const computed = JSON.stringify([
      goNoGoOutcomeText('met'),
      goNoGoOutcomeText('absent'),
      goNoGoHashText(true),
      goNoGoHashText(false),
      goNoGoEvidenceStatus({ kind: 'owner', outcome: null, attested: true }),
      goNoGoEvidenceStatus({ kind: 'owner', outcome: null, attested: false }),
      goNoGoEvidenceStatus({ kind: 'system', outcome: 'met', attested: null }),
      goNoGoMissingSummary({ systemEvidence: [], attestations: [], gatesWithoutDecision: ['G1'] }),
      goNoGoAddedText(['Costi attribuiti']),
      goNoGoAddedText(['Costi attribuiti', 'Altro']),
    ]);
    expect(computed).not.toMatch(VERDICT);
    expect(computed).not.toMatch(/\bGo\b/);
  });

  it('avvertenza: decide il proprietario, grado D per capability, 100% sulla batteria eseguita', () => {
    const note = GO_NO_GO_NOTE.join(' ');
    expect(note).toContain('la decisione è tua, con un verbale per ciascun gate');
    expect(note).toContain('singola capability');
    expect(note).toContain('batteria eseguita');
    expect(note).toContain('pnpm security:test');
  });

  it('evidenze aggiunte dopo il verbale: dette, non «cambiate»', () => {
    expect(goNoGoAddedText([])).toBeNull();
    expect(goNoGoAddedText(['Costi attribuiti'])).toBe('Evidenza aggiunta dopo il verbale, che quindi non l’ha vista: Costi attribuiti.');
    expect(goNoGoAddedText(['A', 'B'])).toBe('Evidenze aggiunte dopo il verbale, che quindi non le ha viste: A, B.');
  });

    it('indirizzo, impronta e riepilogo di che cosa manca', () => {
    expect(GO_NO_GO_HREF).toBe('/impostazioni/gate/go-no-go');
    expect(goNoGoHashText(null)).toBeNull();
    expect(goNoGoOutcomeText('not_assessable')).toBe('non valutabile');
    expect(
      goNoGoMissingSummary({
        systemEvidence: [{ gateKey: 'G1', code: 'POLICY_VERSIONED', outcome: 'not_met', reason: 'NONE_FOUND', linkPath: null }],
        attestations: [
          { gateKey: 'G1', code: 'T01' },
          { gateKey: 'G1', code: 'T02' },
        ],
        gatesWithoutDecision: [],
      }),
    ).toBe('1 evidenza del sistema senza il dato · 2 attestazioni non ancora fatte · 0 gate senza verbale');
  });
});
