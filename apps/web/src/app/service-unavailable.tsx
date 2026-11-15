import { AuthCard } from '../components/auth-card';
import { buttonClass } from '../components/ui';
import { type UnavailableCause, unavailableCause } from '../lib/unavailable-cause';
import { DATABASE_RETRY_HINT, DATABASE_UNAVAILABLE_MESSAGE, UNREACHABLE_MESSAGE } from '../lib/unreachable';

/**
 * Al posto della pagina quando l'API non risponde o non raggiunge i dati: nessun contenuto riservato, solo il
 * messaggio. La causa, se non è indicata, è quella annotata dalle letture di questa richiesta.
 */
export function ServiceUnavailable({ retryHref, cause = unavailableCause() }: { retryHref: string; cause?: UnavailableCause }) {
  return (
    <AuthCard subtitle="Servizio non raggiungibile">
      <p className="ui-error" role="alert" data-testid="service-unavailable">
        {cause === 'database' ? DATABASE_UNAVAILABLE_MESSAGE : UNREACHABLE_MESSAGE}
      </p>
      <p className="auth-text">
        {cause === 'database'
          ? DATABASE_RETRY_HINT
          : "Controlla che l'API sia avviata e che API_URL indichi il suo indirizzo, poi riprova."}
      </p>
      {/* Collegamento semplice, non <Link>: la pagina va ricaricata dal server. */}
      <a className={buttonClass('primary')} href={retryHref}>
        Riprova
      </a>
    </AuthCard>
  );
}
