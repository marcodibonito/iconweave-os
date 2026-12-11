import { describe, expect, it } from 'vitest';
import {
  checkOfferDraftUse,
  COMMERCIAL_CHAIN_STEPS,
  commercialChainCapSchema,
  commercialChainNextStep,
  commercialChainPlan,
  commercialChainStartSchema,
  commercialChainStopForReport,
  type OfferDraftCatalogItem,
  type OfferDraftReportView,
} from '../src/index.js';

// Catena commerciale (puntata 82): piano dei passi, regola d'arresto e uso della bozza del CMO (la regola condivisa con
// «Crea la versione dalla bozza»).

const OPPORTUNITY = '00000000-0000-4000-8000-000000000001';
const CATALOG: OfferDraftCatalogItem[] = [
  { id: 'id-svil', code: 'SVIL', currency: 'EUR', active: true, vatRate: '22.00' },
  { id: 'id-host', code: 'HOST', currency: 'EUR', active: true, vatRate: '22.00' },
  { id: 'id-old', code: 'OLD', currency: 'EUR', active: false, vatRate: '22.00' },
  { id: 'id-usd', code: 'USD', currency: 'USD', active: true, vatRate: '22.00' },
  { id: 'id-novat', code: 'NOVAT', currency: 'EUR', active: true, vatRate: null },
];
const draft = (codes: string[], fields: Partial<OfferDraftReportView> = {}): OfferDraftReportView => ({
  taskKey: 'cmo.offer_draft',
  opportunityId: OPPORTUNITY,
  status: 'completed',
  output: {
    subject: 'Offerta',
    body: 'Testo\n\n{{voci}}\n\nIl team commerciale',
    items: codes.map((code) => ({ code, quantity: 1.5, note: null })),
    openQuestions: [],
    assumptions: [],
  },
  checks: { results: [], graveErrors: [], passed: true },
  ...fields,
});

describe('piano della catena', () => {
  it('passi in ordine fisso, la qualificazione solo se serve', () => {
    expect(commercialChainPlan(true)).toEqual([...COMMERCIAL_CHAIN_STEPS]);
    expect(commercialChainPlan(false)).toEqual(COMMERCIAL_CHAIN_STEPS.slice(1));
    const plan = commercialChainPlan(false);
    expect(commercialChainNextStep(plan, 'cmo.offer_draft')).toBe('proposal_version');
    expect(commercialChainNextStep(plan, 'proposal_version')).toBe('cto.offer_estimate');
    expect(commercialChainNextStep(plan, 'ceo.offer_assessment')).toBeNull();
    expect(commercialChainNextStep(plan, 'cmo.lead_qualification')).toBeNull();
  });

  it('un passo chiuso senza completarsi diventa il motivo d’arresto', () => {
    expect(commercialChainStopForReport('failed', 'LEASE_EXPIRED')).toBe('STEP_INTERRUPTED');
    expect(commercialChainStopForReport('failed', 'WORKER_LOST')).toBe('STEP_INTERRUPTED');
    expect(commercialChainStopForReport('denied', 'EMERGENCY_STOP')).toBe('EMERGENCY_STOP');
    expect(commercialChainStopForReport('denied', 'CHAIN_BUDGET_REACHED')).toBe('CHAIN_BUDGET_REACHED');
    expect(commercialChainStopForReport('denied', 'SUBJECT_CLOSED')).toBe('OPPORTUNITY_CLOSED');
    expect(commercialChainStopForReport('denied', 'MARGIN_NOT_AVAILABLE')).toBe('MARGIN_NOT_AVAILABLE');
    expect(commercialChainStopForReport('denied', 'BUDGET_MONTH_EXCEEDED')).toBe('STEP_DENIED');
    expect(commercialChainStopForReport('failed', 'OUTPUT_INVALID')).toBe('STEP_FAILED');
    expect(commercialChainStopForReport('denied', 'CHAIN_CANCELLED')).toBeNull();
  });

  it('tetto scritto dal proprietario: maggiore di zero, al più 10000, al più due decimali', () => {
    expect(commercialChainCapSchema.safeParse('5.00').success).toBe(true);
    expect(commercialChainCapSchema.safeParse('10000').success).toBe(true);
    for (const bad of ['0', '0.00', '10000.01', '1.234', '-1', 'abc', '']) expect(commercialChainCapSchema.safeParse(bad).success).toBe(false);
    expect(commercialChainStartSchema.parse({ opportunityId: OPPORTUNITY, capEur: '5', expectedMaxCostEur: '0.1200' }).acceptCapBelowMax).toBe(false);
    expect(commercialChainStartSchema.safeParse({ opportunityId: OPPORTUNITY, capEur: '5', expectedMaxCostEur: '0.12' }).success).toBe(false);
  });
});

describe('uso della bozza d’offerta', () => {
  it('bozza utilizzabile: solo voce e quantità, nell’ordine della bozza', () => {
    expect(checkOfferDraftUse(draft(['SVIL', 'HOST']), OPPORTUNITY, CATALOG, 'EUR')).toEqual({
      usable: true,
      subject: 'Offerta',
      body: 'Testo\n\n{{voci}}\n\nIl team commerciale',
      rows: [
        { catalogItemId: 'id-svil', quantity: '1.5' },
        { catalogItemId: 'id-host', quantity: '1.5' },
      ],
    });
  });

  it('i motivi, in ordine', () => {
    const blocked = (code: string, extra: object = {}) => ({ usable: false, code, graveErrors: [], codes: [], ...extra });
    expect(checkOfferDraftUse(null, OPPORTUNITY, CATALOG, 'EUR')).toEqual(blocked('NOT_OFFER_DRAFT'));
    expect(checkOfferDraftUse(draft(['SVIL'], { taskKey: 'cto.offer_estimate' }), OPPORTUNITY, CATALOG, 'EUR')).toEqual(blocked('NOT_OFFER_DRAFT'));
    expect(checkOfferDraftUse(draft(['SVIL'], { opportunityId: 'altra' }), OPPORTUNITY, CATALOG, 'EUR')).toEqual(blocked('OTHER_OPPORTUNITY'));
    expect(checkOfferDraftUse(draft(['SVIL'], { status: 'running' }), OPPORTUNITY, CATALOG, 'EUR')).toEqual(blocked('NOT_COMPLETED'));
    expect(checkOfferDraftUse(draft(['SVIL'], { output: { qualcosa: 1 } }), OPPORTUNITY, CATALOG, 'EUR')).toEqual(blocked('NOT_COMPLETED'));
    expect(checkOfferDraftUse(draft(['SVIL'], { checks: null }), OPPORTUNITY, CATALOG, 'EUR')).toEqual(blocked('CHECKS_MISSING'));
    expect(
      checkOfferDraftUse(draft(['SVIL'], { checks: { results: [], graveErrors: ['UNKNOWN_CODE'], passed: false } }), OPPORTUNITY, CATALOG, 'EUR'),
    ).toEqual(blocked('CHECKS_FAILED', { graveErrors: ['UNKNOWN_CODE'] }));
    expect(checkOfferDraftUse(draft(['SVIL', 'OLD', 'USD', 'OLD']), OPPORTUNITY, CATALOG, 'EUR')).toEqual(blocked('ITEMS_INACTIVE', { codes: ['OLD', 'USD'] }));
    expect(checkOfferDraftUse(draft(['NOVAT', 'SVIL']), OPPORTUNITY, CATALOG, 'EUR')).toEqual(blocked('ITEMS_WITHOUT_VAT', { codes: ['NOVAT'] }));
  });
});
