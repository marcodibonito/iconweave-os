// Lettura e scrittura vere del cookie del tema `iw_theme` (formato e controlli in theme-cookie.ts). Le regole di Next.js:
// leggere si può anche nella resa di un componente server (pagina di accesso, «Servizio non raggiungibile», pagina non
// trovata); scrivere solo in una Server Action o in un Route Handler. Una sola funzione scrive il cookie,
// `writeThemeCookie`, usata dopo l'accesso (app/login/actions.ts) e dal salvataggio del tema
// (app/impostazioni/tema/actions.ts). L'uscita non lo cancella.
import { cookies } from 'next/headers';
import { apiWithSession } from './api';
import { decodeThemeCookie, encodeThemeCookie, rememberTheme, THEME_COOKIE, type ThemeCookieValue, themeCookieOptions } from './theme-cookie';

/** Tema ricordato da questo browser, o `null` (vale il verde): senza cookie, con un valore non valido o fuori da una richiesta. */
export async function readThemeCookie(): Promise<ThemeCookieValue | null> {
  try {
    return decodeThemeCookie((await cookies()).get(THEME_COOKIE)?.value);
  } catch {
    return null;
  }
}

/**
 * Scrive il cookie per il tema indicato (solo in una Server Action o in un Route Handler); `false` se il tema non è
 * valido o la scrittura non riesce. Mai un'eccezione.
 */
export async function writeThemeCookie(settings: { theme: unknown; customColors: unknown }): Promise<boolean> {
  const value = encodeThemeCookie(settings);
  if (value === null) return false;
  try {
    (await cookies()).set(THEME_COOKIE, value, themeCookieOptions(process.env.NODE_ENV));
    return true;
  } catch {
    return false;
  }
}

/** Legge il tema dall'API con la sessione di questa richiesta e lo scrive nel cookie; mai un'eccezione. */
export function rememberThemeFromApi(): Promise<boolean> {
  return rememberTheme(() => apiWithSession('/me/theme'), writeThemeCookie);
}
