import { offerDraftFactsSchema, offerDraftOutputSchema, parseOfferDraftChecks } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import { DEMO_CATALOG, DEMO_OFFER_BAD_OUTPUT, DEMO_OFFER_FACTS, DEMO_OFFER_OUTPUT as DEMO_OFFER_OUTPUT_FOR_TEST, DEMO_CATALOG_HOSTING_ID, DEMO_CATALOG_TRAINING_ID, DEMO_CATALOG_WEB_ID, DEMO_OFFER_BAD, DEMO_OFFER_DONE, DEMO_OPPORTUNITY_ID } from '../app/anteprima-stile/reports-preview-data';
import { type CatalogChoice, newProposalHref, PROPOSAL_BODY_HINT, offerChecksSummary, offerDraftOffer, offerDraftUse, offerFactsSentence } from './offer-draft-labels';

// La bozza del CMO si usa solo dopo la nuova verifica della pagina: completata, della stessa trattativa, controlli
// superati, voci ancora attive nella valuta. Le righe portano voce e quantità, mai un importo del modello.
const CATALOG: CatalogChoice[] = DEMO_CATALOG.map((item) => ({ ...item }));

describe('uso della bozza d’offerta', () => {
  it('bozza buona ⇒ oggetto, testo e righe con la voce del listino e la quantità, senza importi', () => {
    const use = offerDraftUse(DEMO_OFFER_DONE, DEMO_OPPORTUNITY_ID, CATALOG, 'EUR');
    expect(use.usable).toBe(true);
    if (!use.usable) return;
    expect(use.subject).toBe(DEMO_OFFER_DONE.output && 'subject' in DEMO_OFFER_DONE.output ? DEMO_OFFER_DONE.output.subject : '');
    // Il testo passa com'è, segnaposto {{voci}} compreso: all'invio il codice ci mette le voci.
    expect(use.body).toBe(DEMO_OFFER_OUTPUT_FOR_TEST.body);
    expect(use.body.split('\n')).toContain('{{voci}}');
    expect(use.rows).toEqual([
      { catalogItemId: DEMO_CATALOG_WEB_ID, quantity: '1' },
      { catalogItemId: DEMO_CATALOG_HOSTING_ID, quantity: '12' },
      { catalogItemId: DEMO_CATALOG_TRAINING_ID, quantity: '8' },
    ]);
    for (const row of use.rows) expect(Object.keys(row).sort()).toEqual(['catalogItemId', 'quantity']);
  });

  it('altra trattativa, non completata, altro compito o assente ⇒ non si usa, con il motivo', () => {
    expect(offerDraftUse(DEMO_OFFER_DONE, '00000000-0000-4000-8000-0000000000ff', CATALOG, 'EUR')).toEqual({ usable: false, reason: 'La bozza è di un’altra trattativa.' });
    expect(offerDraftUse({ ...DEMO_OFFER_DONE, status: 'running', output: null }, DEMO_OPPORTUNITY_ID, CATALOG, 'EUR').usable).toBe(false);
    expect(offerDraftUse({ ...DEMO_OFFER_DONE, taskKey: 'cmo.lead_qualification' }, DEMO_OPPORTUNITY_ID, CATALOG, 'EUR').usable).toBe(false);
    expect(offerDraftUse(null, DEMO_OPPORTUNITY_ID, CATALOG, 'EUR').usable).toBe(false);
  });

  it('controlli assenti o con errori gravi ⇒ non si usa', () => {
    expect(offerDraftUse({ ...DEMO_OFFER_DONE, checks: null }, DEMO_OPPORTUNITY_ID, CATALOG, 'EUR')).toMatchObject({ usable: false, reason: expect.stringContaining('Mancano i controlli') });
    const bad = offerDraftUse(DEMO_OFFER_BAD, DEMO_OPPORTUNITY_ID, CATALOG, 'EUR');
    expect(bad.usable).toBe(false);
    if (!bad.usable) expect(bad.reason).toContain('errori gravi');
  });

  it('voce senza aliquota IVA nel listino (migrazione 0035) ⇒ non si usa, con il codice e il rimedio', () => {
    const withoutVat = CATALOG.map((item) => (item.code === 'HOST-M' ? { ...item, vatRate: null, vatNature: null } : item));
    const use = offerDraftUse(DEMO_OFFER_DONE, DEMO_OPPORTUNITY_ID, withoutVat, 'EUR');
    expect(use).toEqual({ usable: false, reason: 'La voce HOST-M non ha ancora l’aliquota IVA nel listino: indicala nel listino, poi usa la bozza.' });
    // Con l'aliquota le righe restano solo voce e quantità: IVA e sconto li mette il sistema (sconto 0).
    const ok = offerDraftUse(DEMO_OFFER_DONE, DEMO_OPPORTUNITY_ID, CATALOG, 'EUR');
    if (ok.usable) for (const row of ok.rows) expect(row).not.toHaveProperty('discountPercent');
  });

  it('voce disattivata o in altra valuta dopo la bozza ⇒ non si usa, con il codice', () => {
    const inactive = CATALOG.map((item) => (item.code === 'HOST-M' ? { ...item, active: false } : item));
    const use = offerDraftUse(DEMO_OFFER_DONE, DEMO_OPPORTUNITY_ID, inactive, 'EUR');
    expect(use).toMatchObject({ usable: false, reason: expect.stringContaining('HOST-M') });
    expect(offerDraftUse(DEMO_OFFER_DONE, DEMO_OPPORTUNITY_ID, CATALOG, 'CHF').usable).toBe(false);
  });

  it('«Crea la versione dalla bozza»: offerto solo con i controlli superati, rimando con la bozza', () => {
    expect(offerDraftOffer(DEMO_OFFER_DONE, DEMO_OPPORTUNITY_ID)).toEqual({ usable: true });
    expect(offerDraftOffer(DEMO_OFFER_BAD, DEMO_OPPORTUNITY_ID).usable).toBe(false);
    expect(newProposalHref(DEMO_OPPORTUNITY_ID, DEMO_OFFER_DONE.id)).toBe(`/crm/trattative/${DEMO_OPPORTUNITY_ID}/offerta/nuova?bozza=${DEMO_OFFER_DONE.id}`);
    expect(newProposalHref(DEMO_OPPORTUNITY_ID)).toBe(`/crm/trattative/${DEMO_OPPORTUNITY_ID}/offerta/nuova`);
  });

  it('riassunto dei controlli e dati in parole', () => {
    expect(offerChecksSummary(null).label).toBeTruthy();
    expect(offerChecksSummary({ passed: true, graveErrors: [] }).tone).not.toBe(offerChecksSummary({ passed: false, graveErrors: ['UNKNOWN_CODE'] }).tone);
    expect(offerFactsSentence(DEMO_OFFER_DONE.input)).not.toBe('');
  });
});

describe('dati dimostrativi della bozza', () => {
  it('passano gli schemi dei contratti; la bozza buona supera i controlli, quella cattiva no', () => {
    expect(offerDraftFactsSchema.safeParse(DEMO_OFFER_FACTS).success).toBe(true);
    expect(offerDraftOutputSchema.safeParse(DEMO_OFFER_OUTPUT_FOR_TEST).success).toBe(true);
    expect(offerDraftOutputSchema.safeParse(DEMO_OFFER_BAD_OUTPUT).success).toBe(true);
    expect(parseOfferDraftChecks(DEMO_OFFER_DONE.checks)?.passed).toBe(true);
    expect(parseOfferDraftChecks(DEMO_OFFER_BAD.checks)?.graveErrors).toEqual(expect.arrayContaining(['UNKNOWN_CODE', 'DISCOUNT_TERMS', 'ACTION_CLAIM']));
  });
});

describe('aiuto del testo della versione', () => {
  it('spiega il segnaposto e la regola senza segnaposto', () => {
    expect(PROPOSAL_BODY_HINT).toContain('{{voci}}');
    expect(PROPOSAL_BODY_HINT).toContain('una volta su una riga sua');
    expect(PROPOSAL_BODY_HINT).toContain('al più 3 righe e 120 caratteri');
    expect(PROPOSAL_BODY_HINT).toContain('altrimenti in fondo');
  });
});
