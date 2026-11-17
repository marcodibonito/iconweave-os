import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ThemeColorKey } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import {
  COLOR_ALIASES,
  contrastChecks,
  contrastRatio,
  GRAPHIC_MIN,
  GRAPHIC_PAIRS,
  LOGO_BACKDROP,
  LOGO_BACKDROP_HOVER,
  luminance,
  paletteColor,
  TEXT_MIN,
  TEXT_PAIRS,
} from '../lib/palette-pairs';
import { PRESET_THEMES, type ThemeColors } from '../lib/themes';

// Contrasto WCAG 2.x delle coppie di colori che l'interfaccia usa per testi, icone e segni. Le coppie e le soglie
// stanno in lib/palette-pairs.ts (le stesse degli avvisi della scheda «Tema») e valgono per `:root` di globals.css e
// per ogni tema predefinito di lib/themes.ts: se una coppia non passa si corregge il colore, mai la soglia. Testi:
// almeno 4,5:1. Icone, anelli, punti e bordi che portano un significato: almeno 3:1.

const css = readFileSync(new URL('./globals.css', import.meta.url), 'utf8');
const root = /:root\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
const declared = new Map([...root.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)].map((match) => [match[1] ?? '', (match[2] ?? '').trim()]));

function color(name: string, seen: string[] = []): string {
  const value = declared.get(name);
  if (value === undefined) throw new Error(`Variabile --${name} non dichiarata in :root`);
  const alias = /^var\(--([a-z0-9-]+)\)$/.exec(value);
  if (alias?.[1]) {
    if (seen.includes(name)) throw new Error(`Riferimento circolare: --${name}`);
    return color(alias[1], [...seen, name]);
  }
  if (!/^#[0-9a-f]{6}$/i.test(value)) throw new Error(`--${name} non è un colore #rrggbb: ${value}`);
  return value;
}

const THEMES_TO_CHECK: ReadonlyArray<[string, ThemeColors]> = Object.entries(PRESET_THEMES);

describe('tavolozza (globals.css)', () => {
  it('usa i colori decisi dal proprietario', () => {
    expect(color('base')).toBe('#84a51c');
    expect(color('text')).toBe('#294922');
    expect(color('panel')).toBe('#f5f5f5');
  });

  it('pannello principale a tutta finestra: niente margine attorno, angoli né ombra (14/11/2026)', () => {
    const panel = /\n\.panel \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(panel).toContain('background: var(--panel)');
    expect(panel).toContain('min-height: 100vh');
    expect(panel).not.toMatch(/border-radius|box-shadow|margin/);
    const shell = /\n\.shell \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(shell).not.toMatch(/padding|margin/);
  });

  it('calcola il contrasto come le WCAG', () => {
    expect(contrastRatio('#ffffff', '#000000')).toBeCloseTo(21, 5);
    expect(contrastRatio('#ffffff', '#84a51c')).toBeCloseTo(2.85, 2);
  });

  it('gli alias delle coppie coincidono con quelli di :root', () => {
    const aliases = [...declared].filter(([, value]) => /^var\(--[a-z0-9-]+\)$/.test(value) && !value.includes('font'));
    expect(Object.fromEntries(aliases.map(([name, value]) => [name, value.slice(6, -1)]))).toEqual(COLOR_ALIASES);
  });

  it.each(TEXT_PAIRS)('testo --%s su --%s: almeno 4,5:1', (fg, bg) => {
    expect(contrastRatio(color(fg), color(bg))).toBeGreaterThanOrEqual(TEXT_MIN);
  });

  it.each(GRAPHIC_PAIRS)('segno --%s su --%s: almeno 3:1', (fg, bg) => {
    expect(contrastRatio(color(fg), color(bg))).toBeGreaterThanOrEqual(GRAPHIC_MIN);
  });
});

describe.each(THEMES_TO_CHECK)('tema predefinito %s', (_name, colors) => {
  it('non mette testo bianco sul colore principale: il testo scuro contrasta di più e il bianco resta sotto 4,5', () => {
    expect(contrastRatio(colors['on-base'], colors.base)).toBeGreaterThan(contrastRatio('#ffffff', colors.base));
    expect(contrastRatio('#ffffff', colors.base)).toBeLessThan(TEXT_MIN);
  });

  it.each(TEXT_PAIRS)('testo --%s su --%s: almeno 4,5:1', (fg, bg) => {
    expect(contrastRatio(paletteColor(colors, fg), paletteColor(colors, bg))).toBeGreaterThanOrEqual(TEXT_MIN);
  });

  it.each(GRAPHIC_PAIRS)('segno --%s su --%s: almeno 3:1', (fg, bg) => {
    expect(contrastRatio(paletteColor(colors, fg), paletteColor(colors, bg))).toBeGreaterThanOrEqual(GRAPHIC_MIN);
  });

  it('nessuna coppia sotto soglia (la stessa regola degli avvisi della scheda Tema)', () => {
    expect(contrastChecks(colors).filter((check) => check.ratio < check.min)).toEqual([]);
  });
});

// Logo della fascia laterale e della scheda di accesso: i suoi colori fissi letti dal file (nessun esadecimale scritto
// qui), le forme chiare (bianco e grigio chiarissimo) come segni grafici, almeno 3:1, sul riquadro `LOGO_BACKDROP` (e
// sul suo passaggio del puntatore `LOGO_BACKDROP_HOVER`, solo nella fascia) di :root e di ogni tema predefinito. Il
// punto scuro del logo è un dettaglio su fondo chiaro: su un riquadro scuro non porta il segno. Nessuna eccezione per
// la fascia: dal 17/11/2026 il logo non sta più direttamente su --base (2,85:1 in Green).
describe('logo sul suo riquadro, nella fascia e nella scheda di accesso', () => {
  const svg = readFileSync(new URL('../../public/SVG/logo.svg', import.meta.url), 'utf8');
  const fills = [...new Set([...svg.matchAll(/fill:\s*(#[0-9a-f]{3,6})\b/gi)].map((match) => match[1] ?? ''))].map((value) =>
    (value.length === 4 ? `#${[...value.slice(1)].map((digit) => digit + digit).join('')}` : value).toLowerCase(),
  );
  const light = fills.filter((value) => luminance(value) > 0.5);
  const backdrops = [LOGO_BACKDROP, LOGO_BACKDROP_HOVER] as const;

  it('il file ha tre colori: due chiari (le forme) e uno scuro (il punto)', () => {
    expect(fills).toHaveLength(3);
    expect(light).toHaveLength(2);
  });

  it('una sola regola dà il fondo al riquadro, nella fascia e nell\'accesso: --base-strong, --ink al passaggio', () => {
    expect(LOGO_BACKDROP).toBe('base-strong');
    expect(LOGO_BACKDROP_HOVER).toBe('ink');
    expect(/\n\.logo-backdrop \{[^}]*\}/.exec(css)?.[0]).toContain(`background: var(--${LOGO_BACKDROP});`);
    expect(/\n\.sidebar-logo:hover \{[^}]*\}/.exec(css)?.[0]).toContain(`background: var(--${LOGO_BACKDROP_HOVER});`);
    // nessun altro fondo per il logo: né sulla fascia (--base) né altrove
    for (const selector of ['.sidebar-logo', '.auth-logo']) {
      const escaped = selector.replace('.', '\\.');
      const box = new RegExp(`\\n${escaped} \\{[^}]*\\}`).exec(css)?.[0] ?? '';
      expect(box).toContain('height: 3.25rem;');
      expect(box).not.toContain('background');
    }
  });

  describe.each(backdrops)('riquadro --%s', (backdrop) => {
    it.each(light)(':root: forma %s almeno 3:1', (fill) => {
      expect(contrastRatio(fill, color(backdrop))).toBeGreaterThanOrEqual(GRAPHIC_MIN);
    });

    describe.each(THEMES_TO_CHECK)('tema predefinito %s', (_name, colors) => {
      it.each(light)('forma %s almeno 3:1', (fill) => {
        expect(contrastRatio(fill, colors[backdrop])).toBeGreaterThanOrEqual(GRAPHIC_MIN);
      });
    });
  });

  it('il fuoco del logo nella fascia sta sulla fascia, staccato dal riquadro, e lì si vede (--focus su --base)', () => {
    expect(/\n\.sidebar-logo:focus-visible \{[^}]*\}/.exec(css)?.[0]).toMatch(/outline-offset: 0\.1875rem;/);
    expect(GRAPHIC_PAIRS).toContainEqual(['focus', 'base']);
  });
});

describe('colori scritti a mano', () => {
  it('fuori da :root il foglio di stile usa solo variabili (salvo le icone SVG incorporate)', () => {
    const rest = css.replace(/:root\s*\{[\s\S]*?\n\}/, '').replace(/url\("data:image\/svg\+xml[^"]*"\)/g, '');
    expect(rest.match(/#[0-9a-f]{3,8}\b|rgba?\(/gi) ?? []).toEqual([]);
  });

  it('nei sorgenti nessun colore esadecimale fuori da globals.css, dai dati dei temi e dalla tabella delle illustrazioni', () => {
    const SRC = fileURLToPath(new URL('..', import.meta.url));
    // lib/illustration-colors.ts: i colori dei file SVG del proprietario come dati di confronto (colore → ruolo →
    // variabile); la pagina riceve solo `var(--…)`.
    const ALLOWED = ['app/globals.css', 'lib/themes.ts', 'lib/illustration-colors.ts'];
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) return walk(path);
        return /\.(tsx?|css)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
      });
    const offenders = walk(SRC)
      .map((path) => relative(SRC, path).split('\\').join('/'))
      .filter((name) => !ALLOWED.includes(name))
      .filter((name) => /#[0-9a-f]{6}\b|#[0-9a-f]{3}\b|rgba?\(/i.test(readFileSync(join(SRC, name), 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('i dati dei temi coprono tutti i colori (il verde e il blu, nient’altro)', () => {
    expect(Object.keys(PRESET_THEMES)).toEqual(['green', 'blue']);
    const keys: ThemeColorKey[] = Object.keys(PRESET_THEMES.blue) as ThemeColorKey[];
    expect(keys).toHaveLength(44);
  });
});
