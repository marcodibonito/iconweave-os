import { THEME_COLOR_KEYS, THEMES } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import { COLOR_ALIASES, GRAPHIC_PAIRS, TEXT_PAIRS } from './palette-pairs';
import {
  ALIAS_LABEL,
  COLOR_GROUPS,
  COLOR_LABEL,
  contrastIssueText,
  formatRatio,
  IMAGES_NOTE,
  paletteLabel,
  readThemeOutcome,
  THEME_DESCRIPTION,
  THEME_NAME,
  THEME_OUTCOMES,
} from './theme-labels';

describe('parole della scheda Tema', () => {
  it('ogni tema ha nome e descrizione', () => {
    for (const theme of THEMES) {
      expect(THEME_NAME[theme]).toBeTruthy();
      expect(THEME_DESCRIPTION[theme]).toBeTruthy();
    }
    expect(THEME_NAME).toEqual({ green: 'Green', blue: 'Blue', custom: 'Personalizzato' });
  });

  it('ogni colore dell’elenco ha nome e uso, e nient’altro', () => {
    expect(Object.keys(COLOR_LABEL).sort()).toEqual([...THEME_COLOR_KEYS].sort());
    for (const key of THEME_COLOR_KEYS) {
      expect(COLOR_LABEL[key].label, key).toBeTruthy();
      expect(COLOR_LABEL[key].use, key).toBeTruthy();
    }
    const names = THEME_COLOR_KEYS.map((key) => COLOR_LABEL[key].label);
    expect(new Set(names).size).toBe(names.length);
  });

  it('i quattro gruppi contengono ogni colore una volta sola', () => {
    expect(COLOR_GROUPS.map((group) => group.title)).toEqual(['Colore principale e pulsanti', 'Fondi e superfici', 'Testi', 'Stati']);
    const all = COLOR_GROUPS.flatMap((group) => group.keys);
    expect(all).toHaveLength(THEME_COLOR_KEYS.length);
    expect([...all].sort()).toEqual([...THEME_COLOR_KEYS].sort());
  });

  it('ogni variabile delle coppie di contrasto ha un nome in parole', () => {
    expect(Object.keys(ALIAS_LABEL).sort()).toEqual(Object.keys(COLOR_ALIASES).sort());
    for (const [fg, bg] of [...TEXT_PAIRS, ...GRAPHIC_PAIRS]) {
      expect(paletteLabel(fg)).toBeTruthy();
      expect(paletteLabel(bg)).toBeTruthy();
    }
  });

  it('rapporto in formato italiano, mai arrotondato verso l’alto', () => {
    expect(formatRatio(2.857)).toBe('2,85');
    expect(formatRatio(4.4999)).toBe('4,49');
    expect(formatRatio(13.5)).toBe('13,5');
    expect(formatRatio(21)).toBe('21,0');
  });

  it('avviso in parole con il rapporto misurato e la soglia', () => {
    expect(contrastIssueText({ fg: 'on-base', bg: 'base', kind: 'text', min: 4.5, ratio: 2.912 })).toBe(
      'Testo sul colore principale su colore principale: 2,91 — minimo 4,5',
    );
    expect(contrastIssueText({ fg: 'link', bg: 'panel', kind: 'text', min: 4.5, ratio: 3 })).toBe('Collegamenti su pannello: 3,00 — minimo 4,5');
  });

  it('esiti: solo i valori noti', () => {
    expect(readThemeOutcome('tema-salvato')).toBe('tema-salvato');
    expect(readThemeOutcome(['tema-in-conflitto'])).toBe('tema-in-conflitto');
    expect(readThemeOutcome('toString')).toBeNull();
    expect(readThemeOutcome('<script>')).toBeNull();
    expect(readThemeOutcome(undefined)).toBeNull();
    expect(Object.keys(THEME_OUTCOMES)).toHaveLength(2);
  });

  it('la nota sulle immagini dice che le illustrazioni seguono il tema e il logo no', () => {
    expect(IMAGES_NOTE).toContain('illustrazioni della Home prendono i colori del tema');
    expect(IMAGES_NOTE).toMatch(/logo.*resta uguale/);
  });
});
