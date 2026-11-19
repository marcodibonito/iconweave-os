import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { previewReportRequest } from '../app/anteprima-stile/actions';
import {
  DEMO_MAIL_BAD,
  DEMO_MAIL_BATCH,
  DEMO_MAIL_BATCH_BLOCKED,
  DEMO_MAIL_DONE,
  DEMO_MAIL_OUTPUT,
  DEMO_MAIL_TRIAGES,
} from '../app/anteprima-stile/reports-preview-data';
import { ReportText } from './agent-reports';
import { MailTriageCell, MailTriageText } from './mail-triage';
import { MailTriageBatchPanel } from './mail-triage-section';

// Lo smistamento è testo di un modello: si mostra solo come testo semplice, accanto al candidato e nel rapporto. Nessun
// comando qui accetta o scarta.
const HOSTILE = '<script>alert(1)</script> <a href="https://esempio.invalid/x">clic</a> https://esempio.invalid/y <img src=x onerror=alert(2)>';

describe('smistamento come testo semplice', () => {
  it('motivo e motivo di scarto non diventano markup né collegamenti', () => {
    const output = { ...DEMO_MAIL_OUTPUT, label: 'spam' as const, suggestedAction: 'scarta' as const, reason: HOSTILE, discardReason: HOSTILE };
    const html = renderToStaticMarkup(<MailTriageText output={output} checks={null} />);
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<a ');
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('È un testo scritto da un modello');
    expect(html).toContain('non accetta né scarta il candidato');
    expect(html).toContain('Motivo di scarto proposto');
  });

  it('nella cella accanto al candidato il motivo resta testo; l’unico collegamento è al rapporto', () => {
    const first = DEMO_MAIL_TRIAGES[0]?.triage;
    if (!first) throw new Error('demo mancante');
    const html = renderToStaticMarkup(<MailTriageCell triage={{ ...first, reason: HOSTILE }} />);
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<img');
    expect(html.match(/<a /g)?.length).toBe(1);
    expect(html).toContain(`href="/rapporti/${first.reportId}"`);
    expect(html).toContain('Richiesta d’offerta');
    expect(html).toContain('sicurezza alta');
  });

  it('celle: errori gravi detti, in corso, non riuscito con il motivo, mai chiesto', () => {
    const html = DEMO_MAIL_TRIAGES.map((item) => renderToStaticMarkup(<MailTriageCell triage={item.triage} />));
    expect(html[1]).toContain('Errori gravi: azioni affermate, azione incoerente con l’etichetta');
    expect(html[3]).toContain('Smistamento in corso');
    expect(html[4]).toContain('Smistamento non riuscito');
    expect(html[4]).toContain('Tempo scaduto');
    expect(html[5]).toContain('Non smistato');
    expect(html[5]).not.toContain('<a ');
  });

  it('nel rapporto: controlli superati, oppure gli errori gravi in parole', () => {
    expect(renderToStaticMarkup(<ReportText output={DEMO_MAIL_OUTPUT} report={DEMO_MAIL_DONE} />)).toContain('Controlli superati');
    const bad = renderToStaticMarkup(<ReportText output={DEMO_MAIL_BAD.output ?? DEMO_MAIL_OUTPUT} report={DEMO_MAIL_BAD} />);
    expect(bad).toContain('Errori gravi');
    expect(bad).toContain('inoltrato');
    expect(bad).toContain('accetta_come_lead+spam');
  });
});

describe('pannello del lotto', () => {
  it('quanti, chi lascia fuori e il costo massimo; il pulsante apre la conferma', () => {
    const html = renderToStaticMarkup(<MailTriageBatchPanel batch={DEMO_MAIL_BATCH} action={previewReportRequest} />);
    expect(html).toContain('20 adesso (dal più recente), su 23');
    expect(html).toContain('4 già smistati, 1 con uno smistamento in corso, 3 oltre il tetto del lotto');
    expect(html).toContain('0,6000 €');
    expect(html).toContain('Smista con il CMO');
    expect(html).not.toMatch(/<button[^>]*disabled[^>]*>Smista con il CMO/);
  });

  it('senza modello: spento con il motivo e il rimando al modello del CMO', () => {
    const html = renderToStaticMarkup(<MailTriageBatchPanel batch={DEMO_MAIL_BATCH_BLOCKED} action={previewReportRequest} />);
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Smista con il CMO<\/button>/);
    expect(html).toContain('href="/impostazioni/modelli/cmo"');
    expect(html).toContain('Costo massimo non calcolabile');
  });
});
