import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DEMO_LEAD_BAD, DEMO_LEAD_DONE, DEMO_LEAD_OUTPUT } from '../app/anteprima-stile/reports-preview-data';
import { ReportText } from './agent-reports';
import { LeadQualificationText } from './lead-qualification';

// La qualificazione è testo di un modello: si mostra solo come testo semplice, bozza compresa. «Usa la bozza» c'è solo
// quando la bozza si può usare.
const HOSTILE = '<script>alert(1)</script> <a href="https://esempio.invalid/x">clic</a> https://esempio.invalid/y';

describe('qualificazione come testo semplice', () => {
  it('bisogno, contesto, domande, rischi e bozza non diventano markup né collegamenti', () => {
    const output = {
      ...DEMO_LEAD_OUTPUT,
      need: HOSTILE,
      context: HOSTILE,
      missingInfo: [HOSTILE],
      risks: [HOSTILE],
      draft: { subject: HOSTILE, body: HOSTILE },
    };
    const html = renderToStaticMarkup(<LeadQualificationText output={output} />);
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<a ');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('È un testo scritto da un modello');
    expect(html).toContain('non cambia lo stato del lead');
  });

  it('controlli superati ⇒ «Usa la bozza» porta alla pagina di scrittura del lead con la bozza', () => {
    const html = renderToStaticMarkup(<ReportText output={DEMO_LEAD_OUTPUT} report={DEMO_LEAD_DONE} />);
    expect(html).toContain('Controlli superati');
    expect(html).toContain(`href="/posta/scrivi?lead=${DEMO_LEAD_DONE.leadId}&amp;bozza=${DEMO_LEAD_DONE.id}"`);
  });

  it('errori gravi ⇒ «Usa la bozza» spento con il motivo, i dettagli dei controlli in parole', () => {
    const html = renderToStaticMarkup(<ReportText output={DEMO_LEAD_BAD.output ?? DEMO_LEAD_OUTPUT} report={DEMO_LEAD_BAD} />);
    expect(html).not.toContain('/posta/scrivi');
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Usa la bozza<\/button>/);
    expect(html).toContain('la bozza non si usa');
    expect(html).toContain('abbiamo già inviato');
    expect(html).toContain('sconto');
  });
});
