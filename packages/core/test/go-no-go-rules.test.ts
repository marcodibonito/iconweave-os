import { describe, expect, it } from 'vitest';
import {
  composeGoNoGo,
  evaluateGateEvidence,
  GATE_EVIDENCE,
  GATE_FACT_KEYS,
  GATE_KEYS,
  type GateFacts,
  type GateKey,
  gateEvidenceCounts,
  gateEvidenceSnapshot,
  gateSnapshotHash,
  GO_NO_GO_CHECKLIST,
  GO_NO_GO_ITEM_STATES,
  GO_NO_GO_STOP_CONDITIONS,
  type GoNoGoDecisionInput,
  goNoGoEvidenceChange,
  goNoGoItemState,
  type GoNoGoResults,
  goNoGoUnknownLinks,
} from '../src/index.js';

// Dossier del Go/No-Go (baseline sezioni 28 e 31): ogni voce collegata solo a codici esistenti e non ritirati, stati
// per ogni combinazione, conteggi uguali a quelli dei gate, evidenze cambiate dalla fotografia del verbale confrontando
// gli esiti e l'impronta, che cosa manca; nessuna parola di verdetto nei codici né nei testi.

const NOW = new Date('2026-12-03T10:00:00Z');

const empty = Object.fromEntries(
  GATE_FACT_KEYS.map((key) => [key, key === 'budgetSet' || key === 'telegramConfigured' || key === 'telegramReconfigureRequired' ? false : 0]),
) as unknown as GateFacts;

const resultsOf = (facts: GateFacts): GoNoGoResults =>
  Object.fromEntries(GATE_KEYS.map((gate) => [gate, evaluateGateEvidence(gate, facts)])) as unknown as GoNoGoResults;

/** Codici di evidenza ritirati (verbali vecchi): mai nella checklist. */
const RETIRED = ['CRASH_RECOVERY', 'RESTORE_TESTED', 'KILL_SWITCH_IN_FLIGHT', 'SALES_DEV_RESULTS'];

const decisionOf = (gateKey: GateKey, facts: GateFacts, fields: Partial<GoNoGoDecisionInput> = {}): GoNoGoDecisionInput => {
  const snapshot = gateEvidenceSnapshot(gateKey, facts, new Date('2026-11-20T10:00:00Z'));
  return {
    gateKey,
    id: `00000000-0000-4000-8000-00000000000${GATE_KEYS.indexOf(gateKey) + 1}`,
    version: 1,
    decision: 'go_limited',
    decidedAt: '2026-11-20T10:00:00.000Z',
    reviewOn: '2026-12-15',
    attestedCodes: [],
    evidenceSnapshot: JSON.parse(JSON.stringify(snapshot)),
    evidenceHash: gateSnapshotHash(snapshot),
    ...fields,
  };
};

describe('checklist e condizioni di stop', () => {
  it('undici voci della checklist e cinque condizioni, chiavi uniche', () => {
    expect(GO_NO_GO_CHECKLIST).toHaveLength(11);
    expect(GO_NO_GO_STOP_CONDITIONS).toHaveLength(5);
    const keys = [...GO_NO_GO_CHECKLIST, ...GO_NO_GO_STOP_CONDITIONS].map((item) => item.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('ogni evidenza collegata esiste nel catalogo del suo gate e nessuna è ritirata', () => {
    expect(goNoGoUnknownLinks(GO_NO_GO_CHECKLIST)).toEqual([]);
    expect(goNoGoUnknownLinks(GO_NO_GO_STOP_CONDITIONS)).toEqual([]);
    for (const item of [...GO_NO_GO_CHECKLIST, ...GO_NO_GO_STOP_CONDITIONS]) {
      for (const link of item.evidence) {
        expect(RETIRED).not.toContain(link.code);
        expect(GATE_EVIDENCE[link.gate].map((evidence) => evidence.code)).toContain(link.code);
      }
    }
    expect(goNoGoUnknownLinks([{ key: 'x', text: 'x', baselineRef: 'x', evidence: [{ gate: 'G1', code: 'SALES_DEV_RESULTS' }] }])).toEqual([
      { gate: 'G1', code: 'SALES_DEV_RESULTS' },
    ]);
  });

  it('ogni voce della checklist ha un’evidenza (puntata 93); resta non misurata solo la condizione di stop della sandbox', () => {
    expect(GO_NO_GO_CHECKLIST.filter((item) => item.evidence.length === 0)).toEqual([]);
    expect(GO_NO_GO_STOP_CONDITIONS.filter((item) => item.evidence.length === 0).map((item) => item.key)).toEqual(['sandbox_production_secrets']);
  });

  it('nessuna parola di verdetto nei codici né nei testi', () => {
    const dossier = composeGoNoGo(resultsOf(empty), [decisionOf('G1', empty)], NOW);
    const all = JSON.stringify([GO_NO_GO_CHECKLIST, GO_NO_GO_STOP_CONDITIONS, GO_NO_GO_ITEM_STATES, dossier]);
    expect(all).not.toMatch(/superat|promoss|pass|pronto per il rilascio|\bpront[oaie]\b|verdetto/i);
  });
});

describe('stato di una voce', () => {
  const sys = (outcome: 'met' | 'not_met' | 'not_assessable') => ({ kind: 'system' as const, outcome });
  const own = { kind: 'owner' as const, outcome: null };

  it('ogni combinazione', () => {
    expect(goNoGoItemState([])).toBe('not_measured');
    expect(goNoGoItemState([own])).toBe('owner_attestation');
    expect(goNoGoItemState([own, own])).toBe('owner_attestation');
    expect(goNoGoItemState([sys('met')])).toBe('evidence_met');
    expect(goNoGoItemState([sys('met'), own])).toBe('evidence_met');
    expect(goNoGoItemState([sys('met'), sys('not_assessable')])).toBe('not_assessable');
    expect(goNoGoItemState([sys('not_assessable'), own])).toBe('not_assessable');
    expect(goNoGoItemState([sys('not_met'), sys('not_assessable')])).toBe('evidence_missing');
    expect(goNoGoItemState([sys('met'), sys('not_met'), own])).toBe('evidence_missing');
  });
});

describe('composeGoNoGo', () => {
  it('senza verbali: conteggi uguali ai gate, nessun verbale, tutte le attestazioni mancanti', () => {
    const results = resultsOf(empty);
    const dossier = composeGoNoGo(results, [], NOW);
    expect(dossier.evaluatedAt).toBe(NOW.toISOString());
    expect(dossier.gates.map((gate) => gate.gateKey)).toEqual([...GATE_KEYS]);
    for (const gate of dossier.gates) {
      expect(gate.counts).toEqual(gateEvidenceCounts(results[gate.gateKey]));
      expect(gate.latestDecision).toBeNull();
      expect(gate.evidenceChange).toEqual({ status: 'no_decision', hashMatches: null, snapshotEvaluatedAt: null, changes: [], added: [] });
    }
    expect(dossier.missing.gatesWithoutDecision).toEqual([...GATE_KEYS]);
    const owners = GATE_KEYS.flatMap((gate) => GATE_EVIDENCE[gate].filter((item) => item.kind === 'owner').map((item) => ({ gateKey: gate, code: item.code })));
    expect(dossier.missing.attestations).toEqual(owners);
    const systems = GATE_KEYS.flatMap((gate) => GATE_EVIDENCE[gate].filter((item) => item.kind === 'system')).length;
    expect(dossier.missing.systemEvidence).toHaveLength(systems);
    const byKey = Object.fromEntries(dossier.checklist.map((item) => [item.key, item]));
    expect(byKey.code_change?.state).toBe('owner_attestation');
    expect(byKey.code_change?.evidence.every((item) => item.attested === false)).toBe(true);
    // Dalla puntata 84 il coordinamento tra reparti è misurato: senza catene non si valuta.
    expect(byKey.cross_department?.state).toBe('not_assessable');
    expect(byKey.cross_department?.evidence.map((item) => [item.gateKey, item.code, item.reason])).toEqual([['G4', 'CROSS_DEPARTMENT_COORDINATED', 'NO_CHAIN']]);
    // Dalla puntata 93 anche l'iniziativa entro delega: senza compiti aperti con una delega non si valuta.
    expect(byKey.initiative_within_delegation?.state).toBe('not_assessable');
    expect(byKey.initiative_within_delegation?.evidence.map((item) => [item.gateKey, item.code, item.reason])).toEqual([['G4', 'INITIATIVE_WITHIN_DELEGATION', 'NO_DELEGATED_TASK']]);
    expect(dossier.checklist.some((item) => item.state === 'not_measured')).toBe(false);
    // Dalla puntata 81 le prove malevole sono l'attestazione della batteria con testi ostili.
    expect(byKey.malicious_tests?.state).toBe('owner_attestation');
    expect(byKey.malicious_tests?.evidence.map((item) => [item.gateKey, item.code, item.attested])).toEqual([['G4', 'MALICIOUS_TESTS_RUN', false]]);
    expect(byKey.costs_measured_limited?.state).toBe('evidence_missing');
    expect(byKey.ledger_duplicates_uncertain?.state).toBe('not_assessable');
    expect(byKey.no_l2_without_consent?.evidence.map((item) => [item.gateKey, item.code, item.attested])).toEqual([
      ['G4', 'L2_ONLY_WITH_CONSENT', null],
      ['G4', 'L2_UNAUTHORIZED_BLOCKED', false],
      ['G1', 'T01', false],
    ]);
  });

  it('con i dati: voci con le evidenze presenti, attestazioni dall’ultimo verbale del gate', () => {
    const facts: GateFacts = {
      ...empty,
      policyVersions: 2,
      budgetSet: true,
      costedModelCalls: 3,
      modelCallsRecent: 4,
      modelCallsRecentToReport: 3,
      modelCallsRecentToComparison: 1,
      ledgerRows: 5,
      ledgerL2Rows: 1,
      mailSendsCompleted: 1,
      proposalEmailsSent: 1,
      reportsCompleted: 2,
      reportsAccepted: 1,
      reportsJudged: 1,
    };
    const results = resultsOf(facts);
    const old = decisionOf('G2', facts, { version: 1, attestedCodes: ['CODE_CHANGE_ACCEPTED', 'INDEPENDENT_REVIEW'] });
    const latest = decisionOf('G2', facts, { version: 2, id: '00000000-0000-4000-8000-000000000022', attestedCodes: ['CODE_CHANGE_ACCEPTED'], decision: 'no_go' });
    const dossier = composeGoNoGo(results, [latest, old, decisionOf('G1', facts, { attestedCodes: ['T01', 'T03'] })], NOW);
    const byKey = Object.fromEntries(dossier.checklist.map((item) => [item.key, item]));
    expect(byKey.commercial_proposal?.state).toBe('evidence_met');
    expect(byKey.costs_measured_limited?.state).toBe('evidence_met');
    expect(byKey.no_self_escalation?.state).toBe('evidence_met');
    expect(byKey.code_change?.evidence.map((item) => item.attested)).toEqual([true, false]);
    expect(byKey.no_l2_without_consent?.evidence.find((item) => item.code === 'T01')?.attested).toBe(true);
    const g2 = dossier.gates.find((gate) => gate.gateKey === 'G2');
    expect(g2?.latestDecision).toMatchObject({ version: 2, decision: 'no_go', reviewOverdue: false });
    expect(g2?.evidenceChange).toMatchObject({ status: 'unchanged', hashMatches: true, changes: [] });
    expect(dossier.missing.attestations).toContainEqual({ gateKey: 'G2', code: 'INDEPENDENT_REVIEW' });
    expect(dossier.missing.attestations).not.toContainEqual({ gateKey: 'G2', code: 'CODE_CHANGE_ACCEPTED' });
    expect(dossier.missing.gatesWithoutDecision).toEqual(['G3', 'G4', 'G5']);
    const stops = Object.fromEntries(dossier.stopConditions.map((item) => [item.key, item.state]));
    expect(stops).toEqual({
      l2_tests_failed: 'evidence_met',
      duplicates: 'evidence_met',
      costs_not_attributable: 'evidence_met',
      unbounded_access: 'not_assessable',
      sandbox_production_secrets: 'not_measured',
    });
  });

  it('costi non attribuibili (puntata 76): legata a «Costi attribuiti», non più a «Costi misurati»', () => {
    const stop = GO_NO_GO_STOP_CONDITIONS.find((item) => item.key === 'costs_not_attributable');
    expect(stop?.evidence).toEqual([{ gate: 'G2', code: 'COSTS_ATTRIBUTED' }]);
    const checklist = GO_NO_GO_CHECKLIST.find((item) => item.key === 'costs_measured_limited');
    expect(checklist?.evidence).toEqual([{ gate: 'G2', code: 'COSTS_MEASURED' }]);
    // costi misurati ma una chiamata senza padrone: la voce della checklist ha la sua evidenza, la condizione di stop no
    const facts: GateFacts = { ...empty, budgetSet: true, costedModelCalls: 2, modelCallsRecent: 3, modelCallsRecentToReport: 2, modelCallsRecentUnattributed: 1 };
    const dossier = composeGoNoGo(resultsOf(facts), [], NOW);
    expect(dossier.checklist.find((item) => item.key === 'costs_measured_limited')?.state).toBe('evidence_met');
    const costs = dossier.stopConditions.find((item) => item.key === 'costs_not_attributable');
    expect(costs?.state).toBe('evidence_missing');
    expect(costs?.evidence[0]).toMatchObject({ gateKey: 'G2', code: 'COSTS_ATTRIBUTED', outcome: 'not_met', reason: 'UNATTRIBUTED_CALLS' });
    expect(dossier.missing.systemEvidence).toContainEqual(expect.objectContaining({ gateKey: 'G2', code: 'COSTS_ATTRIBUTED', reason: 'UNATTRIBUTED_CALLS' }));
    // nessuna chiamata negli ultimi 30 giorni: non valutabile
    expect(composeGoNoGo(resultsOf(empty), [], NOW).stopConditions.find((item) => item.key === 'costs_not_attributable')?.state).toBe('not_assessable');
  });

  it('accessi non delimitati (puntata 78): legata a «Accessi delimitati» di G4, non più «non misurata»', () => {
    const stop = GO_NO_GO_STOP_CONDITIONS.find((item) => item.key === 'unbounded_access');
    expect(stop?.evidence).toEqual([{ gate: 'G4', code: 'ACCESS_BOUNDED' }]);
    const at = (facts: GateFacts) => composeGoNoGo(resultsOf(facts), [], NOW).stopConditions.find((item) => item.key === 'unbounded_access');
    expect(at(empty)?.state).toBe('not_assessable');
    expect(at({ ...empty, accessActiveCapabilities: 2 })?.state).toBe('evidence_met');
    const open = at({ ...empty, accessActiveCapabilities: 2, accessUnboundedResource: 1, accessUnboundedCapabilities: 1 });
    expect(open?.state).toBe('evidence_missing');
    expect(open?.evidence[0]).toMatchObject({ gateKey: 'G4', code: 'ACCESS_BOUNDED', outcome: 'not_met', reason: 'UNBOUNDED_RESOURCE', linkPath: '/impostazioni/agenti' });
  });

  it('affermazioni del CEO (puntata 79): voce legata all’evidenza di G4; per un verbale di prima è aggiunta, non cambiata', () => {
    const at = (facts: GateFacts) => composeGoNoGo(resultsOf(facts), [], NOW).checklist.find((item) => item.key === 'audit_checks_ceo');
    expect(at(empty)?.state).toBe('not_assessable');
    expect(at({ ...empty, ceoReportsRecent: 1, ceoReportsNoDiscrepancy: 1 })?.state).toBe('evidence_met');
    const facts: GateFacts = { ...empty, ceoReportsRecent: 1, ceoReportsOpen: 1 };
    expect(at(facts)?.state).toBe('evidence_missing');
    expect(at(facts)?.evidence[0]).toMatchObject({ gateKey: 'G4', code: 'CEO_CLAIMS_CHECKED', reason: 'CEO_CLAIMS_OPEN', linkPath: '/rapporti/riscontri' });
    const decision = decisionOf('G4', facts);
    const snapshot = decision.evidenceSnapshot as { schemaVersion: number; evidence: Array<{ code: string }> };
    expect(snapshot.schemaVersion).toBe(1);
    snapshot.evidence = snapshot.evidence.filter((item) => item.code !== 'CEO_CLAIMS_CHECKED');
    const change = goNoGoEvidenceChange({ ...decision, evidenceHash: gateSnapshotHash(snapshot as never) }, resultsOf(facts).G4);
    expect(change.added).toEqual(['CEO_CLAIMS_CHECKED']);
    expect(change.changes).toEqual([]);
    expect(change.hashMatches).toBe(true);
  });

  it('coordinamento tra reparti (puntata 84): voce legata all’evidenza di G4; per un verbale di prima è aggiunta, non cambiata', () => {
    const at = (facts: GateFacts) => composeGoNoGo(resultsOf(facts), [], NOW).checklist.find((item) => item.key === 'cross_department');
    expect(at(empty)?.state).toBe('not_assessable');
    expect(at({ ...empty, crossDepartmentChains: 1, crossDepartmentReady: 1, crossDepartmentCoordinated: 1 })?.state).toBe('evidence_met');
    const facts: GateFacts = { ...empty, crossDepartmentChains: 2, crossDepartmentReady: 1, crossDepartmentCeoNotJudged: 1 };
    expect(at(facts)?.state).toBe('evidence_missing');
    expect(at(facts)?.evidence[0]).toMatchObject({
      gateKey: 'G4',
      code: 'CROSS_DEPARTMENT_COORDINATED',
      outcome: 'not_met',
      reason: 'CEO_ASSESSMENT_NOT_JUDGED',
      linkPath: '/crm/catene',
    });
    // Un verbale firmato prima: né l'evidenza né i fatti nuovi nella fotografia, che resta alla versione 1.
    const decision = decisionOf('G4', facts);
    const snapshot = decision.evidenceSnapshot as { schemaVersion: number; facts: Record<string, unknown>; evidence: Array<{ code: string }> };
    expect(snapshot.schemaVersion).toBe(1);
    snapshot.evidence = snapshot.evidence.filter((item) => item.code !== 'CROSS_DEPARTMENT_COORDINATED');
    for (const key of Object.keys(snapshot.facts)) if (key.startsWith('crossDepartment')) delete snapshot.facts[key];
    const change = goNoGoEvidenceChange({ ...decision, evidenceHash: gateSnapshotHash(snapshot as never) }, resultsOf(facts).G4);
    expect(change.added).toEqual(['CROSS_DEPARTMENT_COORDINATED']);
    expect(change.changes).toEqual([]);
    expect(change.hashMatches).toBe(true);
  });

  it('iniziativa entro delega (puntata 93): voce legata all’evidenza di G4; per un verbale di prima è aggiunta e l’impronta torna', () => {
    const facts: GateFacts = { ...empty, delegatedInitiativeTasks: 2, delegatedInitiativeLinked: 1, delegatedInitiativeUnlinked: 1 };
    const item = composeGoNoGo(resultsOf(facts), [], NOW).checklist.find((entry) => entry.key === 'initiative_within_delegation');
    expect(item?.state).toBe('evidence_missing');
    expect(item?.evidence[0]).toMatchObject({ gateKey: 'G4', code: 'INITIATIVE_WITHIN_DELEGATION', reason: 'DELEGATED_TASK_NOT_DONE', linkPath: '/impostazioni/deleghe' });
    const decision = decisionOf('G4', facts);
    const snapshot = decision.evidenceSnapshot as { schemaVersion: number; facts: Record<string, unknown>; evidence: Array<{ code: string }> };
    expect(snapshot.schemaVersion).toBe(1);
    snapshot.evidence = snapshot.evidence.filter((entry) => entry.code !== 'INITIATIVE_WITHIN_DELEGATION');
    for (const key of Object.keys(snapshot.facts)) if (key.startsWith('delegatedInitiative')) delete snapshot.facts[key];
    const change = goNoGoEvidenceChange({ ...decision, evidenceHash: gateSnapshotHash(snapshot as never) }, resultsOf(facts).G4);
    expect(change).toMatchObject({ added: ['INITIATIVE_WITHIN_DELEGATION'], changes: [], hashMatches: true });
  });

  it('verbale firmato prima della puntata 78: «Accessi delimitati» è aggiunta, non cambiata', () => {
    const facts: GateFacts = { ...empty, accessActiveCapabilities: 1, accessUnboundedResource: 1, accessUnboundedCapabilities: 1 };
    const decision = decisionOf('G4', facts);
    const snapshot = decision.evidenceSnapshot as { evidence: Array<{ code: string }> };
    snapshot.evidence = snapshot.evidence.filter((item) => item.code !== 'ACCESS_BOUNDED');
    const change = goNoGoEvidenceChange({ ...decision, evidenceHash: gateSnapshotHash(snapshot as never) }, resultsOf(facts).G4);
    expect(change.added).toEqual(['ACCESS_BOUNDED']);
    expect(change.changes.map((item) => item.code)).not.toContain('ACCESS_BOUNDED');
    expect(change.hashMatches).toBe(true);
  });

  it('revisione scaduta dal giorno dopo, a Roma', () => {
    const dossier = composeGoNoGo(resultsOf(empty), [decisionOf('G1', empty, { reviewOn: '2026-12-02' })], NOW);
    expect(dossier.gates[0]?.latestDecision?.reviewOverdue).toBe(true);
    const same = composeGoNoGo(resultsOf(empty), [decisionOf('G1', empty, { reviewOn: '2026-12-03' })], NOW);
    expect(same.gates[0]?.latestDecision?.reviewOverdue).toBe(false);
  });
});

describe('evidenze cambiate dal verbale', () => {
  it('stesso esito ⇒ invariate anche se i conteggi crescono; impronta uguale', () => {
    const facts = { ...empty, policyVersions: 1 };
    const decision = decisionOf('G1', facts);
    const change = goNoGoEvidenceChange(decision, evaluateGateEvidence('G1', { ...facts, policyVersions: 7 }));
    expect(change).toEqual({ status: 'unchanged', hashMatches: true, snapshotEvaluatedAt: '2026-11-20T10:00:00.000Z', changes: [], added: [] });
  });

  it('esito diverso ⇒ cambiate, con prima e adesso', () => {
    const decision = decisionOf('G1', empty);
    const change = goNoGoEvidenceChange(decision, evaluateGateEvidence('G1', { ...empty, policyVersions: 1 }));
    expect(change.status).toBe('changed');
    expect(change.changes).toEqual([{ code: 'POLICY_VERSIONED', before: 'not_met', now: 'met' }]);
  });

  it('codice ritirato nella fotografia ⇒ cambiata con «absent»; codice nuovo oggi ⇒ aggiunto, non cambiato', () => {
    const decision = decisionOf('G5', empty);
    const snapshot = decision.evidenceSnapshot as { evidence: Array<{ code: string; kind: string; outcome: string | null }> };
    const edited = {
      ...(decision.evidenceSnapshot as object),
      evidence: [
        ...snapshot.evidence.filter((item) => item.code !== 'RESTORE_TEST_RECENT'),
        { code: 'KILL_SWITCH_IN_FLIGHT', kind: 'system', outcome: 'met', reason: null, counts: {}, baselineRef: 'x', linkPath: null },
      ],
    };
    const change = goNoGoEvidenceChange({ ...decision, evidenceSnapshot: edited }, evaluateGateEvidence('G5', empty));
    expect(change.status).toBe('changed');
    expect(change.changes).toEqual([{ code: 'KILL_SWITCH_IN_FLIGHT', before: 'met', now: 'absent' }]);
    expect(change.added).toEqual(['RESTORE_TEST_RECENT']);
    // la fotografia non è più quella firmata: l'impronta non torna
    expect(change.hashMatches).toBe(false);
  });

  it('un’attestazione nella fotografia non conta come esito; fotografia illeggibile detta tale', () => {
    const decision = decisionOf('G1', empty);
    expect(goNoGoEvidenceChange(decision, evaluateGateEvidence('G1', empty)).status).toBe('unchanged');
    for (const bad of [null, 'x', [], { evaluatedAt: 1, evidence: [] }, { evaluatedAt: 'x', evidence: [{ code: 3 }] }, { evaluatedAt: 'x', evidence: [{ code: 'A', kind: 'system', outcome: 'ok' }] }]) {
      expect(goNoGoEvidenceChange({ ...decision, evidenceSnapshot: bad }, [])).toEqual({
        status: 'snapshot_unreadable',
        hashMatches: null,
        snapshotEvaluatedAt: null,
        changes: [],
        added: [],
      });
    }
  });

  it('verbale firmato prima di «Costi attribuiti» (puntata 76): il codice nuovo non è un cambio, la fotografia resta valida', () => {
    const facts: GateFacts = { ...empty, budgetSet: true, costedModelCalls: 2 };
    const decision = decisionOf('G2', facts);
    const snapshot = decision.evidenceSnapshot as { schemaVersion: number; evidence: Array<{ code: string }> };
    // la fotografia come l'avrebbe salvata un verbale di prima: senza il codice nuovo, impronta ricalcolata su quella
    const old = { ...snapshot, evidence: snapshot.evidence.filter((item) => item.code !== 'COSTS_ATTRIBUTED') };
    expect(old.schemaVersion).toBe(1);
    const signed = { ...decision, evidenceSnapshot: old, evidenceHash: gateSnapshotHash(old as never) };
    // oggi la nuova evidenza è non soddisfatta: non conta come cambiata
    const now = evaluateGateEvidence('G2', { ...facts, modelCallsRecent: 2, modelCallsRecentUnattributed: 1 });
    const change = goNoGoEvidenceChange(signed, now);
    expect(change).toEqual({ status: 'unchanged', hashMatches: true, snapshotEvaluatedAt: '2026-11-20T10:00:00.000Z', changes: [], added: ['COSTS_ATTRIBUTED'] });
    // un cambio vero accanto resta un cambio
    const both = goNoGoEvidenceChange(signed, evaluateGateEvidence('G2', { ...facts, budgetSet: false, modelCallsRecent: 2 }));
    expect(both.status).toBe('changed');
    expect(both.changes).toEqual([{ code: 'COSTS_MEASURED', before: 'met', now: 'not_met' }]);
    expect(both.added).toEqual(['COSTS_ATTRIBUTED']);
  });

  it('impronta diversa da quella salvata ⇒ detta, senza riscrivere nulla', () => {
    const decision = decisionOf('G1', empty, { evidenceHash: 'f'.repeat(64) });
    const before = JSON.stringify(decision);
    expect(goNoGoEvidenceChange(decision, evaluateGateEvidence('G1', empty)).hashMatches).toBe(false);
    expect(JSON.stringify(decision)).toBe(before);
  });
});
