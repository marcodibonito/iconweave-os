import { readFileSync } from 'node:fs';
import { THEME_COLOR_KEYS, THEME_COLOR_PATTERN } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import { BLUE_INFO_COLORS, BLUE_THEME, GREEN_THEME, PRESET_THEMES } from './themes';

// Temi come dati: il verde coincide con `:root` di globals.css (che resta la fonte e il valore di riserva), il blu
// nasce da #0082e4 con gli stessi colori di stato, salvo «informazione», viola nel Blue perché il blu si confondeva
// con le etichette del colore principale. Le soglie di contrasto di ogni tema sono in palette.test.ts.

const css = readFileSync(new URL('../app/globals.css', import.meta.url), 'utf8');
const root = /:root\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
const declared = Object.fromEntries(
  [...root.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)].map((match) => [match[1] ?? '', (match[2] ?? '').trim()]).filter(([, value]) => value?.startsWith('#')),
);

const STATE_KEYS = THEME_COLOR_KEYS.filter((key) => /^(success|warning|danger|orange|info|amber)-/.test(key));

describe('temi predefiniti', () => {
  it.each(Object.entries(PRESET_THEMES))('%s: tutti i 44 colori, nell’ordine dell’elenco, come #rrggbb minuscolo', (_name, colors) => {
    expect(Object.keys(colors)).toEqual([...THEME_COLOR_KEYS]);
    expect(THEME_COLOR_KEYS).toHaveLength(44);
    for (const value of Object.values(colors)) expect(value).toMatch(THEME_COLOR_PATTERN);
  });

  it('green coincide con :root di globals.css, colore per colore', () => {
    expect(Object.keys(declared)).toHaveLength(44);
    expect(GREEN_THEME).toEqual(declared);
  });

  it('blue: colore principale #0082e4, pannello e schede come nel verde', () => {
    expect(BLUE_THEME.base).toBe('#0082e4');
    expect(BLUE_THEME.panel).toBe(GREEN_THEME.panel);
    expect(BLUE_THEME.surface).toBe(GREEN_THEME.surface);
    expect(BLUE_THEME['on-ink']).toBe('#ffffff');
    expect(BLUE_THEME['on-strong']).toBe('#ffffff');
  });

  it('i colori di stato hanno un significato: uguali nei due temi, salvo «informazione» nel Blue', () => {
    expect(STATE_KEYS).toHaveLength(18);
    const blueInfo = Object.keys(BLUE_INFO_COLORS);
    expect(blueInfo).toEqual(['info-text', 'info-bg', 'info-mark']);
    for (const key of STATE_KEYS) {
      if (blueInfo.includes(key)) expect(BLUE_THEME[key], key).not.toBe(GREEN_THEME[key]);
      else expect(BLUE_THEME[key], key).toBe(GREEN_THEME[key]);
    }
  });

  it('blue: «informazione» è viola, ben distinta per tinta dal blu del tema e dagli altri stati', () => {
    expect(hueDistance(BLUE_THEME['info-text'], BLUE_THEME['accent-text'])).toBeGreaterThanOrEqual(40);
    expect(hueDistance(BLUE_THEME['info-bg'], BLUE_THEME.tint)).toBeGreaterThanOrEqual(40);
    expect(hueDistance(BLUE_THEME['info-bg'], BLUE_THEME['accent-bg'])).toBeGreaterThanOrEqual(40);
    expect(hueDistance(BLUE_THEME['info-mark'], BLUE_THEME.base)).toBeGreaterThanOrEqual(40);
    for (const state of ['success', 'warning', 'danger', 'orange', 'amber'] as const) {
      expect(hueDistance(BLUE_THEME['info-text'], BLUE_THEME[`${state}-text`]), state).toBeGreaterThanOrEqual(40);
    }
    // Viola: tinta tra 250° e 290°.
    for (const key of ['info-text', 'info-bg', 'info-mark'] as const) {
      expect(hue(BLUE_THEME[key]), key).toBeGreaterThanOrEqual(250);
      expect(hue(BLUE_THEME[key]), key).toBeLessThanOrEqual(290);
    }
  });

  it('blue: le derivate del colore principale non restano verdi', () => {
    const derived = THEME_COLOR_KEYS.filter((key) => !STATE_KEYS.includes(key) && !['panel', 'surface', 'on-ink', 'on-strong'].includes(key));
    for (const key of derived) expect(BLUE_THEME[key], key).not.toBe(GREEN_THEME[key]);
  });
});

/** Tinta HSL in gradi (0–360) di un colore #rrggbb. */
function hue(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const delta = max - Math.min(r, g, b);
  if (delta === 0) return 0;
  const sector = max === r ? ((g - b) / delta) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
  return (sector * 60 + 360) % 360;
}

/** Distanza tra due tinte sul cerchio, da 0 a 180 gradi. */
function hueDistance(a: string, b: string): number {
  const distance = Math.abs(hue(a) - hue(b));
  return Math.min(distance, 360 - distance);
}
