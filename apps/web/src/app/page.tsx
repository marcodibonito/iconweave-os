import { requireOwner } from '../lib/session';
import { LogoutButton } from './logout-button';
import { ServiceUnavailable } from './service-unavailable';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref="/" />;
  return (
    <main>
      <header className="top">
        <h1>Iconweave OS</h1>
        <LogoutButton />
      </header>
      <section className="panel">
        <p className="muted">Accesso eseguito con due fattori.</p>
        <dl data-testid="owner">
          <dt>Nome</dt>
          <dd>{owner.fullName}</dd>
          <dt>Email</dt>
          <dd>{owner.email}</dd>
          <dt>Azienda</dt>
          <dd>{owner.organization}</dd>
        </dl>
      </section>
    </main>
  );
}
