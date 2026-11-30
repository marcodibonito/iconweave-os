import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LiveStatusPreview } from '../app/anteprima-stile/live-status-preview';
import { INDICATOR_TEXT } from '../lib/live-updates';
import { LiveStatus, LiveStatusView, LiveTopics } from './live-updates';

// Indicatore del tempo reale reso come testo: annunciato con garbo, testo e icona (non solo colore), forma breve nascosta
// ai lettori di schermo, pulsante solo con le novità in attesa.

describe('indicatore del tempo reale', () => {
  it('ogni stato: role=status, aria-live, icona, testo intero e breve', () => {
    for (const state of ['connecting', 'live', 'pending', 'broken'] as const) {
      const html = renderToStaticMarkup(<LiveStatusView state={state} onRefresh={() => undefined} />);
      expect(html).toContain('role="status"');
      expect(html).toContain('aria-live="polite"');
      expect(html).toContain(`live-status-${state}`);
      expect(html).toContain('<svg');
      expect(html).toContain(`<span class="live-status-long">${INDICATOR_TEXT[state].label}</span>`);
      expect(html).toContain(`<span class="live-status-short" aria-hidden="true">${INDICATOR_TEXT[state].short}</span>`);
      expect(html.includes('<button')).toBe(state === 'pending');
    }
  });

  it('novità in attesa senza gestore: nessun pulsante', () => {
    expect(renderToStaticMarkup(<LiveStatusView state="pending" />)).not.toContain('<button');
  });

  it('fuori dalla struttura (nessun flusso) indicatore e argomenti non rendono nulla', () => {
    expect(renderToStaticMarkup(<LiveStatus />)).toBe('');
    expect(renderToStaticMarkup(<LiveTopics topics={['reports']} />)).toBe('');
  });

  it('demo con i quattro stati', () => {
    const html = renderToStaticMarkup(<LiveStatusPreview />);
    for (const text of Object.values(INDICATOR_TEXT)) expect(html).toContain(text.label);
  });
});
