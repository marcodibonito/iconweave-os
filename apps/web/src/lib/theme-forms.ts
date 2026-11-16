// Moduli della scheda «Tema»: dal modulo HTML al corpo di `PUT /me/theme` (sostituzione completa, con la versione
// mostrata dalla pagina). I colori si chiamano `customColors.<nome>`, come il `field` degli errori dell'API, così un
// rifiuto compare accanto al colore. Le regole sono quelle di @iconweave/contracts; qui si traduce soltanto.
// Provato in theme-forms.test.ts.
import { THEME_COLOR_KEYS, type UpdateThemeSettingsRequest, updateThemeSettingsSchema } from '@iconweave/contracts';
import { type FormSpec, text } from './crm-forms';
import { type ContrastCheck, contrastIssues } from './palette-pairs';
import { themeColors } from './theme-style';

export const colorField = (key: string): string => `customColors.${key}`;

export const THEME_FIELDS = ['theme', ...THEME_COLOR_KEYS.map(colorField)] as const;

/** Versione letta: un numero intero; altrimenti un valore che lo schema rifiuta (non 0, che vorrebbe dire «mai salvato»). */
function version(form: FormData): number {
  const value = text(form, 'expectedVersion').trim();
  return /^\d{1,9}$/.test(value) ? Number(value) : -1;
}

/** I colori presenti nel modulo, così come sono scritti (lo schema li controlla e li porta in minuscolo). */
export function readCustomColors(form: FormData): Record<string, string> {
  const colors: Record<string, string> = {};
  for (const key of THEME_COLOR_KEYS) {
    if (form.has(colorField(key))) colors[key] = text(form, colorField(key)).trim();
  }
  return colors;
}

/**
 * Un solo modulo per le tre scelte. Green e Blue mandano, nascosti, i colori personalizzati già salvati (restano
 * invariati); il personalizzato manda tutti i 44 colori.
 */
export const themeSettingsSpec: FormSpec<Omit<UpdateThemeSettingsRequest, 'theme'> & { theme: string }> = {
  fields: THEME_FIELDS,
  schema: updateThemeSettingsSchema,
  read: (form) => ({
    theme: text(form, 'theme').trim(),
    customColors: readCustomColors(form),
    expectedVersion: version(form),
  }),
};

/** Coppie sotto soglia con i colori del modulo (un colore scritto male vale come il verde, finché non lo correggi). */
export function formContrastIssues(form: FormData): ContrastCheck[] {
  const typed = Object.fromEntries(Object.entries(readCustomColors(form)).map(([key, value]) => [key, value.toLowerCase()]));
  return contrastIssues(themeColors('custom', typed));
}

export const THEME_FORM_SPECS = {
  themeSettings: themeSettingsSpec,
} as const;
