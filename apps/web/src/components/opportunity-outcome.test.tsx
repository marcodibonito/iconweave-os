import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DEMO_OUTCOME_LOST_UNDATED, DEMO_OUTCOME_SUMMARY, DEMO_OUTCOME_WON } from '../app/anteprima-stile/outcome-preview-data';
import { OpportunityOutcomeView, OutcomeIndicatorsView, OutcomeItemsTable } from './opportunity-outcome';

// Consuntivo e indicatori: numeri come arrivano dall'API, motivi in parole, tabelle con le etichette per il telefono.

describe('consuntivo della trattativa', () => {
  it('vinta: percorso, tempi, costi per compito con il totale, interventi, margine previsto ed effettivo', () => {
    const html = renderToStaticMarkup(<OpportunityOutcomeView outcome={DEMO_OUTCOME_WON} />).replace(/\u00a0/g, ' ');
    expect(html).toContain('12,0 ore');
    expect(html).toContain('4,0 giorni');
    expect(html).toContain('Stima (CTO)');
    expect(html).toContain('0,045 €');
    expect(html).toContain('0,388 €');
    expect(html).toContain('0,30 €');
    expect(html).toContain('9 in tutto');
    expect(html).toContain('da 1.250,00 € (16,7%) a 3.350,00 € (44,7%)');
    expect(html).toContain('href="#stima-cto"');
    expect(html).toContain('Non ancora misurabile');
    expect(html).toContain('non è un ricavo');
    // ogni cella della tabella ha la sua etichetta per la forma a schede
    const cells = html.match(/<td[^>]*>/g) ?? [];
    expect(cells.length).toBeGreaterThan(0);
    for (const cell of cells) expect(cell).toContain('data-label=');
    expect(html).not.toMatch(/ricavi|fatturato/i);
  });

  it('persa senza data: motivi in parole, nessuna tabella dei costi', () => {
    const html = renderToStaticMarkup(<OpportunityOutcomeView outcome={DEMO_OUTCOME_LOST_UNDATED} />);
    expect(html).toContain('data di chiusura non registrata');
    expect(html).toContain('non misurabile: la trattativa non viene da un lead');
    expect(html).toContain('Nessun rapporto degli agenti');
    expect(html).toContain('non calcolato: nessuna versione dell’offerta è stata inviata');
    expect(html).not.toContain('<table');
  });
});

describe('indicatori dell’anno', () => {
  it('dati insufficienti con i casi e la soglia proposta; chiuse senza data spiegate', () => {
    const html = renderToStaticMarkup(<OutcomeIndicatorsView summary={DEMO_OUTCOME_SUMMARY} />);
    expect(html).toContain('Dati insufficienti: 2 casi, ne servono almeno 3 (soglia proposta)');
    expect(html).toContain('soglia proposta, da confermare');
    expect(html).toContain('prima che il sistema registrasse la data di chiusura');
    expect(html).toContain('Addebitato nell’anno 0,388 €');
  });

  it('elenco con il rimando alla scheda, etichette su ogni cella', () => {
    const html = renderToStaticMarkup(<OutcomeItemsTable summary={DEMO_OUTCOME_SUMMARY} />);
    expect(html).toContain(`href="/crm/trattative/${DEMO_OUTCOME_WON.opportunityId}#consuntivo"`);
    expect(html).toContain('16,7% – 44,7%');
    expect(html).toContain('non calcolato: costo giornaliero');
    for (const cell of html.match(/<td[^>]*>/g) ?? []) expect(cell).toContain('data-label=');
    expect(renderToStaticMarkup(<OutcomeItemsTable summary={{ ...DEMO_OUTCOME_SUMMARY, items: [] }} />)).toContain('Nessuna trattativa chiusa');
  });
});

describe('consuntivo: chiamate interrotte (puntata 106)', () => {
  it('dentro l’addebitato, dette a parte per compito e nel totale', () => {
    const html = renderToStaticMarkup(<OpportunityOutcomeView outcome={DEMO_OUTCOME_WON} />).replace(/\u00a0/g, ' ');
    expect([...html.matchAll(/di cui 1 chiamata interrotta, 0,09 € \(tutta la prenotazione\)/g)]).toHaveLength(2);
  });
});
