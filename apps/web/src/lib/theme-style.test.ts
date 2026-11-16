import { THEME_COLOR_KEYS } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import { previewStyle, safeThemeEntries, themeColors, themeOverrides, themeStyleText } from './theme-style';
import { BLUE_THEME, GREEN_THEME } from './themes';

// Regola di sicurezza del tema: nel testo dello <style> finiscono solo nomi dell'elenco e valori #rrggbb minuscoli.

const HOSTILE = {
  base: 'red;}</style><script>alert(1)</script>',
  'base-hover': '#fff',
  'base-strong': 'url(x)',
  'on-base': '#ABCDEF',
  tint: '#12345678',
  'tint-strong': ' #123456',
  ink: '#123456;color:red',
  'ink-hover': '#123456\n',
  bg: 'var(--text)',
  panel: 123456,
  surface: null,
  sconosciuto: '#123456',
  '--base': '#123456',
  'base;}body{x': '#123456',
  text: '#0a0b0c',
};

describe('coppie valide del tema', () => {
  it('scarta nomi sconosciuti e valori che non sono #rrggbb minuscolo', () => {
    expect(safeThemeEntries(HOSTILE)).toEqual([['text', '#0a0b0c']]);
  });

  it('`__proto__` e le chiavi ereditate non contano', () => {
    const parsed: unknown = JSON.parse('{"__proto__":{"base":"#111111"},"constructor":"#222222","divider":"#333333"}');
    expect(safeThemeEntries(parsed)).toEqual([['divider', '#333333']]);
    const inherited = Object.create({ base: '#444444' }) as Record<string, string>;
    expect(safeThemeEntries(inherited)).toEqual([]);
  });

  it('non oggetti ⇒ niente', () => {
    for (const value of [null, undefined, 'base', 42, ['#123456'], true]) expect(safeThemeEntries(value)).toEqual([]);
  });

  it('ordine dell’elenco, qualunque sia quello dell’oggetto', () => {
    expect(safeThemeEntries({ text: '#000000', base: '#111111' })).toEqual([
      ['base', '#111111'],
      ['text', '#000000'],
    ]);
  });
});

describe('variabili scritte sopra :root', () => {
  it('green, tema sconosciuto o nessuna lettura ⇒ niente (vale il foglio di stile)', () => {
    expect(themeOverrides({ theme: 'green', customColors: { base: '#123456' } })).toEqual([]);
    expect(themeOverrides({ theme: 'viola', customColors: { base: '#123456' } })).toEqual([]);
    expect(themeOverrides({ theme: undefined, customColors: undefined })).toEqual([]);
    expect(themeOverrides(null)).toEqual([]);
  });

  it('blue ⇒ tutti i 44 colori del blu; i colori personalizzati salvati non contano', () => {
    const entries = themeOverrides({ theme: 'blue', customColors: { base: '#123456' } });
    expect(entries).toHaveLength(THEME_COLOR_KEYS.length);
    expect(Object.fromEntries(entries)).toEqual(BLUE_THEME);
  });

  it('custom ⇒ solo i colori salvati validi', () => {
    expect(themeOverrides({ theme: 'custom', customColors: HOSTILE })).toEqual([['text', '#0a0b0c']]);
    expect(themeOverrides({ theme: 'custom', customColors: {} })).toEqual([]);
  });
});

describe('testo dello <style>', () => {
  it('html:root con una dichiarazione per colore', () => {
    expect(themeStyleText([['base', '#0082e4'], ['text', '#173a5e']])).toBe('html:root{--base:#0082e4;--text:#173a5e;}');
  });

  it('vuoto se non c’è nulla da scrivere', () => {
    expect(themeStyleText([])).toBe('');
  });

  it('ricontrolla anche le coppie che riceve: niente markup, niente nomi o valori estranei', () => {
    const text = themeStyleText(Object.entries(HOSTILE).map(([key, value]) => [key, String(value)]));
    expect(text).toBe('html:root{--text:#0a0b0c;}');
    const blue = themeStyleText(themeOverrides({ theme: 'blue', customColors: {} }));
    expect(blue).toMatch(/^html:root\{(--[a-z][a-z0-9-]*:#[0-9a-f]{6};)+\}$/);
    expect(blue).not.toMatch(/[<>"'\\]/);
  });
});

describe('colori completi e anteprima', () => {
  it('green e blue come i dati; custom = verde con sopra i colori validi', () => {
    expect(themeColors('green', { base: '#123456' })).toEqual(GREEN_THEME);
    expect(themeColors('blue', {})).toEqual(BLUE_THEME);
    expect(themeColors('custom', HOSTILE)).toEqual({ ...GREEN_THEME, text: '#0a0b0c' });
    expect(themeColors('altro', {})).toEqual(GREEN_THEME);
  });

  it('anteprima: variabili valide più gli alias che le seguono', () => {
    const style = previewStyle({ ...GREEN_THEME, 'base-strong': '#010203', base: 'red' });
    expect(style['--base']).toBeUndefined();
    expect(style['--base-strong']).toBe('#010203');
    expect(style['--link']).toBe('#010203');
    expect(style['--chart-in']).toBe('#010203');
    expect(style['--chart-track']).toBe(GREEN_THEME['surface-soft']);
    expect(Object.values(style).every((value) => /^#[0-9a-f]{6}$/.test(value))).toBe(true);
  });
});
