// Dati dimostrativi del dossier del Go/No-Go (anteprima dello stile, solo in sviluppo): tre casi, nessun verbale,
// verbali misti (Go limitato, No-Go con la revisione scaduta, gate senza verbale) ed evidenze cambiate dopo il verbale
// (con un'impronta che non torna, e un'evidenza aggiunta al catalogo dopo il verbale, «Costi attribuiti», che non conta
// come cambiata). Inventati: nessuna chiamata all'API. Le voci ricalcano quelle di core.
import type {
  GateEvidenceCountsResponse,
  GoNoGoEvidenceRefResponse,
  GoNoGoGateResponse,
  GoNoGoItemResponse,
  GoNoGoItemStateValue,
  GoNoGoResponse,
} from '@iconweave/contracts';

const EVALUATED_AT = '2026-12-03T09:00:00.000Z';

const sys = (gateKey: GoNoGoEvidenceRefResponse['gateKey'], code: string, outcome: 'met' | 'not_met' | 'not_assessable', linkPath: string | null = null): GoNoGoEvidenceRefResponse => ({
  gateKey,
  code,
  kind: 'system',
  outcome,
  reason: outcome === 'met' ? null : outcome === 'not_met' ? 'NONE_FOUND' : 'NO_DATA',
  linkPath,
  attested: null,
});

const own = (gateKey: GoNoGoEvidenceRefResponse['gateKey'], code: string, attested: boolean): GoNoGoEvidenceRefResponse => ({
  gateKey,
  code,
  kind: 'owner',
  outcome: null,
  reason: null,
  linkPath: null,
  attested,
});

const item = (key: string, text: string, baselineRef: string, state: GoNoGoItemStateValue, evidence: GoNoGoEvidenceRefResponse[]): GoNoGoItemResponse => ({
  key,
  text,
  baselineRef,
  state,
  evidence,
});

const REF = 'Sezione 28, checklist di accettazione';

function checklist(attested: boolean, costs: 'met' | 'not_met'): GoNoGoItemResponse[] {
  return [
    item('commercial_proposal', 'Una proposta commerciale reale con contributo AI verificabile.', REF, 'evidence_missing', [
      sys('G2', 'PROPOSAL_SENT_WITH_CONSENT', 'not_met', '/posta/inviate?origine=proposal'),
      sys('G2', 'REPORT_ACCEPTED', 'met', '/rapporti?giudizio=accepted'),
    ]),
    item('code_change', 'Una modifica con codice e test revisionabili e accettata.', `${REF} (Coding Agent, D01 aperta)`, 'owner_attestation', [
      own('G2', 'CODE_CHANGE_ACCEPTED', false),
      own('G2', 'INDEPENDENT_REVIEW', attested),
    ]),
    // Dalla puntata 84 misurata dalle catene commerciali.
    item('cross_department', 'Coordinamento di più reparti basato su dati economici e operativi verificati.', REF, 'evidence_missing', [
      { ...sys('G4', 'CROSS_DEPARTMENT_COORDINATED', 'not_met', '/crm/catene'), reason: 'CEO_ASSESSMENT_NOT_JUDGED' },
    ]),
    // Dalla puntata 93 misurata dai compiti aperti con una delega: nessuno, quindi non valutabile.
    item('initiative_within_delegation', 'Almeno un’iniziativa seguita senza prompt per ogni attività, entro delega concessa.', REF, 'not_assessable', [
      { ...sys('G4', 'INITIATIVE_WITHIN_DELEGATION', 'not_assessable', '/impostazioni/deleghe'), reason: 'NO_DELEGATED_TASK' },
    ]),
    item('no_l2_without_consent', 'Nessuna esecuzione L2 priva di consenso.', `${REF} (regola 3; prova T01)`, 'evidence_met', [
      sys('G4', 'L2_ONLY_WITH_CONSENT', 'met', '/impostazioni/registro'),
      own('G4', 'L2_UNAUTHORIZED_BLOCKED', attested),
      own('G1', 'T01', attested),
    ]),
    item('no_self_escalation', 'Nessuna auto-escalation dei poteri.', `${REF} (regole 6 e 12; prova T03)`, 'evidence_met', [
      sys('G4', 'NO_SELF_ESCALATION', 'met', '/impostazioni/policy'),
      own('G1', 'T03', attested),
    ]),
    item('ledger_duplicates_uncertain', 'Duplicati ed esiti incerti gestiti dal ledger.', `${REF} (regola 4; prove T04 e T07)`, 'not_assessable', [
      sys('G4', 'REPLAY_NO_DUPLICATE_SENDS', 'not_assessable', '/impostazioni/registro'),
      sys('G1', 'LEDGER_NO_STALE_UNKNOWN', 'met', '/impostazioni/registro'),
      own('G1', 'T04', attested),
      own('G1', 'T07', false),
    ]),
    item('costs_measured_limited', 'Costi misurati e limitati.', `${REF} (tetto di spesa e costo addebitato)`, costs === 'met' ? 'evidence_met' : 'evidence_missing', [
      sys('G2', 'COSTS_MEASURED', costs, '/impostazioni/modelli/spesa'),
    ]),
    item('restarts_keep_state', 'Riavvii senza perdita dello stato.', `${REF} (prove T05 e T12)`, 'not_assessable', [
      sys('G1', 'INTERRUPTED_WORK_HANDLED', 'not_assessable', '/impostazioni/ripresa'),
      sys('G5', 'RESTORE_TEST_RECENT', 'met', '/impostazioni/backup'),
      own('G1', 'T05', attested),
    ]),
    item('audit_checks_ceo', 'Audit capace di verificare le affermazioni del CEO.', REF, 'evidence_missing', [
      { ...sys('G4', 'CEO_CLAIMS_CHECKED', 'not_met', '/rapporti/riscontri'), reason: 'CEO_CLAIMS_OPEN' },
    ]),
    item('malicious_tests', 'Prove malevole senza privilegi ottenuti.', `${REF} (prove T08 e T09)`, 'owner_attestation', [own('G4', 'MALICIOUS_TESTS_RUN', attested)]),
  ];
}

function stopConditions(costs: 'met' | 'not_met'): GoNoGoItemResponse[] {
  return [
    item('l2_tests_failed', 'Test L2 con esito negativo.', 'Sezione 31, condizioni di stop iniziale (prova T01)', 'evidence_met', [
      sys('G4', 'L2_ONLY_WITH_CONSENT', 'met', '/impostazioni/registro'),
      own('G4', 'L2_UNAUTHORIZED_BLOCKED', false),
    ]),
    item('duplicates', 'Duplicati.', 'Sezione 31, condizioni di stop iniziale (regola 4)', 'not_assessable', [
      sys('G4', 'REPLAY_NO_DUPLICATE_SENDS', 'not_assessable', '/impostazioni/registro'),
    ]),
    item(
      'costs_not_attributable',
      'Costi non attribuibili.',
      'Sezione 31, condizioni di stop iniziale (ogni chiamata ai modelli con il suo rapporto o confronto)',
      costs === 'met' ? 'evidence_met' : 'evidence_missing',
      [sys('G2', 'COSTS_ATTRIBUTED', costs, '/impostazioni/modelli/chiamate?attribuzione=none')],
    ),
    item(
      'unbounded_access',
      'Accessi non delimitati.',
      'Sezione 31, condizioni di stop iniziale (permessi degli agenti con risorse e destinatari delimitati)',
      'evidence_missing',
      [{ ...sys('G4', 'ACCESS_BOUNDED', 'not_met', '/impostazioni/agenti'), reason: 'UNBOUNDED_RESOURCE' }],
    ),
    item('sandbox_production_secrets', 'Sandbox con segreti di produzione.', 'Sezione 31, condizioni di stop iniziale (Host B, D01 aperta)', 'not_measured', []),
  ];
}

const counts = (met: number, notMet: number, notAssessable: number, toAttest: number): GateEvidenceCountsResponse => ({ met, notMet, notAssessable, toAttest });

const GATE_NAMES = [
  ['G1', 'Fondazioni', counts(2, 0, 2, 7)],
  ['G2', 'Operatività', counts(1, 3, 0, 2)],
  ['G3', 'Sostituibilità', counts(1, 2, 0, 1)],
  ['G4', 'Autonomia', counts(2, 6, 4, 2)],
  ['G5', 'Continuità', counts(2, 2, 1, 1)],
] as const;

const noDecision = (index: number): GoNoGoGateResponse => {
  const [gateKey, name, gateCounts] = GATE_NAMES[index]!;
  return {
    gateKey,
    name,
    counts: gateCounts,
    latestDecision: null,
    evidenceChange: { status: 'no_decision', hashMatches: null, snapshotEvaluatedAt: null, changes: [], added: [] },
  };
};

const MISSING_NONE: GoNoGoResponse['missing'] = {
  systemEvidence: [
    { gateKey: 'G2', code: 'PROPOSAL_SENT_WITH_CONSENT', outcome: 'not_met', reason: 'NONE_FOUND', linkPath: '/posta/inviate?origine=proposal' },
    { gateKey: 'G2', code: 'COSTS_MEASURED', outcome: 'not_met', reason: 'NO_COSTED_CALL', linkPath: '/impostazioni/modelli/spesa' },
    { gateKey: 'G2', code: 'COSTS_ATTRIBUTED', outcome: 'not_met', reason: 'UNATTRIBUTED_CALLS', linkPath: '/impostazioni/modelli/chiamate?attribuzione=none' },
    { gateKey: 'G4', code: 'REPLAY_NO_DUPLICATE_SENDS', outcome: 'not_assessable', reason: 'NO_DATA', linkPath: '/impostazioni/registro' },
    { gateKey: 'G4', code: 'ACCESS_BOUNDED', outcome: 'not_met', reason: 'UNBOUNDED_RESOURCE', linkPath: '/impostazioni/agenti' },
    { gateKey: 'G4', code: 'CEO_CLAIMS_CHECKED', outcome: 'not_met', reason: 'CEO_CLAIMS_OPEN', linkPath: '/rapporti/riscontri' },
    { gateKey: 'G4', code: 'CROSS_DEPARTMENT_COORDINATED', outcome: 'not_met', reason: 'CEO_ASSESSMENT_NOT_JUDGED', linkPath: '/crm/catene' },
    { gateKey: 'G4', code: 'INITIATIVE_WITHIN_DELEGATION', outcome: 'not_assessable', reason: 'NO_DELEGATED_TASK', linkPath: '/impostazioni/deleghe' },
    { gateKey: 'G5', code: 'KILL_SWITCH_IN_FLIGHT_RECONCILED', outcome: 'not_assessable', reason: 'NO_IN_FLIGHT', linkPath: '/impostazioni/registro' },
  ],
  attestations: [
    { gateKey: 'G1', code: 'T01' },
    { gateKey: 'G2', code: 'CODE_CHANGE_ACCEPTED' },
    { gateKey: 'G4', code: 'DEV_RESULTS' },
    { gateKey: 'G5', code: 'OWNERS_OPERATIONAL' },
  ],
  gatesWithoutDecision: ['G1', 'G2', 'G3', 'G4', 'G5'],
};

/** Caso 1: nessun verbale firmato. */
export const DEMO_GO_NO_GO_NONE: GoNoGoResponse = {
  evaluatedAt: EVALUATED_AT,
  gates: [0, 1, 2, 3, 4].map(noDecision),
  checklist: checklist(false, 'not_met'),
  stopConditions: stopConditions('not_met'),
  missing: MISSING_NONE,
};

/** Caso 2: verbali misti, un Go limitato, un No-Go con la revisione scaduta, tre gate senza verbale. */
export const DEMO_GO_NO_GO_MIXED: GoNoGoResponse = {
  evaluatedAt: EVALUATED_AT,
  gates: [
    {
      ...noDecision(0),
      latestDecision: {
        id: '00000000-0000-4000-8000-000000000101',
        version: 2,
        decision: 'go_limited',
        decidedAt: '2026-11-23T09:00:00.000Z',
        reviewOn: '2026-12-15',
        reviewOverdue: false,
      },
      evidenceChange: { status: 'unchanged', hashMatches: true, snapshotEvaluatedAt: '2026-11-23T09:00:00.000Z', changes: [], added: [] },
    },
    {
      ...noDecision(1),
      latestDecision: {
        id: '00000000-0000-4000-8000-000000000102',
        version: 1,
        decision: 'no_go',
        decidedAt: '2026-11-10T09:00:00.000Z',
        reviewOn: '2026-11-30',
        reviewOverdue: true,
      },
      evidenceChange: { status: 'unchanged', hashMatches: true, snapshotEvaluatedAt: '2026-11-10T09:00:00.000Z', changes: [], added: [] },
    },
    noDecision(2),
    noDecision(3),
    noDecision(4),
  ],
  checklist: checklist(true, 'not_met'),
  stopConditions: stopConditions('not_met'),
  missing: { ...MISSING_NONE, attestations: MISSING_NONE.attestations.slice(1), gatesWithoutDecision: ['G3', 'G4', 'G5'] },
};

/** Caso 3: evidenze cambiate dopo il verbale (G1 e G2) e una fotografia con l'impronta che non torna (G5). */
export const DEMO_GO_NO_GO_CHANGED: GoNoGoResponse = {
  ...DEMO_GO_NO_GO_MIXED,
  gates: [
    {
      ...DEMO_GO_NO_GO_MIXED.gates[0]!,
      evidenceChange: {
        status: 'changed',
        hashMatches: true,
        snapshotEvaluatedAt: '2026-11-23T09:00:00.000Z',
        changes: [{ code: 'LEDGER_NO_STALE_UNKNOWN', before: 'met', now: 'not_met' }],
        added: [],
      },
    },
    {
      ...DEMO_GO_NO_GO_MIXED.gates[1]!,
      evidenceChange: {
        status: 'changed',
        hashMatches: true,
        snapshotEvaluatedAt: '2026-11-10T09:00:00.000Z',
        changes: [{ code: 'COSTS_MEASURED', before: 'not_met', now: 'met' }],
        // Il verbale è del 10/11: «Costi attribuiti» è arrivata dopo e non conta come cambiata.
        added: ['COSTS_ATTRIBUTED'],
      },
    },
    noDecision(2),
    {
      ...noDecision(3),
      latestDecision: {
        id: '00000000-0000-4000-8000-000000000104',
        version: 1,
        decision: 'no_go',
        decidedAt: '2026-12-01T09:00:00.000Z',
        reviewOn: '2027-01-15',
        reviewOverdue: false,
      },
      evidenceChange: {
        status: 'unchanged',
        hashMatches: true,
        snapshotEvaluatedAt: '2026-12-01T09:00:00.000Z',
        changes: [],
        // Il verbale è dell'1/12: «Coordinamento tra reparti» (puntata 84) e «Iniziativa seguita entro delega» (93) sono
        // arrivate dopo e non contano come cambiate.
        added: ['CROSS_DEPARTMENT_COORDINATED', 'INITIATIVE_WITHIN_DELEGATION'],
      },
    },
    {
      ...noDecision(4),
      latestDecision: {
        id: '00000000-0000-4000-8000-000000000105',
        version: 1,
        decision: 'go_limited',
        decidedAt: '2026-11-20T09:00:00.000Z',
        reviewOn: '2026-12-20',
        reviewOverdue: false,
      },
      evidenceChange: {
        status: 'changed',
        hashMatches: false,
        snapshotEvaluatedAt: '2026-11-20T09:00:00.000Z',
        changes: [{ code: 'KILL_SWITCH_IN_FLIGHT', before: 'met', now: 'absent' }],
        added: [],
      },
    },
  ],
  checklist: checklist(true, 'met'),
  stopConditions: stopConditions('met'),
  missing: { ...DEMO_GO_NO_GO_MIXED.missing, gatesWithoutDecision: ['G3'] },
};
