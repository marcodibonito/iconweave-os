import { ComingSoonPage } from '../../components/coming-soon';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Calendario · Iconweave OS' };

export default function Page() {
  return (
    <ComingSoonPage
      section="calendario"
      title="Calendario"
      retryHref="/calendario"
      description="Il calendario arriverà più avanti: prima in sola lettura, poi con gli eventi delle scadenze."
    />
  );
}
