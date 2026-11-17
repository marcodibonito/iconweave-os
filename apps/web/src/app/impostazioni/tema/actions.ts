'use server';

// Server Action del tema dell'interfaccia: sostituzione completa (`PUT /me/theme`) con la versione mostrata dalla
// pagina. Inoltra all'API con il cookie del proprietario. Non è un'azione degli agenti: niente Governor né registro.
import { THEME_VERSION_CONFLICT, type ThemeSettingsResponse } from '@iconweave/contracts';
import { redirect } from 'next/navigation';
import { apiSend } from '../../../lib/api-data';
import { prepare } from '../../../lib/crm-forms';
import type { FormState } from '../../../lib/form-state';
import { refreshPages } from '../../../lib/submit';
import { rememberThemeFromApi, writeThemeCookie } from '../../../lib/theme-cookie-store';
import { themeSettingsSpec } from '../../../lib/theme-forms';

const BASE = '/impostazioni/tema';

/**
 * Salvato, o già cambiato da un'altra parte (409 sulla versione): la pagina si ricarica, con il tema vero applicato a
 * tutta l'interfaccia, e dice l'esito in parole, senza ritentare. Gli altri errori restano accanto ai colori.
 */
export async function saveTheme(form: FormData): Promise<FormState> {
  const prepared = prepare(themeSettingsSpec, form);
  if (!prepared.ok) return prepared.state;
  const result = await apiSend<ThemeSettingsResponse>('/me/theme', 'PUT', prepared.input, { fields: themeSettingsSpec.fields });
  if (!result.ok) {
    if (result.code !== THEME_VERSION_CONFLICT) return result.state;
    // Il tema salvato è quello cambiato altrove: il cookie della pagina di accesso si allinea a quello.
    await rememberThemeFromApi();
    refreshPages();
    redirect(`${BASE}?esito=tema-in-conflitto`);
  }
  // Tema ricordato in questo browser per la pagina di accesso (cookie `iw_theme`); un errore non annulla il salvataggio.
  await writeThemeCookie(result.data);
  refreshPages();
  redirect(`${BASE}?esito=tema-salvato`);
}
