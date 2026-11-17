// Temi predefiniti dell'interfaccia come dati: per ognuno il valore di tutte le variabili di colore di `:root`
// (`THEME_COLOR_KEYS` di @iconweave/contracts). È l'unico file, oltre a `:root` di globals.css, in cui si scrivono
// colori esadecimali (lo controlla palette.test.ts).
// - `green` coincide con `:root` di globals.css, che resta la fonte del verde e il valore di riserva: la prova
//   themes.test.ts lo confronta riga per riga con il foglio di stile.
// - `blue` nasce dal colore principale #0082e4 (decisione del proprietario, 16/11/2026), con la stessa struttura del
//   verde e la tinta blu nelle derivate; pannello e schede restano grigio chiarissimo e bianco; i colori di stato
//   (riuscito, attenzione, pericolo, in scadenza, ambra) restano quelli del verde, perché dicono uno stato e non un
//   tema. Fa eccezione «informazione» (17/11/2026): il suo blu sul tema blu si confondeva con le etichette del colore
//   principale (circa 1,05:1 contro `accent-*` e `tint`), così nel Blue è viola (`BLUE_INFO_COLORS`).
//   Testo sul colore principale blu notte (il bianco su #0082e4 fa 3,95:1, sotto 4,5).
// Le coppie di contrasto valgono per ogni tema predefinito: palette.test.ts.
import type { ThemeColorKey } from '@iconweave/contracts';

export type ThemeColors = Readonly<Record<ThemeColorKey, string>>;

/** Colori di stato: uguali in ogni tema predefinito, salvo «informazione» nel Blue (`BLUE_INFO_COLORS`). */
const STATE_COLORS = {
  'success-text': '#1d6b5a',
  'success-bg': '#d8f0e9',
  'success-mark': '#2f9e86',
  'warning-text': '#a32b44',
  'warning-bg': '#fbe1e5',
  'warning-mark': '#d0566f',
  'danger-text': '#b42318',
  'danger-bg': '#fdecea',
  'danger-mark': '#c4202a',
  'danger-solid': '#b42318',
  'orange-text': '#9a4a0b',
  'orange-bg': '#fde8d3',
  'orange-mark': '#c96a0a',
  'info-text': '#1f4f99',
  'info-bg': '#dde9fb',
  'info-mark': '#3b6fc4',
  'amber-text': '#8a5a00',
  'amber-bg': '#fbf0cf',
} as const satisfies Partial<Record<ThemeColorKey, string>>;

export const GREEN_THEME: ThemeColors = {
  base: '#84a51c',
  'base-hover': '#96b82a',
  'base-strong': '#5b7313',
  'on-base': '#16290f',
  tint: '#eef3dc',
  'tint-strong': '#e2eac6',
  ink: '#1d3417',
  'ink-hover': '#2a4722',
  bg: '#dde3cb',
  panel: '#f5f5f5',
  surface: '#ffffff',
  'surface-soft': '#f4f6ee',
  'surface-hover': '#eef1e5',
  'field-border': '#848e76',
  separator: '#cfd7bd',
  divider: '#edf0e5',
  text: '#294922',
  'text-2': '#5f6b58',
  'text-3': '#646e5c',
  'on-ink': '#ffffff',
  'on-strong': '#ffffff',
  focus: '#1d3417',
  ...STATE_COLORS,
  'neutral-text': '#56604f',
  'neutral-bg': '#eef0e9',
  'accent-text': '#4a6110',
  'accent-bg': '#eef3dc',
};

/**
 * «Informazione» nel solo tema Blue: viola (tinta circa 265°), lontano dal blu del tema (circa 207°) e dalle tinte
 * degli altri stati (verde acqua, cremisi, rosso, arancio, ambra). Contrasti in palette.test.ts.
 */
export const BLUE_INFO_COLORS = {
  'info-text': '#5b2a9e',
  'info-bg': '#efe6fb',
  'info-mark': '#7e4cc4',
} as const satisfies Partial<Record<ThemeColorKey, string>>;

export const BLUE_THEME: ThemeColors = {
  base: '#0082e4',
  'base-hover': '#2b95ea',
  'base-strong': '#0062ad',
  'on-base': '#021226',
  tint: '#e4f0fb',
  'tint-strong': '#d2e5f6',
  ink: '#0c2747',
  'ink-hover': '#16395f',
  bg: '#cfdeed',
  panel: '#f5f5f5',
  surface: '#ffffff',
  'surface-soft': '#eff4f9',
  'surface-hover': '#e6eef6',
  'field-border': '#74869a',
  separator: '#c3d3e3',
  divider: '#e5ecf3',
  text: '#173a5e',
  'text-2': '#55657a',
  'text-3': '#5a697c',
  'on-ink': '#ffffff',
  'on-strong': '#ffffff',
  focus: '#0c2747',
  ...STATE_COLORS,
  ...BLUE_INFO_COLORS,
  'neutral-text': '#536070',
  'neutral-bg': '#ebeff4',
  'accent-text': '#0a5594',
  'accent-bg': '#e4f0fb',
};

/** Temi con i colori decisi (il personalizzato parte dal verde). */
export const PRESET_THEMES = { green: GREEN_THEME, blue: BLUE_THEME } as const;
export type PresetTheme = keyof typeof PRESET_THEMES;
