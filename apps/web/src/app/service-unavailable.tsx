import { UNREACHABLE_MESSAGE } from '../lib/unreachable';

/** Al posto della pagina quando l'API non risponde: nessun contenuto riservato, solo il messaggio. */
export function ServiceUnavailable({ retryHref }: { retryHref: string }) {
  return (
    <main>
      <section className="panel login">
        <h1>Iconweave OS</h1>
        <p className="error" role="alert" data-testid="service-unavailable">
          {UNREACHABLE_MESSAGE}
        </p>
        <p className="muted">Controlla che l&apos;API sia avviata e che API_URL indichi il suo indirizzo, poi riprova.</p>
        <a href={retryHref}>Riprova</a>
      </section>
    </main>
  );
}
