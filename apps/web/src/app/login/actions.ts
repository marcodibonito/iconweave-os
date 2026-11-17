'use server';

// Server Action chiamata dal modulo di accesso dopo il secondo passo riuscito: il cookie di sessione `iw_session` l'ha
// già impostato l'API (attraverso la riscrittura di /api) e questa richiesta lo porta. Legge il tema dell'utente e lo
// ricorda nel cookie `iw_theme` (lib/theme-cookie-store.ts), poi porta alla Home. Un errore nella lettura del tema
// non ferma l'accesso: si entra lo stesso e la pagina di accesso resta col tema di prima (o verde).
import { redirect } from 'next/navigation';
import { rememberThemeFromApi } from '../../lib/theme-cookie-store';

export async function enterAfterLogin(): Promise<void> {
  await rememberThemeFromApi();
  redirect('/');
}
