import { offerEstimateFactsSchema, offerEstimateOutputSchema, parseOfferEstimateChecks } from '@iconweave/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  DEMO_ESTIMATE_BAD,
  DEMO_ESTIMATE_DONE,
  DEMO_ESTIMATE_FACTS,
  DEMO_ESTIMATE_OUTPUT,
  DEMO_MARGIN_BELOW,
  DEMO_MARGIN_KINDS,
  DEMO_MARGIN_NO_COST,
} from '../app/anteprima-stile/reports-preview-data';
import { ReportText } from './agent-reports';
import { OfferEstimateText } from './offer-estimate';
import { OpportunityMarginView } from './opportunity-margin';

// La stima del CTO è testo di un modello: si mostra solo come testo semplice, con la tabella delle fasi e i controlli. Il
// margine si mostra come lo dà l'API, con il motivo quando non si calcola e il rimando al costo interno.
const HOSTILE = '<script>alert(1)</script> <a href="https://esempio.invalid/x">clic</a> https://esempio.invalid/y';

describe('stima del CTO come testo semplice', () => {
  it('i dati e la risposta dimostrativi passano gli schemi dei contratti', () => {
    expect(offerEstimateFactsSchema.safeParse(DEMO_ESTIMATE_FACTS).success).toBe(true);
    expect(offerEstimateOutputSchema.safeParse(DEMO_ESTIMATE_OUTPUT).success).toBe(true);
    expect(parseOfferEstimateChecks(DEMO_ESTIMATE_DONE.checks)?.passed).toBe(true);
    expect(parseOfferEstimateChecks(DEMO_ESTIMATE_BAD.checks)?.graveErrors).toEqual(['AMOUNT_CLAIM', 'INVENTED_NUMBER', 'DAYS_OUT_OF_RANGE', 'ACTION_CLAIM']);
  });

  it('soluzione, fasi, dipendenze, rischi e ipotesi non diventano markup né collegamenti', () => {
    const output = {
      ...DEMO_ESTIMATE_OUTPUT,
      solution: HOSTILE,
      phases: [{ name: HOSTILE, daysMin: 1, daysMax: 2.5, notes: HOSTILE }],
      dependencies: [HOSTILE],
      risks: [{ text: HOSTILE, impact: 'alto' as const }],
      assumptions: [HOSTILE],
    };
    const html = renderToStaticMarkup(<OfferEstimateText output={output} />);
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<a ');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('È un testo scritto da un modello');
    expect(html).toContain('2,5');
  });

  it('tabella delle fasi con la somma in mezze giornate esatte, confidenza in parole', () => {
    const html = renderToStaticMarkup(<ReportText output={DEMO_ESTIMATE_OUTPUT} report={DEMO_ESTIMATE_DONE} />);
    expect(html).toContain('Somma delle fasi');
    expect(html).toContain('15,5');
    expect(html).toContain('Confidenza media');
    expect(html).toContain('Controlli superati');
  });

  it('errori gravi ⇒ riassunto in parole e la stima non entra nel margine', () => {
    const html = renderToStaticMarkup(<ReportText output={DEMO_ESTIMATE_BAD.output ?? DEMO_ESTIMATE_OUTPUT} report={DEMO_ESTIMATE_BAD} />);
    expect(html).toContain('Errori gravi: importi scritti nel testo, numeri inventati, giornate fuori misura, azioni affermate');
    expect(html).toContain('non entra nel calcolo del margine');
  });
});

describe('margine della trattativa', () => {
  it('costo non dichiarato ⇒ motivo con il rimando, nessun numero inventato', () => {
    const html = renderToStaticMarkup(<OpportunityMarginView margin={DEMO_MARGIN_NO_COST} />);
    expect(html).toContain('Costo giornaliero non dichiarato');
    expect(html).toContain('href="/amministrazione/costo-interno"');
    expect(html).not.toContain('0,0%');
  });

  it('sotto la soglia ⇒ importi e percentuali come arrivano, avviso della stima scartata', () => {
    const html = renderToStaticMarkup(<OpportunityMarginView margin={DEMO_MARGIN_BELOW} />);
    expect(html).toContain('2.800,00');
    expect(html).toContain('31,1%');
    expect(html).toContain('55,6%');
    expect(html).toContain('Sotto la soglia');
    expect(html).toContain('non è usata');
  });

  it('tipo delle voci (0032): totale lavoro e prodotti, motivi nuovi, versione calcolata sul totale', () => {
    const html = renderToStaticMarkup(<OpportunityMarginView margin={DEMO_MARGIN_KINDS} />);
    expect(html).toContain('>Lavoro<');
    expect(html).toContain('>Prodotti<');
    expect(html).toContain('9.000,00');
    expect(html).toContain('restano fuori dal confronto');
    expect(html).toContain('Solo prodotti');
    expect(html).toContain('Righe senza tipo');
    expect(html).toContain('1 riga senza tipo');
    expect(html).toContain('calcolato sul totale');
  });

  it('tabella del margine: contenitore a schede, importi in ui-num, dettagli su una riga loro, ogni cella con un solo elemento', () => {
    const html = renderToStaticMarkup(<OpportunityMarginView margin={DEMO_MARGIN_KINDS} />);
    expect(html).toContain('class="ui-table-wrap ui-card-table"');
    expect(html).not.toContain('class="num"');
    expect(html).toContain('<span class="ui-item-detail ui-cell-detail">1 riga senza tipo.</span>');
    const cells = html.match(/<td\b[^>]*>[\s\S]*?<\/td>/g) ?? [];
    expect(cells.length).toBeGreaterThan(0);
    for (const cell of cells) {
      expect(cell).toContain('data-label=');
      expect(cell.replace(/^<td\b[^>]*>|<\/td>$/g, '').replace(/<span class="sr-only">[\s\S]*?<\/span>$/, '')).toMatch(/^(<(\w+)\b[\s\S]*<\/\2>|[^<]*)$/);
    }
  });
});
