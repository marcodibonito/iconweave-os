import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  DEMO_BRIEFING_FACTS,
  DEMO_BRIEFING_PREFLIGHT_DENIED,
  DEMO_REPORT_DONE,
  DEMO_REPORT_FACTS,
  DEMO_REPORT_PREFLIGHT,
} from '../app/anteprima-stile/reports-preview-data';
import { BriefingText, ReportFacts, ReportPreflight, ReportText } from './agent-reports';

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

  it('il briefing: sintesi, priorità, punti da guardare e suggerimenti restano testo semplice', () => {
    const output = {
      summary: HOSTILE,
      status: 'attention' as const,
      priorities: [{ area: 'receivables' as const, text: HOSTILE }],
      watchItems: [{ severity: 'warning' as const, area: 'actions' as const, text: HOSTILE }],
      suggestions: [HOSTILE],
    };
    for (const html of [renderToStaticMarkup(<BriefingText output={output} />), renderToStaticMarkup(<ReportText output={output} taskKey="ceo.briefing" />)]) {
      expect(html).not.toContain('<script');
      expect(html).not.toContain('<a ');
      expect(html).toContain('&lt;script&gt;');
      expect(html).toContain('Priorità del giorno');
      expect(html).toContain('Punti da guardare');
      expect(html).toContain('Crediti');
      expect(html).toContain('È un testo scritto da un modello');
    }
  });

  it('i dati del briefing restano testo e le somme in euro si leggono come arrivano', () => {
    const input = { ...(DEMO_BRIEFING_FACTS as unknown as Record<string, unknown>), today: HOSTILE };
    const html = renderToStaticMarkup(<ReportFacts input={input} inputHash={null} taskKey="ceo.briefing" />);
    expect(html).not.toContain('<script');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('12.400,00');
    expect(html).toContain('Crediti (fatture emesse)');
    expect(html).toContain('nessun nome, email');
  });

  it('controllo preventivo: senza candidato ammesso mostra regione e strada della voce assegnata; «—» solo senza candidati', () => {
    const denied = renderToStaticMarkup(<ReportPreflight preflight={DEMO_BRIEFING_PREFLIGHT_DENIED} />);
    expect(denied).toContain('negli Stati Uniti (non ammessa per questi dati)');
    expect(denied).toContain('Configurata');
    const allowed = renderToStaticMarkup(<ReportPreflight preflight={DEMO_REPORT_PREFLIGHT} />);
    expect(allowed).toContain("nell&#x27;Unione europea");
    expect(allowed).not.toContain('non ammessa');
    const empty = renderToStaticMarkup(<ReportPreflight preflight={{ ...DEMO_BRIEFING_PREFLIGHT_DENIED, candidates: [], blockers: ['MODEL_NOT_ASSIGNED'] }} />);
    expect(empty).toContain('Nessuno assegnato al CEO');
    expect(empty).not.toContain('Configurata');
    expect(empty).not.toContain('Stati Uniti');
  });
});
