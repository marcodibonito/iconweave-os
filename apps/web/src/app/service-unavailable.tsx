import { AuthCard } from '../components/auth-card';
import { buttonClass } from '../components/ui';
import { UNREACHABLE_MESSAGE } from '../lib/unreachable';

/** Al posto della pagina quando l'API non risponde: nessun contenuto riservato, solo il messaggio. */
export function ServiceUnavailable({ retryHref }: { retryHref: string }) {
  return (
    <AuthCard subtitle="Servizio non raggiungibile">
      <p className="ui-error" role="alert" data-testid="service-unavailable">
        {UNREACHABLE_MESSAGE}
      </p>
      <p className="auth-text">Controlla che l&apos;API sia avviata e che API_URL indichi il suo indirizzo, poi riprova.</p>
      {/* Collegamento semplice, non <Link>: la pagina va ricaricata dal server. */}
      <a className={buttonClass('primary')} href={retryHref}>
        Riprova
      </a>
    </AuthCard>
  );
}
