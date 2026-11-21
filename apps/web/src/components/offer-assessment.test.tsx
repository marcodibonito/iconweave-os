import { offerAssessmentFactsSchema, offerAssessmentOutputSchema, parseOfferAssessmentChecks } from '@iconweave/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  DEMO_ASSESSMENT_BAD,
  DEMO_ASSESSMENT_FACTS,
  DEMO_ASSESSMENT_OUTPUT,
  DEMO_ASSESSMENT_PREFLIGHT,
  DEMO_ASSESSMENT_PREFLIGHT_BLOCKED,
  DEMO_ASSESSMENT_READY,
} from '../app/anteprima-stile/reports-preview-data';
import { ReportFacts, ReportPreflight, ReportText } from './agent-reports';
import { OfferAssessmentText } from './offer-assessment';

// La valutazione del CEO è testo di un modello: si mostra solo come testo semplice, con i tre giudizi, il suggerimento,
// i motivi, le domande e i controlli del codice. «Pronta per il consenso» non è un'approvazione.
const HOSTILE = '<script>alert(1)</script> <a href="https://esempio.invalid/x">clic</a> https://esempio.invalid/y';

describe('valutazione del CEO come testo semplice', () => {
  it('i dati e la risposta dimostrativi passano gli schemi; la pronta ha l’avviso sui rischi, la cattiva errori gravi', () => {
    expect(offerAssessmentFactsSchema.safeParse(DEMO_ASSESSMENT_FACTS).success).toBe(true);
    expect(offerAssessmentOutputSchema.safeParse(DEMO_ASSESSMENT_OUTPUT).success).toBe(true);
    expect(parseOfferAssessmentChecks(DEMO_ASSESSMENT_READY.checks)).toMatchObject({ passed: true, graveErrors: [], warnings: ['SUGGESTION_IGNORES_RISK'] });
    expect(parseOfferAssessmentChecks(DEMO_ASSESSMENT_BAD.checks)).toMatchObject({ passed: false, graveErrors: ['INVENTED_NUMBER', 'ACTION_CLAIM'] });
  });

  it('sintesi, motivi dei giudizi, motivi e domande non diventano markup né collegamenti', () => {
    const output = {
      ...DEMO_ASSESSMENT_OUTPUT,
      summary: HOSTILE,
      priorityReason: HOSTILE,
      termsReason: HOSTILE,
      sustainabilityReason: HOSTILE,
      reasons: [HOSTILE],
      questions: [HOSTILE],
    };
    const html = renderToStaticMarkup(<OfferAssessmentText output={output} />);
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<a ');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('È un testo scritto da un modello');
  });

  it('giudizi e suggerimento in parole; controlli e nota dei limiti', () => {
    const html = renderToStaticMarkup(<ReportText output={DEMO_ASSESSMENT_READY.output as object as never} report={DEMO_ASSESSMENT_READY} />);
    expect(html).toContain('Pronta per il consenso');
    expect(html).toContain('Non è un’approvazione');
    expect(html).toContain('Priorità alta');
    expect(html).toContain('Condizioni da rivedere');
    expect(html).toContain('A rischio');
    expect(html).toContain('Controlli superati, con avvisi');
    expect(html).toContain('il consenso all’invio lo dai solo tu');
    const bad = renderToStaticMarkup(<ReportText output={DEMO_ASSESSMENT_BAD.output as object as never} report={DEMO_ASSESSMENT_BAD} />);
    expect(bad).toContain('Errori gravi: numeri inventati, azioni affermate');
    expect(bad).toContain('la valutazione non è affidabile');
  });

  it('prima di partire: dati in parole; senza margine il motivo con i rimandi', () => {
    const ready = renderToStaticMarkup(<ReportPreflight preflight={DEMO_ASSESSMENT_PREFLIGHT} />);
    expect(ready).toContain('altre trattative aperte');
    const blocked = renderToStaticMarkup(<ReportPreflight preflight={DEMO_ASSESSMENT_PREFLIGHT_BLOCKED} />);
    expect(blocked).toContain('Il CEO valuta l’offerta solo sui numeri calcolati dal sistema');
    const facts = renderToStaticMarkup(<ReportFacts input={DEMO_ASSESSMENT_READY.input ?? {}} inputHash={null} taskKey="ceo.offer_assessment" />);
    expect(facts).toContain('Margine nel caso peggiore');
    expect(facts).toContain('Parere del CFO');
    expect(facts).toContain('Altre trattative aperte');
  });
});
