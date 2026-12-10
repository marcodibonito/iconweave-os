import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DEMO_GATE_DETAIL, DEMO_GATE_GO_LIMITED, DEMO_GATE_NO_GO, DEMO_GATE_SUMMARIES } from '../app/anteprima-stile/gates-preview-data';
import { GateDecisionDocument, GateDecisionTable, GateEvidenceList, GateSummaryCard } from './gates';

// Gate e verbali: esito in parole e col simbolo, motivo e rimandi; revisione scaduta scritta; verbale come testo
// semplice (markup e indirizzi non interpretati), impronta intera, avviso fisso; mai «gate superato».

describe('componenti dei gate', () => {
  it('evidenze miste: parola, simbolo, motivo, conteggi e rimando solo per le evidenze del sistema', () => {
    const html = renderToStaticMarkup(<GateEvidenceList evidence={DEMO_GATE_DETAIL.evidence} />);
    for (const text of ['Dato presente', 'Dato assente', 'Non valutabile', 'Da attestare', '✓', '✗', 'Nessun caso trovato nei dati.', 'versioni della policy: 4']) {
      expect(html).toContain(text);
    }
    expect(html).toContain('href="/impostazioni/policy"');
    expect(html).toContain('la attesti tu');
  });

  it('riquadro del gate: revisione scaduta in parole, ultimo verbale', () => {
    const overdue = renderToStaticMarkup(<GateSummaryCard gate={DEMO_GATE_SUMMARIES[1]!} />);
    expect(overdue).toContain('Revisione scaduta');
    expect(overdue).toContain('gate-card-overdue');
    expect(overdue).toContain('No-Go');
    const ok = renderToStaticMarkup(<GateSummaryCard gate={DEMO_GATE_SUMMARIES[0]!} />);
    expect(ok).not.toContain('Revisione scaduta');
    expect(ok).toContain('Go con perimetro limitato');
  });

  it('verbale stampabile: testo semplice, impronta intera, avviso fisso, condizioni solo con No-Go', () => {
    const html = renderToStaticMarkup(<GateDecisionDocument decision={DEMO_GATE_GO_LIMITED} />);
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('href="https://esempio.invalid');
    expect(html).toContain(DEMO_GATE_GO_LIMITED.evidenceHash);
    expect(html).toContain('Il verbale è un documento: non concede nulla e non cambia policy, capability o budget.');
    expect(html).toContain('Stampa il verbale');
    expect(html).not.toContain('Condizioni per ripresentarsi');
    expect(html).toContain('Consenso L2 usato');
    const noGo = renderToStaticMarkup(<GateDecisionDocument decision={DEMO_GATE_NO_GO} />);
    expect(noGo).toContain('Condizioni per ripresentarsi');
    expect(noGo).toContain('Revisione scaduta');
    for (const out of [html, noGo]) expect(out).not.toMatch(/superato/i);
  });

  it('storia dei verbali con le etichette per la forma a schede', () => {
    const html = renderToStaticMarkup(<GateDecisionTable gate="G1" items={[DEMO_GATE_GO_LIMITED]} />);
    expect(html).toContain('data-label="Decisione"');
    expect(html).toContain('href="/impostazioni/gate/G1/verbali/00000000-0000-4000-8000-000000000101"');
  });
});
