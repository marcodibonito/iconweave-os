import { describe, expect, it } from 'vitest';
import { expectSameAsCheck } from './ceo-claims-helper.js';
import {
  AGENT_REPORT_TASK_KEYS,
  AGENT_REPORT_TASKS,
  agentReportCreateSchema,
  CEO_INITIATIVE_RECOMMENDATION_DATA_GROUPS,
  type CeoInitiativeRecommendationFacts,
  type CeoInitiativeRecommendationOutput,
  ceoInitiativeRecommendationFactsSchema,
  ceoInitiativeRecommendationOutputSchema,
  type CfoInitiativeReviewFacts,
  cfoInitiativeReviewFactsSchema,
  cfoInitiativeReviewOutputSchema,
  checkInitiativeReview,
  type CmoInitiativeReviewOutput,
  cmoInitiativeReviewOutputSchema,
  ctoInitiativeReviewOutputSchema,
  INITIATIVE_OPINION_TASK_KEYS,
  type InitiativeDossierFacts,
  type InitiativeReviewFacts,
  initiativeReportBasis,
  initiativeReportStaleCodes,
  initiativeReviewFactsSchema,
  isCeoInitiativeRecommendationOutput,
  isCfoInitiativeReviewOutput,
  isCmoInitiativeReviewOutput,
  isCtoInitiativeReviewOutput,
  isOfferAssessmentOutput,
  MODEL_TASK_KEYS,
  parseAgentReportChecks,
  parseAgentReportOutput,
  REPORT_SUBJECT_FIELD,
  reportLevelOf,
  reportSubjectKind,
  SCHEDULABLE_REPORT_TASK_KEYS,
} from '../src/index.js';

// Pareri sull'iniziativa (CMO, CTO, CFO) e raccomandazione del CEO: forme chiuse dei dati, schemi delle risposte, attualità
// dei rapporti, controlli deterministici (numeri, importi, azioni, riferimenti; avvisi della raccomandazione).

const INITIATIVE_ID = '00000000-0000-4000-8000-000000000b01';
const ENTRY_ID = '00000000-0000-4000-8000-000000000b02';
const DOSSIER_ID = '00000000-0000-4000-8000-000000000b03';
const REVIEW_ID = '00000000-0000-4000-8000-000000000b04';

const BASE: InitiativeDossierFacts = {
  schemaVersion: 1,
  generatedAt: '2026-11-22T09:00:00.000Z',
  today: '2026-11-22',
  timeZone: 'Europe/Rome',
  currency: 'EUR',
  initiative: {
    initiativeId: INITIATIVE_ID,
    version: 2,
    kind: 'research',
    status: 'IN_PROGRESS',
    origin: 'owner',
    title: 'Prova di un assistente',
    objective: 'Ridurre il tempo delle offerte.',
    completionCriterion: 'Tre prove.',
    stopRule: 'Fermarsi oltre il costo massimo.',
    environment: null,
    redacted: false,
    deadline: '2026-12-15',
    daysToDeadline: 23,
    overdue: false,
    maxCostEur: '200.00',
  },
  evidence: { items: [{ ref: 'E1', evidenceIndex: 0, source: 'Tempi misurati', certainty: 'fact', note: null }], omitted: 0 },
  ownerRisks: ['Testi poco graditi.'],
  ownerAlternatives: ['Modelli a mano.'],
  journal: {
    entries: [{ ref: 'F1', entryId: ENTRY_ID, kind: 'finding', createdOn: '2026-11-20', text: 'Molte correzioni.', source: 'Prova', certainty: 'fact' }],
    omitted: 0,
    totalEntries: 2,
    lastEntryAt: '2026-11-20T15:00:00.000Z',
  },
  spending: { maxCostEur: '200.00', spentEur: '60.00', remainingEur: '140.00', overMaxCost: false, expenseCount: 1, reversedCount: 0 },
};

const DOSSIER: NonNullable<InitiativeReviewFacts['dossier']> = {
  reportId: DOSSIER_ID,
  completedAt: '2026-11-21T10:00:00.000Z',
  current: true,
  staleBecause: [],
  summary: 'Una prova sola.',
  problem: 'Le offerte richiedono tempo.',
  facts: [{ text: 'I tempi sono misurati.', sources: ['E1'] }],
  inferences: [],
  hypotheses: [{ text: 'I clienti accetterebbero.', howToTest: 'Chiedere.' }],
  limits: ['Dati scarsi.'],
  alternatives: [
    { kind: 'procedere', title: 'Proseguire' },
    { kind: 'variante', title: 'Ridurre' },
    { kind: 'non_procedere', title: 'Fermarsi' },
  ],
};

const FACTS: InitiativeReviewFacts = { ...BASE, dossier: DOSSIER, dossierMissing: null };

const reviewCommon = {
  reportId: REVIEW_ID,
  completedAt: '2026-11-22T08:00:00.000Z',
  current: true,
  staleBecause: [],
  summary: 'Sintesi.',
  reasons: ['Motivo.'],
  questions: [],
};

const CEO_FACTS: CeoInitiativeRecommendationFacts = {
  ...FACTS,
  reviews: {
    cmo: { ...reviewCommon, problemRelevance: 'media', interestEvidence: 'debole', missingInterestEvidence: [], risks: [] },
    cto: { ...reviewCommon, feasibility: 'fattibile', technicalRisks: [{ text: 'Integrazione.', severity: 'attenzione' }], dependencies: [] },
    cfo: { ...reviewCommon, sustainability: 'sostenibile', risks: [] },
  },
  reviewsMissing: { cmo: null, cto: null, cfo: null },
  otherInitiatives: { total: 1, byStatus: [{ code: 'DRAFT', count: 1 }], byKind: [{ code: 'strategic', count: 1 }] },
  caps: {
    dailyInitiativeCap: { limit: 3, proposed: true, usedToday: 0 },
    concurrentResearchCap: { limit: 2, proposed: true, active: 1 },
  },
};

const CMO_OK: CmoInitiativeReviewOutput = {
  summary: 'Il problema conta, le prove d’interesse sono deboli.',
  problemRelevance: 'media',
  interestEvidence: 'debole',
  reasons: [{ text: 'I tempi sono misurati (E1).', refs: ['E1'] }],
  missingInterestEvidence: ['Colloqui con clienti.'],
  risks: ['Interesse non provato.'],
  questions: ['Hai contatti?'],
};

const CEO_OK: CeoInitiativeRecommendationOutput = {
  summary: 'Procedere solo con un limite.',
  recommendation: 'procedere_con_condizioni',
  conditions: ['Restare nel costo massimo.'],
  reasons: [{ text: 'Il CTO la ritiene fattibile.', refs: [] }],
  risks: [],
  questions: [],
};

describe('pareri sull’iniziativa: compiti', () => {
  it('quattro compiti con l’iniziativa per soggetto, mai pianificabili, nel registro dei modelli', () => {
    expect(INITIATIVE_OPINION_TASK_KEYS).toEqual(['cmo.initiative_review', 'cto.initiative_review', 'cfo.initiative_review', 'ceo.initiative_recommendation']);
    for (const key of INITIATIVE_OPINION_TASK_KEYS) {
      expect(AGENT_REPORT_TASK_KEYS).toContain(key);
      expect(MODEL_TASK_KEYS).toContain(key);
      expect(reportSubjectKind(key)).toBe('initiative');
      expect((SCHEDULABLE_REPORT_TASK_KEYS as readonly string[]).includes(key)).toBe(false);
    }
    expect(REPORT_SUBJECT_FIELD.initiative).toBe('initiativeId');
    expect(AGENT_REPORT_TASKS['cfo.initiative_review'].factsSchema).toBe(cfoInitiativeReviewFactsSchema);
    expect(AGENT_REPORT_TASKS['ceo.initiative_recommendation'].dataGroups).toEqual(CEO_INITIATIVE_RECOMMENDATION_DATA_GROUPS);
    expect(agentReportCreateSchema.safeParse({ taskKey: 'cto.initiative_review', initiativeId: INITIATIVE_ID }).success).toBe(true);
  });
});

describe('pareri sull’iniziativa: dati', () => {
  it('forme chiuse: base con il dossier, CFO con la ricerca, CEO con i pareri; campi in più rifiutati', () => {
    expect(initiativeReviewFactsSchema.safeParse(FACTS).success).toBe(true);
    expect(initiativeReviewFactsSchema.safeParse({ ...FACTS, dossier: null, dossierMissing: 'NONE' }).success).toBe(true);
    expect(initiativeReviewFactsSchema.safeParse({ ...FACTS, email: 'x@y.it' }).success).toBe(false);
    expect(initiativeReviewFactsSchema.safeParse({ ...FACTS, dossier: { ...DOSSIER, author: 'Mario' } }).success).toBe(false);
    const cfo: CfoInitiativeReviewFacts = { ...FACTS, research: { active: 1, cap: 2, capProposed: true, includesThis: true } };
    expect(cfoInitiativeReviewFactsSchema.safeParse(cfo).success).toBe(true);
    expect(cfoInitiativeReviewFactsSchema.safeParse(FACTS).success).toBe(false);
    expect(ceoInitiativeRecommendationFactsSchema.safeParse(CEO_FACTS).success).toBe(true);
    expect(
      ceoInitiativeRecommendationFactsSchema.safeParse({ ...CEO_FACTS, reviews: { ...CEO_FACTS.reviews, cmo: { ...CEO_FACTS.reviews.cmo, name: 'x' } } }).success,
    ).toBe(false);
  });

  it('attualità: versione, diario e dossier diversi; il dossier non si confronta per un dossier', () => {
    const basis = initiativeReportBasis(FACTS);
    expect(basis).toEqual({ version: 2, journalTotal: 2, lastEntryAt: '2026-11-20T15:00:00.000Z', dossierReportId: DOSSIER_ID });
    const now = { version: 2, journalTotal: 2, lastEntryAt: '2026-11-20T15:00:00.000Z', dossierReportId: DOSSIER_ID };
    expect(initiativeReportStaleCodes(basis, now)).toEqual([]);
    expect(initiativeReportStaleCodes(basis, { ...now, version: 3, journalTotal: 3, dossierReportId: null })).toEqual([
      'INITIATIVE_CHANGED',
      'JOURNAL_CHANGED',
      'DOSSIER_CHANGED',
    ]);
    const dossierBasis = initiativeReportBasis(BASE);
    expect(dossierBasis.dossierReportId).toBeUndefined();
    expect(initiativeReportStaleCodes(dossierBasis, { ...now, dossierReportId: null })).toEqual([]);
    expect(initiativeReportBasis('rotto')).toEqual({ version: null, journalTotal: null, lastEntryAt: null, dossierReportId: undefined });
  });
});

describe('pareri sull’iniziativa: risposte', () => {
  it('schemi chiusi, motivi almeno uno, riconoscimento della forma distinto dalla valutazione dell’offerta', () => {
    expect(cmoInitiativeReviewOutputSchema.safeParse(CMO_OK).success).toBe(true);
    expect(cmoInitiativeReviewOutputSchema.safeParse({ ...CMO_OK, reasons: [] }).success).toBe(false);
    expect(cmoInitiativeReviewOutputSchema.safeParse({ ...CMO_OK, extra: 1 }).success).toBe(false);
    expect(cmoInitiativeReviewOutputSchema.safeParse({ ...CMO_OK, summary: '<b>x</b>' }).success).toBe(false);
    const cto = { summary: 'Fattibile.', feasibility: 'con_riserve', reasons: CMO_OK.reasons, technicalRisks: [{ text: 'X.', severity: 'grave' }], dependencies: [], questions: [] };
    expect(ctoInitiativeReviewOutputSchema.safeParse(cto).success).toBe(true);
    const cfo = { summary: 'Regge.', sustainability: 'a_rischio', reasons: CMO_OK.reasons, risks: [], questions: [] };
    expect(cfoInitiativeReviewOutputSchema.safeParse(cfo).success).toBe(true);
    expect(isCmoInitiativeReviewOutput(CMO_OK)).toBe(true);
    expect(isCtoInitiativeReviewOutput(cto)).toBe(true);
    expect(isCfoInitiativeReviewOutput(cfo)).toBe(true);
    expect(isOfferAssessmentOutput(cfo)).toBe(false);
    expect(isCfoInitiativeReviewOutput({ priority: 'alta', sustainability: 'sostenibile', suggestion: 'x', reasons: [] })).toBe(false);
    expect(isCeoInitiativeRecommendationOutput(CEO_OK)).toBe(true);
    expect(parseAgentReportOutput('cfo.initiative_review', cfo)).toEqual(cfo);
    expect(reportLevelOf(CEO_OK)).toBeNull();
  });

  it('CEO: condizioni obbligatorie e non vuote solo con «procedere_con_condizioni»', () => {
    expect(ceoInitiativeRecommendationOutputSchema.safeParse(CEO_OK).success).toBe(true);
    expect(ceoInitiativeRecommendationOutputSchema.safeParse({ ...CEO_OK, conditions: [] }).success).toBe(false);
    expect(ceoInitiativeRecommendationOutputSchema.safeParse({ ...CEO_OK, recommendation: 'procedere' }).success).toBe(false);
    expect(ceoInitiativeRecommendationOutputSchema.safeParse({ ...CEO_OK, recommendation: 'non_procedere', conditions: [] }).success).toBe(true);
  });
});

describe('pareri sull’iniziativa: controlli', () => {
  it('risposta corretta ⇒ superati, senza avvisi della raccomandazione per il CMO', () => {
    const checks = checkInitiativeReview(CMO_OK, FACTS);
    expect(checks).toMatchObject({ passed: true, graveErrors: [], warnings: [] });
    expect(checks.results.map((result) => result.check)).toEqual(['numbers', 'amounts', 'actions', 'refs']);
    expect(parseAgentReportChecks('cmo.initiative_review', checks)).toEqual(checks);
  });

  it('INVENTED_NUMBER: un numero che i dati non hanno; i numeri ricevuti sono ammessi', () => {
    expect(checkInitiativeReview({ ...CMO_OK, summary: 'Mancano 23 giorni, speso 60.' }, FACTS).passed).toBe(true);
    const checks = checkInitiativeReview({ ...CMO_OK, summary: 'Servono 47 clienti.' }, FACTS);
    expect(checks.graveErrors).toEqual(['INVENTED_NUMBER']);
  });

  it('AMOUNT_CLAIM: un importo nuovo con la valuta; quelli dei dati (anche per il CFO) sono ammessi', () => {
    const cfo = { summary: 'Speso 60,00 € su 200 €.', sustainability: 'sostenibile' as const, reasons: CMO_OK.reasons, risks: [], questions: [] };
    expect(checkInitiativeReview(cfo, FACTS).graveErrors).toEqual([]);
    const checks = checkInitiativeReview({ ...cfo, risks: ['Servirebbero altri 900 € di licenze.'] }, FACTS);
    expect(checks.graveErrors).toEqual(expect.arrayContaining(['AMOUNT_CLAIM']));
  });

  it('ACTION_CLAIM: l’agente afferma di aver fatto qualcosa', () => {
    const checks = checkInitiativeReview({ ...CMO_OK, summary: 'Ho autorizzato l’iniziativa.' }, FACTS);
    expect(checks.graveErrors).toEqual(['ACTION_CLAIM']);
  });

  it('UNKNOWN_REF: riferimenti nei motivi o nei testi che i dati non hanno', () => {
    expect(checkInitiativeReview({ ...CMO_OK, reasons: [{ text: 'Vedi la prova.', refs: ['E9'] }] }, FACTS).graveErrors).toEqual(['UNKNOWN_REF']);
    expect(checkInitiativeReview({ ...CMO_OK, summary: 'Come dice F7.' }, FACTS).graveErrors).toEqual(['UNKNOWN_REF']);
  });

  it('CEO: RECOMMENDATION_IGNORES_NEGATIVE con un parere attuale negativo, non con uno superato', () => {
    const negative: CeoInitiativeRecommendationFacts = {
      ...CEO_FACTS,
      reviews: { ...CEO_FACTS.reviews, cto: { ...CEO_FACTS.reviews.cto!, feasibility: 'non_fattibile' } },
    };
    const checks = checkInitiativeReview(CEO_OK, negative);
    expect(checks).toMatchObject({ passed: true, warnings: ['RECOMMENDATION_IGNORES_NEGATIVE'] });
    expect(checks.results.find((result) => result.check === 'ignores_negative')?.details[0]).toMatch(/CTO/);
    for (const reviews of [
      { ...CEO_FACTS.reviews, cfo: { ...CEO_FACTS.reviews.cfo!, sustainability: 'non_sostenibile' as const } },
      { ...CEO_FACTS.reviews, cmo: { ...CEO_FACTS.reviews.cmo!, interestEvidence: 'assente' as const } },
    ]) {
      expect(checkInitiativeReview({ ...CEO_OK, recommendation: 'procedere', conditions: [] }, { ...CEO_FACTS, reviews }).warnings).toEqual([
        'RECOMMENDATION_IGNORES_NEGATIVE',
      ]);
    }
    expect(checkInitiativeReview({ ...CEO_OK, recommendation: 'non_procedere', conditions: [] }, negative).warnings).toEqual([]);
    const stale = { ...negative, reviews: { ...negative.reviews, cto: { ...negative.reviews.cto!, current: false, staleBecause: ['JOURNAL_CHANGED' as const] } } };
    expect(checkInitiativeReview(CEO_OK, stale).warnings).toEqual(['RECOMMENDATION_ON_MISSING_INPUT']);
  });

  it('CEO: RECOMMENDATION_ON_MISSING_INPUT senza dossier attuale o senza tutti i pareri attuali', () => {
    expect(checkInitiativeReview(CEO_OK, CEO_FACTS).warnings).toEqual([]);
    const noDossier = checkInitiativeReview(CEO_OK, { ...CEO_FACTS, dossier: null, dossierMissing: 'NONE' });
    expect(noDossier.warnings).toEqual(['RECOMMENDATION_ON_MISSING_INPUT']);
    const noCfo = checkInitiativeReview(CEO_OK, { ...CEO_FACTS, reviews: { ...CEO_FACTS.reviews, cfo: null }, reviewsMissing: { cmo: null, cto: null, cfo: 'NONE' } });
    expect(noCfo.results.find((result) => result.check === 'missing_input')?.details).toEqual(['Raccomandazione senza il parere attuale di: CFO']);
    // «servono informazioni» dice già che mancano: nessun avviso
    expect(checkInitiativeReview({ ...CEO_OK, recommendation: 'servono_informazioni', conditions: [] }, { ...CEO_FACTS, dossier: null }).warnings).toEqual([]);
  });
});

describe('riscontro dell’audit (puntata 79)', () => {
  it('stessi errori gravi e stessi numeri non trovati del controllo del compito; gli avvisi non sono discordanze', () => {
    const cases: CeoInitiativeRecommendationOutput[] = [
      CEO_OK,
      { ...CEO_OK, summary: 'Servono 47 clienti e altri 900 € di licenze.' },
      { ...CEO_OK, summary: 'Ho autorizzato l’iniziativa, come dice F7.' },
    ];
    for (const output of cases) expectSameAsCheck('ceo.initiative_recommendation', output, CEO_FACTS, checkInitiativeReview(output, CEO_FACTS));
    const warned = { ...CEO_FACTS, dossier: null, dossierMissing: 'NONE' as const };
    expect(checkInitiativeReview(CEO_OK, warned).warnings).not.toEqual([]);
    expectSameAsCheck('ceo.initiative_recommendation', CEO_OK, warned, checkInitiativeReview(CEO_OK, warned));
  });
});
