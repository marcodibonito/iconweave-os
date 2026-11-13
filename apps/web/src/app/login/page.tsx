import { redirect } from 'next/navigation';
import { getSessionStatus } from '../../lib/session';
import { ServiceUnavailable } from '../service-unavailable';
import { LoginForm } from './login-form';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Accesso · Iconweave OS' };

export default async function LoginPage() {
  const status = await getSessionStatus();
  if (status === 'active') redirect('/');
  if (status === 'unreachable') return <ServiceUnavailable retryHref="/login" />;
  return (
    <main>
      <section className="panel login">
        <h1>Iconweave OS</h1>
        <p className="muted">Accesso del proprietario, in due passi.</p>
        <LoginForm initialStep={status === 'pending' ? 'code' : 'token'} />
      </section>
    </main>
  );
}
