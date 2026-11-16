import { THEME_COLOR_KEYS } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import { prepare } from './crm-forms';
import { FORM_SPECS } from './form-specs';
import { colorField, formContrastIssues, readCustomColors, THEME_FIELDS, themeSettingsSpec } from './theme-forms';
import { BLUE_THEME, GREEN_THEME } from './themes';

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.set(name, value);
  return data;
};

const allColors = (colors: Record<string, string>) => Object.fromEntries(Object.entries(colors).map(([key, value]) => [colorField(key), value]));

describe('modulo del tema', () => {
  it('registrato tra i moduli per nome', () => {
    expect(FORM_SPECS.themeSettings).toBe(themeSettingsSpec);
  });

  it('i campi si chiamano come il `field` degli errori dell’API', () => {
    expect(THEME_FIELDS).toContain('customColors.base');
    expect(THEME_FIELDS).toContain('theme');
    expect(THEME_FIELDS).toHaveLength(THEME_COLOR_KEYS.length + 1);
  });

  it('Green o Blue: i colori salvati, nascosti, restano com’erano', () => {
    const result = prepare(themeSettingsSpec, form({ theme: 'blue', expectedVersion: '4', [colorField('base')]: '#123456' }));
    expect(result.ok && result.input).toEqual({ theme: 'blue', customColors: { base: '#123456' }, expectedVersion: 4 });
    const none = prepare(themeSettingsSpec, form({ theme: 'green', expectedVersion: '0' }));
    expect(none.ok && none.input).toEqual({ theme: 'green', customColors: {}, expectedVersion: 0 });
  });

  it('Personalizzato: tutti i 44 colori, maiuscole portate in minuscolo dallo schema', () => {
    const values = { ...allColors(BLUE_THEME), [colorField('base')]: '#00AAFF', theme: 'custom', expectedVersion: '2' };
    const result = prepare(themeSettingsSpec, form(values));
    expect(result.ok).toBe(true);
    const parsed = themeSettingsSpec.schema.safeParse(themeSettingsSpec.read(form(values)));
    expect(parsed.success).toBe(true);
    expect(Object.keys(readCustomColors(form(values)))).toEqual([...THEME_COLOR_KEYS]);
  });

  it('colore scritto male ⇒ errore accanto a quel colore', () => {
    for (const bad of ['#fff', 'red', 'url(x)', '#12345g', '', '#123456;']) {
      const result = prepare(themeSettingsSpec, form({ ...allColors(GREEN_THEME), [colorField('text-2')]: bad, theme: 'custom', expectedVersion: '1' }));
      expect(!result.ok && result.state.fieldErrors['customColors.text-2'], bad).toContain('#rrggbb');
    }
  });

  it('tema sconosciuto o versione malformata rifiutati', () => {
    expect(prepare(themeSettingsSpec, form({ theme: 'viola', expectedVersion: '1' })).ok).toBe(false);
    expect(prepare(themeSettingsSpec, form({ theme: 'green', expectedVersion: '' })).ok).toBe(false);
    expect(prepare(themeSettingsSpec, form({ theme: 'green', expectedVersion: '1e3' })).ok).toBe(false);
  });

  it('nomi estranei nel modulo non diventano colori', () => {
    const data = form({ theme: 'custom', expectedVersion: '1', 'customColors.sconosciuto': '#123456', 'customColors.__proto__': '#123456' });
    expect(readCustomColors(data)).toEqual({});
  });

  it('avvisi di contrasto dai valori del modulo', () => {
    expect(formContrastIssues(form(allColors(GREEN_THEME)))).toEqual([]);
    expect(formContrastIssues(form(allColors(BLUE_THEME)))).toEqual([]);
    const white = formContrastIssues(form({ ...allColors(BLUE_THEME), [colorField('on-base')]: '#FFFFFF' }));
    expect(white.map((issue) => `${issue.fg}|${issue.bg}`)).toContain('on-base|base');
    // un colore scritto male vale come il verde finché non lo correggi
    expect(formContrastIssues(form({ ...allColors(GREEN_THEME), [colorField('text')]: 'rosso' }))).toEqual([]);
  });
});
