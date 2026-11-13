import { ComingSoonPage } from '../../components/coming-soon';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Clienti · Iconweave OS' };

export default function Page() {
  return (
    <ComingSoonPage
      section="clienti"
      title="Clienti"
      retryHref="/clienti"
      description="Nessun cliente: anagrafiche e CRM sono il prossimo passo, con clienti, referenti, fornitori e trattative."
    />
  );
}
