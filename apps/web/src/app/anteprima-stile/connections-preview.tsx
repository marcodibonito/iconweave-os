// Anteprima dei collegamenti da rinnovare (solo in sviluppo): gli stessi componenti di Impostazioni e delle pagine dei
// servizi, con dati dimostrativi.
import { ConnectionBanner, ConnectionList } from '../../components/connections';
import { Card } from '../../components/ui';
import { DEMO_CONNECTIONS } from './connections-preview-data';

export function ConnectionsPreview() {
  return (
    <>
      <Card title="Collegamenti da rinnovare (demo)" className="span-5">
        <ConnectionList connections={DEMO_CONNECTIONS} />
      </Card>
      <Card title="Fascia nelle pagine del servizio (demo)" className="span-7">
        <ConnectionBanner connections={DEMO_CONNECTIONS} only={['calendar']} />
      </Card>
    </>
  );
}
