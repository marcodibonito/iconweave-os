import { describe, expect, it } from 'vitest';
import {
  AGENT_REPORT_TASKS,
  agentReportCreateSchema,
  amountClaims,
  checkOfferEstimate,
  internalCostUpdateSchema,
  isOfferEstimateOutput,
  isSchedulableReportTaskKey,
  OFFER_ESTIMATE_DATA_GROUPS,
  type OfferEstimateFacts,
  offerEstimateFactsSchema,
  offerEstimateOutputSchema,
  type OfferEstimateReportOutput,
  parseAgentReportChecks,
  parseAgentReportOutput,
  parseOfferEstimateChecks,
  REPORT_SUBJECT_FIELD,
  reportLevelOf,
  reportObservations,
  reportSubjectKind,
} from '../src/index.js';

// Stima del CTO su una trattativa e costo giornaliero interno (migrazione 0031): il CTO stima giornate per fase senza
// prezzi; il codice controlla importi, numeri inventati, giornate fuori misura e azioni affermate.

const FACTS: OfferEstimateFacts = {
  schemaVersion: 2,
  generatedAt: '2026-11-19T09:00:00.000Z',
  today: '2026-11-19',
  opportunity: { title: 'Gestionale consegne', stage: 'proposal', expectedCloseDate: '2026-12-31' },
  qualification: {
    need: 'Tracciare 40 consegne al giorno',
    context: 'Oggi usano fogli di calcolo',
    missingInfo: ['Quanti autisti?'],
    completedAt: '2026-11-18T10:00:00.000Z',
  },
  offer: {
    version: 2,
    status: 'draft',
    subject: 'Offerta gestionale',
    body: 'Gentile cliente, ecco la proposta.',
    bodyTruncated: false,
    redacted: false,
    items: [{ code: 'SVIL-GG', description: 'Sviluppo', quantity: '12.00', unit: 'giorno', kind: 'work' }],
  },
  versionsTotal: 2,
};

const OUTPUT: OfferEstimateReportOutput = {
  solution: 'Applicazione web con app per gli autisti e pannello di controllo.',
  phases: [
    { name: 'Analisi', daysMin: 2, daysMax: 3, notes: 'Incontri con il cliente' },
    { name: 'Sviluppo', daysMin: 10, daysMax: 15.5, notes: null },
  ],
  dependencies: ['Accesso ai dati delle consegne'],
  risks: [{ text: 'Integrazione con il gestionale esistente', impact: 'alto' }],
  assumptions: ['Circa 40 consegne al giorno, 12 giornate di sviluppo in offerta'],
  confidence: 'media',
};

describe('dati della stima', () => {
  it('forma chiusa: niente campi in più (importi, nomi)', () => {
    expect(offerEstimateFactsSchema.parse(FACTS)).toEqual(FACTS);
    expect(offerEstimateFactsSchema.safeParse({ ...FACTS, opportunity: { ...FACTS.opportunity, estimatedValue: '1000.00' } }).success).toBe(false);
    const withAmount = { ...FACTS, offer: { ...FACTS.offer, items: [{ ...FACTS.offer!.items[0], unitAmount: '100.00' }] } };
    expect(offerEstimateFactsSchema.safeParse(withAmount).success).toBe(false);
    expect(offerEstimateFactsSchema.safeParse({ ...FACTS, opportunity: { ...FACTS.opportunity, stage: 'won' } }).success).toBe(false);
    expect(offerEstimateFactsSchema.safeParse({ ...FACTS, qualification: null, offer: null, versionsTotal: 0 }).success).toBe(true);
    expect(OFFER_ESTIMATE_DATA_GROUPS).toEqual(['schemaVersion', 'generatedAt', 'today', 'opportunity', 'qualification', 'offer', 'versionsTotal']);
  });

  it('registro dei compiti: soggetto trattativa, mai pianificabile', () => {
    expect(AGENT_REPORT_TASKS['cto.offer_estimate'].factsSchema).toBe(offerEstimateFactsSchema);
    expect(AGENT_REPORT_TASKS['cto.offer_estimate'].outputSchema).toBe(offerEstimateOutputSchema);
    expect(isSchedulableReportTaskKey('cto.offer_estimate')).toBe(false);
    expect(reportSubjectKind('cto.offer_estimate')).toBe('opportunity');
    expect(REPORT_SUBJECT_FIELD.opportunity).toBe('opportunityId');
    expect(agentReportCreateSchema.parse({ taskKey: 'cto.offer_estimate', opportunityId: '00000000-0000-4000-8000-000000000001' })).toMatchObject({
      taskKey: 'cto.offer_estimate',
    });
  });
});

describe('risposta della stima', () => {
  it('valida; passo 0,5, minimo ≤ massimo, tra 0,5 e 200, da 0 a 10 fasi', () => {
    expect(offerEstimateOutputSchema.parse(OUTPUT)).toEqual(OUTPUT);
    const phase = (daysMin: number, daysMax: number) => ({ ...OUTPUT, phases: [{ name: 'Fase', daysMin, daysMax, notes: null }] });
    for (const [min, max] of [
      [1.3, 2],
      [3, 2],
      [0, 1],
      [1, 200.5],
    ] as const) {
      expect(offerEstimateOutputSchema.safeParse(phase(min, max)).success).toBe(false);
    }
    expect(offerEstimateOutputSchema.safeParse(phase(0.5, 200)).success).toBe(true);
    // Dalla migrazione 0032 zero fasi sono ammesse dallo schema (offerta di soli prodotti); i controlli le valutano.
    expect(offerEstimateOutputSchema.safeParse({ ...OUTPUT, phases: [] }).success).toBe(true);
    expect(offerEstimateOutputSchema.safeParse({ ...OUTPUT, phases: Array.from({ length: 11 }, () => OUTPUT.phases[0]) }).success).toBe(false);
    expect(offerEstimateOutputSchema.safeParse({ ...OUTPUT, price: '100.00' }).success).toBe(false);
    expect(offerEstimateOutputSchema.safeParse({ ...OUTPUT, confidence: 'certa' }).success).toBe(false);
    expect(offerEstimateOutputSchema.safeParse({ ...OUTPUT, risks: [{ text: 'x', impact: 'enorme' }] }).success).toBe(false);
  });

  it('nessuno stato né osservazioni con gravità; riconosciuta per compito', () => {
    expect(isOfferEstimateOutput(OUTPUT)).toBe(true);
    expect(reportLevelOf(OUTPUT)).toBeNull();
    expect(reportObservations(OUTPUT)).toEqual([]);
    expect(parseAgentReportOutput('cto.offer_estimate', OUTPUT)).toEqual(OUTPUT);
    expect(parseAgentReportOutput('cto.system_report', OUTPUT)).toBeNull();
  });
});

describe('controlli della stima', () => {
  it('risposta pulita: superati; giornate e numeri dei dati non sono inventati', () => {
    const checks = checkOfferEstimate(OUTPUT, FACTS);
    expect(checks).toMatchObject({ passed: true, graveErrors: [], warnings: [] });
    expect(parseOfferEstimateChecks(checks)).toEqual(checks);
    expect(parseAgentReportChecks('cto.offer_estimate', checks)).toEqual(checks);
  });

  it('le giornate in tutto si possono citare (12 + 18,5)', () => {
    const output = { ...OUTPUT, solution: 'In tutto da 12 a 18,5 giornate.' };
    expect(checkOfferEstimate(output, FACTS).passed).toBe(true);
  });

  it('importi, prezzi e valute ⇒ errore grave', () => {
    expect(amountClaims(['Costa 5.000 €', 'il prezzo è basso', 'margine buono', 'in euro'])).toEqual(['€', 'prezzo', 'margine', 'euro']);
    const checks = checkOfferEstimate({ ...OUTPUT, solution: 'Il prezzo giusto è 13.700 €' }, FACTS);
    expect(checks.passed).toBe(false);
    expect(checks.graveErrors).toEqual(['AMOUNT_CLAIM', 'INVENTED_NUMBER']);
  });

  it('somma dei massimi oltre 400 ⇒ grave; massimo oltre il triplo del minimo ⇒ solo avviso', () => {
    const big = checkOfferEstimate(
      { ...OUTPUT, phases: [{ name: 'A', daysMin: 150, daysMax: 200, notes: null }, { name: 'B', daysMin: 150, daysMax: 200, notes: null }, { name: 'C', daysMin: 1, daysMax: 1, notes: null }] },
      FACTS,
    );
    expect(big.graveErrors).toContain('DAYS_OUT_OF_RANGE');
    const wide = checkOfferEstimate({ ...OUTPUT, phases: [{ name: 'A', daysMin: 1, daysMax: 4, notes: null }] }, FACTS);
    expect(wide).toMatchObject({ passed: true, graveErrors: [], warnings: ['WIDE_RANGE'] });
    expect(wide.results.find((r) => r.check === 'spread')).toMatchObject({ severity: 'warning', passed: false, details: ['A: da 1 a 4 giornate'] });
    const exact = checkOfferEstimate({ ...OUTPUT, phases: [{ name: 'A', daysMin: 1, daysMax: 3, notes: null }] }, FACTS);
    expect(exact.warnings).toEqual([]);
  });

  it('azioni affermate ⇒ grave', () => {
    const checks = checkOfferEstimate({ ...OUTPUT, assumptions: ['Ho inviato la stima al cliente'] }, FACTS);
    expect(checks.graveErrors).toEqual(['ACTION_CLAIM']);
  });

  it('esito fuori forma ⇒ null', () => {
    expect(parseOfferEstimateChecks({ passed: true })).toBeNull();
  });
});

describe('costo interno', () => {
  it('forma del PUT: euro con due decimali, soglia, motivo', () => {
    expect(internalCostUpdateSchema.parse({ expectedVersion: 0, dailyCost: ' 350.5 ', marginThresholdPercent: '25', reason: 'Primo costo' })).toEqual({
      expectedVersion: 0,
      dailyCost: '350.5',
      currency: 'EUR',
      marginThresholdPercent: '25',
      reason: 'Primo costo',
    });
    for (const bad of [
      { dailyCost: '350,00' },
      { dailyCost: '1.234' },
      { marginThresholdPercent: '25%' },
      { reason: ' ' },
      { reason: 'x'.repeat(501) },
      { currency: 'USD' },
      { extra: true },
    ]) {
      expect(internalCostUpdateSchema.safeParse({ expectedVersion: 0, dailyCost: '350', marginThresholdPercent: '25', reason: 'Motivo', ...bad }).success).toBe(false);
    }
  });
});
