// Tabella delle illustrazioni, in un punto solo: colore del file del proprietario → ruolo → variabile del tema.
// I colori esadecimali qui sono dati di confronto con i file di public/SVG, mai colori applicati alla pagina: per
// questo il file è ammesso, come lib/themes.ts, dalla prova dei colori scritti a mano (palette.test.ts). La pagina
// riceve solo `var(--ill-…)`, e il CSS lega i ruoli ai colori del tema, così le illustrazioni seguono il tema.
// Un colore che non sta qui fa rifiutare l'intero file (lib/illustration-svg.ts). Il bianco `#ffffff` non c'è: vale solo
// nel rettangolo di fondo, che si scarta (fondo trasparente); i bianchi interni dei disegni sono buchi `evenodd` dei
// tracciati, non forme bianche.

/** Colore del rettangolo di fondo che copre tutto il disegno: scartato, il fondo resta trasparente. */
export const ILLUSTRATION_BACKGROUND = '#ffffff';

export type IllustrationRole = 'dark' | 'mid' | 'light' | 'cream';

/** Colore di riempimento nel file (minuscolo) → ruolo. */
export const ILLUSTRATION_SOURCE_COLORS: Readonly<Record<string, IllustrationRole>> = {
  // contorni e tratti scuri (approvazioni, crm, fatture, scadenze)
  '#264827': 'dark',
  '#123518': 'dark',
  '#14361a': 'dark',
  '#16371d': 'dark',
  // pieni medi (crm, fatture, scadenze)
  '#9cb50f': 'mid',
  '#a4bb22': 'mid',
  '#abbe33': 'mid',
  // campiture chiare (crm, fatture, scadenze)
  '#cee192': 'light',
  '#e3f0bf': 'light',
  '#e4f2bd': 'light',
  // mollette di legno (solo fatture)
  '#e4d59f': 'cream',
};

/**
 * Ruolo → proprietà personalizzata dell'illustrazione. Il file servito da /illustrazioni-tema riempie ogni tracciato con
 * `style="fill:var(--ill-<ruolo>)"`; quale colore del tema valga per ogni ruolo lo dice il CSS (`.illustration` in
 * globals.css), non questo file:
 * - `dark` → `--text`: nel Green #294922, quasi uguale agli scuri originali (#123518–#264827); sul riquadro pieno
 *   (`.illustration-on-base`) `--on-base`, perché `--text` su `--base` nel Blue fa 2,95:1, sotto i 3:1 di un segno
 *   (nel Green 3,56:1), mentre `--on-base` fa 5,43:1 nel Green e 4,76:1 nel Blue ed è già nelle coppie provate.
 * - `mid` → `--base`: il colore principale del tema.
 * - `light` → `--tint-strong`: nel Green #e2eac6, il più vicino ai chiari (#e3f0bf e #e4f2bd differiscono di pochi
 *   punti; `--tint` #eef3dc è più pallido e sbiadirebbe le campiture).
 * - `cream` → `--amber-bg`: le mollette restano di un legno caldo e si distinguono dalle campiture chiare; con
 *   `--tint-strong` o `--tint` diventerebbero dello stesso colore della carta.
 */
export const ILLUSTRATION_ROLE_PROPERTY: Readonly<Record<IllustrationRole, string>> = {
  dark: '--ill-dark',
  mid: '--ill-mid',
  light: '--ill-light',
  cream: '--ill-cream',
};

/** Tono dell'illustrazione: `surface` sulle schede chiare, `on-base` sul riquadro pieno del colore principale. */
export type IllustrationTone = 'surface' | 'on-base';
