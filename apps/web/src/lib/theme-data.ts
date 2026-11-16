// Lettura del tema del proprietario (`GET /me/theme`), una sola volta per richiesta (`cache` di React): la usano la
// struttura delle pagine riservate, che scrive le variabili del tema, e la scheda «Tema». Qualsiasi problema (API non
// raggiungibile, sessione scaduta, risposta strana) ⇒ `null`: vale il verde di `:root` e la pagina non si rompe. Il
// ritorno a /login e «Servizio non raggiungibile» li decidono le altre letture della pagina, non questa.
import { THEMES, type ThemeSettingsResponse } from '@iconweave/contracts';
import { cache } from 'react';
import { apiWithSession } from './api';
import { safeThemeEntries } from './theme-style';

/** Risposta dell'API ridotta a ciò che si usa, senza fidarsi della forma; colori solo validi. */
export function readThemeSettings(body: unknown): ThemeSettingsResponse | null {
  if (typeof body !== 'object' || body === null) return null;
  const record = body as Record<string, unknown>;
  const theme = THEMES.find((value) => value === record.theme);
  if (theme === undefined || typeof record.version !== 'number' || !Number.isInteger(record.version) || record.version < 0) return null;
  return {
    theme,
    customColors: Object.fromEntries(safeThemeEntries(record.customColors)),
    version: record.version,
    updatedAt: typeof record.updatedAt === 'string' ? record.updatedAt : null,
  };
}

export const getThemeSettings = cache(async (): Promise<ThemeSettingsResponse | null> => {
  try {
    const response = await apiWithSession('/me/theme');
    if (!response.ok) return null;
    return readThemeSettings(await response.json());
  } catch {
    return null;
  }
});
