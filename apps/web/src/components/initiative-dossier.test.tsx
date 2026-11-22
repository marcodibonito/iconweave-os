import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  DEMO_DOSSIER_BAD,
  DEMO_DOSSIER_DONE,
  DEMO_DOSSIER_ENTRY_FINDING_ID,
  DEMO_DOSSIER_FACTS,
  DEMO_DOSSIER_INITIATIVE_ID,
  DEMO_DOSSIER_OUTPUT,
  DEMO_DOSSIER_PREFLIGHT_CLOSED,
} from '../app/anteprima-stile/dossier-preview-data';
import { MARKET_DEMAND_NOTE } from '../lib/initiative-dossier-labels';
import { ReportFacts, ReportPreflight, ReportText } from './agent-reports';
import { InitiativeDossierText } from './initiative-dossier';

// Il dossier è testo di un modello: si mostra solo come testo semplice, con le fonti come rimandi presi dai dati inviati
// (mai dal modello), le alternative con «non procedere» per prima, le avvertenze fisse e i controlli.
const HOSTILE = '<script>alert(1)</script> <a href="https://esempio.invalid/x">clic</a> https://esempio.invalid/y';
const hrefs = (html: string): string[] => [...html.matchAll(/href="([^"]*)"/g)].map((match) => match[1] ?? '');
const decode = (html: string): string => html.replaceAll('&#x27;', '’').replaceAll('&amp;', '&');

describe('dossier dell’iniziativa come testo semplice', () => {
  it('nessun testo del modello diventa markup né collegamento', () => {
    const output = {
      ...DEMO_DOSSIER_OUTPUT,
      summary: HOSTILE,
      problem: HOSTILE,
      facts: [{ text: HOSTILE, sources: [HOSTILE.slice(0, 10)] }],
      inferences: [{ text: HOSTILE, basedOn: ['E1'] }],
      hypotheses: [{ text: HOSTILE, howToTest: HOSTILE }],
      limits: [HOSTILE],
      alternatives: DEMO_DOSSIER_OUTPUT.alternatives.map((alternative) => ({ ...alternative, title: HOSTILE, pros: [HOSTILE] })),
      evidenceToGather: [HOSTILE],
      questions: [HOSTILE],
    };
    const html = renderToStaticMarkup(<InitiativeDossierText output={output} />);
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<a ');
    expect(html).toContain('&lt;script&gt;');
    // Con i dati inviati gli unici collegamenti sono le fonti conosciute, verso la scheda dell'iniziativa.
    const withInput = renderToStaticMarkup(<InitiativeDossierText output={output} input={DEMO_DOSSIER_FACTS} />);
    expect(hrefs(withInput)).toEqual([`/iniziative/${DEMO_DOSSIER_INITIATIVE_ID}#evidenza-1`]);
  });

  it('avvertenze fisse, fonti come rimandi alle evidenze e alle voci del diario, «non procedere» per primo', () => {
    const html = renderToStaticMarkup(
      <InitiativeDossierText output={DEMO_DOSSIER_OUTPUT} checks={DEMO_DOSSIER_DONE.checks} input={DEMO_DOSSIER_FACTS} onInitiativePage />,
    );
    const text = decode(html);
    expect(text).toContain(MARKET_DEMAND_NOTE.replaceAll('’', '’'));
    expect(text).toContain('scritto da un modello');
    expect(hrefs(html)).toEqual(['#evidenza-1', `#voce-${DEMO_DOSSIER_ENTRY_FINDING_ID}`, `#voce-${DEMO_DOSSIER_ENTRY_FINDING_ID}`]);
    expect(text).toContain('Come provarla');
    const stop = text.indexOf('Non procedere');
    expect(stop).toBeGreaterThan(-1);
    expect(stop).toBeLessThan(text.indexOf('Procedere</span>'));
    expect(html).toContain('dossier-stop');
    expect(text).toContain('Controlli superati');
    // Altrove (scheda del rapporto) i rimandi portano alla scheda dell'iniziativa.
    const elsewhere = renderToStaticMarkup(<InitiativeDossierText output={DEMO_DOSSIER_OUTPUT} input={DEMO_DOSSIER_FACTS} />);
    expect(hrefs(elsewhere)[0]).toBe(`/iniziative/${DEMO_DOSSIER_INITIATIVE_ID}#evidenza-1`);
  });

  it('errori gravi e avviso: fonte sconosciuta come testo, riassunto dei controlli', () => {
    const output = DEMO_DOSSIER_BAD.output;
    if (!output) throw new Error('demo senza risposta');
    const html = decode(renderToStaticMarkup(<ReportText output={output} report={DEMO_DOSSIER_BAD} />));
    expect(html).toContain('Errori gravi:');
    expect(html).toContain('F9: non è nei dati inviati');
    expect(html).toContain('fonti sconosciute');
    expect(html).toContain('non è affidabile');
  });

  it('verifica preventiva spenta su un’iniziativa conclusa; dati inviati con le etichette', () => {
    const preflight = decode(renderToStaticMarkup(<ReportPreflight preflight={DEMO_DOSSIER_PREFLIGHT_CLOSED} />));
    expect(preflight).toMatch(/conclusa/);
    const facts = decode(renderToStaticMarkup(<ReportFacts input={DEMO_DOSSIER_FACTS as unknown as Record<string, unknown>} inputHash={null} taskKey="rnd.initiative_dossier" />));
    expect(facts).toContain('Regola di arresto');
    expect(facts).toContain('Spese dal diario (solo totali)');
  });
});
