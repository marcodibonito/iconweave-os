import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DEMO_REPORT_DONE, DEMO_REPORT_FACTS } from '../app/anteprima-stile/reports-preview-data';
import { ReportFacts, ReportText } from './agent-reports';

// Il rapporto è testo di un modello: si mostra solo come testo semplice. Markup e indirizzi restano testo, mai elementi
// o collegamenti.
const HOSTILE = '<script>alert(1)</script> <a href="https://esempio.invalid/x">clic</a> https://esempio.invalid/y';

describe('rapporto come testo semplice', () => {
  it('sintesi, osservazioni e suggerimenti non diventano markup né collegamenti', () => {
    const html = renderToStaticMarkup(
      <ReportText
        output={{
          summary: HOSTILE,
          status: 'critical',
          findings: [{ severity: 'critical', area: 'models', text: HOSTILE }],
          suggestions: [HOSTILE],
        }}
      />,
    );
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<a ');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('https://esempio.invalid/y');
    expect(html).toContain('È un testo scritto da un modello');
  });

  it('i dati inviati restano testo, anche con un valore ostile', () => {
    const input = { ...(DEMO_REPORT_FACTS as unknown as Record<string, unknown>), today: HOSTILE };
    const html = renderToStaticMarkup(<ReportFacts input={input} inputHash={DEMO_REPORT_DONE.inputHash} />);
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<a ');
    expect(html).toContain('&lt;script&gt;');
  });
});
