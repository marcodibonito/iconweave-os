import { cfoCommentaryFactsSchema, cfoCommentaryOutputSchema, parseCfoCommentaryChecks } from '@iconweave/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  DEMO_COMMENTARY_BAD,
  DEMO_COMMENTARY_DONE,
  DEMO_COMMENTARY_FACTS,
  DEMO_COMMENTARY_OUTPUT,
  DEMO_COMMENTARY_PREFLIGHT,
  DEMO_COMMENTARY_PREFLIGHT_BUDGET,
} from '../app/anteprima-stile/cfo-commentary-preview-data';
import { ReportFacts, ReportPreflight, ReportText } from './agent-reports';
import { CfoCommentaryText } from './cfo-commentary';

// Il commento del CFO è testo di un modello: si mostra solo come testo semplice, con lo stato, le osservazioni per blocco
// e gravità, i segnali, le domande, i suggerimenti e i controlli del codice.
const HOSTILE = '<script>alert(1)</script> <a href="https://esempio.invalid/x">clic</a> https://esempio.invalid/y';

describe('commento del CFO come testo semplice', () => {
  it('i dati e le risposte dimostrativi passano gli schemi; il commento cattivo ha un errore grave e un avviso', () => {
    expect(cfoCommentaryFactsSchema.safeParse(DEMO_COMMENTARY_FACTS).success).toBe(true);
    expect(cfoCommentaryOutputSchema.safeParse(DEMO_COMMENTARY_OUTPUT).success).toBe(true);
    expect(parseCfoCommentaryChecks(DEMO_COMMENTARY_DONE.checks)).toMatchObject({ passed: true, graveErrors: [], warnings: [] });
    expect(parseCfoCommentaryChecks(DEMO_COMMENTARY_BAD.checks)).toMatchObject({
      passed: false,
      graveErrors: ['INVENTED_NUMBER'],
      warnings: ['CASH_AS_BANK_BALANCE'],
    });
  });

  it('sintesi, osservazioni, segnali, domande e suggerimenti non diventano markup né collegamenti', () => {
    const output = {
      ...DEMO_COMMENTARY_OUTPUT,
      summary: HOSTILE,
      observations: [{ block: 'other' as const, severity: 'grave' as const, text: HOSTILE }],
      signals: [{ code: 'CLIENT_CONCENTRATION' as const, text: HOSTILE }],
      questions: [HOSTILE],
      suggestions: [HOSTILE],
    };
    const html = renderToStaticMarkup(<CfoCommentaryText output={output} />);
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<a ');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('È un testo scritto da un modello');
  });

  it('stato, osservazioni per gravità e blocco, segnali per nome, controlli superati e nota dei limiti', () => {
    const html = renderToStaticMarkup(<ReportText output={DEMO_COMMENTARY_DONE.output as object as never} report={DEMO_COMMENTARY_DONE} />);
    expect(html).toContain('Da guardare');
    expect(html.indexOf('Attenzione')).toBeLessThan(html.indexOf('Informazione'));
    expect(html).toContain('Crediti');
    expect(html).toContain('Cassa attesa');
    expect(html).toContain('Dipendenza da un cliente');
    expect(html).toContain('Controlli superati');
    expect(html).toContain('non è un saldo di banca');
  });

  it('numero inventato e cassa detta saldo in banca: errori in parole e avvertenza di non affidabilità', () => {
    const html = renderToStaticMarkup(<ReportText output={DEMO_COMMENTARY_BAD.output as object as never} report={DEMO_COMMENTARY_BAD} />);
    expect(html).toContain('Errori gravi: numeri inventati');
    expect(html).toContain('13.500,00');
    expect(html).toContain('presenta la cassa attesa come un saldo di banca');
    expect(html).toContain('non è affidabile');
  });

  it('verifica preventiva: conferma con i dati in parole; giorno al tetto ⇒ spento con il rimando alla spesa', () => {
    const ready = renderToStaticMarkup(<ReportPreflight preflight={DEMO_COMMENTARY_PREFLIGHT} />);
    expect(ready).toContain('Mai nomi di clienti');
    expect(ready).toContain('Unione europea');
    const blocked = renderToStaticMarkup(<ReportPreflight preflight={DEMO_COMMENTARY_PREFLIGHT_BUDGET} />);
    expect(blocked).toContain('/impostazioni/modelli/spesa');
    expect(blocked).toContain('0,00 € oggi');
  });

  it('dati inviati campo per campo, in parole e senza nomi', () => {
    const html = renderToStaticMarkup(<ReportFacts input={DEMO_COMMENTARY_DONE.input ?? {}} inputHash={DEMO_COMMENTARY_DONE.inputHash} taskKey="cfo.commentary" />);
    expect(html).toContain('Crediti');
    expect(html).toContain('Primi clienti per scaduto');
    expect(html).toContain('solo euro');
    expect(html).not.toContain('dimostrativo');
  });
});
