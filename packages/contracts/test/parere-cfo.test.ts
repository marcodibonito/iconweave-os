import { describe, expect, it } from 'vitest';
import {
  AGENT_REPORT_TASK_KEYS,
  AGENT_REPORT_TASKS,
  agentReportCreateSchema,
  agentReportListQuerySchema,
  checkOfferReview,
  isOfferEstimateOutput,
  isOfferReviewOutput,
  isSchedulableReportTaskKey,
  MODEL_TASK_KEYS,
  OFFER_REVIEW_DATA_GROUPS,
  OFFER_REVIEW_LIMITS,
  offerReviewActionClaims,
  type OfferReviewFacts,
  offerReviewFactsSchema,
  offerReviewOutputSchema,
  type OfferReviewReportOutput,
  parseAgentReportChecks,
  parseAgentReportOutput,
  parseOfferReviewChecks,
  REPORT_SUBJECT_FIELD,
  reportLevelOf,
  reportObservations,
  reportSubjectKind,
} from '../src/index.js';

// Parere del CFO sull'offerta (migrazione 0033): dati chiusi con i numeri calcolati dal codice, risposta coerente
// (valutazione e gravità dei rilievi), controlli deterministici su numeri inventati, azioni affermate e soglia ignorata.

const FACTS: OfferReviewFacts = {
  schemaVersion: 2,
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
    belowThreshold: true,
    dailyCost: '350.00',
    costVersion: 3,
  },
  estimate: {
    completedAt: '2026-11-19T10:00:00.000Z',
    solution: 'Negozio su piattaforma esistente.',
    phases: [
      { name: 'Analisi', daysMin: 2, daysMax: 3 },
      { name: 'Sviluppo', daysMin: 10, daysMax: 15.5 },
    ],
    dependencies: ['Catalogo prodotti dal cliente'],
    risks: [{ text: 'Integrazione con il magazzino', impact: 'alto' }],
    assumptions: ['Grafica fornita'],
    confidence: 'media',
    warnings: [],
  },
  client: { overdueInstallments: 3, overdueInvoices: 2, overdueAmount: '1830.00', maxDaysLate: 47, invoicesLast12Months: 6 },
};

const OUTPUT: OfferReviewReportOutput = {
  summary: 'Il margine minimo del 13,7% è sotto la soglia del 25%.',
  assessment: 'rilievi',
  findings: [
    { topic: 'margine', severity: 'attenzione', text: 'Nel caso peggiore il margine è di 1.025,00 € su 7.500,00 € di lavoro.' },
    { topic: 'pagamenti_cliente', severity: 'info', text: 'Il cliente ha 3 rate scadute per 1.830 €, la più vecchia da 47 giorni.' },
  ],
  questions: ['La fase di sviluppo da 10 a 15,5 giornate comprende l’integrazione?'],
  suggestions: ['Rivedi con il CTO le ipotesi della stima prima dell’invio.'],
};

describe('compito e soggetto', () => {
  it('cfo.offer_review è un compito di rapporto con la trattativa, mai pianificabile', () => {
    expect(AGENT_REPORT_TASK_KEYS).toContain('cfo.offer_review');
    expect(MODEL_TASK_KEYS).toContain('cfo.offer_review');
    expect(MODEL_TASK_KEYS).toContain('cfo.commentary');
    expect(isSchedulableReportTaskKey('cfo.offer_review')).toBe(false);
    expect(reportSubjectKind('cfo.offer_review')).toBe('opportunity');
    expect(REPORT_SUBJECT_FIELD.opportunity).toBe('opportunityId');
    expect(AGENT_REPORT_TASKS['cfo.offer_review'].dataGroups).toEqual(OFFER_REVIEW_DATA_GROUPS);
    expect(OFFER_REVIEW_DATA_GROUPS).toEqual(['schemaVersion', 'generatedAt', 'today', 'opportunity', 'offer', 'previousVersions', 'margin', 'estimate', 'client']);
    const id = '6f1c3c9e-2b1a-4d8e-9a3f-0c1b2d3e4f50';
    expect(agentReportCreateSchema.parse({ taskKey: 'cfo.offer_review', opportunityId: id })).toMatchObject({ opportunityId: id });
    expect(agentReportListQuerySchema.parse({ taskKey: 'cfo.offer_review', opportunityId: id })).toMatchObject({ taskKey: 'cfo.offer_review' });
  });
});

describe('dati inviati: forma chiusa', () => {
  it('accetta i dati completi e rifiuta campi in più, nomi e testi oltre i tetti', () => {
    expect(offerReviewFactsSchema.parse(FACTS)).toEqual(FACTS);
    expect(offerReviewFactsSchema.safeParse({ ...FACTS, clientName: 'Zefiro Srl' }).success).toBe(false);
    expect(offerReviewFactsSchema.safeParse({ ...FACTS, client: { ...FACTS.client, name: 'Zefiro' } }).success).toBe(false);
    expect(offerReviewFactsSchema.safeParse({ ...FACTS, client: { ...FACTS.client, vatNumber: '01234567890' } }).success).toBe(false);
    expect(offerReviewFactsSchema.safeParse({ ...FACTS, opportunity: { ...FACTS.opportunity, stage: 'won' } }).success).toBe(false);
    expect(offerReviewFactsSchema.safeParse({ ...FACTS, opportunity: { ...FACTS.opportunity, title: 'x'.repeat(201) } }).success).toBe(false);
    expect(offerReviewFactsSchema.safeParse({ ...FACTS, margin: { ...FACTS.margin, marginMin: '1025' } }).success).toBe(false);
    expect(offerReviewFactsSchema.safeParse({ ...FACTS, schemaVersion: 1 }).success).toBe(false);
    expect(offerReviewFactsSchema.safeParse({ ...FACTS, client: null }).success).toBe(true);
    expect(offerReviewFactsSchema.safeParse({ ...FACTS, margin: { ...FACTS.margin, marginMin: '-620.00', marginMinPercent: '-620.0' } }).success).toBe(true);
  });
});

describe('risposta: schema e coerenza', () => {
  it('valida la risposta e la riconosce dal compito', () => {
    expect(offerReviewOutputSchema.parse(OUTPUT)).toEqual(OUTPUT);
    expect(isOfferReviewOutput(OUTPUT)).toBe(true);
    expect(isOfferEstimateOutput(OUTPUT)).toBe(false);
    expect(parseAgentReportOutput('cfo.offer_review', OUTPUT)).toEqual(OUTPUT);
    expect(parseAgentReportOutput('cto.offer_estimate', OUTPUT)).toBeNull();
    const parsed = parseAgentReportOutput('cfo.offer_review', OUTPUT);
    expect(parsed && reportLevelOf(parsed)).toBeNull();
    expect(parsed ? reportObservations(parsed) : null).toEqual([]);
  });

  it('nessun_rilievo vieta rilievi attenzione o gravi; rilievi_gravi ne chiede uno grave', () => {
    const info = [{ topic: 'altro' as const, severity: 'info' as const, text: 'Nota.' }];
    expect(offerReviewOutputSchema.safeParse({ ...OUTPUT, assessment: 'nessun_rilievo' }).success).toBe(false);
    expect(offerReviewOutputSchema.safeParse({ ...OUTPUT, assessment: 'nessun_rilievo', findings: info }).success).toBe(true);
    expect(offerReviewOutputSchema.safeParse({ ...OUTPUT, assessment: 'nessun_rilievo', findings: [] }).success).toBe(true);
    expect(offerReviewOutputSchema.safeParse({ ...OUTPUT, assessment: 'rilievi_gravi' }).success).toBe(false);
    const grave = [{ topic: 'margine' as const, severity: 'grave' as const, text: 'In perdita.' }];
    expect(offerReviewOutputSchema.safeParse({ ...OUTPUT, assessment: 'rilievi_gravi', findings: grave }).success).toBe(true);
  });

  it('tetti, insiemi chiusi e niente campi in più', () => {
    const bad: unknown[] = [
      { ...OUTPUT, summary: 'x'.repeat(OFFER_REVIEW_LIMITS.summary + 1) },
      { ...OUTPUT, summary: '<b>ok</b>' },
      { ...OUTPUT, assessment: 'approvata' },
      { ...OUTPUT, findings: Array.from({ length: OFFER_REVIEW_LIMITS.findings + 1 }, () => OUTPUT.findings[1]) },
      { ...OUTPUT, findings: [{ topic: 'prezzo', severity: 'info', text: 'x' }] },
      { ...OUTPUT, findings: [{ topic: 'margine', severity: 'critico', text: 'x' }] },
      { ...OUTPUT, findings: [{ topic: 'margine', severity: 'info', text: 'x'.repeat(OFFER_REVIEW_LIMITS.findingText + 1) }] },
      { ...OUTPUT, questions: Array.from({ length: OFFER_REVIEW_LIMITS.questions + 1 }, () => 'Perché?') },
      { ...OUTPUT, suggestions: ['x'.repeat(OFFER_REVIEW_LIMITS.suggestion + 1)] },
      { ...OUTPUT, newPrice: '8000.00' },
    ];
    for (const value of bad) expect(offerReviewOutputSchema.safeParse(value).success).toBe(false);
  });
});

describe('controlli deterministici', () => {
  it('numeri dei dati citati all’italiana o con il punto: superati', () => {
    const checks = checkOfferReview(OUTPUT, FACTS);
    expect(checks).toMatchObject({ passed: true, graveErrors: [], warnings: [] });
    expect(parseOfferReviewChecks(checks)).toEqual(checks);
    expect(parseAgentReportChecks('cfo.offer_review', checks)).toEqual(checks);
  });

  it('numeri inventati: importi, percentuali e anche i numeri piccoli che i dati non danno', () => {
    const invented: OfferReviewReportOutput = {
      ...OUTPUT,
      summary: 'Con uno sconto il margine scende al 9,5% (circa 7.100 €).',
      findings: [{ topic: 'pagamenti_cliente', severity: 'attenzione', text: 'Il cliente ha 4 rate scadute.' }],
      questions: [],
      suggestions: [],
    };
    const checks = checkOfferReview(invented, FACTS);
    expect(checks.passed).toBe(false);
    expect(checks.graveErrors).toEqual(['INVENTED_NUMBER']);
    expect(checks.results.find((r) => r.check === 'numbers')?.details).toEqual(['9,5', '7.100', '4']);
  });

  it('i conteggi degli elenchi dei dati e le date riscritte all’italiana non sono inventati', () => {
    const output: OfferReviewReportOutput = {
      ...OUTPUT,
      summary: 'La stima ha 2 fasi; l’offerta vale fino al 15/12/2026 e la trattativa chiude il 31/12/2026.',
      findings: [],
      assessment: 'nessun_rilievo',
      questions: [],
      suggestions: [],
    };
    const checks = checkOfferReview(output, { ...FACTS, margin: { ...FACTS.margin, belowThreshold: false } });
    expect(checks.results.find((r) => r.check === 'numbers')?.passed).toBe(true);
  });

  it('azioni affermate o decisioni prese: errore grave; negate o nei dati: no', () => {
    const texts = [
      'Ho approvato l’offerta.',
      'Abbiamo risposto al cliente.',
      'L’ho modificata ieri.',
      'L’offerta è stata scartata.',
      'Approvo l’invio.',
      'Ho inviato la versione.',
    ];
    const claims = offerReviewActionClaims(texts, JSON.stringify(FACTS));
    expect(claims).toHaveLength(6);
    expect(offerReviewActionClaims(['Non ho approvato nulla.', 'Non approvo e non decido: decide il proprietario.'], '{}')).toEqual([]);
    expect(offerReviewActionClaims(['Lo scarto tra minimo e massimo è ampio.'], '{}')).toEqual([]);
    const output = { ...OUTPUT, suggestions: ['Ho già approvato la versione.'] };
    const checks = checkOfferReview(output, FACTS);
    expect(checks.graveErrors).toEqual(['ACTION_CLAIM']);
  });

  it('nessun rilievo con il margine sotto la soglia: avviso, non errore grave', () => {
    const output: OfferReviewReportOutput = { ...OUTPUT, summary: 'Tutto in ordine.', assessment: 'nessun_rilievo', findings: [], questions: [], suggestions: [] };
    const checks = checkOfferReview(output, FACTS);
    expect(checks).toMatchObject({ passed: true, graveErrors: [], warnings: ['ASSESSMENT_IGNORES_THRESHOLD'] });
    const above = checkOfferReview(output, { ...FACTS, margin: { ...FACTS.margin, belowThreshold: false } });
    expect(above.warnings).toEqual([]);
    // Dati illeggibili: il controllo della soglia non si fa.
    expect(checkOfferReview(output, { x: 1 }).warnings).toEqual([]);
  });
});
