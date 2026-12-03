import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DEMO_GO_NO_GO_CHANGED, DEMO_GO_NO_GO_MIXED, DEMO_GO_NO_GO_NONE } from '../app/anteprima-stile/go-no-go-preview-data';
import { GoNoGoDocument, GoNoGoGatesTable, GoNoGoItemsTable } from './go-no-go';

// Dossier del Go/No-Go: avvertenza fissa, gate con l'ultimo verbale e le evidenze cambiate, voci con lo stato in parole
// e le evidenze come rimandi, tabelle a schede con le etichette, stampabile; nessuna parola di verdetto del sistema.

/** Le decisioni del proprietario («Go con perimetro limitato», «No-Go») sono sue, non del sistema: si tolgono prima. */
const withoutOwnerDecisions = (html: string) => html.replaceAll('Go/No-Go', '').replaceAll('Go con perimetro limitato', '').replaceAll('No-Go', '');

describe('dossier del Go/No-Go', () => {
  it('nessun verbale: tutti i gate «Nessun verbale», che cosa manca, stampabile', () => {
    const html = renderToStaticMarkup(<GoNoGoDocument dossier={DEMO_GO_NO_GO_NONE} />);
    expect(html).toContain('gate-document');
    expect(html).toContain('Stampa il dossier');
    expect(html).toContain('la decisione è tua, con un verbale per ciascun gate');
    expect(html).toContain('Gate senza verbale');
    expect(html.match(/Nessun verbale/g)?.length).toBeGreaterThanOrEqual(5);
    expect(html).toContain('Non misurata dal sistema');
    expect(html).toContain('Nessuna: da descrivere nel verbale.');
    expect(html).toContain('href="/impostazioni/gate/G2"');
    expect(html).toContain('href="/posta/inviate?origine=proposal"');
  });

  it('verbali misti: decisione del proprietario, revisione scaduta in parole, attestazioni dette', () => {
    const html = renderToStaticMarkup(<GoNoGoDocument dossier={DEMO_GO_NO_GO_MIXED} />);
    expect(html).toContain('Revisione scaduta');
    expect(html).toContain('href="/impostazioni/gate/G1/verbali/00000000-0000-4000-8000-000000000101"');
    expect(html).toContain('Attestata nell’ultimo verbale');
    expect(html).toContain('Non ancora attestata');
    expect(html).toContain('Esiti uguali al verbale');
  });

  it('evidenze cambiate dopo il verbale: prima e adesso in parole, impronta che non torna detta', () => {
    const html = renderToStaticMarkup(<GoNoGoGatesTable gates={DEMO_GO_NO_GO_CHANGED.gates} />);
    expect(html).toContain('Esiti cambiati dopo il verbale');
    expect(html).toContain('Registro senza esiti incerti vecchi: dato presente → dato assente');
    expect(html).toContain('evidenza non presente');
    expect(html).toContain('è diversa da quella del verbale');
    expect(html).toContain('go-no-go-row-alert');
  });

  it('tabelle a schede: etichette per ogni cella', () => {
    const html = renderToStaticMarkup(<GoNoGoItemsTable items={DEMO_GO_NO_GO_NONE.checklist} caption="x" firstColumn="Voce" />);
    expect(html).toContain('ui-card-table');
    for (const label of ['Voce', 'Stato', 'Evidenze collegate']) expect(html).toContain(`data-label="${label}"`);
    const gates = renderToStaticMarkup(<GoNoGoGatesTable gates={DEMO_GO_NO_GO_NONE.gates} />);
    for (const label of ['Gate', 'Evidenze di oggi', 'Ultimo verbale', 'Revisione', 'Dopo il verbale']) expect(gates).toContain(`data-label="${label}"`);
  });

  it('nessuna parola di verdetto del sistema in nessun caso', () => {
    for (const dossier of [DEMO_GO_NO_GO_NONE, DEMO_GO_NO_GO_MIXED, DEMO_GO_NO_GO_CHANGED]) {
      const html = withoutOwnerDecisions(renderToStaticMarkup(<GoNoGoDocument dossier={dossier} />));
      expect(html).not.toMatch(/superat|promoss|\bpass|pronto per il rilascio|\bpront[oaie]\b/i);
      expect(html).not.toMatch(/\bGo\b/);
    }
  });
});
