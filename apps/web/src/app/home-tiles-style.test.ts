import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Riquadri in cima alla Home (Nuovo, Scadenze, Fatture, CRM), 17/11/2026: sotto 1280px hanno una riga loro e la
// occupano per intero; sul telefono due colonne uguali, mai quadrati di lato fisso spinti a destra.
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

  it('a larghezza piena restano quadrati di lato fisso in alto a destra, accanto al saluto', () => {
    const base = rule(css, '.home-tiles');
    expect(base).toContain('justify-self: end');
    expect(base).toContain('grid-template-columns: repeat(4, var(--home-tile))');
    expect(rule(css, '.home-tile')).toContain('aspect-ratio: 1 / 1');
  });

  it('sotto 1280px: quattro colonne uguali a tutta larghezza, senza quadrati né puntini', () => {
    expect(medium).not.toBe('');
    const tiles = rule(medium, '.home-tiles');
    expect(tiles).toContain('justify-self: stretch');
    expect(tiles).toContain('grid-template-columns: repeat(4, minmax(0, 1fr))');
    expect(rule(medium, '.home-tile')).toContain('aspect-ratio: auto');
    expect(rule(medium, '.home-new')).toContain('aspect-ratio: auto');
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
