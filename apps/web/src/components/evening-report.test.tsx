import { checkEveningReport, eveningReportFactsSchema, eveningReportOutputSchema, parseEveningReportChecks } from '@iconweave/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  DEMO_EVENING_BAD,
  DEMO_EVENING_DONE,
  DEMO_EVENING_FACTS,
  DEMO_EVENING_OUTPUT,
  DEMO_EVENING_OUTPUT_BAD,
} from '../app/anteprima-stile/reports-preview-data';
import { ReportFacts, ReportText } from './agent-reports';
import { EveningReportChecksView, EveningReportText } from './evening-report';

// Il rapporto della sera è testo di un modello: si mostra solo come testo semplice, con lo stato, che cosa è successo,
// che cosa resta aperto, che cosa guardare domani, i suggerimenti e i controlli del codice.
const HOSTILE = '<script>alert(1)</script> <a href="https://esempio.invalid/x">clic</a> https://esempio.invalid/y';

describe('rapporto della sera come testo semplice', () => {
  it('i dati e le risposte dimostrativi passano gli schemi; quello cattivo ha errori gravi', () => {
    expect(eveningReportFactsSchema.safeParse(DEMO_EVENING_FACTS).success).toBe(true);
    expect(eveningReportOutputSchema.safeParse(DEMO_EVENING_OUTPUT).success).toBe(true);
    expect(eveningReportOutputSchema.safeParse(DEMO_EVENING_OUTPUT_BAD).success).toBe(true);
    expect(parseEveningReportChecks(DEMO_EVENING_DONE.checks)).toMatchObject({ passed: true, graveErrors: [] });
    expect(parseEveningReportChecks(DEMO_EVENING_BAD.checks)).toMatchObject({ passed: false, graveErrors: ['INVENTED_NUMBER', 'ACTION_CLAIM'] });
  });

  it('nessun testo del modello diventa markup né collegamento', () => {
    const output = {
      ...DEMO_EVENING_OUTPUT,
      summary: HOSTILE,
      happened: [{ area: 'other' as const, text: HOSTILE }],
      stillOpen: [{ severity: 'critical' as const, area: 'other' as const, text: HOSTILE }],
      tomorrow: [{ area: 'other' as const, text: HOSTILE }],
      suggestions: [HOSTILE],
    };
    const html = renderToStaticMarkup(<EveningReportText output={output} />);
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<a ');
    expect(html).toContain('&lt;script&gt;');
  });

  it('sezioni, stato, aree e punti aperti per gravità; nota fissa che l’ha scritto un modello', () => {
    const html = renderToStaticMarkup(<EveningReportText output={DEMO_EVENING_OUTPUT} />);
    for (const title of ['Sintesi', 'Che cosa è successo oggi', 'Che cosa resta aperto', 'Che cosa guardare domani', 'Suggerimenti']) {
      expect(html).toContain(title);
    }
    expect(html).toContain('modello');
    expect(html).not.toContain('Controlli del codice');
    const empty = renderToStaticMarkup(<EveningReportText output={{ ...DEMO_EVENING_OUTPUT, happened: [], stillOpen: [], tomorrow: [], suggestions: [] }} />);
    expect(empty).toContain('Niente di aperto secondo il rapporto.');
    expect(empty).toContain('Nessun suggerimento.');
  });

  it('con il rapporto, i controlli: superati, oppure i numeri inventati e le azioni affermate in chiaro', () => {
    const good = renderToStaticMarkup(<ReportText output={DEMO_EVENING_OUTPUT} report={DEMO_EVENING_DONE} />);
    expect(good).toContain('Controlli del codice sulla risposta');
    expect(good).toContain('Controlli superati');
    const bad = renderToStaticMarkup(<ReportText output={DEMO_EVENING_OUTPUT_BAD} report={DEMO_EVENING_BAD} />);
    expect(bad).toContain('Errori gravi');
    expect(bad).toContain('non è affidabile');
    expect(bad).toMatch(/inventati dal modello\):\s*7/);
    expect(bad).toContain('ho inviato');
    const unknown = renderToStaticMarkup(<EveningReportChecksView checks={null} />);
    expect(unknown).toContain('Controlli non disponibili');
  });

  it('i controlli si ricalcolano uguali sui dati inviati; i dati si mostrano con le etichette del compito', () => {
    expect(checkEveningReport(DEMO_EVENING_OUTPUT, DEMO_EVENING_FACTS)).toEqual(DEMO_EVENING_DONE.checks);
    const html = renderToStaticMarkup(
      <ReportFacts input={DEMO_EVENING_FACTS as unknown as Record<string, unknown>} inputHash={DEMO_EVENING_DONE.inputHash} taskKey="ceo.evening_report" />,
    );
    expect(html).toContain('F24 (f24)');
    expect(html).not.toContain('>deadlines<');
  });
});
