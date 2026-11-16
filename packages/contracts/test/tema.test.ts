import { describe, expect, it } from 'vitest';
import {
  DEFAULT_THEME,
  THEME_COLOR_KEY_PATTERN,
  THEME_COLOR_KEYS,
  THEME_COLOR_PATTERN,
  THEME_VERSION_CONFLICT,
  THEMES,
  themeColorSchema,
  updateThemeSettingsSchema,
} from '../src/index.js';

// Tema dell'interfaccia (preferenza per utente): elenco dei temi, nomi dei colori e formato del colore. I valori finiscono
// dentro un `<style>`: il colore è solo `#rrggbb`, tutto il resto è rifiutato.

const valid = { theme: 'custom', customColors: { base: '#84a51c', 'text-2': '#5f6b58' }, expectedVersion: 0 };

describe('tema: contratti', () => {
  it('tre temi, predefinito green; codice del conflitto di versione', () => {
    expect(THEMES).toEqual(['green', 'blue', 'custom']);
    expect(DEFAULT_THEME).toBe('green');
    expect(THEME_VERSION_CONFLICT).toBe('THEME_VERSION_CONFLICT');
  });

  it('i nomi dei colori sono unici, senza trattini iniziali e nella forma che il database accetta', () => {
    expect(new Set(THEME_COLOR_KEYS).size).toBe(THEME_COLOR_KEYS.length);
    expect(THEME_COLOR_KEYS.length).toBeGreaterThan(0);
    for (const key of THEME_COLOR_KEYS) {
      expect(key, key).toMatch(THEME_COLOR_KEY_PATTERN);
      expect(key.startsWith('-'), key).toBe(false);
    }
    expect(THEME_COLOR_KEY_PATTERN.source).toBe('^[a-z][a-z0-9-]{0,39}$');
    expect(THEME_COLOR_PATTERN.source).toBe('^#[0-9a-f]{6}$');
  });

  it('colore: solo #rrggbb; le maiuscole si accettano e diventano minuscole', () => {
    expect(themeColorSchema.parse('#84a51c')).toBe('#84a51c');
    expect(themeColorSchema.parse('#84A51C')).toBe('#84a51c');
    expect(themeColorSchema.parse('#ABCDEF')).toBe('#abcdef');
    for (const value of [
      'red',
      'red;}</style><script>alert(1)</script>',
      '#fff',
      '#FFF',
      '#12345g',
      '#1234567',
      '#12345678',
      '84a51c',
      '#84a51c ',
      ' #84a51c',
      '#84a51c;',
      '#84a51c\n',
      '#84a51c}',
      'rgb(1, 2, 3)',
      'var(--base)',
      'url(https://example.test/x.png)',
      '#８４a51c',
      '',
      7,
      null,
    ]) {
      expect(themeColorSchema.safeParse(value).success, JSON.stringify(value)).toBe(false);
    }
  });

  it('richiesta: tema, mappa dei colori (anche vuota o parziale) e versione letta', () => {
    expect(updateThemeSettingsSchema.parse(valid)).toEqual(valid);
    expect(updateThemeSettingsSchema.parse({ theme: 'green', customColors: {}, expectedVersion: 3 })).toEqual({
      theme: 'green',
      customColors: {},
      expectedVersion: 3,
    });
    expect(updateThemeSettingsSchema.parse({ ...valid, customColors: { base: '#AABBCC' } }).customColors).toEqual({ base: '#aabbcc' });
    const all = Object.fromEntries(THEME_COLOR_KEYS.map((key) => [key, '#000000']));
    expect(updateThemeSettingsSchema.parse({ ...valid, customColors: all }).customColors).toEqual(all);
  });

  it('richiesta: rifiuta temi, versioni, campi in più e colori non validi, con il percorso del campo', () => {
    for (const body of [
      { ...valid, theme: 'red' },
      { ...valid, theme: 'Green' },
      { ...valid, expectedVersion: -1 },
      { ...valid, expectedVersion: 1.5 },
      { ...valid, userId: '00000000-0000-4000-8000-000000000001' },
      { theme: 'green', expectedVersion: 0 },
      { theme: 'green', customColors: {} },
      { ...valid, customColors: [] },
      { ...valid, customColors: null },
      { ...valid, customColors: 'base:#000000' },
      { ...valid, customColors: { base: { value: '#000000' } } },
    ]) {
      expect(updateThemeSettingsSchema.safeParse(body).success, JSON.stringify(body)).toBe(false);
    }
    const badValue = updateThemeSettingsSchema.safeParse({ ...valid, customColors: { base: 'red;}</style><script>' } });
    expect(badValue.success).toBe(false);
    expect(badValue.error?.issues[0]?.path).toEqual(['customColors', 'base']);
    const badKey = updateThemeSettingsSchema.safeParse({ ...valid, customColors: { shadow: '#000000' } });
    expect(badKey.success).toBe(false);
    expect(badKey.error?.issues[0]?.path).toEqual(['customColors', 'shadow']);
  });

  it('nomi fuori elenco rifiutati, anche quelli che toccano il prototipo', () => {
    for (const key of ['__proto__', 'constructor', 'toString', '--base', 'Base', 'link', 'chart-in', 'shadow-card', 'scale']) {
      const body = JSON.parse(`{"theme":"custom","expectedVersion":0,"customColors":{${JSON.stringify(key)}:"#000000"}}`) as unknown;
      expect(updateThemeSettingsSchema.safeParse(body).success, key).toBe(false);
    }
  });
});
