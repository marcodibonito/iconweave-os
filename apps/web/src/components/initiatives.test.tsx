import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  DEMO_INITIATIVE_CAPS,
  DEMO_INITIATIVE_COMPLETED,
  DEMO_INITIATIVE_EVALUATING,
  DEMO_INITIATIVES,
} from '../app/anteprima-stile/initiatives-preview-data';
import {
  InitiativeBlockers,
  InitiativeCapsBand,
  InitiativeEvidenceList,
  InitiativeHistory,
  InitiativeReport,
  InitiativeTable,
} from './initiatives';

// Iniziative: tetti in parole con la nota sul CEO, tabella a schede con le etichette, testi del proprietario come testo
// semplice, requisiti, consuntivo e storia.

const render = (node: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(node).replace(/ /g, ' ');

describe('iniziative', () => {
  it('fascia dei tetti: numeri, «proposti» e la nota sul grado A', () => {
    const html = render(<InitiativeCapsBand caps={DEMO_INITIATIVE_CAPS} />);
    expect(html).toContain('Tetti: 0 di 3 iniziative autonome oggi · 2 di 2 di ricerca in corso (proposti)');
    expect(html).toContain('Ricerca al tetto');
    expect(html).toContain('sulle iniziative il CEO è al grado A');
    expect(html).toContain('non va in coda');
  });

  it('tabella a schede: etichette su ogni cella, stato in parole, scaduta e oltre il costo', () => {
    const html = render(<InitiativeTable items={DEMO_INITIATIVES} />);
    expect(html).toContain('ui-card-table');
    for (const label of ['Iniziativa', 'Tipo', 'Stato', 'Scadenza', 'Costo massimo', 'Responsabile', 'Origine']) {
      expect(html).toContain(`data-label="${label}"`);
    }
    expect(html).toContain('In valutazione');
    expect(html).toContain('Scaduta');
    expect(html).toContain('Oltre il costo massimo');
    expect(html).toContain('1.500,00');
    expect(html).toContain(`href="/iniziative/${DEMO_INITIATIVES[0]?.id}"`);
  });

  it('evidenze come testo semplice, con la certezza in parole', () => {
    const html = render(<InitiativeEvidenceList initiative={DEMO_INITIATIVE_COMPLETED} />);
    expect(html).toContain('&lt;b&gt;non è markup&lt;/b&gt;');
    expect(html).not.toContain('<b>');
    expect(html).toContain('Fatto');
    expect(html).toContain('Ipotesi');
  });

  it('requisiti mancanti in parole', () => {
    const html = render(<InitiativeBlockers blockers={DEMO_INITIATIVE_EVALUATING.blockers} title="Per «autorizza» manca:" />);
    expect(html).toContain('almeno tre alternative');
    expect(html).toContain('La scadenza è già passata');
    expect(render(<InitiativeBlockers blockers={[]} title="x" />)).toBe('');
  });

  it('consuntivo e storia', () => {
    const report = render(<InitiativeReport initiative={DEMO_INITIATIVE_COMPLETED} />);
    expect(report).toContain('Obiettivo raggiunto');
    expect(report).toContain('Proseguire, con una decisione nuova');
    expect(report).toContain('il proprietario');
    const history = render(<InitiativeHistory transitions={DEMO_INITIATIVE_COMPLETED.transitions} />);
    expect(history).toContain('Creata come bozza');
    expect(history).toContain('Da «In revisione» a «Conclusa»');
    expect(history).toContain('Motivo: Criterio raggiunto');
  });
});
