import { ComingSoonPage } from '../../components/coming-soon';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Impostazioni · Iconweave OS' };

export default function Page() {
  return (
    <ComingSoonPage
      section="impostazioni"
      title="Impostazioni"
      retryHref="/impostazioni"
      description="Le impostazioni dell'account e dell'azienda arriveranno più avanti."
    />
  );
}
