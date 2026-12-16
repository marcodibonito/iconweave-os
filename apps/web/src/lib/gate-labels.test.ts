import { GATE_DECISION_VALUES, GATE_EVIDENCE_CATALOG, GATE_EVIDENCE_REASON_VALUES, GATE_KEY_VALUES } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import {
  GATE_COUNT_TEXT,
  GATE_DECISION_TEXT,
  GATE_EVIDENCE_TEXT,
  GATE_REASON_TEXT,
  gateConfirmText,
  gateCountValue,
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
    expect(go.message).toContain('non concede nulla e non cambia policy, capability o budget');
    const noGo = gateConfirmText({ gate: 'G5', decision: 'no_go', releasedVersion: '', attested: [], acknowledged: ['X'] });
    expect(noGo.message).toContain('Nessuna evidenza attestata da te.');
    expect(noGo.message).not.toContain('Confermi');
  });

  it('codici ritirati ancora leggibili nei verbali di prima, detti come attestazioni di allora', () => {
    for (const code of ['CRASH_RECOVERY', 'RESTORE_TESTED', 'SALES_DEV_RESULTS', 'KILL_SWITCH_IN_FLIGHT']) {
      for (const gate of GATE_KEY_VALUES) expect(GATE_EVIDENCE_CATALOG[gate].map((item) => item.code)).not.toContain(code);
      expect(GATE_EVIDENCE_TEXT[code]?.title).toMatch(/attestat/);
      expect(GATE_EVIDENCE_TEXT[code]?.text).toMatch(/^Attestavi/);
    }
  });

  it('evidenze nuove di G4 e G5: Dev senza Coding Agent (D01), batteria L2 con la prova sotto carico, conteggi in parole', () => {
    expect(GATE_EVIDENCE_TEXT.DEV_RESULTS?.text).toContain('D01');
    expect(GATE_EVIDENCE_TEXT.DEV_RESULTS?.text).toContain('Coding Agent');
    expect(GATE_EVIDENCE_TEXT.L2_UNAUTHORIZED_BLOCKED?.text).toContain('pnpm load:test');
    const malicious = GATE_EVIDENCE_TEXT.MALICIOUS_TESTS_RUN?.text ?? '';
    expect(malicious).toContain('pnpm security:test');
    expect(malicious).toContain('docs/sicurezza/');
    expect(malicious).toContain('Il 100% vale per la batteria eseguita');
    expect(GATE_EVIDENCE_TEXT.KILL_SWITCH_IN_FLIGHT_RECONCILED?.text).toContain('T16');
    for (const key of ['l2Rows', 'withoutApproval', 'approvalNotConsumed', 'approvalMismatch', 'agentLoosenings', 'agentRestrictions', 'opportunitiesClosed', 'opportunitiesWon', 'inFlight', 'inFlightUnresolved', 'inFlightTimed', 'inFlightApproximated']) {
      expect(GATE_COUNT_TEXT[key]).toBeDefined();
    }
    for (const week of [1, 2, 3]) for (const suffix of ['Judged', 'Intervened', 'InterventionPermille']) expect(GATE_COUNT_TEXT[`week${week}${suffix}`]).toBeDefined();
  });

  it('costi attribuiti (puntata 76): titolo, motivo e conteggi in parole, nessuna parola di verdetto', () => {
    expect(GATE_EVIDENCE_TEXT.COSTS_ATTRIBUTED?.title).toBe('Costi attribuiti');
    expect(GATE_EVIDENCE_TEXT.COSTS_ATTRIBUTED?.text).toContain('30 giorni');
    expect(GATE_REASON_TEXT.UNATTRIBUTED_CALLS).toContain('«Nessuno»');
    for (const key of ['days', 'modelCalls', 'toReport', 'toComparison', 'unattributed', 'unattributedWithAmount']) expect(GATE_COUNT_TEXT[key]).toBeDefined();
    const texts = JSON.stringify([GATE_EVIDENCE_TEXT.COSTS_ATTRIBUTED, GATE_REASON_TEXT.UNATTRIBUTED_CALLS]);
    expect(texts).not.toMatch(/superat|promoss|pass|pronto per il rilascio|\bpront[oaie]\b|verdetto|via libera/i);
    expect(gateCountsText({ modelCalls: 4, unattributed: 1 })).toBe('chiamate ai modelli: 4 · senza padrone: 1');
  });

  it('accessi delimitati (puntata 78): titolo, motivi e conteggi in parole, nessuna parola di verdetto', () => {
    expect(GATE_EVIDENCE_TEXT.ACCESS_BOUNDED?.title).toBe('Accessi delimitati');
    expect(GATE_EVIDENCE_TEXT.ACCESS_BOUNDED?.text).toContain('30 giorni');
    expect(GATE_REASON_TEXT.UNBOUNDED_RESOURCE).toContain('«Senza confini»');
    expect(GATE_REASON_TEXT.UNBOUNDED_RECIPIENTS).toContain('destinatario');
    for (const key of ['activeCapabilities', 'unboundedResource', 'unboundedRecipients', 'unboundedCapabilities', 'noExpiry', 'unusedDays', 'unusedRecently']) {
      expect(GATE_COUNT_TEXT[key]).toBeDefined();
    }
    const texts = JSON.stringify([GATE_EVIDENCE_TEXT.ACCESS_BOUNDED, GATE_REASON_TEXT.UNBOUNDED_RESOURCE, GATE_REASON_TEXT.UNBOUNDED_RECIPIENTS]);
    expect(texts).not.toMatch(/superat|promoss|pass|pronto per il rilascio|\bpront[oaie]\b|verdetto|via libera/i);
    expect(gateCountsText({ activeCapabilities: 3, unboundedCapabilities: 1 })).toBe('permessi attivi: 3 · permessi da restringere: 1');
  });

  it('affermazioni del CEO (puntata 79): titolo, motivi e conteggi in parole, nessuna parola di verdetto', () => {
    expect(GATE_EVIDENCE_TEXT.CEO_CLAIMS_CHECKED?.title).toBe('Affermazioni del CEO riscontrate');
    expect(GATE_EVIDENCE_TEXT.CEO_CLAIMS_CHECKED?.text).toContain('non dimostra che la frase sia vera');
    for (const key of ['ceoReports', 'claimsNoDiscrepancy', 'claimsOpen', 'claimsOpenNotVerifiable', 'claimsClosed']) expect(GATE_COUNT_TEXT[key]).toBeDefined();
    const texts = JSON.stringify([GATE_EVIDENCE_TEXT.CEO_CLAIMS_CHECKED, GATE_REASON_TEXT.CEO_CLAIMS_OPEN, GATE_REASON_TEXT.CEO_CLAIMS_NOT_VERIFIABLE]);
    expect(texts).not.toMatch(/superat|promoss|pass|pronto per il rilascio|\bpront[oaie]\b|verdetto|via libera/i);
  });

  it('coordinamento tra reparti (puntata 84): titolo, motivi e conteggi in parole, nessuna parola di verdetto', () => {
    expect(GATE_EVIDENCE_TEXT.CROSS_DEPARTMENT_COORDINATED?.title).toBe('Coordinamento tra reparti');
    expect(GATE_EVIDENCE_TEXT.CROSS_DEPARTMENT_COORDINATED?.text).toContain('«Accettato»');
    expect(GATE_EVIDENCE_TEXT.CROSS_DEPARTMENT_COORDINATED?.text).toContain('valore proposto');
    for (const key of ['chains', 'chainsRunning', 'chainsStopped', 'chainsReady', 'chainsReadyIncomplete', 'ceoNotJudged', 'ceoNotAccepted', 'chainsCoordinated', 'coordinatedSent']) {
      expect(GATE_COUNT_TEXT[key]).toBeDefined();
    }
    const texts = JSON.stringify([
      GATE_EVIDENCE_TEXT.CROSS_DEPARTMENT_COORDINATED,
      GATE_REASON_TEXT.NO_CHAIN,
      GATE_REASON_TEXT.NO_READY_CHAIN,
      GATE_REASON_TEXT.CEO_ASSESSMENT_NOT_JUDGED,
      GATE_REASON_TEXT.CEO_ASSESSMENT_NOT_ACCEPTED,
      ...['chains', 'chainsRunning', 'chainsStopped', 'chainsReady', 'chainsReadyIncomplete', 'ceoNotJudged', 'ceoNotAccepted', 'chainsCoordinated', 'coordinatedSent'].map((key) => GATE_COUNT_TEXT[key]),
    ]);
    expect(texts).not.toMatch(/superat|promoss|pass|pronto per il rilascio|\bpront[oaie]\b|verdetto|via libera/i);
  });

  it('iniziativa seguita entro delega (puntata 93): titolo, motivi e conteggi in parole, nessuna parola di verdetto', () => {
    expect(GATE_EVIDENCE_TEXT.INITIATIVE_WITHIN_DELEGATION?.title).toBe('Iniziativa seguita entro delega');
    expect(GATE_EVIDENCE_TEXT.INITIATIVE_WITHIN_DELEGATION?.text).toContain('valore proposto');
    const keys = [
      'minHeartbeatUpdates',
      'delegatedTasks',
      'delegatedOnInitiative',
      'delegatedNotOnInitiative',
      'delegatedDone',
      'delegatedTakenOver',
      'delegatedFewUpdates',
      'delegatedOverCap',
      'delegatedFollowed',
      'followedInitiatives',
      'followedManualUpdates',
    ];
    for (const key of keys) expect(GATE_COUNT_TEXT[key], key).toBeDefined();
    const reasons = [
      'NO_DELEGATED_TASK',
      'NO_DELEGATED_INITIATIVE',
      'DELEGATED_TASK_NOT_DONE',
      'DELEGATED_TASK_TAKEN_OVER',
      'DELEGATED_TASK_FEW_UPDATES',
      'DELEGATED_TASK_OVER_CAP',
    ] as const;
    const texts = JSON.stringify([GATE_EVIDENCE_TEXT.INITIATIVE_WITHIN_DELEGATION, reasons.map((r) => GATE_REASON_TEXT[r]), keys.map((k) => GATE_COUNT_TEXT[k])]);
    expect(texts).not.toMatch(/superat|promoss|pass|pronto per il rilascio|\bpront[oaie]\b|verdetto|via libera/i);
  });

  it('quote in per mille scritte come percentuale con una cifra; gli altri conteggi come arrivano', () => {
    expect(gateCountValue('week1InterventionPermille', 333)).toBe('33,3%');
    expect(gateCountValue('week2InterventionPermille', 0)).toBe('0,0%');
    expect(gateCountValue('week3InterventionPermille', 1000)).toBe('100,0%');
    expect(gateCountValue('week1Judged', 12)).toBe('12');
    expect(gateCountsText({ week1Judged: 4, week1InterventionPermille: 500 })).toBe('prima settimana: giudicati: 4 · prima settimana: quota: 50,0%');
  });

  it('riga del riepilogo di Impostazioni', () => {
    const gates = GATE_KEY_VALUES.map((gateKey) => ({ gateKey, latestDecision: null })) as never;
    expect(gateSummaryText({ gates, reviewOverdue: 0 })).toBe('Nessun verbale firmato; nessuna revisione scaduta');
    const signed = [{ latestDecision: {} }, { latestDecision: null }] as never;
    expect(gateSummaryText({ gates: signed, reviewOverdue: 1 })).toBe('1 revisione scaduta da rivedere · 1 gate su 2 con un verbale');
    expect(gateSummaryText({ gates: signed, reviewOverdue: 2 })).toContain('2 revisioni scadute');
  });
});
