import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { DEMO_GATE_GUIDE } from '../app/anteprima-stile/gate-guide-preview-data';
import { GateGuideDocument } from './gate-guide';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => undefined }) }));

// La guida al verbale nell'interfaccia (puntata 83): gate nell'ordine della baseline, sezioni chiuse all'apertura
// (nessun gate indicato), rimedi con i rimandi, attestazioni D01 dette, nessun campo del verbale compilato, nessuna parola
// di verdetto; con la lettura non riuscita la guida resta.

const VERDICT = /superat|promoss|pass|pronto per il rilascio|\bpront[oaie]\b|verdetto|via libera|consigli/i;

/** Il testo visibile senza i titoli delle prove citate (titoli di altri, tra « »). */
const visibleText = (html: string): string =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/«[^»]*»/g, ' ')
    .replace(/&[a-z#0-9]+;/gi, ' ');

describe('guida al verbale', () => {
  const html = renderToStaticMarkup(<GateGuideDocument dossier={DEMO_GATE_GUIDE} />);

  it('cinque sezioni G1–G5 nell’ordine, tutte chiuse all’apertura', () => {
    const order = ['G1', 'G2', 'G3', 'G4', 'G5'].map((gate) => html.indexOf(`id="guida-${gate}"`));
    expect(order.every((index) => index > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(html).not.toMatch(/<details[^>]*\sopen/);
  });

  it('rimedi con i rimandi veri, attestazioni del Coding Agent non disponibili, modulo del verbale', () => {
    expect(html).toContain('href="/impostazioni/registro?stato=UNKNOWN"');
    expect(html).toContain('href="/impostazioni/agenti#confini"');
    expect(html).toContain('href="/rapporti/riscontri?esito=open"');
    expect(html).toContain('Oggi non si può attestare');
    expect(html).toContain('href="/impostazioni/gate/G2#verbale"');
    expect(html).toContain('pnpm security:test');
  });

  it('nessun campo del verbale: niente decisione, niente caselle «Attesto», nessuna nota precompilata', () => {
    expect(html).not.toContain('name="decision"');
    expect(html).not.toMatch(/name="attest\./);
    expect(html).not.toMatch(/type="radio"/);
    expect(html).not.toMatch(/<textarea[^>]*>[^<]+<\/textarea>/);
  });

  it('nessuna parola di verdetto nel testo visibile', () => {
    expect(visibleText(html)).not.toMatch(VERDICT);
  });

  it('con la lettura non riuscita restano l’ordine e le sezioni, con l’avviso', () => {
    const failed = renderToStaticMarkup(<GateGuideDocument dossier={null} error="Errore di prova." />);
    expect(failed).toContain('Errore di prova.');
    expect(failed).toContain('id="guida-G5"');
    expect(failed).toContain('Stato non letto');
  });
});
