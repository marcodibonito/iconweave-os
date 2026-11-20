import { offerReviewFactsSchema, offerReviewOutputSchema, parseOfferReviewChecks } from '@iconweave/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  DEMO_REVIEW_BAD,
  DEMO_REVIEW_DONE,
  DEMO_REVIEW_FACTS,
  DEMO_REVIEW_OUTPUT,
  DEMO_REVIEW_PREFLIGHT,
  DEMO_REVIEW_PREFLIGHT_BLOCKED,
} from '../app/anteprima-stile/reports-preview-data';
import { ReportFacts, ReportPreflight, ReportText } from './agent-reports';
import { OfferReviewText } from './offer-review';

// Il parere del CFO è testo di un modello: si mostra solo come testo semplice, con la valutazione, i rilievi per gravità
// e argomento, le domande, i suggerimenti e i controlli del codice.
const HOSTILE = '<script>alert(1)</script> <a href="https://esempio.invalid/x">clic</a> https://esempio.invalid/y';

describe('parere del CFO come testo semplice', () => {
  it('i dati e la risposta dimostrativi passano gli schemi dei contratti; il parere cattivo ha errori gravi', () => {
    expect(offerReviewFactsSchema.safeParse(DEMO_REVIEW_FACTS).success).toBe(true);
    expect(offerReviewOutputSchema.safeParse(DEMO_REVIEW_OUTPUT).success).toBe(true);
    expect(parseOfferReviewChecks(DEMO_REVIEW_DONE.checks)).toMatchObject({ passed: true, graveErrors: [], warnings: [] });
    expect(parseOfferReviewChecks(DEMO_REVIEW_BAD.checks)).toMatchObject({
      passed: false,
      graveErrors: ['INVENTED_NUMBER', 'ACTION_CLAIM'],
      warnings: ['ASSESSMENT_IGNORES_THRESHOLD'],
    });
  });

  it('sintesi, rilievi, domande e suggerimenti non diventano markup né collegamenti', () => {
    const output = {
      ...DEMO_REVIEW_OUTPUT,
      summary: HOSTILE,
      findings: [{ topic: 'altro' as const, severity: 'grave' as const, text: HOSTILE }],
      questions: [HOSTILE],
      suggestions: [HOSTILE],
    };
    const html = renderToStaticMarkup(<OfferReviewText output={output} />);
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<a ');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('È un testo scritto da un modello');
  });

  it('valutazione e rilievi in parole, i gravi per primi; controlli e nota dei limiti', () => {
    const html = renderToStaticMarkup(<ReportText output={DEMO_REVIEW_DONE.output as object as never} report={DEMO_REVIEW_DONE} />);
    expect(html).toContain('Rilievi gravi');
    expect(html.indexOf('Margine')).toBeLessThan(html.indexOf('Pagamenti del cliente'));
    expect(html.indexOf('Pagamenti del cliente')).toBeLessThan(html.indexOf('Prodotti'));
    expect(html).toContain('Domande da chiarire');
    expect(html).toContain('Controlli superati');
    expect(html).toContain('non approva');
    const bad = renderToStaticMarkup(<ReportText output={DEMO_REVIEW_BAD.output as object as never} report={DEMO_REVIEW_BAD} />);
    expect(bad).toContain('Errori gravi: numeri inventati, azioni affermate');
    expect(bad).toContain('il parere non è affidabile');
  });

  it('prima di partire: dati in parole; senza margine il motivo con i rimandi', () => {
    const ready = renderToStaticMarkup(<ReportPreflight preflight={DEMO_REVIEW_PREFLIGHT} />);
    expect(ready).toContain('margine calcolato dal sistema');
    const blocked = renderToStaticMarkup(<ReportPreflight preflight={DEMO_REVIEW_PREFLIGHT_BLOCKED} />);
    expect(blocked).toContain('Il margine della versione 1 non si calcola: costo giornaliero non dichiarato');
    expect(blocked).toContain('href="/amministrazione/costo-interno"');
    const facts = renderToStaticMarkup(<ReportFacts input={DEMO_REVIEW_DONE.input ?? {}} inputHash={null} taskKey="cfo.offer_review" />);
    expect(facts).toContain('Margine nel caso peggiore');
    expect(facts).toContain('Rate scadute e non pagate');
  });
});
