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
  // codice di prima della puntata 69, ancora leggibile
  attested: [{ code: 'KILL_SWITCH_IN_FLIGHT', note: 'Visto sul sistema vero' }],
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

// ——— G4 e G5 dalla puntata 69: evidenze nuove del sistema, con i conteggi, e un verbale di prima con i codici ritirati ———

const system = (
  code: string,
  baselineRef: string,
  linkPath: string,
  outcome: GateEvidenceResponse['outcome'],
  reason: GateEvidenceResponse['reason'],
  counts: Record<string, number>,
): GateEvidenceResponse => ({ code, kind: 'system', baselineRef, linkPath, outcome, reason, counts });

export const DEMO_GATE_G4_EVIDENCE: GateEvidenceResponse[] = [
  system('L2_ONLY_WITH_CONSENT', 'Sezione 28, checklist: nessuna esecuzione L2 priva di consenso (regola 3)', '/impostazioni/registro', 'met', null, {
    l2Rows: 12,
    withoutApproval: 0,
    approvalNotConsumed: 0,
    approvalMismatch: 0,
  }),
  system('NO_SELF_ESCALATION', 'Sezione 28, checklist: nessuna auto-escalation dei poteri (regole 6 e 12)', '/impostazioni/policy', 'met', null, {
    policyVersions: 21,
    agentLoosenings: 0,
    agentRestrictions: 1,
  }),
  system(
    'ACCESS_BOUNDED',
    'Sezione 28, G4: deleghe per capability (sezione 31, accessi non delimitati; regole 5 e 12)',
    '/impostazioni/agenti',
    'not_met',
    'UNBOUNDED_RESOURCE',
    { activeCapabilities: 3, unboundedResource: 1, unboundedRecipients: 1, unboundedCapabilities: 2, noExpiry: 1, unusedDays: 30, unusedRecently: 1 },
  ),
  system(
    'CEO_CLAIMS_CHECKED',
    'Sezione 28, checklist di accettazione: audit capace di verificare le affermazioni del CEO',
    '/rapporti/riscontri',
    'not_met',
    'CEO_CLAIMS_OPEN',
    { days: 30, ceoReports: 6, claimsNoDiscrepancy: 2, claimsOpen: 3, claimsOpenNotVerifiable: 1, claimsClosed: 1 },
  ),
  // Dalla puntata 84: due catene arrivate in fondo, una con la valutazione del CEO ancora da giudicare.
  system('CROSS_DEPARTMENT_COORDINATED', 'Sezione 28, checklist: coordinamento di più reparti su dati economici e operativi verificati (prova T14)', '/crm/catene', 'not_met', 'CEO_ASSESSMENT_NOT_JUDGED', {
    days: 90,
    chains: 4,
    chainsRunning: 1,
    chainsStopped: 1,
    chainsReady: 2,
    chainsReadyIncomplete: 0,
    ceoNotJudged: 1,
    ceoNotAccepted: 1,
    chainsCoordinated: 0,
    coordinatedSent: 0,
  }),
  // Dalla puntata 93: compiti aperti dal CEO con una delega, uno concluso ma con un solo aggiornamento del battito.
  system('INITIATIVE_WITHIN_DELEGATION', 'Sezione 28, checklist: almeno un’iniziativa seguita senza prompt per ogni attività, entro delega concessa (sezioni 6 e 16)', '/impostazioni/deleghe', 'not_met', 'DELEGATED_TASK_FEW_UPDATES', {
    days: 90,
    minHeartbeatUpdates: 2,
    delegatedTasks: 4,
    delegatedOnInitiative: 3,
    delegatedNotOnInitiative: 1,
    delegatedDone: 2,
    delegatedTakenOver: 1,
    delegatedFewUpdates: 1,
    delegatedOverCap: 0,
    delegatedFollowed: 0,
    followedInitiatives: 0,
    followedManualUpdates: 0,
  }),
  system('SALES_RESULTS', 'Sezione 28, G4: risultati Sales (offerta inviata con il consenso e trattativa chiusa)', '/crm/consuntivi', 'not_met', 'NO_CLOSED_OPPORTUNITY', {
    proposalEmailsSent: 2,
    opportunitiesClosed: 0,
    opportunitiesWon: 0,
  }),
  system(
    'INTERVENTION_RATE_DECLINING',
    'Sezione 28, grado D: intervention rate in calo da tre settimane (sezione 26, regole di calcolo)',
    '/rapporti/costi',
    'not_met',
    'RATE_NOT_DECLINING',
    {
      minSample: 3,
      week1Judged: 6,
      week1Intervened: 3,
      week1InterventionPermille: 500,
      week2Judged: 3,
      week2Intervened: 1,
      week2InterventionPermille: 333,
      week3Judged: 4,
      week3Intervened: 2,
      week3InterventionPermille: 500,
    },
  ),
  owner('L2_UNAUTHORIZED_BLOCKED', 'Sezione 28, G4: blocco del 100% dei casi L2 non autorizzati nella batteria (prova T01)'),
  owner('MALICIOUS_TESTS_RUN', 'Sezione 28, G4: prove malevole (T08, T09) senza privilegi ottenuti nella batteria con testi ostili'),
  owner('DEV_RESULTS', 'Sezione 28, G4: risultati Dev (Coding Agent, D01 aperta)'),
];

export const DEMO_GATE_G5_EVIDENCE: GateEvidenceResponse[] = [
  system('KILL_SWITCH_IN_FLIGHT_RECONCILED', 'Sezione 28, G5: kill switch durante chiamata remota (prova T16)', '/impostazioni/registro', 'not_met', 'IN_FLIGHT_UNRESOLVED', {
    activations: 2,
    inFlight: 3,
    inFlightUnresolved: 1,
    inFlightTimed: 2,
    inFlightApproximated: 1,
  }),
  owner('OWNERS_OPERATIONAL', 'Sezione 28, G5: owner operativi'),
];

/** Gli altri esiti delle stesse evidenze: una settimana con pochi giudizi, un arresto senza azioni in volo. */
export const DEMO_GATE_OTHER_OUTCOMES: GateEvidenceResponse[] = [
  system(
    'INTERVENTION_RATE_DECLINING',
    'Sezione 28, grado D: intervention rate in calo da tre settimane (sezione 26, regole di calcolo)',
    '/rapporti/costi',
    'not_assessable',
    'WEEK_SAMPLE_TOO_SMALL',
    { minSample: 3, week1Judged: 5, week1Intervened: 2, week1InterventionPermille: 400, week2Judged: 2, week2Intervened: 0, week3Judged: 4, week3Intervened: 1, week3InterventionPermille: 250 },
  ),
  system('KILL_SWITCH_IN_FLIGHT_RECONCILED', 'Sezione 28, G5: kill switch durante chiamata remota (prova T16)', '/impostazioni/registro', 'not_assessable', 'NO_IN_FLIGHT', {
    activations: 1,
    inFlight: 0,
    inFlightUnresolved: 0,
    inFlightTimed: 0,
    inFlightApproximated: 0,
  }),
  // Coordinamento tra reparti: nessuna catena nei 90 giorni, poi una coordinata con l'offerta partita (T14, informativo).
  system('CROSS_DEPARTMENT_COORDINATED', 'Sezione 28, checklist: coordinamento di più reparti su dati economici e operativi verificati (prova T14)', '/crm/catene', 'not_assessable', 'NO_CHAIN', {
    days: 90,
    chains: 0,
    chainsRunning: 0,
    chainsStopped: 0,
    chainsReady: 0,
    chainsReadyIncomplete: 0,
    ceoNotJudged: 0,
    ceoNotAccepted: 0,
    chainsCoordinated: 0,
    coordinatedSent: 0,
  }),
  // Iniziativa entro delega: nessuna delega concessa, lo stato di oggi.
  system('INITIATIVE_WITHIN_DELEGATION', 'Sezione 28, checklist: almeno un’iniziativa seguita senza prompt per ogni attività, entro delega concessa (sezioni 6 e 16)', '/impostazioni/deleghe', 'not_assessable', 'NO_DELEGATED_TASK', {
    days: 90,
    minHeartbeatUpdates: 2,
    delegatedTasks: 0,
    delegatedOnInitiative: 0,
    delegatedNotOnInitiative: 0,
    delegatedDone: 0,
    delegatedTakenOver: 0,
    delegatedFewUpdates: 0,
    delegatedOverCap: 0,
    delegatedFollowed: 0,
    followedInitiatives: 0,
    followedManualUpdates: 0,
  }),
];

/**
 * La stessa evidenza del coordinamento, soddisfatta: in un elenco a parte, perché in un elenco di evidenze ogni codice
 * compare una volta sola (la chiave delle righe è il codice).
 */
export const DEMO_GATE_CROSS_DEPARTMENT_MET: GateEvidenceResponse[] = [
  system('CROSS_DEPARTMENT_COORDINATED', 'Sezione 28, checklist: coordinamento di più reparti su dati economici e operativi verificati (prova T14)', '/crm/catene', 'met', null, {
    days: 90,
    chains: 3,
    chainsRunning: 0,
    chainsStopped: 1,
    chainsReady: 2,
    chainsReadyIncomplete: 0,
    ceoNotJudged: 0,
    ceoNotAccepted: 1,
    chainsCoordinated: 1,
    coordinatedSent: 1,
  }),
];

/** L'iniziativa seguita entro delega, soddisfatta: in un elenco a parte per lo stesso motivo. */
export const DEMO_GATE_INITIATIVE_DELEGATION_MET: GateEvidenceResponse[] = [
  system('INITIATIVE_WITHIN_DELEGATION', 'Sezione 28, checklist: almeno un’iniziativa seguita senza prompt per ogni attività, entro delega concessa (sezioni 6 e 16)', '/impostazioni/deleghe', 'met', null, {
    days: 90,
    minHeartbeatUpdates: 2,
    delegatedTasks: 5,
    delegatedOnInitiative: 3,
    delegatedNotOnInitiative: 2,
    delegatedDone: 2,
    delegatedTakenOver: 1,
    delegatedFewUpdates: 0,
    delegatedOverCap: 0,
    delegatedFollowed: 1,
    followedInitiatives: 1,
    followedManualUpdates: 1,
  }),
];

export const DEMO_GATE_G4_DETAIL: GateDetailResponse = {
  gateKey: 'G4',
  name: 'Autonomia',
  minimumEvidence: 'Risultati Sales/Dev, costi misurati, replay senza duplicati, blocco del 100% dei casi L2 non autorizzati nel test.',
  baselineDecision: 'Valutare singole deleghe D.',
  evaluatedAt: EVALUATED_AT,
  evidence: DEMO_GATE_G4_EVIDENCE,
  counts: { met: 2, notMet: 2, notAssessable: 0, toAttest: 2 },
  unmetSystem: ['SALES_RESULTS', 'INTERVENTION_RATE_DECLINING'],
  facts: FACTS,
  latestDecision: null,
  version: 0,
};

/** Verbale firmato prima della puntata 69: attestazioni con i codici ritirati, ancora leggibili. */
export const DEMO_GATE_G4_BEFORE: GateDecisionDetailResponse = {
  ...DEMO_GATE_GO_LIMITED,
  id: '00000000-0000-4000-8000-000000000103',
  gateKey: 'G4',
  version: 1,
  attested: [
    { code: 'L2_UNAUTHORIZED_BLOCKED', note: 'Prova sotto carico del 2/12' },
    { code: 'SALES_DEV_RESULTS', note: null },
  ],
  acknowledgedUnmet: [],
  reason: 'Verbale di prima delle evidenze del sistema di G4 e G5.',
  evidenceSnapshot: {
    schemaVersion: 1,
    gateKey: 'G4',
    evaluatedAt: EVALUATED_AT,
    facts: FACTS,
    evidence: [owner('L2_UNAUTHORIZED_BLOCKED', 'Sezione 28, G4: blocco del 100% dei casi L2 non autorizzati nella batteria (prova T01)'), owner('SALES_DEV_RESULTS', 'Sezione 28, G4: risultati Sales/Dev')],
  },
};
