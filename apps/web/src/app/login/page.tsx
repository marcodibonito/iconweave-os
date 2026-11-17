import { redirect } from 'next/navigation';
import { AuthCard } from '../../components/auth-card';
import { getSessionStatus } from '../../lib/session';
import { readThemeCookie } from '../../lib/theme-cookie-store';
import { ServiceUnavailable } from '../service-unavailable';
import { LoginForm } from './login-form';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Accesso · Iconweave OS' };

export default async function LoginPage() {
  const status = await getSessionStatus();
  if (status === 'active') redirect('/');
  if (status === 'unreachable') return <ServiceUnavailable retryHref="/login" />;
  // Il server non sa chi sta entrando: vale l'ultimo tema usato su questo browser (cookie `iw_theme`), già nella
  // risposta del server, senza lampo, in entrambi i passi; senza cookie, il verde.
  return (
    <AuthCard subtitle="Accesso del proprietario, in due passi." theme={await readThemeCookie()}>
      <LoginForm initialStep={status === 'pending' ? 'code' : 'token'} />
    </AuthCard>
  );
}
