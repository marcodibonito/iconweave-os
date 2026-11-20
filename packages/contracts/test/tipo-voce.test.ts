import { describe, expect, it } from 'vitest';
import {
  checkOfferEstimate,
  effectiveProposalItemKind,
  isServiceItemKind,
  MARGIN_BASIS_VALUES,
  MODEL_ITEM_KINDS,
  modelItemKind,
  type OfferDraftFacts,
  offerDraftFactsSchema,
  offerEstimateFactsSchema,
  type OfferEstimateFacts,
  type OfferEstimateReportOutput,
  proposalCreateSchema,
  SERVICE_ITEM_KINDS,
  serviceCatalogCreateSchema,
  serviceCatalogListQuerySchema,
  serviceCatalogUpdateSchema,
  workPhasesFailures,
} from '../src/index.js';

// Tipo delle voci del listino e delle righe d'offerta (migrazione 0032): prodotto o lavoro, «da indicare» solo per le
// voci nate prima; la stima del CTO e la bozza del CMO lo ricevono come dato.

const ESTIMATE_FACTS: OfferEstimateFacts = {
  schemaVersion: 2,
  generatedAt: '2026-11-19T09:00:00.000Z',
  today: '2026-11-19',
  opportunity: { title: 'Banqueting', stage: 'proposal', expectedCloseDate: null },
  qualification: null,
  offer: {
    version: 1,
    status: 'draft',
    subject: null,
    body: null,
    bodyTruncated: false,
    redacted: false,
    items: [{ code: 'BANQ-PRO', description: 'Banqueting Pro', quantity: '1.00', unit: 'anno', kind: 'product' }],
  },
  versionsTotal: 1,
};

const DRAFT_FACTS: OfferDraftFacts = {
  schemaVersion: 2,
  generatedAt: '2026-11-19T09:00:00.000Z',
  today: '2026-11-19',
  opportunity: { title: 'Banqueting', stage: 'open', estimatedValue: null, currency: 'EUR', expectedCloseDate: null },
  counterparty: { clientKind: 'company', companyName: 'Sala Ricevimenti Srl', personNameWithheld: false },
  lead: null,
  previousVersions: [],
  previousVersionsTotal: 0,
  catalog: {
    currency: 'EUR',
    items: [
      { code: 'CONF', description: 'Configurazione', unit: 'giorno', unitAmount: '450.00', kind: 'work' },
      { code: 'BANQ-PRO', description: 'Banqueting Pro', unit: 'anno', unitAmount: '2400.00', kind: 'product' },
    ],
  },
};

const NO_PHASES: OfferEstimateReportOutput = {
  solution: 'Il prodotto esiste già: nessun lavoro di sviluppo.',
  phases: [],
  dependencies: [],
  risks: [],
  assumptions: [],
  confidence: 'alta',
};

describe('tipo della voce', () => {
  it('due tipi; la creazione lo lascia all’API (422), la modifica lo accetta ma non null', () => {
    expect([...SERVICE_ITEM_KINDS]).toEqual(['product', 'work']);
    expect(isServiceItemKind('work')).toBe(true);
    expect(isServiceItemKind('unknown')).toBe(false);
    expect(isServiceItemKind(null)).toBe(false);
    const base = { code: 'BANQ-PRO', description: 'Banqueting Pro', unitAmount: '2400', unit: 'anno' };
    expect(serviceCatalogCreateSchema.parse({ ...base, kind: 'product' }).kind).toBe('product');
    expect(serviceCatalogCreateSchema.parse(base).kind).toBeUndefined();
    expect(serviceCatalogCreateSchema.safeParse({ ...base, kind: 'servizio' }).success).toBe(false);
    expect(serviceCatalogUpdateSchema.parse({ kind: 'work' })).toEqual({ kind: 'work' });
    expect(serviceCatalogUpdateSchema.safeParse({ kind: null }).success).toBe(false);
  });

  it('filtro dell’elenco: prodotti, lavori o da indicare', () => {
    expect(serviceCatalogListQuerySchema.parse({ kind: 'missing' }).kind).toBe('missing');
    expect(serviceCatalogListQuerySchema.parse({ kind: 'product' }).kind).toBe('product');
    expect(serviceCatalogListQuerySchema.safeParse({ kind: 'unknown' }).success).toBe(false);
  });

  it('riga scritta a mano: tipo obbligatorio; riga dal listino: il tipo non si indica', () => {
    const free = proposalCreateSchema.safeParse({ items: [{ description: 'Configurazione', quantity: '1', unit: 'forfait', unitAmount: '500', vatRate: '22' }] });
    expect(free.success).toBe(false);
    expect(free.error?.issues.map((issue) => issue.path)).toEqual([['items', 0, 'kind']]);
    const fromCatalog = proposalCreateSchema.safeParse({
      items: [{ catalogItemId: '00000000-0000-4000-8000-000000000001', quantity: '1', kind: 'work' }],
    });
    expect(fromCatalog.error?.issues[0]?.path).toEqual(['items', 0, 'kind']);
  });

  it('tipo come si legge: la riga, poi la voce del listino, poi da indicare', () => {
    expect(effectiveProposalItemKind('work', 'product')).toEqual({ kind: 'work', kindSource: 'item' });
    expect(effectiveProposalItemKind(null, 'product')).toEqual({ kind: 'product', kindSource: 'catalog' });
    expect(effectiveProposalItemKind(null, null)).toEqual({ kind: null, kindSource: null });
    expect(effectiveProposalItemKind('altro', 'altro')).toEqual({ kind: null, kindSource: null });
    expect(modelItemKind(null)).toBe('unknown');
    expect(modelItemKind('product')).toBe('product');
    expect([...MODEL_ITEM_KINDS]).toEqual(['product', 'work', 'unknown']);
    expect([...MARGIN_BASIS_VALUES]).toEqual(['work_items', 'version_total']);
  });
});

describe('dati dei modelli', () => {
  it('la stima del CTO riceve il tipo di ogni voce; la versione dei dati è 2', () => {
    expect(offerEstimateFactsSchema.parse(ESTIMATE_FACTS)).toEqual(ESTIMATE_FACTS);
    const withoutKind = { ...ESTIMATE_FACTS, offer: { ...ESTIMATE_FACTS.offer, items: [{ code: null, description: 'x', quantity: '1', unit: 'ora' }] } };
    expect(offerEstimateFactsSchema.safeParse(withoutKind).success).toBe(false);
    expect(offerEstimateFactsSchema.safeParse({ ...ESTIMATE_FACTS, schemaVersion: 1 }).success).toBe(false);
  });

  it('la bozza del CMO riceve il tipo delle voci del listino', () => {
    expect(offerDraftFactsSchema.parse(DRAFT_FACTS).catalog.items.map((item) => item.kind)).toEqual(['work', 'product']);
    const items = DRAFT_FACTS.catalog.items.map((item) => ({ ...item, kind: 'abbonamento' }));
    expect(offerDraftFactsSchema.safeParse({ ...DRAFT_FACTS, catalog: { ...DRAFT_FACTS.catalog, items } }).success).toBe(false);
  });
});

describe('stima senza fasi', () => {
  it('solo prodotti: ammessa e senza errori', () => {
    expect(workPhasesFailures(NO_PHASES, ESTIMATE_FACTS)).toEqual([]);
    expect(checkOfferEstimate(NO_PHASES, ESTIMATE_FACTS)).toMatchObject({ passed: true, graveErrors: [] });
  });

  it('con una voce di lavoro, o senza offerta ⇒ errore grave WORK_NOT_ESTIMATED', () => {
    const mixed: OfferEstimateFacts = {
      ...ESTIMATE_FACTS,
      offer: {
        ...(ESTIMATE_FACTS.offer as NonNullable<OfferEstimateFacts['offer']>),
        items: [
          { code: 'BANQ-PRO', description: 'Banqueting Pro', quantity: '1.00', unit: 'anno', kind: 'product' },
          { code: 'CONF', description: 'Configurazione', quantity: '2.00', unit: 'giorno', kind: 'work' },
        ],
      },
    };
    const checks = checkOfferEstimate(NO_PHASES, mixed);
    expect(checks.graveErrors).toEqual(['WORK_NOT_ESTIMATED']);
    expect(checks.results.find((result) => result.check === 'work_phases')).toMatchObject({
      severity: 'grave',
      passed: false,
      details: ['Nessuna fase per la voce di lavoro CONF'],
    });
    expect(checkOfferEstimate(NO_PHASES, { ...ESTIMATE_FACTS, offer: null }).graveErrors).toEqual(['WORK_NOT_ESTIMATED']);
  });

  it('voci non indicate senza lavoro dichiarato: ammessa (il margine dirà che il tipo manca)', () => {
    const unknown: OfferEstimateFacts = {
      ...ESTIMATE_FACTS,
      offer: { ...(ESTIMATE_FACTS.offer as NonNullable<OfferEstimateFacts['offer']>), items: [{ code: null, description: 'Voce', quantity: '1.00', unit: 'pezzo', kind: 'unknown' }] },
    };
    expect(workPhasesFailures(NO_PHASES, unknown)).toEqual([]);
  });

  it('con almeno una fase il controllo passa sempre', () => {
    const output = { ...NO_PHASES, phases: [{ name: 'Attivazione', daysMin: 0.5, daysMax: 1, notes: null }] };
    expect(workPhasesFailures(output, { ...ESTIMATE_FACTS, offer: null })).toEqual([]);
  });
});
