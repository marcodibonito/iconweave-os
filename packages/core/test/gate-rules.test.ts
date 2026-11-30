import { describe, expect, it } from 'vitest';
import {
  AGENT_COST_MIN_SAMPLE,
  evaluateGateEvidence,
  GATE_ACCEPTANCE_MIN_SAMPLE,
  GATE_DEFINITIONS,
  GATE_EVIDENCE,
  GATE_EVIDENCE_CODE_PATTERN,
  GATE_FACT_KEYS,
  GATE_KEYS,
  type GateFacts,
  gateEvidenceCodes,
  gateEvidenceCounts,
  gateEvidenceSnapshot,
  gateReviewOverdue,
  gateSnapshotHash,
  isGateKey,
  payloadHash,
  sameCodeSet,
  unmetSystemEvidence,
} from '../src/index.js';

// Gate G1–G5 (baseline sezione 28): elenco chiuso delle evidenze, valutazione pura delle evidenze `system`, nessun esito
// per quelle del proprietario, elenco esatto delle non soddisfatte da confermare, revisione scaduta nel fuso di Roma,
// fotografia con l'impronta del JSON canonico. Nessuna funzione dice «gate superato».

const empty: GateFacts = {
  policyVersions: 0,
  approvalsConsumed: 0,
  ledgerRows: 0,
  ledgerUncertainOpen: 0,
  ledgerUncertainOver24h: 0,
  proposalEmailsSent: 0,
  reportsCompleted: 0,
  reportsJudged: 0,
  reportsAccepted: 0,
  tasksWithAcceptanceRate: 0,
  maxJudgedPerTask: 0,
  budgetSet: false,
  costedModelCalls: 0,
  activeCatalogEntries: 0,
  activeCatalogRoutes: 0,
  comparisonsRevealedWithVotes: 0,
  assignedAgents: 0,
  assignedAgentsWithoutFallback: 0,
  mailSendsCompleted: 0,
  duplicateRemoteSends: 0,
  emergencyStopActivations: 0,
  emergencyStopReleases: 0,
  telegramConfigured: false,
  telegramReconfigureRequired: false,
  telegramMessagesSent: 0,
  restoreTestsPassed: 0,
  restoreTestsPassedRecent: 0,
  interruptedWorkRecent: 0,
  interruptedWorkOpenOver24h: 0,
};

const full: GateFacts = {
  ...empty,
  policyVersions: 3,
  approvalsConsumed: 2,
  ledgerRows: 10,
  proposalEmailsSent: 1,
  reportsCompleted: 6,
  reportsJudged: 4,
  reportsAccepted: 3,
  tasksWithAcceptanceRate: 1,
  maxJudgedPerTask: 4,
  budgetSet: true,
  costedModelCalls: 5,
  activeCatalogEntries: 3,
  activeCatalogRoutes: 2,
  comparisonsRevealedWithVotes: 1,
  assignedAgents: 2,
  mailSendsCompleted: 2,
  emergencyStopActivations: 1,
  emergencyStopReleases: 1,
  telegramConfigured: true,
  telegramMessagesSent: 4,
  restoreTestsPassed: 3,
  restoreTestsPassedRecent: 1,
  interruptedWorkRecent: 2,
  interruptedWorkOpenOver24h: 0,
};

const outcomeOf = (gate: (typeof GATE_KEYS)[number], facts: GateFacts, code: string) => {
  const result = evaluateGateEvidence(gate, facts).find((item) => item.code === code);
  if (!result) throw new Error(`evidenza ${code} assente`);
  return { outcome: result.outcome, reason: result.reason };
};

describe('elenco delle evidenze', () => {
  it('cinque gate con nome e decisione della sezione 28', () => {
    expect(GATE_KEYS).toEqual(['G1', 'G2', 'G3', 'G4', 'G5']);
    expect(GATE_DEFINITIONS.G1.name).toBe('Fondazioni');
    expect(GATE_DEFINITIONS.G5.decision).toBe('Autorizzare esercizio entro il perimetro provato.');
    expect(isGateKey('G3')).toBe(true);
    expect(isGateKey('G6')).toBe(false);
    expect(isGateKey('g1')).toBe(false);
  });

  it('codici stabili, unici nel gate, nel formato ammesso; ogni system ha una valutazione, nessuna owner', () => {
    for (const gate of GATE_KEYS) {
      const codes = GATE_EVIDENCE[gate].map((item) => item.code);
      expect(new Set(codes).size).toBe(codes.length);
      for (const evidence of GATE_EVIDENCE[gate]) {
        expect(evidence.code).toMatch(GATE_EVIDENCE_CODE_PATTERN);
        expect(evidence.baselineRef).toMatch(/^Sezione 2[78]/);
        expect(evidence.kind === 'system').toBe(typeof evidence.assess === 'function');
        if (evidence.linkPath !== null) expect(evidence.linkPath.startsWith('/')).toBe(true);
      }
    }
  });

  it('G1 ha le sette prove T01–T07 attestate dal proprietario', () => {
    expect(gateEvidenceCodes('G1', 'owner')).toEqual(['T01', 'T02', 'T03', 'T04', 'T05', 'T06', 'T07']);
    expect(gateEvidenceCodes('G1', 'system')).toEqual(['POLICY_VERSIONED', 'L2_CONSENT_CONSUMED', 'LEDGER_NO_STALE_UNKNOWN', 'INTERRUPTED_WORK_HANDLED']);
  });

  it('soglia dei rapporti giudicati uguale a quella del costo degli agenti', () => {
    expect(GATE_ACCEPTANCE_MIN_SAMPLE).toBe(AGENT_COST_MIN_SAMPLE);
  });

  it('i nomi dei fatti coprono tutti i fatti', () => {
    expect([...GATE_FACT_KEYS].sort()).toEqual(Object.keys(empty).sort());
  });
});

describe('valutazione', () => {
  it('le evidenze del proprietario non hanno esito calcolato', () => {
    for (const gate of GATE_KEYS) {
      for (const result of evaluateGateEvidence(gate, full)) {
        if (result.kind === 'owner') expect(result).toMatchObject({ outcome: null, reason: null, counts: {} });
        else expect(result.outcome).not.toBeNull();
      }
    }
  });

  it('con tutti i dati: ogni system soddisfatta', () => {
    for (const gate of GATE_KEYS) expect(unmetSystemEvidence(evaluateGateEvidence(gate, full))).toEqual([]);
  });

  it('registro: vuoto ⇒ non valutabile; incerte oltre 24 ore ⇒ non soddisfatta; incerte recenti ⇒ soddisfatta', () => {
    expect(outcomeOf('G1', empty, 'LEDGER_NO_STALE_UNKNOWN')).toEqual({ outcome: 'not_assessable', reason: 'NO_DATA' });
    expect(outcomeOf('G1', { ...full, ledgerUncertainOpen: 2, ledgerUncertainOver24h: 1 }, 'LEDGER_NO_STALE_UNKNOWN')).toEqual({
      outcome: 'not_met',
      reason: 'STALE_UNCERTAIN',
    });
    expect(outcomeOf('G5', { ...full, ledgerUncertainOpen: 2 }, 'LEDGER_NO_STALE_UNKNOWN')).toEqual({ outcome: 'met', reason: null });
  });

  it('policy e consenso: nessuno ⇒ NONE_FOUND', () => {
    expect(outcomeOf('G1', empty, 'POLICY_VERSIONED')).toEqual({ outcome: 'not_met', reason: 'NONE_FOUND' });
    expect(outcomeOf('G1', empty, 'L2_CONSENT_CONSUMED')).toEqual({ outcome: 'not_met', reason: 'NONE_FOUND' });
  });

  it('costi: senza tetto ⇒ BUDGET_NOT_SET; con tetto e senza chiamate col costo ⇒ NO_COSTED_CALL', () => {
    expect(outcomeOf('G2', empty, 'COSTS_MEASURED')).toEqual({ outcome: 'not_met', reason: 'BUDGET_NOT_SET' });
    expect(outcomeOf('G4', { ...empty, budgetSet: true }, 'COSTS_MEASURED')).toEqual({ outcome: 'not_met', reason: 'NO_COSTED_CALL' });
  });

  it('rapporti: nessun completato ⇒ non valutabile; completati senza accettati ⇒ NONE_FOUND', () => {
    expect(outcomeOf('G2', empty, 'REPORT_ACCEPTED')).toEqual({ outcome: 'not_assessable', reason: 'NO_DATA' });
    expect(outcomeOf('G2', { ...empty, reportsCompleted: 2, reportsJudged: 2 }, 'REPORT_ACCEPTED')).toEqual({ outcome: 'not_met', reason: 'NONE_FOUND' });
  });

  it('strade dei modelli: una sola ⇒ SINGLE_ROUTE; nessuna ⇒ NONE_FOUND', () => {
    expect(outcomeOf('G3', { ...empty, activeCatalogEntries: 2, activeCatalogRoutes: 1 }, 'TWO_MODEL_ROUTES')).toEqual({
      outcome: 'not_met',
      reason: 'SINGLE_ROUTE',
    });
    expect(outcomeOf('G3', empty, 'TWO_MODEL_ROUTES')).toEqual({ outcome: 'not_met', reason: 'NONE_FOUND' });
  });

  it('riserva: nessun agente con un modello ⇒ non valutabile; senza riserva ⇒ MISSING_FALLBACK', () => {
    expect(outcomeOf('G3', empty, 'FALLBACK_FOR_ASSIGNED_AGENTS')).toEqual({ outcome: 'not_assessable', reason: 'NO_DATA' });
    expect(outcomeOf('G3', { ...full, assignedAgentsWithoutFallback: 1 }, 'FALLBACK_FOR_ASSIGNED_AGENTS')).toEqual({
      outcome: 'not_met',
      reason: 'MISSING_FALLBACK',
    });
  });

  it('tasso di accettazione: senza giudizi ⇒ non valutabile; pochi ⇒ INSUFFICIENT_DATA', () => {
    expect(outcomeOf('G4', empty, 'ACCEPTANCE_RATE_AVAILABLE')).toEqual({ outcome: 'not_assessable', reason: 'NO_DATA' });
    expect(outcomeOf('G4', { ...empty, reportsJudged: 2, maxJudgedPerTask: 2 }, 'ACCEPTANCE_RATE_AVAILABLE')).toEqual({
      outcome: 'not_met',
      reason: 'INSUFFICIENT_DATA',
    });
  });

  it('replay: nessun invio ⇒ non valutabile; identificativo ripetuto ⇒ DUPLICATES_FOUND', () => {
    expect(outcomeOf('G4', empty, 'REPLAY_NO_DUPLICATE_SENDS')).toEqual({ outcome: 'not_assessable', reason: 'NO_DATA' });
    expect(outcomeOf('G4', { ...full, duplicateRemoteSends: 1 }, 'REPLAY_NO_DUPLICATE_SENDS')).toEqual({ outcome: 'not_met', reason: 'DUPLICATES_FOUND' });
  });

  it('arresto: mai ⇒ NONE_FOUND; attivato e non rilasciato ⇒ NOT_RELEASED', () => {
    expect(outcomeOf('G5', empty, 'EMERGENCY_STOP_EXERCISED')).toEqual({ outcome: 'not_met', reason: 'NONE_FOUND' });
    expect(outcomeOf('G5', { ...empty, emergencyStopActivations: 1 }, 'EMERGENCY_STOP_EXERCISED')).toEqual({ outcome: 'not_met', reason: 'NOT_RELEASED' });
  });

  it('Telegram: non configurato, da riconfigurare, mai inviato', () => {
    expect(outcomeOf('G5', empty, 'TELEGRAM_ALERTS_WORKING').reason).toBe('NOT_CONFIGURED');
    expect(outcomeOf('G5', { ...full, telegramReconfigureRequired: true }, 'TELEGRAM_ALERTS_WORKING').reason).toBe('RECONFIGURE_REQUIRED');
    expect(outcomeOf('G5', { ...full, telegramMessagesSent: 0 }, 'TELEGRAM_ALERTS_WORKING').reason).toBe('NEVER_SENT');
  });

  it('G1 (T05, T12): lavoro interrotto gestito dal sistema, non più attestato', () => {
    expect(gateEvidenceCodes('G1', 'owner')).not.toContain('CRASH_RECOVERY');
    expect(outcomeOf('G1', empty, 'INTERRUPTED_WORK_HANDLED')).toEqual({ outcome: 'not_assessable', reason: 'NO_INTERRUPTIONS' });
    expect(outcomeOf('G1', { ...empty, interruptedWorkRecent: 3 }, 'INTERRUPTED_WORK_HANDLED')).toEqual({ outcome: 'met', reason: null });
    expect(outcomeOf('G1', { ...empty, interruptedWorkRecent: 3, interruptedWorkOpenOver24h: 1 }, 'INTERRUPTED_WORK_HANDLED')).toEqual({
      outcome: 'not_met',
      reason: 'INTERRUPTED_WORK_OPEN',
    });
  });

  it('G5 (T16): l\'arresto durante una chiamata resta un\'attestazione, con il rimando alla prova automatica', () => {
    const evidence = GATE_EVIDENCE.G5.find((item) => item.code === 'KILL_SWITCH_IN_FLIGHT');
    expect(evidence?.kind).toBe('owner');
    expect(evidence?.baselineRef).toContain('T16');
  });

  it('G5 (T12): prova di ripristino riuscita recente dal sistema, non più attestata', () => {
    expect(gateEvidenceCodes('G5', 'system')).toContain('RESTORE_TEST_RECENT');
    expect(gateEvidenceCodes('G5', 'owner')).not.toContain('RESTORE_TESTED');
    expect(outcomeOf('G5', empty, 'RESTORE_TEST_RECENT')).toEqual({ outcome: 'not_met', reason: 'NONE_FOUND' });
    expect(outcomeOf('G5', { ...empty, restoreTestsPassed: 2 }, 'RESTORE_TEST_RECENT')).toEqual({ outcome: 'not_met', reason: 'RESTORE_TOO_OLD' });
    expect(outcomeOf('G5', { ...empty, restoreTestsPassed: 2, restoreTestsPassedRecent: 1 }, 'RESTORE_TEST_RECENT')).toEqual({ outcome: 'met', reason: null });
  });

  it('conteggi per esito e elenco delle non soddisfatte (non valutabili comprese), nell’ordine', () => {
    const results = evaluateGateEvidence('G1', { ...empty, policyVersions: 1 });
    expect(gateEvidenceCounts(results)).toEqual({ met: 1, notMet: 1, notAssessable: 2, toAttest: 7 });
    expect(unmetSystemEvidence(results)).toEqual(['L2_CONSENT_CONSUMED', 'LEDGER_NO_STALE_UNKNOWN', 'INTERRUPTED_WORK_HANDLED']);
  });
});

describe('verbale', () => {
  it('stesso insieme di codici: ordine libero, nessuna ripetizione, nessun codice in più o in meno', () => {
    expect(sameCodeSet(['A', 'B'], ['B', 'A'])).toBe(true);
    expect(sameCodeSet([], [])).toBe(true);
    expect(sameCodeSet(['A', 'A'], ['A'])).toBe(false);
    expect(sameCodeSet(['A'], ['A', 'B'])).toBe(false);
    expect(sameCodeSet(['A', 'C'], ['A', 'B'])).toBe(false);
  });

  it('revisione scaduta solo da domani a Roma', () => {
    const now = new Date('2026-11-23T23:30:00Z'); // a Roma è già il 24
    expect(gateReviewOverdue('2026-11-24', now)).toBe(false);
    expect(gateReviewOverdue('2026-11-23', now)).toBe(true);
    expect(gateReviewOverdue('2026-12-01', now)).toBe(false);
  });

  it('fotografia deterministica con l’impronta del JSON canonico', () => {
    const now = new Date('2026-11-23T10:00:00Z');
    const snapshot = gateEvidenceSnapshot('G2', full, now);
    expect(snapshot).toMatchObject({ schemaVersion: 1, gateKey: 'G2', evaluatedAt: '2026-11-23T10:00:00.000Z', facts: full });
    expect(snapshot.evidence.map((item) => item.code)).toEqual(gateEvidenceCodes('G2'));
    const hash = gateSnapshotHash(snapshot);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).toBe(payloadHash(JSON.parse(JSON.stringify(snapshot))));
    expect(gateSnapshotHash(gateEvidenceSnapshot('G2', { ...full, costedModelCalls: 6 }, now))).not.toBe(hash);
  });
});
