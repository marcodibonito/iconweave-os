// Parole della scheda «Tema»: nomi dei temi, nome e uso di ogni colore, gruppi, avvisi di contrasto ed esiti. Codice
// puro, provato in theme-labels.test.ts (ogni colore dell'elenco ha il suo nome e il suo gruppo).
import type { Theme, ThemeColorKey } from '@iconweave/contracts';
import type { ColorAlias, ContrastCheck, PaletteName } from './palette-pairs';

export const THEME_NAME: Readonly<Record<Theme, string>> = {
  green: 'Green',
  blue: 'Blue',
  custom: 'Personalizzato',
};

export const THEME_DESCRIPTION: Readonly<Record<Theme, string>> = {
  green: 'Il verde di sempre con il testo verde scuro: il tema di partenza.',
  blue: 'Il blu con il testo blu notte; i colori degli stati restano quelli di sempre, tranne «informazione», che è viola per non confondersi con il blu.',
  custom: 'I colori che scegli tu, uno per uno, a partire dal verde o dal blu.',
};

export interface ColorLabel {
  label: string;
  use: string;
}

export const COLOR_LABEL: Readonly<Record<ThemeColorKey, ColorLabel>> = {
  base: { label: 'Colore principale', use: 'Fascia laterale, pulsante primario, giorno di oggi' },
  'base-hover': { label: 'Colore principale al passaggio', use: 'Pulsante primario sotto il puntatore' },
  'base-strong': { label: 'Colore principale scuro', use: 'Collegamenti e segni sulle schede bianche' },
  'on-base': { label: 'Testo sul colore principale', use: 'Testo e icone sopra il colore principale' },
  tint: { label: 'Tinta chiara', use: 'Pulsante secondario, riquadro «Nuovo», giorno di oggi nel calendario' },
  'tint-strong': { label: 'Tinta chiara intensa', use: 'Scelte attive: filtri, opzioni, righe scelte' },
  ink: { label: 'Pulsante scuro', use: 'Pulsanti scuri e barra della voce attiva nella fascia' },
  'ink-hover': { label: 'Pulsante scuro al passaggio', use: 'Pulsante scuro sotto il puntatore' },
  bg: { label: 'Fondo della pagina di accesso', use: 'Si vede solo dietro la scheda di accesso' },
  panel: { label: 'Pannello', use: 'Fondo grande della pagina, a tutta finestra' },
  surface: { label: 'Scheda', use: 'Schede, dialoghi, campi dei moduli' },
  'surface-soft': { label: 'Zona tenue', use: 'Righe e riquadri dentro le schede' },
  'surface-hover': { label: 'Zona tenue al passaggio', use: 'Righe sotto il puntatore' },
  'field-border': { label: 'Confine dei campi', use: 'Bordo dei campi dei moduli e delle caselle' },
  separator: { label: 'Linea di guida', use: 'Tratteggi dell’agenda e rientri' },
  divider: { label: 'Separatore delle righe', use: 'Linee tra le righe di tabelle ed elenchi' },
  text: { label: 'Testo', use: 'Testo principale e titoli' },
  'text-2': { label: 'Testo secondario', use: 'Spiegazioni e dettagli' },
  'text-3': { label: 'Etichette e note', use: 'Etichette dei dati e note piccole' },
  'on-ink': { label: 'Testo sul pulsante scuro', use: 'Testo e icone sopra il pulsante scuro' },
  'on-strong': { label: 'Testo sui colori pieni', use: 'Testo sul colore principale scuro e sul rosso pieno' },
  focus: { label: 'Anello del fuoco', use: 'Contorno dell’elemento scelto con la tastiera' },
  'success-text': { label: 'Riuscito: testo', use: 'Pagato, riuscito, completato' },
  'success-bg': { label: 'Riuscito: fondo', use: 'Etichette e avvisi riusciti' },
  'success-mark': { label: 'Riuscito: segno', use: 'Anelli e punti di ciò che è riuscito' },
  'warning-text': { label: 'Attenzione: testo', use: 'Fatture ricevute da pagare, scaduto lieve' },
  'warning-bg': { label: 'Attenzione: fondo', use: 'Etichette di attenzione' },
  'warning-mark': { label: 'Attenzione: segno', use: 'Anelli e punti di attenzione' },
  'danger-text': { label: 'Pericolo: testo', use: 'Errori, importi negativi' },
  'danger-bg': { label: 'Pericolo: fondo', use: 'Avvisi gravi ed errori' },
  'danger-mark': { label: 'Pericolo: segno', use: 'Anelli, punti e barre di pericolo' },
  'danger-solid': { label: 'Rosso pieno', use: 'Pulsante dell’arresto di emergenza' },
  'orange-text': { label: 'In scadenza: testo', use: 'In scadenza, esito incerto' },
  'orange-bg': { label: 'In scadenza: fondo', use: 'Etichette di ciò che scade presto' },
  'orange-mark': { label: 'In scadenza: segno', use: 'Anelli e punti di ciò che scade presto' },
  'info-text': { label: 'Informazione: testo', use: 'Etichette informative' },
  'info-bg': { label: 'Informazione: fondo', use: 'Fondo delle etichette informative' },
  'info-mark': { label: 'Informazione: segno', use: 'Punti e icone informative' },
  'amber-text': { label: 'Ambra: testo', use: 'Etichette color ambra' },
  'amber-bg': { label: 'Ambra: fondo', use: 'Fondo delle etichette ambra' },
  'neutral-text': { label: 'Neutro: testo', use: 'Funzioni sospese, uscite nei grafici' },
  'neutral-bg': { label: 'Neutro: fondo', use: 'Fondo delle funzioni sospese' },
  'accent-text': { label: 'Accento: testo', use: 'Etichette del colore principale' },
  'accent-bg': { label: 'Accento: fondo', use: 'Fondo delle etichette del colore principale' },
};

/** Nomi delle variabili che sono solo un alias (compaiono negli avvisi di contrasto). */
export const ALIAS_LABEL: Readonly<Record<ColorAlias, string>> = {
  link: 'Collegamenti',
  'chart-in': 'Entrate nei grafici',
  'chart-out': 'Uscite nei grafici',
  'chart-out-gap': 'Righe delle uscite nei grafici',
  'chart-prev': 'Anno precedente nei grafici',
  'chart-zero': 'Linea dello zero nei grafici',
  'chart-track': 'Binario delle barre nei grafici',
  'chart-age-1': 'Scaduto da 1 a 30 giorni',
  'chart-age-2': 'Scaduto da 31 a 60 giorni',
  'chart-age-3': 'Scaduto da 61 a 90 giorni',
  'chart-age-4': 'Scaduto da oltre 90 giorni',
};

export interface ColorGroup {
  title: string;
  keys: readonly ThemeColorKey[];
}

/** I 44 colori in quattro gruppi, ognuno una volta sola. */
export const COLOR_GROUPS: readonly ColorGroup[] = [
  {
    title: 'Colore principale e pulsanti',
    keys: ['base', 'base-hover', 'base-strong', 'on-base', 'tint', 'tint-strong', 'ink', 'ink-hover', 'on-ink', 'on-strong', 'focus', 'accent-text', 'accent-bg'],
  },
  {
    title: 'Fondi e superfici',
    keys: ['bg', 'panel', 'surface', 'surface-soft', 'surface-hover', 'field-border', 'separator', 'divider'],
  },
  { title: 'Testi', keys: ['text', 'text-2', 'text-3'] },
  {
    title: 'Stati',
    keys: [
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
    ],
  },
];

export function paletteLabel(name: PaletteName): string {
  return name in ALIAS_LABEL ? ALIAS_LABEL[name as ColorAlias] : COLOR_LABEL[name as ThemeColorKey].label;
}

/**
 * Rapporto in formato italiano, troncato (mai arrotondato verso l'alto: 4,499 resta sotto 4,5), con due decimali
 * per i rapporti sotto 10.
 */
export function formatRatio(ratio: number): string {
  const digits = ratio < 10 ? 2 : 1;
  const factor = 10 ** digits;
  return (Math.floor(ratio * factor) / factor).toFixed(digits).replace('.', ',');
}

export const formatMin = (min: number): string => String(min).replace('.', ',');

/** «Testo sul colore principale su Colore principale: 2,95 — minimo 4,5». */
export function contrastIssueText(check: ContrastCheck): string {
  return `${paletteLabel(check.fg)} su ${paletteLabel(check.bg).toLowerCase()}: ${formatRatio(check.ratio)} — minimo ${formatMin(check.min)}`;
}

export const CONTRAST_KIND: Readonly<Record<ContrastCheck['kind'], string>> = {
  text: 'testo',
  graphic: 'segno o bordo',
};

/** Nota fissa sulle immagini: le illustrazioni della Home seguono il tema (17/11/2026), il logo no. */
export const IMAGES_NOTE =
  'Le illustrazioni della Home prendono i colori del tema; il logo è un’immagine con i suoi colori e resta uguale con ogni tema.';

/**
 * Nota fissa sulla pagina di accesso: lì il server non sa chi entra, quindi vale l'ultimo tema usato su questo browser
 * (cookie `iw_theme`, scritto all'accesso e a ogni salvataggio del tema).
 */
export const LOGIN_THEME_NOTE =
  'La pagina di accesso usa l’ultimo tema scelto su questo browser: si aggiorna quando salvi un tema e a ogni accesso; su un browser nuovo è verde finché non entri.';

/** Esiti mostrati dopo il ricaricamento della pagina (`?esito=`): solo questi valori. */
export const THEME_OUTCOMES = {
  'tema-salvato': { tone: 'success', text: 'Tema salvato: vale da adesso in tutte le pagine.' },
  'tema-in-conflitto': {
    tone: 'error',
    text: "Il tema era stato cambiato da un'altra parte (per esempio un'altra scheda) dopo che avevi aperto questa pagina: la tua scelta non è stata salvata. La pagina mostra ora il tema salvato: controllalo e ripeti la scelta se serve ancora.",
  },
} as const satisfies Record<string, { tone: 'success' | 'error'; text: string }>;

export type ThemeOutcome = keyof typeof THEME_OUTCOMES;

export function readThemeOutcome(value: string | string[] | undefined): ThemeOutcome | null {
  const text = Array.isArray(value) ? value[0] : value;
  return text !== undefined && Object.hasOwn(THEME_OUTCOMES, text) ? (text as ThemeOutcome) : null;
}
