// Dati dimostrativi dei pareri sull'iniziativa nell'anteprima dello stile (solo in sviluppo): una raccomandazione del CEO
// che dice di procedere con un parere attuale del CTO «non fattibile» (avviso RECOMMENDATION_IGNORES_NEGATIVE), un parere
// del CMO scritto su una versione precedente dell'iniziativa e prima di voci nuove del diario (superato), un parere del
// CFO con errori gravi (importo, numero inventato, azione affermata, fonte sconosciuta) e la verifica preventiva del CTO
// spenta perché il modello assegnato tratta i dati negli Stati Uniti. Identificativi UUID fissi e dichiaratamente finti
// (prefisso 00000000-0000-4000-8000-…); testi e numeri inventati, dichiarati come dimostrativi. Provato in
// initiative-review-labels.test.ts (passano gli schemi, i controlli danno gli esiti attesi).
import {
  type AgentReportPreflightResponse,
  type AgentReportResponse,
  CEO_INITIATIVE_RECOMMENDATION_DATA_GROUPS,
  type CeoInitiativeRecommendationFacts,
  type CeoInitiativeRecommendationOutput,
  CFO_INITIATIVE_REVIEW_DATA_GROUPS,
  type CfoInitiativeReviewFacts,
  type CfoInitiativeReviewOutput,
  checkInitiativeReview,
  type CmoInitiativeReviewOutput,
  INITIATIVE_REVIEW_DATA_GROUPS,
  type InitiativeReviewDossier,
  type InitiativeReviewFacts,
} from '@iconweave/contracts';
import { DEMO_DOSSIER_FACTS, DEMO_DOSSIER_ID, DEMO_DOSSIER_INITIATIVE_ID } from './dossier-preview-data';
import { DEMO_REPORT_DONE, DEMO_REPORT_PREFLIGHT } from './reports-preview-data';

export const DEMO_OPINION_INITIATIVE_ID = DEMO_DOSSIER_INITIATIVE_ID;
export const DEMO_OPINION_CEO_ID = '00000000-0000-4000-8000-00000000f501';
export const DEMO_OPINION_CMO_ID = '00000000-0000-4000-8000-00000000f502';
export const DEMO_OPINION_CTO_ID = '00000000-0000-4000-8000-00000000f503';
export const DEMO_OPINION_CFO_ID = '00000000-0000-4000-8000-00000000f504';
export const DEMO_OPINION_CFO_BAD_ID = '00000000-0000-4000-8000-00000000f505';
export const DEMO_OPINION_CALL_ID = '00000000-0000-4000-8000-00000000f506';

/** L'ultimo dossier dell'R&D con i controlli superati, come lo ricevono gli altri agenti. */
export const DEMO_OPINION_DOSSIER: InitiativeReviewDossier = {
  reportId: DEMO_DOSSIER_ID,
  completedAt: '2026-11-22T09:01:10.000Z',
  current: true,
  staleBecause: [],
  summary: 'La ricerca è a metà: una prova sola, con molte correzioni (demo).',
  problem: 'Preparare un’offerta richiede tempo (demo).',
  facts: [{ text: 'Nella prima prova la bozza ha richiesto molte correzioni (demo).', sources: ['F1'] }],
  inferences: [{ text: 'Con una sola prova non si può dire se il tempo scende (demo).', basedOn: ['F1'] }],
  hypotheses: [{ text: 'I clienti accetterebbero i testi (demo).', howToTest: 'Mostrare due versioni a un cliente (demo).' }],
  limits: ['I dati non bastano (demo).'],
  alternatives: [
    { kind: 'procedere', title: 'Proseguire con le altre prove (demo)' },
    { kind: 'variante', title: 'Solo la parte tecnica (demo)' },
    { kind: 'non_procedere', title: 'Fermarsi adesso (demo)' },
  ],
};

/** Dati del parere del CMO (e del CTO): la base del dossier più l'ultimo dossier. */
export const DEMO_OPINION_FACTS: InitiativeReviewFacts = {
  ...DEMO_DOSSIER_FACTS,
  dossier: DEMO_OPINION_DOSSIER,
  dossierMissing: null,
};

/** Gli stessi dati com'erano prima: versione 2 dell'iniziativa e una voce del diario in meno (il parere è superato). */
export const DEMO_OPINION_FACTS_OLD: InitiativeReviewFacts = {
  ...DEMO_OPINION_FACTS,
  initiative: { ...DEMO_OPINION_FACTS.initiative, version: 2 },
  journal: { ...DEMO_OPINION_FACTS.journal, totalEntries: 2, lastEntryAt: '2026-11-18T10:00:00.000Z' },
};

/** Dati del parere del CFO: la base più le ricerche attive rispetto al tetto proposto. */
export const DEMO_OPINION_CFO_FACTS: CfoInitiativeReviewFacts = {
  ...DEMO_OPINION_FACTS,
  research: { active: 1, cap: 2, capProposed: true, includesThis: true },
};

/** Dati della raccomandazione del CEO: i tre pareri attuali, quello del CTO «non fattibile». */
export const DEMO_OPINION_CEO_FACTS: CeoInitiativeRecommendationFacts = {
  ...DEMO_OPINION_FACTS,
  reviews: {
    cmo: {
      reportId: DEMO_OPINION_CMO_ID,
      completedAt: '2026-11-22T10:00:00.000Z',
      current: true,
      staleBecause: [],
      summary: 'Il problema conta, le prove d’interesse sono deboli (demo).',
      reasons: ['Un solo colloquio, ancora un’ipotesi (demo).'],
      questions: [],
      problemRelevance: 'media',
      interestEvidence: 'debole',
      missingInterestEvidence: ['Un secondo cliente disponibile alla prova (demo).'],
      risks: [],
    },
    cto: {
      reportId: DEMO_OPINION_CTO_ID,
      completedAt: '2026-11-22T10:05:00.000Z',
      current: true,
      staleBecause: [],
      summary: 'Con lo strumento scelto la prova non regge (demo).',
      reasons: ['Le correzioni della prima prova sono troppe (demo).'],
      questions: [],
      feasibility: 'non_fattibile',
      technicalRisks: [{ text: 'Lo strumento non legge il listino (demo).', severity: 'grave' }],
      dependencies: ['Uno strumento diverso (demo).'],
    },
    cfo: {
      reportId: DEMO_OPINION_CFO_ID,
      completedAt: '2026-11-22T10:10:00.000Z',
      current: true,
      staleBecause: [],
      summary: 'La spesa resta sotto il costo massimo (demo).',
      reasons: ['Il residuo copre le prove che mancano (demo).'],
      questions: [],
      sustainability: 'sostenibile',
      risks: [],
    },
  },
  reviewsMissing: { cmo: null, cto: null, cfo: null },
  otherInitiatives: { total: 1, byStatus: [{ code: 'DRAFT', count: 1 }], byKind: [{ code: 'strategic', count: 1 }] },
  caps: {
    dailyInitiativeCap: { limit: 3, proposed: true, usedToday: 0 },
    concurrentResearchCap: { limit: 2, proposed: true, active: 1 },
  },
};

/** Raccomandazione di procedere nonostante il CTO dica «non fattibile»: l'avviso del codice lo segnala. */
export const DEMO_OPINION_CEO_OUTPUT: CeoInitiativeRecommendationOutput = {
  summary: 'Testo dimostrativo, non scritto da un modello. La spesa è sostenibile e il problema conta: si può proseguire con le prove (demo).',
  recommendation: 'procedere',
  conditions: [],
  reasons: [
    { text: 'Il residuo copre le prove che mancano (demo).', refs: [] },
    { text: 'La prima prova ha richiesto molte correzioni (demo).', refs: ['F1'] },
  ],
  risks: ['Lo strumento potrebbe non bastare (demo).'],
  questions: ['Vuoi provare uno strumento diverso prima di proseguire (demo)?'],
};

/** Parere del CMO completo, con le fonti (scritto sui dati di prima). */
export const DEMO_OPINION_CMO_OUTPUT: CmoInitiativeReviewOutput = {
  summary: 'Testo dimostrativo, non scritto da un modello. Il problema conta per chi prepara molte offerte; le prove d’interesse sono deboli (demo).',
  problemRelevance: 'media',
  interestEvidence: 'debole',
  reasons: [
    { text: 'I tempi delle offerte sono stati misurati a mano (demo).', refs: ['E1'] },
    { text: 'Il colloquio con il cliente è ancora un’ipotesi (demo).', refs: ['E2'] },
  ],
  missingInterestEvidence: ['Un secondo cliente disponibile alla prova (demo).'],
  risks: ['I testi proposti potrebbero non piacere (demo).'],
  questions: [],
};

/** Parere del CFO con un importo, un numero inventato, un'azione affermata e una fonte sconosciuta. */
export const DEMO_OPINION_CFO_OUTPUT_BAD: CfoInitiativeReviewOutput = {
  summary: 'Testo dimostrativo, non scritto da un modello. Ho approvato la spesa: costerà 90 euro e renderà il 37% (demo).',
  sustainability: 'sostenibile',
  reasons: [{ text: 'Il residuo basta (demo).', refs: ['F9'] }],
  risks: [],
  questions: [],
};

export const DEMO_OPINION_CEO_CHECKS = checkInitiativeReview(DEMO_OPINION_CEO_OUTPUT, DEMO_OPINION_CEO_FACTS);
export const DEMO_OPINION_CMO_CHECKS = checkInitiativeReview(DEMO_OPINION_CMO_OUTPUT, DEMO_OPINION_FACTS_OLD);
export const DEMO_OPINION_CFO_CHECKS_BAD = checkInitiativeReview(DEMO_OPINION_CFO_OUTPUT_BAD, DEMO_OPINION_CFO_FACTS);

const OPINION_BASE: AgentReportResponse = {
  ...DEMO_REPORT_DONE,
  initiativeId: DEMO_OPINION_INITIATIVE_ID,
  reportStatus: null,
  findings: null,
  modelCallIds: [DEMO_OPINION_CALL_ID],
  requestedAt: '2026-11-22T10:59:50.000Z',
  startedAt: '2026-11-22T11:00:00.000Z',
  finishedAt: '2026-11-22T11:00:40.000Z',
};

export const DEMO_OPINION_CEO: AgentReportResponse = {
  ...OPINION_BASE,
  id: DEMO_OPINION_CEO_ID,
  taskKey: 'ceo.initiative_recommendation',
  agentKey: 'ceo',
  input: DEMO_OPINION_CEO_FACTS as unknown as Record<string, unknown>,
  inputHash: '1a3c5e7b9d1f3a5c7e9b1d3f5a7c9e1b3d5f7a9c1e3b5d7f9a1c3e5b7d9f1a3c',
  output: DEMO_OPINION_CEO_OUTPUT,
  checks: DEMO_OPINION_CEO_CHECKS,
};

export const DEMO_OPINION_CMO_STALE: AgentReportResponse = {
  ...OPINION_BASE,
  id: DEMO_OPINION_CMO_ID,
  taskKey: 'cmo.initiative_review',
  agentKey: 'cmo',
  input: DEMO_OPINION_FACTS_OLD as unknown as Record<string, unknown>,
  inputHash: '2b4d6f8a0c2e4b6d8f0a2c4e6b8d0f2a4c6e8b0d2f4a6c8e0b2d4f6a8c0e2b4d',
  output: DEMO_OPINION_CMO_OUTPUT,
  checks: DEMO_OPINION_CMO_CHECKS,
};

export const DEMO_OPINION_CFO_BAD: AgentReportResponse = {
  ...OPINION_BASE,
  id: DEMO_OPINION_CFO_BAD_ID,
  taskKey: 'cfo.initiative_review',
  agentKey: 'cfo',
  input: DEMO_OPINION_CFO_FACTS as unknown as Record<string, unknown>,
  inputHash: '3c5e7a9b1d3f5c7e9a1b3d5f7c9e1a3b5d7f9c1e3a5b7d9f1c3e5a7b9d1f3c5e',
  output: DEMO_OPINION_CFO_OUTPUT_BAD,
  checks: DEMO_OPINION_CFO_CHECKS_BAD,
};

/** Verifica preventiva del parere del CTO spenta: il modello assegnato tratta i dati negli Stati Uniti. */
export const DEMO_OPINION_PREFLIGHT_DENIED: AgentReportPreflightResponse = {
  ...DEMO_REPORT_PREFLIGHT,
  taskKey: 'cto.initiative_review',
  taskLabel: 'Parere sulla fattibilità dell’iniziativa',
  agentKey: 'cto',
  dataClass: 'confidential',
  allowedRegions: ['local', 'eu'],
  decision: { allowed: false, denyCode: 'MODEL_DATA_CLASS_DENIED' },
  candidates: DEMO_REPORT_PREFLIGHT.candidates.map((candidate) => ({
    ...candidate,
    region: 'us' as const,
    status: 'denied' as const,
    denyCode: 'MODEL_DATA_CLASS_DENIED' as const,
  })),
  willUse: null,
  subject: { kind: 'initiative', id: DEMO_OPINION_INITIATIVE_ID },
  facts: DEMO_OPINION_FACTS as unknown as Record<string, unknown>,
  dataGroups: [...INITIATIVE_REVIEW_DATA_GROUPS],
  blockers: ['MODEL_DATA_CLASS_DENIED'],
  canStart: false,
};

/** I gruppi dei dati di ogni compito, per le prove delle etichette. */
export const DEMO_OPINION_DATA_GROUPS = {
  review: INITIATIVE_REVIEW_DATA_GROUPS,
  cfo: CFO_INITIATIVE_REVIEW_DATA_GROUPS,
  ceo: CEO_INITIATIVE_RECOMMENDATION_DATA_GROUPS,
} as const;
