import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  DEMO_OPINION_CEO,
  DEMO_OPINION_CEO_FACTS,
  DEMO_OPINION_CEO_OUTPUT,
  DEMO_OPINION_CFO_BAD,
  DEMO_OPINION_CMO_OUTPUT,
  DEMO_OPINION_FACTS,
  DEMO_OPINION_INITIATIVE_ID,
  DEMO_OPINION_PREFLIGHT_DENIED,
} from '../app/anteprima-stile/initiative-review-preview-data';
import { OPINION_MODEL_NOTE } from '../lib/initiative-review-labels';
import { ReportPreflight, ReportText } from './agent-reports';
import { InitiativeOpinionText } from './initiative-review';

// I pareri sono testo di un modello: si mostrano solo come testo semplice, con le fonti come rimandi presi dai dati
// inviati (mai dal modello), l'avvertenza fissa, i giudizi in parole e i controlli.
const HOSTILE = '<script>alert(1)</script> <a href="https://esempio.invalid/x">clic</a> https://esempio.invalid/y';
const hrefs = (html: string): string[] => [...html.matchAll(/href="([^"]*)"/g)].map((match) => match[1] ?? '');
const decode = (html: string): string => html.replaceAll('&#x27;', '’').replaceAll('&amp;', '&').replaceAll('&quot;', '"');

describe('pareri sull’iniziativa come testo semplice', () => {
  it('nessun testo del modello diventa markup né collegamento', () => {
    const output = {
      ...DEMO_OPINION_CEO_OUTPUT,
      recommendation: 'procedere_con_condizioni' as const,
      summary: HOSTILE,
      conditions: [HOSTILE],
      reasons: [
        { text: HOSTILE, refs: [HOSTILE.slice(0, 10)] },
        { text: HOSTILE, refs: ['E1'] },
      ],
      risks: [HOSTILE],
      questions: [HOSTILE],
    };
    const html = renderToStaticMarkup(<InitiativeOpinionText output={output} />);
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<a ');
    expect(html).toContain('&lt;script&gt;');
    // Con i dati inviati gli unici collegamenti sono le fonti conosciute, verso la scheda dell'iniziativa.
    const withInput = renderToStaticMarkup(<InitiativeOpinionText output={output} input={DEMO_OPINION_CEO_FACTS} />);
    expect(hrefs(withInput)).toEqual([`/iniziative/${DEMO_OPINION_INITIATIVE_ID}#evidenza-1`]);
    const cmo = renderToStaticMarkup(
      <InitiativeOpinionText output={{ ...DEMO_OPINION_CMO_OUTPUT, missingInterestEvidence: [HOSTILE], risks: [HOSTILE] }} input={DEMO_OPINION_FACTS} />,
    );
    expect(cmo).not.toContain('<script');
    expect(hrefs(cmo).every((href) => href.startsWith(`/iniziative/${DEMO_OPINION_INITIATIVE_ID}#`))).toBe(true);
  });

  it('avvertenza fissa, giudizi in parole, fonti come ancore nella scheda e avviso dei controlli', () => {
    const html = renderToStaticMarkup(
      <InitiativeOpinionText output={DEMO_OPINION_CEO_OUTPUT} checks={DEMO_OPINION_CEO.checks} input={DEMO_OPINION_CEO_FACTS} onInitiativePage />,
    );
    const text = decode(html);
    expect(text).toContain(OPINION_MODEL_NOTE);
    expect(text).toContain('non è una decisione');
    expect(hrefs(html).every((href) => href.startsWith('#'))).toBe(true);
    expect(text).toContain('Procedere');
    expect(text).toContain('Avviso');
  });

  it('nella scheda del rapporto: errori gravi detti, parere detto non affidabile', () => {
    const output = DEMO_OPINION_CFO_BAD.output;
    expect(output).not.toBeNull();
    if (output === null) return;
    const text = decode(renderToStaticMarkup(<ReportText output={output} report={DEMO_OPINION_CFO_BAD} />));
    expect(text).toContain(OPINION_MODEL_NOTE);
    expect(text).toContain('Errore grave');
    expect(text).toContain('F9');
  });

  it('richiesta spenta: il motivo in parole', () => {
    const html = decode(renderToStaticMarkup(<ReportPreflight preflight={DEMO_OPINION_PREFLIGHT_DENIED} />));
    expect(html).toContain('si possono trattare solo');
    expect(html).toContain('forza la voce');
    expect(html).toContain('/impostazioni/modelli/cto');
  });
});
