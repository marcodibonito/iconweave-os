import { ComingSoonPage } from '../../components/coming-soon';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Scadenze · Iconweave OS' };

export default function Page() {
  return (
    <ComingSoonPage
      section="scadenze"
      title="Scadenze"
      retryHref="/scadenze"
      description="Nessuna scadenza: la sezione arriverà con lo scadenzario, insieme a contratti, abbonamenti e F24."
    />
  );
}
