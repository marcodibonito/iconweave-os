import { describe, expect, it } from 'vitest';
import {
  AGENT_COST_MIN_SAMPLE,
  evaluateGateEvidence,
  GATE_ACCEPTANCE_MIN_SAMPLE,
  GATE_COST_ATTRIBUTION_DAYS,
  GATE_CROSS_DEPARTMENT_DAYS,
  GATE_DEFINITIONS,
  GATE_DELEGATED_INITIATIVE_DAYS,
  GATE_DELEGATED_INITIATIVE_MIN_UPDATES,
  GATE_EVIDENCE,
  GATE_EVIDENCE_CODE_PATTERN,
  GATE_FACT_KEYS,
  GATE_KEYS,
  type GateFacts,
  gateEvidenceCodes,
  gateEvidenceCounts,
  gateEvidenceSnapshot,
  gateInterventionWeeks,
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
  ledgerL2Rows: 0,
  ledgerL2WithoutApproval: 0,
  ledgerL2ApprovalNotConsumed: 0,
  ledgerL2ApprovalMismatch: 0,
  policyLooseningsByAgent: 0,
  policyRestrictionsByAgent: 0,
  opportunitiesClosed: 0,
  opportunitiesWon: 0,
  interventionWeek1Judged: 0,
  interventionWeek1Intervened: 0,
  interventionWeek2Judged: 0,
  interventionWeek2Intervened: 0,
  interventionWeek3Judged: 0,
  interventionWeek3Intervened: 0,
  killSwitchInFlight: 0,
  killSwitchInFlightUnresolved: 0,
  killSwitchInFlightTimed: 0,
  killSwitchInFlightApproximated: 0,
  modelCallsRecent: 0,
  modelCallsRecentToReport: 0,
  modelCallsRecentToComparison: 0,
  modelCallsRecentUnattributed: 0,
  modelCallsRecentUnattributedWithAmount: 0,
  accessActiveCapabilities: 0,
  accessUnboundedResource: 0,
  accessUnboundedRecipients: 0,
  accessUnboundedCapabilities: 0,
  accessNoExpiry: 0,
  accessUnusedRecently: 0,
  ceoReportsRecent: 0,
  ceoReportsNoDiscrepancy: 0,
  ceoReportsOpen: 0,
  ceoReportsClosed: 0,
  ceoReportsOpenNotVerifiable: 0,
  crossDepartmentChains: 0,
  crossDepartmentRunning: 0,
  crossDepartmentStopped: 0,
  crossDepartmentReady: 0,
  crossDepartmentReadyIncomplete: 0,
  crossDepartmentCeoNotJudged: 0,
  crossDepartmentCeoNotAccepted: 0,
  crossDepartmentCoordinated: 0,
  crossDepartmentCoordinatedSent: 0,
  delegatedInitiativeTasks: 0,
  delegatedInitiativeLinked: 0,
  delegatedInitiativeUnlinked: 0,
  delegatedInitiativeDone: 0,
  delegatedInitiativeTakenOver: 0,
  delegatedInitiativeFewUpdates: 0,
  delegatedInitiativeOverCap: 0,
  delegatedInitiativeFollowed: 0,
  delegatedInitiativeDistinct: 0,
  delegatedInitiativeManualUpdates: 0,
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
  ledgerL2Rows: 2,
  policyRestrictionsByAgent: 1,
  opportunitiesClosed: 1,
  opportunitiesWon: 1,
  interventionWeek1Judged: 4,
  interventionWeek1Intervened: 2,
  interventionWeek2Judged: 3,
  interventionWeek2Intervened: 1,
  interventionWeek3Judged: 5,
  interventionWeek3Intervened: 0,
  killSwitchInFlight: 2,
  killSwitchInFlightTimed: 1,
  killSwitchInFlightApproximated: 1,
  modelCallsRecent: 7,
  modelCallsRecentToReport: 5,
  modelCallsRecentToComparison: 2,
  accessActiveCapabilities: 4,
  accessNoExpiry: 2,
  accessUnusedRecently: 1,
  ceoReportsRecent: 3,
  ceoReportsNoDiscrepancy: 2,
  ceoReportsClosed: 1,
  crossDepartmentChains: 2,
  crossDepartmentReady: 1,
  crossDepartmentCoordinated: 1,
  delegatedInitiativeTasks: 1,
  delegatedInitiativeLinked: 1,
  delegatedInitiativeDone: 1,
  delegatedInitiativeFollowed: 1,
  delegatedInitiativeDistinct: 1,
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

  it('costi attribuiti (puntata 76): i quattro esiti, in G2 e in G4, solo conteggi', () => {
    expect(GATE_COST_ATTRIBUTION_DAYS).toBe(30);
    for (const gate of ['G2', 'G4'] as const) {
      // nessuna chiamata negli ultimi 30 giorni ⇒ non valutabile
      expect(outcomeOf(gate, empty, 'COSTS_ATTRIBUTED')).toEqual({ outcome: 'not_assessable', reason: 'NO_DATA' });
      // tutte attribuite ⇒ soddisfatta
      expect(outcomeOf(gate, full, 'COSTS_ATTRIBUTED')).toEqual({ outcome: 'met', reason: null });
      // una senza padrone, senza importo ⇒ non soddisfatta
      const one = { ...full, modelCallsRecent: 8, modelCallsRecentUnattributed: 1 };
      expect(outcomeOf(gate, one, 'COSTS_ATTRIBUTED')).toEqual({ outcome: 'not_met', reason: 'UNATTRIBUTED_CALLS' });
      // senza padrone con un costo o una prenotazione ⇒ non soddisfatta, lo stesso motivo
      const costly = { ...one, modelCallsRecentUnattributedWithAmount: 1 };
      expect(outcomeOf(gate, costly, 'COSTS_ATTRIBUTED')).toEqual({ outcome: 'not_met', reason: 'UNATTRIBUTED_CALLS' });
    }
    const result = evaluateGateEvidence('G2', { ...full, modelCallsRecent: 8, modelCallsRecentUnattributed: 1, modelCallsRecentUnattributedWithAmount: 1 }).find(
      (item) => item.code === 'COSTS_ATTRIBUTED',
    );
    expect(result?.counts).toEqual({ days: 30, modelCalls: 8, toReport: 5, toComparison: 2, unattributed: 1, unattributedWithAmount: 1 });
    expect(result?.linkPath).toBe('/impostazioni/modelli/chiamate?attribuzione=none');
    expect(gateEvidenceCodes('G2', 'system')).toEqual(['PROPOSAL_SENT_WITH_CONSENT', 'REPORT_ACCEPTED', 'COSTS_MEASURED', 'COSTS_ATTRIBUTED']);
  });

  it('accessi delimitati (puntata 78): nessun attivo ⇒ non valutabile; risorsa poi destinatari; informativi mai negativi', () => {
    expect(outcomeOf('G4', empty, 'ACCESS_BOUNDED')).toEqual({ outcome: 'not_assessable', reason: 'NO_DATA' });
    // anche con conteggi informativi, senza attivi non si valuta
    expect(outcomeOf('G4', { ...empty, accessNoExpiry: 0 }, 'ACCESS_BOUNDED')).toEqual({ outcome: 'not_assessable', reason: 'NO_DATA' });
    const active = { ...empty, accessActiveCapabilities: 3 };
    // senza scadenza e mai usati: solo informativi, la soddisfano lo stesso
    expect(outcomeOf('G4', { ...active, accessNoExpiry: 3, accessUnusedRecently: 3 }, 'ACCESS_BOUNDED')).toEqual({ outcome: 'met', reason: null });
    expect(outcomeOf('G4', { ...active, accessUnboundedRecipients: 1, accessUnboundedCapabilities: 1 }, 'ACCESS_BOUNDED')).toEqual({
      outcome: 'not_met',
      reason: 'UNBOUNDED_RECIPIENTS',
    });
    const both = { ...active, accessUnboundedResource: 1, accessUnboundedRecipients: 1, accessUnboundedCapabilities: 2, accessNoExpiry: 1, accessUnusedRecently: 2 };
    expect(outcomeOf('G4', both, 'ACCESS_BOUNDED')).toEqual({ outcome: 'not_met', reason: 'UNBOUNDED_RESOURCE' });
    const result = evaluateGateEvidence('G4', both).find((item) => item.code === 'ACCESS_BOUNDED');
    expect(result?.counts).toEqual({
      activeCapabilities: 3,
      unboundedResource: 1,
      unboundedRecipients: 1,
      unboundedCapabilities: 2,
      noExpiry: 1,
      unusedDays: 30,
      unusedRecently: 2,
    });
    expect(result?.linkPath).toBe('/impostazioni/agenti');
    for (const gate of ['G1', 'G2', 'G3', 'G5'] as const) expect(gateEvidenceCodes(gate)).not.toContain('ACCESS_BOUNDED');
  });

  it('affermazioni del CEO (puntata 79): nessun rapporto ⇒ non valutabile; aperte ⇒ non soddisfatta; chiuse dal giudizio ⇒ soddisfatta', () => {
    expect(outcomeOf('G4', empty, 'CEO_CLAIMS_CHECKED')).toEqual({ outcome: 'not_assessable', reason: 'NO_DATA' });
    const recent = { ...empty, ceoReportsRecent: 5, ceoReportsNoDiscrepancy: 3 };
    expect(outcomeOf('G4', { ...recent, ceoReportsClosed: 2 }, 'CEO_CLAIMS_CHECKED')).toEqual({ outcome: 'met', reason: null });
    expect(outcomeOf('G4', { ...recent, ceoReportsOpen: 2, ceoReportsOpenNotVerifiable: 2 }, 'CEO_CLAIMS_CHECKED')).toEqual({
      outcome: 'not_met',
      reason: 'CEO_CLAIMS_NOT_VERIFIABLE',
    });
    const mixed = { ...recent, ceoReportsOpen: 2, ceoReportsOpenNotVerifiable: 1 };
    expect(outcomeOf('G4', mixed, 'CEO_CLAIMS_CHECKED')).toEqual({ outcome: 'not_met', reason: 'CEO_CLAIMS_OPEN' });
    const result = evaluateGateEvidence('G4', mixed).find((item) => item.code === 'CEO_CLAIMS_CHECKED');
    expect(result?.linkPath).toBe('/rapporti/riscontri');
    expect(result?.counts).toEqual({ days: 30, ceoReports: 5, claimsNoDiscrepancy: 3, claimsOpen: 2, claimsOpenNotVerifiable: 1, claimsClosed: 0 });
    for (const gate of ['G1', 'G2', 'G3', 'G5'] as const) expect(gateEvidenceCodes(gate)).not.toContain('CEO_CLAIMS_CHECKED');
  });

  it('coordinamento tra reparti (puntata 84): esiti e motivi nell’ordine fisso; il seguito T14 non cambia l’esito', () => {
    expect(GATE_CROSS_DEPARTMENT_DAYS).toBe(90);
    expect(outcomeOf('G4', empty, 'CROSS_DEPARTMENT_COORDINATED')).toEqual({ outcome: 'not_assessable', reason: 'NO_CHAIN' });
    const some = { ...empty, crossDepartmentChains: 4 };
    // Catene avviate, nessuna pronta (in corso, ferme o annullate): il primo motivo dell'ordine.
    expect(outcomeOf('G4', { ...some, crossDepartmentRunning: 2, crossDepartmentStopped: 2 }, 'CROSS_DEPARTMENT_COORDINATED')).toEqual({
      outcome: 'not_met',
      reason: 'NO_READY_CHAIN',
    });
    // Una pronta a cui manca un requisito non conta tra le pronte (è solo un conteggio d'integrità).
    expect(outcomeOf('G4', { ...some, crossDepartmentReadyIncomplete: 1 }, 'CROSS_DEPARTMENT_COORDINATED')).toEqual({
      outcome: 'not_met',
      reason: 'NO_READY_CHAIN',
    });
    const ready = { ...some, crossDepartmentReady: 2 };
    // Senza giudizio prima di «diverso da accettato».
    expect(outcomeOf('G4', { ...ready, crossDepartmentCeoNotJudged: 1, crossDepartmentCeoNotAccepted: 1 }, 'CROSS_DEPARTMENT_COORDINATED')).toEqual({
      outcome: 'not_met',
      reason: 'CEO_ASSESSMENT_NOT_JUDGED',
    });
    expect(outcomeOf('G4', { ...ready, crossDepartmentCeoNotAccepted: 2 }, 'CROSS_DEPARTMENT_COORDINATED')).toEqual({
      outcome: 'not_met',
      reason: 'CEO_ASSESSMENT_NOT_ACCEPTED',
    });
    // Una coordinata basta, anche accanto a pronte non giudicate; con o senza offerta inviata.
    const coordinated = { ...ready, crossDepartmentCeoNotJudged: 1, crossDepartmentCoordinated: 1 };
    expect(outcomeOf('G4', coordinated, 'CROSS_DEPARTMENT_COORDINATED')).toEqual({ outcome: 'met', reason: null });
    expect(outcomeOf('G4', { ...coordinated, crossDepartmentCoordinatedSent: 1 }, 'CROSS_DEPARTMENT_COORDINATED')).toEqual({ outcome: 'met', reason: null });
    expect(outcomeOf('G4', { ...ready, crossDepartmentCeoNotAccepted: 2, crossDepartmentCoordinatedSent: 3 }, 'CROSS_DEPARTMENT_COORDINATED')).toEqual({
      outcome: 'not_met',
      reason: 'CEO_ASSESSMENT_NOT_ACCEPTED',
    });
    const result = evaluateGateEvidence('G4', { ...coordinated, crossDepartmentCoordinatedSent: 1 }).find((item) => item.code === 'CROSS_DEPARTMENT_COORDINATED');
    expect(result?.linkPath).toBe('/crm/catene');
    expect(result?.counts).toEqual({
      days: 90,
      chains: 4,
      chainsRunning: 0,
      chainsStopped: 0,
      chainsReady: 2,
      chainsReadyIncomplete: 0,
      ceoNotJudged: 1,
      ceoNotAccepted: 0,
      chainsCoordinated: 1,
      coordinatedSent: 1,
    });
    for (const gate of ['G1', 'G2', 'G3', 'G5'] as const) expect(gateEvidenceCodes(gate)).not.toContain('CROSS_DEPARTMENT_COORDINATED');
  });

  it('iniziativa seguita entro delega (puntata 93): esiti e motivo del compito arrivato più avanti', () => {
    expect([GATE_DELEGATED_INITIATIVE_DAYS, GATE_DELEGATED_INITIATIVE_MIN_UPDATES]).toEqual([90, 2]);
    const code = 'INITIATIVE_WITHIN_DELEGATION';
    // [tutti, su un'iniziativa, conclusi, presi in carico, pochi aggiornamenti, oltre il tetto, seguiti]
    const at = (...[tasks, linked, done, takenOver, few, over, followed]: [number, number, number, number, number, number, number]): GateFacts => {
      expect(done, 'imbuto annidato').toBe(takenOver + few + over + followed);
      expect(linked).toBeGreaterThanOrEqual(done);
      return {
        ...empty,
        delegatedInitiativeTasks: tasks,
        delegatedInitiativeLinked: linked,
        delegatedInitiativeUnlinked: tasks - linked,
        delegatedInitiativeDone: done,
        delegatedInitiativeTakenOver: takenOver,
        delegatedInitiativeFewUpdates: few,
        delegatedInitiativeOverCap: over,
        delegatedInitiativeFollowed: followed,
      };
    };
    expect(outcomeOf('G4', empty, code)).toEqual({ outcome: 'not_assessable', reason: 'NO_DELEGATED_TASK' });
    for (const [facts, reason] of [
      [at(2, 0, 0, 0, 0, 0, 0), 'NO_DELEGATED_INITIATIVE'],
      [at(3, 2, 0, 0, 0, 0, 0), 'DELEGATED_TASK_NOT_DONE'],
      [at(3, 2, 1, 1, 0, 0, 0), 'DELEGATED_TASK_TAKEN_OVER'],
      [at(4, 3, 2, 1, 1, 0, 0), 'DELEGATED_TASK_FEW_UPDATES'],
      [at(5, 4, 3, 1, 1, 1, 0), 'DELEGATED_TASK_OVER_CAP'],
    ] as const) {
      expect(outcomeOf('G4', facts, code)).toEqual({ outcome: 'not_met', reason });
    }
    // Uno con tutti i requisiti basta, accanto a qualunque altro; gli aggiornamenti a mano non cambiano l'esito.
    const followed = { ...at(6, 5, 4, 1, 1, 1, 1), delegatedInitiativeDistinct: 1, delegatedInitiativeManualUpdates: 3 };
    expect(outcomeOf('G4', followed, code)).toEqual({ outcome: 'met', reason: null });
    const result = evaluateGateEvidence('G4', followed).find((item) => item.code === code);
    expect(result?.linkPath).toBe('/impostazioni/deleghe');
    expect(result?.counts).toEqual({
      days: 90,
      minHeartbeatUpdates: 2,
      delegatedTasks: 6,
      delegatedOnInitiative: 5,
      delegatedNotOnInitiative: 1,
      delegatedDone: 4,
      delegatedTakenOver: 1,
      delegatedFewUpdates: 1,
      delegatedOverCap: 1,
      delegatedFollowed: 1,
      followedInitiatives: 1,
      followedManualUpdates: 3,
    });
    for (const gate of ['G1', 'G2', 'G3', 'G5'] as const) expect(gateEvidenceCodes(gate)).not.toContain(code);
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

  it('G5 (T16): arresto durante una chiamata dal sistema, non più attestato; owner operativi restano attestati', () => {
    expect(gateEvidenceCodes('G5', 'owner')).toEqual(['OWNERS_OPERATIONAL']);
    expect(gateEvidenceCodes('G5', 'system')).toContain('KILL_SWITCH_IN_FLIGHT_RECONCILED');
    expect(GATE_EVIDENCE.G5.find((item) => item.code === 'KILL_SWITCH_IN_FLIGHT_RECONCILED')?.baselineRef).toContain('T16');
    expect(outcomeOf('G5', empty, 'KILL_SWITCH_IN_FLIGHT_RECONCILED')).toEqual({ outcome: 'not_assessable', reason: 'NO_IN_FLIGHT' });
    expect(outcomeOf('G5', { ...empty, emergencyStopActivations: 2, killSwitchInFlight: 3 }, 'KILL_SWITCH_IN_FLIGHT_RECONCILED')).toEqual({
      outcome: 'met',
      reason: null,
    });
    const unresolved = evaluateGateEvidence('G5', { ...empty, emergencyStopActivations: 1, killSwitchInFlight: 3, killSwitchInFlightUnresolved: 1 }).find(
      (item) => item.code === 'KILL_SWITCH_IN_FLIGHT_RECONCILED',
    );
    expect(unresolved).toMatchObject({ outcome: 'not_met', reason: 'IN_FLIGHT_UNRESOLVED', counts: { activations: 1, inFlight: 3, inFlightUnresolved: 1 } });
    // Righe con l'ora della presa in carico (dalla 0065) e righe approssimate: contate a parte, la regola non cambia.
    const split = evaluateGateEvidence('G5', {
      ...empty,
      emergencyStopActivations: 1,
      killSwitchInFlight: 3,
      killSwitchInFlightTimed: 2,
      killSwitchInFlightApproximated: 1,
    }).find((item) => item.code === 'KILL_SWITCH_IN_FLIGHT_RECONCILED');
    expect(split).toMatchObject({
      outcome: 'met',
      counts: { activations: 1, inFlight: 3, inFlightUnresolved: 0, inFlightTimed: 2, inFlightApproximated: 1 },
    });
  });

  it('G5 (T12): prova di ripristino riuscita recente dal sistema, non più attestata', () => {
    expect(gateEvidenceCodes('G5', 'system')).toContain('RESTORE_TEST_RECENT');
    expect(gateEvidenceCodes('G5', 'owner')).not.toContain('RESTORE_TESTED');
    expect(outcomeOf('G5', empty, 'RESTORE_TEST_RECENT')).toEqual({ outcome: 'not_met', reason: 'NONE_FOUND' });
    expect(outcomeOf('G5', { ...empty, restoreTestsPassed: 2 }, 'RESTORE_TEST_RECENT')).toEqual({ outcome: 'not_met', reason: 'RESTORE_TOO_OLD' });
    expect(outcomeOf('G5', { ...empty, restoreTestsPassed: 2, restoreTestsPassedRecent: 1 }, 'RESTORE_TEST_RECENT')).toEqual({ outcome: 'met', reason: null });
  });

  it('G4: evidenze del sistema e attestazioni; codici di prima ritirati', () => {
    expect(gateEvidenceCodes('G4', 'system')).toEqual([
      'ACCEPTANCE_RATE_AVAILABLE',
      'COSTS_MEASURED',
      'COSTS_ATTRIBUTED',
      'REPLAY_NO_DUPLICATE_SENDS',
      'L2_ONLY_WITH_CONSENT',
      'NO_SELF_ESCALATION',
      'ACCESS_BOUNDED',
      'CEO_CLAIMS_CHECKED',
      'CROSS_DEPARTMENT_COORDINATED',
      'INITIATIVE_WITHIN_DELEGATION',
      'SALES_RESULTS',
      'INTERVENTION_RATE_DECLINING',
    ]);
    expect(gateEvidenceCodes('G4', 'owner')).toEqual(['L2_UNAUTHORIZED_BLOCKED', 'MALICIOUS_TESTS_RUN', 'DEV_RESULTS']);
    for (const gate of GATE_KEYS) {
      expect(gateEvidenceCodes(gate)).not.toContain('SALES_DEV_RESULTS');
      expect(gateEvidenceCodes(gate)).not.toContain('KILL_SWITCH_IN_FLIGHT');
    }
  });

  it('L2 solo con il consenso: nessuna L2 ⇒ non valutabile; senza consenso, non usato o di un’altra azione ⇒ L2_WITHOUT_CONSENT', () => {
    expect(outcomeOf('G4', empty, 'L2_ONLY_WITH_CONSENT')).toEqual({ outcome: 'not_assessable', reason: 'NO_DATA' });
    expect(outcomeOf('G4', { ...empty, ledgerL2Rows: 3 }, 'L2_ONLY_WITH_CONSENT')).toEqual({ outcome: 'met', reason: null });
    for (const broken of [{ ledgerL2WithoutApproval: 1 }, { ledgerL2ApprovalNotConsumed: 1 }, { ledgerL2ApprovalMismatch: 1 }]) {
      expect(outcomeOf('G4', { ...empty, ledgerL2Rows: 3, ...broken }, 'L2_ONLY_WITH_CONSENT')).toEqual({ outcome: 'not_met', reason: 'L2_WITHOUT_CONSENT' });
    }
  });

  it('auto-escalation: nessuna versione ⇒ non valutabile; allentamento di un agente ⇒ AGENT_LOOSENING; restrizioni solo informative', () => {
    expect(outcomeOf('G4', empty, 'NO_SELF_ESCALATION')).toEqual({ outcome: 'not_assessable', reason: 'NO_DATA' });
    expect(outcomeOf('G4', { ...empty, policyVersions: 5, policyRestrictionsByAgent: 4 }, 'NO_SELF_ESCALATION')).toEqual({ outcome: 'met', reason: null });
    expect(outcomeOf('G4', { ...empty, policyVersions: 5, policyLooseningsByAgent: 1 }, 'NO_SELF_ESCALATION')).toEqual({
      outcome: 'not_met',
      reason: 'AGENT_LOOSENING',
    });
  });

  it('risultati Sales: nessuna offerta ⇒ NONE_FOUND; offerte senza trattative chiuse ⇒ NO_CLOSED_OPPORTUNITY', () => {
    expect(outcomeOf('G4', empty, 'SALES_RESULTS')).toEqual({ outcome: 'not_met', reason: 'NONE_FOUND' });
    expect(outcomeOf('G4', { ...empty, opportunitiesClosed: 2 }, 'SALES_RESULTS')).toEqual({ outcome: 'not_met', reason: 'NONE_FOUND' });
    expect(outcomeOf('G4', { ...empty, proposalEmailsSent: 1 }, 'SALES_RESULTS')).toEqual({ outcome: 'not_met', reason: 'NO_CLOSED_OPPORTUNITY' });
    expect(outcomeOf('G4', { ...empty, proposalEmailsSent: 1, opportunitiesClosed: 1 }, 'SALES_RESULTS')).toEqual({ outcome: 'met', reason: null });
  });

  const weeks = (judged: [number, number, number], intervened: [number, number, number]): GateFacts => ({
    ...empty,
    interventionWeek1Judged: judged[0],
    interventionWeek1Intervened: intervened[0],
    interventionWeek2Judged: judged[1],
    interventionWeek2Intervened: intervened[1],
    interventionWeek3Judged: judged[2],
    interventionWeek3Intervened: intervened[2],
  });
  const intervention = (facts: GateFacts) => evaluateGateEvidence('G4', facts).find((item) => item.code === 'INTERVENTION_RATE_DECLINING');

  it('interventi: calo stretto per tre settimane ⇒ soddisfatta, con la quota di ogni settimana in per mille', () => {
    expect(intervention(weeks([4, 3, 5], [2, 1, 0]))).toMatchObject({
      outcome: 'met',
      reason: null,
      counts: {
        minSample: 3,
        week1Judged: 4,
        week1Intervened: 2,
        week1InterventionPermille: 500,
        week2InterventionPermille: 333,
        week3InterventionPermille: 0,
      },
    });
  });

  it('interventi: stabile, in salita o calo solo in parte ⇒ RATE_NOT_DECLINING', () => {
    for (const [judged, intervened] of [
      [[4, 4, 4], [2, 2, 1]], // pari tra le prime due
      [[4, 4, 4], [1, 2, 3]], // in salita
      [[4, 4, 4], [3, 1, 2]], // cala e risale
      [[3, 3, 3], [0, 0, 0]], // sempre zero: nessun calo
    ] as const) {
      expect(intervention(weeks([...judged], [...intervened]))).toMatchObject({ outcome: 'not_met', reason: 'RATE_NOT_DECLINING' });
    }
  });

  it('interventi: confronto sulle quote arrotondate a una cifra (quelle che il proprietario vede)', () => {
    // 1/3 = 33,3% e 333/1000 = 33,3%: uguali una volta arrotondate ⇒ nessun calo stretto
    expect(intervention(weeks([3, 1000, 4], [1, 333, 0]))).toMatchObject({
      outcome: 'not_met',
      counts: { week1InterventionPermille: 333, week2InterventionPermille: 333 },
    });
    expect(intervention(weeks([3, 3, 1000], [2, 1, 333]))).toMatchObject({ outcome: 'not_met', reason: 'RATE_NOT_DECLINING' });
  });

  it('interventi: una settimana sotto il campione minimo ⇒ non valutabile, con i numeri di tutte', () => {
    const result = intervention(weeks([4, 2, 5], [2, 0, 0]));
    expect(result).toMatchObject({ outcome: 'not_assessable', reason: 'WEEK_SAMPLE_TOO_SMALL' });
    expect(result?.counts).toEqual({
      minSample: 3,
      week1Judged: 4,
      week1Intervened: 2,
      week1InterventionPermille: 500,
      week2Judged: 2,
      week2Intervened: 0,
      week3Judged: 5,
      week3Intervened: 0,
      week3InterventionPermille: 0,
    });
    expect(intervention(empty)).toMatchObject({ outcome: 'not_assessable', reason: 'WEEK_SAMPLE_TOO_SMALL' });
    // al limite del campione: tre giudicati bastano
    expect(intervention(weeks([3, 3, 3], [3, 2, 1]))).toMatchObject({ outcome: 'met' });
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

describe('settimane della quota degli interventi', () => {
  it('le tre settimane intere prima di quella in corso, da lunedì a lunedì, dalla più vecchia', () => {
    // mercoledì 2 dicembre 2026 a Roma: la settimana in corso parte lunedì 30 novembre
    expect(gateInterventionWeeks(new Date('2026-12-02T10:00:00Z'))).toEqual([
      { start: '2026-11-09', end: '2026-11-16' },
      { start: '2026-11-16', end: '2026-11-23' },
      { start: '2026-11-23', end: '2026-11-30' },
    ]);
  });

  it('confini a mezzanotte di Roma: domenica sera conta ancora la settimana di prima', () => {
    const monday = [
      { start: '2026-11-09', end: '2026-11-16' },
      { start: '2026-11-16', end: '2026-11-23' },
      { start: '2026-11-23', end: '2026-11-30' },
    ];
    expect(gateInterventionWeeks(new Date('2026-11-30T00:30:00Z'))).toEqual(monday); // lunedì 30 alle 01:30 a Roma
    expect(gateInterventionWeeks(new Date('2026-11-29T23:00:00Z'))).toEqual(monday); // lunedì 30 alle 00:00 a Roma
    // domenica 29 alle 23:59 a Roma (in UTC è ancora domenica): la settimana dal 23 è quella in corso
    expect(gateInterventionWeeks(new Date('2026-11-29T22:59:00Z')).at(-1)).toEqual({ start: '2026-11-16', end: '2026-11-23' });
  });

  it('cambio d’ora: confini sempre il lunedì, anche nella settimana di fine ottobre', () => {
    // domenica 25 ottobre 2026 finisce l'ora legale; martedì 3 novembre
    expect(gateInterventionWeeks(new Date('2026-11-03T09:00:00Z'))).toEqual([
      { start: '2026-10-12', end: '2026-10-19' },
      { start: '2026-10-19', end: '2026-10-26' },
      { start: '2026-10-26', end: '2026-11-02' },
    ]);
    // a cavallo dell'anno
    expect(gateInterventionWeeks(new Date('2027-01-06T12:00:00Z')).at(0)).toEqual({ start: '2026-12-14', end: '2026-12-21' });
  });
});
