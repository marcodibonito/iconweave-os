import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DEMO_AGENT_COSTS, DEMO_VERDICT_HISTORY } from '../app/anteprima-stile/agent-cost-preview-data';
import { AgentCostTable, VerdictHistory, VerdictPill } from './agent-cost';

// Tabella del costo degli agenti e giudizio: numeri come arrivano, motivi in parole, etichette per la forma a schede.

describe('tabella del costo degli agenti', () => {
  const html = renderToStaticMarkup(<AgentCostTable costs={DEMO_AGENT_COSTS} />).replace(/ /g, ' ');

  it('dati sufficienti: tassi, costo per accettato, manuale e differenza stimata', () => {
    expect(html).toContain('80,0% (12 su 15)');
    expect(html).toContain('0,20 €');
    expect(html).toContain('6 h');
    expect(html).toContain('19,80 € in meno con l’agente');
    expect(html).toContain('Totale del periodo');
  });

  it('campione insufficiente, riferimento non dichiarato, costo orario non dichiarato: il motivo in parole', () => {
    expect(html).toContain('non calcolato: troppo pochi rapporti giudicati (2 su 2)');
    expect(html).toContain('non calcolata: riferimento manuale non dichiarato');
    expect(html).toContain('non calcolato: costo orario non dichiarato');
    expect(html).toContain('non dichiarato</a>');
    expect(html).toContain('href="/rapporti/costi/riferimento?compito=cmo.lead_qualification"');
  });

  it('ogni cella ha la sua etichetta; mai «risparmio»', () => {
    const cells = html.match(/<td[^>]*>/g) ?? [];
    expect(cells.length).toBeGreaterThan(0);
    for (const cell of cells) expect(cell).toContain('data-label=');
    expect(html).toContain('ui-card-table');
    expect(html).not.toMatch(/risparmi/i);
  });
});

describe('giudizio', () => {
  it('pastiglia e storia con la nota come testo semplice', () => {
    expect(renderToStaticMarkup(<VerdictPill verdict={null} />)).toContain('Non giudicato');
    expect(renderToStaticMarkup(<VerdictPill verdict={DEMO_VERDICT_HISTORY[0] ?? null} />)).toContain('Accettato');
    const history = renderToStaticMarkup(
      <VerdictHistory history={[{ ...(DEMO_VERDICT_HISTORY[1] as (typeof DEMO_VERDICT_HISTORY)[number]), note: '<script>x</script>' }]} />,
    );
    expect(history).toContain('Da rifare');
    expect(history).toContain('&lt;script&gt;');
    expect(renderToStaticMarkup(<VerdictHistory history={[]} />)).toContain('Non ancora giudicato');
  });
});

describe('costo degli agenti: chiamate interrotte (puntata 106)', () => {
  it('dette a parte sotto l’addebitato, solo dove ci sono', () => {
    const html = renderToStaticMarkup(<AgentCostTable costs={DEMO_AGENT_COSTS} />).replace(/\u00a0/g, ' ');
    expect(html).toContain('di cui 1 chiamata interrotta, 0,12 € (tutta la prenotazione)');
    expect([...html.matchAll(/chiamat[ae] interrott[ae]/g)].length).toBeGreaterThan(0);
  });
});
