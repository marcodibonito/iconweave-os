import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DEMO_AGENT_BUDGET_VERSIONS, DEMO_AGENT_BUDGETS } from '../app/anteprima-stile/agent-budget-preview-data';
import { AgentBudgetTable, AgentBudgetVersionsTable } from './agent-budget';

// Tabella del tetto per agente: importi come arrivano dall'API, stato in parole accanto alla barra, forma a schede.

describe('tabella del tetto per agente', () => {
  const html = renderToStaticMarkup(<AgentBudgetTable rows={DEMO_AGENT_BUDGETS.agents} />).replace(/ /g, ' ');

  it('i cinque agenti con tetto, speso, prenotato, residuo e stato', () => {
    for (const name of ['CEO', 'CFO', 'CMO', 'CTO', 'R&amp;D']) expect(html).toContain(name);
    expect(html).toContain('Nessun tetto proprio: vale quello generale');
    expect(html).toContain('16,50 € su 20,00 € (82%)');
    expect(html).toContain('Tetto raggiunto: chiamate ferme');
    expect(html).toContain('Fermo: tetto zero');
    expect(html).toContain('−0,20 €');
    expect(html).toContain('Mai impostato');
  });

  it('barra con il segno dell’80% e l’etichetta accessibile; nessuna barra senza tetto proprio', () => {
    expect((html.match(/agent-budget-bar/g) ?? []).length).toBe(4);
    expect(html).toContain('aria-label="CFO: 16,50 € su 20,00 € (82%). Oltre l’80%."');
  });

  it('ogni cella ha la sua etichetta per la forma a schede', () => {
    const cells = html.match(/<td[^>]*>/g) ?? [];
    expect(cells.length).toBe(30);
    for (const cell of cells) expect(cell).toContain('data-label=');
    expect(html).toContain('ui-card-table');
  });

  it('storia: nessun tetto proprio detto in parole, motivo come testo semplice', () => {
    const history = renderToStaticMarkup(<AgentBudgetVersionsTable rows={DEMO_AGENT_BUDGET_VERSIONS} />);
    expect(history).toContain('Versione 2');
    expect(history).toContain('20,00');
    expect(history).toContain('Nessun tetto proprio: vale quello generale');
  });
});
