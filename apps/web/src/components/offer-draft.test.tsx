import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  DEMO_CATALOG,
  DEMO_CATALOG_HOSTING_ID,
  DEMO_CATALOG_KIND_MISSING,
  DEMO_OFFER_BAD,
  DEMO_OFFER_DONE,
  DEMO_OFFER_OUTPUT,
  DEMO_PROPOSAL,
  DEMO_PROPOSAL_PRODUCTS,
} from '../app/anteprima-stile/reports-preview-data';
import { ProposalItemsEditor } from './proposal-items-editor';
import { ReportText } from './agent-reports';
import { OfferDraftText } from './offer-draft';
import { ProposalContent } from './proposal-content';

// La bozza d'offerta è testo di un modello e il contenuto di una versione può venire da lì: si mostrano solo come testo
// semplice. «Crea la versione dalla bozza» c'è solo quando la bozza si può usare.
const HOSTILE = '<script>alert(1)</script> <a href="https://esempio.invalid/x">clic</a> https://esempio.invalid/y';

describe('bozza d’offerta come testo semplice', () => {
  it('oggetto, testo, note, domande e ipotesi non diventano markup né collegamenti', () => {
    const output = {
      ...DEMO_OFFER_OUTPUT,
      subject: HOSTILE,
      body: HOSTILE,
      items: [{ code: 'WEB-GEST', quantity: 1, note: HOSTILE }],
      openQuestions: [HOSTILE],
      assumptions: [HOSTILE],
    };
    const html = renderToStaticMarkup(<OfferDraftText output={output} />);
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<a ');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('È un testo scritto da un modello');
  });

  it('controlli superati ⇒ «Crea la versione dalla bozza» porta al modulo con la bozza', () => {
    const html = renderToStaticMarkup(<ReportText output={DEMO_OFFER_OUTPUT} report={DEMO_OFFER_DONE} />);
    expect(html).toContain(`href="/crm/trattative/${DEMO_OFFER_DONE.opportunityId}/offerta/nuova?bozza=${DEMO_OFFER_DONE.id}"`);
    expect(html).toContain('WEB-GEST');
  });

  it('errori gravi ⇒ pulsante spento con il motivo, nessun rimando al modulo', () => {
    const html = renderToStaticMarkup(<ReportText output={DEMO_OFFER_BAD.output ?? DEMO_OFFER_OUTPUT} report={DEMO_OFFER_BAD} />);
    expect(html).not.toContain('/offerta/nuova');
    expect(html).toMatch(/<button[^>]*disabled[^>]*>\s*Crea la versione dalla bozza\s*<\/button>/);
    expect(html).toContain('errori gravi');
  });
});

describe('contenuto di una versione', () => {
  it('testo come testo semplice, righe con gli importi dell’API e il totale', () => {
    const html = renderToStaticMarkup(<ProposalContent proposal={{ ...DEMO_PROPOSAL, subject: HOSTILE, body: HOSTILE }} />);
    expect(html).not.toContain('<script');
    expect(html).not.toContain('href="https://esempio.invalid');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('1.440,00');
    expect(html).toContain('10.440,00');
    expect(html).toContain('Lavoro');
    expect(html).toContain('Prodotto');
    expect(html).toContain('12 mesi');
  });

  it('versione senza contenuto (prima della 0029) ⇒ niente', () => {
    expect(renderToStaticMarkup(<ProposalContent proposal={{ ...DEMO_PROPOSAL, subject: null, body: null, items: [] }} />)).toBe('');
  });

  it('tipo di ogni riga (0032): ripreso dal listino e da indicare detti in parole', () => {
    const html = renderToStaticMarkup(<ProposalContent proposal={DEMO_PROPOSAL_PRODUCTS} />);
    expect(html).toContain('Da indicare');
    expect(html).toContain('Da indicare nel listino');
    expect(html).toContain('Ripreso dal listino');
  });
});

describe('righe della nuova versione: tipo (0032)', () => {
  it('righe dal listino: tipo in sola lettura, «da indicare» detto; nessun campo del tipo da inviare', () => {
    const html = renderToStaticMarkup(
      <ProposalItemsEditor
        catalog={[...DEMO_CATALOG, DEMO_CATALOG_KIND_MISSING]}
        currency="EUR"
        initialRows={[
          { catalogItemId: DEMO_CATALOG_HOSTING_ID, quantity: '12' },
          { catalogItemId: DEMO_CATALOG_KIND_MISSING.id, quantity: '1' },
        ]}
      />,
    );
    expect(html).toContain('Tipo: prodotto (dal listino)');
    expect(html).toContain('Tipo da indicare nel listino');
    expect(html).not.toContain('name="items.0.kind"');
  });
});
