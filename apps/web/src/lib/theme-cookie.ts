// Cookie `iw_theme`: l'ultimo tema usato su questo browser, per le pagine senza sessione (accesso, «Servizio non
// raggiungibile», pagina non trovata), dove il server non sa chi è l'utente (decisione del proprietario, 17/11/2026).
// Contiene SOLO il nome del tema e, per `custom`, i colori: nessun dato dell'utente (niente id, email, azienda,
// versione). Formato: JSON compatto `{"t":"blue"}` o `{"t":"custom","c":{"base":"#rrggbb",…}}` (colori nell'ordine di
// `THEME_COLOR_KEYS`, quindi deterministico), codificato in base64url senza riempimento, che sta in un cookie senza
// altre codifiche. Il valore letto è un dato ostile: tetto di lunghezza prima di analizzarlo, poi ogni controllo; ogni
// difetto ⇒ `null` (vale il verde), mai un'eccezione né un valore parziale. Le regole dei colori sono quelle del
// contratto (`themeCustomColorsSchema`) e di `safeThemeEntries`, non riscritte qui. Codice puro, provato in
// theme-cookie.test.ts; la lettura e la scrittura vere (`cookies()` di Next.js) stanno in theme-cookie-store.ts.
import { THEMES, type Theme, type ThemeCustomColors, themeCustomColorsSchema } from '@iconweave/contracts';
import { readThemeSettings } from './theme-data';
import { safeThemeEntries } from './theme-style';

export const THEME_COOKIE = 'iw_theme';

/** Un anno, in secondi. */
export const THEME_COOKIE_MAX_AGE_SECONDS = 365 * 24 * 60 * 60;

/**
 * Tetto del valore codificato, in caratteri, controllato prima di decodificare. Il valore più lungo possibile (tema
 * personalizzato con tutti i 44 colori) è di 1308 caratteri, 1317 con il nome (la prova lo misura): il tetto lascia
 * margine e resta lontano dai circa 4 KB che un browser accetta per cookie.
 */
export const THEME_COOKIE_MAX_LENGTH = 2048;

/** Ciò che il cookie porta: tema e colori personalizzati validi (vuoti per Green e Blue). */
export interface ThemeCookieValue {
  theme: Theme;
  customColors: ThemeCustomColors;
}

const BASE64URL = /^[A-Za-z0-9_-]+$/;

function toBase64Url(ascii: string): string {
  return btoa(ascii).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

/** Testo UTF-8 dal base64url, o `null` per qualsiasi codifica rotta. */
function fromBase64Url(value: string): string | null {
  if (!BASE64URL.test(value) || value.length % 4 === 1) return null;
  try {
    const padded = value.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - (value.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function encodeJson(theme: Theme, colors: ReadonlyArray<readonly [string, string]> | null): string {
  // Solo nomi dell'elenco, valori #rrggbb e nomi dei temi: testo ASCII, quindi btoa non fallisce.
  return toBase64Url(JSON.stringify(colors === null ? { t: theme } : { t: theme, c: Object.fromEntries(colors) }));
}

/**
 * Valore del cookie per il tema scelto, o `null` se il tema non è tra quelli ammessi. Per `custom` scrive tutti i colori
 * validi salvati: anche tutti e 44 stanno sotto il tetto, quindi non serve ridurli ai soli diversi dal verde.
 */
export function encodeThemeCookie(settings: { theme: unknown; customColors: unknown }): string | null {
  const theme = THEMES.find((value) => value === settings.theme);
  if (theme === undefined) return null;
  const value = encodeJson(theme, theme === 'custom' ? safeThemeEntries(settings.customColors) : null);
  return value.length <= THEME_COOKIE_MAX_LENGTH ? value : null;
}

/** Tema dal valore del cookie, o `null` (vale il verde) per qualsiasi valore non perfettamente valido. */
export function decodeThemeCookie(value: unknown): ThemeCookieValue | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > THEME_COOKIE_MAX_LENGTH) return null;
  const text = fromBase64Url(value);
  if (text === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isPlainObject(parsed)) return null;
  const keys = Object.keys(parsed);
  if (keys.some((key) => key !== 't' && key !== 'c')) return null;
  const theme = THEMES.find((name) => name === parsed.t);
  if (theme === undefined) return null;
  if (theme !== 'custom') return keys.includes('c') ? null : { theme, customColors: {} };
  if (!keys.includes('c')) return null;
  const colors = parsed.c;
  // Regola del contratto (chiavi dell'elenco, `__proto__` compreso) e poi quella dello `<style>` (#rrggbb minuscolo):
  // basta una coppia scartata per rifiutare tutto.
  if (!isPlainObject(colors) || !themeCustomColorsSchema.safeParse(colors).success) return null;
  const entries = safeThemeEntries(colors);
  if (entries.length !== Object.keys(colors).length) return null;
  return { theme, customColors: Object.fromEntries(entries) };
}

export interface ThemeCookieOptions {
  path: '/';
  sameSite: 'lax';
  httpOnly: true;
  secure: boolean;
  maxAge: number;
}

/**
 * Attributi del cookie. `Secure` con la stessa regola del cookie di sessione `iw_session` dell'API
 * (`cookieSecure: NODE_ENV === 'production'` in apps/api/src/auth/auth.config.ts).
 */
export function themeCookieOptions(nodeEnv: string | undefined): ThemeCookieOptions {
  return { path: '/', sameSite: 'lax', httpOnly: true, secure: nodeEnv === 'production', maxAge: THEME_COOKIE_MAX_AGE_SECONDS };
}

/**
 * Legge il tema dell'utente (`GET /me/theme`, con la sessione) e lo scrive nel cookie. Ogni problema (API spenta,
 * sessione assente, risposta strana, scrittura non riuscita) ⇒ `false` e nessuna eccezione: chi chiama (l'accesso)
 * non deve fallire per il tema.
 */
export async function rememberTheme(
  read: () => Promise<Response>,
  write: (settings: ThemeCookieValue) => Promise<boolean>,
): Promise<boolean> {
  try {
    const response = await read();
    if (!response.ok) return false;
    const settings = readThemeSettings(await response.json());
    if (settings === null) return false;
    return await write({ theme: settings.theme, customColors: settings.customColors });
  } catch {
    return false;
  }
}
