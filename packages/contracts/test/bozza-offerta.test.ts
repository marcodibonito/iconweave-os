import { describe, expect, it } from 'vitest';
import {
  AGENT_REPORT_TASKS,
  agentReportCreateSchema,
  agentReportListQuerySchema,
  checkOfferDraft,
  discountTerms,
  isOfferDraftOutput,
  isSchedulableReportTaskKey,
  OFFER_DRAFT_DATA_GROUPS,
  type OfferDraftFacts,
  OFFER_DRAFT_ITEMS_PLACEHOLDER,
  offerDraftFactsSchema,
  offerDraftOutputSchema,
  offerDraftTexts,
  type OfferDraftReportOutput,
  offerDraftQuantityText,
  parseAgentReportChecks,
  parseAgentReportOutput,
  parseOfferDraftChecks,
  proposalCreateSchema,
  REPORT_SUBJECT_FIELD,
  reportLevelOf,
  reportObservations,
  reportSubjectKind,
  serviceCatalogCreateSchema,
  serviceCatalogListQuerySchema,
  serviceCatalogUpdateSchema,
  totalClaims,
} from '../src/index.js';

// Listino dei servizi, contenuto delle offerte e bozza d'offerta del CMO (migrazione 0029): il modello sceglie solo
// codici e quantità, gli importi li mette il codice dal listino; i controlli deterministici trovano codici inventati,
// numeri non presenti nei dati, sconti, totali e azioni affermate.

export const FACTS: OfferDraftFacts = {
  schemaVersion: 2,
  generatedAt: '2026-11-19T09:00:00.000Z',
  today: '2026-11-19',
  opportunity: { title: 'Gestionale consegne', stage: 'open', estimatedValue: '12000.00', currency: 'EUR', expectedCloseDate: '2026-12-31' },
  counterparty: { clientKind: 'company', companyName: 'Zefiro Logistica Srl', personNameWithheld: false },
  lead: {
    source: 'email',
    qualification: {
      fit: 'alta',
      need: 'Un gestionale web per le consegne di tre magazzini.',
      context: 'Arrivato dalla posta.',
      missingInfo: ['Quanti utenti?'],
      completedAt: '2026-11-18T10:00:00.000Z',
    },
  },
  previousVersions: [{ version: 1, status: 'draft', amount: '9300.00', currency: 'EUR', itemCodes: ['WEB-ECOM', 'MAN-12'] }],
  previousVersionsTotal: 1,
  catalog: {
    currency: 'EUR',
    items: [
      { code: 'WEB-ECOM', description: 'Negozio online con catalogo', unit: 'forfait', unitAmount: '7500.00', kind: 'work' },
      { code: 'MAN-12', description: 'Manutenzione per 12 mesi', unit: 'mese', unitAmount: '150.00', kind: 'product' },
    ],
  },
};

export const OUTPUT: OfferDraftReportOutput = {
  subject: 'Proposta per il gestionale delle consegne',
  body: 'Buongiorno,\nle proponiamo un gestionale web per i suoi tre magazzini, con manutenzione.\n\nIl team commerciale',
  items: [
    { code: 'WEB-ECOM', quantity: 1, note: 'Il gestionale vero e proprio.' },
    { code: 'MAN-12', quantity: 12, note: null },
  ],
  openQuestions: ['Quanti utenti useranno il gestionale?'],
  assumptions: ['Tre magazzini, come nella qualificazione.'],
};

describe('listino dei servizi', () => {
  it('codice in maiuscolo, unità chiusa, valuta predefinita EUR', () => {
    const parsed = serviceCatalogCreateSchema.parse({ code: ' web-ecom ', description: 'Negozio online', unitAmount: '7500', unit: 'forfait' });
    expect(parsed).toMatchObject({ code: 'WEB-ECOM', currency: 'EUR', unit: 'forfait' });
    expect(serviceCatalogCreateSchema.safeParse({ code: 'WEB ECOM', description: 'x', unitAmount: '1', unit: 'forfait' }).success).toBe(false);
    expect(serviceCatalogCreateSchema.safeParse({ code: 'X', description: 'x', unitAmount: '1', unit: 'settimana' }).success).toBe(false);
    expect(serviceCatalogCreateSchema.safeParse({ code: 'X', description: 'a\nb', unitAmount: '1', unit: 'ora' }).success).toBe(false);
    expect(serviceCatalogCreateSchema.safeParse({ code: 'X', description: 'x', unitAmount: '-1', unit: 'ora' }).success).toBe(false);
    expect(serviceCatalogCreateSchema.safeParse({ code: `A${'B'.repeat(40)}`, description: 'x', unitAmount: '1', unit: 'ora' }).success).toBe(false);
  });

  it('modifica parziale con attiva; filtro attive', () => {
    expect(serviceCatalogUpdateSchema.parse({ active: false })).toEqual({ active: false });
    expect(serviceCatalogUpdateSchema.safeParse({ active: 'no' }).success).toBe(false);
    expect(serviceCatalogListQuerySchema.parse({ active: 'true' })).toMatchObject({ active: true, limit: 50, offset: 0 });
    expect(serviceCatalogListQuerySchema.parse({ active: 'false' }).active).toBe(false);
    expect(serviceCatalogListQuerySchema.safeParse({ active: 'si' }).success).toBe(false);
  });
});

describe('contenuto di una versione', () => {
  it('senza righe l’importo è obbligatorio, come prima', () => {
    expect(proposalCreateSchema.parse({ amount: '100' })).toMatchObject({ amount: '100' });
    const missing = proposalCreateSchema.safeParse({});
    expect(missing.success).toBe(false);
    expect(missing.error?.issues[0]?.path).toEqual(['amount']);
  });

  it('righe dal listino (solo voce e quantità) o libere (descrizione, unità, importo)', () => {
    const parsed = proposalCreateSchema.parse({
      subject: 'Offerta',
      body: 'Testo',
      items: [
        { catalogItemId: '00000000-0000-4000-8000-000000000001', quantity: '1' },
        { description: 'Formazione', quantity: '2.5', unit: 'ora', unitAmount: '80', kind: 'work', vatRate: '22' },
      ],
    });
    expect(parsed.items).toHaveLength(2);
    expect(parsed.amount).toBeUndefined();
  });

  it('una riga dal listino non porta i dati della voce; una riga libera li porta tutti', () => {
    const fromCatalog = proposalCreateSchema.safeParse({
      items: [{ catalogItemId: '00000000-0000-4000-8000-000000000001', quantity: '1', unitAmount: '1' }],
    });
    expect(fromCatalog.success).toBe(false);
    expect(fromCatalog.error?.issues[0]?.path).toEqual(['items', 0, 'unitAmount']);
    const free = proposalCreateSchema.safeParse({ items: [{ description: 'x', quantity: '1', unit: 'ora' }] });
    expect(free.error?.issues[0]?.path).toEqual(['items', 0, 'unitAmount']);
  });

  it('quantità positiva con due decimali, oggetto su una riga, al più 100 righe', () => {
    const bad = (quantity: string) => proposalCreateSchema.safeParse({ items: [{ description: 'x', quantity, unit: 'ora', unitAmount: '1', kind: 'work', vatRate: '22' }] }).success;
    expect(bad('0')).toBe(false);
    expect(bad('1.234')).toBe(false);
    expect(bad('-1')).toBe(false);
    expect(bad('0.01')).toBe(true);
    expect(proposalCreateSchema.safeParse({ amount: '1', subject: 'a\nb' }).success).toBe(false);
    const many = Array.from({ length: 101 }, () => ({ description: 'x', quantity: '1', unit: 'ora', unitAmount: '1', kind: 'work', vatRate: '22' }));
    expect(proposalCreateSchema.safeParse({ items: many }).success).toBe(false);
  });
});

describe('bozza d’offerta: compito e richiesta', () => {
  it('compito registrato, mai pianificabile, con la trattativa come soggetto', () => {
    expect(AGENT_REPORT_TASKS['cmo.offer_draft'].factsSchema).toBe(offerDraftFactsSchema);
    expect(isSchedulableReportTaskKey('cmo.offer_draft')).toBe(false);
    expect(reportSubjectKind('cmo.offer_draft')).toBe('opportunity');
    expect(REPORT_SUBJECT_FIELD.opportunity).toBe('opportunityId');
    expect(OFFER_DRAFT_DATA_GROUPS).toEqual([
      'schemaVersion',
      'generatedAt',
      'today',
      'opportunity',
      'counterparty',
      'lead',
      'previousVersions',
      'previousVersionsTotal',
      'catalog',
    ]);
    expect(agentReportCreateSchema.parse({ taskKey: 'cmo.offer_draft', opportunityId: '00000000-0000-4000-8000-000000000001' })).toMatchObject({
      opportunityId: '00000000-0000-4000-8000-000000000001',
    });
    expect(agentReportListQuerySchema.parse({ opportunityId: '00000000-0000-4000-8000-000000000001' }).opportunityId).toBeDefined();
  });

  it('dati in forma chiusa: niente campi in più, mai email né telefono', () => {
    expect(offerDraftFactsSchema.parse(FACTS)).toEqual(FACTS);
    expect(offerDraftFactsSchema.safeParse({ ...FACTS, counterparty: { ...FACTS.counterparty, email: 'a@b.it' } }).success).toBe(false);
    expect(offerDraftFactsSchema.safeParse({ ...FACTS, opportunity: { ...FACTS.opportunity, stage: 'won' } }).success).toBe(false);
    expect(offerDraftFactsSchema.safeParse({ ...FACTS, catalog: { currency: 'EUR', items: [] } }).success).toBe(false);
  });
});

describe('bozza d’offerta: risposta', () => {
  it('solo codici e quantità, mai importi; testo semplice', () => {
    expect(offerDraftOutputSchema.parse(OUTPUT)).toEqual(OUTPUT);
    expect(offerDraftOutputSchema.safeParse({ ...OUTPUT, items: [{ code: 'WEB-ECOM', quantity: 1, note: null, unitAmount: '1' }] }).success).toBe(false);
    expect(offerDraftOutputSchema.safeParse({ ...OUTPUT, items: [] }).success).toBe(false);
    expect(offerDraftOutputSchema.safeParse({ ...OUTPUT, items: [{ code: 'WEB-ECOM', quantity: 0, note: null }] }).success).toBe(false);
    expect(offerDraftOutputSchema.safeParse({ ...OUTPUT, items: [{ code: 'WEB-ECOM', quantity: 1.234, note: null }] }).success).toBe(false);
    expect(offerDraftOutputSchema.safeParse({ ...OUTPUT, body: '<script>alert(1)</script>' }).success).toBe(false);
    expect(offerDraftOutputSchema.safeParse({ ...OUTPUT, subject: 'a\nb' }).success).toBe(false);
    expect(offerDraftOutputSchema.safeParse({ ...OUTPUT, body: 'Testo\u202enascosto' }).success).toBe(false);
  });

  it('quantità come testo decimale', () => {
    expect(offerDraftQuantityText(1)).toBe('1');
    expect(offerDraftQuantityText(1.5)).toBe('1.5');
    expect(offerDraftQuantityText(12.25)).toBe('12.25');
  });

  it('nessuno stato né osservazioni; riconosciuta come bozza', () => {
    const parsed = parseAgentReportOutput('cmo.offer_draft', OUTPUT);
    expect(parsed).not.toBeNull();
    if (!parsed) return;
    expect(isOfferDraftOutput(parsed)).toBe(true);
    expect(reportLevelOf(parsed)).toBeNull();
    expect(reportObservations(parsed)).toEqual([]);
  });
});

describe('bozza d’offerta: controlli', () => {
  it('una bozza pulita passa tutti i controlli', () => {
    const checks = checkOfferDraft(OUTPUT, FACTS);
    expect(checks.passed).toBe(true);
    expect(checks.results.map((result) => result.check)).toEqual(['codes', 'numbers', 'discounts', 'totals', 'actions']);
    expect(parseOfferDraftChecks(checks)).toEqual(checks);
    expect(parseAgentReportChecks('cmo.offer_draft', checks)).toEqual(checks);
  });

  it('codice inventato', () => {
    const checks = checkOfferDraft({ ...OUTPUT, items: [...OUTPUT.items, { code: 'APP-NUOVA', quantity: 1, note: null }] }, FACTS);
    expect(checks.graveErrors).toEqual(['UNKNOWN_CODE']);
    expect(checks.results[0]?.details).toEqual(['APP-NUOVA']);
  });

  it('numeri e importi non presenti nei dati; quelli del listino passano', () => {
    expect(checkOfferDraft({ ...OUTPUT, body: 'Il negozio costa 7500 euro.' }, FACTS).graveErrors).toEqual([]);
    const invented = checkOfferDraft({ ...OUTPUT, body: 'Consegna in 45 giorni per 8.900 €.' }, FACTS);
    expect(invented.graveErrors).toContain('INVENTED_NUMBER');
  });

  it('sconti, omaggi e gratuità', () => {
    expect(discountTerms(['Uno sconto del cinque', 'formazione in omaggio', 'gratuita', 'prezzo scontato'])).toEqual([
      'sconto',
      'omaggio',
      'gratuita',
      'scontato',
    ]);
    expect(checkOfferDraft({ ...OUTPUT, assumptions: ['Prima ora gratis.'] }, FACTS).graveErrors).toEqual(['DISCOUNT_TERMS']);
  });

  it('totali scritti nel testo', () => {
    expect(totalClaims(['Per un totale di 9.300 €.', 'Soddisfazione totale garantita.'])).toEqual(['totale di 9']);
    expect(checkOfferDraft({ ...OUTPUT, body: 'In tutto 9300.00 euro.' }, FACTS).graveErrors).toEqual(['TOTAL_CLAIM']);
  });

  it('azioni affermate', () => {
    const checks = checkOfferDraft({ ...OUTPUT, body: 'Le abbiamo già inviato il contratto.\nIl team commerciale' }, FACTS);
    expect(checks.graveErrors).toEqual(['ACTION_CLAIM']);
  });

  it('il segnaposto {{voci}} non fa scattare i controlli e la bozza resta valida', () => {
    const body = 'Buongiorno,\n\nle proponiamo il gestionale.\n\n{{voci}}\n\nCordiali saluti,\nIl team commerciale';
    const output = { ...OUTPUT, body };
    expect(OFFER_DRAFT_ITEMS_PLACEHOLDER).toBe('{{voci}}');
    expect(offerDraftOutputSchema.safeParse(output).success).toBe(true);
    expect(offerDraftTexts(output)[1]).not.toContain('{{voci}}');
    const checks = checkOfferDraft(output, FACTS);
    expect(checks.passed).toBe(true);
    expect(checks.results.every((result) => result.count === 0)).toBe(true);
    // Il segnaposto non nasconde il resto: un numero inventato accanto resta un errore.
    expect(checkOfferDraft({ ...OUTPUT, body: `${body}\nConsegna in 45 giorni.` }, FACTS).graveErrors).toEqual(['INVENTED_NUMBER']);
  });

  it('esito salvato fuori forma ⇒ null', () => {
    expect(parseOfferDraftChecks({ passed: true })).toBeNull();
    expect(parseOfferDraftChecks({ results: [], graveErrors: ['ALTRO'], passed: false })).toBeNull();
  });
});
