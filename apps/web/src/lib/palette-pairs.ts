// Coppie di colori che l'interfaccia usa per testi, icone e segni, con le soglie WCAG 2.x: testi almeno 4,5:1; icone,
// anelli, punti e bordi che portano un significato almeno 3:1. Un solo elenco per due usi: la prova della tavolozza
// (palette.test.ts, su `:root` e su ogni tema predefinito) e gli avvisi dal vivo della scheda «Tema» (colori
// personalizzati). Codice puro, senza Next.js.
import type { ThemeColorKey } from '@iconweave/contracts';

/**
 * Variabili di `:root` che sono solo un alias di un colore (`--link: var(--base-strong)` e i colori dei grafici).
 * Una prova (palette.test.ts) controlla che coincidano con globals.css.
 */
export const COLOR_ALIASES = {
  link: 'base-strong',
  'chart-in': 'base-strong',
  'chart-out': 'neutral-text',
  'chart-out-gap': 'neutral-bg',
  'chart-prev': 'text',
  'chart-zero': 'text-3',
  'chart-track': 'surface-soft',
  'chart-age-1': 'orange-mark',
  'chart-age-2': 'warning-mark',
  'chart-age-3': 'danger-mark',
  'chart-age-4': 'danger-solid',
} as const satisfies Record<string, ThemeColorKey>;

export type ColorAlias = keyof typeof COLOR_ALIASES;
export type PaletteName = ThemeColorKey | ColorAlias;

export const TEXT_MIN = 4.5;
export const GRAPHIC_MIN = 3;

/** [primo piano, sfondo] dei testi: almeno 4,5:1. */
export const TEXT_PAIRS: ReadonlyArray<readonly [PaletteName, PaletteName]> = [
  // testo sulle superfici chiare
  ...(['panel', 'surface', 'surface-soft', 'surface-hover', 'tint', 'tint-strong'] as const).map((bg) => ['text', bg] as const),
  ...(['panel', 'surface', 'surface-soft', 'surface-hover', 'tint'] as const).map((bg) => ['text-2', bg] as const),
  ...(['panel', 'surface', 'surface-soft'] as const).map((bg) => ['text-3', bg] as const),
  ['link', 'surface'],
  // fascia dei mesi delle fatture: testo sulla barra tenue di fondo e sul mese scelto
  ['text-2', 'tint-strong'],
  // importi negativi (note di credito) sulle righe e sulla riga di totale; IVA in grigio sulla riga di totale
  ['danger-text', 'surface-soft'],
  ['link', 'panel'],
  // superfici del colore principale: testo scuro sul colore di base, bianco solo sulle varianti scure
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
  // cruscotto: valori mancanti e note sulle zone tenui
  ['text-2', 'chart-track'],
  ['text-3', 'surface-soft'],
  // testi di stato direttamente sulle schede bianche e sul pannello
  ...(['success-text', 'warning-text', 'danger-text', 'orange-text', 'info-text', 'accent-text'] as const).flatMap((fg) => [
    [fg, 'surface'] as const,
    [fg, 'panel'] as const,
  ]),
];

/** [segno, sfondo] di icone, anelli, punti e bordi con un significato: almeno 3:1. */
export const GRAPHIC_PAIRS: ReadonlyArray<readonly [PaletteName, PaletteName]> = [
  ['on-base', 'base'], // icone della fascia laterale
  ['ink', 'base'], // barra della voce attiva sul bordo della fascia laterale (16/11/2026)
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
  // grafici del cruscotto dell'amministrazione: segni sulla scheda, sulle zone tenui e sul binario delle barre
  ...(['chart-in', 'chart-out', 'chart-prev', 'chart-zero'] as const).flatMap((fg) => [
    [fg, 'surface'] as const,
    [fg, 'surface-soft'] as const,
    [fg, 'chart-track'] as const,
  ]),
  ['chart-out', 'chart-out-gap'],
  ...(['chart-age-1', 'chart-age-2', 'chart-age-3', 'chart-age-4'] as const).flatMap((fg) => [
    [fg, 'surface'] as const,
    [fg, 'surface-soft'] as const,
  ]),
];

/**
 * Fondo del riquadro del logo nella scheda di accesso (solo lì: nella fascia il logo sta sul verde, vedi
 * `SIDEBAR_LOGO_EXCEPTION`). Il logo (`public/SVG/logo.svg`) ha i suoi colori fissi, bianco e grigio chiarissimo, che
 * non sono variabili della tavolozza: la prova (palette.test.ts) li legge dal file e misura almeno 3:1 (segno grafico)
 * su questo fondo in `:root` e in ogni tema predefinito. Su `base` non basterebbe (Green 2,85).
 */
export const LOGO_BACKDROP: ThemeColorKey = 'base-strong';

/**
 * Eccezione dichiarata al contrasto dei segni grafici: il logo della fascia laterale sta direttamente su `--base`,
 * senza riquadro. Motivo: il proprietario, visto il riquadro `--base-strong`, ha deciso il 17/11/2026 che nella fascia il
 * logo non abbia sfondo; il bianco del logo su `--base` fa 2,85:1 in Green, sotto 3:1, ed è accettato. Non è un silenzio: la prova misura il rapporto per ogni tema predefinito, vuole il Green
 * tra `greenMin` e 3:1 (se i colori cambiano lo dice) e ogni altro tema almeno 3:1. Il logo ha anche un nome scritto,
 * il testo alternativo «Iconweave OS» del collegamento.
 */
export const SIDEBAR_LOGO_EXCEPTION = {
  name: 'logo della fascia su --base',
  decidedOn: '2026-11-17',
  background: 'base',
  greenMin: 2.8,
} as const satisfies { name: string; decidedOn: string; background: ThemeColorKey; greenMin: number };

const HEX = /^#[0-9a-f]{6}$/i;

/** Luminanza relativa WCAG di un colore `#rrggbb`. */
export function luminance(hex: string): number {
  if (!HEX.test(hex)) throw new Error(`Colore non valido: ${hex}`);
  const channels = [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16) / 255);
  const [r, g, b] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Rapporto di contrasto WCAG 2.x tra due colori `#rrggbb` (da 1 a 21). */
export function contrastRatio(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

/** Il colore che una variabile della tavolozza assume con questi colori (gli alias seguono il colore a cui puntano). */
export function paletteColor(colors: Readonly<Record<ThemeColorKey, string>>, name: PaletteName): string {
  return name in COLOR_ALIASES ? colors[COLOR_ALIASES[name as ColorAlias]] : colors[name as ThemeColorKey];
}

export interface ContrastCheck {
  fg: PaletteName;
  bg: PaletteName;
  kind: 'text' | 'graphic';
  min: number;
  ratio: number;
}

/** Tutte le coppie, una volta sola ciascuna (un testo vale anche come segno: resta la soglia del testo). */
export function contrastChecks(colors: Readonly<Record<ThemeColorKey, string>>): ContrastCheck[] {
  const seen = new Set<string>();
  const checks: ContrastCheck[] = [];
  const add = (pairs: ReadonlyArray<readonly [PaletteName, PaletteName]>, kind: ContrastCheck['kind'], min: number) => {
    for (const [fg, bg] of pairs) {
      const id = `${fg}|${bg}`;
      if (seen.has(id)) continue;
      seen.add(id);
      checks.push({ fg, bg, kind, min, ratio: contrastRatio(paletteColor(colors, fg), paletteColor(colors, bg)) });
    }
  };
  add(TEXT_PAIRS, 'text', TEXT_MIN);
  add(GRAPHIC_PAIRS, 'graphic', GRAPHIC_MIN);
  return checks;
}

/** Le coppie sotto soglia, dalla più lontana dalla soglia. */
export function contrastIssues(colors: Readonly<Record<ThemeColorKey, string>>): ContrastCheck[] {
  return contrastChecks(colors)
    .filter((check) => check.ratio < check.min)
    .sort((a, b) => a.ratio / a.min - b.ratio / b.min);
}
