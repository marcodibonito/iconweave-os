import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  DEMO_CATALOG,
  DEMO_CATALOG_HOSTING_ID,
  DEMO_CATALOG_EXEMPT,
  DEMO_CATALOG_KIND_MISSING,
  DEMO_OFFER_BAD,
  DEMO_OFFER_DONE,
  DEMO_OFFER_OUTPUT,
  DEMO_PROPOSAL,
  DEMO_PROPOSAL_DISCOUNT,
  DEMO_PROPOSAL_PRODUCTS,
} from '../app/anteprima-stile/reports-preview-data';
import { ProposalItemsEditor } from './proposal-items-editor';
import { ReportText } from './agent-reports';
import { OfferDraftText } from './offer-draft';
import { discountText, ProposalContent } from './proposal-content';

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

describe('IVA e sconti nella versione (migrazione 0035)', () => {
  it('righe con sconto, aliquota e imponibile dell’API; riepilogo per aliquota e totale; ogni cella ha la sua etichetta', () => {
    const html = renderToStaticMarkup(<ProposalContent proposal={DEMO_PROPOSAL_DISCOUNT} />);
    expect(html).toContain('>Sconto<');
    expect(html).toContain('10%');
    expect(html).toContain('12,5%');
    expect(html).toContain('0% · N4');
    expect(html).toContain('7.650,00');
    expect(html).toContain('prima dello sconto');
    expect(html).toContain('IVA 22% su');
    expect(html).toContain('IVA 4% su');
    expect(html).toContain('Operazione senza IVA, natura N4');
    expect(html).toContain('1.689,00');
    expect(html).toContain('10.189,00');
    const cells = html.match(/<td\b[^>]*>/g) ?? [];
    expect(cells.length).toBeGreaterThan(0);
    for (const cell of cells) expect(cell).toContain('data-label=');
  });

  it('senza sconti niente colonna «Sconto»; versione precedente ⇒ «IVA non indicata (versione precedente)»', () => {
    const plain = renderToStaticMarkup(<ProposalContent proposal={DEMO_PROPOSAL} />);
    expect(plain).not.toContain('>Sconto<');
    expect(plain).toContain('12.736,80');
    const legacy = renderToStaticMarkup(<ProposalContent proposal={DEMO_PROPOSAL_PRODUCTS} />);
    expect(legacy).toContain('IVA non indicata (versione precedente)');
    expect(legacy).not.toContain('>Totale<');
  });

  it('tabella leggibile in un riquadro stretto: contenitore a schede, voce senza spezzare le parole, «prima dello sconto» su una riga sua', () => {
    const html = renderToStaticMarkup(<ProposalContent proposal={DEMO_PROPOSAL_DISCOUNT} />);
    expect(html).toContain('class="ui-table-wrap ui-card-table"');
    expect(html).toContain('<td class="ui-cell-item" data-label="Voce">');
    expect(html).not.toContain('ui-break');
    expect(html).toMatch(/<span class="ui-item-detail ui-cell-detail">prima dello sconto 8\.500,00\s€<\/span>/u);
    expect(html).not.toContain('(prima dello sconto');
    // Nella forma a schede la cella è una griglia etichetta | valore: il contenuto è un solo elemento o solo testo
    const cells = html.match(/<td\b[^>]*>[\s\S]*?<\/td>/g) ?? [];
    for (const cell of cells) expect(cell.replace(/^<td\b[^>]*>|<\/td>$/g, '')).toMatch(/^(<(\w+)\b[\s\S]*<\/\2>|[^<]*)$/);
  });

  it('globals.css: contenitore e forma a schede della tabella delle righe e del margine', () => {
    const css = readFileSync(fileURLToPath(new URL('../app/globals.css', import.meta.url)), 'utf8');
    expect(css).toContain('.ui-card-table { container: card-table / inline-size; }');
    expect(css).toMatch(/@container card-table \(max-width: \d+(\.\d+)?rem\) \{[\s\S]*?\.ui-card-table \.ui-table td::before \{ content: attr\(data-label\)/);
    expect(css).toMatch(/\.ui-table \.ui-cell-item \{ min-width: 12rem; overflow-wrap: break-word; \}/);
    expect(css).toContain('.ui-cell-detail { display: block;');
  });

  it('sconto in parole', () => {
    expect(discountText('0.00')).toBeNull();
    expect(discountText('10.00')).toBe('10%');
    expect(discountText('12.50')).toBe('12,5%');
    expect(discountText('100.00')).toBe('100%');
    expect(discountText('0.25')).toBe('0,25%');
  });

  it('righe della nuova versione: aliquota della voce in sola lettura, sconto per riga, IVA da indicare detta', () => {
    const html = renderToStaticMarkup(
      <ProposalItemsEditor
        catalog={[...DEMO_CATALOG, DEMO_CATALOG_EXEMPT, DEMO_CATALOG_KIND_MISSING]}
        currency="EUR"
        initialRows={[
          { catalogItemId: DEMO_CATALOG_HOSTING_ID, quantity: '12' },
          { catalogItemId: DEMO_CATALOG_EXEMPT.id, quantity: '2' },
          { catalogItemId: DEMO_CATALOG_KIND_MISSING.id, quantity: '1' },
        ]}
      />,
    );
    expect(html).toContain('IVA 22% (dal listino)');
    expect(html).toContain('Operazione senza IVA, natura N4 (Esenti) (dal listino)');
    expect(html).toContain('Aliquota IVA da indicare nel listino');
    expect(html).toContain('name="items.0.discountPercent"');
    expect(html).not.toContain('name="items.0.vatRate"');
    expect(html).toContain('IVA non calcolabile');
    expect(html).toContain('Imponibile di riga:');
    expect(html).not.toContain('Importo di riga:');
  });
});
