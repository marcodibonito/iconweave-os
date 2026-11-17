import { AuthCard } from '../components/auth-card';
import { buttonClass } from '../components/ui';
import { readThemeCookie } from '../lib/theme-cookie-store';

export const metadata = { title: 'Non trovato · Iconweave OS' };

/**
 * Record inesistente (o di un'altra azienda: l'API non distingue) o indirizzo sbagliato. Fuori dalla struttura delle
 * pagine riservate: tema ricordato da questo browser (cookie `iw_theme`), come la pagina di accesso.
 */
export default async function NotFound() {
  return (
    <AuthCard subtitle="Pagina non trovata" theme={await readThemeCookie()}>
      <p className="auth-text">Quello che cerchi non esiste, oppure l&apos;indirizzo non è corretto.</p>
      <a className={buttonClass('primary')} href="/">
        Torna alla Home
      </a>
    </AuthCard>
  );
}
