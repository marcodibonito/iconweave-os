import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ILLUSTRATION_NAMES } from '../lib/illustration-names';
import { contrastRatio, GRAPHIC_MIN, GRAPHIC_PAIRS, paletteColor } from '../lib/palette-pairs';
import { PRESET_THEMES } from '../lib/themes';
import { Illustration, IllustrationSvg } from './illustration';

// Illustrazione resa come testo: decorativa (aria-hidden, niente role né title), solo un <use> verso il file in cache;
// nessun tracciato e nessun colore nella pagina; senza file resta il riquadro vuoto delle stesse misure.

const HREF = '/illustrazioni-tema/crm.0123456789ab.svg#art';

describe('IllustrationSvg', () => {
  it('è decorativa e contiene solo il riferimento al file', () => {
    const html = renderToStaticMarkup(<IllustrationSvg href={HREF} className="home-tile-art" />);
    expect(html).toBe(
      `<svg viewBox="0 0 512 512" width="512" height="512" aria-hidden="true" focusable="false" class="illustration home-tile-art"><use href="${HREF}"></use></svg>`,
    );
  });

  it('sul riquadro pieno (tone="on-base") aggiunge la classe che porta gli scuri su --on-base', () => {
    const html = renderToStaticMarkup(<IllustrationSvg href={HREF} className="home-approvals-art" tone="on-base" />);
    expect(html).toContain('class="illustration illustration-on-base home-approvals-art"');
  });

  it('--text sul colore di base non arriva a 3:1 nel Blue: per questo il riquadro pieno usa --on-base, che passa in ogni tema', () => {
    expect(contrastRatio(PRESET_THEMES.blue.text, PRESET_THEMES.blue.base)).toBeLessThan(GRAPHIC_MIN);
    expect(GRAPHIC_PAIRS).toContainEqual(['on-base', 'base']);
    for (const colors of Object.values(PRESET_THEMES)) {
      expect(contrastRatio(paletteColor(colors, 'on-base'), paletteColor(colors, 'base'))).toBeGreaterThanOrEqual(GRAPHIC_MIN);
    }
  });

  it('senza file (mancante o rifiutato) resta il riquadro vuoto delle stesse misure', () => {
    const html = renderToStaticMarkup(<IllustrationSvg href={null} className="home-tile-art" />);
    expect(html).toBe('<svg viewBox="0 0 512 512" width="512" height="512" aria-hidden="true" focusable="false" class="illustration home-tile-art"></svg>');
  });
});

describe('Illustration con i file veri', () => {
  it.each(ILLUSTRATION_NAMES)('%s: niente tracciati nell’HTML, meno di 1 KB, riferimento con impronta', (name) => {
    const html = renderToStaticMarkup(<Illustration name={name} className="home-tile-art" />);
    expect(html).not.toContain('d="');
    expect(html).not.toMatch(/<path|#[0-9a-f]{6}\b/i);
    expect(Buffer.byteLength(html)).toBeLessThan(1024);
    expect(html).toMatch(new RegExp(`<use href="/illustrazioni-tema/${name}\\.[0-9a-f]{12}\\.svg#art"></use>`));
  });
});
