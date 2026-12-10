import { describe, expect, it } from 'vitest';
import { expectSameAsCheck } from './ceo-claims-helper.js';
import {
  AGENT_REPORT_TASK_KEYS,
  AGENT_REPORT_TASKS,
  agentReportCreateSchema,
  agentReportListQuerySchema,
  checkOfferAssessment,
  isOfferAssessmentOutput,
  isOfferReviewOutput,
  isSchedulableReportTaskKey,
  MODEL_TASK_KEYS,
  OFFER_ASSESSMENT_DATA_GROUPS,
  OFFER_ASSESSMENT_LIMITS,
  offerAssessmentActionClaims,
  type OfferAssessmentFacts,
  offerAssessmentFactsSchema,
  offerAssessmentOutputSchema,
  type OfferAssessmentReportOutput,
  offerReviewBasis,
  offerReviewStaleCodes,
  parseAgentReportChecks,
  parseAgentReportOutput,
  parseOfferAssessmentChecks,
  reportLevelOf,
  reportObservations,
  reportSubjectKind,
} from '../src/index.js';

// Valutazione del CEO sull'offerta (migrazione 0036): dati chiusi (numeri del codice, esiti degli altri agenti come dati,
// altre trattative solo contate), risposta chiusa e controlli deterministici su numeri inventati, azioni affermate e
// suggerimento «pronta» con rischi o dati non attuali.

const FACTS: OfferAssessmentFacts = {
  schemaVersion: 1,
  generatedAt: '2026-11-20T09:00:00.000Z',
  today: '2026-11-20',
  opportunity: { title: 'Gestionale consegne', stage: 'proposal', currency: 'EUR', expectedCloseDate: '2026-12-31', estimatedValue: '9000.00' },
  offer: {
    version: 2,
    status: 'draft',
    total: '7660.00',
    vatAmount: '1685.20',
    grossAmount: '9345.20',
    currency: 'EUR',
    validUntil: '2026-12-15',
    items: [
      { code: 'WEB-ECOM', description: 'Negozio online', kind: 'work', quantity: '1.00', unit: 'forfait', unitAmount: '7500.00', lineAmount: '7500.00', discountPercent: '0.00', lineNetAmount: '7500.00', vatRate: '22', vatNature: null },
      { code: 'HOST', description: 'Hosting annuale', kind: 'product', quantity: '1.00', unit: 'anno', unitAmount: '160.00', lineAmount: '160.00', discountPercent: '0.00', lineNetAmount: '160.00', vatRate: '22', vatNature: null },
    ],
  },
  previousVersions: 1,
  margin: {
    basis: 'work_items',
    workTotal: '7500.00',
    productTotal: '160.00',
    daysMin: '12.0',
    daysMax: '18.5',
    costMin: '4200.00',
    costMax: '6475.00',
    marginMin: '1025.00',
    marginMax: '3300.00',
    marginMinPercent: '13.7',
    marginMaxPercent: '44.0',
    thresholdPercent: '25.00',
    belowThreshold: false,
    dailyCost: '350.00',
    costVersion: 3,
  },
  estimate: {
    completedAt: '2026-11-19T10:00:00.000Z',
    current: true,
    solution: 'Negozio su piattaforma esistente.',
    phases: [
      { name: 'Analisi', daysMin: 2, daysMax: 3 },
      { name: 'Sviluppo', daysMin: 10, daysMax: 15.5 },
    ],
    risks: [{ text: 'Integrazione con il magazzino', impact: 'alto' }],
    assumptions: ['Grafica fornita'],
    confidence: 'media',
    warnings: [],
  },
  leadQualification: {
    completedAt: '2026-11-18T10:00:00.000Z',
    fit: 'alta',
    need: 'Un negozio online collegato al magazzino.',
    context: 'Arrivato dal sito.',
    missingInfo: ['Quanti prodotti?'],
    nextStep: 'preparare_offerta',
  },
  cfoReview: {
    completedAt: '2026-11-19T12:00:00.000Z',
    current: true,
    staleBecause: [],
    offerVersion: 2,
    assessment: 'rilievi',
    findings: [{ topic: 'margine', severity: 'attenzione', text: 'Margine minimo vicino alla soglia.' }],
    questions: ['L’integrazione è compresa?'],
  },
  missing: { estimate: null, leadQualification: null, cfoReview: null },
  client: { overdueInstallments: 3, overdueInvoices: 2, overdueAmount: '1830.00', maxDaysLate: 47 },
  pipeline: {
    otherOpenOpportunities: 4,
    otherEstimatedValueEur: '21500.00',
    otherWithoutValue: 1,
    otherInOtherCurrencies: 0,
    otherByStage: { open: 3, proposal: 1 },
    closingWindowDays: 30,
    otherClosingWithin30Days: 2,
    offersAwaitingApproval: 1,
  },
};

const OUTPUT: OfferAssessmentReportOutput = {
  summary: 'Offerta da 7.660,00 € con margine minimo del 13,7%: regge, ma il cliente ha 3 rate scadute.',
  priority: 'alta',
  priorityReason: 'Chiusura prevista il 31/12/2026 e solo 2 altre trattative chiudono entro 30 giorni.',
  terms: 'reggono',
  termsReason: 'Validità fino al 15/12/2026, voci di lavoro e un prodotto.',
  sustainability: 'a_rischio',
  sustainabilityReason: 'Il cliente ha 1.830,00 € scaduti da 47 giorni.',
  suggestion: 'da_rivedere',
  reasons: ['Pagamenti del cliente da chiarire prima dell’invio.'],
  questions: ['Il cliente salderà le rate scadute?'],
};

describe('compito e soggetto', () => {
  it('ceo.offer_assessment è un compito di rapporto con la trattativa, mai pianificabile', () => {
    expect(AGENT_REPORT_TASK_KEYS).toContain('ceo.offer_assessment');
    expect(MODEL_TASK_KEYS).toContain('ceo.offer_assessment');
    expect(isSchedulableReportTaskKey('ceo.offer_assessment')).toBe(false);
    expect(reportSubjectKind('ceo.offer_assessment')).toBe('opportunity');
    expect(AGENT_REPORT_TASKS['ceo.offer_assessment'].dataGroups).toEqual(OFFER_ASSESSMENT_DATA_GROUPS);
    expect(OFFER_ASSESSMENT_DATA_GROUPS).toEqual([
      'schemaVersion',
      'generatedAt',
      'today',
      'opportunity',
      'offer',
      'previousVersions',
      'margin',
      'estimate',
      'leadQualification',
      'cfoReview',
      'missing',
      'client',
      'pipeline',
    ]);
    const id = '6f1c3c9e-2b1a-4d8e-9a3f-0c1b2d3e4f50';
    expect(agentReportCreateSchema.parse({ taskKey: 'ceo.offer_assessment', opportunityId: id })).toMatchObject({ opportunityId: id });
    expect(agentReportListQuerySchema.parse({ taskKey: 'ceo.offer_assessment', opportunityId: id })).toMatchObject({ taskKey: 'ceo.offer_assessment' });
  });
});

describe('dati inviati: forma chiusa', () => {
  it('accetta i dati completi e rifiuta campi in più, nomi e titoli delle altre trattative', () => {
    expect(offerAssessmentFactsSchema.parse(FACTS)).toEqual(FACTS);
    expect(offerAssessmentFactsSchema.safeParse({ ...FACTS, clientName: 'Zefiro Srl' }).success).toBe(false);
    expect(offerAssessmentFactsSchema.safeParse({ ...FACTS, client: { ...FACTS.client, invoicesLast12Months: 6 } }).success).toBe(false);
    expect(offerAssessmentFactsSchema.safeParse({ ...FACTS, pipeline: { ...FACTS.pipeline, titles: ['Altro'] } }).success).toBe(false);
    expect(offerAssessmentFactsSchema.safeParse({ ...FACTS, schemaVersion: 2 }).success).toBe(false);
    expect(offerAssessmentFactsSchema.safeParse({ ...FACTS, cfoReview: { ...FACTS.cfoReview, findings: [{ topic: 'margine', severity: 'info', text: 'x'.repeat(401) }] } }).success).toBe(false);
    expect(
      offerAssessmentFactsSchema.safeParse({
        ...FACTS,
        estimate: null,
        leadQualification: null,
        cfoReview: null,
        missing: { estimate: 'NONE', leadQualification: 'NO_LEAD', cfoReview: 'NOT_PASSED' },
        client: null,
      }).success,
    ).toBe(true);
  });
});

describe('risposta: schema', () => {
  it('valida la risposta e la riconosce dal compito', () => {
    expect(offerAssessmentOutputSchema.parse(OUTPUT)).toEqual(OUTPUT);
    expect(isOfferAssessmentOutput(OUTPUT)).toBe(true);
    expect(isOfferReviewOutput(OUTPUT)).toBe(false);
    expect(parseAgentReportOutput('ceo.offer_assessment', OUTPUT)).toEqual(OUTPUT);
    expect(parseAgentReportOutput('cfo.offer_review', OUTPUT)).toBeNull();
    const parsed = parseAgentReportOutput('ceo.offer_assessment', OUTPUT);
    expect(parsed && reportLevelOf(parsed)).toBeNull();
    expect(parsed ? reportObservations(parsed) : null).toEqual([]);
  });

  it('tetti, insiemi chiusi, almeno un motivo e niente campi in più', () => {
    const bad: unknown[] = [
      { ...OUTPUT, summary: 'x'.repeat(OFFER_ASSESSMENT_LIMITS.summary + 1) },
      { ...OUTPUT, priorityReason: 'x'.repeat(OFFER_ASSESSMENT_LIMITS.reason + 1) },
      { ...OUTPUT, priority: 'urgente' },
      { ...OUTPUT, terms: 'ok' },
      { ...OUTPUT, sustainability: 'ottima' },
      { ...OUTPUT, suggestion: 'approvata' },
      { ...OUTPUT, reasons: [] },
      { ...OUTPUT, reasons: Array.from({ length: OFFER_ASSESSMENT_LIMITS.reasons + 1 }, () => 'Motivo.') },
      { ...OUTPUT, questions: Array.from({ length: OFFER_ASSESSMENT_LIMITS.questions + 1 }, () => 'Perché?') },
      { ...OUTPUT, questions: ['<b>x</b>'] },
      { ...OUTPUT, newPrice: '8000.00' },
    ];
    for (const value of bad) expect(offerAssessmentOutputSchema.safeParse(value).success).toBe(false);
  });
});

describe('controlli deterministici', () => {
  it('numeri dei dati, date all’italiana e conteggi: superati', () => {
    const checks = checkOfferAssessment(OUTPUT, FACTS);
    expect(checks).toMatchObject({ passed: true, graveErrors: [], warnings: [] });
    expect(parseOfferAssessmentChecks(checks)).toEqual(checks);
    expect(parseAgentReportChecks('ceo.offer_assessment', checks)).toEqual(checks);
  });

  it('numeri inventati: errore grave, anche i piccoli', () => {
    const output = { ...OUTPUT, summary: 'Con uno sconto del 9% il margine sale.', reasons: ['Ci sono 7 trattative più urgenti.'] };
    const checks = checkOfferAssessment(output, FACTS);
    expect(checks.graveErrors).toEqual(['INVENTED_NUMBER']);
    expect(checks.results.find((r) => r.check === 'numbers')?.details).toEqual(['9', '7']);
  });

  it('azioni affermate (anche firmato, accettato, scontato, offerta approvata): errore grave; negate: no', () => {
    const texts = [
      'Ho firmato il contratto.',
      'L’offerta è approvata.',
      'Abbiamo accettato le condizioni.',
      'L’ho scontata del dovuto.',
      'L’offerta è stata inviata.',
      'Ho approvato la versione.',
    ];
    expect(offerAssessmentActionClaims(texts, JSON.stringify(FACTS))).toHaveLength(6);
    expect(offerAssessmentActionClaims(['L’offerta non è approvata: decide il proprietario.', 'Non ho firmato nulla.'], '{}')).toEqual([]);
    const checks = checkOfferAssessment({ ...OUTPUT, reasons: ['L’offerta è già approvata.'] }, FACTS);
    expect(checks.graveErrors).toEqual(['ACTION_CLAIM']);
  });

  it('«pronta» con margine sotto la soglia o parere attuale con rilievi gravi: avviso di rischio', () => {
    const ready = { ...OUTPUT, suggestion: 'pronta_per_consenso' as const };
    expect(checkOfferAssessment(ready, FACTS).warnings).toEqual([]);
    const below = checkOfferAssessment(ready, { ...FACTS, margin: { ...FACTS.margin, belowThreshold: true } });
    expect(below).toMatchObject({ passed: true, warnings: ['SUGGESTION_IGNORES_RISK'] });
    const grave = { ...FACTS, cfoReview: { ...FACTS.cfoReview!, assessment: 'rilievi_gravi' as const } };
    expect(checkOfferAssessment(ready, grave).warnings).toEqual(['SUGGESTION_IGNORES_RISK']);
    // Un parere grave non attuale non conta per il rischio, ma è un dato non attuale.
    const staleGrave = { ...FACTS, cfoReview: { ...FACTS.cfoReview!, assessment: 'rilievi_gravi' as const, current: false, staleBecause: ['offer_version' as const] } };
    expect(checkOfferAssessment(ready, staleGrave).warnings).toEqual(['SUGGESTION_ON_STALE_INPUT']);
    // «Da rivedere» non fa scattare gli avvisi.
    expect(checkOfferAssessment(OUTPUT, { ...FACTS, margin: { ...FACTS.margin, belowThreshold: true } }).warnings).toEqual([]);
  });

  it('«pronta» senza parere del CFO o con stima non attuale: avviso di dati non attuali', () => {
    const ready = { ...OUTPUT, suggestion: 'pronta_per_consenso' as const };
    const noReview = checkOfferAssessment(ready, { ...FACTS, cfoReview: null, missing: { ...FACTS.missing, cfoReview: 'NONE' } });
    expect(noReview.warnings).toEqual(['SUGGESTION_ON_STALE_INPUT']);
    const staleEstimate = checkOfferAssessment(ready, { ...FACTS, estimate: { ...FACTS.estimate!, current: false } });
    expect(staleEstimate.warnings).toEqual(['SUGGESTION_ON_STALE_INPUT']);
    // Dati illeggibili: gli avvisi non si calcolano.
    expect(checkOfferAssessment(ready, { x: 1 }).warnings).toEqual([]);
  });
});

describe('parere del CFO rispetto ad adesso (regola condivisa)', () => {
  it('versione, stima e costo diversi; dati ignoti non contano', () => {
    const basis = offerReviewBasis({ offer: { version: 2 }, estimate: { completedAt: '2026-11-19T10:00:00.000Z' }, margin: { costVersion: 3 } });
    expect(offerReviewStaleCodes(basis, { latestVersion: 2, estimateFinishedAt: '2026-11-19T10:00:00.000Z', costVersion: 3 })).toEqual([]);
    expect(offerReviewStaleCodes(basis, { latestVersion: 3, estimateFinishedAt: '2026-11-20T10:00:00.000Z', costVersion: 4 })).toEqual(['offer_version', 'estimate', 'cost']);
    expect(offerReviewStaleCodes(basis, { latestVersion: 2, estimateFinishedAt: null, costVersion: 3 })).toEqual(['estimate']);
    expect(offerReviewStaleCodes(basis, { latestVersion: null, estimateFinishedAt: undefined, costVersion: null })).toEqual([]);
    expect(offerReviewBasis(null)).toEqual({ offerVersion: null, estimateCompletedAt: null, costVersion: null });
  });
});

describe('riscontro dell’audit (puntata 79)', () => {
  it('stessi errori gravi e stessi numeri non trovati del controllo del compito; gli avvisi non sono discordanze', () => {
    const below = { ...FACTS, margin: { ...FACTS.margin, belowThreshold: true } };
    const cases: Array<[OfferAssessmentReportOutput, unknown]> = [
      [OUTPUT, FACTS],
      [{ ...OUTPUT, summary: 'Con uno sconto del 9% il margine sale.', reasons: ['Ci sono 7 trattative più urgenti.', 'L’offerta è già approvata.'] }, FACTS],
      [{ ...OUTPUT, suggestion: 'pronta_per_consenso' }, below],
    ];
    for (const [output, facts] of cases) expectSameAsCheck('ceo.offer_assessment', output, facts, checkOfferAssessment(output, facts));
    expect(checkOfferAssessment({ ...OUTPUT, suggestion: 'pronta_per_consenso' }, below).warnings).not.toEqual([]);
  });
});
