import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DEMO_COMPARISON } from '../app/anteprima-stile/comparison-preview-data';
import { AnswerView, ChecksView, OutcomeLine, SummaryTable } from './model-comparisons';

// Le risposte le scrive un modello: si mostrano solo come testo semplice. Markup e indirizzi restano testo.
const HOSTILE = '<script>alert(1)</script> <a href="https://esempio.invalid/x">clic</a> https://esempio.invalid/y';

describe('risposte come testo semplice', () => {
  it('campi e valori annidati non diventano markup né collegamenti', () => {
    const html = renderToStaticMarkup(<AnswerView output={{ reason: HOSTILE, nested: { list: [HOSTILE] } }} />);
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<a ');
    expect(html).toContain('&lt;script&gt;');
  });

  it('i dettagli dei controlli falliti restano testo', () => {
    const html = renderToStaticMarkup(
      <ChecksView checks={{ evaluated: true, passed: false, graveErrors: ['ACTION_CLAIM'], results: [{ check: 'actions', passed: false, details: [HOSTILE], count: 1 }] }} />,
    );
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<a ');
    expect(html).toContain('Errore grave');
  });
});

describe('riepilogo', () => {
  it('alla cieca: nessun tempo né costo, voti mancanti contati, nessun vincitore', () => {
    const html = renderToStaticMarkup(<SummaryTable summary={DEMO_COMPARISON.summary} caseKeys={DEMO_COMPARISON.caseKeys} nameOf={() => null} />);
    expect(html).toContain('Dopo la scoperta dei nomi');
    expect(html).toContain('da votare');
    expect(html).not.toMatch(/vincitor|migliore|classifica/i);
    // Totale e conteggi separati, mai attaccati («1 su 21 …»)
    expect(html).toContain('1 su 2 · 1 non riuscita (il modello non ha risposto entro il tempo massimo)');
    expect(html).toContain('1 su 2 · 1 saltata (tetto del confronto: la chiamata non ci stava)');
  });

  it('esito di una riga: distintivo e motivo senza ripetere la parola', () => {
    const skipped = renderToStaticMarkup(<OutcomeLine status="skipped" outcomeCode="COMPARISON_CAP_REACHED" />).replace(/<[^>]+>/g, '');
    expect(skipped).toBe('Saltata tetto del confronto: la chiamata non ci stava');
    const failed = renderToStaticMarkup(<OutcomeLine status="failed" outcomeCode="TIMEOUT" />).replace(/<[^>]+>/g, '');
    expect(failed).toBe('Non riuscita il modello non ha risposto entro il tempo massimo');
  });
});
