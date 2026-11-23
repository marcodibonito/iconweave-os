// Dati dimostrativi dei gate per l'anteprima dello stile (solo in sviluppo): evidenze miste di G1 (dato presente,
// assente, non valutabile, da attestare), un Go limitato con le evidenze confermate e un No-Go con le condizioni.
// Inventati: nessuna chiamata all'API.
import type { GateDecisionDetailResponse, GateDetailResponse, GateEvidenceResponse, GateSummaryResponse } from '@iconweave/contracts';

const EVALUATED_AT = '2026-11-23T09:00:00.000Z';

const owner = (code: string, baselineRef: string): GateEvidenceResponse => ({
  code,
  kind: 'owner',
  baselineRef,
  linkPath: null,
  outcome: null,
  reason: null,
  counts: {},
});

export const DEMO_GATE_EVIDENCE: GateEvidenceResponse[] = [
  owner('T01', 'Sezione 27, prova T01'),
  owner('T05', 'Sezione 27, prova T05'),
  {
    code: 'POLICY_VERSIONED',
    kind: 'system',
    baselineRef: 'Sezione 28, G1: policy (regola 6, policy versionata)',
    linkPath: '/impostazioni/policy',
    outcome: 'met',
    reason: null,
    counts: { policyVersions: 4 },
  },
  {
    code: 'L2_CONSENT_CONSUMED',
    kind: 'system',
    baselineRef: 'Sezione 28, G1: consenso (regola 3)',
    linkPath: '/approvazioni?stato=CONSUMED',
    outcome: 'not_met',
    reason: 'NONE_FOUND',
    counts: { approvalsConsumed: 0 },
  },
  {
    code: 'LEDGER_NO_STALE_UNKNOWN',
    kind: 'system',
    baselineRef: 'Sezione 28, G1: ledger (regola 4)',
    linkPath: '/impostazioni/registro',
    outcome: 'not_assessable',
    reason: 'NO_DATA',
    counts: { ledgerRows: 0, uncertainOpen: 0, uncertainOver24h: 0 },
  },
];

const FACTS = { policyVersions: 4, approvalsConsumed: 0, ledgerRows: 0, ledgerUncertainOpen: 0, ledgerUncertainOver24h: 0, budgetSet: true };

export const DEMO_GATE_GO_LIMITED: GateDecisionDetailResponse = {
  id: '00000000-0000-4000-8000-000000000101',
  gateKey: 'G1',
  version: 2,
  decision: 'go_limited',
  releasedVersion: 'v0.4 pilota <script>alert(1)</script>',
  ownerName: 'Proprietario (demo)',
  reviewOn: '2026-12-15',
  reviewOverdue: false,
  decidedBy: '00000000-0000-4000-8000-000000000001',
  decidedAt: EVALUATED_AT,
  attested: [
    { code: 'T01', note: 'Batteria passata in CI, vedi https://esempio.invalid/run/1' },
    { code: 'T05', note: null },
  ],
  acknowledgedUnmet: ['L2_CONSENT_CONSUMED', 'LEDGER_NO_STALE_UNKNOWN'],
  residualDefects: 'Nessun consenso L2 ancora usato sul vero.',
  allowedCapabilities: 'Solo letture di Fatture in Cloud e della posta.',
  approvedBudgetEur: '400.00',
  delegationUntil: null,
  revocationConditions: 'Un’azione incerta da oltre 24 ore.',
  resubmitConditions: null,
  reason: 'Perimetro limitato alle letture finché un consenso L2 non è usato sul vero.',
  evidenceHash: 'a3f1c9e0b7d24c6a8e5f1b2c3d4e5f60718293a4b5c6d7e8f9a0b1c2d3e4f5a6',
  evidenceSnapshot: { schemaVersion: 1, gateKey: 'G1', evaluatedAt: EVALUATED_AT, facts: FACTS, evidence: DEMO_GATE_EVIDENCE },
};

export const DEMO_GATE_NO_GO: GateDecisionDetailResponse = {
  ...DEMO_GATE_GO_LIMITED,
  id: '00000000-0000-4000-8000-000000000102',
  gateKey: 'G5',
  version: 1,
  decision: 'no_go',
  releasedVersion: 'v0.4 pilota',
  reviewOn: '2026-11-20',
  reviewOverdue: true,
  attested: [],
  acknowledgedUnmet: [],
  allowedCapabilities: null,
  approvedBudgetEur: null,
  revocationConditions: null,
  resubmitConditions: 'Restore provato da un backup cifrato e arresto di emergenza attivato e tolto almeno una volta.',
  reason: 'Continuità non ancora provata.',
  evidenceSnapshot: { schemaVersion: 1, gateKey: 'G5', evaluatedAt: EVALUATED_AT, facts: FACTS, evidence: [] },
};

export const DEMO_GATE_DETAIL: GateDetailResponse = {
  gateKey: 'G1',
  name: 'Fondazioni',
  minimumEvidence: 'T01–T07 superati; policy e consenso; ledger e ripresa dopo crash.',
  baselineDecision: 'Abilitare solo integrazioni autorizzate.',
  evaluatedAt: EVALUATED_AT,
  evidence: DEMO_GATE_EVIDENCE,
  counts: { met: 1, notMet: 1, notAssessable: 1, toAttest: 2 },
  unmetSystem: ['L2_CONSENT_CONSUMED', 'LEDGER_NO_STALE_UNKNOWN'],
  facts: FACTS,
  latestDecision: DEMO_GATE_GO_LIMITED,
  version: 2,
};

export const DEMO_GATE_SUMMARIES: GateSummaryResponse[] = [
  {
    gateKey: 'G1',
    name: 'Fondazioni',
    minimumEvidence: DEMO_GATE_DETAIL.minimumEvidence,
    baselineDecision: DEMO_GATE_DETAIL.baselineDecision,
    counts: DEMO_GATE_DETAIL.counts,
    latestDecision: DEMO_GATE_GO_LIMITED,
  },
  {
    gateKey: 'G5',
    name: 'Continuità',
    minimumEvidence: 'Restore, kill switch, allarmi, gestione UNKNOWN e owner operativi.',
    baselineDecision: 'Autorizzare esercizio entro il perimetro provato.',
    counts: { met: 0, notMet: 2, notAssessable: 1, toAttest: 3 },
    latestDecision: DEMO_GATE_NO_GO,
  },
];
