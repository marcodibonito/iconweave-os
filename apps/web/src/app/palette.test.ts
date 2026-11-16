import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Contrasto WCAG 2.x delle coppie di colori che l'interfaccia usa per testi, icone e segni, lette da globals.css:
// se un colore cambia nel foglio di stile, la prova lo ricontrolla. Testi: almeno 4,5:1. Icone, anelli, punti e bordi
// che portano un significato: almeno 3:1.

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

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16) / 255);
  const [r, g, b] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

// [primo piano, sfondo] come nomi di variabili
const TEXT_PAIRS: ReadonlyArray<[string, string]> = [
  // testo sulle superfici chiare
  ...['panel', 'surface', 'surface-soft', 'surface-hover', 'tint', 'tint-strong'].map((bg): [string, string] => ['text', bg]),
  ...['panel', 'surface', 'surface-soft', 'surface-hover', 'tint'].map((bg): [string, string] => ['text-2', bg]),
  ...['panel', 'surface', 'surface-soft'].map((bg): [string, string] => ['text-3', bg]),
  ['link', 'surface'],
  // fascia dei mesi delle fatture: testo sulla barra tenue di fondo e sul mese scelto
  ['text-2', 'tint-strong'],
  // importi negativi (note di credito) sulle righe e sulla riga di totale; IVA in grigio sulla riga di totale
  ['danger-text', 'surface-soft'],
  ['link', 'panel'],
  // superfici verdi: testo verde molto scuro sul verde di base, bianco solo sul verde scuro
  ['on-base', 'base'],
  ['on-base', 'base-hover'],
  ['on-strong', 'base-strong'],
  ['on-ink', 'ink'],
  ['on-ink', 'ink-hover'],
  ['on-strong', 'danger-solid'],
  ['on-strong', 'danger-mark'],
  // etichette, avvisi, date delle scadenze
  ['success-text', 'success-bg'],
  ['warning-text', 'warning-bg'],
  ['danger-text', 'danger-bg'],
  ['orange-text', 'orange-bg'],
  ['info-text', 'info-bg'],
  ['amber-text', 'amber-bg'],
  ['neutral-text', 'neutral-bg'],
  ['accent-text', 'accent-bg'],
  ['accent-text', 'tint'],
  ['amber-text', 'surface'],
  // cruscotto: avvisi sulla qualità dei dati (testo arancio sul suo fondo), valori mancanti e note sulle zone tenui
  ['orange-text', 'orange-bg'],
  ['text-2', 'chart-track'],
  ['text-3', 'surface-soft'],
  // testi di stato direttamente sulle schede bianche e sul pannello
  ...['success-text', 'warning-text', 'danger-text', 'orange-text', 'info-text', 'accent-text'].flatMap((fg): Array<[string, string]> => [
    [fg, 'surface'],
    [fg, 'panel'],
  ]),
];

const GRAPHIC_PAIRS: ReadonlyArray<[string, string]> = [
  ['on-base', 'base'], // icone sul verde di base (pulsante primario, «+», giorno di oggi)
  // fascia laterale bianca (16/11/2026): icone grigie, icona al passaggio del puntatore sul fondo tenue, icona attiva e
  // lineetta della voce attiva (il segno di forma: da solo almeno 3:1), fuoco; conteggio scuro sul bianco della fascia
  ['nav-icon', 'sidebar-bg'],
  ['nav-icon-hover', 'nav-hover-bg'],
  ['nav-active', 'sidebar-bg'],
  ['nav-active', 'nav-hover-bg'],
  ['focus', 'sidebar-bg'],
  ['ink', 'sidebar-bg'],
  ['focus', 'surface'],
  ['focus', 'panel'],
  ['focus', 'base'],
  ['base-strong', 'surface'],
  ['success-mark', 'surface'],
  ['warning-mark', 'surface'],
  ['danger-mark', 'surface'],
  ['orange-mark', 'surface'],
  ['info-mark', 'surface'],
  ['danger-mark', 'danger-bg'],
  ['orange-mark', 'orange-bg'],
  // confine dei campi dei moduli, l'unico contorno rimasto (14/11/2026)
  ['field-border', 'surface'],
  ['field-border', 'panel'],
  ['field-border', 'surface-soft'],
  ['field-border', 'tint'],
  // grafici del cruscotto dell'amministrazione (14/11/2026): segni sulla scheda, sulle zone tenui e sul binario delle
  // barre; le fasce dello scaduto anche sulla zona tenue dove sta la legenda
  ...['chart-in', 'chart-out', 'chart-prev', 'chart-zero'].flatMap((fg): Array<[string, string]> => [
    [fg, 'surface'],
    [fg, 'surface-soft'],
    [fg, 'chart-track'],
  ]),
  ['chart-out', 'chart-out-gap'],
  ...['chart-age-1', 'chart-age-2', 'chart-age-3', 'chart-age-4'].flatMap((fg): Array<[string, string]> => [
    [fg, 'surface'],
    [fg, 'surface-soft'],
  ]),
];

describe('tavolozza (globals.css)', () => {
  it('usa i colori decisi dal proprietario', () => {
    expect(color('base')).toBe('#84a51c');
    expect(color('text')).toBe('#294922');
    expect(color('panel')).toBe('#f5f5f5');
  });

  it('fascia laterale bianca come le schede, senza contorno né ombra sul computer (16/11/2026)', () => {
    expect(color('sidebar-bg')).toBe(color('surface'));
    const sidebar = /\n\.sidebar \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(sidebar).toContain('background: var(--sidebar-bg)');
    expect(sidebar).not.toMatch(/border|box-shadow/);
    // il verde di base sul bianco non basta per un segno (2,85:1): la voce attiva usa il verde scuro
    expect(contrast(color('base'), color('sidebar-bg'))).toBeLessThan(3);
    expect(color('nav-active')).toBe(color('base-strong'));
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
    expect(contrast('#ffffff', '#000000')).toBeCloseTo(21, 5);
    expect(contrast('#ffffff', '#84a51c')).toBeCloseTo(2.85, 2);
  });

  it('non mette testo bianco sul verde di base (2,85:1)', () => {
    expect(contrast(color('on-base'), color('base'))).toBeGreaterThan(contrast('#ffffff', color('base')));
    expect(contrast('#ffffff', color('base'))).toBeLessThan(4.5);
  });

  it.each(TEXT_PAIRS)('testo --%s su --%s: almeno 4,5:1', (fg, bg) => {
    expect(contrast(color(fg), color(bg))).toBeGreaterThanOrEqual(4.5);
  });

  it.each(GRAPHIC_PAIRS)('segno --%s su --%s: almeno 3:1', (fg, bg) => {
    expect(contrast(color(fg), color(bg))).toBeGreaterThanOrEqual(3);
  });
});

describe('colori scritti a mano', () => {
  it('fuori da :root il foglio di stile usa solo variabili (salvo le icone SVG incorporate)', () => {
    const rest = css.replace(/:root\s*\{[\s\S]*?\n\}/, '').replace(/url\("data:image\/svg\+xml[^"]*"\)/g, '');
    expect(rest.match(/#[0-9a-f]{3,8}\b|rgba?\(/gi) ?? []).toEqual([]);
  });
});
