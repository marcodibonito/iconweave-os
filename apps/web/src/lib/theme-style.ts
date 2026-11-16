// Dal tema scelto (`GET /me/theme`) al testo dello `<style>` che la struttura delle pagine riservate scrive nella
// pagina, e ai colori completi per la scheda «Tema». Regola di sicurezza: nel testo finisce SOLO una coppia
// nome/valore in cui il nome è in `THEME_COLOR_KEYS` (chiave propria dell'oggetto, cercata per nome dall'elenco) e il
// valore passa `THEME_COLOR_PATTERN` (`#rrggbb` minuscolo); qualsiasi altra cosa, anche arrivata dall'API, si scarta.
// Codice puro, provato in theme-style.test.ts anche con valori ostili.
import { THEME_COLOR_KEYS, THEME_COLOR_PATTERN, type ThemeColorKey } from '@iconweave/contracts';
import { COLOR_ALIASES } from './palette-pairs';
import { GREEN_THEME, PRESET_THEMES, type ThemeColors } from './themes';

export type ThemeColorEntry = readonly [ThemeColorKey, string];

/** Le coppie valide di un oggetto qualsiasi, nell'ordine di `THEME_COLOR_KEYS`. */
export function safeThemeEntries(colors: unknown): ThemeColorEntry[] {
  if (typeof colors !== 'object' || colors === null || Array.isArray(colors)) return [];
  const entries: ThemeColorEntry[] = [];
  for (const key of THEME_COLOR_KEYS) {
    if (!Object.hasOwn(colors, key)) continue;
    const value: unknown = (colors as Record<string, unknown>)[key];
    if (typeof value === 'string' && THEME_COLOR_PATTERN.test(value)) entries.push([key, value]);
  }
  return entries;
}

/** Preferenza letta dall'API, senza fidarsi della forma. */
export interface ThemeChoice {
  theme: unknown;
  customColors: unknown;
}

/**
 * Le variabili da scrivere sopra `:root`: niente per il verde (vale il foglio di stile) e per un tema sconosciuto;
 * tutte quelle del blu; per il personalizzato i colori salvati validi, sopra il verde di `:root`.
 */
export function themeOverrides(choice: ThemeChoice | null): ThemeColorEntry[] {
  if (choice === null) return [];
  if (choice.theme === 'blue') return safeThemeEntries(PRESET_THEMES.blue);
  if (choice.theme === 'custom') return safeThemeEntries(choice.customColors);
  return [];
}

/**
 * Testo dello `<style>`: `html:root{--nome:#rrggbb;…}` (più specifico di `:root` del foglio di stile, così vince
 * qualunque sia l'ordine dei fogli nella pagina); stringa vuota se non c'è niente da scrivere. Ricontrolla ogni
 * coppia anche se arriva da `safeThemeEntries`.
 */
export function themeStyleText(entries: ReadonlyArray<readonly [string, string]>): string {
  const declarations = safeThemeEntries(Object.fromEntries(entries))
    .map(([key, value]) => `--${key}:${value};`)
    .join('');
  return declarations === '' ? '' : `html:root{${declarations}}`;
}

/** Tutti i colori del tema: il predefinito, oppure il verde con sopra i colori personalizzati validi. */
export function themeColors(theme: unknown, customColors: unknown): ThemeColors {
  if (theme === 'blue') return PRESET_THEMES.blue;
  if (theme === 'custom') return { ...GREEN_THEME, ...Object.fromEntries(safeThemeEntries(customColors)) };
  return GREEN_THEME;
}

/**
 * Proprietà `style` dell'anteprima dentro la scheda «Tema»: le variabili dei colori in modifica (solo quelle valide)
 * più gli alias (`--link`, colori dei grafici), che in `:root` sono già risolti e non seguirebbero l'anteprima.
 */
export function previewStyle(colors: Readonly<Record<string, unknown>>): Record<`--${string}`, string> {
  const valid = Object.fromEntries(safeThemeEntries(colors)) as Partial<Record<ThemeColorKey, string>>;
  const style: Record<`--${string}`, string> = {};
  for (const [key, value] of Object.entries(valid)) style[`--${key}`] = value;
  for (const [alias, target] of Object.entries(COLOR_ALIASES)) {
    const value = valid[target];
    if (value !== undefined) style[`--${alias}`] = value;
  }
  return style;
}
