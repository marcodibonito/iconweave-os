import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DEMO_COMPARISON, DEMO_COMPARISON_INTERRUPTED, DEMO_COMPARISON_INTERRUPTED_REVEALED } from '../app/anteprima-stile/comparison-preview-data';
import { AnswerView, ChecksView, InterruptedCallLine, ItemCallLine, OutcomeLine, SummaryTable } from './model-comparisons';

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

describe('chiamata interrotta (puntata 110)', () => {
  const text = (html: string) => html.replace(/<[^>]+>/g, '');
  const blind = DEMO_COMPARISON_INTERRUPTED.items.find((item) => item.callInterrupted);
  const revealed = DEMO_COMPARISON_INTERRUPTED_REVEALED.items.find((item) => item.callInterrupted);

  it('alla cieca: «Interrotta» senza importo, istanti né rimando alla chiamata', () => {
    expect(blind).toBeDefined();
    expect(blind?.call).toBeNull();
    const html = renderToStaticMarkup(<InterruptedCallLine item={blind as NonNullable<typeof blind>} />);
    expect(text(html)).toMatch(/^Interrotta Chiamata interrotta: chiusa dal sistema/);
    expect(html).not.toMatch(/€|chiamate\//);
    // nessuna riga per le chiamate non interrotte
    const other = DEMO_COMPARISON_INTERRUPTED.items.find((item) => !item.callInterrupted);
    expect(renderToStaticMarkup(<InterruptedCallLine item={other as NonNullable<typeof other>} />)).toBe('');
  });

  it('dopo la scoperta: l’addebito come nel registro delle chiamate, con il rimando', () => {
    const call = revealed?.call;
    if (!call) throw new Error('chiamata attesa');
    const html = renderToStaticMarkup(<ItemCallLine call={call} />);
    expect(text(html)).toContain('sul tetto 0,06 € (interrotta)');
    expect(html).toContain(`/impostazioni/modelli/chiamate/${call.id}`);
    expect(text(renderToStaticMarkup(<InterruptedCallLine item={revealed as NonNullable<typeof revealed>} />))).not.toMatch(/dopo la scoperta/);
  });

  it('riepilogo: «di cui 1 chiamata interrotta» dentro l’addebitato, solo dopo la scoperta', () => {
    const after = text(renderToStaticMarkup(<SummaryTable summary={DEMO_COMPARISON_INTERRUPTED_REVEALED.summary} caseKeys={['mail_triage']} nameOf={() => null} />));
    expect(after).toContain('addebitato 0,064 €, di cui 1 chiamata interrotta, 0,06 € (tutta la prenotazione) · prenotato');
    const before = text(renderToStaticMarkup(<SummaryTable summary={DEMO_COMPARISON_INTERRUPTED.summary} caseKeys={['mail_triage']} nameOf={() => null} />));
    expect(before).not.toMatch(/chiamata interrotta|€/);
    expect(before).toContain('Dopo la scoperta dei nomi');
  });
});
