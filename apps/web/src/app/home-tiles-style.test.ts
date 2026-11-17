import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Riquadri in cima alla Home (Nuovo, Scadenze, Fatture, CRM), 17/11/2026: da 1280px stanno a destra del saluto e si
// dividono lo spazio che lui lascia (rettangoli alti 10.625rem, mai più stretti); sotto 1280px hanno una riga loro e la
// occupano per intero; sul telefono due colonne uguali.
const css = readFileSync(fileURLToPath(new URL('./globals.css', import.meta.url)), 'utf8');

/** Corpo della media query che contiene `marker` (la prima con quell'intestazione che lo contiene). */
function mediaBlock(header: string, marker: string): string {
  let from = 0;
  for (;;) {
    const start = css.indexOf(header, from);
    if (start < 0) return '';
    let depth = 0;
    for (let i = css.indexOf('{', start); i < css.length; i += 1) {
      if (css[i] === '{') depth += 1;
      else if (css[i] === '}') {
        depth -= 1;
        if (depth === 0) {
          const body = css.slice(start, i + 1);
          if (body.includes(marker)) return body;
          from = i;
          break;
        }
      }
    }
  }
}

const rule = (block: string, selector: string): string => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\n\\s*${escaped} \\{([^}]*)\\}`).exec(block)?.[1] ?? '';
};

describe('riquadri in cima alla Home', () => {
  const medium = mediaBlock('@media (max-width: 1279px)', '.home-tiles');
  const phone = mediaBlock('@media (max-width: 759px)', '.home-tiles');

  it('da 1280px: il saluto tiene la sua larghezza, i riquadri si dividono il resto della riga, mai sotto il lato di oggi', () => {
    const grid = rule(css, '.home-grid');
    expect(grid).toContain('--home-tile: 10.625rem;');
    expect(grid).toContain('--home-hero-width: 34rem;');
    expect(grid).toContain('--home-tiles-min: calc(4 * var(--home-tile) + 3 * var(--home-tile-gap));');
    // il saluto: al più la sua frase (34rem), e mai meno dello spazio che i riquadri minimi gli lasciano
    expect(rule(css, '.home-hero')).toContain('max-width: min(var(--home-hero-width), calc(100% - var(--home-tiles-min) - var(--gap)));');
    expect(rule(css, '.home-intro')).toContain('max-width: var(--home-hero-width);');
    const base = rule(css, '.home-tiles');
    expect(base).toContain('justify-self: end');
    expect(base).toContain('width: max(var(--home-tiles-min), calc(100% - var(--home-hero-width) - var(--gap)));');
    expect(base).toContain('grid-template-columns: repeat(4, minmax(var(--home-tile), 1fr))');
  });

  it('da 1280px: rettangoli alti come oggi, disegno della misura di oggi, «Nuovo» uguale agli altri', () => {
    const tile = rule(css, '.home-tile');
    expect(tile).toContain('height: var(--home-tile);');
    expect(tile).not.toContain('aspect-ratio');
    // margini laterali: 0.375rem alla larghezza minima (il dato del CRM in due righe), fino a 0.75rem quando c'è spazio
    expect(tile).toContain('padding: var(--space-3) clamp(0.375rem, calc(50% - 5rem), var(--space-3)) calc(var(--space-5) * 0.75);');
    const art = rule(css, '.home-tile-art');
    expect(art).toContain('width: calc(var(--home-tile) * 0.67);');
    expect(art).toContain('height: calc(var(--home-tile) * 0.67);');
    expect(art).toContain('left: 50%;');
    const fresh = rule(css, '.home-new');
    expect(fresh).toContain('height: var(--home-tile);');
    expect(fresh).not.toContain('aspect-ratio');
  });

  it('sotto 1280px: quattro colonne uguali a tutta larghezza, senza quadrati né puntini', () => {
    expect(medium).not.toBe('');
    const tiles = rule(medium, '.home-tiles');
    expect(tiles).toContain('justify-self: stretch');
    expect(tiles).toContain('grid-template-columns: repeat(4, minmax(0, 1fr))');
    // la larghezza e l'altezza dei riquadri larghi non arrivano qui
    expect(tiles).toContain('width: auto');
    expect(rule(medium, '.home-tile')).toContain('aspect-ratio: auto');
    expect(rule(medium, '.home-tile')).toContain('height: auto');
    expect(rule(medium, '.home-new')).toContain('aspect-ratio: auto');
    expect(rule(medium, '.home-new')).toContain('height: auto');
    expect(rule(medium, '.home-tile-art')).toContain('position: static');
    const text = rule(medium, '.home-tile-text');
    expect(text).toContain('line-clamp: none');
    expect(text).toContain('overflow: visible');
  });

  it('sotto 760px: due colonne minmax(0, 1fr), non allineate a destra, nessun aspect-ratio sui riquadri', () => {
    expect(phone).not.toBe('');
    const tiles = rule(phone, '.home-tiles');
    expect(tiles).toContain('grid-template-columns: repeat(2, minmax(0, 1fr))');
    expect(tiles).toContain('justify-self: stretch');
    expect(phone).not.toContain('justify-self: end');
    expect(phone).not.toMatch(/\.home-(tile|new)[^{]*\{[^}]*aspect-ratio: 1/);
    expect(phone).not.toContain('text-overflow');
    // il menu di «Nuovo» non va oltre lo schermo meno i due margini del contenuto
    expect(rule(phone, '.home-new-menu')).toContain('max-width: calc(100vw - 2 * var(--space-4))');
  });
});
