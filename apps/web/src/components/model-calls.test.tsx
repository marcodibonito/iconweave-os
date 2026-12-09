import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DEMO_MODEL_CALL_TASKS, DEMO_MODEL_CALLS } from '../app/anteprima-stile/model-calls-preview-data';
import { ModelCallsTable } from './models';

// Registro delle chiamate (puntata 76): «Attribuita a» con il rimando al rapporto o al confronto, «Nessuno» in evidenza,
// forma a schede secondo il riquadro.

describe('registro delle chiamate: a chi appartengono', () => {
  const html = renderToStaticMarkup(<ModelCallsTable rows={DEMO_MODEL_CALLS} taskLabels={DEMO_MODEL_CALL_TASKS} />);

  it('rapporto e confronto con il loro rimando; «Nessuno» senza rimando e con la riga in evidenza', () => {
    expect(html).toContain('href="/rapporti/00000000-0000-4000-8000-000000000711"');
    expect(html).toContain('href="/impostazioni/modelli/confronto/00000000-0000-4000-8000-000000000721"');
    expect(html).toContain('>Confronto tra modelli</a>');
    expect(html).toContain('>Nessuno</span>');
    expect([...html.matchAll(/class="calls-row-unattributed"/g)]).toHaveLength(2);
  });

  it('colonna con l’etichetta per la forma a schede e riquadro a schede', () => {
    expect(html).toContain('data-label="Attribuita a"');
    expect(html).toContain('class="ui-table-wrap ui-card-table calls-table"');
  });
});
