import { ComingSoonPage } from '../../components/coming-soon';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Fatture · Iconweave OS' };

export default function Page() {
  return (
    <ComingSoonPage
      section="fatture"
      title="Fatture"
      retryHref="/fatture"
      description="Nessuna fattura: fatture e pagamenti saranno letti da Fatture in Cloud, in sola lettura."
    />
  );
}
