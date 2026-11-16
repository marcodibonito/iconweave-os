import { z } from 'zod';

// Tema dell'interfaccia: preferenza di ogni utente nella sua azienda (`GET|PUT /me/theme`). Non è un'azione degli
// agenti: niente Governor, audit né registro delle azioni. I colori personalizzati finiscono dentro un `<style>`
// dell'interfaccia: il formato è solo `#rrggbb` minuscolo, imposto qui e di nuovo dal database.

export const THEMES = ['green', 'blue', 'custom'] as const;
export type Theme = (typeof THEMES)[number];

/** Tema di chi non ha mai scelto (nessuna riga salvata, versione 0). */
export const DEFAULT_THEME: Theme = 'green';

/**
 * Nomi dei colori modificabili: le variabili di `:root` in `apps/web/src/app/globals.css` con un valore `#rrggbb`
 * (non le ombre `rgba` né gli alias `var(...)`), senza i due trattini iniziali e nell'ordine del foglio di stile. Una
 * prova di `apps/web` (`theme-colors.test.ts`) controlla che le due cose coincidano.
 */
export const THEME_COLOR_KEYS = [
  'base',
  'base-hover',
  'base-strong',
  'on-base',
  'tint',
  'tint-strong',
  'ink',
  'ink-hover',
  'bg',
  'panel',
  'surface',
  'surface-soft',
  'surface-hover',
  'field-border',
  'separator',
  'divider',
  'text',
  'text-2',
  'text-3',
  'on-ink',
  'on-strong',
  'focus',
  'success-text',
  'success-bg',
  'success-mark',
  'warning-text',
  'warning-bg',
  'warning-mark',
  'danger-text',
  'danger-bg',
  'danger-mark',
  'danger-solid',
  'orange-text',
  'orange-bg',
  'orange-mark',
  'info-text',
  'info-bg',
  'info-mark',
  'amber-text',
  'amber-bg',
  'neutral-text',
  'neutral-bg',
  'accent-text',
  'accent-bg',
] as const;
export type ThemeColorKey = (typeof THEME_COLOR_KEYS)[number];

/** Forma di un nome di colore ammessa dal database (l'appartenenza all'elenco la controlla l'API). */
export const THEME_COLOR_KEY_PATTERN = /^[a-z][a-z0-9-]{0,39}$/;
/** Colore salvato e restituito: sempre `#rrggbb` minuscolo, uguale al CHECK del database. */
export const THEME_COLOR_PATTERN = /^#[0-9a-f]{6}$/;

/** Versione diversa da quella letta: le preferenze sono cambiate altrove (409). */
export const THEME_VERSION_CONFLICT = 'THEME_VERSION_CONFLICT' as const;

const COLOR_KEY_SET: ReadonlySet<string> = new Set(THEME_COLOR_KEYS);

/** Un colore: `#rrggbb`, maiuscole ammesse e portate in minuscolo; nient'altro (nomi, `rgb()`, `var()`, 3 o 8 cifre). */
export const themeColorSchema = z
  .string('Colore non valido: usa #rrggbb')
  .regex(/^#[0-9a-fA-F]{6}$/, 'Colore non valido: usa #rrggbb')
  .transform((value) => value.toLowerCase());

/**
 * Mappa nome → colore, anche vuota o parziale (i nomi mancanti prendono il valore del tema di base). Ogni nome deve
 * essere nell'elenco: il controllo guarda le chiavi proprie dell'oggetto così come sono arrivate, `__proto__` compreso.
 */
export const themeCustomColorsSchema = z
  .custom<Record<string, unknown>>(
    (value) => typeof value === 'object' && value !== null && !Array.isArray(value),
    'Colori personalizzati: serve un oggetto nome → colore',
  )
  .superRefine((value, ctx) => {
    for (const key of Object.keys(value)) {
      if (!COLOR_KEY_SET.has(key)) ctx.addIssue({ code: 'custom', path: [key], message: `Colore sconosciuto: ${key}` });
    }
  })
  .pipe(z.partialRecord(z.enum(THEME_COLOR_KEYS, 'Colore sconosciuto'), themeColorSchema));
export type ThemeCustomColors = Partial<Record<ThemeColorKey, string>>;

/** Tema e colori in sostituzione completa, con il compare-and-set sulla versione. */
export const updateThemeSettingsSchema = z.strictObject({
  theme: z.enum(THEMES, 'Tema non valido'),
  /** Conservati anche quando il tema non è `custom`: tornando a «personalizzato» si ritrovano. */
  customColors: themeCustomColorsSchema,
  /** Versione letta (`GET /me/theme`); 0 se il tema non è mai stato salvato. */
  expectedVersion: z.number().int().min(0, 'Versione non valida'),
});
export type UpdateThemeSettingsRequest = z.output<typeof updateThemeSettingsSchema>;

export interface ThemeSettingsResponse {
  theme: Theme;
  /** Solo nomi dell'elenco attuale e colori `#rrggbb` minuscoli. */
  customColors: ThemeCustomColors;
  /** 0 finché l'utente non salva: vale il tema predefinito. */
  version: number;
  /** Null finché l'utente non salva. */
  updatedAt: string | null;
}
